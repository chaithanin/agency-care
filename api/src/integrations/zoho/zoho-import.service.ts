import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { ZohoService } from './zoho.service';
import { intakeTarget } from '../../online-sale/online-sale.rules';
import {
  CONTACT_FIELDS, CustomerIndex, DryRunReport, LEAD_FIELDS, OWNER_MAP, PLACE_FIELDS, ZohoModule, ZohoRecord, attributionFrom,
  blanksToFill, buildIndex, buildReport, classify, customerFromZoho, emailKeysOf, externalIdOf, interestFrom,
  phoneKeysOf, placeChange, placeFrom, scopeOf, zohoNumbers,
} from './zoho-import.rules';
import { keepNumbers, readAllPhoneKeys } from '../../customer-lead/customer-phones.store';

const IMPORT_SOURCE = 'zoho_import';
/** A created customer someone touched after this long is theirs now: undo leaves it and lists it. */
const EDIT_GRACE_MS = 60_000;

export interface ImportResult {
  batchId: string;
  created: number;
  linked: number;
  alreadyImported: number;
  review: number;
  skippedDuplicated: number;
  remaining: number;
  ownerMissing: string[];
  /** A large run continues in the background; the batch list shows when it is done. */
  running?: boolean;
}

/** Above this, a run continues in the background: ~8,400 records take longer than one request may. */
const BACKGROUND_ABOVE = 200;

/** How long one claim holds other writers off; a long run renews it as it goes. */
const RUN_CLAIM_MS = 15 * 60_000;

const DRY_RUN_SOURCE = 'zoho_dry_run';
/** 2,000 a page; a cap far above today's ~8,700 records so a loop can never run away. */
const MAX_PAGES = 50;
const PAGE = 2000;

/**
 * Stage 1 of the import plan — the dry run (approved 2026-11-26). Reads every Zoho lead and contact
 * and every Agency Care customer, decides what WOULD happen to each Zoho record, and keeps only
 * the counts. It writes no customer, lead, task or notification: the one row it writes is the
 * report itself, in `import_batches` with status `dry_run`.
 */
@Injectable()
export class ZohoImportService {
  private readonly logger = new Logger(ZohoImportService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly zoho: ZohoService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Every record of a module, paged by id (keyset): `where id > <last id> order by id`. Each record
   * is kept once by its id, and the total is checked against Zoho's own count — a read that does
   * not add up is reported as incomplete, never as figures.
   */
  /** Is a dry run or import running? The sync waits for it rather than write beside it. */
  get busy(): boolean {
    return this.running;
  }

  /**
   * A read with the place fields added, asked once more without them if Zoho refuses it (400): a
   * city must never be the reason a lead does not arrive. `fields` is what Zoho accepted.
   */
  async readWithPlace<R extends { status: number }>(
    module: ZohoModule, fields: readonly string[], read: (fields: readonly string[]) => Promise<R>, warnings?: string[],
  ): Promise<{ r: R; fields: readonly string[] }> {
    const all = [...fields, ...PLACE_FIELDS];
    const r = await read(all);
    if (r.status !== 400) return { r, fields: all };
    const note = `${module}: Zoho refused ${PLACE_FIELDS.join(', ')}; read without them`;
    if (warnings) warnings.push(note);
    else this.logger.warn(note);
    return { r: await read(fields), fields };
  }

  /**
   * `changedSince` (stage 4) adds `Modified_Time >= …`: only what Zoho changed since then. The count
   * check then compares against nothing — Zoho has no count for a filter — and is left null.
   * `place` adds the place fields, if Zoho has them.
   */
  async readAll(
    module: ZohoModule, fields: readonly string[], changedSince?: string, place?: { warnings?: string[] },
  ): Promise<{ rows: Record<string, unknown>[]; zohoCount: number | null }> {
    const byId = new Map<string, Record<string, unknown>>();
    let last = '0';
    let asked = fields;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const where = changedSince ? `(id > ${last} and Modified_Time >= '${changedSince}')` : `id > ${last}`;
      const read = (f: readonly string[]) => this.zoho.coql(`select ${f.join(', ')} from ${module} where ${where} order by id asc limit ${PAGE}`);
      // the first page settles which fields the rest are asked for
      const got = place && page === 1 ? await this.readWithPlace(module, fields, read, place.warnings) : { r: await read(asked), fields: asked };
      asked = got.fields;
      const r = got.r;
      if (r.status === 204) break;
      if (r.status !== 200) throw new BadRequestException(`Zoho ${module} page ${page} answered ${r.status}`);
      const data = Array.isArray(r.body?.data) ? (r.body!.data as Record<string, unknown>[]) : [];
      for (const d of data) byId.set(String(d.id), d);
      const info = (r.body?.info ?? {}) as Record<string, unknown>;
      if (!info.more_records || !data.length) break;
      const next = String(data[data.length - 1].id);
      if (!/^\d+$/.test(next) || next === last) throw new BadRequestException(`Zoho ${module}: paging did not advance`);
      last = next;
      if (page === MAX_PAGES) throw new BadRequestException(`Zoho ${module} has more than ${MAX_PAGES * PAGE} records — stopped`);
    }
    if (changedSince) return { rows: [...byId.values()], zohoCount: null };
    const c = await this.zoho.get(`/crm/v4/${module}/actions/count`);
    const zohoCount = c.status === 200 && typeof c.body?.count === 'number' ? (c.body.count as number) : null;
    return { rows: [...byId.values()], zohoCount };
  }

