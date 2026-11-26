import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { ZohoService } from './zoho.service';
import {
  CONTACT_FIELDS, CustomerIndex, DryRunReport, LEAD_FIELDS, OWNER_MAP, ZohoModule, ZohoRecord, attributionFrom,
  blanksToFill, buildIndex, buildReport, classify, customerFromZoho, emailKeysOf, externalIdOf, interestFrom,
  phoneKeysOf, scopeOf,
} from './zoho-import.rules';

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
  private async readAll(module: ZohoModule, fields: readonly string[]): Promise<{ rows: Record<string, unknown>[]; zohoCount: number | null }> {
    const byId = new Map<string, Record<string, unknown>>();
    let last = '0';
    for (let page = 1; page <= MAX_PAGES; page++) {
      const r = await this.zoho.coql(`select ${fields.join(', ')} from ${module} where id > ${last} order by id asc limit ${PAGE}`);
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
    const c = await this.zoho.get(`/crm/v4/${module}/actions/count`);
    const zohoCount = c.status === 200 && typeof c.body?.count === 'number' ? (c.body.count as number) : null;
    return { rows: [...byId.values()], zohoCount };
  }

  private toRecord(module: ZohoModule, d: Record<string, unknown>, names: Map<string, string>): ZohoRecord {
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
      const userRows = (usersRes.body?.users as Record<string, unknown>[]) ?? [];
      const users = new Map<string, boolean>(userRows.map((u) => [String(u.id), u.status === 'active']));
      const names = new Map<string, string>(userRows.map((u) => [String(u.id), String(u.full_name ?? u.email ?? u.id)]));
      const records = [
        ...leads.rows.map((d) => this.toRecord('Leads', d, names)),
        ...contacts.rows.map((d) => this.toRecord('Contacts', d, names)),
      ];
      const report = buildReport(records, buildIndex(customers), users, new Date());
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
    try {
      const [leads, contacts, usersRes, customers] = await Promise.all([
        this.readAll('Leads', LEAD_FIELDS),
        this.readAll('Contacts', CONTACT_FIELDS),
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
      const idx: CustomerIndex = buildIndex(customers);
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
          const existing = await this.prisma.customerLead.findUnique({ where: { id: customerId }, select: { email: true, phone: true, mobile: true } });
          const fill = existing ? blanksToFill(existing, d) : {};
          if (Object.keys(fill).length) await this.prisma.customerLead.update({ where: { id: customerId }, data: fill });
          await this.prisma.customerRecord.create({
            data: {
              customerLeadId: customerId, kind: 'zoho_link', createdById: userId,
              data: { zohoId: externalIdOf(r), by: outcome === 'link_email' ? 'email' : 'phone', filled: fill, importBatchId: batch.id, attribution: attributionFrom(d), interest: interestFrom(d) } as never,
            },
          });
          idx.byExternal.set(externalIdOf(r), customerId);
          res.linked++; done++;
          continue;
        }

        // a new Online Lead
        const ownerName = r.ownerName ?? '';
        const empId = OWNER_MAP[ownerName] ? empByCode.get(OWNER_MAP[ownerName]) : undefined;
        const scope = scopeOf(r.createdTime, module === 'Leads' ? r.leadStatus : null, now);
        const created = await this.prisma.customerLead.create({
          // owner_name stays blank: a free-text owner makes a lead count as owned, and these must
          // reach the unassigned list (decision 4). The Zoho owner is kept as a record below.
          data: { ...customerFromZoho(module, d, { ownerIds: empId ? [empId] : [], batchId: batch.id, userId, now, scope }), ownerName: null } as never,
          select: { id: true },
        });
        const att = attributionFrom(d);
        if (att) await this.prisma.customerRecord.create({ data: { customerLeadId: created.id, kind: 'attribution', data: att as never, createdById: userId } });
        const interest = interestFrom(d);
        if (interest) await this.prisma.customerRecord.create({ data: { customerLeadId: created.id, kind: 'zoho_interest', data: interest as never, createdById: userId } });
        if (r.ownerName) await this.prisma.customerRecord.create({ data: { customerLeadId: created.id, kind: 'zoho_owner', data: { name: r.ownerName } as never, createdById: userId } });
        // later Zoho records with the same email or phone join this customer (oldest first)
        idx.byExternal.set(externalIdOf(r), created.id);
        for (const e of emailKeysOf(r)) if (!idx.byEmail.has(e)) idx.byEmail.set(e, new Set([created.id]));
        for (const p of phoneKeysOf(r.phones)) if (!idx.byPhone.has(p)) idx.byPhone.set(p, new Set([created.id]));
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
          .finally(() => { this.running = false; });
        return { ...res, running: true };
      }
      return await work();
    } finally {
      if (!background) this.running = false;
    }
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
      await this.prisma.customerRecord.delete({ where: { id: l.id } });
    }

    await this.prisma.importBatch.update({ where: { id: batchId }, data: { status: 'rolled_back' } });
    this.audit.log(userId, 'delete', 'zoho_import', batchId, { removed: removable.length, kept: kept.length, unlinked: links.length });
    return { removed: removable.length, kept, unlinked: links.length };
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
