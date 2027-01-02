import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CatchCron } from '../common/catch-cron';
import { can, type RoleHolder } from '../common/role-access';
import { REASON_TEXT, type Connection, type NotConnectedReason, type SearchConsoleClient, NotConnectedError } from './search-console.client';
import { toXlsx } from './seo-ranking.excel';
import { IMPORT_MAX_BYTES, ReportFileError, isDay, readSeoReport, spanProblem, type ImportedReport } from './seo-ranking.import';
import {
  SITE, bangkokToday, cleanKeyword, compareKeyword, fileBase, isReportableWeekEnd, normalizeKeyword, summarize, toSheet,
  windowsEnding, windowsFor, addDays, type KeywordResult, type Windows,
} from './seo-ranking.rules';
import { SEO_STORE, hasFigures, type SeoRankingStore, type SeoWeekHead, type SeoWeekRow } from './seo-ranking.store';

export const SEO_CLIENT = Symbol('SEO_CLIENT');

/** Who may fetch a week again by hand ("Fetch again"): managers and above. Everyone on the page sees the report and edits the keywords. */
export const RUN_ROLES = ['manager', 'admin', 'super_admin'] as const;

export interface Actor extends RoleHolder { id: string }

/** The file multer hands over (memory storage). */
export interface UploadedReport { buffer?: Buffer; originalname?: string; size?: number }

/** Keywords of an imported file shown in its preview. */
const PREVIEW_KEYWORDS = 10;

/** How long the "is Search Console reachable" answer is kept before asking Google again. */
const CONNECTION_TTL_MS = 10 * 60_000;
/** Searches asked of Google at once: well inside its 1,200-a-minute limit for a site. */
const PARALLEL = 4;
/** Give up waiting for Google's figures for a week's last day this many days after it, and report anyway. */
const WAIT_DAYS = 7;

const WEEK_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface ConnectionView {
  connected: boolean;
  sample: boolean;
  reason: NotConnectedReason | null;
  text: string | null;
  detail: string | null;
}

/**
 * SEO keyword ranking report (owner, 2026-12-31). Once a day at 10:00 Bangkok it checks whether the
 * latest finished week (Monday-Sunday, at least three days back) is in; if not, it asks Search Console
 * for every keyword over that week and the one before, compares them and stores the week. Nothing is
 * sent to anybody. See seo-ranking.rules.ts for the comparison.
 */
@Injectable()
export class SeoRankingService {
  private readonly logger = new Logger(SeoRankingService.name);
  private conn: { at: number; value: Connection } | null = null;

  constructor(
    @Inject(SEO_STORE) private readonly store: SeoRankingStore,
    @Inject(SEO_CLIENT) private readonly gsc: SearchConsoleClient,
  ) {}

  /** The clock, apart so the tests can set the day. */
  now(): number { return Date.now(); }

  canRun(me: RoleHolder): boolean { return can(me, RUN_ROLES); }

  async connection(force = false): Promise<Connection> {
    if (!force && this.conn && this.now() - this.conn.at < CONNECTION_TTL_MS) return this.conn.value;
    const value = await this.gsc.connect(SITE).catch((e): Connection => ({ ok: false, reason: 'failed', detail: (e as Error).message }));
    this.conn = { at: this.now(), value };
    return value;
  }

  private view(c: Connection): ConnectionView {
    if (c.ok) return { connected: true, sample: !!c.sample, reason: null, text: null, detail: null };
    return { connected: false, sample: false, reason: c.reason, text: REASON_TEXT[c.reason], detail: c.detail };
  }

  // ── reading ────────────────────────────────────────────────────────────────────────────────────