  toRecord(module: ZohoModule, d: Record<string, unknown>, names: Map<string, string>): ZohoRecord {
    const owner = (d.Owner ?? {}) as Record<string, unknown>;
    const s = (k: string) => (typeof d[k] === 'string' ? (d[k] as string) : null);
    return {
      module,
      id: String(d.id),
      email: s('Email'),
      altEmails: [s('Email_FB_Profile')],
      phones: [s('Phone'), s('Mobile'), s('Whatsapp_Number'), s('Phone_FB_Profile')],
      leadSource: s('Lead_Source'),
      leadStatus: s('Lead_Status'),
      ownerId: owner.id ? String(owner.id) : null,
      // COQL gives the owner's id only; the name comes from Zoho's user list
      ownerName: owner.name ? String(owner.name) : owner.id ? names.get(String(owner.id)) ?? null : null,
      createdTime: s('Created_Time'),
      hasAdCampaign: !!s('Ad_Campaign'),
      hasLeadForm: !!s('Lead_Form'),
      hasSocialLeadId: !!s('leadchain0__Social_Lead_ID'),
    };
  }

  async dryRun(userId: string): Promise<DryRunReport> {
    if (this.running) throw new ConflictException('A dry run is already running');
    this.running = true;
    const started = Date.now();
    try {
      const [leads, contacts, usersRes, customers] = await Promise.all([
        this.readAll('Leads', LEAD_FIELDS),
        this.readAll('Contacts', CONTACT_FIELDS),
        this.zoho.get('/crm/v4/users?type=AllUsers&per_page=200'),
        this.prisma.customerLead.findMany({ select: { id: true, email: true, phone: true, mobile: true, externalRecordId: true } }),
      ]);
      const stored = await this.storedPhoneKeys();
      const userRows = (usersRes.body?.users as Record<string, unknown>[]) ?? [];
      const users = new Map<string, boolean>(userRows.map((u) => [String(u.id), u.status === 'active']));
      const names = new Map<string, string>(userRows.map((u) => [String(u.id), String(u.full_name ?? u.email ?? u.id)]));
      const records = [
        ...leads.rows.map((d) => this.toRecord('Leads', d, names)),
        ...contacts.rows.map((d) => this.toRecord('Contacts', d, names)),
      ];
      const report = buildReport(records, buildIndex(customers, stored), users, new Date());
      report.integrity = {
        Leads: { read: leads.rows.length, zoho: leads.zohoCount, ok: leads.zohoCount === leads.rows.length },
        Contacts: { read: contacts.rows.length, zoho: contacts.zohoCount, ok: contacts.zohoCount === contacts.rows.length },
      };

      const o = report.outcomes;
      await this.prisma.importBatch.create({
        data: {
          entity: 'customer_lead',
          source: DRY_RUN_SOURCE,
          importedByUserId: userId,
          totalCount: report.totals.read,
          createdCount: o.new + o.new_no_contact,
          updatedCount: o.update_existing + o.link_email + o.link_phone,
          skippedCount: o.excluded_duplicated,
          errorCount: o.review_conflict + o.review_multiple,
          errors: report as never,
          status: 'dry_run',
        },
      });
      this.audit.log(userId, 'create', 'zoho_dry_run', undefined, { read: report.totals.read, ms: Date.now() - started });
      this.logger.log(`Zoho dry run: ${report.totals.read} records read in ${Date.now() - started} ms; nothing imported`);
      return report;
    } finally {
      this.running = false;
    }
  }

