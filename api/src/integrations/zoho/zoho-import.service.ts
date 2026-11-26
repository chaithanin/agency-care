import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { ZohoService } from './zoho.service';
import {
  CONTACT_FIELDS, DryRunReport, LEAD_FIELDS, ZohoModule, ZohoRecord, buildIndex, buildReport,
} from './zoho-import.rules';

const DRY_RUN_SOURCE = 'zoho_dry_run';
/** 200 a page; a cap far above today's ~8,700 records so a loop can never run away. */
const MAX_PAGES = 200;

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

  /** Every record of a module, page by page (Zoho needs a page token past 2,000 records). */
  private async readAll(module: ZohoModule, fields: readonly string[]): Promise<Record<string, unknown>[]> {
    const out: Record<string, unknown>[] = [];
    let token: string | null = null;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const q = new URLSearchParams({ fields: fields.join(','), per_page: '200', sort_by: 'Created_Time', sort_order: 'asc' });
      if (token) q.set('page_token', token); else q.set('page', String(page));
      const r = await this.zoho.get(`/crm/v4/${module}?${q.toString()}`);
      if (r.status === 204) break;
      if (r.status !== 200) throw new BadRequestException(`Zoho ${module} page ${page} answered ${r.status}`);
      const data = Array.isArray(r.body?.data) ? (r.body!.data as Record<string, unknown>[]) : [];
      out.push(...data);
      const info = (r.body?.info ?? {}) as Record<string, unknown>;
      if (!info.more_records || !data.length) break;
      token = typeof info.next_page_token === 'string' ? info.next_page_token : null;
      if (page === MAX_PAGES) throw new BadRequestException(`Zoho ${module} has more than ${MAX_PAGES * 200} records — stopped`);
    }
    return out;
  }

  private toRecord(module: ZohoModule, d: Record<string, unknown>): ZohoRecord {
    const owner = (d.Owner ?? {}) as Record<string, unknown>;
    const s = (k: string) => (typeof d[k] === 'string' ? (d[k] as string) : null);
    return {
      module,
      id: String(d.id),
      email: s('Email'),
      phones: [s('Phone'), s('Mobile'), s('Whatsapp_Number')],
      leadSource: s('Lead_Source'),
      leadStatus: s('Lead_Status'),
      ownerId: owner.id ? String(owner.id) : null,
      ownerName: owner.name ? String(owner.name) : null,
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
      const users = new Map<string, boolean>(
        ((usersRes.body?.users as Record<string, unknown>[]) ?? []).map((u) => [String(u.id), u.status === 'active']),
      );
      const records = [...leads.map((d) => this.toRecord('Leads', d)), ...contacts.map((d) => this.toRecord('Contacts', d))];
      const report = buildReport(records, buildIndex(customers), users, new Date());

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
