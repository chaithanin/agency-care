import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { isAssignerPosition } from '../common/positions';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { projectsShownEmptyText, projectsShownTo } from './projects-shown.rules';
import { VenioService } from '../venio/venio.service';
import { AuditService } from '../audit/audit.service';
import { auditChanges, recordAudit } from '../audit/audit-record';
import { DealsService } from '../deals/deals.service';
import { RS_TO_STAGE, subStatusForReportStatus } from '../common/report-status-stage';
import { WorkflowService } from '../automation/automation.service';
import { describeError } from '../common/swallow';
import { keepReport, withoutReport } from '../deals/online-follow-up.rules';
import { CatchCron } from '../common/catch-cron';
import { LIST_CAP, applyCap, cappedTake } from '../common/capped-list';
import { TagService } from '../tag/tag.service';
import { businessInstants, dayRangeFilter } from '../common/day-range';
import { originWhere } from './origin.rules';
import { cleanContact } from '../online-sale/online-sale.rules';
import { markFirstContact } from '../online-sale/first-contact';
import { CLOSED_LEAD_STATES } from './lead-status';
import { placeShown } from '../integrations/zoho/zoho-import.rules';
import { UnitHoldService } from '../deals/unit-hold.service';
import type { RequestUser } from '../common/current-user.decorator';
import type { CreateTaskDto } from '../task/dto/task.dto';
import { TaskService } from '../task/task.service';
import { WA_MESSAGE_SOURCE } from '../task-link/task-link.rules';
import { CustomerSightService, NOT_YOUR_CUSTOMER, agencySightWhere, leadInSight, leadSightWhere, type Sight } from '../common/customer-sight';
import { READS_EVERYTHING, readAssigned, readLeadBriefs, type LeadAssigned, type LeadBrief, type LeadReader } from '../common/lead-brief';
import { respondIoHidden } from '../common/feature-flags';
import { recordDetails } from './record-details.rules';
import { recordDataAsSent, withoutNothingSent } from './nothing-sent.rules';
import { readLastContacts } from '../online-sale/last-contact';
import { seenBy } from '../task/task-private.rules';
import { readLeadGaps } from './lead-details.reader';
import { phoneKeys } from '../calling/agency-phone-match.rules';
import { customersWithNumbers, numbersOf, readStoredPhones } from './customer-phones.store';
import { besideOwn, ownFieldOf, phoneChangeNote, readPhoneInput, type PhoneInput, type StoredPhone } from './customer-phones.rules';
import { sightIds } from '../common/sight-ids';
import { WorkVisibilityService } from '../common/work-visibility';

const DAY = 86400000;

// ผู้ใช้ที่ส่งมาจาก controller เพื่อเช็คสิทธิ์แก้ไข
export interface EditUser { id: string; role?: string; activeRole?: string }