  async meta(me: Actor) {
    const [connection, weeks, keywords] = await Promise.all([this.connection(), this.store.weeks(SITE), this.store.keywords(SITE)]);
    const due = windowsFor(bangkokToday(this.now()));
    return {
      site: SITE,
      connection: this.view(connection),
      weeks: weeks.map(headView),
      due: { weekFrom: due.current.from, weekTo: due.current.to, prevFrom: due.previous.from, prevTo: due.previous.to },
      keywordCount: keywords.length,
      canRun: this.canRun(me),
      canEditKeywords: true,
      schedule: 'Every day at 10:00 Bangkok time the app checks for the latest finished week (Monday to Sunday). A week is ready from the Wednesday after it, because Google\'s figures are about two days behind.',
    };
  }

  async week(weekTo: string) {
    const w = await this.stored(weekTo);
    return { week: headView(w), keywords: w.rows, summary: summarize(w.rows) };
  }

  async sheet(weekTo: string) {
    const w = await this.stored(weekTo);
    // the week's own spans: a fetched week's are windowsEnding(weekTo); an imported one's are the file's
    const win: Windows = { current: { from: w.weekFrom, to: w.weekTo }, previous: { from: w.prevFrom, to: w.prevTo } };
    return { name: fileBase(w.rows.length, win), sheet: toSheet(w.rows, win, SITE, w.status === 'imported') };
  }

  async excel(weekTo: string): Promise<{ name: string; buffer: Buffer }> {
    const { name, sheet } = await this.sheet(weekTo);
    return { name: `${name}.xlsx`, buffer: await toXlsx(sheet) };
  }

  private async stored(weekTo: string) {
    if (!WEEK_RE.test(String(weekTo))) throw new BadRequestException('Pick a week');
    const w = await this.store.week(SITE, weekTo);
    if (!w || !hasFigures(w.status)) throw new NotFoundException('There is no report for this week yet');
    return w;
  }

  // ── keywords ───────────────────────────────────────────────────────────────────────────────────

  async keywords() {
    const list = await this.store.keywords(SITE);
    return list.map((k, i) => ({ id: k.id, number: i + 1, keyword: k.keyword, addedById: k.addedById, createdAt: k.createdAt }));
  }

  async addKeyword(me: Actor, raw: unknown) {
    const existing = await this.store.keywords(SITE);
    const v = cleanKeyword(raw, existing.map((k) => k.keyword));
    if (!v.value) throw new BadRequestException(v.problem);
    const row = await this.store.addKeyword(SITE, v.value, me.id);
    return { id: row.id, number: existing.length + 1, keyword: row.keyword };
  }

  async removeKeyword(_me: Actor, id: string) {
    if (!(await this.store.removeKeyword(SITE, String(id)))) throw new NotFoundException('That keyword is not in the list');
    return { ok: true };
  }

  // ── fetching a week ────────────────────────────────────────────────────────────────────────────

  /** "Fetch again" on the page: the due week, or a past week that has ended. Managers only. */
  async runByHand(me: Actor, weekTo?: unknown) {
    if (!this.canRun(me)) throw new ForbiddenException('Only a manager can fetch a week again');
    const today = bangkokToday(this.now());
    let win: Windows;
    if (weekTo === undefined || weekTo === null || weekTo === '') win = windowsFor(today);
    else if (isReportableWeekEnd(weekTo, today)) win = windowsEnding(weekTo);
    else throw new BadRequestException('Pick a week that ended on a Sunday at least three days ago');
    return this.run(win, me.id, true);
  }

  /** Once a day at 10:00 Bangkok: the latest finished week, unless it is in already. */
  @Cron('0 10 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async daily() {
    const win = windowsFor(bangkokToday(this.now()));
    const have = await this.store.week(SITE, win.current.to);
    if (have?.status === 'ready') return { status: 'already' as const, weekTo: win.current.to };
    return this.run(win, null, false);
  }