  /**
   * Stage 2 — the import (plan approved 26 Nov; the first run is limited to 50 records). Oldest
   * first, so where Zoho holds the same person twice the oldest becomes the customer and the later
   * ones join it. Writes customers, their attribution / interest records and link records only —
   * directly, never through the customer screen's create, so no notification, workflow or
   * reminder fires; and no follow-up date is set, so no reminder job ever picks one up.
   * Refuses unless every Zoho record was read exactly once.
   */
  async runImport(userId: string, limit: number): Promise<ImportResult> {
    if (this.running) throw new ConflictException('A dry run or import is already running');
    if (!Number.isInteger(limit) || limit < 1) throw new BadRequestException('limit must be a positive whole number');
    this.running = true;
    let background = false;
    let claim: Date | null = null;
    try {
      // the sync writes the same customers: never both at once, on any instance (review, 2026-11-27)
      claim = await this.claimRun();
      const [leads, contacts, usersRes, customers] = await Promise.all([
        this.readAll('Leads', LEAD_FIELDS, undefined, {}),
        this.readAll('Contacts', CONTACT_FIELDS, undefined, {}),
        this.zoho.get('/crm/v4/users?type=AllUsers&per_page=200'),
        this.prisma.customerLead.findMany({ select: { id: true, email: true, phone: true, mobile: true, externalRecordId: true } }),
      ]);
      for (const [m, r] of [['Leads', leads], ['Contacts', contacts]] as const) {
        if (r.zohoCount !== r.rows.length) throw new BadRequestException(`Zoho ${m}: read ${r.rows.length}, Zoho counts ${r.zohoCount} — not importing`);
      }
      const names = new Map<string, string>(((usersRes.body?.users as Record<string, unknown>[]) ?? []).map((u) => [String(u.id), String(u.full_name ?? u.id)]));

      // owner names → employee ids, resolved now; a code that matches nobody leaves those leads unassigned
      const codes = [...new Set(Object.values(OWNER_MAP))];
      const emps = await this.prisma.employee.findMany({ where: { code: { in: codes } }, select: { id: true, code: true } });
      const empByCode = new Map(emps.map((e) => [e.code, e.id]));
      const ownerMissing = codes.filter((c) => !empByCode.has(c));

      const raw = [
        ...leads.rows.map((d) => ({ module: 'Leads' as ZohoModule, d })),
        ...contacts.rows.map((d) => ({ module: 'Contacts' as ZohoModule, d })),
      ].map((x) => ({ ...x, r: this.toRecord(x.module, x.d, names) }))
        .sort((a, b) => String(a.r.createdTime ?? '').localeCompare(String(b.r.createdTime ?? '')) || a.r.id.localeCompare(b.r.id));

      const batch = await this.prisma.importBatch.create({
        data: { entity: 'customer_lead', source: IMPORT_SOURCE, importedByUserId: userId, status: 'running', fileName: `zoho limit ${limit}` },
      });
      const idx: CustomerIndex = buildIndex(customers, await this.storedPhoneKeys());
      // Zoho records already joined to an existing customer by an earlier run count as imported
      const priorLinks = await this.prisma.customerRecord.findMany({ where: { kind: 'zoho_link' }, select: { customerLeadId: true, data: true } });
      for (const l of priorLinks) {
        const zid = (l.data as Record<string, unknown>)?.zohoId;
        if (typeof zid === 'string') idx.byExternal.set(zid, l.customerLeadId);
      }
      const res: ImportResult = { batchId: batch.id, created: 0, linked: 0, alreadyImported: 0, review: 0, skippedDuplicated: 0, remaining: 0, ownerMissing };
      const reviewIds: string[] = [];
      const now = new Date();
      let done = 0;

      const work = async () => {
      for (const { module, d, r } of raw) {
        const { outcome, customerId } = classify(r, idx);
        if (outcome === 'excluded_duplicated') { res.skippedDuplicated++; continue; }
        if (outcome === 'update_existing') { res.alreadyImported++; continue; }
        if (outcome === 'review_conflict' || outcome === 'review_multiple') { res.review++; reviewIds.push(externalIdOf(r)); continue; }
        if (done >= limit) { res.remaining++; continue; }

        if ((outcome === 'link_email' || outcome === 'link_phone') && customerId) {
          await this.linkZohoRecord(customerId, d, r, outcome === 'link_email' ? 'email' : 'phone', batch.id, userId, idx);
          res.linked++; done++;
          continue;
        }

        // a new Online Lead
        await this.createOnlineLead(module, d, r, { batchId: batch.id, userId, now, empByCode }, idx);
        res.created++; done++;
        // progress for the batch list while a large run is under way
        if (background && done % 200 === 0) {
          await this.prisma.importBatch.update({ where: { id: batch.id }, data: { createdCount: res.created, updatedCount: res.linked } }).catch(() => undefined);
        }
      }

      await this.prisma.importBatch.update({
        where: { id: batch.id },
        data: {
          status: 'completed', totalCount: raw.length, createdCount: res.created, updatedCount: res.linked,
          skippedCount: res.skippedDuplicated + res.alreadyImported, errorCount: res.review,
          errors: { result: res, reviewIds: reviewIds.slice(0, 500) } as never,
        },
      });
      this.audit.log(userId, 'create', 'zoho_import', batch.id, { created: res.created, linked: res.linked, limit });
      this.logger.log(`Zoho import ${batch.id}: created ${res.created}, linked ${res.linked}, remaining ${res.remaining}`);
      return res;
      };

      if (limit > BACKGROUND_ABOVE) {
        background = true;
        void work()
          .catch(async (e) => {
            this.logger.error(`Zoho import ${batch.id} failed: ${(e as Error).message}`);
            await this.prisma.importBatch.update({
              where: { id: batch.id },
              data: { status: 'failed', createdCount: res.created, updatedCount: res.linked, errors: { result: res, error: (e as Error).message } as never },
            }).catch(() => undefined);
          })
          .finally(async () => { await this.releaseRun(claim); this.running = false; });
        return { ...res, running: true };
      }
      return await work();
    } finally {
      if (!background) {
        await this.releaseRun(claim);
        this.running = false;
      }
    }
  }

  // ─── one writer at a time, across instances (security review, 2026-11-27) ───

  /**
   * Claim the right to write customers from Zoho. The import, a review decision, an Undo and the
   * 30-minute sync all take it: each builds its own match index, nothing unique stops two of them
   * creating the same lead, and a canary is a second instance. One UPDATE … WHERE, so of two asking
   * together exactly one wins. Returns the claim (to renew or release it), or null when there is no
   * Zoho connection row at all — then no sync can be running either.
   */
  async claimRun(): Promise<Date | null> {
    const now = new Date();
    const until = new Date(now.getTime() + RUN_CLAIM_MS);
    const r = await this.prisma.integrationConnection.updateMany({
      where: { provider: 'zoho', OR: [{ syncRunningUntil: null }, { syncRunningUntil: { lt: now } }] },
      data: { syncRunningUntil: until },
    });
    if (r.count === 1) return until;
    const row = await this.prisma.integrationConnection.findUnique({ where: { provider: 'zoho' }, select: { id: true } });
    if (!row) return null;
    throw new ConflictException('Zoho data is being synced or imported right now — try again in a few minutes');
  }

  /** Hold the claim longer. Only the holder can: a claim that lapsed to someone else stops this run. */
  async renewRun(claim: Date | null): Promise<Date | null> {
    if (!claim) return null;
    const until = new Date(Date.now() + RUN_CLAIM_MS);
    const r = await this.prisma.integrationConnection.updateMany({
      where: { provider: 'zoho', syncRunningUntil: claim },
      data: { syncRunningUntil: until },
    });
    if (r.count !== 1) throw new ConflictException('This run took too long and another run has started — stopped');
    return until;
  }