// ── Customer duplicate protection ────────────────────────────────────────────
// เกณฑ์ชนสิทธิ์ (ตกลงกับธุรกิจ): ชื่อ + นามสกุล + เบอร์ 4 ตัวท้าย ต้องตรง "ครบทั้งสาม"
// ผู้ที่ลงทะเบียนก่อนถือสิทธิ์ 6 เดือน — พ้นกำหนดแล้ว agency อื่นเคลมได้
export const CLAIM_MONTHS = 6;
const norm = (s?: string | null) => (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const last4 = (p?: string | null) => {
  const digits = (p ?? '').replace(/\D/g, '');
  return digits.length >= 4 ? digits.slice(-4) : '';
};
// National ID / Tax ID → เก็บ/เทียบแบบไม่มีขีดหรือเว้นวรรค (รองรับ passport = ตัวอักษรด้วย)
export const normId = (v?: string | null) => (v ?? '').replace(/[\s-]/g, '').toUpperCase() || '';
// เบอร์โทร → digits only เพื่อเทียบซ้ำ
const normPhone = (p?: string | null) => (p ?? '').replace(/\D/g, '');
export function buildMatchKey(firstName?: string | null, lastName?: string | null, phone?: string | null) {
  return `${norm(firstName)}|${norm(lastName)}|${last4(phone)}`;
}
// วันหมดสิทธิ์ = วันที่ลงทะเบียน + 6 เดือน
function claimExpiry(claimedAt: Date) {
  const d = new Date(claimedAt);
  d.setMonth(d.getMonth() + CLAIM_MONTHS);
  return d;
}

/**
 * The customer list reads EVERY matching customer, light (2026-11-26). It used to read whole rows
 * capped at 3,000, then filter, count and page in memory — fine at 1,572 customers, wrong at
 * ~6,000 after the Zoho import: the list said "truncated" and every segment count ("unassigned
 * 81") was counted from a cut list. Now the scan carries only what filters, segments and sorting
 * read, so the counts cover all of them; full rows are fetched for the page shown. The cap
 * (LIST_CAP.leads) is a guard against an unbounded read, not a working limit.
 */
const LEAD_SCAN_SELECT = {
  id: true, name: true, ownerIds: true, ownerName: true, status: true, dealStages: true,
  nextFollowUpAt: true, lastContactedAt: true, ongoingAppointments: true, ongoingDealsClosed: true,
  quotationStatus: true, salesOrderStatus: true, createdAt: true, updatedAt: true, agencyId: true,
  // the created date the list shows and sorts on is when the lead ARRIVED (2026-12-12): the source's own time when an import kept it
  originalCreatedAt: true,
} as const;
const LEAD_SORTS = new Set(['updatedAt', 'createdAt', 'name', 'nextFollowUpAt', 'lastContactedAt']);
/**
 * The value a row is sorted on. "Created date" is when the lead arrived (2026-12-12): Zoho's or Meta's
 * own time when the import kept it, else when it was added here - the time the list shows.
 */
export const sortValue = (r: Record<string, any>, sort: string) => (sort === 'createdAt' ? r.originalCreatedAt ?? r.createdAt : r[sort]);

export type Segment =
  | 'all' | 'unassigned' | 'open_deals' | 'upcoming_followup' | 'pending_update'
  | 'ongoing' | 'not_recently_contacted' | 'incomplete_qso';

// Predicate for each smart segment (computed views, not user tags)
function segmentPredicate(seg: Segment, now: number, notContactedDays: number) {
  switch (seg) {
    case 'unassigned':
      return (c: any) => !(c.ownerIds?.length) && !c.ownerName;
    case 'open_deals':
      return (c: any) => c.status === 'active' && (c.dealStages?.length ?? 0) > 0
        && !c.dealStages.some((s: string) => /won|lost|closed|cancel/i.test(s));
    case 'upcoming_followup':
      return (c: any) => c.nextFollowUpAt && new Date(c.nextFollowUpAt).getTime() > now;
    case 'pending_update':
      return (c: any) => c.nextFollowUpAt && new Date(c.nextFollowUpAt).getTime() <= now && c.status === 'active';
    case 'ongoing':
      return (c: any) => (c.ongoingAppointments ?? 0) > 0 || (c.ongoingDealsClosed ?? 0) > 0;
    case 'not_recently_contacted':
      return (c: any) => !c.lastContactedAt || (now - new Date(c.lastContactedAt).getTime()) > notContactedDays * DAY;
    case 'incomplete_qso':
      return (c: any) => c.quotationStatus === 'incomplete' || c.salesOrderStatus === 'incomplete';
    default:
      return () => true;
  }
}

@Injectable()
export class CustomerLeadService {
  private readonly logger = new Logger(CustomerLeadService.name);
  constructor(
    private prisma: PrismaService,
    private venio: VenioService,
    private readonly audit: AuditService,
    private readonly deals: DealsService,
    private readonly wf: WorkflowService,
    // The shared tag vocabulary: canonicalises the tags a lead is saved with, and resolves a search
    // term to tag names. Optional only so a bare unit test can build the service without it.
    @Optional() private readonly tags?: TagService,
    // Changing a lead's Follow-up / Report Status moves its deals to the matching stage (see
    // `update`). Optional for the same reason as `tags`.
    @Optional() private readonly unitHold?: UnitHoldService,
    // Tasks about the customer, and a WhatsApp message made into one. Optional for the same reason.
    @Optional() private readonly taskSvc?: TaskService,
  ) {}

  // Auto-sync from Venio daily at 03:00 Bangkok (deals → CustomerLead, idempotent upsert)
  @Cron('0 3 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async autoSyncVenio() {
    try {
      const r = await this.importFromVenio();
      this.logger.log(`Venio auto-sync: imported/updated ${r.imported ?? 0} customers`);
    } catch (e) {
      this.logger.warn(`Venio auto-sync failed: ${describeError(e)}`);
    }
  }

  async list(params: {
    primaryType?: string; segment?: Segment; scope?: string; employeeId?: string; teamId?: string;
    search?: string; type?: string; source?: string; origin?: string; owner?: string; classification?: string;
    group?: string; interestedIn?: string; status?: string; tags?: string;
    followup?: string; recent?: string; ageMin?: string; ageMax?: string;
    from?: string; to?: string; // ช่วงวันที่เพิ่มเข้าระบบ
    sort?: string; dir?: string; page?: string; limit?: string;
    agencyId?: string;
    /**
     * A seller's sight (2026-12-10): their own customers and agencies, a team lead's team, and the
     * deals they are on. Absent or `all` = no limit (managers, and internal callers).
     */
    sight?: Sight;
    /** The signed-in person, for the private tasks a brief may name (set by the controller). */
    viewerId?: string;
  }) {
    const where: Prisma.CustomerLeadWhereInput = {};
    if (params.primaryType && params.primaryType !== 'all') where.primaryType = params.primaryType;
    if (params.agencyId) where.agencyId = params.agencyId;

    // scope: me / team / company
    if (params.scope === 'me' && params.employeeId) where.ownerIds = { has: params.employeeId };
    else if (params.scope === 'team' && params.teamId) where.teamId = params.teamId;
    // in its own AND entry, so the `OR` of a search below cannot replace it
    const inSight = params.sight ? leadSightWhere(params.sight) : null;
    const sightAnd: Prisma.CustomerLeadWhereInput[] = inSight ? [inSight] : [];
    if (sightAnd.length) where.AND = sightAnd;

    // multi-select filters (comma separated → in)
    const inList = (v?: string) => (v ? v.split(',').filter(Boolean) : undefined);
    const st = inList(params.status);
    if (st?.length) where.status = { in: st };
    const types = inList(params.type);
    if (types?.length) where.companyType = { in: types };
    const sources = inList(params.source);
    if (sources?.length) where.source = { in: sources };
    // where the customer came from: Zoho, Lead Ads, WhatsApp, an import, or created here (2026-11-27)
    const origin = originWhere(inList(params.origin) ?? []);
    if (origin) where.AND = [...((where.AND as Prisma.CustomerLeadWhereInput[] | undefined) ?? []), origin];
    const groups = inList(params.group);
    if (groups?.length) where.group = { in: groups };
    // Venio "Classification" filter = language/nationality → maps to languageTag
    const classes = inList(params.classification);
    if (classes?.length) where.languageTag = { in: classes };
    const owners = inList(params.owner);
    if (owners?.length) where.ownerIds = { hasSome: owners };
    const tags = inList(params.tags);
    if (tags?.length) where.tags = { hasSome: tags };
    const ints = inList(params.interestedIn);
    if (ints?.length === 1) where.interestedIn = { contains: ints[0], mode: 'insensitive' };
    else if (ints && ints.length > 1) where.interestedIn = { in: ints };
    if (params.search) {
      const q = params.search;
      // A search term also matches a TAG: typing "Online" finds the leads tagged Online as well as
      // any whose name contains it. The term is resolved against the shared vocabulary first, since
      // the rows store tag names — an exact `hasSome` on the matching names is what finds them, and
      // the GIN index on `tags` keeps it cheap. All of this is in the `where`, so a match on page
      // nine is found just as well as one on page one.
      const tagHits = this.tags ? await this.tags.searchLabels(q, 'lead').catch(() => []) : [];
      // a customer's further numbers are searched too (#11); the sight above still applies
      const numberHits = await this.customersByStoredNumber(q);
      where.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q } },
        { mobile: { contains: q } },
        { agencyName: { contains: q, mode: 'insensitive' } },
        { interestedIn: { contains: q, mode: 'insensitive' } },
        ...(tagHits.length ? [{ tags: { hasSome: tagHits } }] : []),
        ...(numberHits.length ? [{ id: { in: numberHits } }] : []),
      ];
    }

    // Age (relationship length in months) → createdAt range
    const now = Date.now();
    const MONTH = 30 * 86400000;
    if (params.ageMin || params.ageMax) {
      const gte = params.ageMax ? new Date(now - Number(params.ageMax) * MONTH) : undefined;
      const lte = params.ageMin ? new Date(now - Number(params.ageMin) * MONTH) : undefined;
      where.createdAt = { ...(gte ? { gte } : {}), ...(lte ? { lte } : {}) };
    }

    // ช่วงวันที่ที่เพิ่มเข้าระบบ — ต้อง merge กับ createdAt ของ age filter ข้างบน ไม่ใช่เขียนทับ
    // ไม่งั้นใช้ทั้งสองพร้อมกันแล้วอันหนึ่งจะหายเงียบ ๆ
    const added = businessInstants(dayRangeFilter(params.from, params.to)); // createdAt is a timestamp
    if (added) {
      where.createdAt = { ...((where.createdAt as object) ?? {}), ...added };
    }

    // แสดงเฉพาะข้อมูลใช้งานจริง — ข้อมูล import (legacy) อยู่ที่หน้า /venio
    (where as any).dataScope = { not: 'legacy' };
    // Capped, and it says so. `total` below is counted from these rows after the segment filter,
    // so a silent cut showed a wrong total and a wrong number of pages with nothing to hint at it.
    const read = applyCap(
      await this.prisma.customerLead.findMany({ where, select: LEAD_SCAN_SELECT, take: cappedTake(LIST_CAP.leads) }),
      LIST_CAP.leads,
    );
    let rows: any[] = read.rows;

    // resolve owner name จาก ownerIds → ชื่อพนักงาน (lead ที่ assign ผ่าน ownerIds จะได้โชว์ owner)
    const leadOwnerIds = [...new Set(rows.flatMap((r) => (r.ownerIds ?? []) as string[]))];
    if (leadOwnerIds.length) {
      const emps = await this.prisma.employee.findMany({ where: { id: { in: leadOwnerIds } }, select: { id: true, name: true } });
      const empName = new Map(emps.map((e) => [e.id, e.name]));
      for (const r of rows) {
        const names = ((r.ownerIds ?? []) as string[]).map((id) => empName.get(id)).filter(Boolean);
        if (names.length) r.ownerName = names.join(', '); // ชื่อจาก ownerIds ชนะ free-text เดิม
      }
    }

    // ── Merge Agencies as customer rows (sync with the Agency Activity Report) ──
    // Agencies without an active seller assignment become "unassigned" here, so /customers
    // and /reports show the same set. Only when the primary tab is All or Agency.
    //
    // NOT when the caller asked for one agency's own records (owner, 2026-11-17).
    //
    // The `where` above belongs to the customerLead query alone; this block appends rows AFTER
    // it and had no idea a filter had been applied. On an agency's Leads & Deals tab that meant
    // its 8 real leads arrived correctly and were then buried under 61 other agencies - measured
    // on production against Asset Management Property (C000758): 69 rows returned, 61 of them
    // belonging to somebody else. The tab reads as "this agency's leads", so it was not merely
    // noisy, it was wrong.
    //
    // Skipped rather than narrowed to that one agency: the tab asks for the agency's LEADS AND
    // DEALS, and the agency itself is not one of them - it is the page you are already on.
    const includeAgencies = !params.agencyId
      && (!params.primaryType || params.primaryType === 'all' || params.primaryType === 'agency');
    if (includeAgencies && params.scope !== 'me' && params.scope !== 'team') {
      const seenAgencyIds = new Set(rows.map((r) => r.agencyId).filter(Boolean));
      const seenNames = new Set(rows.map((r) => (r.name ?? '').trim().toLowerCase()).filter(Boolean));
      const agencies = await this.prisma.agency.findMany({
        // agency ถูกดึงมาคนละ query กับ customerLead — ต้องกรองวันที่ด้วย
        // ไม่งั้นผู้ใช้กรองช่วงวันแล้ว agency ยังโผล่มาครบ ตัวเลขจะไม่ตรงกับที่กรอง
        where: {
          status: 'active',
          dataScope: { not: 'legacy' },
          ...(added ? { createdAt: added } : {}),
          // a seller sees their own agencies here, where they used to see none (2026-12-10)
          ...(params.sight ? { AND: [agencySightWhere(params.sight) ?? {}] } : {}),
        },
        select: {
          id: true, name: true, phone: true, status: true, zone: true,
          gradeRelationship: true, lastVisitAt: true, createdAt: true, updatedAt: true,
          assignments: { where: { isActive: true }, select: { employee: { select: { id: true, name: true } } } },
        },
        take: 3000,
      });
      const q = params.search?.toLowerCase();
      for (const a of agencies) {
        if (seenAgencyIds.has(a.id)) continue;
        if (seenNames.has((a.name ?? '').trim().toLowerCase())) continue;
        if (q && !(a.name?.toLowerCase().includes(q) || a.phone?.includes(params.search ?? ''))) continue;
        const ownerIds = a.assignments.map((x) => x.employee.id);
        const ownerName = a.assignments.map((x) => x.employee.name).join(', ') || null;
        rows.push({
          id: `ag:${a.id}`, name: a.name, companyType: null, languageTag: null,
          primaryType: 'agency', status: a.status === 'active' ? 'active' : (a.status ?? 'active'),
          ownerIds, ownerName, dealStages: [], interestedIn: null, source: 'Agency',
          group: null, classification: null, tags: a.gradeRelationship ? [`Grade ${a.gradeRelationship}`] : [],
          phone: a.phone ?? null, mobile: null, email: null, latitude: null, longitude: null,
          satisfactionScore: null, nextFollowUpAt: null, lastContactedAt: a.lastVisitAt ?? null,
          lostReason: null, closedAt: null, ongoingAppointments: 0, ongoingDealsClosed: 0,
          conversationsThisYear: 0, appointmentsThisYear: 0, quotationStatus: 'none', salesOrderStatus: 'none',
          dealValue: null, agencyId: a.id, agencyName: a.name, venioDealNo: null, teamId: null,
          createdAt: a.createdAt, updatedAt: a.updatedAt,
        });
      }
    }

    // Customer Follow-up filter — days since last contact (or 'none' = no next follow-up)
    if (params.followup && params.followup !== 'all') {
      if (params.followup === 'none') rows = rows.filter((r) => !r.nextFollowUpAt);
      else {
        const d = Number(params.followup);
        rows = rows.filter((r) => !r.lastContactedAt || (now - new Date(r.lastContactedAt).getTime()) > d * 86400000);
      }
    }
    // Customer Filter — recent activity
    if (params.recent && params.recent !== 'all') {
      const within = (t?: Date | null) => t && (now - new Date(t).getTime()) < 14 * 86400000;
      if (params.recent === 'created') rows = rows.filter((r) => within(r.createdAt));
      else if (params.recent === 'modified') rows = rows.filter((r) => within(r.updatedAt));
      else if (params.recent === 'never_visited') rows = rows.filter((r) => !r.lastContactedAt);
      else {
        // recently_<kind>: has a customer_record of that kind created in last 14 days
        const kind = params.recent.replace('recently_', '');
        const recs = await this.prisma.customerRecord.findMany({
          where: { kind, createdAt: { gte: new Date(now - 14 * 86400000) } },
          select: { customerLeadId: true },
        });
        const ids = new Set(recs.map((r) => r.customerLeadId));
        rows = rows.filter((r) => ids.has(r.id));
      }
    }

    const notContactedDays = 30;

    // segment counts over the filtered base set
    const SEGMENTS: Segment[] = ['all', 'unassigned', 'open_deals', 'upcoming_followup', 'pending_update', 'ongoing', 'not_recently_contacted', 'incomplete_qso'];
    const counts: Record<string, number> = {};
    for (const s of SEGMENTS) counts[s] = rows.filter(segmentPredicate(s, now, notContactedDays)).length;

    // apply active segment
    const seg = (params.segment ?? 'all') as Segment;
    let filtered = rows.filter(segmentPredicate(seg, now, notContactedDays));

    // sort
    const dir = params.dir === 'asc' ? 1 : -1;
    // only fields the light scan carries can be sorted on; anything else falls back to last update
    const sort = params.sort && LEAD_SORTS.has(params.sort) ? params.sort : 'updatedAt';
    filtered.sort((a: any, b: any) => {
      let av: any = sortValue(a, sort); let bv: any = sortValue(b, sort);
      if (sort === 'nextFollowUpAt' || sort === 'updatedAt' || sort === 'createdAt' || sort === 'lastContactedAt') {
        av = av ? new Date(av).getTime() : 0; bv = bv ? new Date(bv).getTime() : 0;
      } else if (sort === 'name') {
        // case-insensitive, locale-aware A–Z / Z–A on the display name
        return String(av ?? '').localeCompare(String(bv ?? ''), undefined, { sensitivity: 'base', numeric: true }) * dir;
      }
      if (av == null) av = ''; if (bv == null) bv = '';
      return av < bv ? -dir : av > bv ? dir : 0;
    });

    const page = Math.max(1, Number(params.page ?? 1));
    const limit = Math.min(200, Number(params.limit ?? 50));
    const total = filtered.length;
    const pageRows = filtered.slice((page - 1) * limit, page * limit);
    // full rows for this page only; agency rows ("ag:…") are already whole. The owner names
    // resolved above (from ownerIds) win over the stored free text, as before.
    const pageLeadIds = pageRows.map((r: { id: string }) => r.id).filter((id: string) => !id.startsWith('ag:'));
    const full = pageLeadIds.length ? await this.prisma.customerLead.findMany({ where: { id: { in: pageLeadIds } } }) : [];
    const fullById = new Map(full.map((f) => [f.id, f]));
    const items = pageRows.map((r: any) => (fullById.has(r.id) ? { ...fullById.get(r.id), ownerName: r.ownerName } : r));

    // Photo Evidence count for the rows on this page only (owner, 2026-09-28): the list shows whether
    // photos were uploaded, so Sales can see it without opening each customer. Counted per page, so a
    // bigger list costs nothing extra. Virtual agency rows ("ag:...") simply have none.
    const leadIds = items.map((r: { id: string }) => r.id).filter((id) => !id.startsWith('ag:'));
    const photoCounts = new Map<string, number>();
    if (leadIds.length) {
      const grouped = await this.prisma.customerRecord.groupBy({
        by: ['customerLeadId'],
        where: { customerLeadId: { in: leadIds }, kind: 'photo' },
        _count: { _all: true },
      }).catch(() => [] as { customerLeadId: string; _count: { _all: number } }[]);
      for (const g of grouped) photoCounts.set(g.customerLeadId, g._count._all);
    }
    // How the seller was given (Nina, 2026-12-12: "auto or manual assignment"), the rule Online Leads
    // uses (common/lead-brief.ts assignedOf), read for this page in four questions. Left out when it
    // cannot be read: the Owner column then shows the seller with no Auto / Manual mark, never a wrong one.
    const assigned = await readAssigned(this.prisma, full).catch((e) => {
      this.logger?.warn(`How the sellers were given not read: ${describeError(e)}`);
      return new Map<string, LeadAssigned>();
    });
    // The phone, email and country found elsewhere, and the brief (the seller's report, the deal and
    // its stage, the next step) - the customer page's, for each lead on this page (owner, 2026-12-15:
    // "phone, email and nationality missing", "a seller report", "sold or holding", "the stage").
    // Each is left out when it cannot be read: the row then shows the customer's own fields, as before.
    const [gaps, briefs] = await Promise.all([
      readLeadGaps(this.prisma, full, { onError: (what, e) => this.logger?.warn(`Lead list: ${what} not read: ${describeError(e)}`) }),
      this.listBriefs(full.map((f) => f.id), params.sight, params.viewerId),
    ]);
    const withPhotos = items.map((r: { id: string }) => {
      const a = assigned.get(r.id);
      const lead = fullById.has(r.id);
      return {
        ...r, photoCount: photoCounts.get(r.id) ?? 0,
        ...(a ? { assignedHow: a.how, assignedByName: a.by, assignedAt: a.at, assignedRule: a.rule ?? null } : {}),
        ...(lead && gaps.contactFallbacks ? { contactFallbacks: gaps.contactFallbacks.get(r.id) ?? [] } : {}),
        ...(lead && gaps.countryHints ? { countryHint: gaps.countryHints.get(r.id) ?? null } : {}),
        // the further numbers (#11), beside Telephone and Mobile rather than repeating them
        ...(lead && gaps.phones ? { phones: besideOwn(fullById.get(r.id)!, gaps.phones.get(r.id) ?? []) } : {}),
        ...(lead && briefs ? { brief: briefs.get(r.id) ?? null } : {}),
      };
    });

    // `truncated` means there is at least one more lead than `total` counts — never how many.
    return { total, page, limit, counts, items: withPhotos, truncated: read.truncated, cap: LIST_CAP.leads };
  }

  /**
   * The brief of each lead on a page of the list. The rows are already the viewer's sight, and the
   * brief keeps back what that same sight may not read (common/lead-brief.ts mayReadLead); a private
   * task is the next step of its own people only. Null when it cannot be read.
   */
  private async listBriefs(ids: string[], sight?: Sight, viewerId?: string): Promise<Map<string, LeadBrief> | null> {
    if (!ids.length) return new Map();
    try {
      const reader: LeadReader = sight ? { everything: !!sight.all, sight } : READS_EVERYTHING;
      return await readLeadBriefs(this.prisma, ids, { seenTasks: await seenBy(this.prisma, viewerId), reader });
    } catch (e) {
      this.logger?.warn(`Lead list: the briefs not read: ${describeError(e)}`);
      return null;
    }
  }

  /**
   * The customers with a further number (#11) that contains the search, when it has four digits or
   * more: as typed, and as the matching key (081… is +6681…). Soft: none when they cannot be read.
   */
  private async customersByStoredNumber(q: string): Promise<string[]> {
    const digits = q.replace(/\D/g, '');
    if (digits.length < 4) return [];
    const tail = digits.replace(/^0+/, '');
    const rows = await Promise.resolve()
      .then(() => this.prisma.customerPhone.findMany({
        where: { OR: [{ number: { contains: q.trim() } }, ...(tail.length >= 4 ? [{ normalized: { contains: tail } }] : [])] },
        select: { customerLeadId: true }, take: 500,
      }))
      .catch((e) => { this.logger?.warn(`Lead list: further numbers not searched: ${describeError(e)}`); return [] as { customerLeadId: string }[]; });
    return [...new Set(rows.map((r) => r.customerLeadId))];
  }

  async get(id: string, user?: EditUser) {
    // who may read it (assertCustomerRecordAccess), and whether they may also change it: the Phones
    // section's buttons follow the same rule as the customer's own Edit (canEditLead)
    const phonesEditable = await this.canEditLead(id, user);
    if (!phonesEditable) await this.assertCustomerRecordAccess(id, user);
    const lead = await this.prisma.customerLead.findUnique({ where: { id } });
    if (!lead) throw new NotFoundException('Lead not found');
    // resolve ชื่อ Sales (ownerIds) / Closer (closerIds) + agency เพื่อให้หน้า detail โชว์ชื่อ + ลิงก์ได้
    const empIds = [...new Set([...(lead.ownerIds ?? []), ...((lead as any).closerIds ?? [])])] as string[];
    const emps = empIds.length
      ? await this.prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, name: true, userId: true } })
      : [];
    const nameOf = new Map(emps.map((e) => [e.id, e.name]));
    const userOf = new Map(emps.map((e) => [e.id, e.userId]));
    const ownerName = (lead.ownerIds ?? []).map((i) => nameOf.get(i)).filter(Boolean).join(', ') || lead.ownerName || null;
    // Owners resolved to User ids (Office Visit's Sales field uses User ids, not Employee ids) — for Convert prefill
    const owners = (lead.ownerIds ?? [])
      .map((eid) => ({ userId: userOf.get(eid) ?? null, name: nameOf.get(eid) ?? null }))
      .filter((o): o is { userId: string; name: string | null } => !!o.userId);
    const closerName = ((lead as any).closerIds ?? []).map((i: string) => nameOf.get(i)).filter(Boolean).join(', ') || null;
    let agency: { id: string; name: string; code: string | null } | null = null;
    if (lead.agencyId) {
      agency = await this.prisma.agency.findUnique({ where: { id: lead.agencyId }, select: { id: true, name: true, code: true } }).catch(() => null);
    }
    // hasWonDeal → drives the "Customer Repeat" button (an existing customer who has already purchased)
    const wonKeys = (await this.prisma.dealStage.findMany({ where: { isWon: true }, select: { key: true } }).catch(() => [])).map((s) => s.key);
    const hasWonDeal = wonKeys.length
      ? !!(await this.prisma.booking.findFirst({ where: { leadId: id, deletedAt: null, status: { in: wonKeys } }, select: { id: true } }).catch(() => null))
      : false;
    // city, country and first web page, from Zoho (owner, 2026-12-08); the page works without them
    const zohoPlace = await Promise.resolve()
      .then(() => this.prisma.customerRecord.findMany({
        where: { customerLeadId: id, kind: { in: ['zoho_place', 'zoho_link'] } }, select: { kind: true, data: true }, orderBy: { createdAt: 'asc' },
      }))
      .then(placeShown)
      .catch(() => null);
    const more = await this.detailsBeyondTheRow(lead, zohoPlace?.country ?? null, user?.id);
    return { ...lead, ownerName, closerName, owners, agency, agencyName: agency?.name ?? lead.agencyName ?? null, hasWonDeal, zohoPlace, ...more, phonesEditable };
  }

  /**
   * What the customer page shows beyond the customer's own fields (Nina, 2026-12-12: "all lead
   * information: telephone, email, nationality, whether someone already contacted this customer, and
   * the reports from this customer"). Read-only, and each part stands alone: one that cannot be read
   * is `null` and the page shows the customer's own field, as it did before.
   *
   *   contactFallbacks  phone / email found elsewhere when the customer's own are blank (lead-details.rules.ts)
   *   phones            the customer's further numbers (#11), every one, primary first: the Phones section
   *   countryHint       the country Zoho or respond.io knows, when no nationality is recorded
   *   lastContact       the newest contact of every kind, or the customer's own stamp if that is later
   *   brief             contacted or not, first and last and by whom, what was discussed, the next
   *                     step, how the seller was given (common/lead-brief.ts). The caller has passed
   *                     `assertCustomerRecordAccess`, which opens this customer's notes and reports, so
   *                     nothing in the brief is kept back from them.
   */
  private async detailsBeyondTheRow(
    lead: { id: string; phone: string | null; mobile: string | null; email: string | null; nationality: string | null; lastContactedAt: Date | null; firstContactedAt: Date | null },
    zohoCountry: string | null,
    userId?: string,
  ) {
    const showRespondIo = !respondIoHidden();
    const soft = <T>(what: string, p: Promise<T>) => p.catch((e) => { this.logger?.warn(`Customer ${lead.id}: ${what} not read: ${describeError(e)}`); return null; });
    // the phone / email found elsewhere and the country somebody knows: the one reader the list uses too
    const gaps = readLeadGaps(this.prisma, [lead], {
      zohoCountry: new Map([[lead.id, zohoCountry]]),
      onError: (what, e) => this.logger?.warn(`Customer ${lead.id}: ${what} not read: ${describeError(e)}`),
    });
    const [contactFallbacks, phones, countryHint, lastContact, brief] = await Promise.all([
      gaps.then((g) => g.contactFallbacks?.get(lead.id) ?? (g.contactFallbacks ? [] : null)),
      gaps.then((g) => (g.phones ? g.phones.get(lead.id) ?? [] : null)),
      gaps.then((g) => (g.countryHints ? g.countryHints.get(lead.id) ?? null : null)),
      soft('the last contact', readLastContacts(this.prisma, [lead], [], new Date(), showRespondIo)
        .then((m) => m.get(lead.id)?.contact ?? null)),
      soft('whether the customer was contacted', (async () => (await readLeadBriefs(this.prisma, [lead.id], {
        seenTasks: await seenBy(this.prisma, userId), reader: READS_EVERYTHING,
      })).get(lead.id) ?? null)()),
    ]);
    return { contactFallbacks, phones, countryHint, lastContact, brief };
  }

  /**
   * เช็คว่าลูกค้าคนนี้ถูก agency อื่น (หรือ walk-in ของเรา) ลงทะเบียนไว้แล้วหรือยัง
   *
   * ตรวจจากข้อมูลจริงที่มีอยู่ ไม่ใช้ตารางทะเบียนแยก — ลูกค้าเก่าทั้งหมดจึงถูกคุ้มครองทันที
   * โดยไม่ต้อง backfill ข้อมูล
   *
   * แรง (บล็อกได้)  : CustomerLead, OfficeVisit (walk-in) — มีเบอร์ให้เทียบ 4 ตัวท้าย
   * อ่อน (เตือนเฉยๆ): Booking, UnitRequest — เก็บแต่ชื่อ ไม่มีเบอร์ เทียบครบเกณฑ์ไม่ได้
   */
  async checkDuplicate(params: {
    firstName?: string; lastName?: string; phone?: string; mobile?: string; nationalId?: string; excludeId?: string;
  }, sight?: Sight) {
    const fn = norm(params.firstName);
    const ln = norm(params.lastName);
    const full = [fn, ln].filter(Boolean).join(' ');
    const keys = [last4(params.phone), last4(params.mobile)].filter(Boolean);

    // ── National ID / Tax ID: ต้องไม่ซ้ำ (บล็อก) — เทียบอิสระจากชื่อ ──
    const nid = normId(params.nationalId);
    let nationalIdTaken: { name: string; owner: string } | null = null;
    if (nid) {
      const hit = await this.prisma.customerLead.findFirst({
        where: { nationalId: nid, ...(params.excludeId ? { id: { not: params.excludeId } } : {}) },
        select: { name: true, ownerName: true, ownerIds: true, agencyName: true },
      }).catch(() => null);
      if (hit) {
        const owners = [...(hit.ownerIds ?? []), hit.ownerName].filter(Boolean);
        const empNames = hit.ownerIds?.length
          ? await this.prisma.employee.findMany({ where: { id: { in: hit.ownerIds } }, select: { name: true } }).then((e) => e.map((x) => x.name)).catch(() => [])
          : [];
        nationalIdTaken = { name: hit.name, owner: [...empNames, hit.agencyName, hit.ownerName].filter(Boolean).join(', ') || '—' };
      }
    }

    // ── เบอร์โทรซ้ำ: เตือนเท่านั้น ไม่บล็อก — เทียบทั้งเบอร์เต็ม (digits) ──
    const phones = [normPhone(params.phone), normPhone(params.mobile)].filter((p) => p.length >= 6);
    // the same numbers as matching keys, for the customers' further numbers (#11, owner 2026-12-15)
    const typedKeys = [...new Set([...phoneKeys(params.phone), ...phoneKeys(params.mobile)])];
    let phoneDuplicates: { id: string; name: string; phone: string }[] = [];
    if (phones.length || typedKeys.length) {
      const select = { id: true, name: true, phone: true, mobile: true, ownerIds: true, closerIds: true, teamId: true, agencyId: true } as const;
      const rows = phones.length ? await this.prisma.customerLead.findMany({
        where: {
          ...(params.excludeId ? { id: { not: params.excludeId } } : {}),
          OR: [{ phone: { in: phones } }, { mobile: { in: phones } }],
        },
        select, take: 10,
      }).catch(() => [] as any[]) : [];
      // also whoever has the number as one of their further numbers; read soft, so the check is as
      // before when they cannot be read
      const stored = await customersWithNumbers(this.prisma, typedKeys, { excludeId: params.excludeId, take: 10 },
        (e) => this.logger?.warn(`Duplicate check: further numbers not read: ${describeError(e)}`));
      const storedNumber = new Map<string, string>();
      for (const x of stored) if (!storedNumber.has(x.customerLeadId)) storedNumber.set(x.customerLeadId, x.number);
      const found = new Set(rows.map((r) => r.id));
      const more = [...storedNumber.keys()].filter((id) => !found.has(id)).slice(0, Math.max(0, 10 - rows.length));
      const extraRows = more.length
        ? await this.prisma.customerLead.findMany({ where: { id: { in: more } }, select }).catch(() => [] as any[])
        : [];
      // Duplicate protection says WHO already has the number, never another seller's customer's own
      // contact details (owner, 2026-12-10 — common/customer-sight.ts): the stored number can be the
      // customer's OTHER one, which the person typing it did not know. A customer in sight keeps it.
      const showsContact = (r: { id: string; ownerIds?: string[]; closerIds?: string[]; teamId?: string | null }) =>
        !!sight && leadInSight(sight, r);
      phoneDuplicates = [...rows, ...extraRows].map((r) => ({
        id: r.id, name: r.name, phone: showsContact(r) ? (r.phone || r.mobile || storedNumber.get(r.id) || '') : '',
      }));
    }

    const extra = { nationalIdTaken, phoneDuplicates };

    // ต้องมีชื่อ + อย่างน้อย 1 เบอร์ จึงจะเทียบตามเกณฑ์ได้
    if (!full) return { checked: false, blocked: false, matchKey: null as string | null, matches: [], expiredMatches: [], weakMatches: [], reason: 'A name is required', ...extra };

    const nameWhere: Prisma.CustomerLeadWhereInput = {
      OR: [
        ...(fn && ln ? [{ AND: [
          { firstName: { equals: fn, mode: 'insensitive' as const } },
          { lastName: { equals: ln, mode: 'insensitive' as const } },
        ] }] : []),
        // ข้อมูลเก่าเก็บชื่อเต็มไว้ที่ name (ไม่มี firstName/lastName)
        { name: { equals: full, mode: 'insensitive' as const } },
      ],
    };

    const [leads, walkIns, bookings, unitReqs] = await Promise.all([
      this.prisma.customerLead.findMany({
        where: { ...nameWhere, ...(params.excludeId ? { id: { not: params.excludeId } } : {}) },
        select: {
          id: true, name: true, firstName: true, lastName: true, phone: true, mobile: true,
          agencyId: true, agencyName: true, ownerIds: true, ownerName: true, createdAt: true,
        },
        take: 50,
      }),
      this.prisma.officeVisit.findMany({
        where: { deletedAt: null, customerName: { equals: full, mode: 'insensitive' } },
        select: { id: true, customerName: true, customerPhone: true, agencyId: true, saleId: true, visitAt: true },
        take: 50,
      }).catch(() => [] as any[]),
      this.prisma.booking.findMany({
        where: { deletedAt: null, customerName: { equals: full, mode: 'insensitive' } },
        select: { id: true, customerName: true, agencyId: true, saleId: true, createdAt: true },
        take: 20,
      }).catch(() => [] as any[]),
      this.prisma.unitRequest.findMany({
        where: { customerName: { equals: full, mode: 'insensitive' } },
        select: { id: true, customerName: true, agencyId: true, agencyName: true, requestedById: true, closerId: true, createdAt: true },
        take: 20,
      }).catch(() => [] as any[]),
    ]);

    // the further numbers (#11) of the customers with this name: the last-4 rule reads them too
    const storedOf = new Map<string, string[]>();
    for (const x of await numbersOf(this.prisma, leads.map((l) => l.id), (e) => this.logger?.warn(`Duplicate check: further numbers not read: ${describeError(e)}`))) {
      storedOf.set(x.customerLeadId, [...(storedOf.get(x.customerLeadId) ?? []), x.number]);
    }

    /**
     * FR02 — the agency's CURRENT name, resolved from its id.
     *
     * `leads` was missing from this set, so a CustomerLead could only ever fall back to the
     * `agency_name` copied onto it when it was created. Renaming an agency left every one of those
     * rows showing the old name, which is exactly what "updating an agency name changes every
     * related page" is about.
     */
    const agIds = [...new Set([...leads, ...walkIns, ...bookings, ...unitReqs].map((x: any) => x.agencyId).filter(Boolean))] as string[];
    const ags = agIds.length ? await this.prisma.agency.findMany({ where: { id: { in: agIds } }, select: { id: true, name: true } }) : [];
    const agName = new Map(ags.map((a) => [a.id, a.name]));

    // ชื่อเจ้าของ (sale/closer) — CustomerLead ใช้ Employee id, ตัวอื่นใช้ User id
    const empIds = [...new Set(leads.flatMap((l) => l.ownerIds ?? []))];
    const userIds = [...new Set([
      ...walkIns.map((w: any) => w.saleId), ...bookings.map((b: any) => b.saleId),
      ...unitReqs.flatMap((u: any) => [u.requestedById, u.closerId]),
    ].filter(Boolean))] as string[];
    const [emps, users] = await Promise.all([
      empIds.length ? this.prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, name: true } }) : [],
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
    ]);
    const empName = new Map(emps.map((e) => [e.id, e.name]));
    const userName = new Map(users.map((u) => [u.id, u.name]));

    const now = Date.now();
    const shape = (o: {
      source: string; id: string; displayName: string; agencyId?: string | null; agencyName?: string | null;
      owners: string[]; claimedAt: Date; strong: boolean;
    }) => {
      const expiresAt = claimExpiry(o.claimedAt);
      return {
        source: o.source, id: o.id, displayName: o.displayName,
        // No agency at all means a walk-in customer of our own.
        // FR02 — the LIVE name wins; the stored copy is only a fallback for a row whose agency is
        // not linked (a name typed before the agency existed). It used to be the other way round,
        // so a stale copy beat the real name every time.
        owner: (o.agencyId ? agName.get(o.agencyId) : null)
          || o.agencyName
          || (o.agencyId ? 'Agency' : 'Walk-in (ours)'),
        isWalkIn: !o.agencyId && !o.agencyName,
        agencyId: o.agencyId ?? null,
        owners: o.owners.filter(Boolean),
        claimedAt: o.claimedAt, expiresAt,
        active: expiresAt.getTime() > now,   // ยังอยู่ในสิทธิ์คุ้มครอง 6 เดือน
        strong: o.strong,
      };
    };

    // เทียบ 4 ตัวท้ายใน JS — เบอร์เก็บได้หลายรูปแบบ (มีขีด/เว้นวรรค/รหัสประเทศ)
    const phoneHit = (...phones: (string | null | undefined)[]) =>
      keys.length > 0 && phones.some((p) => { const l = last4(p); return l && keys.includes(l); });

    const matches = [
      ...leads.filter((l) => phoneHit(l.phone, l.mobile, ...(storedOf.get(l.id) ?? []))).map((l) => shape({
        source: 'customer_lead', id: l.id, displayName: l.name,
        agencyId: l.agencyId, agencyName: l.agencyName,
        owners: [...(l.ownerIds ?? []).map((id) => empName.get(id) ?? '').filter(Boolean), ...(l.ownerName ? [l.ownerName] : [])],
        claimedAt: l.createdAt, strong: true,
      })),
      ...walkIns.filter((w: any) => phoneHit(w.customerPhone)).map((w: any) => shape({
        source: 'walk_in', id: w.id, displayName: w.customerName,
        agencyId: w.agencyId, agencyName: null,
        owners: [w.saleId ? userName.get(w.saleId) ?? '' : ''],
        claimedAt: w.visitAt, strong: true,
      })),
    ];

    // ชื่อตรงแต่เทียบเบอร์ไม่ได้ (ไม่มีเบอร์เก็บไว้) → เตือน ไม่บล็อก
    const weakMatches = [
      ...leads.filter((l) => !phoneHit(l.phone, l.mobile, ...(storedOf.get(l.id) ?? []))).map((l) => shape({
        source: 'customer_lead', id: l.id, displayName: l.name, agencyId: l.agencyId, agencyName: l.agencyName,
        owners: (l.ownerIds ?? []).map((id) => empName.get(id) ?? '').filter(Boolean),
        claimedAt: l.createdAt, strong: false,
      })),
      ...bookings.map((b: any) => shape({
        source: 'booking', id: b.id, displayName: b.customerName, agencyId: b.agencyId, agencyName: null,
        owners: [b.saleId ? userName.get(b.saleId) ?? '' : ''], claimedAt: b.createdAt, strong: false,
      })),
      ...unitReqs.map((u: any) => shape({
        source: 'unit_request', id: u.id, displayName: u.customerName, agencyId: u.agencyId, agencyName: u.agencyName,
        owners: [u.requestedById ? userName.get(u.requestedById) ?? '' : '', u.closerId ? userName.get(u.closerId) ?? '' : ''],
        claimedAt: u.createdAt, strong: false,
      })),
    ];

    const blockers = matches.filter((m) => m.active);
    return {
      checked: keys.length > 0,
      blocked: blockers.length > 0,
      matchKey: keys.length ? buildMatchKey(params.firstName, params.lastName, params.phone || params.mobile) : null,
      matches: blockers,
      expiredMatches: matches.filter((m) => !m.active),   // เคยเป็นของใคร แต่พ้น 6 เดือนแล้ว → เคลมได้
      weakMatches,
      reason: keys.length ? undefined : 'No phone number — the last-4-digits rule cannot be checked (warning based on name only)',
      ...extra,
    };
  }

  // ── Override: ขออนุมัติ manager เพื่อลงทะเบียนลูกค้าที่ชนสิทธิ์ ────────────
  async requestOverride(userId: string, dto: {
    firstName?: string; lastName?: string; phone?: string; mobile?: string;
    reason?: string; approverId?: string;
  }) {
    const dup = await this.checkDuplicate(dto);
    if (!dup.blocked || !dup.matchKey) throw new BadRequestException('This customer does not conflict with anyone — you can register');
    if (!dto.reason?.trim()) throw new BadRequestException('Please provide a reason for re-registering');

    const conflictWith = dup.matches
      .map((m) => `${m.owner}${m.owners.length ? ` (${m.owners.join(', ')})` : ''} — registered ${m.claimedAt.toISOString().slice(0, 10)}`)
      .join(' · ');

    const created = await this.prisma.customerDuplicateOverride.create({
      data: {
        matchKey: dup.matchKey,
        firstName: dto.firstName?.trim() || null,
        lastName: dto.lastName?.trim() || null,
        phoneLast4: dup.matchKey.split('|')[2] || null,
        conflictWith,
        reason: dto.reason.trim(),
        requestedById: userId,
        approverId: dto.approverId || null,
      },
    });
    // History (owner, 2026-12-01): the customer's name and the reason, never the phone digits the
    // match was made on.
    recordAudit(this.audit, userId, 'create', DUPLICATE_OVERRIDE_ENTITY, created.id, {
      after: { name: overrideName(created), status: created.status }, reason: shortText(created.reason),
    });
    return created;
  }

  async listOverrides(params: { status?: string; requestedById?: string }) {
    const rows = await this.prisma.customerDuplicateOverride.findMany({
      where: { ...(params.status ? { status: params.status } : {}), ...(params.requestedById ? { requestedById: params.requestedById } : {}) },
      orderBy: { createdAt: 'desc' }, take: 200,
    });
    const ids = [...new Set(rows.flatMap((r) => [r.requestedById, r.approverId]).filter(Boolean))] as string[];
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
    const nameById = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => ({
      ...r,
      requestedByName: nameById.get(r.requestedById) ?? '',
      approverName: r.approverId ? nameById.get(r.approverId) ?? '' : '',
    }));
  }

  async decideOverride(userId: string, id: string, approve: boolean, note?: string) {
    const row = await this.prisma.customerDuplicateOverride.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Request not found');
    if (row.status !== 'pending') throw new BadRequestException(`This request was already ${row.status === 'used' ? 'used' : 'resolved'}`);
    const decided = await this.prisma.customerDuplicateOverride.update({
      where: { id },
      data: {
        status: approve ? 'approved' : 'rejected',
        approverId: userId, decisionNote: note ?? null, decidedAt: new Date(),
      },
    });
    recordAudit(this.audit, userId, approve ? 'approve' : 'update', DUPLICATE_OVERRIDE_ENTITY, id, {
      changes: ['status'], before: { status: row.status }, after: { name: overrideName(decided), status: decided.status },
      ...(shortText(note) ? { note: shortText(note) } : {}),
    });
    return decided;
  }

  // Venio master import (non-agency customers) → CustomerLead, จับคู่ด้วยชื่อ, เติมช่องว่าง
  async importMaster(rows: any[], userId?: string): Promise<{ created: number; updated: number; skipped: number }> {
    let created = 0, updated = 0, skipped = 0;
    const batch = await this.prisma.importBatch.create({
      data: { entity: 'customer_lead', source: 'excel_import', importedByUserId: userId ?? null, totalCount: rows.length },
    }).catch(() => null);
    const legacyTag = {
      dataSource: 'excel_import', dataScope: 'legacy', reportEligible: false,
      importedByUserId: userId ?? null, importBatchId: batch?.id ?? null, importedAt: new Date(),
    };
    const FILL = ['phone', 'mobile', 'email', 'classification', 'source', 'group', 'note', 'interestedIn', 'primaryType', 'languageTag'];
    for (const row of rows) {
      const name = String(row.name || '').trim();
      if (!name || name === '-' || name === '- -' || name.replace(/[-\s]/g, '') === '') { skipped++; continue; }
      if (!row.phone && !row.mobile && !row.email) { skipped++; continue; }
      try {
        const existing = await this.prisma.customerLead.findFirst({ where: { name: { equals: name, mode: 'insensitive' } } });
        if (existing) {
          const data: any = {}; const cur = existing as any;
          for (const f of FILL) if (row[f] != null && String(row[f]).trim() !== '' && (cur[f] == null || String(cur[f]).trim() === '')) data[f] = String(row[f]).trim();
          if (row.tags?.length && !(cur.tags?.length)) data.tags = row.tags;
          if (Object.keys(data).length) { await this.prisma.customerLead.update({ where: { id: existing.id }, data }); updated++; } else skipped++;
        } else {
          const data: any = { name, primaryType: row.primaryType || 'lead', ...legacyTag };
          for (const f of FILL) if (row[f] != null && String(row[f]).trim() !== '' && f !== 'primaryType') data[f] = String(row[f]).trim();
          if (Array.isArray(row.tags)) data.tags = row.tags;
          await this.prisma.customerLead.create({ data });
          created++;
        }
      } catch { skipped++; }
    }
    if (batch) await this.prisma.importBatch.update({ where: { id: batch.id }, data: { createdCount: created, updatedCount: updated, skippedCount: skipped } }).catch(() => {});
    // one History row for the whole file, not one per customer
    recordAudit(this.audit, userId, 'create', CUSTOMER_IMPORT_ENTITY, batch?.id, {
      via: 'excel_import', created, updated, skipped, total: rows.length,
      note: `${created} created, ${updated} updated, ${skipped} skipped`,
    });
    return { created, updated, skipped };
  }

  async create(dto: any, userId?: string) {
    const d = this.clean(dto);
    // Company is optional — a Lead can be an individual. Derive the display name.
    const fullName = [d.firstName, d.lastName].map((x) => (x ?? '').trim()).filter(Boolean).join(' ');
    if (!d.name || !String(d.name).trim()) d.name = fullName || d.companyName || '';
    if (!d.name) throw new BadRequestException('First name or company name is required');
    // Phone/email are optional (not mandatory) — only a name is required.

    // ── National ID / Tax ID: ต้องไม่ซ้ำ (บล็อกเสมอ) ──
    d.nationalId = normId(d.nationalId) || null;
    if (d.nationalId) {
      const taken = await this.prisma.customerLead.findFirst({ where: { nationalId: d.nationalId }, select: { id: true, name: true } });
      if (taken) {
        throw new ConflictException({
          message: `This National ID / Tax ID is already registered (${taken.name})`,
          code: 'DUPLICATE_NATIONAL_ID',
        });
      }
    }

    // ── กันลูกค้าซ้ำ: ถ้าชนสิทธิ์ agency อื่น/walk-in ที่ยังไม่หมด 6 เดือน → บล็อก
    //    เว้นแต่ manager อนุมัติ override ให้แล้ว (ใช้ได้ครั้งเดียว)
    const dup = await this.checkDuplicate({
      firstName: d.firstName, lastName: d.lastName, phone: d.phone, mobile: d.mobile,
    });
    if (dup.blocked) {
      const override = dup.matchKey
        ? await this.prisma.customerDuplicateOverride.findFirst({
            where: { matchKey: dup.matchKey, status: 'approved', ...(userId ? { requestedById: userId } : {}) },
            orderBy: { decidedAt: 'desc' },
          }).catch(() => null)
        : null;
      if (!override) {
        throw new ConflictException({
          message: 'This customer is already registered — get manager approval before re-registering',
          code: 'DUPLICATE_CUSTOMER',
          matchKey: dup.matchKey,
          matches: dup.matches,
        });
      }
      // ใช้สิทธิ์ override แล้ว ปิดไม่ให้ใช้ซ้ำ
      await this.prisma.customerDuplicateOverride.update({
        where: { id: override.id }, data: { status: 'used', usedAt: new Date() },
      }).catch(() => {});
    }

    // Tags go through the shared vocabulary on the way in, so the same tag cannot be stored under
    // two spellings — which is exactly what a free-text field with no suggestions produced.
    if (d.tags !== undefined && this.tags) d.tags = await this.tags.canonicaliseFor('lead', d.tags);

    // ถ้าไม่ได้เลือก Owner → ผูกให้คนที่สร้าง (sales) อัตโนมัติ ลูกค้าจะ "วิ่งเข้าไปที่ sale" ทันที
    if ((!Array.isArray(d.ownerIds) || !d.ownerIds.length) && userId) {
      const emp = await this.prisma.employee.findFirst({ where: { userId }, select: { id: true } }).catch(() => null);
      if (emp) d.ownerIds = [emp.id];
    }

    const created = await this.prisma.customerLead.create({ data: d });
    void this.audit.log(userId, 'create', 'customer_lead', created.id, {
      after: { name: created.name, primaryType: created.primaryType },
    });
    // สร้าง Lead ใน Lead Registration → สร้าง Deal ใน Lead Status ให้อัตโนมัติ (ติดตามสถานะต่อได้เลย)
    // best-effort: ถ้าพลาดต้องไม่ทำให้การสร้าง lead ล้ม
    await this.autoCreateDeal(created, userId).catch((e) =>
      this.logger.warn(`auto-create deal for lead ${created.id} failed: ${String(e).slice(0, 200)}`),
    );
    // Workflow Engine — WF1: New Lead (timeline + notify sales/manager)
    void this.wf.emit('lead.created', 'lead', created.id, { name: created.name }, userId);
    return created;
  }

  /**
   * สร้าง Deal (Lead Status) จาก lead ที่เพิ่งสร้างใน Lead Registration
   * lead ใหม่ยังไม่มี deal จึงกันซ้ำแบบเบา ๆ; saleId = เจ้าของ lead ถ้ามี ไม่งั้นผู้สร้าง
   */
  private async autoCreateDeal(
    lead: { id: string; name: string; phone: string | null; mobile: string | null; agencyId: string | null; ownerIds: string[] },
    userId?: string,
  ): Promise<void> {
    if (!userId) return; // import/internal ไม่ผูก user → ข้าม
    const existing = await this.prisma.booking.findFirst({ where: { leadId: lead.id, deletedAt: null }, select: { id: true } });
    if (existing) return;
    let saleId = userId;
    const ownerEmpId = lead.ownerIds?.[0];
    if (ownerEmpId) {
      const emp = await this.prisma.employee.findUnique({ where: { id: ownerEmpId }, select: { userId: true } }).catch(() => null);
      if (emp?.userId) saleId = emp.userId;
    }
    const deal = await this.deals.create({ id: userId } as never, {
      dealName: undefined, // blank by default — Sales enters a unique deal name (card still shows customer)
      customerName: lead.name,
      customerPhone: lead.phone ?? lead.mobile ?? undefined,
      agencyId: lead.agencyId ?? undefined,
      leadId: lead.id,
      saleId,
      stage: 'open',
      _system: true, // bypass agency-completeness gate — a registered lead must always reach Lead Status
    });
    // Workflow Engine — WF2: Deal auto-created → timeline
    if (deal && (deal as { id?: string }).id) {
      void this.wf.emit('deal.created', 'deal', (deal as { id: string }).id, { dealName: lead.name, customerName: lead.name, leadId: lead.id }, userId);
    }
  }

  /**
   * สิทธิ์แก้ไข lead เอง (แก้ฟิลด์/ลบ): เจ้าของ + closer ที่ถูก assign + หัวหน้าทีม (ทีมตัวเอง) + manager ขึ้นไป
   * (2026-12-10: เพื่อนร่วมทีมทั่วไปไม่เห็นของกันแล้ว — common/customer-sight.ts)
   *
   * `closerIds` used to be left out, although the lead carries one and the app assigns closers to
   * leads: an assigned closer could open the deal — `DealsService.assertDealAccess` reads both
   * lists — and then be refused on everything belonging to the customer. The two rules disagreed
   * about the same person.
   */
  private async canEditLead(id: string, user?: EditUser): Promise<boolean> {
    if (!user) return true; // internal callers (import ฯลฯ) ไม่ผูก user
    const role = user.role ?? user.activeRole ?? '';
    if (['manager', 'super_admin', 'admin'].includes(role)) return true;
    const lead = await this.prisma.customerLead.findUnique({
      where: { id }, select: { id: true, ownerIds: true, closerIds: true, teamId: true, agencyId: true, leadType: true },
    });
    if (!lead) throw new NotFoundException('Lead not found');
    const s = await this.sight.sightFor(user, { deals: false });
    if (s.all) return true;
    // Online Sale (owner, 2026-10-27): online enquiries land in one place and somebody has to pass
    // each one to whoever will work it, which means editing a customer they do not own yet. Since
    // 2026-12-10 that is the ONLINE leads only ("they see everyone only on the Online Leads page");
    // `position` is checked rather than `role`, because an Online Sale holds role `sales`.
    if (lead.leadType === 'online') {
      const emp = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { position: true } }).catch(() => null);
      if (isAssignerPosition(emp?.position)) return true;
    }
    // Their own (seller or closer), or — for a team lead only — their team's (owner, 2026-12-10:
    // "only team leaders keep team access"; ordinary teammates no longer see each other's). Being
    // on one of the customer's deals lets you open it and add to it, not change it: that is below.
    return leadInSight(s, lead);
  }

  /** Built here rather than injected, so the many tests that construct this service still can. */
  private sightSvc?: CustomerSightService;
  private get sight(): CustomerSightService {
    return (this.sightSvc ??= new CustomerSightService(this.prisma, new WorkVisibilityService(this.prisma)));
  }

  /** The customers and agencies this person may see (common/customer-sight.ts). */
  sightFor(user: EditUser & { employeeId?: string | null; name?: string | null }): Promise<Sight> {
    return this.sight.sightFor(user);
  }

  /**
   * Marketing consent (owner, 2026-11-27, Meta phase 5). Whoever may edit the customer may record it
   * or withdraw it; who and when are kept, and the audit log keeps every change.
   */
  async setMarketingConsent(id: string, consent: unknown, user?: EditUser) {
    if (typeof consent !== 'boolean') throw new BadRequestException('Consent is on or off');
    await this.assertLeadAccess(id, user);
    const row = await this.prisma.customerLead.update({
      where: { id },
      data: { marketingConsent: consent, marketingConsentAt: new Date(), marketingConsentById: user?.id ?? null },
      select: { id: true, marketingConsent: true, marketingConsentAt: true },
    });
    if (user?.id) void this.audit.log(user.id, 'update', 'customer_lead', id, { marketingConsent: consent });
    return row;
  }

  /** As above, but throws. Used where the lead itself is being changed. */
  private async assertLeadAccess(id: string, user?: EditUser) {
    if (await this.canEditLead(id, user)) return;
    throw new ForbiddenException('You can only edit leads owned by you or your team');
  }

  // ── Further phone numbers (owner, 2026-12-15, #11) ──────────────────────────────────────────
  // One row per number in `customer_phones` (customer-phones.rules.ts). The customer's own Telephone
  // and Mobile are not touched here, and editing those deletes nothing here. Whoever may edit the
  // customer may change these (assertLeadAccess, the rule of PATCH /customer-leads/:id); each change is
  // one History row on the customer that names the kind of number, never its digits.

  async addPhone(id: string, body: unknown, user?: EditUser) {
    await this.assertLeadAccess(id, user);
    const read = readPhoneInput(body);
    if ('error' in read) throw new BadRequestException(read.error);
    const p = read.ok as PhoneInput;
    const lead = await this.leadForPhones(id);
    await this.refuseTakenNumber(id, lead, p.normalized);
    try {
      await this.prisma.$transaction(async (tx) => {
        if (p.isPrimary) await tx.customerPhone.updateMany({ where: { customerLeadId: id, isPrimary: true }, data: { isPrimary: false } });
        await tx.customerPhone.create({
          data: {
            customerLeadId: id, number: p.number, normalized: p.normalized, kind: p.kind, label: p.label,
            isPrimary: p.isPrimary, source: 'manual', createdById: user?.id ?? null,
          },
        });
      });
    } catch (e) {
      throw phoneWriteError(e);
    }
    this.logPhoneChange(user?.id, id, lead.name, phoneChangeNote('added', p.kind));
    return { phones: await this.phonesOf(id) };
  }

  async updatePhone(id: string, phoneId: string, body: unknown, user?: EditUser) {
    await this.assertLeadAccess(id, user);
    const read = readPhoneInput(body, true);
    if ('error' in read) throw new BadRequestException(read.error);
    const p = read.ok;
    const row = await this.prisma.customerPhone.findFirst({ where: { id: phoneId, customerLeadId: id } });
    if (!row) throw new NotFoundException(NOT_THIS_CUSTOMERS_NUMBER);
    const lead = await this.leadForPhones(id);
    const data: Prisma.CustomerPhoneUpdateInput = {};
    if (p.number !== undefined && p.number !== row.number) {
      if (p.normalized !== row.normalized) await this.refuseTakenNumber(id, lead, p.normalized!, row.id);
      data.number = p.number;
      data.normalized = p.normalized;
    }
    if (p.kind !== undefined && p.kind !== row.kind) data.kind = p.kind;
    if (p.label !== undefined && p.label !== row.label) data.label = p.label;
    if (p.isPrimary !== undefined && p.isPrimary !== row.isPrimary) data.isPrimary = p.isPrimary;
    if (!Object.keys(data).length) return { phones: await this.phonesOf(id) };
    try {
      await this.prisma.$transaction(async (tx) => {
        if (data.isPrimary === true) {
          await tx.customerPhone.updateMany({ where: { customerLeadId: id, isPrimary: true, id: { not: row.id } }, data: { isPrimary: false } });
        }
        await tx.customerPhone.update({ where: { id: row.id }, data });
      });
    } catch (e) {
      throw phoneWriteError(e);
    }
    const onlyPrimary = Object.keys(data).length === 1 && data.isPrimary === true;
    this.logPhoneChange(user?.id, id, lead.name, phoneChangeNote(onlyPrimary ? 'primary' : 'edited', String(data.kind ?? row.kind)));
    return { phones: await this.phonesOf(id) };
  }

  async removePhone(id: string, phoneId: string, user?: EditUser) {
    await this.assertLeadAccess(id, user);
    const row = await this.prisma.customerPhone.findFirst({ where: { id: phoneId, customerLeadId: id }, select: { id: true, kind: true } });
    if (!row) throw new NotFoundException(NOT_THIS_CUSTOMERS_NUMBER);
    const lead = await this.leadForPhones(id);
    await this.prisma.customerPhone.delete({ where: { id: row.id } });
    this.logPhoneChange(user?.id, id, lead.name, phoneChangeNote('removed', row.kind));
    return { phones: await this.phonesOf(id) };
  }

  private async leadForPhones(id: string) {
    const lead = await this.prisma.customerLead.findUnique({ where: { id }, select: { name: true, phone: true, mobile: true } });
    if (!lead) throw new NotFoundException('Lead not found');
    return lead;
  }

  /** A number the customer already has: as Telephone or Mobile, or as another of these. */
  private async refuseTakenNumber(id: string, lead: { phone: string | null; mobile: string | null }, normalized: string, exceptId?: string) {
    const own = ownFieldOf(lead, normalized);
    if (own) throw new ConflictException(`This number is already the customer's ${own}`);
    const other = await this.prisma.customerPhone.findFirst({
      where: { customerLeadId: id, normalized, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true },
    });
    if (other) throw new ConflictException(NUMBER_ALREADY_STORED);
  }

  /** The Phones section after a change. Empty when they cannot be read back (the change itself was made). */
  private async phonesOf(id: string): Promise<StoredPhone[]> {
    return (await readStoredPhones(this.prisma, [id], (e) => this.logger?.warn(`Customer ${id}: further numbers not read back: ${describeError(e)}`)))?.get(id) ?? [];
  }

  private logPhoneChange(userId: string | undefined, id: string, name: string, note: string) {
    recordAudit(this.audit, userId, 'update', 'customer_lead', id, { changes: ['phones'], after: { name }, note });
  }

  /**
   * Is this person working one of the customer's deals?
   *
   * A deal names its own people — sale, closer, whoever created it — and `assertDealAccess` lets
   * every one of them open it, read the customer's notes and photos, and work the deal. The
   * customer's own record knew nothing about any of that: it asked only about the lead's owners and
   * their team. So somebody who assisted on a deal could open it, read every note on it, type a new
   * one, press Add — and be told the customer was not theirs, losing what they had typed.
   */
  private async worksOnLeadDeal(leadId: string, user?: EditUser): Promise<boolean> {
    if (!user?.id) return false;
    const deal = await this.prisma.booking.findFirst({
      where: {
        leadId,
        deletedAt: null,
        OR: [{ saleId: user.id }, { closerId: user.id }, { createdById: user.id }],
      },
      select: { id: true },
    }).catch(() => null);
    return !!deal;
  }

  /**
   * Who may read the customer's record and add to it.
   *
   * Wider than editing the lead on purpose: adding a note is append-only collaboration, and anyone
   * on one of the customer's deals can already read every note on it through the deal. Changing the
   * lead's own fields, or deleting it, still takes `assertLeadAccess`.
   */
  private async assertCustomerRecordAccess(leadId: string, user?: EditUser) {
    if (await this.canEditLead(leadId, user)) return;
    if (await this.worksOnLeadDeal(leadId, user)) return;
    throw new ForbiddenException(NOT_YOUR_CUSTOMER);
  }

  /**
   * `assign.rule`: the online-lead rules gave the seller (2026-12-10, online-sale/lead-rules.rules.ts).
   * It goes into the `assign` entry beside "A → B", which is how the lead later reads "Automatic, by the
   * online rules" and not "Manual" (lead-brief.ts assignedOf).
   */
  async update(id: string, dto: any, user?: EditUser, assign?: { rule: string; reason?: string | null }) {
    await this.assertLeadAccess(id, user);
    // a field sent as the word "null" stays as it was (nothing-sent.rules.ts), before anything reads it
    dto = withoutNothingSent(dto ?? {});
    const userId = user?.id;
    // Reassignment tracking — capture the Sales/Closer assignment before the update so we can log
    // a clean before→after (with names) if it changes.
    const trackAssign = dto.ownerIds !== undefined || dto.closerIds !== undefined;
    const beforeAssign = trackAssign
      ? await this.prisma.customerLead.findUnique({ where: { id }, select: { ownerIds: true, closerIds: true } })
      : null;
    // National ID / Tax ID: ถ้ามีการแก้ ต้องไม่ซ้ำกับ lead อื่น
    if (dto.nationalId !== undefined) {
      dto.nationalId = normId(dto.nationalId) || null;
      if (dto.nationalId) {
        const taken = await this.prisma.customerLead.findFirst({
          where: { nationalId: dto.nationalId, id: { not: id } }, select: { id: true, name: true },
        });
        if (taken) throw new ConflictException({ message: `This National ID / Tax ID is already registered (${taken.name})`, code: 'DUPLICATE_NATIONAL_ID' });
      }
    }
    // #5 ปิด Lead → ต้องมีเหตุผล (Closed Reason) + บันทึกเวลา
    const CLOSED_STATES: readonly string[] = CLOSED_LEAD_STATES;
    const isClosing = dto.status && CLOSED_STATES.includes(dto.status);
    // capture the previous state once — needed for WF7 (close) / WF8 (reopen) transition detection
    const prev = (dto.status !== undefined || isClosing)
      ? await this.prisma.customerLead.findUnique({ where: { id }, select: { status: true, closedAt: true, lostReason: true, name: true } })
      : null;
    if (isClosing) {
      if (!dto.lostReason && !prev?.lostReason) throw new BadRequestException('Please provide a Closed Reason');
      if (!dto.closedAt) dto.closedAt = new Date();
    }
    // Same fold as on create, so editing a lead cannot reintroduce a second spelling of one tag.
    if (dto.tags !== undefined && this.tags) dto.tags = await this.tags.canonicaliseFor('lead', dto.tags);
    // the row as it was, so History lists only what really changed (and never the phone/e-mail values)
    // (a failed read only makes History less specific - it never stops the save)
    const beforeRow = await Promise.resolve()
      .then(() => this.prisma.customerLead.findUnique({ where: { id } }))
      .catch(() => null);
    const updated = await this.prisma.customerLead.update({ where: { id }, data: this.clean(dto) });

    // Follow-up / Report Status → Kanban: when the lead's reportStatus changes, move its linked
    // deal(s) to the matching stage (Holding ↔ 4th Follow Up, etc.) via the existing RS_TO_STAGE
    // mapping. Mirrors the office-visit sync; scoped to this lead's deals (already access-checked).
    if (dto.reportStatus !== undefined) {
      const rsValue = String(dto.reportStatus ?? '');
      const stage = RS_TO_STAGE[rsValue];
      if (stage) {
        // after the Holding/Reservation merge the stage alone is not enough — carry the sub status
        const sub = subStatusForReportStatus(rsValue);
        // A deal already won or lost stays where it is (2026-12-05): moving every deal of the lead
        // pulled finished and cancelled deals back into Holding, and the report counted them.
        const finished = (await this.prisma.dealStage.findMany({
          where: { OR: [{ isWon: true }, { isLost: true }] }, select: { key: true },
        }).catch(() => [] as { key: string }[])).map((x) => x.key);
        const moving = {
          leadId: id, deletedAt: null,
          AND: [{ status: { notIn: finished } }],
          OR: [{ status: { not: stage } }, ...(sub ? [{ subStatus: { not: sub } }] : [])],
        };
        // Which deals are about to move - `updateMany` does not say, and the unit hold has to be
        // brought into step for each of them afterwards.
        const movedIds = this.unitHold
          ? (await this.prisma.booking.findMany({ where: moving, select: { id: true } }).catch(() => [])).map((d) => d.id)
          : [];
        await this.prisma.booking.updateMany({
          where: moving,
          data: { status: stage, funnelStage: stage, subStatus: sub, stageChangedAt: new Date() },
        }).catch(() => null);
        await this.unitHold?.syncMany(movedIds, 'lead status change');
      }
    }

    // WF7 — Close/Lost: fire once on the transition into a closed state
    if (isClosing && prev && !CLOSED_STATES.includes(prev.status ?? '')) {
      void this.wf.emit('lead.closed', 'lead', id, {
        name: prev.name, status: updated.status,
        reason: dto.lostReason ?? prev.lostReason ?? null,
      }, userId);
    }
    // WF8 — Reopen: transition from a closed state back to active
    if (dto.status === 'active' && prev && CLOSED_STATES.includes(prev.status ?? '')) {
      const days = prev.closedAt ? Math.floor((Date.now() - new Date(prev.closedAt).getTime()) / 86400000) : null;
      void this.wf.emit('lead.reopened', 'lead', id, {
        name: prev.name, closedAt: prev.closedAt?.toISOString() ?? null,
        daysSinceClose: days, within90: days !== null && days <= 90,
      }, userId);
    }
    // Was `changes: { ...dto }` - every value sent, phone, e-mail and National ID included, and an
    // object History could not read. Now: the fields that changed, before and after, private ones
    // named but never copied (audit-changes.ts).
    const diff = auditChanges(
      beforeRow as unknown as Record<string, unknown> | null,
      updated as unknown as Record<string, unknown>,
      Object.keys(this.clean(dto)),
      { name: updated.name },
    );
    void this.audit.log(userId, 'update', 'customer_lead', id, {
      ...diff,
      ...(isClosing
        ? { closed: true, status: updated.status, lostReason: dto.lostReason ?? updated.lostReason }
        : {}),
    });
    // Reassignment tracking — if Sales/Closer actually changed, log a dedicated, readable audit
    // entry with names (before → after). Surfaced in the deal timeline.
    if (trackAssign && beforeAssign) {
      const bOwn = beforeAssign.ownerIds ?? [];
      const aOwn = dto.ownerIds !== undefined ? (updated.ownerIds ?? []) : bOwn;
      const bClo = beforeAssign.closerIds ?? [];
      const aClo = dto.closerIds !== undefined ? (updated.closerIds ?? []) : bClo;
      const same = (x: string[], y: string[]) => JSON.stringify([...x].sort()) === JSON.stringify([...y].sort());
      const salesChanged = dto.ownerIds !== undefined && !same(bOwn, aOwn);
      const closerChanged = dto.closerIds !== undefined && !same(bClo, aClo);
      if (salesChanged || closerChanged) {
        const ids = [...new Set([...bOwn, ...aOwn, ...bClo, ...aClo])];
        const emps = ids.length
          ? await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, userId: true } }).catch(() => [])
          : [];
        const nm = new Map(emps.map((e) => [e.id, e.name]));
        const uid = new Map(emps.map((e) => [e.id, e.userId]));
        const names = (arr: string[]) => arr.map((i) => nm.get(i) ?? i).join(', ') || '—';
        const meta: Record<string, unknown> = {};
        if (salesChanged) meta.sales = `${names(bOwn)} → ${names(aOwn)}`;
        if (closerChanged) meta.closer = `${names(bClo)} → ${names(aClo)}`;
        if (salesChanged && assign?.rule) {
          meta.rule = assign.rule;
          if (assign.reason) meta.ruleReason = assign.reason;
        }
        void this.audit.log(userId, 'assign', 'customer_lead', id, meta);
        // ASSIGN-MULTI: keep the linked deals' single primary saleId/closerId in sync (= first assignee's User id).
        const dealData: Record<string, unknown> = {};
        if (salesChanged) dealData.saleId = aOwn[0] ? (uid.get(aOwn[0]) ?? null) : null;
        if (closerChanged) dealData.closerId = aClo[0] ? (uid.get(aClo[0]) ?? null) : null;
        // the deals whose seller this changes: an online one starts its 3-day follow-up with the new seller
        const newSeller = typeof dealData.saleId === 'string' ? dealData.saleId : null;
        const moved = newSeller
          ? await Promise.resolve()
            .then(() => this.prisma.booking.findMany({ where: { leadId: id, deletedAt: null, OR: [{ saleId: null }, { saleId: { not: newSeller } }] }, select: { id: true } }))
            .catch(() => [] as { id: string }[])
          : [];
        if (Object.keys(dealData).length) {
          await this.prisma.booking.updateMany({ where: { leadId: id, deletedAt: null }, data: dealData }).catch(() => {});
        }
        if (moved?.length && userId) {
          await this.deals?.startOnlinePlans?.({ id: userId } as never, moved.map((d) => d.id))
            ?.catch((e: unknown) => this.logger.warn(`online follow-up plan of ${id} failed: ${describeError(e)}`));
        }
      }
    }
    return updated;
  }

  async delete(id: string, user?: EditUser) {
    await this.assertLeadAccess(id, user);
    const userId = user?.id;
    const before = await this.prisma.customerLead.findUnique({ where: { id }, select: { name: true } });
    const deleted = await this.prisma.customerLead.delete({ where: { id } });
    void this.audit.log(userId, 'delete', 'customer_lead', id, {
      before: { name: before?.name },
    });
    return deleted;
  }

  // ── per-customer sub-records (contact/address/task/conversation/deal/...) ──
  async listRecords(customerLeadId: string, kind?: string, user?: EditUser) {
    await this.assertCustomerRecordAccess(customerLeadId, user);
    const rows = await this.prisma.customerRecord.findMany({
      where: { customerLeadId, ...(kind ? { kind } : {}) },
      orderBy: { createdAt: 'desc' },
    });
    // Resolve who created / last-edited each record → names for display (General Note author, etc.)
    const uids = [...new Set(rows.flatMap((r) => [r.createdById, r.editedById]).filter(Boolean))] as string[];
    const users = uids.length
      ? await this.prisma.user.findMany({ where: { id: { in: uids } }, select: { id: true, name: true } })
      : [];
    const nm = new Map(users.map((u) => [u.id, u.name]));
    const respondIo = !respondIoHidden();
    return rows.map((r) => {
      const createdByName = r.createdById ? nm.get(r.createdById) ?? null : null;
      return {
        ...r,
        createdByName,
        editedByName: r.editedById ? nm.get(r.editedById) ?? null : null,
        // where it came from and what was keyed in (owner, 2026-12-26; home/feed-facts.rules)
        ...recordDetails(r.kind, r.data, createdByName, respondIo),
      };
    });
  }

  // หา lead แม่ของ record เพื่อเช็คสิทธิ์ (record มีแต่ recordId)
  private async assertRecordAccess(recordId: string, user?: EditUser) {
    const rec = await this.prisma.customerRecord.findUnique({
      where: { id: recordId }, select: { customerLeadId: true, createdById: true },
    });
    if (!rec) throw new NotFoundException('Record not found');
    // Whoever wrote it can always correct or withdraw it. Without this, somebody allowed to add a
    // note could not fix their own typo a second later.
    if (user?.id && rec.createdById === user.id) return;
    await this.assertCustomerRecordAccess(rec.customerLeadId, user);
  }

  /** Access-checked fetch of a photo-evidence record → returns its stored { path, type }. */
  async getPhotoRecord(recordId: string, user?: EditUser): Promise<{ path: string; type?: string }> {
    await this.assertRecordAccess(recordId, user);
    const rec = await this.prisma.customerRecord.findUnique({ where: { id: recordId }, select: { kind: true, data: true } });
    if (!rec || rec.kind !== 'photo') throw new NotFoundException('Photo not found');
    const data = (rec.data ?? {}) as { path?: string; type?: string };
    if (!data.path) throw new NotFoundException('Photo file missing');
    return { path: data.path, type: data.type };
  }

  async createRecord(customerLeadId: string, userId: string, dto: { kind: string; data?: any; status?: string; dueDate?: string }, user?: EditUser) {
    await this.assertCustomerRecordAccess(customerLeadId, user);
    if (dto.kind === 'conversation') await this.assertCanModifyRecord(user);
    // without the fields sent as "null", and respond.io's Details without "Buyer type: null." (nothing-sent.rules.ts)
    dto = { ...dto, data: recordDataAsSent(dto.data) };
    // Follow-up date is optional for conversation minutes (free-text). If present, it feeds the lead.
    const followUp = dto.data?.followUpDate || dto.dueDate;
    const rec = await this.prisma.customerRecord.create({
      data: {
        // a follow-up report's ticks are written by its own route only (deals/online-follow-up.rules.ts)
        customerLeadId, kind: dto.kind, data: withoutReport(dto.data ?? {}), status: dto.status,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : (followUp ? new Date(followUp) : undefined), createdById: userId,
      },
    });
    // the kind and the customer only - a contact's phone/e-mail or a note's words stay out of History
    recordAudit(this.audit, userId, 'create', 'customer_record', rec.id, { after: { kind: rec.kind, leadId: customerLeadId } });
    // WF4 — activity → timeline + update lead follow-up (append-only via engine)
    if (dto.kind === 'conversation') {
      void this.wf.emit('activity.logged', 'lead', customerLeadId, {
        channel: dto.data?.conversationType ?? 'Other',
        outcome: dto.data?.callOutcome ?? dto.data?.nextStep,
        followUpDate: followUp,
      }, userId);
    }
    return rec;
  }

  /** Management + Sales/Closer can edit/delete conversation notes; Agency Support is view-only. */
  private async assertCanModifyRecord(user?: EditUser) {
    if (!user) return; // internal callers (workflow/import)
    const role = user.role ?? user.activeRole ?? '';
    if (['manager', 'super_admin', 'admin'].includes(role)) return; // Management
    const emp = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { position: true } }).catch(() => null);
    if (emp?.position === 'agency_support') {
      throw new ForbiddenException('Agency Support has view-only access to conversation notes');
    }
  }

  async updateRecord(recordId: string, dto: { data?: any; status?: string; dueDate?: string }, user?: EditUser) {
    await this.assertRecordAccess(recordId, user);
    await this.assertCanModifyRecord(user);
    // Correcting a note's words keeps the follow-up report it was saved with, and cannot write one.
    const stored = dto.data !== undefined
      ? await Promise.resolve().then(() => this.prisma.customerRecord.findUnique({ where: { id: recordId }, select: { data: true } })).catch(() => null)
      : null;
    const updated = await this.prisma.customerRecord.update({
      where: { id: recordId },
      data: {
        ...(dto.data !== undefined ? { data: keepReport(dto.data, stored?.data) as never } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.dueDate !== undefined ? { dueDate: dto.dueDate ? new Date(dto.dueDate) : null } : {}),
        editedById: user?.id ?? null,
        editedAt: new Date(),
      },
    });
    void this.audit.log(user?.id ?? undefined, 'update', 'customer_record', recordId, { after: { kind: updated.kind } });
    return updated;
  }

  async deleteRecord(recordId: string, user?: EditUser) {
    await this.assertRecordAccess(recordId, user);
    await this.assertCanModifyRecord(user);
    const rec = await this.prisma.customerRecord.findUnique({ where: { id: recordId }, select: { kind: true, customerLeadId: true } });
    const res = await this.prisma.customerRecord.delete({ where: { id: recordId } });
    void this.audit.log(user?.id ?? undefined, 'delete', 'customer_record', recordId, { before: { kind: rec?.kind, leadId: rec?.customerLeadId } });
    return res;
  }

  // Global contacts list (all customer_records of kind 'contact', joined with company name)
  async allContacts(params: { search?: string; owner?: string; sight?: Sight }) {
    // The caller's sight (owner, 2026-12-10 — common/customer-sight.ts): a manager reads every
    // contact; anyone else the contact people of the customers in their sight, and the agencies in
    // their sight. Applied in the query, so the 2000 newest are theirs and not the company's.
    const ids = params.sight ? await sightIds(this.prisma, params.sight) : ({ all: true } as const);
    const inAgencies = params.sight ? agencySightWhere(params.sight) : null;
    // 1) ผู้ติดต่อรายบุคคล (CustomerRecord kind='contact' — สร้างเอง/import จาก Venio)
    const recs = await this.prisma.customerRecord.findMany({
      where: { kind: 'contact', ...(ids.all ? {} : { customerLeadId: { in: ids.leadIds } }) },
      orderBy: { updatedAt: 'desc' }, take: 2000,
    });
    const leadIds = [...new Set(recs.map((r) => r.customerLeadId))];
    const leads = await this.prisma.customerLead.findMany({ where: { id: { in: leadIds } }, select: { id: true, name: true, ownerIds: true } });
    const leadMap = new Map(leads.map((l) => [l.id, l]));
    const personRows = recs.map((r) => {
      const d: any = r.data ?? {};
      const lead = leadMap.get(r.customerLeadId);
      return {
        id: r.id, customerLeadId: r.customerLeadId, agencyId: null as string | null,
        name: d.name ?? '', position: d.position ?? '', phone: d.phone ?? '', mobile: d.mobile ?? '',
        email: d.email ?? '', birthdate: d.birthdate ?? '', tags: d.tags ?? [],
        company: lead?.name ?? '', ownerIds: lead?.ownerIds ?? [], updatedAt: r.updatedAt as Date | null,
      };
    });

    // 2) ผู้ติดต่อจาก Agency (ร้านที่มีเบอร์/อีเมล/ผู้จัดการ) — ข้อมูลติดต่อหลักของแต่ละร้าน
    const agencies = await this.prisma.agency.findMany({
      where: {
        status: 'active', OR: [{ phone: { not: null } }, { email: { not: null } }, { managerName: { not: null } }],
        ...(inAgencies ? { AND: [inAgencies] } : {}),
      },
      select: {
        id: true, name: true, code: true, managerName: true, ownerName: true, phone: true, email: true, lineId: true, updatedAt: true,
        assignments: { where: { isActive: true }, select: { employeeId: true } },
      },
      orderBy: { name: 'asc' }, take: 3000,
    });
    const agencyRows = agencies.map((a) => ({
      id: `ag-${a.id}`, customerLeadId: '', agencyId: a.id,
      name: a.managerName ?? a.ownerName ?? a.name, position: a.managerName ? 'Store manager' : 'Store contact (Agency)',
      phone: a.phone ?? '', mobile: '', email: a.email ?? '', birthdate: '',
      tags: [a.code, ...(a.lineId ? ['LINE'] : [])].filter(Boolean) as string[],
      company: a.name, ownerIds: a.assignments.map((x) => x.employeeId), updatedAt: a.updatedAt as Date | null,
    }));

    let rows: any[] = [...personRows, ...agencyRows];
    if (params.search) {
      const q = params.search.toLowerCase();
      rows = rows.filter((r) => [r.name, r.company, r.phone, r.mobile, r.email, r.position].some((v) => String(v).toLowerCase().includes(q)));
    }
    if (params.owner) rows = rows.filter((r) => r.ownerIds.includes(params.owner!));
    return rows;
  }

  // counts per kind (for tab badges on the detail page)
  /**
   * Zoho stage 3 (2026-11-27): what Zoho holds about this customer, read-only — its calls,
   * meetings, tasks, notes and deals (copied by the Zoho sync), and the Zoho owner, campaign,
   * interest, city, country and first web page kept by the import. The same people who may read the customer's notes may read this.
   * A `zoho_link`'s filled-in email and phone are not sent: the customer's own fields show them.
   */
  async zohoHistory(customerLeadId: string, user?: EditUser) {
    await this.assertCustomerRecordAccess(customerLeadId, user);
    const [activities, total, records] = await Promise.all([
      this.prisma.zohoActivity.findMany({
        where: { customerLeadId },
        orderBy: [{ occurredAt: { sort: 'desc', nulls: 'last' } }, { zohoId: 'desc' }],
        take: 500,
      }).catch(() => []),
      this.prisma.zohoActivity.count({ where: { customerLeadId } }).catch(() => 0),
      this.prisma.customerRecord.findMany({
        where: { customerLeadId, kind: { in: ['zoho_owner', 'attribution', 'zoho_interest', 'zoho_place', 'zoho_link'] } },
        select: { kind: true, data: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const data = (k: string) => records.filter((r) => r.kind === k).map((r) => (r.data ?? {}) as Record<string, unknown>);
    const links = data('zoho_link');
    const attribution = data('attribution').find((a) => a.source === 'zoho') ?? (links.find((l) => l.attribution)?.attribution as Record<string, unknown> | undefined) ?? null;
    return {
      total,
      activities: activities.map((a) => ({ ...a, amount: a.amount === null ? null : Number(a.amount) })),
      zohoOwner: (data('zoho_owner')[0]?.name as string | undefined) ?? null,
      attribution,
      interest: data('zoho_interest')[0] ?? (links.find((l) => l.interest)?.interest as Record<string, unknown> | undefined) ?? null,
      place: placeShown(records),
      links: links.map((l) => ({ zohoId: l.zohoId ?? null, by: l.by ?? null })),
    };
  }

  /**
   * Online Sale phase 1 (owner, 2026-11-27): "Contacted" — how the customer was reached, a note, and
   * the next follow-up. Anyone working the customer may record it (the notes rule). A real contact
   * (not a note: writing "called, no answer" is not an answer — review, 2026-11-27) moves
   * `lastContactedAt` and, the first time, `firstContactedAt`, which the 1-hour target is measured by.
   * No next follow-up given = the current one is kept; an explicit null clears it.
   */
  async recordContact(customerLeadId: string, body: { method?: unknown; note?: unknown; nextFollowUpAt?: unknown }, user?: EditUser) {
    await this.assertCustomerRecordAccess(customerLeadId, user);
    const now = new Date();
    const c = cleanContact(body ?? {}, now);
    if ('error' in c) throw new BadRequestException(c.error);
    const lead = await this.prisma.customerLead.findUnique({ where: { id: customerLeadId }, select: { id: true } });
    if (!lead) throw new NotFoundException('Customer not found');
    const reached = c.method !== 'note';
    const [, updated] = await this.prisma.$transaction([
      this.prisma.customerRecord.create({
        data: { customerLeadId, kind: 'contact_log', data: { method: c.method, note: c.note } as never, createdById: user?.id ?? null },
      }),
      this.prisma.customerLead.update({
        where: { id: customerLeadId },
        data: {
          ...(reached ? { lastContactedAt: now } : {}),
          ...(c.nextFollowUpAt !== undefined ? { nextFollowUpAt: c.nextFollowUpAt } : {}),
        },
        select: { id: true, lastContactedAt: true, firstContactedAt: true, nextFollowUpAt: true },
      }),
    ]);
    // the first answer: one conditional write, so two saves at once cannot both stamp it
    if (reached && (await markFirstContact(this.prisma, customerLeadId, now)) && !updated.firstContactedAt) updated.firstContactedAt = now;
    if (user?.id) void this.audit.log(user.id, 'update', 'customer_lead', customerLeadId, { action: 'contacted', method: c.method });
    return updated;
  }

  /** The customer's WhatsApp messages (Online Sale phase 1), oldest first, read-only. Same people as the notes. */
  async whatsappMessages(customerLeadId: string, user?: EditUser) {
    await this.assertCustomerRecordAccess(customerLeadId, user);
    const rows = await this.prisma.waMessage.findMany({
      where: { customerLeadId },
      orderBy: { sentAt: 'desc' },
      take: 300,
      select: { id: true, direction: true, type: true, text: true, sentAt: true, status: true },
    }).catch(() => []);
    const made = user ? await this.taskSvc?.tasksOfMessages(user, WA_MESSAGE_SOURCE, rows.map((r) => r.id)) : undefined;
    return rows.reverse().map((r) => ({ ...r, task: made?.get(r.id) ?? null }));
  }

  /** Make one of this customer's WhatsApp messages into a task. Same people as reading them. */
  async whatsappTask(customerLeadId: string, messageId: string, dto: CreateTaskDto, user: RequestUser) {
    if (!this.taskSvc) throw new BadRequestException('Tasks are not available');
    await this.assertCustomerRecordAccess(customerLeadId, user);
    const m = await this.prisma.waMessage.findFirst({ where: { id: messageId, customerLeadId }, select: { id: true } });
    if (!m) throw new NotFoundException('Message not found');
    return this.taskSvc.createFromMessage(user, dto, { sourceType: WA_MESSAGE_SOURCE, sourceId: m.id, customerLeadId });
  }

  /**
   * The tasks about this customer. The Task tab used to keep a list of its own (customer_records,
   * kind 'task') that never reached anybody's task list or calendar; those older entries stay
   * readable under it.
   */
  async customerTasks(customerLeadId: string, user?: EditUser) {
    await this.assertCustomerRecordAccess(customerLeadId, user);
    return this.taskSvc && user ? this.taskSvc.ofCustomer(user, customerLeadId) : [];
  }

  async recordCounts(customerLeadId: string, user?: EditUser) {
    await this.assertCustomerRecordAccess(customerLeadId, user);
    const [grouped, whatsapp] = await Promise.all([
      this.prisma.customerRecord.groupBy({ by: ['kind'], where: { customerLeadId }, _count: { _all: true } }),
      // Online Sale (2026-11-27): the customer page shows a WhatsApp tab when there are messages
      Promise.resolve().then(() => this.prisma.waMessage.count({ where: { customerLeadId } })).catch(() => 0),
    ]);
    return { ...Object.fromEntries(grouped.map((g) => [g.kind, g._count._all])), ...(whatsapp ? { whatsapp } : {}) };
  }

  /**
   * FR09: "show report history and which projects were presented or visited".
   *
   * Derived from the customer's own appointments rather than stored on the lead: the appointments
   * already record the projects, and a second copy would disagree with them the first time one was
   * edited. Project names come from the master, and an id with no name still appears - a renamed
   * or removed project should be visible, not silently dropped.
   */
  async projectsShown(customerLeadId: string, user?: EditUser) {
    await this.assertCustomerRecordAccess(customerLeadId, user);
    const appts = await this.prisma.appointment.findMany({
      where: { leadId: customerLeadId, deletedAt: null },
      select: {
        id: true, apptDate: true, status: true, purposes: true,
        projectId: true, projectIds: true, projectName: true,
      },
      orderBy: { apptDate: 'desc' },
    });
    const ids = [...new Set(appts.flatMap((a) => [a.projectId, ...(a.projectIds ?? [])]).filter(Boolean) as string[])];
    const projects = ids.length
      ? await this.prisma.project.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }).catch(() => [])
      : [];
    const names = Object.fromEntries(projects.map((p) => [p.id, p.name]));
    return {
      appointments: appts.length,
      projects: projectsShownTo(appts, names),
      emptyText: projectsShownEmptyText(appts.length),
    };
  }

  // quick "log contact" — bumps lastContactedAt and optionally sets next follow-up
  async logContact(id: string, nextFollowUpAt?: string, user?: EditUser) {
    await this.assertLeadAccess(id, user);
    const row = await this.prisma.customerLead.update({
      where: { id },
      data: { lastContactedAt: new Date(), ...(nextFollowUpAt ? { nextFollowUpAt: new Date(nextFollowUpAt) } : {}) },
    });
    recordAudit(this.audit, user?.id, 'update', 'customer_lead', id, {
      changes: nextFollowUpAt ? ['lastContactedAt', 'nextFollowUpAt'] : ['lastContactedAt'],
      after: { name: row.name }, note: 'logged a contact',
    });
    return row;
  }

  // ฟิลด์ภายในที่ client ห้ามเซ็ตเอง (mass-assignment) — id/timestamps + legacy/import/activation
  private static readonly PROTECTED_FIELDS = [
    'id', 'createdAt', 'updatedAt',
    'dataSource', 'dataScope', 'reportEligible', 'importBatchId', 'importedByUserId', 'importedAt',
    'originalCreatedAt', 'externalRecordId', 'activatedAt', 'activatedByUserId', 'venioDealNo',
    // set only through setMarketingConsent, which records who and when
    'marketingConsent', 'marketingConsentAt', 'marketingConsentById',
  ];
  private clean(dto: any) {
    // a field sent as the word "null" is not saved (respond.io's AI Agent, 2026-12-29: nothing-sent.rules.ts)
    const d: any = { ...withoutNothingSent(dto ?? {}) };
    for (const k of CustomerLeadService.PROTECTED_FIELDS) delete d[k];
    for (const k of ['nextFollowUpAt', 'lastContactedAt']) if (d[k]) d[k] = new Date(d[k]);
    return d;
  }

  // Seed / refresh CustomerLeads from Venio deals (each deal = a buyer under an agency)
  async importFromVenio(userId?: string) {
    let deals: any[] = [];
    try { const r = await this.venio.fetchDeals(); deals = r.deals ?? []; } catch { return { imported: 0, error: 'venio unavailable' }; }
    // map agency code → agency id/name
    const agencies = await this.prisma.agency.findMany({ select: { id: true, code: true, name: true } });
    const byCode = new Map(agencies.map((a) => [a.code, a]));
    // บันทึก batch เพื่อรู้ว่าใคร import + คุมการมองเห็น/rollback
    const batch = await this.prisma.importBatch.create({
      data: { entity: 'customer_lead', source: 'venio_import', importedByUserId: userId ?? null, totalCount: deals.length },
    }).catch(() => null);
    // ข้อมูล import = legacy, ไม่นับใน report, เห็นเฉพาะผู้ import
    const legacyTag = {
      dataSource: 'venio_import', dataScope: 'legacy', reportEligible: false,
      importedByUserId: userId ?? null, importBatchId: batch?.id ?? null, importedAt: new Date(),
    };
    let imported = 0;
    for (const d of deals) {
      if (!d.no) continue;
      const ag = d.customerCode ? byCode.get(d.customerCode) : undefined;
      const stage = d.stage ? [d.stage] : [];
      const primaryType = d.probability >= 50 ? 'customer' : d.probability > 0 ? 'prospect' : 'lead';
      await this.prisma.customerLead.upsert({
        where: { venioDealNo: d.no },
        create: {
          name: d.name || d.customerName || d.no,
          venioDealNo: d.no,
          primaryType,
          status: 'active',
          dealStages: stage,
          ownerName: d.seller || undefined,
          dealValue: d.value || undefined,
          agencyId: ag?.id, agencyName: ag?.name ?? d.customerName,
          nextFollowUpAt: d.expectedCloseDate ? new Date(d.expectedCloseDate) : undefined,
          source: 'venio',
          ...legacyTag,
        },
        // re-import: อัปเดตข้อมูลดีล แต่ไม่แตะ dataScope/reportEligible (กันทับค่าที่ activate แล้ว)
        update: {
          dealStages: stage,
          dealValue: d.value || undefined,
          ownerName: d.seller || undefined,
          agencyId: ag?.id, agencyName: ag?.name ?? d.customerName,
          primaryType,
        },
      }).then(() => { imported++; }).catch(() => {});
    }
    if (batch) await this.prisma.importBatch.update({ where: { id: batch.id }, data: { createdCount: imported } }).catch(() => {});
    recordAudit(this.audit, userId, 'create', CUSTOMER_IMPORT_ENTITY, batch?.id, {
      via: 'venio_import', imported, total: deals.length, note: `${imported} of ${deals.length} imported from Venio`,
    });
    return { imported };
  }
}

const NOT_THIS_CUSTOMERS_NUMBER = 'That number is not one of this customer\'s';
const NUMBER_ALREADY_STORED = 'This number is already one of the customer\'s numbers';

/** Two saves of the same number at once: the unique (customer, number) index refuses the second. */
function phoneWriteError(e: unknown): unknown {
  return (e as { code?: string } | null)?.code === 'P2002' ? new ConflictException(NUMBER_ALREADY_STORED) : e;
}

/** History entity for a request to re-register a customer who matches another owner's. */
export const DUPLICATE_OVERRIDE_ENTITY = 'customer_duplicate_override';
/** History entity for one customer import (Excel master file or Venio), keyed by its import batch. */
export const CUSTOMER_IMPORT_ENTITY = 'customer_import';

function overrideName(r: { firstName?: string | null; lastName?: string | null }): string {
  return [r.firstName, r.lastName].filter(Boolean).join(' ').trim() || 'customer';
}
/** A short reason or note for History; a long one is left out rather than cut mid-sentence. */
function shortText(v: unknown): string | undefined {
  const t = typeof v === 'string' ? v.trim() : '';
  return t && t.length <= 200 ? t : undefined;
}
