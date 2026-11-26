import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { ZohoService } from './zoho.service';
import {
  CONTACT_FIELDS, DryRunReport, LEAD_FIELDS, ZohoModule, ZohoRecord, buildIndex, buildReport,
} from './zoho-import.rules';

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

  async latest(): Promise<{ report: DryRunReport | null; ranBy: string | null }> {
    const b = await this.prisma.importBatch.findFirst({
      where: { source: DRY_RUN_SOURCE, status: 'dry_run' },
      orderBy: { createdAt: 'desc' },
    });
    return { report: (b?.errors as unknown as DryRunReport) ?? null, ranBy: b?.importedByUserId ?? null };
  }
}