  /** Let go — only of our own claim, never another run's. */
  async releaseRun(claim: Date | null) {
    if (!claim) return;
    await this.prisma.integrationConnection.updateMany({
      where: { provider: 'zoho', syncRunningUntil: claim },
      data: { syncRunningUntil: null },
    }).catch(() => undefined);
  }

  /**
   * Re-decide which customer every copied Zoho activity belongs to, from scratch: the customer
   * carrying its parent's Zoho id, else the customer a `zoho_link` joined it to, else (a note on a
   * Zoho deal) the deal's customer — else nobody. Recomputed rather than only filled, so an undone
   * link or an activity moved to another lead in Zoho never stays on the wrong customer.
   */
  async relinkActivities() {
    await this.prisma.$executeRawUnsafe(
      `UPDATE "zoho_activities" a SET "customer_lead_id" = t."cid"
         FROM (
           SELECT x."module", x."zoho_id", COALESCE(
             (SELECT c."id" FROM "customer_leads" c WHERE c."external_record_id" IN (x."lead_ref", x."contact_ref", x."parent_ref") ORDER BY c."created_at" LIMIT 1),
             (SELECT r."customer_lead_id" FROM "customer_records" r
               WHERE r."kind" = 'zoho_link' AND r."data"->>'zohoId' IN (x."lead_ref", x."contact_ref", x."parent_ref") ORDER BY r."created_at" LIMIT 1),
             -- a note whose parent's module Zoho did not name may be on a Zoho deal
             (SELECT d."customer_lead_id" FROM "zoho_activities" d WHERE d."module" = 'Deals' AND d."zoho_id" = x."any_id" LIMIT 1)
           ) AS "cid"
           FROM (
             -- 'zoho:*:<id>' (a note, module unknown) is tried as a lead, a contact and a deal: Zoho
             -- record ids are unique across modules, so at most one of them can match
             SELECT y.*,
                    CASE WHEN y."parent_ref" LIKE 'zoho:*:%' THEN 'zoho:Leads:' || substr(y."parent_ref", 8) END AS "lead_ref",
                    CASE WHEN y."parent_ref" LIKE 'zoho:*:%' THEN 'zoho:Contacts:' || substr(y."parent_ref", 8) END AS "contact_ref",
                    CASE WHEN y."parent_ref" LIKE 'zoho:*:%' THEN substr(y."parent_ref", 8) END AS "any_id"
               FROM "zoho_activities" y
           ) x
          WHERE x."parent_ref" IS NULL OR x."parent_ref" NOT LIKE 'zoho:Deals:%'
         ) t
        WHERE a."module" = t."module" AND a."zoho_id" = t."zoho_id" AND a."customer_lead_id" IS DISTINCT FROM t."cid"`,
    );
    await this.prisma.$executeRawUnsafe(
      `UPDATE "zoho_activities" n SET "customer_lead_id" = (
          SELECT d."customer_lead_id" FROM "zoho_activities" d
           WHERE d."module" = 'Deals' AND n."parent_ref" = 'zoho:Deals:' || d."zoho_id" LIMIT 1)
        WHERE n."parent_ref" LIKE 'zoho:Deals:%'
          AND n."customer_lead_id" IS DISTINCT FROM (
          SELECT d."customer_lead_id" FROM "zoho_activities" d
           WHERE d."module" = 'Deals' AND n."parent_ref" = 'zoho:Deals:' || d."zoho_id" LIMIT 1)`,
    );
  }

  /**
   * Join a Zoho record to an existing customer (one key, one customer): fill only the customer's
   * BLANK email / phone / mobile, and keep a `zoho_link` record. Shared by the import and the sync,
   * so the two can never join by different rules.
   */
  async linkZohoRecord(customerId: string, d: Record<string, unknown>, r: ZohoRecord, by: string, batchId: string, userId: string, idx?: CustomerIndex) {
    const existing = await this.prisma.customerLead.findUnique({ where: { id: customerId }, select: { email: true, phone: true, mobile: true } });
    const fill = existing ? blanksToFill(existing, d) : {};
    if (Object.keys(fill).length) await this.prisma.customerLead.update({ where: { id: customerId }, data: fill });
    const addedPhones = existing ? await this.keepZohoNumbers(customerId, { phone: existing.phone || fill.phone, mobile: existing.mobile || fill.mobile }, d) : [];
    await this.prisma.customerRecord.create({
      data: {
        customerLeadId: customerId, kind: 'zoho_link', createdById: userId,
        data: {
          zohoId: externalIdOf(r), by, filled: fill, importBatchId: batchId, attribution: attributionFrom(d), interest: interestFrom(d), place: placeFrom(d),
          // the further numbers this link added, so Undo takes exactly those away again
          ...(addedPhones.length ? { addedPhones } : {}),
        } as never,
      },
    });
    idx?.byExternal.set(externalIdOf(r), customerId);
  }

  /**
   * The Zoho numbers that are not the customer's Telephone or Mobile (`own`, as they are after the
   * fill), kept as the customer's further numbers, source Zoho (owner, 2026-12-15 #11). Idempotent, and
   * never stops the import: a failure is logged. Returns the numbers it added.
   */
  async keepZohoNumbers(customerId: string, own: { phone?: string | null; mobile?: string | null }, d: Record<string, unknown>): Promise<string[]> {
    return keepNumbers(this.prisma, customerId, own, zohoNumbers(d), 'zoho', {
      onError: (e) => this.logger.warn(`Zoho: further numbers of ${customerId} not kept: ${(e as Error)?.message ?? e}`),
    });
  }

