import { BadRequestException, ConflictException, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { CatchCron } from '../../common/catch-cron';
import { describeError } from '../../common/swallow';
import { ZohoService } from './zoho.service';
import { ZohoImportService } from './zoho-import.service';
import { OnlineArrival } from '../../online-sale/online-arrival';
import { CONTACT_FIELDS, LEAD_FIELDS, PlaceRow, ZohoModule, ZohoRecord, blanksToFill, classify, externalIdOf, placeChange, placeFrom, zohoNumbers } from './zoho-import.rules';
import { keepNumbersFor } from '../../customer-lead/customer-phones.store';
import {
  WEBHOOK_CLAIM_RETRY_MS, WEBHOOK_CLAIM_WAIT_MS, WEBHOOK_QUEUE_MAX, WebhookOutcome, WebhookTarget, ZOHO_WEBHOOK_PATH,
} from './zoho-webhook.rules';
import {
  ActivityRow, CoqlHistoryModule, HISTORY_FIELDS, LINKS, NOTE_FIELDS, SyncResult, coqlParentRef, coqlWhere,
  emptyResult, firstCursor, linkColumn, noteParentRef, pickFields, readSince, toActivityRow, zohoDateTime,
} from './zoho-history.rules';

const PROVIDER = 'zoho';
const IMPORT_SOURCE = 'zoho_import';
const PAGE = 2000;
/** Far above today's largest module (Tasks, 10,367), so a loop can never run away. */
const MAX_PAGES = 30;
/** Zoho's list API stops at page 10 of 200 (found 26 Nov); Notes (1,537) is read through it. */
const NOTE_PAGE = 200;
const NOTE_MAX_PAGES = 10;
const UPSERT_CHUNK = 200;
/** The 30-minute run, finding a webhook's claim: tries this many times, this far apart. */
const CRON_CLAIM_ATTEMPTS = 3;
const CRON_CLAIM_RETRY_MS = 5_000;
/** The only columns the sync ever fills on a customer, written by name (never from the payload). */
const FILLABLE = ['email', 'phone', 'mobile'] as const;

/** The server's kill switch: stops the schedule, "Sync now" and the history load alike. */
function killed() {
  return process.env.ZOHO_SYNC_DISABLED === 'true';
}

/** What one "Fill existing leads" run did with the city, country and first web page. */
export interface PlaceFillResult {
  /** Zoho leads and contacts read. */
  read: number;
  /** Of those, the ones with a city, country or web page worth keeping. */
  withPlace: number;
  added: number;
  updated: number;
  unchanged: number;
  /** Not a customer here: marked Duplicated in Zoho, or still waiting in review. */
  notHere: number;
  warnings: string[];
}

/** Hands the run's claim on, renewed, between its steps. */
type Beat = () => Promise<void>;

/**
 * Stages 3 and 4 of the Zoho → Online Lead plan (owner, 2026-11-27).
 *
 * Stage 3 — `loadHistory`: reads every call, meeting, task, note and deal Zoho holds for a lead or
 * contact and keeps a read-only copy in `zoho_activities`, joined to the customer it belongs to.
 * Nothing becomes an Agency Care task or deal.
 *
 * Stage 4 — `runSync`, every 30 minutes once an administrator switches it on: the leads, contacts
 * and activities Zoho changed since the last run. A changed lead is applied with the import's own
 * rules (the same helpers): a new one becomes an Online Lead, one that matches a single customer
 * joins it, an unsure one goes to the review screen, one the import created only fills blank
 * fields. Nothing is written to Zoho (the token is read-only), and no notification, workflow or
 * reminder fires. Off by default; `ZOHO_SYNC_DISABLED=true` stops every path whatever the switch says.
 *
 * Every writer of Zoho customers — this, the import, a review decision, an Undo — holds the same
 * claim on the connection row (ZohoImportService.claimRun), so no two run at once on any instance.
 */
@Injectable()
export class ZohoSyncService {
  private readonly logger = new Logger(ZohoSyncService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly zoho: ZohoService,
    private readonly importer: ZohoImportService,
    private readonly audit: AuditService,
    @Optional() private readonly arrival?: OnlineArrival,
  ) {}

  // ─── state and the switch ──────────────────────────────────────────────────────────────────

  async state() {
    const row = await this.prisma.integrationConnection.findUnique({ where: { provider: PROVIDER } }).catch(() => null);
    const counts = await this.prisma.$queryRawUnsafe<{ module: string; total: bigint; linked: bigint; no_parent: bigint }[]>(
      // no_parent: rows Zoho gave no parent for, which can never reach a customer (27 Nov: notes)
      `SELECT module, count(*) AS total, count(customer_lead_id) AS linked, count(*) FILTER (WHERE parent_ref IS NULL) AS no_parent FROM "zoho_activities" GROUP BY module`,
    ).catch(() => []);
    return {
      connected: row?.status === 'active',
      enabled: !!row?.syncEnabled,
      disabledByServer: killed(),
      cursor: row?.syncCursor ?? null,
      lastSyncAt: row?.lastSyncAt ?? null,
      lastResult: (row?.lastSyncResult as unknown as SyncResult | null) ?? null,
      historyLoadedAt: row?.historyLoadedAt ?? null,
      // this instance, or another one holding the claim
      running: this.running || (!!row?.syncRunningUntil && row.syncRunningUntil.getTime() > Date.now()),
      history: Object.fromEntries(counts.map((c) => [c.module, { total: Number(c.total), linked: Number(c.linked), noParent: Number(c.no_parent ?? 0) }])),
      // real time (2026-12-03): whether Zoho can call in, where, and what this server last heard
      webhook: {
        configured: !!process.env.ZOHO_WEBHOOK_SECRET?.trim(),
        path: ZOHO_WEBHOOK_PATH,
        lastOnThisServer: this.lastWebhook,
      },
    };
  }

  private async startCursor(): Promise<Date> {
    const last = await this.prisma.importBatch.findFirst({ where: { source: IMPORT_SOURCE, status: 'completed' }, orderBy: { createdAt: 'desc' } });
    const cursor = firstCursor(last?.createdAt ?? null);
    if (!cursor) throw new BadRequestException('Import from Zoho first: the sync starts where the last import ended');
    return cursor;
  }

  /**
   * Switch the 30-minute sync on or off. Switching on needs a completed import (the sync starts
   * from it) and records who did it: new Online Leads the sync creates are imported under them.
   */
  async setEnabled(userId: string, enabled: boolean) {
    const row = await this.prisma.integrationConnection.findUnique({ where: { provider: PROVIDER } });
    if (!row || row.status !== 'active') throw new BadRequestException('Zoho is not connected');
    const cursor = enabled && !row.syncCursor ? await this.startCursor() : row.syncCursor;
    await this.prisma.integrationConnection.update({
      where: { provider: PROVIDER },
      data: { syncEnabled: enabled, syncCursor: cursor, ...(enabled ? { syncEnabledById: userId } : {}) },
    });
    this.audit.log(userId, 'update', 'integration_connection', PROVIDER, { action: enabled ? 'sync_on' : 'sync_off', cursor });
    return this.state();
  }

  // ─── the 30-minute run ─────────────────────────────────────────────────────────────────────

  /**
   * A failed run THROWS here, so CatchCron logs it at error level and the Cron Health page shows
   * it; "another run holds the claim" is not a failure and is skipped quietly.
   */
  @Cron('5,35 * * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron({ everySeconds: 1800 })
  async scheduledSync() {
    if (killed()) return;
    if (!this.prisma.migrationsDone) return;
    const row = await this.prisma.integrationConnection.findUnique({ where: { provider: PROVIDER } }).catch(() => null);
    if (!row?.syncEnabled || row.status !== 'active') return;
    if (this.running || this.importer.busy) return;
    let res: SyncResult | null = null;
    // A webhook holds the claim for a few seconds per lead (2026-12-03): wait out a short one rather
    // than skip the whole half hour. A longer holder (another server's run, an import) is still
    // skipped quietly, as before.
    for (let attempt = 1; !res; attempt++) {
      try {
        res = await this.runSync('cron');
      } catch (e) {
        if (!(e instanceof ConflictException)) throw e;
        if (attempt >= CRON_CLAIM_ATTEMPTS || this.running) return;
        await this.pause(CRON_CLAIM_RETRY_MS);
      }
    }
    if (!res.ok) throw new Error(`Zoho sync failed: ${res.error ?? 'unknown error'}`);
  }

  /** A wait between tries; its own method so a test need not really wait. */
  protected pause(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }

  /**
   * One run. The cursor moves on only when every read succeeded, so a failed run is simply
   * repeated next time (every write here is keyed — re-reading changes nothing twice).
   */
  async runSync(trigger: 'cron' | 'manual', userId?: string): Promise<SyncResult> {
    if (killed()) throw new BadRequestException('The Zoho sync is turned off on the server (ZOHO_SYNC_DISABLED)');
    if (this.running || this.importer.busy) throw new ConflictException('A Zoho import or sync is already running');
    const row = await this.prisma.integrationConnection.findUnique({ where: { provider: PROVIDER } });
    if (!row || row.status !== 'active') throw new BadRequestException('Zoho is not connected');
    const actor = userId ?? row.syncEnabledById ?? row.connectedById;
    if (!actor) throw new BadRequestException('Nobody to import under: switch the sync on again');
    const cursor = row.syncCursor ?? (await this.startCursor());

    let claim = await this.importer.claimRun();
    this.running = true;
    const startedAt = new Date();
    const since = readSince(cursor);
    const res = emptyResult(trigger, startedAt, since);
    const beat: Beat = async () => { claim = await this.importer.renewRun(claim); };
    try {
      const names = await this.importer.zohoUserNames();
      await this.syncLeads(res, zohoDateTime(since), names, actor, startedAt);
      await beat();
      const rows = await this.readHistory(zohoDateTime(since), names, res.warnings, beat);
      res.activities = await this.saveActivities(rows);
      res.ok = true;
    } catch (e) {
      res.error = describeError(e, 300);
      this.logger.warn(`Zoho sync (${trigger}) failed: ${res.error}`);
    } finally {
      res.finishedAt = new Date().toISOString();
      await this.prisma.integrationConnection.update({
        where: { provider: PROVIDER },
        data: { lastSyncAt: new Date(), lastSyncResult: res as never, ...(res.ok ? { syncCursor: startedAt } : {}) },
      }).catch(() => undefined);
      await this.importer.releaseRun(claim);
      this.running = false;
    }
    if (trigger === 'manual' && userId) this.audit.log(userId, 'update', 'zoho_sync', res.batchId ?? undefined, { ok: res.ok, leads: res.leads });
    this.logger.log(`Zoho sync (${trigger}): ${res.ok ? 'ok' : 'FAILED'} · leads read ${res.leads.read}, new ${res.leads.created}, joined ${res.leads.linked}, filled ${res.leads.updated}, review ${res.leads.review} · activities ${JSON.stringify(res.activities)}`);
    return res;
  }

  // ─── real time: Zoho's webhook (owner, 2026-12-03) ─────────────────────────────────────────

  private webhookWaiting = 0;
  private webhookChain: Promise<unknown> = Promise.resolve();
  /** The last webhook THIS server answered - for the Settings page; another server keeps its own. */
  private lastWebhook: { at: string; status: WebhookOutcome['status'] } | null = null;

  /**
   * One record Zoho says was created or changed, applied now. On one server webhooks take turns,
   * each inside its own request (so Cloud Run keeps the CPU on); across servers the run claim
   * decides. Whatever is not applied here - a full queue, a long run elsewhere holding the data,
   * a failure - is still inside the next 30-minute run's window, so it arrives then.
   */
  async fromWebhook(t: WebhookTarget): Promise<WebhookOutcome> {
    if (this.webhookWaiting >= WEBHOOK_QUEUE_MAX) {
      return this.noteWebhook({ status: 'deferred', ...t, note: 'Too many at once - the 30-minute sync takes this one' });
    }
    this.webhookWaiting++;
    const turn = this.webhookChain.then(() => this.applyWebhook(t));
    this.webhookChain = turn.catch(() => undefined);
    try {
      return this.noteWebhook(await turn);
    } catch (e) {
      this.noteWebhook({ status: 'failed', ...t, note: describeError(e, 200) });
      throw e;
    } finally {
      this.webhookWaiting--;
    }
  }

  private noteWebhook(o: WebhookOutcome): WebhookOutcome {
    this.lastWebhook = { at: new Date().toISOString(), status: o.status };
    const l = o.leads;
    this.logger.log(`Zoho webhook ${o.module}:${o.id} -> ${o.status}${l ? ` · new ${l.created}, joined ${l.linked}, filled ${l.updated}, review ${l.review}, excluded ${l.skippedDuplicated}` : ''}${o.note ? ` · ${o.note}` : ''}`);
    return o;
  }

  private async applyWebhook(t: WebhookTarget): Promise<WebhookOutcome> {
    if (killed()) return { status: 'disabled', ...t };
    const row = await this.prisma.integrationConnection.findUnique({ where: { provider: PROVIDER } });
    if (!row || row.status !== 'active') return { status: 'not_connected', ...t };
    if (!row.syncEnabled) return { status: 'sync_off', ...t };
    const actor = row.syncEnabledById ?? row.connectedById;
    if (!actor) return { status: 'sync_off', ...t, note: 'Nobody to import under: switch the sync on again' };

    const claim = await this.claimForWebhook();
    if (claim === undefined) return { status: 'deferred', ...t, note: 'Another Zoho run holds the data - the 30-minute sync takes this one' };
    const now = new Date();
    const res = emptyResult('webhook', now, now);
    try {
      // the call only says WHICH record: it is read again from Zoho, the same fields the sync reads
      const fields = t.module === 'Leads' ? LEAD_FIELDS : CONTACT_FIELDS;
      const { r } = await this.importer.readWithPlace(t.module, fields, (f) => this.zoho.coql(`select ${f.join(', ')} from ${t.module} where id = ${t.id} limit 1`));
      if (r.status !== 200 && r.status !== 204) throw new BadRequestException(`Zoho ${t.module} answered ${r.status}`);
      const d = r.status === 200 && Array.isArray(r.body?.data) ? (r.body!.data as Record<string, unknown>[])[0] : undefined;
      if (!d) return { status: 'not_found', ...t };
      const names = await this.importer.zohoUserNames();
      await this.applyRecords(res, [{ module: t.module, d, r: this.importer.toRecord(t.module, d, names) }], actor, now);
      return { status: 'applied', ...t, leads: res.leads, batchId: res.batchId };
    } finally {
      await this.importer.releaseRun(claim);
    }
  }

  /** The run claim, waiting a few seconds for a short holder. `undefined`: still held - leave it to the sync. */
  private async claimForWebhook(): Promise<Date | null | undefined> {
    const giveUpAt = Date.now() + WEBHOOK_CLAIM_WAIT_MS;
    for (;;) {
      try {
        return await this.importer.claimRun();
      } catch (e) {
        if (!(e instanceof ConflictException)) throw e;
        if (Date.now() + WEBHOOK_CLAIM_RETRY_MS > giveUpAt) return undefined;
        await this.pause(WEBHOOK_CLAIM_RETRY_MS);
      }
    }
  }

  /**
   * Changed leads and contacts, applied oldest first with the import's rules. A batch row (the one
   * the review screen and Undo read) is written only when something was created, joined or sent
   * to review — a quiet half hour leaves no row behind. A run that fails part-way marks its batch
   * failed (Undo still works on it) rather than leaving it "running".
   */
  private async syncLeads(res: SyncResult, sinceLiteral: string, names: Map<string, string>, actor: string, now: Date) {
    const [leads, contacts] = await Promise.all([
      this.importer.readAll('Leads', LEAD_FIELDS, sinceLiteral, { warnings: res.warnings }),
      this.importer.readAll('Contacts', CONTACT_FIELDS, sinceLiteral, { warnings: res.warnings }),
    ]);
    const raw = [
      ...leads.rows.map((d) => ({ module: 'Leads' as ZohoModule, d })),
      ...contacts.rows.map((d) => ({ module: 'Contacts' as ZohoModule, d })),
    ].map((x) => ({ ...x, r: this.importer.toRecord(x.module, x.d, names) }))
      .sort((a, b) => String(a.r.createdTime ?? '').localeCompare(String(b.r.createdTime ?? '')) || a.r.id.localeCompare(b.r.id));
    await this.applyRecords(res, raw, actor, now);
  }

  /**
   * The rules, one record at a time: excluded, already here (fill blanks, keep its place), unsure (review), one
   * match (join) or new (Online Lead). The 30-minute sync and the webhook both come through here,
   * so a lead is treated the same however it arrived.
   */
  private async applyRecords(
    res: SyncResult, raw: { module: ZohoModule; d: Record<string, unknown>; r: ZohoRecord }[], actor: string, now: Date,
  ) {
    res.leads.read = raw.length;
    if (!raw.length) return;

    const idx = await this.importer.matchIndex();
    const empByCode = await this.importer.ownerEmployees();
    const reviewIds: string[] = [];
    let batchId: string | null = null;
    const batch = async () => {
      if (!batchId) {
        const b = await this.prisma.importBatch.create({
          data: { entity: 'customer_lead', source: IMPORT_SOURCE, importedByUserId: actor, status: 'running', fileName: `zoho sync ${res.trigger}` },
        });
        batchId = b.id;
      }
      return batchId;
    };

    try {
      for (const { module, d, r } of raw) {
        const { outcome, customerId } = classify(r, idx);
        if (outcome === 'excluded_duplicated') { res.leads.skippedDuplicated++; continue; }
        if (outcome === 'update_existing' && customerId) {
          const filled = await this.fillBlanks(customerId, d);
          const placed = await this.importer.savePlace(customerId, externalIdOf(r), d, actor);
          const numbered = (await this.keepNumbers(customerId, d)).length > 0;
          if (filled || placed || numbered) res.leads.updated++;
          continue;
        }
        if (outcome === 'review_conflict' || outcome === 'review_multiple') {
          reviewIds.push(externalIdOf(r)); res.leads.review++;
          await batch();
          continue;
        }
        if ((outcome === 'link_email' || outcome === 'link_phone') && customerId) {
          await this.importer.linkZohoRecord(customerId, d, r, outcome === 'link_email' ? 'email' : 'phone', await batch(), actor, idx);
          res.leads.linked++;
          continue;
        }
        const made = await this.importer.createOnlineLead(module, d, r, { batchId: await batch(), userId: actor, now, empByCode, withResponseTarget: true }, idx);
        // a new online lead from the sync: the online-lead rules may give it a seller, unless Zoho named one (2026-12-10)
        void this.arrival?.arrived([made]);
        res.leads.created++;
      }
    } catch (e) {
      if (batchId) {
        await this.prisma.importBatch.update({
          where: { id: batchId },
          data: {
            status: 'failed', totalCount: raw.length, createdCount: res.leads.created, updatedCount: res.leads.linked, errorCount: res.leads.review,
            errors: { result: { ...res.leads, remaining: 0 }, reviewIds: reviewIds.slice(0, 500), sync: true, error: describeError(e, 300) } as never,
          },
        }).catch(() => undefined);
        res.batchId = batchId;
      }
      throw e;
    }

    if (batchId) {
      res.batchId = batchId;
      await this.prisma.importBatch.update({
        where: { id: batchId },
        data: {
          status: 'completed', totalCount: raw.length, createdCount: res.leads.created, updatedCount: res.leads.linked,
          skippedCount: res.leads.skippedDuplicated, errorCount: res.leads.review,
          errors: { result: { ...res.leads, remaining: 0 }, reviewIds: reviewIds.slice(0, 500), sync: true } as never,
        },
      });
    }
  }

  /**
   * A Zoho lead already here: fill the email / phone / mobile the customer is missing — only on a
   * customer the import CREATED. A customer Agency Care had before is the seller's own record; its
   * link already filled what it could, and its Undo puts exactly that back. The update goes past
   * Prisma's @updatedAt on purpose: a fill by the sync is not "a person edited it", which is how
   * Undo decides what to keep. Zoho's name, status and owner never overwrite anything (decision 5).
   */
  private async fillBlanks(customerId: string, d: Record<string, unknown>): Promise<boolean> {
    const existing = await this.prisma.customerLead.findUnique({ where: { id: customerId }, select: { email: true, phone: true, mobile: true, dataSource: true } });
    if (!existing || existing.dataSource !== 'zoho_import') return false;
    const fill = blanksToFill(existing, d);
    const cols = FILLABLE.filter((k) => typeof fill[k] === 'string');
    if (!cols.length) return false;
    // each column is set only if it is still blank, so a value a person typed meanwhile wins
    const sets = cols.map((k, i) => `"${k}" = COALESCE(NULLIF("${k}", ''), $${i + 2})`).join(', ');
    await this.prisma.$executeRawUnsafe(`UPDATE "customer_leads" SET ${sets} WHERE "id" = $1`, customerId, ...cols.map((k) => fill[k]));
    return true;
  }

  /**
   * A Zoho record already here that brings a number the customer does not have as Telephone or Mobile
   * (read after the fill above): kept as one of their further numbers, source Zoho (owner, 2026-12-15
   * #11). Writes only `customer_phones`, never the customer, so it is not "a person edited it" either.
   * Idempotent; never stops the sync.
   */
  private keepNumbers(customerId: string, d: Record<string, unknown>): Promise<string[]> {
    return keepNumbersFor(this.prisma, customerId, zohoNumbers(d), 'zoho', {
      onError: (e) => this.logger.warn(`Zoho sync: further numbers of ${customerId} not kept: ${describeError(e)}`),
    });
  }

  /**
   * The city, country and first web page of the leads already here (owner, 2026-12-08). The sync
   * only reads what Zoho changed, and the older leads are the ones that have these, so an
   * administrator runs this once. Reads every Zoho lead and contact and writes nothing but the
   * customers' Zoho records - no customer is created or edited. Run again, it finds nothing to do.
   */
  async fillPlaces(userId: string): Promise<PlaceFillResult> {
    if (killed()) throw new BadRequestException('The Zoho sync is turned off on the server (ZOHO_SYNC_DISABLED)');
    if (this.running || this.importer.busy) throw new ConflictException('A Zoho import or sync is already running');
    const row = await this.prisma.integrationConnection.findUnique({ where: { provider: PROVIDER } });
    if (!row || row.status !== 'active') throw new BadRequestException('Zoho is not connected');
    let claim = await this.importer.claimRun();
    this.running = true;
    const res: PlaceFillResult = { read: 0, withPlace: 0, added: 0, updated: 0, unchanged: 0, notHere: 0, warnings: [] };
    try {
      const found: { zohoId: string; d: Record<string, unknown> }[] = [];
      for (const module of ['Leads', 'Contacts'] as ZohoModule[]) {
        const { rows, zohoCount } = await this.importer.readAll(module, ['Lead_Source'], undefined, { warnings: res.warnings });
        if (zohoCount !== null && zohoCount !== rows.length) res.warnings.push(`${module}: read ${rows.length}, Zoho counts ${zohoCount}; run it again for the rest`);
        for (const d of rows) found.push({ zohoId: externalIdOf({ module, id: String(d.id) }), d });
        claim = await this.importer.renewRun(claim);
      }
      res.read = found.length;

      const idx = await this.importer.matchIndex();
      const kept = new Map<string, PlaceRow[]>();
      for (const r of await this.prisma.customerRecord.findMany({
        where: { kind: { in: ['zoho_link', 'zoho_place'] } }, select: { id: true, kind: true, customerLeadId: true, data: true },
      })) kept.set(r.customerLeadId, [...(kept.get(r.customerLeadId) ?? []), r]);

      const add: { customerLeadId: string; kind: string; data: never; createdById: string }[] = [];
      for (const { zohoId, d } of found) {
        const place = placeFrom(d);
        if (!place) continue;
        res.withPlace++;
        const customerLeadId = idx.byExternal.get(zohoId);
        if (!customerLeadId) { res.notHere++; continue; }
        const change = placeChange(kept.get(customerLeadId) ?? [], zohoId, place);
        if (!change) { res.unchanged++; continue; }
        if ('create' in change) { add.push({ customerLeadId, kind: 'zoho_place', data: change.create as never, createdById: userId }); continue; }
        await this.prisma.customerRecord.update({ where: { id: change.id }, data: { data: change.data as never } });
        res.updated++;
      }
      for (let i = 0; i < add.length; i += UPSERT_CHUNK) {
        res.added += (await this.prisma.customerRecord.createMany({ data: add.slice(i, i + UPSERT_CHUNK) })).count;
      }
    } finally {
      await this.importer.releaseRun(claim);
      this.running = false;
    }
    this.audit.log(userId, 'update', 'zoho_place', undefined, { ...res });
    this.logger.log(`Zoho places: ${JSON.stringify(res)}`);
    return res;
  }

  // ─── stage 3: the history ──────────────────────────────────────────────────────────────────

  /** The one-off first read of every activity (stage 3). Runs in the background; the page polls `state`. */
  async loadHistory(userId: string) {
    if (killed()) throw new BadRequestException('The Zoho sync is turned off on the server (ZOHO_SYNC_DISABLED)');
    if (this.running || this.importer.busy) throw new ConflictException('A Zoho import or sync is already running');
    const row = await this.prisma.integrationConnection.findUnique({ where: { provider: PROVIDER } });
    if (!row || row.status !== 'active') throw new BadRequestException('Zoho is not connected');
    let claim = await this.importer.claimRun();
    this.running = true;
    const started = Date.now();
    const beat: Beat = async () => { claim = await this.importer.renewRun(claim); };
    void (async () => {
      const warnings: string[] = [];
      try {
        const names = await this.importer.zohoUserNames();
        const rows = await this.readHistory(null, names, warnings, beat);
        await beat();
        const saved = await this.saveActivities(rows);
        await this.prisma.integrationConnection.update({ where: { provider: PROVIDER }, data: { historyLoadedAt: new Date() } });
        this.audit.log(userId, 'create', 'zoho_history', undefined, { saved, warnings, ms: Date.now() - started });
        this.logger.log(`Zoho history loaded in ${Date.now() - started} ms: ${JSON.stringify(saved)}${warnings.length ? ` · ${warnings.join(' | ')}` : ''}`);
      } catch (e) {
        this.logger.error(`Zoho history load failed: ${describeError(e, 300)}`);
        await this.prisma.integrationConnection.update({ where: { provider: PROVIDER }, data: { lastError: `History load failed: ${describeError(e, 200)}` } }).catch(() => undefined);
      } finally {
        await this.importer.releaseRun(claim);
        this.running = false;
      }
    })();
    return { running: true };
  }

  /** The fields a module really has, from Zoho's own field list. Null (ask for all) when it cannot be read. */
  private async fieldsOf(module: string): Promise<Set<string> | null> {
    const r = await this.zoho.get(`/crm/v4/settings/fields?module=${module}`).catch(() => null);
    const list = (r?.status === 200 ? (r.body?.fields as Record<string, unknown>[] | undefined) : undefined) ?? null;
    return list ? new Set(list.map((f) => String(f.api_name))) : null;
  }

  /**
   * Every activity of every module, or only those changed since `sinceLiteral`. A failed read
   * throws — the sync's cursor then stays put, so nothing changed in this window is skipped for
   * good. The one exception is the contact link, which Zoho's COQL docs do not cover: if Zoho
   * refuses that query outright (400), the rest is read and the page is told.
   */
  private async readHistory(sinceLiteral: string | null, names: Map<string, string>, warnings: string[], beat: Beat): Promise<ActivityRow[]> {
    const byKey = new Map<string, ActivityRow>();
    for (const module of Object.keys(HISTORY_FIELDS) as CoqlHistoryModule[]) {
      const available = await this.fieldsOf(module);
      // Contacts first, then Leads: an activity on both is kept once, on its lead
      for (const via of LINKS[module]) {
        for (const row of await this.readLinked(module, via, available, sinceLiteral, names, warnings)) byKey.set(`${row.module}:${row.zohoId}`, row);
      }
      await beat();
    }
    for (const row of await this.readNotes(sinceLiteral, names, warnings)) byKey.set(`${row.module}:${row.zohoId}`, row);
    return [...byKey.values()];
  }

  private async readLinked(
    module: CoqlHistoryModule, via: 'Leads' | 'Contacts', available: Set<string> | null,
    sinceLiteral: string | null, names: Map<string, string>, warnings: string[],
  ): Promise<ActivityRow[]> {
    const link = linkColumn(module, via);
    let drop = new Set<string>();
    const rows: ActivityRow[] = [];
    let last = '0';
    for (let page = 1; page <= MAX_PAGES; page++) {
      const fields = [...new Set([...pickFields(module, available, drop), ...(module === 'Deals' ? [] : [link])])];
      const where = coqlWhere([`${link} is not null`, `id > ${last}`, sinceLiteral ? `Modified_Time >= '${sinceLiteral}'` : '']);
      const r = await this.zoho.coql(`select ${fields.join(', ')} from ${module} where ${where} order by id asc limit ${PAGE}`);
      if (r.status === 204) break;
      if (r.status === 400 && page === 1 && drop.size === 0) {
        // a field this module will not give through COQL: ask once more for the required ones only
        drop = new Set(HISTORY_FIELDS[module].optional);
        warnings.push(`${module} via ${via}: Zoho refused the full field list; read without ${[...drop].join(', ')}`);
        page--;
        continue;
      }
      if (r.status === 400 && page === 1 && via === 'Contacts') {
        // refused outright, not a passing failure: the query itself is not one Zoho accepts
        warnings.push(`${module} via contacts: Zoho does not accept this query (400); ${module === 'Deals' ? 'deals were not read' : 'only activities on leads were read'}`);
        return rows;
      }
      if (r.status !== 200) throw new BadRequestException(`Zoho ${module} (${via}) page ${page} answered ${r.status}`);
      const data = Array.isArray(r.body?.data) ? (r.body!.data as Record<string, unknown>[]) : [];
      for (const d of data) {
        const row = toActivityRow(module, d, coqlParentRef(module, via, d), names);
        if (row) rows.push(row);
      }
      const info = (r.body?.info ?? {}) as Record<string, unknown>;
      if (!info.more_records || !data.length) break;
      const next = String(data[data.length - 1].id);
      if (!/^\d+$/.test(next) || next === last) throw new BadRequestException(`Zoho ${module}: paging did not advance`);
      last = next;
      if (page === MAX_PAGES) throw new BadRequestException(`Zoho ${module} has more than ${MAX_PAGES * PAGE} records — stopped`);
    }
    return rows;
  }

  /**
   * Notes are not a COQL module: the list API, most recently changed first, at most 2,000 per
   * read. In a sync, more than that changed in one window is a FAILURE (the cursor stays, nothing
   * is skipped); the full history load says so and keeps the newest 2,000.
   */
  private async readNotes(sinceLiteral: string | null, names: Map<string, string>, warnings: string[]): Promise<ActivityRow[]> {
    const rows: ActivityRow[] = [];
    const seen = new Set<string>();
    for (let page = 1; page <= NOTE_MAX_PAGES; page++) {
      const r = await this.zoho.get(
        `/crm/v4/Notes?fields=${NOTE_FIELDS.join(',')}&per_page=${NOTE_PAGE}&page=${page}&sort_by=Modified_Time&sort_order=desc`,
      );
      if (r.status === 204) break;
      if (r.status !== 200) throw new BadRequestException(`Zoho Notes page ${page} answered ${r.status}`);
      const data = Array.isArray(r.body?.data) ? (r.body!.data as Record<string, unknown>[]) : [];
      let older = false;
      for (const d of data) {
        if (sinceLiteral && typeof d.Modified_Time === 'string' && Date.parse(d.Modified_Time) < Date.parse(sinceLiteral)) { older = true; break; }
        const row = toActivityRow('Notes', d, noteParentRef(d), names);
        if (row && !seen.has(row.zohoId)) { seen.add(row.zohoId); rows.push(row); }
      }
      const info = (r.body?.info ?? {}) as Record<string, unknown>;
      if (older || !info.more_records || !data.length) break;
      if (page === NOTE_MAX_PAGES) {
        const msg = `Notes: more than ${NOTE_MAX_PAGES * NOTE_PAGE} — Zoho's list stops there`;
        if (sinceLiteral) throw new BadRequestException(`${msg}; this run is not counted, so nothing is skipped`);
        warnings.push(`${msg}; the newest ${NOTE_MAX_PAGES * NOTE_PAGE} were kept`);
      }
    }
    return rows;
  }

  /** Keyed upsert by (module, zoho id), then every row re-joined to the customer it belongs to now. */
  private async saveActivities(rows: ActivityRow[]): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};
    for (const r of rows) counts[r.module] = (counts[r.module] ?? 0) + 1;
    const COLS = 13;
    for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
      const chunk = rows.slice(i, i + UPSERT_CHUNK);
      const values: unknown[] = [];
      const tuples = chunk.map((r, j) => {
        values.push(r.module, r.zohoId, r.parentRef, r.title, r.body, r.kind, r.status, r.occurredAt, r.durationSec, r.amount, r.zohoOwner, r.zohoCreatedAt, r.zohoModifiedAt);
        const b = j * COLS;
        return `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7}, $${b + 8}::timestamptz, $${b + 9}::int, $${b + 10}::numeric, $${b + 11}, $${b + 12}::timestamptz, $${b + 13}::timestamptz, now())`;
      });
      await this.prisma.$executeRawUnsafe(
        `INSERT INTO "zoho_activities" ("module", "zoho_id", "parent_ref", "title", "body", "kind", "status", "occurred_at", "duration_sec", "amount", "zoho_owner", "zoho_created_at", "zoho_modified_at", "synced_at")
         VALUES ${tuples.join(', ')}
         ON CONFLICT ("module", "zoho_id") DO UPDATE SET
           "parent_ref" = EXCLUDED."parent_ref", "title" = EXCLUDED."title", "body" = EXCLUDED."body", "kind" = EXCLUDED."kind",
           "status" = EXCLUDED."status", "occurred_at" = EXCLUDED."occurred_at", "duration_sec" = EXCLUDED."duration_sec",
           "amount" = EXCLUDED."amount", "zoho_owner" = EXCLUDED."zoho_owner", "zoho_modified_at" = EXCLUDED."zoho_modified_at", "synced_at" = now()`,
        ...values,
      );
    }
    await this.importer.relinkActivities();
    return counts;
  }
}
