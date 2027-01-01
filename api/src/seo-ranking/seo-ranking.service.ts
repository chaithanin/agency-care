import { BadRequestException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CatchCron } from '../common/catch-cron';
import { can, type RoleHolder } from '../common/role-access';
import { REASON_TEXT, type Connection, type NotConnectedReason, type SearchConsoleClient, NotConnectedError } from './search-console.client';
import { toXlsx } from './seo-ranking.excel';
import {
  SITE, bangkokToday, cleanKeyword, compareKeyword, fileBase, isReportableWeekEnd, summarize, toSheet,
  windowsEnding, windowsFor, addDays, type KeywordResult, type Windows,
} from './seo-ranking.rules';
import { SEO_STORE, type SeoRankingStore, type SeoWeekHead } from './seo-ranking.store';

export const SEO_CLIENT = Symbol('SEO_CLIENT');

/** Who may fetch a week again by hand ("Fetch again"): managers and above. Everyone on the page sees the report and edits the keywords. */
export const RUN_ROLES = ['manager', 'admin', 'super_admin'] as const;

export interface Actor extends RoleHolder { id: string }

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
    const win = windowsEnding(w.weekTo);
    return { name: fileBase(w.rows.length, win), sheet: toSheet(w.rows, win) };
  }

  async excel(weekTo: string): Promise<{ name: string; buffer: Buffer }> {
    const { name, sheet } = await this.sheet(weekTo);
    return { name: `${name}.xlsx`, buffer: await toXlsx(sheet) };
  }

  private async stored(weekTo: string) {
    if (!WEEK_RE.test(String(weekTo))) throw new BadRequestException('Pick a week');
    const w = await this.store.week(SITE, weekTo);
    if (!w || w.status !== 'ready') throw new NotFoundException('There is no report for this week yet');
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
      // a failed re-run never replaces a week that is in: the old figures stay, the error is only answered
      if (had?.status !== 'ready') {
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

function headView(w: SeoWeekHead) {
  return {
    weekFrom: w.weekFrom, weekTo: w.weekTo, prevFrom: w.prevFrom, prevTo: w.prevTo, status: w.status,
    error: w.error, keywordCount: w.keywordCount, ranAt: w.ranAt, byHand: !!w.runById,
  };
}