  /** The customers' further numbers as match keys; none when they cannot be read (the matching is then as before). */
  async storedPhoneKeys() {
    return readAllPhoneKeys(this.prisma, (e) => this.logger.warn(`Zoho: further numbers not read for matching: ${(e as Error)?.message ?? e}`));
  }

  /**
   * A new Online Lead from a Zoho record, written directly — never through the customer screen's
   * create — so no notification, workflow or reminder fires, and no follow-up date is set. Shared by
   * the import and the sync.
   */
  async createOnlineLead(
    module: ZohoModule, d: Record<string, unknown>, r: ZohoRecord,
    ctx: { batchId: string; userId: string; now: Date; empByCode: Map<string, string>; withResponseTarget?: boolean }, idx?: CustomerIndex,
  ): Promise<string> {
    const ownerName = r.ownerName ?? '';
    const empId = OWNER_MAP[ownerName] ? ctx.empByCode.get(OWNER_MAP[ownerName]) : undefined;
    const scope = scopeOf(r.createdTime, module === 'Leads' ? r.leadStatus : null, ctx.now);
    const row = customerFromZoho(module, d, { ownerIds: empId ? [empId] : [], batchId: ctx.batchId, userId: ctx.userId, now: ctx.now, scope });
    const created = await this.prisma.customerLead.create({
      // owner_name stays blank: a free-text owner makes a lead count as owned, and these must
      // reach the unassigned list (decision 4). The Zoho owner is kept as a record below.
      data: {
        ...row,
        ownerName: null,
        // Online Sale (2026-11-27): a lead the SYNC brings in is answered within 1 hour of when it
        // reached Zoho; the November import and review decisions are history and get no target
        ...(ctx.withResponseTarget ? { responseDueAt: intakeTarget(r.createdTime ? new Date(r.createdTime) : null, ctx.now) } : {}),
      } as never,
      select: { id: true },
    });
    const att = attributionFrom(d);
    if (att) await this.prisma.customerRecord.create({ data: { customerLeadId: created.id, kind: 'attribution', data: att as never, createdById: ctx.userId } });
    const interest = interestFrom(d);
    if (interest) await this.prisma.customerRecord.create({ data: { customerLeadId: created.id, kind: 'zoho_interest', data: interest as never, createdById: ctx.userId } });
    if (r.ownerName) await this.prisma.customerRecord.create({ data: { customerLeadId: created.id, kind: 'zoho_owner', data: { name: r.ownerName } as never, createdById: ctx.userId } });
    const place = placeFrom(d);
    if (place) await this.prisma.customerRecord.create({ data: { customerLeadId: created.id, kind: 'zoho_place', data: { zohoId: externalIdOf(r), ...place } as never, createdById: ctx.userId } });
    // the numbers that did not fit Telephone and Mobile (Undo deletes the customer, and these with it)
    await this.keepZohoNumbers(created.id, row, d);
    if (idx) {
      // later Zoho records with the same email or phone join this customer (oldest first)
      idx.byExternal.set(externalIdOf(r), created.id);
      for (const e of emailKeysOf(r)) if (!idx.byEmail.has(e)) idx.byEmail.set(e, new Set([created.id]));
      for (const p of phoneKeysOf(r.phones)) if (!idx.byPhone.has(p)) idx.byPhone.set(p, new Set([created.id]));
    }
    return created.id;
  }

  /**
   * Keep the city, country and first web page of a Zoho record already here up to date. Writes only
   * the customer's Zoho records, never the customer: a seller's own fields and "last edited" stay.
   */
  async savePlace(customerId: string, zohoId: string, d: Record<string, unknown>, userId: string): Promise<boolean> {
    const place = placeFrom(d);
    if (!place) return false;
    const rows = await this.prisma.customerRecord.findMany({
      where: { customerLeadId: customerId, kind: { in: ['zoho_link', 'zoho_place'] } }, select: { id: true, kind: true, data: true },
    });
    const change = placeChange(rows, zohoId, place);
    if (!change) return false;
    if ('create' in change) await this.prisma.customerRecord.create({ data: { customerLeadId: customerId, kind: 'zoho_place', data: change.create as never, createdById: userId } });
    else await this.prisma.customerRecord.update({ where: { id: change.id }, data: { data: change.data as never } });
    return true;
  }

  /** OWNER_MAP's employee codes → employee ids, as they are now. */
  async ownerEmployees(): Promise<Map<string, string>> {
    const codes = [...new Set(Object.values(OWNER_MAP))];
    const emps = await this.prisma.employee.findMany({ where: { code: { in: codes } }, select: { id: true, code: true } });
    return new Map(emps.map((e) => [e.code as string, e.id]));
  }

  /**
   * Every key the import and the sync match on: customers' own ids, emails and phones, plus the
   * Zoho records already joined to a customer by a `zoho_link`.
   */
  async matchIndex(): Promise<CustomerIndex> {
    const idx = buildIndex(
      await this.prisma.customerLead.findMany({ select: { id: true, email: true, phone: true, mobile: true, externalRecordId: true } }),
      await this.storedPhoneKeys(),
    );
    const links = await this.prisma.customerRecord.findMany({ where: { kind: 'zoho_link' }, select: { customerLeadId: true, data: true } });
    for (const l of links) {
      const zid = (l.data as Record<string, unknown>)?.zohoId;
      if (typeof zid === 'string') idx.byExternal.set(zid, l.customerLeadId);
    }
    return idx;
  }