  async run(win: Windows, byId: string | null, byHand: boolean) {
    const head = {
      site: SITE, weekFrom: win.current.from, weekTo: win.current.to, prevFrom: win.previous.from, prevTo: win.previous.to,
      runById: byId,
    };
    const [keywords, had] = await Promise.all([this.store.keywords(SITE), this.store.week(SITE, win.current.to)]);
    const fail = async (reason: string) => {
      // a failed re-run never replaces a week that is in (fetched or imported): its figures stay, the error is only answered
      if (!hasFigures(had?.status)) {
        await this.store.saveWeek({ ...head, status: 'failed', error: reason, keywordCount: keywords.length, ranAt: new Date(this.now()), rows: [] });
      }
      this.logger.warn(`SEO week ${win.current.to}: ${reason}`);
      return { status: 'failed' as const, weekTo: win.current.to, error: reason };
    };

    const c = await this.connection(true);
    if (!c.ok) return fail(`${c.reason}: ${c.detail}`);
    try {
      // Google's figures for the last day may not be in yet; the next day's run tries again
      const today = bangkokToday(this.now());
      if (!byHand && today <= addDays(win.current.to, WAIT_DAYS) && !(await this.gsc.hasDay(c.siteUrl, win.current.to))) {
        this.logger.log(`SEO week ${win.current.to}: Search Console has no figures for that day yet; trying again tomorrow`);
        return { status: 'waiting' as const, weekTo: win.current.to };
      }
      const rows = await this.fetchAll(c.siteUrl, keywords.map((k) => k.keyword), win);
      await this.store.saveWeek({ ...head, status: 'ready', error: null, keywordCount: rows.length, ranAt: new Date(this.now()), rows });
      const s = summarize(rows);
      this.logger.log(`SEO week ${win.current.to}: ${rows.length} keywords, ${s.onPage1} on page 1, ${s.up} up, ${s.down} down, ${s.gone} gone`);
      return { status: 'ready' as const, weekTo: win.current.to, summary: s };
    } catch (e) {
      const reason = e instanceof NotConnectedError ? `${e.reason}: ${e.message}` : `failed: ${(e as Error).message}`;
      if (e instanceof NotConnectedError) this.conn = null;
      return fail(reason);
    }
  }

  // ── importing a week ───────────────────────────────────────────────────────────────────────────

  /**
   * "Import report" (owner, 2027-01-02): the SEO team's own weekly sheet, read from an .xlsx file and
   * stored as that week with status "imported", so the page shows it while Search Console is not
   * connected. Managers, like "Fetch again". With dryRun it only reads the file and says what it found;
   * the person can correct the two spans (weekFrom / weekTo / prevFrom / prevTo) before saving.
   * Google's own figures win: an import never replaces a fetched week, and a fetch replaces an import.
   */
  async importReport(me: Actor, file: UploadedReport | undefined, input: Record<string, unknown> = {}) {
    if (!this.canRun(me)) throw new ForbiddenException('Only a manager can import a report');
    const report = await readUpload(file);
    if (report.site && report.site !== SITE) throw new BadRequestException(`This report is about ${report.site}, not ${SITE}`);

    const pick = (key: string, fromFile: string | undefined) => (isDay(input[key]) ? (input[key] as string) : fromFile);
    const spans = {
      weekFrom: pick('weekFrom', report.current.span?.from), weekTo: pick('weekTo', report.current.span?.to),
      prevFrom: pick('prevFrom', report.previous.span?.from), prevTo: pick('prevTo', report.previous.span?.to),
    };
    const win: Windows | null = spans.weekFrom && spans.weekTo && spans.prevFrom && spans.prevTo
      ? { current: { from: spans.weekFrom, to: spans.weekTo }, previous: { from: spans.prevFrom, to: spans.prevTo } }
      : null;
    const problem = win ? spanProblem(win, bangkokToday(this.now())) : 'The dates could not be read from the file. Type the dates of both spans.';
    const had = win && !problem ? await this.store.week(SITE, win.current.to) : null;
    const fetched = had?.status === 'ready';
    const keywords = report.keywords;

    if (input.dryRun === true || input.dryRun === 'true' || input.dryRun === '1') {
      const listed = new Set((await this.store.keywords(SITE)).map((k) => k.keyword));
      return {
        dryRun: true as const,
        fileName: String(file?.originalname ?? ''),
        sheetName: report.sheetName,
        site: report.site ?? SITE,
        fromFile: {
          weekFrom: report.current.span?.from ?? null, weekTo: report.current.span?.to ?? null,
          prevFrom: report.previous.span?.from ?? null, prevTo: report.previous.span?.to ?? null,
          currentText: report.current.text, previousText: report.previous.text,
        },
        week: { weekFrom: spans.weekFrom ?? null, weekTo: spans.weekTo ?? null, prevFrom: spans.prevFrom ?? null, prevTo: spans.prevTo ?? null },
        problem,
        existing: had ? { status: had.status, ranAt: had.ranAt } : null,
        canSave: !problem && !fetched,
        keywordCount: keywords.length,
        rowCount: report.rowCount,
        blankRows: report.blankRows,
        notInList: keywords.filter((k) => !listed.has(normalizeKeyword(k.keyword))).length,
        summary: summarize(keywords),
        keywords: keywords.slice(0, PREVIEW_KEYWORDS),
      };
    }

    if (problem || !win) throw new BadRequestException(problem ?? 'Type the dates of both spans');
    if (fetched) {
      throw new ConflictException(`Google Search Console's figures for the week ending ${win.current.to} are in already. They are kept, so this report cannot replace them.`);
    }
    const row: SeoWeekRow = {
      site: SITE, weekFrom: win.current.from, weekTo: win.current.to, prevFrom: win.previous.from, prevTo: win.previous.to,
      status: 'imported', error: null, keywordCount: keywords.length, ranAt: new Date(this.now()), runById: me.id, rows: keywords,
    };
    await this.store.saveWeek(row);
    const summary = summarize(keywords);
    this.logger.log(`SEO week ${win.current.to} imported by ${me.id}: ${keywords.length} keywords, ${report.rowCount} URL rows${had ? `, replacing the ${had.status} one` : ''}`);
    return { status: 'imported' as const, weekTo: win.current.to, replaced: had?.status ?? null, summary };
  }

  /** Every keyword over both weeks, a few at a time; one retry for a keyword that fails, then the week fails. */
  private async fetchAll(siteUrl: string, keywords: readonly string[], win: Windows): Promise<KeywordResult[]> {
    const out: KeywordResult[] = new Array(keywords.length);
    const once = (k: string, from: string, to: string) => this.gsc.query(siteUrl, k, from, to)
      .catch((e) => { if (e instanceof NotConnectedError && e.reason !== 'failed') throw e; return this.gsc.query(siteUrl, k, from, to); });
    let next = 0;
    const worker = async () => {
      while (next < keywords.length) {
        const i = next++;
        const k = keywords[i];
        const [prev, cur] = await Promise.all([once(k, win.previous.from, win.previous.to), once(k, win.current.from, win.current.to)]);
        out[i] = compareKeyword(i + 1, k, prev, cur);
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, keywords.length) }, worker));
    return out;
  }
}

/** The uploaded file, read; a file that is not the report is refused in words. */
async function readUpload(file: UploadedReport | undefined): Promise<ImportedReport> {
  const buffer = file?.buffer;
  if (!buffer || !buffer.length) throw new BadRequestException('Pick the Keywords Ranking file (.xlsx)');
  if (buffer.length > IMPORT_MAX_BYTES) throw new BadRequestException('The file is larger than 20 MB');
  if (file?.originalname && !/\.xlsx$/i.test(file.originalname)) {
    throw new BadRequestException('Only an Excel file (.xlsx) can be imported. Save the sheet as .xlsx and try again.');
  }
  try {
    return await readSeoReport(buffer);
  } catch (e) {
    if (e instanceof ReportFileError) throw new BadRequestException(e.message);
    throw new BadRequestException('The file could not be read');
  }
}

function headView(w: SeoWeekHead) {
  return {
    weekFrom: w.weekFrom, weekTo: w.weekTo, prevFrom: w.prevFrom, prevTo: w.prevTo, status: w.status,
    error: w.error, keywordCount: w.keywordCount, ranAt: w.ranAt, byHand: !!w.runById,
  };
}