  /**
   * Undo one import batch: the customers it created (unless a person has since edited them or
   * given them a deal, task, visit or appointment — those are listed and kept), and the links it
   * made (blank fields it filled are put back to blank if still unchanged).
   */
  /**
   * Repair (26 Nov): #406 wrote the Zoho owner's name into `owner_name`, and the customer list counts
   * a lead with any `owner_name` as owned — so ~4,000 leads with no seller left the unassigned
   * list. Moves each name into a `zoho_owner` record (kept, shown on the customer) and clears
   * `owner_name` on Zoho imports. Only rows this import created; idempotent.
   */
  async repairOwnerNames(userId: string) {
    const stale = await this.prisma.customerLead.findMany({
      where: { dataSource: 'zoho_import', ownerName: { not: null } },
      select: { id: true, ownerName: true },
    });
    if (!stale.length) return { moved: 0 };
    const ids = stale.map((s) => s.id);
    const have = new Set((await this.prisma.customerRecord.findMany({
      where: { kind: 'zoho_owner', customerLeadId: { in: ids } }, select: { customerLeadId: true },
    })).map((r) => r.customerLeadId));
    const toCreate = stale.filter((s) => s.ownerName && !have.has(s.id));
    if (toCreate.length) {
      await this.prisma.customerRecord.createMany({
        data: toCreate.map((s) => ({ customerLeadId: s.id, kind: 'zoho_owner', data: { name: s.ownerName } as never, createdById: userId })),
      });
    }
    await this.prisma.customerLead.updateMany({ where: { id: { in: ids }, dataSource: 'zoho_import' }, data: { ownerName: null } });
    this.audit.log(userId, 'update', 'zoho_import', undefined, { action: 'repair_owner_names', moved: ids.length });
    return { moved: ids.length };
  }

  async undoImport(userId: string, batchId: string) {
    const claim = await this.claimRun();
    try {
      const out = await this.undoImportClaimed(userId, batchId);
      // the activities of removed customers and undone links let go of them now, not at the next sync
      await this.relinkActivities().catch((e) => this.logger.warn(`Zoho history relink after undo: ${(e as Error).message}`));
      return out;
    } finally {
      await this.releaseRun(claim);
    }
  }

  private async undoImportClaimed(userId: string, batchId: string) {
    const batch = await this.prisma.importBatch.findUnique({ where: { id: batchId } });
    if (!batch || batch.source !== IMPORT_SOURCE) throw new BadRequestException('Not a Zoho import batch');
    if (batch.status === 'rolled_back') return { removed: 0, kept: [], unlinked: 0 };

    const created = await this.prisma.customerLead.findMany({
      where: { importBatchId: batchId, dataSource: 'zoho_import' },
      select: { id: true, updatedAt: true, importedAt: true },
    });
    const ids = created.map((c) => c.id);
    const [deals, tasks, visits, appts] = ids.length ? await Promise.all([
      this.prisma.booking.findMany({ where: { leadId: { in: ids } }, select: { leadId: true } }),
      this.prisma.task.findMany({ where: { customerLeadId: { in: ids } }, select: { customerLeadId: true } }),
      this.prisma.officeVisit.findMany({ where: { leadId: { in: ids } }, select: { leadId: true } }),
      this.prisma.appointment.findMany({ where: { leadId: { in: ids } }, select: { leadId: true } }),
    ]) : [[], [], [], []];
    const used = new Set<string>([
      ...deals.map((x) => x.leadId), ...tasks.map((x) => x.customerLeadId), ...visits.map((x) => x.leadId), ...appts.map((x) => x.leadId),
    ].filter((x): x is string => !!x));
    const kept = created.filter((c) => used.has(c.id) || (c.importedAt && c.updatedAt.getTime() - c.importedAt.getTime() > EDIT_GRACE_MS)).map((c) => c.id);
    const removable = ids.filter((id) => !kept.includes(id));
    if (removable.length) {
      await this.prisma.customerRecord.deleteMany({ where: { customerLeadId: { in: removable } } });
      await this.prisma.customerLead.deleteMany({ where: { id: { in: removable } } });
    }

    const links = await this.prisma.customerRecord.findMany({ where: { kind: 'zoho_link', data: { path: ['importBatchId'], equals: batchId } } });
    for (const l of links) {
      const filled = ((l.data as Record<string, unknown>)?.filled ?? {}) as Record<string, string>;
      const cur = await this.prisma.customerLead.findUnique({ where: { id: l.customerLeadId }, select: { email: true, phone: true, mobile: true } });
      const reset: Record<string, null> = {};
      for (const [k, v] of Object.entries(filled)) if (cur && (cur as Record<string, unknown>)[k] === v) reset[k] = null;
      if (Object.keys(reset).length) await this.prisma.customerLead.update({ where: { id: l.customerLeadId }, data: reset });
      // the further numbers this link added (#11); one a person has since added or changed is not Zoho's any more
      const added = ((l.data as Record<string, unknown>)?.addedPhones ?? []) as unknown;
      if (Array.isArray(added) && added.length) {
        await this.prisma.customerPhone.deleteMany({ where: { customerLeadId: l.customerLeadId, source: 'zoho', normalized: { in: added.filter((x): x is string => typeof x === 'string') } } })
          .catch((e) => this.logger.warn(`Zoho undo: further numbers of ${l.customerLeadId} not removed: ${(e as Error).message}`));
      }
      await this.prisma.customerRecord.delete({ where: { id: l.id } });
    }

    await this.prisma.importBatch.update({ where: { id: batchId }, data: { status: 'rolled_back' } });
    this.audit.log(userId, 'delete', 'zoho_import', batchId, { removed: removable.length, kept: kept.length, unlinked: links.length });
    return { removed: removable.length, kept, unlinked: links.length };
  }

  // ─── Review: the Zoho records the import would not decide alone (one key → several customers) ───

  /** Every review case across completed batches, with the decisions already taken. */
  private async reviewState() {
    const batches = await this.prisma.importBatch.findMany({
      where: { source: IMPORT_SOURCE, status: 'completed' }, orderBy: { createdAt: 'asc' },
    });
    const caseBatch = new Map<string, string>();
    const decided = new Map<string, Record<string, unknown>>();
    for (const b of batches) {
      const e = (b.errors ?? {}) as Record<string, unknown>;
      for (const id of (e.reviewIds as string[] | undefined) ?? []) caseBatch.set(id, b.id);
      for (const [id, d] of Object.entries((e.reviewed as Record<string, Record<string, unknown>> | undefined) ?? {})) decided.set(id, d);
    }
    return { caseBatch, decided };
  }

  private async zohoRecordFor(zohoId: string, names: Map<string, string>) {
    const m = /^zoho:(Leads|Contacts):(\d+)$/.exec(zohoId);
    if (!m) throw new BadRequestException('Not a Zoho record id');
    const module = m[1] as ZohoModule;
    const fields = module === 'Leads' ? LEAD_FIELDS : CONTACT_FIELDS;
    const { r } = await this.readWithPlace(module, fields, (f) => this.zoho.get(`/crm/v4/${module}/${m[2]}?fields=${f.join(',')}`));
    const d = ((r.body?.data as Record<string, unknown>[] | undefined) ?? [])[0];
    if (r.status !== 200 || !d) return null;
    return { module, d, rec: this.toRecord(module, d, names) };
  }

  async zohoUserNames() {
    const u = await this.zoho.get('/crm/v4/users?type=AllUsers&per_page=200');
    return new Map<string, string>(((u.body?.users as Record<string, unknown>[]) ?? []).map((x) => [String(x.id), String(x.full_name ?? x.id)]));
  }

  /** The customers a Zoho record's email or phone points at, and which key matched each. */
  private async customerIndex(): Promise<CustomerIndex> {
    return buildIndex(await this.prisma.customerLead.findMany({ select: { id: true, email: true, phone: true, mobile: true } }), await this.storedPhoneKeys());
  }

  private async candidatesFor(rec: ZohoRecord, given?: CustomerIndex) {
    const idx = given ?? (await this.customerIndex());
    const why = new Map<string, Set<string>>();
    for (const e of emailKeysOf(rec)) for (const id of idx.byEmail.get(e) ?? []) why.set(id, (why.get(id) ?? new Set()).add('email'));
    for (const p of phoneKeysOf(rec.phones)) for (const id of idx.byPhone.get(p) ?? []) why.set(id, (why.get(id) ?? new Set()).add('phone'));
    return why;
  }

  /**
   * The open review cases (owner, 2026-11-26: "make the review screen for the 28"). Zoho's record
   * is read live, beside the Agency Care customers its email or phone matches. Managers and
   * administrators see this — the same people who see every customer.
   */
  async reviewList() {
    const { caseBatch, decided } = await this.reviewState();
    const open = [...caseBatch.keys()].filter((id) => !decided.has(id));
    const names = await this.zohoUserNames();
    const idx = open.length ? await this.customerIndex() : null;
    const cases = [];
    for (const zohoId of open) {
      const z = await this.zohoRecordFor(zohoId, names);
      if (!z) { cases.push({ zohoId, missingInZoho: true, zoho: null, candidates: [] }); continue; }
      const why = await this.candidatesFor(z.rec, idx ?? undefined);
      const rows = why.size ? await this.prisma.customerLead.findMany({
        where: { id: { in: [...why.keys()] } },
        select: { id: true, name: true, email: true, phone: true, mobile: true, leadType: true, source: true, status: true, ownerIds: true, dataSource: true, dataScope: true, createdAt: true },
      }) : [];
      const empIds = [...new Set(rows.flatMap((r) => r.ownerIds ?? []))];
      const emps = empIds.length ? await this.prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, name: true } }) : [];
      const empName = new Map(emps.map((e) => [e.id, e.name]));
      const s = (k: string) => (typeof z.d[k] === 'string' ? (z.d[k] as string) : null);
      cases.push({
        zohoId,
        missingInZoho: false,
        zoho: {
          module: z.module,
          name: s('Full_Name') ?? [s('First_Name'), s('Last_Name')].filter(Boolean).join(' '),
          email: s('Email'), fbEmail: s('Email_FB_Profile'),
          phone: s('Phone'), mobile: s('Mobile'), whatsapp: s('Whatsapp_Number'), fbPhone: s('Phone_FB_Profile'),
          leadSource: s('Lead_Source'), leadStatus: s('Lead_Status'), owner: z.rec.ownerName, created: s('Created_Time'),
        },
        candidates: rows.map((c) => ({
          ...c, matchedBy: [...(why.get(c.id) ?? [])], owners: (c.ownerIds ?? []).map((id) => empName.get(id) ?? id),
        })),
      });
    }
    return { open: cases, decided: decided.size };
  }

  /** One decision on one case: link to one of ITS candidates, create a new Online Lead, or skip. */
  async reviewDecide(userId: string, zohoId: string, body: { action?: string; customerId?: string }) {
    const claim = await this.claimRun();
    try {
      const out = await this.reviewDecideClaimed(userId, zohoId, body);
      if (out.customerId) await this.relinkActivities().catch((e) => this.logger.warn(`Zoho history relink after review: ${(e as Error).message}`));
      return out;
    } finally {
      await this.releaseRun(claim);
    }
  }

  private async reviewDecideClaimed(userId: string, zohoId: string, body: { action?: string; customerId?: string }) {
    const action = body?.action;
    if (action !== 'link' && action !== 'new' && action !== 'skip') throw new BadRequestException('action must be link, new or skip');
    const { caseBatch, decided } = await this.reviewState();
    const batchId = caseBatch.get(zohoId);
    if (!batchId) throw new BadRequestException('Not a review case');
    if (decided.has(zohoId)) throw new ConflictException('Already decided');

    let customerId: string | null = null;
    if (action !== 'skip') {
      const names = await this.zohoUserNames();
      const z = await this.zohoRecordFor(zohoId, names);
      if (!z) throw new BadRequestException('The record is no longer in Zoho');
      if (action === 'link') {
        const why = await this.candidatesFor(z.rec);
        if (!body.customerId || !why.has(body.customerId)) throw new BadRequestException('That customer is not one this Zoho record matches');
        customerId = body.customerId;
        const existing = await this.prisma.customerLead.findUnique({ where: { id: customerId }, select: { email: true, phone: true, mobile: true } });
        const fill = existing ? blanksToFill(existing, z.d) : {};
        if (Object.keys(fill).length) await this.prisma.customerLead.update({ where: { id: customerId }, data: fill });
        const addedPhones = existing ? await this.keepZohoNumbers(customerId, { phone: existing.phone || fill.phone, mobile: existing.mobile || fill.mobile }, z.d) : [];
        await this.prisma.customerRecord.create({
          data: {
            customerLeadId: customerId, kind: 'zoho_link', createdById: userId,
            data: {
              zohoId, by: 'review', filled: fill, importBatchId: batchId, attribution: attributionFrom(z.d), interest: interestFrom(z.d), place: placeFrom(z.d),
              ...(addedPhones.length ? { addedPhones } : {}),
            } as never,
          },
        });
      } else {
        const emps = await this.prisma.employee.findMany({ where: { code: { in: [...new Set(Object.values(OWNER_MAP))] } }, select: { id: true, code: true } });
        const empId = OWNER_MAP[z.rec.ownerName ?? ''] ? emps.find((e) => e.code === OWNER_MAP[z.rec.ownerName ?? ''])?.id : undefined;
        const now = new Date();
        const scope = scopeOf(z.rec.createdTime, z.module === 'Leads' ? z.rec.leadStatus : null, now);
        const row = customerFromZoho(z.module, z.d, { ownerIds: empId ? [empId] : [], batchId, userId, now, scope });
        const created = await this.prisma.customerLead.create({
          data: { ...row, ownerName: null } as never,
          select: { id: true },
        });
        customerId = created.id;
        await this.keepZohoNumbers(created.id, row, z.d);
        const att = attributionFrom(z.d);
        if (att) await this.prisma.customerRecord.create({ data: { customerLeadId: created.id, kind: 'attribution', data: att as never, createdById: userId } });
        const interest = interestFrom(z.d);
        if (interest) await this.prisma.customerRecord.create({ data: { customerLeadId: created.id, kind: 'zoho_interest', data: interest as never, createdById: userId } });
        if (z.rec.ownerName) await this.prisma.customerRecord.create({ data: { customerLeadId: created.id, kind: 'zoho_owner', data: { name: z.rec.ownerName } as never, createdById: userId } });
        const place = placeFrom(z.d);
        if (place) await this.prisma.customerRecord.create({ data: { customerLeadId: created.id, kind: 'zoho_place', data: { zohoId, ...place } as never, createdById: userId } });
      }
    }

    const b = await this.prisma.importBatch.findUnique({ where: { id: batchId } });
    const e = ((b?.errors ?? {}) as Record<string, unknown>);
    const reviewed = { ...((e.reviewed as Record<string, unknown>) ?? {}), [zohoId]: { action, customerId, by: userId, at: new Date().toISOString() } };
    await this.prisma.importBatch.update({ where: { id: batchId }, data: { errors: { ...e, reviewed } as never } });
    this.audit.log(userId, action === 'skip' ? 'update' : 'create', 'zoho_review', customerId ?? undefined, { zohoId, action });
    return { ok: true, action, customerId };
  }

  async importBatches() {
    const rows = await this.prisma.importBatch.findMany({ where: { source: IMPORT_SOURCE }, orderBy: { createdAt: 'desc' }, take: 20 });
    return rows.map((b) => ({
      id: b.id, at: b.createdAt, status: b.status, by: b.importedByUserId, created: b.createdCount, linked: b.updatedCount,
      review: b.errorCount, result: ((b.errors as Record<string, unknown>)?.result ?? null),
    }));
  }

  async latest(): Promise<{ report: DryRunReport | null; ranBy: string | null }> {
    const b = await this.prisma.importBatch.findFirst({
      where: { source: DRY_RUN_SOURCE, status: 'dry_run' },
      orderBy: { createdAt: 'desc' },
    });
    return { report: (b?.errors as unknown as DryRunReport) ?? null, ranBy: b?.importedByUserId ?? null };
  }
}
