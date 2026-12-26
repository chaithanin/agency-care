import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { sellerRoles, withSeats } from '../assignment/agency-sellers.rules';
import { LineRichMenuService } from '../line-rich-menu/line-rich-menu.service';
import { WorkVisibilityService } from '../common/work-visibility';
import { SELLING_POSITIONS } from '../common/positions';
import { CustomerSightService, agencySightWhere, leadInSight, type Sight } from '../common/customer-sight';
import { AGENCY_BULK_OMIT } from '../common/agency-bulk-omit';
import { seenBy } from '../task/task-private.rules';

/**
 * The most rows `picker` will return. High enough that nothing is cut at today's ~790 agencies,
 * low enough that one request cannot ask the database for an unbounded list. When it does bite,
 * the response says `truncated: true` — a cap nobody is told about is the failure this endpoint
 * exists to avoid.
 */
export const AGENCY_PICKER_MAX = 2000;
import { ConfigService } from '@nestjs/config';
import { OFFICE_VISIT_WRITTEN_SELECT, PLAN_WRITTEN_SELECT, planWritten, readPlanConversations } from '../common/written-report';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AgencyOnboardingService } from '../agency-onboarding/agency-onboarding.service';
import { AuditService } from '../audit/audit.service';
import { changedFields } from '../audit/audit-changes';
import { auditChanges as safeChanges } from '../audit/audit-record';
import { VENIO_TIMELINE_BASIS, leadIsFromVenio, leadPhotoEvents, officeVisitPhotos, venioDealEvent } from './timeline-extra.rules';
import { appointmentInSight, maskedMetadata, officeVisitInSight } from './timeline-sight.rules';
import { withTimelineDetails } from './timeline-facts.rules';
import { respondIoHidden } from '../common/feature-flags';
import { agencyNamesEverUsed } from './agency-names.rules';
import {
  describePeriod, locationView, soldUnitsSummary,
} from './sold-units.rules';
import { totalsByAgency, totalsFor } from './commission-totals';
import { agenciesWithoutSales, buildPerformanceTable, performanceSearchWords, performanceSoldFilter } from './agency-performance.rules';
import { ESC, escapeLike } from '../legacy/legacy.service';
// Bangkok's today, not the database's. Postgres `CURRENT_DATE` is UTC here and would move the
// cut-off by seven hours — the boundary class this project keeps hitting.
import { bangkokToday, businessInstants, dayRangeFilter } from '../common/day-range';
import { missingAgencyProfile } from './agency-profile.util';
import { NotificationService } from '../notification/notification.service';
import { LineService } from '../notification/line.service';
import { CreateAgencyDto, UpdateAgencyDto } from './dto/agency.dto';
import { RequestUser } from '../common/current-user.decorator';
import { CtnOutboxService } from '../integration/ctn-outbox.service';
import { toCtnAgencyData, isSuspendedStatus } from '../integration/ctn-mapping';
import { agencyRateChanges, canSetAgencyRate, readAgencyRateInput, RateChangeRow } from '../commission/agency-rate.rules';
import { salesValueOf, splitValues } from '../deals/deal-kind';
import { sumMoney } from '../common/money';
import { AGENCY_AWAITING_APPROVAL, assertAwaitingDecision, withoutApprovalStatus } from './agency-approval.rules';
import { callTextWhere, notReportOnlyWhere, physicalVisitWhere } from '../common/reporting-metrics';
import { reportOnlyType } from '../common/report-types';
import {
  ATTENDED_APPOINTMENT_STATUSES, PHONE_CALLS_BASIS, officeVisitsOfAgencyWhere, phoneCallsWeMadeWhere, theyVisitedUsCount,
  unpricedOpenDeals, type AgencyIdFilter,
} from './relationship.rules';
import {
  MASTER_BASIS, MASTER_RECORDS_MAX, SALE_DATE_BASIS, STAFF_SALES_BASIS, agentNamedWhere, byAgency, countsByAgency,
  dealProjectName, hasAnyFigure, masterFigures, masterWhere, saleDateOf, staffSalesOf, wonDealFigures,
  type ContactKind, type MasterFigures, type MasterRecordKind, type MasterRecordPerson, type MasterRecordRow, type WonDealRow,
} from './agency-master.rules';
import { bangkokDayOf, calendarDayOf, dayInPeriod, type MasterPeriod } from './master-period.rules';
import {
  LAST_ACTIVITY_BASIS, MARK_LAST_KIND, lastKindOfPlan, latestNoteOf, noteLastDay, planKind, planKindLabel,
  type LastDates, type LatestNote, type LatestNoteRow,
} from './last-activity.rules';
import {
  TIMELINE_CAPS, agencyNoteEvents, appointmentState, customerReportEvents, dealFollowUpEvents, dealInSight, isUpcoming, markState,
  matrixMarkEvents, phoneCallEvents, planState, uniqueById,
  type AgencyNoteRow, type CustomerNoteRow, type DealFollowUpRow, type DealRef, type MatrixMarkRow, type People, type PersonRef,
  type PhoneCallRow,
} from './timeline-activity.rules';
import {
  RELATIONSHIP_RECORDS_BASIS, RELATIONSHIP_RECORDS_MAX, appointmentRecord, chatRecord, customerRecord, dealRecord, newestFirst,
  officeVisitRecord, phoneCallRecord, planRecord, type RecordPerson, type RelationshipFigure, type RelationshipRecord,
} from './relationship-records.rules';

/**
 * What the "with us" figures read from a won deal - the agency page, the Master Agency list and the
 * agency's people all select this, so none of them can count from a different column.
 */
const WON_DEAL_SELECT = {
  unitCount: true, sellingPrice: true, discount: true, projectName: true,
  // A2 — a rental is reported beside sales value, never inside it
  dealType: true, rentMonthly: true, rentMonths: true,
  // the project picked from the list (named by `withProjectNames`), the unit and the dates the last
  // sale is read from
  projectId: true, unit: true, soldAt: true, contractDate: true, bookingDate: true,
  // the day it was marked won: the last date a sale is read from (saleDateOf, owner 2026-12-24)
  stageChangedAt: true,
} satisfies Prisma.BookingSelect;

// เลขผู้เสียภาษี/บัตรประชาชน → เก็บ/เทียบแบบไม่มีขีดหรือเว้นวรรค
function normAgencyTaxId(v?: string | null): string {
  return (v ?? '').replace(/[\s-]/g, '').toUpperCase() || '';
}

export function calcAgencyScore(totalUnits: number): string {
  if (totalUnits >= 50) return 'A';
  if (totalUnits >= 20) return 'B';
  if (totalUnits >= 1) return 'C';
  return 'D';
}

/**
 * `?project=` on the performance report (owner, 2026-11-26: "search by project"). A deal's project
 * is its linked project's name, or the typed name for an "Other" project — the same name the
 * project picker lists, matched exactly so a picked project never also matches a longer name.
 */
function performanceProjectSql(project?: string) {
  const proj = (project ?? '').trim();
  return proj ? Prisma.sql`AND COALESCE(p.name, b.project_name) = ${proj}` : Prisma.empty;
}

/**
 * `?q=` on the performance report (owner, 2026-11-30: "search by agency name or key words name or
 * unit number").
 *
 * A DEAL is counted when every word of the search is found in something about it: the agency's
 * name or code, a seller who looks after the agency (its active assignments, the Seller column),
 * the deal's own sale or closer, the customer's name, the unit, the booking number, the deal name
 * or the project. So a search for an agency name keeps that agency's whole row, and a search for a
 * unit number keeps the one deal on that unit, under its agency.
 *
 * Filtered HERE, in the query, not in the browser: the report is aggregated in the database, and
 * the Grand Total row has to be the total of what is on screen. The same fragment goes into every
 * query of the report (the table, the undated/proxy/future notes and the sold units) and into the
 * drill-down, so none of them can disagree with another.
 *
 * Every query it goes into must join `agencies a` and `projects p`. Exported so a test can read
 * the SQL it builds rather than trusting how it reads.
 */
export function performanceSearchSql(q?: string | null) {
  const words = performanceSearchWords(q);
  if (!words.length) return Prisma.empty;
  const esc = Prisma.raw(ESC);
  return Prisma.join(words.map((w) => {
    const like = `%${escapeLike(w)}%`;
    return Prisma.sql`AND (
           a.name ILIKE ${like} ${esc}
        OR a.code ILIKE ${like} ${esc}
        OR b.customer_name ILIKE ${like} ${esc}
        OR b.unit ILIKE ${like} ${esc}
        OR b.booking_no ILIKE ${like} ${esc}
        OR b.deal_name ILIKE ${like} ${esc}
        OR COALESCE(p.name, b.project_name) ILIKE ${like} ${esc}
      )`;
  }), '\n');
}

/** The salesperson a performance view is narrowed to, as both of their ids. */
export interface PerformanceSeller { employeeId: string; userId: string | null; name: string }

/**
 * Only the deals this person SOLD (owner, 2026-12-05: "when we search by seller the report figure
 * shows wrong data"). The free-text search used to keep a deal when the name appeared anywhere -
 * the agency's assigned seller, the deal's closer, a customer called Harry - and the Seller column
 * then showed the agency's seller, not the person counted. Matched by id now, never by text:
 *
 *   - `bookings.sale_id` is the seller (a USER id)
 *   - a co-seller is on the linked lead's `owner_ids` (EMPLOYEE ids; a few rows hold user ids)
 *   - a deal imported before the seller's name resolved keeps it in `imported_seller_name`
 *
 * Being the Closer is not selling - the same rule as `deals.service.salespersonOr`.
 *
 * Unless the reader asks for it (owner, 2026-12-15, #41: a seller who closes for others showed "No
 * deals" for 2026). `role` is the Seller / Closer / Both switch on the page:
 *
 *   seller   the deals above, and nothing else - the default, what the page always counted
 *   closer   the deals they closed: `bookings.closer_id` (a USER id), or a co-closer on the linked
 *            lead's `closer_ids` (EMPLOYEE ids; a few rows hold user ids) - `deals.service.closerOr`.
 *            An import keeps no closer's name, so a closer is found by id only
 *   both     either. It is ONE condition on each deal, not two lists added up, so a deal where the
 *            same person is both the seller and the closer is still one deal
 */
export const PERFORMANCE_SELLER_ROLES = ['seller', 'closer', 'both'] as const;
export type PerformanceSellerRole = (typeof PERFORMANCE_SELLER_ROLES)[number];

/** `?sellerRole=` as the report reads it: absent is the seller, anything else unknown is refused. */
export function performanceSellerRole(raw?: string | null): PerformanceSellerRole {
  const v = (raw ?? '').trim().toLowerCase();
  if (!v) return 'seller';
  if ((PERFORMANCE_SELLER_ROLES as readonly string[]).includes(v)) return v as PerformanceSellerRole;
  throw new BadRequestException('Count the deals of a person as the seller, the closer or both.');
}

/** `countAs`: the deals the person sold, closed, or either (the name is not `role`: no user role is tested here). */
export function performanceSellerSql(seller: PerformanceSeller | null, countAs: PerformanceSellerRole = 'seller') {
  if (!seller) return Prisma.empty;
  const uid = seller.userId ?? '__no_login__';
  const sold = Prisma.sql`(
         b.sale_id = ${uid}
      OR EXISTS (SELECT 1 FROM customer_leads cl
                  WHERE cl.id = b.lead_id AND (${seller.employeeId} = ANY(cl.owner_ids) OR ${uid} = ANY(cl.owner_ids)))
      OR (b.sale_id IS NULL AND lower(trim(b.imported_seller_name)) = lower(trim(${seller.name})))
    )`;
  if (countAs === 'seller') return Prisma.sql`AND ${sold}`;
  const closed = Prisma.sql`(
         b.closer_id = ${uid}
      OR EXISTS (SELECT 1 FROM customer_leads cc
                  WHERE cc.id = b.lead_id AND (${seller.employeeId} = ANY(cc.closer_ids) OR ${uid} = ANY(cc.closer_ids)))
    )`;
  return countAs === 'closer' ? Prisma.sql`AND ${closed}` : Prisma.sql`AND (${sold} OR ${closed})`;
}

/** Sellers whose performance is asked at the same time: each is several queries on one small pool. */
const PERFORMANCE_SELLERS_AT_ONCE = 3;

@Injectable()
export class AgencyService {
  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
    private notif: NotificationService,
    private line: LineService,
    private ctnOutbox: CtnOutboxService,
    private richMenu: LineRichMenuService,
    private visibility: WorkVisibilityService,
    // Puts a new agency on the Onboarding page. Optional so the many specs that build this
    // service with a handful of fakes keep working; every use is guarded.
    @Optional() private onboardingAuto?: AgencyOnboardingService,
    // History drawer (owner, 2026-12-01). Optional for the same reason; fire-and-forget.
    @Optional() private audit?: AuditService,
  ) {}

  private readonly logger = new Logger(AgencyService.name);

  /**
   * One History row for a staff action on an agency or its sub-records (owner, 2026-12-01: "whom
   * edit information or add new information"). Never awaited, never thrown: the agency write has
   * already happened and must not fail because the audit log did. No phone, email, LINE id or
   * file path goes in `meta` - names, counts and changed field names only.
   *
   * Office staff, commissions and files are rows OF the agency, so they are written against the
   * agency's id: the History on an agency's own page then shows them without a new record type.
   */
  /**
   * The older History rows (create, edit, submit, approve, send back) wrote straight to the table and
   * were awaited, so a failing audit table failed the agency save after the agency was already
   * saved (owner, 2026-12-01: "fix it too"). Same rows, same shape - now never awaited, never thrown.
   */
  private auditRow(data: { userId: string | null | undefined; action: string; entity: string; entityId: string; metadata: Record<string, unknown> }) {
    try {
      void Promise.resolve(this.prisma.auditLog.create({ data: data as never })).catch(() => {});
    } catch {
      /* the agency is saved; a missing History line must not undo that */
    }
  }

  private audited(
    userId: string | undefined, action: 'create' | 'update' | 'delete', agencyId: string | undefined,
    meta: Record<string, unknown>,
  ) {
    if (!userId) return;
    void this.audit?.log(userId, action, 'agency', agencyId, meta)?.catch(() => {});
  }

  /**
   * Tells CTN Booking an agency changed.
   *
   * A suspended (or otherwise non-active) agency maps to `agency.suspended` so a
   * booking cannot be raised against it there. Best-effort: enqueuing is durable
   * and the agency write has already committed, so this never throws back into
   * the caller.
   */
  private notifyCtn(
    kind: 'agency.created' | 'agency.updated',
    agency: {
      code: string;
      name: string;
      status: string;
      level?: string | null;
      tier?: string | null;
      agreementExpiry?: Date | null;
    },
  ): void {
    const type = isSuspendedStatus(agency.status) ? 'agency.suspended' : kind;
    void this.ctnOutbox.enqueueAgencyEvent(type, toCtnAgencyData(agency));
  }

  /**
   * Agencies for a picker (FR04), within the caller's sight since 2026-12-10.
   *
   * Searches the four things a person actually knows when they are looking for an agency: its
   * name, its code, the alias it trades under, and a phone number. `GET /agencies` searches only
   * name and code, which is the second half of the reported complaint - "search by agency name,
   * alias or phone" could not be done because two of those three were not searched.
   *
   * The owner's rule of 2026-12-10 ("every seller can only see this customer and agency list, only
   * if we add him to deals") narrows it, but one flow still has to FIND an agency that is not yours:
   * a transfer or share request is a request for somebody else's agency. So:
   *
   *   - an agency in your sight comes back as before: code, name, alias and who holds it, matched
   *     on name, code, alias or phone;
   *   - any other agency comes back as its id and name only (`inSight: false`), matched on its name
   *     or code - never on a phone or an alias, so a search cannot tell you whose number it is - and
   *     with no holder.
   *
   * A blank query returns the first page of your own agencies, so the picker opens with something
   * in it instead of looking broken. A manager sees every agency in full, as before.
   */
  async options(user: RequestUser, q?: string) {
    const term = String(q ?? '').trim();
    const where: Prisma.AgencyWhereInput = term
      ? {
          OR: [
            { name: { contains: term, mode: 'insensitive' } },
            { code: { contains: term, mode: 'insensitive' } },
            { customerAlias: { contains: term, mode: 'insensitive' } },
            { phone: { contains: term, mode: 'insensitive' } },
          ],
        }
      : {};
    const mine = await this.viewerScope(user);
    const rows = await this.prisma.agency.findMany({
      where: mine ? { AND: [where, mine] } : where,
      orderBy: { name: 'asc' },
      take: 30,
      select: {
        id: true, code: true, name: true, customerAlias: true,
        assignments: {
          where: { isActive: true },
          select: { employeeId: true, role: true, assignedAt: true, employee: { select: { id: true, name: true, position: true } } },
        },
      },
    });
    // The owner is the agency's MAIN seller (owner, 2026-12-22: main and co-seller).
    const yours = rows.map((a) => {
      const main = sellerRoles(a.assignments).main;
      return {
        id: a.id,
        code: a.code as string | null,
        name: a.name,
        alias: a.customerAlias,
        ownerId: main?.employee?.id ?? null,
        ownerName: main?.employee?.name ?? null,
        inSight: true,
      };
    });
    if (!mine || !term || yours.length >= 30) return yours;

    // Somebody else's agency, for a transfer request: which one it is, and nothing about it.
    const others = await this.prisma.agency.findMany({
      where: {
        AND: [
          { NOT: mine },
          { OR: [{ name: { contains: term, mode: 'insensitive' } }, { code: { contains: term, mode: 'insensitive' } }] },
        ],
      },
      orderBy: { name: 'asc' },
      take: 30 - yours.length,
      select: { id: true, name: true },
    });
    return [
      ...yours,
      ...others.map((a) => ({ id: a.id, code: null, name: a.name, alias: null, ownerId: null, ownerName: null, inSight: false })),
    ];
  }

  /** Built here rather than injected, so the many tests that construct this service still can. */
  private sightSvc?: CustomerSightService;
  private get sight(): CustomerSightService {
    return (this.sightSvc ??= new CustomerSightService(this.prisma, new WorkVisibilityService(this.prisma)));
  }

  /**
   * Which agencies this viewer may see, as a `where` - or null for every agency.
   *
   * The shared sight (common/customer-sight.ts; owner, 2026-12-10): a manager, super_admin or admin
   * sees every agency; anybody else the agencies assigned to them, the agencies of the deals they
   * are on, and - only for the leader set on a team (`Team.leaderId`) - that team's. The closer ROLE
   * no longer widens it: this used to give a closer their whole team by role, which the owner ended
   * the same day.
   *
   * One method, so `list`, `picker`, `options` and the other lists here cannot answer differently.
   * Four hand-written copies of this rule were once how a team lead saw a different set of agencies
   * on each screen. Put the result in an `AND`, so a search's `OR` cannot replace it.
   */
  private async viewerScope(user: RequestUser | undefined): Promise<Prisma.AgencyWhereInput | null> {
    if (!user) return null; // internal callers; every controller route passes the caller
    return agencySightWhere(await this.sight.sightFor(user));
  }

  /**
   * The agencies this viewer may pick from: id, code, name, and nothing else.
   *
   * `GET /agencies` is what the pickers were using, and it is the slowest endpoint a person
   * actually waits on — 1.04s at the 95th percentile against 0.07s for everything else, because
   * it reads a 121-column row plus an assignments-and-employee join for every agency. A dropdown
   * that renders `code — name` was paying all of it.
   *
   * `GET /agencies/options` could not be used instead: it is a type-ahead, capped at **30 rows**
   * in the service, so a dropdown meant to hold every agency would quietly have shown thirty.
   *
   * Hence this: the same visibility rule as `list` (shared, above), the three fields a picker
   * renders, and a cap that reports itself.
   *
   * `truncated` exists because a silent cap is the bug this endpoint was written to avoid. At
   * ~790 agencies nothing is cut today; when something is, the caller is told rather than left to
   * notice that a name is missing from a dropdown.
   */
  async picker(user: RequestUser, q?: string) {
    const and: Prisma.AgencyWhereInput[] = [];
    const scoped = await this.viewerScope(user);
    if (scoped) and.push(scoped);

    const term = String(q ?? '').trim();
    if (term) {
      and.push({
        OR: [
          { name: { contains: term, mode: 'insensitive' } },
          { code: { contains: term, mode: 'insensitive' } },
        ],
      });
    }
    const where: Prisma.AgencyWhereInput = { AND: and };

    const [items, total] = await Promise.all([
      this.prisma.agency.findMany({
        where,
        orderBy: { code: 'asc' },
        take: AGENCY_PICKER_MAX,
        select: { id: true, code: true, name: true },
      }),
      this.prisma.agency.count({ where }),
    ]);
    return { items, total, truncated: total > items.length };
  }

  async list(user: RequestUser, params: { zone?: string; status?: string; q?: string; limit?: number }) {
    const where: Prisma.AgencyWhereInput = {};
    if (params.zone) where.zone = params.zone;
    if (params.status === 'active' || params.status === 'inactive') where.status = params.status;
    if (params.q) {
      where.OR = [
        { name: { contains: params.q, mode: 'insensitive' } },
        { code: { contains: params.q, mode: 'insensitive' } },
      ];
    }

    // In an AND, so the search's OR above cannot replace it
    const scoped = await this.viewerScope(user);
    if (scoped) where.AND = [scoped];
    // A team lead sees their team's and everybody sees their deals' agencies - tell their own apart
    const meEmp = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true } });
    const myEmployeeId = meEmp?.id ?? null;

    const take = params.limit && params.limit > 0 ? Math.min(params.limit, 500) : undefined;
    const agencies = await this.prisma.agency.findMany({
      where,
      orderBy: { code: 'asc' },
      ...(take ? { take } : {}),
      // The three wide columns leave the SELECT list, not just the response — common/agency-bulk-omit.ts
      omit: AGENCY_BULK_OMIT,
      include: {
        assignments: {
          where: { isActive: true },
          include: { employee: { select: { id: true, name: true, code: true, position: true } } },
        },
        visitPlans: {
          where: { status: 'done', ...notReportOnlyWhere() },
          orderBy: { planDate: 'desc' },
          take: 1,
          select: { planDate: true },
        },
        _count: {
          select: {
            visitPlans: { where: { status: 'done', ...notReportOnlyWhere() } },
            tasks: { where: { tag: 'call', status: 'done' } },
            appointments: true,
          },
        },
      },
    });

    /**
     * The two commission figures, counted by the database (2026-10-07).
     *
     * This used to `include` every commission row for every agency on the page and add them up in
     * JavaScript — the reason this endpoint measured 0.73s at the 95th percentile while everything
     * else sat under 0.07s. One grouped query returns a row per (agency, type) instead of a row per
     * commission, so the cost stops growing with the number of commissions ever recorded.
     */
    const commissionGroups = agencies.length
      ? await this.prisma.agencyCommission.groupBy({
        by: ['agencyId', 'type'],
        where: { agencyId: { in: agencies.map((a) => a.id) } },
        _sum: { amount: true },
      })
      : [];
    const totals = totalsByAgency(commissionGroups);

    return agencies.map((a) => {
      const { totalCommission, totalBonus } = totalsFor(totals, a.id);
      const owners = a.assignments.map((x) => x.employeeId);
      // Main seller first, then the co-seller, each with its seat (owner, 2026-12-22).
      const assignments = withSeats(a.assignments);
      return {
        ...a,
        assignments,
        // 'mine' = assigned to them; 'team' = somebody else holds it (their team's, or a deal's agency)
        ownership: myEmployeeId && owners.includes(myEmployeeId) ? 'mine' : 'team',
        ownerNames: assignments.map((x) => x.employee?.name).filter(Boolean),
        lastVisitDate: a.visitPlans[0]?.planDate?.toISOString().slice(0, 10) ?? null,
        completedVisits: a._count.visitPlans,
        callCount: a._count.tasks,
        appointmentCount: a._count.appointments,
        totalCommission,
        totalBonus,
        visitPlans: undefined,
        /**
         * `profileData`, `agreementFiles` and `photos` used to be deleted here, one `undefined`
         * each. They are now dropped by the `omit` on the query above, so there is nothing left to
         * delete — the response is byte-for-byte what it was, and Postgres no longer reads them.
         * The reasoning and the measurements are in common/agency-bulk-omit.ts.
         *
         * The inventory that note asked for was done before the omit went in (2026-11-03). Across
         * both repositories the three columns are read in exactly two places, neither on a list:
         * `/agencies/:id` feeds AgencyInfoFormPage, AgencyDocumentsTab and the AddAgencyDialog edit
         * form, and `report.service.ts` builds nine Agency Activity Report columns out of
         * `profileData`. `agency-mobile` reads none of them. The detail endpoint is untouched.
         *
         * `visitPlans` stays an `undefined`: it is a relation, included only to date the last
         * completed visit, and `omit` does not take relations.
         */
      };
    });
  }

  /** ลบ agency — เฉพาะที่ไม่มีข้อมูลผูกอยู่ (กันลบของจริงพลาด) */
  async remove(id: string, actorId?: string) {
    const ag = await this.prisma.agency.findUnique({ where: { id }, select: { id: true, name: true } });
    if (!ag) throw new NotFoundException('Agency not found');
    const [assigns, bookings, leads] = await Promise.all([
      this.prisma.agencyAssignment.count({ where: { agencyId: id } }),
      this.prisma.booking.count({ where: { agencyId: id } }),
      this.prisma.customerLead.count({ where: { agencyId: id } }),
    ]);
    const blockers: string[] = [];
    if (assigns) blockers.push(`${assigns} assignment(s)`);
    if (bookings) blockers.push(`${bookings} deal/booking(s)`);
    if (leads) blockers.push(`${leads} lead(s)`);
    if (blockers.length) {
      throw new BadRequestException(`Cannot delete "${ag.name}" — it still has ${blockers.join(', ')}. Reassign or remove those first.`);
    }
    await this.prisma.agency.delete({ where: { id } });
    this.audited(actorId, 'delete', id, { name: ag.name });
    return { ok: true, deleted: ag.name };
  }

  async get(id: string, user?: RequestUser) {
    await this.assertAgencyAccess(id, user);
    const agency = await this.prisma.agency.findUnique({
      where: { id },
      include: {
        assignments: {
          where: { isActive: true },
          include: { employee: { select: { id: true, name: true, code: true, position: true } } },
        },
      },
    });
    if (!agency) throw new NotFoundException('Agency not found');
    /**
     * How often we have been there this month (owner, 2026-10-26).
     *
     * Completed visit plans within the current calendar month. The Matrix creates a VisitPlan for
     * the activity it records, so this is the same set the V marks come from — counted once, from
     * one place, rather than re-derived per screen.
     */
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    const visitsThisMonth = await this.prisma.visitPlan.count({
      where: { agencyId: id, status: 'done', planDate: { gte: monthStart, lt: nextMonth }, ...notReportOnlyWhere() },
    }).catch(() => 0);
    // Main seller first, then the co-seller, each with its seat (owner, 2026-12-22).
    return { ...agency, assignments: withSeats(agency.assignments), visitsThisMonth };
  }

  // ── พนักงานในออฟฟิศของ agency ────────────────────────────────────────────
  /** คนที่ยังทำงานอยู่ก่อน แล้วต่อด้วย ex-staff — ทั้งคู่ยังหาเจอใต้ agency นี้ */
  async listStaff(agencyId: string, user?: RequestUser) {
    await this.assertAgencyAccess(agencyId, user);
    return this.prisma.agencyStaff.findMany({
      where: { agencyId },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
  }

  // ── Notes on an agency's page (shown in red) ───────────────────────────────
  async listNotes(agencyId: string, user?: RequestUser) {
    await this.assertAgencyAccess(agencyId, user);
    return this.prisma.agencyNote.findMany({ where: { agencyId }, orderBy: { createdAt: 'desc' }, take: 200 });
  }

  async addNote(agencyId: string, body: { body?: string }, user: RequestUser) {
    const text = String(body?.body ?? '').trim();
    if (!text) throw new BadRequestException('Write something in the note first');
    if (text.length > 2000) throw new BadRequestException('A note can be at most 2000 characters');
    await this.assertCanEditAgency(agencyId, user);
    const agency = await this.prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true } });
    if (!agency) throw new NotFoundException('Agency not found');
    const note = await this.prisma.agencyNote.create({
      data: { agencyId, body: text, createdById: user?.id ?? null, createdByName: user?.name ?? null },
    });
    // The note's words stay out of History - it names that a note was added, not what it says.
    this.audited(user?.id, 'update', agencyId, { note: 'added a note', noteId: note.id });
    return note;
  }

  async addStaff(agencyId: string, dto: any, actorId?: string) {
    const agency = await this.prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true } });
    if (!agency) throw new NotFoundException('Agency not found');
    const staff = await this.prisma.agencyStaff.create({
      data: {
        agencyId,
        name: String(dto.name ?? '').trim(),
        position: dto.position ?? null, phone: dto.phone ?? null, email: dto.email ?? null,
        lineId: dto.lineId ?? null, photoUrl: dto.photoUrl ?? null,
        soldForUs: !!dto.soldForUs, note: dto.note ?? null,
      },
    });
    this.audited(actorId, 'update', agencyId, { note: `added office staff ${staff.name}`, staffId: staff.id });
    return staff;
  }

  /** Fields of an office-staff row that a History entry may name. Phone, email and LINE id never. */
  private static readonly STAFF_AUDIT_FIELDS = ['name', 'position', 'soldForUs', 'isActive'] as const;

  async updateStaff(staffId: string, dto: any, actorId?: string) {
    const data: any = {};
    for (const k of ['name', 'position', 'phone', 'email', 'lineId', 'photoUrl', 'soldForUs', 'note'] as const) {
      if (dto[k] !== undefined) data[k] = dto[k];
    }
    // mark ว่าลาออก — เก็บวันที่ไว้ ไม่ลบทิ้ง กลายเป็น ex-staff ที่ยังหาเจอ
    if (dto.isActive !== undefined) {
      data.isActive = !!dto.isActive;
      data.leftAt = dto.isActive ? null : new Date();
    }
    const before = actorId ? await this.prisma.agencyStaff.findUnique({ where: { id: staffId } }).catch(() => null) : null;
    const updated = await this.prisma.agencyStaff.update({ where: { id: staffId }, data });
    if (actorId) {
      const d = changedFields(before as Record<string, unknown> | null, data, AgencyService.STAFF_AUDIT_FIELDS);
      // Contact details are named as changed, never copied (they are an agency person's phone and email).
      const contact = ['phone', 'email', 'lineId', 'photoUrl', 'note'].filter((k) => data[k] !== undefined
        && String((before as Record<string, unknown> | null)?.[k] ?? '') !== String(data[k] ?? ''));
      this.audited(actorId, 'update', updated.agencyId, {
        note: `edited office staff ${updated.name}`, staffId,
        changes: [...d.changes, ...contact], before: d.before, after: d.after,
      });
    }
    return updated;
  }

  async removeStaff(staffId: string, actorId?: string) {
    const gone = await this.prisma.agencyStaff.delete({ where: { id: staffId } });
    this.audited(actorId, 'update', gone?.agencyId, { note: `removed office staff ${gone?.name ?? ''}`.trim(), staffId });
    return { ok: true };
  }

  // Phase 7: สรุป pipeline (จำนวนต่อ stage + tier) — of the agencies in the caller's sight (2026-12-10)
  async pipelineStats(user?: RequestUser) {
    const scoped = await this.viewerScope(user);
    const where: Prisma.AgencyWhereInput = { AND: [{ status: 'active' }, ...(scoped ? [scoped] : [])] };
    const [byStage, byTier, total] = await Promise.all([
      this.prisma.agency.groupBy({ by: ['pipelineStage'], where, _count: { _all: true } }),
      this.prisma.agency.groupBy({ by: ['tier'], where, _count: { _all: true } }),
      this.prisma.agency.count({ where }),
    ]);
    return {
      total,
      stages: Object.fromEntries(byStage.map((s) => [s.pipelineStage, s._count._all])),
      tiers: Object.fromEntries(byTier.map((t) => [t.tier, t._count._all])),
    };
  }

  // ── Focus list ── agency เป้าหมายที่ manager เลือก + เกรด A ที่ยังไม่ได้เลือก
  async setFocus(id: string, isFocus: boolean, actorId?: string) {
    const row = await this.prisma.agency.update({ where: { id }, data: { isFocus: !!isFocus } });
    this.audited(actorId, 'update', id, { name: row?.name, changes: ['isFocus'], after: { isFocus: !!isFocus } });
    return row;
  }

  /** The focus list, of the agencies in the caller's sight (owner, 2026-12-10); a manager's is everybody's. */
  async focusList(user?: RequestUser) {
    const scoped = await this.viewerScope(user);
    const rows = await this.prisma.agency.findMany({
      where: {
        status: 'active',
        OR: [{ isFocus: true }, { gradeRelationship: { in: ['A', 'A+'] } }],
        ...(scoped ? { AND: [scoped] } : {}),
      },
      select: {
        id: true, code: true, name: true, zone: true, tier: true, isFocus: true,
        // nationality (owner, 2026-10-02): management asked to search this list by seller, agency,
        // nationality or grade. The other three were there; this one was never returned.
        nationality: true,
        gradeRelationship: true, lastVisitAt: true, phone: true,
        assignments: { where: { isActive: true }, select: { employee: { select: { id: true, name: true } } } },
        visitPlans: { where: { status: 'done' }, orderBy: { planDate: 'desc' }, take: 1, select: { planDate: true } },
      },
      orderBy: [{ isFocus: 'desc' }, { gradeRelationship: 'asc' }, { name: 'asc' }],
      take: 500,
    });
    const now = Date.now();
    return rows.map((a) => {
      const last = a.visitPlans[0]?.planDate ?? a.lastVisitAt ?? null;
      const daysSince = last ? Math.floor((now - new Date(last).getTime()) / 86400000) : null;
      return {
        id: a.id, code: a.code, name: a.name, zone: a.zone, tier: a.tier,
        nationality: a.nationality,
        grade: a.gradeRelationship, isFocus: a.isFocus, phone: a.phone,
        sellers: a.assignments.map((x) => x.employee.name),
        lastContact: last, daysSince,
        overdue: daysSince == null || daysSince > 30, // ไม่ติดต่อ >30 วัน = ค้าง
      };
    });
  }

  /**
   * ตรวจ duplicate ก่อนสร้าง — คืน array ของรายการที่น่าสงสัย
   *
   * It still searches EVERY agency, because a duplicate is a duplicate whoever holds it. Since the
   * owner's rule of 2026-12-10 a hit outside the caller's sight says only that it exists and its
   * name (`inSight: false`) - no code, phone, email, status or who added it.
   */
  async checkDuplicate(name: string, phone?: string, email?: string, taxId?: string, excludeId?: string, user?: RequestUser) {
    const notSelf = excludeId ? { id: { not: excludeId } } : {};
    const duplicates = (name?.trim() || phone || email)
      ? await this.prisma.agency.findMany({
          where: {
            AND: [
              notSelf,
              {
                OR: [
                  ...(name?.trim() ? [{ name: { contains: name.trim(), mode: 'insensitive' as Prisma.QueryMode } }] : []),
                  ...(phone ? [{ phone: { equals: phone.trim() } }] : []),
                  ...(email ? [{ email: { equals: email.trim(), mode: 'insensitive' as Prisma.QueryMode } }] : []),
                ],
              },
            ],
          },
          select: { id: true, code: true, name: true, phone: true, email: true, status: true, addedById: true },
          take: 5,
        })
      : [];

    // เลขผู้เสียภาษี/บัตรประชาชนซ้ำ → บล็อก
    const tid = normAgencyTaxId(taxId);
    let taxIdTaken: { id: string; code: string; name: string } | null = null;
    if (tid) {
      const hit = await this.prisma.agency.findFirst({
        where: { taxId: tid, ...notSelf }, select: { id: true, code: true, name: true },
      }).catch(() => null);
      if (hit) taxIdTaken = hit;
    }

    // เบอร์โทรซ้ำ → เตือน (ไม่บล็อก)
    const ph = (phone ?? '').replace(/\D/g, '');
    const phoneDuplicates = ph.length >= 6
      ? await this.prisma.agency.findMany({
          where: { phone: { equals: phone!.trim() }, ...notSelf },
          select: { id: true, code: true, name: true, phone: true }, take: 5,
        }).catch(() => [] as any[])
      : [];

    const scoped = await this.viewerScope(user);
    if (!scoped) return { duplicates, taxIdTaken, phoneDuplicates };
    const ids = [...new Set([...duplicates.map((d) => d.id), ...phoneDuplicates.map((d: { id: string }) => d.id), ...(taxIdTaken ? [taxIdTaken.id] : [])])];
    const seen = new Set(ids.length
      ? (await this.prisma.agency.findMany({ where: { AND: [{ id: { in: ids } }, scoped] }, select: { id: true } })).map((a) => a.id)
      : []);
    // Out of sight: that it exists and what it is called, nothing more
    const bare = (d: { id: string; name: string }) => ({ id: d.id, name: d.name, code: null, inSight: false });
    return {
      duplicates: duplicates.map((d) => (seen.has(d.id) ? { ...d, inSight: true } : bare(d))),
      taxIdTaken: taxIdTaken && (seen.has(taxIdTaken.id) ? { ...taxIdTaken, inSight: true } : bare(taxIdTaken)),
      phoneDuplicates: phoneDuplicates.map((d: { id: string; name: string }) => (seen.has(d.id) ? { ...d, inSight: true } : bare(d))),
    };
  }

  /**
   * ฟอร์มส่งวันที่มาเป็น "YYYY-MM-DD" แต่ Prisma ต้องการ ISO-8601 DateTime
   * ไม่แปลงจะ 500: Invalid value ... Expected ISO-8601 DateTime
   */
  private coerceDates<T extends Record<string, any>>(obj: T): T {
    const DATE_FIELDS = ['agreementStartDate', 'agreementExpiry', 'lastSaleDate', 'lastVisitAt', 'lastVerifiedAt'];
    for (const f of DATE_FIELDS) {
      const v = (obj as any)[f];
      if (typeof v === 'string' && v.trim()) {
        const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? `${v.trim()}T00:00:00.000Z` : v);
        (obj as any)[f] = isNaN(d.getTime()) ? undefined : d;
      } else if (v === '') {
        (obj as any)[f] = undefined;
      }
    }
    return obj;
  }

  /** หัวข้อ 3-6 ครบหรือยัง (ใช้ทั้งใน Matrix และหน้า agency) */
  async profileStatus(id: string, user?: RequestUser) {
    await this.assertAgencyAccess(id, user);
    const a = await this.prisma.agency.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('Agency not found');
    const missing = missingAgencyProfile(a as never);
    return { agencyId: id, name: a.name, complete: missing.length === 0, missing };
  }

  async create(dto: CreateAgencyDto, userId?: string, user?: RequestUser) {
    dto = withoutApprovalStatus(dto) as CreateAgencyDto; // decided only by submit / approve / reject
    const rate =this.checkAgencyRate(dto, { agencyType: null, commissionRatePct: null }, user);
    // code ว่างได้ → gen ให้อัตโนมัติ (ไม่ชนกับ code เดิม)
    const code = dto.code?.trim() || `AG${Date.now().toString().slice(-8)}`;
    const dup = await this.prisma.agency.findUnique({ where: { code } });
    if (dup) throw new BadRequestException(`Agency code ${code} is already in use`);
    const { profileData: pd, code: _c, ...rest } = dto;
    this.coerceDates(rest);

    // เลขผู้เสียภาษี/บัตรประชาชน: ต้องไม่ซ้ำ (บล็อกเสมอ)
    const tid = normAgencyTaxId(rest.taxId);
    if (tid) {
      rest.taxId = tid;
      const taken = await this.prisma.agency.findFirst({ where: { taxId: tid }, select: { name: true } });
      if (taken) throw new ConflictException({ message: `This Tax ID / National ID is already registered (${taken.name})`, code: 'DUPLICATE_TAX_ID' });
    } else {
      rest.taxId = undefined;
    }

    // หัวข้อ 3-6 ต้องครบตอนสร้างใหม่ (แก้ไขภายหลังไม่บังคับ เพื่อไม่ล็อกข้อมูลเก่าที่ import มา)
    // ปิดได้ด้วย AGENCY_PROFILE_REQUIRED=off
    if (process.env.AGENCY_PROFILE_REQUIRED !== 'off') {
      const missing = missingAgencyProfile(rest as never);
      if (missing.length) {
        throw new BadRequestException({
          message: `Please complete the agency information — missing: ${missing.join(', ')}`,
          code: 'AGENCY_PROFILE_INCOMPLETE',
          missing,
        });
      }
    }

    const agency = await this.prisma.agency.create({
      data: { ...rest, code, ...(pd !== undefined ? { profileData: pd as Prisma.InputJsonValue } : {}) } as Prisma.AgencyUncheckedCreateInput,
    });
    this.auditRow({ userId, action: 'create', entity: 'agency', entityId: agency.id,
      metadata: { after: { name: agency.name, code: agency.code } } });
    await this.logAgencyRateChanges(agency.id, rate, user);
    const score = calcAgencyScore(dto.totalUnitsSold ?? 0);
    if (score !== 'D') {
      await this.prisma.agency.update({ where: { id: agency.id }, data: { agencyScore: score } });
    }
    this.notifyCtn('agency.created', agency);
    // A new agency goes straight onto the Onboarding page (owner, 2026-11-17). A draft is skipped
    // by the rule and starts at approval instead. Failure is logged, never thrown: the agency has
    // been created, and a 500 here would report a failure for a save that succeeded.
    await this.onboardingAuto?.autoStart(agency.id, userId).catch((e) =>
      this.logger.warn(`onboarding autoStart(${agency.id}) failed: ${(e as Error).message}`),
    );
    return agency;
  }

  // Name-based Venio master import — จับคู่ด้วยชื่อ, เติมเฉพาะช่องว่าง (ไม่ทับของเดิม), สร้างใหม่ถ้าไม่มี
  async importMaster(rows: any[], actorId?: string): Promise<{ created: number; updated: number; skipped: number; errors: string[] }> {
    const res = await this.importMasterRows(rows);
    // One row for the whole import - the counts, never the rows themselves.
    this.audited(actorId, 'update', undefined, { via: 'venio_master_import', rows: rows.length, created: res.created, updated: res.updated, skipped: res.skipped, errors: res.errors.length });
    return res;
  }

  private async importMasterRows(rows: any[]): Promise<{ created: number; updated: number; skipped: number; errors: string[] }> {
    let created = 0, updated = 0, skipped = 0;
    const errors: string[] = [];
    // text fields ที่เติมได้ (เฉพาะตอนของเดิมว่าง)
    const TEXT = ['phone', 'email', 'website', 'tiktok', 'youtube', 'facebook', 'instagram', 'taxId', 'customerAlias',
      'classification', 'source', 'gradeQuality', 'gradeRelationship', 'language', 'interestedIn', 'tags', 'remark',
      'type', 'address', 'province', 'zone', 'contactName', 'contactPosition', 'geocodeSource'];

    const DATE = ['lastSaleDate', 'agreementStartDate', 'agreementExpiry'];
    const NUM = ['totalUnitsSold', 'lastUnitsSold'];
    const BOOL = ['sellsOurProjects', 'agreementActive'];
    const applyExtra = (data: any, cur: any, row: any) => {
      for (const f of DATE) if (row[f] && cur[f] == null) data[f] = new Date(row[f]);
      for (const f of NUM) if (row[f] != null && cur[f] == null) data[f] = Number(row[f]);
      for (const f of BOOL) if (row[f] != null && cur[f] == null) data[f] = Boolean(row[f]);
    };

    for (const row of rows) {
      const name = String(row.name || '').trim();
      const vcode = String(row.venioCode || '').trim();
      if ((!name || name === '-' || name === '- -' || name.replace(/[-\s]/g, '') === '') && !vcode) { skipped++; continue; }
      try {
        // จับคู่ด้วย venioCode ก่อน (ถ้ามี) แล้วค่อยด้วยชื่อ
        const existing = (vcode ? await this.prisma.agency.findFirst({ where: { venioCode: vcode } }) : null)
          || (name ? await this.prisma.agency.findFirst({ where: { name: { equals: name, mode: 'insensitive' } } }) : null);
        if (existing) {
          const data: any = {};
          const cur = existing as any;
          for (const f of TEXT) {
            const v = row[f];
            if (v != null && String(v).trim() !== '' && (cur[f] == null || String(cur[f]).trim() === '')) data[f] = String(v).trim();
          }
          if (cur.venioCode == null && row.venioCode) data.venioCode = String(row.venioCode);
          if (cur.latitude == null && row.latitude != null) data.latitude = Number(row.latitude);
          if (cur.longitude == null && row.longitude != null) data.longitude = Number(row.longitude);
          if (cur.advertisesOurProjects == null && row.advertisesOurProjects != null) data.advertisesOurProjects = Boolean(row.advertisesOurProjects);
          applyExtra(data, cur, row);
          if (Object.keys(data).length) { await this.prisma.agency.update({ where: { id: existing.id }, data }); updated++; }
          else skipped++;
        } else {
          if (!name || name === '-' || name === '- -') { skipped++; continue; }
          const code = vcode || `VEN${Date.now().toString(36)}${created}`;
          if (await this.prisma.agency.findUnique({ where: { code } })) { skipped++; continue; }
          const data: any = { code, name, venioCode: row.venioCode ? String(row.venioCode) : null };
          for (const f of TEXT) if (row[f] != null && String(row[f]).trim() !== '') data[f] = String(row[f]).trim();
          if (row.latitude != null) data.latitude = Number(row.latitude);
          if (row.longitude != null) data.longitude = Number(row.longitude);
          if (row.advertisesOurProjects != null) data.advertisesOurProjects = Boolean(row.advertisesOurProjects);
          if (row.status) data.status = row.status;
          applyExtra(data, {}, row);
          await this.prisma.agency.create({ data });
          created++;
        }
      } catch (e: any) {
        errors.push(`${name}: ${e.message}`);
        if (errors.length >= 30) break;
      }
    }
    return { created, updated, skipped, errors };
  }

  async setOriginalMessageFile(id: string, file: { path: string; name: string }, actorId?: string) {
    await this.prisma.agency.update({
      where: { id },
      data: { originalMessageFile: file.path, originalMessageFileName: file.name },
    });
    // The file's NAME, never its private storage path.
    this.audited(actorId, 'update', id, { changes: ['originalMessageFile'], note: `uploaded original message ${file.name}` });
    return { originalMessageFile: file.path, originalMessageFileName: file.name };
  }

  async getOriginalMessageFilePath(id: string, user?: RequestUser): Promise<string | null> {
    await this.assertAgencyAccess(id, user);
    const ag = await this.prisma.agency.findUnique({ where: { id }, select: { originalMessageFile: true } });
    return ag?.originalMessageFile ?? null;
  }

  async addAgreementFile(id: string, file: { name: string; path: string; type: string; size: number }, actorId?: string) {
    const ag = await this.prisma.agency.findUnique({ where: { id }, select: { agreementFiles: true } });
    const files = Array.isArray(ag?.agreementFiles) ? (ag!.agreementFiles as any[]) : [];
    files.push({ ...file, uploadedAt: new Date().toISOString() });
    await this.prisma.agency.update({ where: { id }, data: { agreementFiles: files as Prisma.InputJsonValue } });
    this.audited(actorId, 'update', id, { changes: ['agreementFiles'], note: `uploaded agreement ${file.name}` });
    return { agreementFiles: files };
  }

  async removeAgreementFile(id: string, path: string, actorId?: string) {
    const ag = await this.prisma.agency.findUnique({ where: { id }, select: { agreementFiles: true } });
    const all = Array.isArray(ag?.agreementFiles) ? (ag!.agreementFiles as any[]) : [];
    const files = all.filter((f) => f.path !== path);
    await this.prisma.agency.update({ where: { id }, data: { agreementFiles: files as Prisma.InputJsonValue } });
    const removed = all.find((f) => f.path === path);
    this.audited(actorId, 'update', id, { changes: ['agreementFiles'], note: `removed agreement ${removed?.name ?? 'file'}` });
    return { agreementFiles: files };
  }

  async agencyHasFile(id: string, path: string, user?: RequestUser): Promise<boolean> {
    await this.assertAgencyAccess(id, user);
    const ag = await this.prisma.agency.findUnique({ where: { id }, select: { agreementFiles: true } });
    const files = Array.isArray(ag?.agreementFiles) ? (ag!.agreementFiles as any[]) : [];
    return files.some((f) => f.path === path);
  }

  /**
   * Who may edit an agency (`PATCH :id`): managers, the seller it is assigned to, and the leader set
   * on their team. Being on one of its deals opens it (assertAgencyAccess) but does not let you change
   * it — the same line as for a customer. Kept as its own name because tests stub it.
   * Before 2026-12-10 the closer role edited every agency and a seller only their assigned ones.
   */
  private async assertCanEditAgency(agencyId: string, user?: RequestUser) {
    if (!user) return;
    await this.sight.assertAgency(user, agencyId, { deals: false });
  }

  // HR-00046 — log a communication action (WhatsApp / LINE opened) → shows in the agency timeline
  /**
   * What this agency has actually done with us, as totals (owner, 2026-10-02 — management asked
   * "how many units they sold, how many times they brought us customers, how many times we visited
   * their office, how many times we called them"). Every one of these was listed somewhere already
   * and never added up, so nobody could answer the question without counting rows by hand.
   *
   * `unitsSold` counts only WON deals, so a held or cancelled unit is never presented as a sale.
   * `calls` (kept for existing readers) and `chatsOpened` count the LINE and WhatsApp
   * conversations opened from the agency page — what is honestly recorded, labelled as such.
   *
   * Owner, 2026-11-18 ("there is missing data"):
   *  - `theyVisitedUs` counted appointment rows only - every status, cancelled included - and none
   *    of the office visits the agency's own timeline lists. It now counts office visits by the
   *    timeline's own filter, plus attended appointments that have no office visit (relationship.rules).
   *  - "We visited them" counted every completed plan, Call / Text included. It is split by the
   *    shared reporting definitions (common/reporting-metrics, the KPI page's): `visitsWeMade` =
   *    physical visits, `callsWeMade` = Call / Text activities + outgoing phone calls linked to the
   *    agency by number (since the phone-match rule, 2026-11-18; split in `callsWeMadeBreakdown`).
   *  - A 0 under units sold reads as missing data when the agency has deals in progress, so the
   *    open deals and their value travel with it: `openDeals`, `openValue`.
   */
  async relationship(user: RequestUser, id: string) {
    await this.assertAgencyAccess(id, user);
    const wonKeys = (await this.prisma.dealStage.findMany({ where: { isWon: true }, select: { key: true } })).map((k) => k.key);
    // Open = neither won nor lost: the same stage rule the deals board uses for "1 lead = 1 open deal".
    const openKeys = (await this.prisma.dealStage.findMany({ where: { isWon: false, isLost: false }, select: { key: true } })).map((k) => k.key);

    const [visitsWeMade, callsWeMade, officeVisits, attendedAppointments, wonDeals, openDealRows, leadsBrought, comms, commission, agreementStart] = await Promise.all([
      this.prisma.visitPlan.count({ where: { agencyId: id, ...physicalVisitWhere() } }),
      this.prisma.visitPlan.count({ where: { agencyId: id, ...callTextWhere() } }),
      this.prisma.officeVisit.count({ where: officeVisitsOfAgencyWhere(id) }),
      this.prisma.appointment.findMany({
        where: { agencyId: id, deletedAt: null, status: { in: [...ATTENDED_APPOINTMENT_STATUSES] } },
        select: { id: true },
      }),
      wonKeys.length
        ? this.prisma.booking.findMany({
            where: { agencyId: id, deletedAt: null, status: { in: wonKeys } },
            select: WON_DEAL_SELECT,
          })
        : [],
      openKeys.length
        ? this.prisma.booking.findMany({
            where: { agencyId: id, deletedAt: null, status: { in: openKeys } },
            select: { unitCount: true, sellingPrice: true, discount: true, dealType: true, rentMonthly: true, rentMonths: true },
          })
        : [],
      this.prisma.customerLead.count({ where: { agencyId: id } }),
      this.prisma.auditLog.count({ where: { entity: 'agency', entityId: id, action: 'communication' } }),
      this.prisma.agencyCommission.aggregate({ where: { agencyId: id }, _sum: { amount: true } }).catch(() => null),
      this.prisma.agency.findUnique({ where: { id }, select: { agreementStartDate: true, agreementExpiry: true } }),
    ]);

    // Real phone calls linked to this agency by number (relationship.rules PHONE_CALLS_BASIS).
    const phoneCallsWeMade = await this.prisma.callHistory.count({ where: phoneCallsWeMadeWhere(id) });

    // An office visit made by "Customer arrived" carries its appointment's id - look those up so
    // one arrival is not counted as both an office visit and an attended appointment.
    const attendedIds = attendedAppointments.map((a) => a.id);
    const withVisit = attendedIds.length
      ? await this.prisma.officeVisit.findMany({
          where: { deletedAt: null, appointmentId: { in: attendedIds } },
          select: { appointmentId: true },
        })
      : [];
    const visitedUs = theyVisitedUsCount({
      officeVisits,
      attendedAppointmentIds: attendedIds,
      appointmentIdsWithOfficeVisit: withVisit.map((v) => v.appointmentId),
    });
    const open = splitValues(openDealRows);

    // A2 (owner, 2026-10-08) — sales and rental are two figures, never one mixed number. A lease at
    // 30,000 a month for a year is 360,000 against a multi-million sale; adding them would distort
    // this agency's performance and every ranking built on it. See deals/deal-kind.ts.
    // Counted by agency-master.rules, the rule the Master Agency list counts with (2026-12-10), so
    // the list and this page cannot disagree. Projects now include a project picked from the list,
    // not only one typed as "Other".
    const won = wonDealFigures(await this.withProjectNames(wonDeals));
    const { unitsSold, salesValue, rentalValue, rentalDeals, projects } = won;

    return {
      unitsSold,
      salesValue,
      rentalValue,
      rentalDeals,
      projects,
      /**
       * FR16 - the count travels with its own explanation.
       *
       * `unitsSold` above is kept exactly as it was so nothing that already reads it breaks; this
       * is the same figure with its definition, its period and where it came from attached. One
       * builder for both, so two screens cannot describe one number two ways.
       */
      soldUnits: soldUnitsSummary(
        {
          count: unitsSold,
          dealsWon: wonDeals.length,
          salesValue,
          rentalValue,
          rentalDeals,
        },
        describePeriod(null, null),
      ),
      dealsWon: wonDeals.length,
      /** The latest dated won deal: day, project and unit (SALE_DATE_BASIS says which date). */
      lastSale: won.lastSale,
      undatedWon: won.undatedWon,
      saleDateBasis: SALE_DATE_BASIS,
      // Deals still in progress (neither won nor lost) - why units sold can be 0 with deals on the board.
      openDeals: openDealRows.length,
      openUnits: openDealRows.reduce((n, d) => n + (d.unitCount ?? 1), 0),
      openValue: open.salesValue,
      openRentalDeals: open.rentalDeals,
      // open sale deals nobody has priced yet - so a ฿0 in progress is not read as "worth nothing"
      openUnpriced: unpricedOpenDeals(openDealRows),
      customersBrought: leadsBrought,
      /** Physical visits we made: completed plans that are not Call / Text (reporting-metrics R2). */
      visitsWeMade,
      /**
       * Completed Call / Text activities against this agency (reporting-metrics R2) PLUS outgoing
       * phone calls linked to it by number. The two lines travel apart in the breakdown.
       */
      callsWeMade: callsWeMade + phoneCallsWeMade,
      callsWeMadeBreakdown: { callTextActivities: callsWeMade, phoneCalls: phoneCallsWeMade },
      phoneCallsBasis: PHONE_CALLS_BASIS,
      /** Office visits + attended appointments without an office visit (relationship.rules). */
      theyVisitedUs: visitedUs.total,
      theyVisitedUsBreakdown: { officeVisits: visitedUs.officeVisits, appointmentsAttended: visitedUs.appointmentsAttended },
      calls: comms,
      chatsOpened: comms,
      commissionTotal: Number(commission?._sum?.amount ?? 0),
      agreementStart: agreementStart?.agreementStartDate ?? null,
      agreementExpiry: agreementStart?.agreementExpiry ?? null,
    };
  }

  /**
   * The Master Agency list's figures, for every agency at once (owner, 2026-12-10: "how many units
   * they sold for us, what is the last sales, which projects, how many time we visited them, call
   * them, they bring us customer").
   *
   * By the agency page's own definitions (`relationship` above) through the same rules
   * (agency-master.rules, relationship.rules), so a number on the list is the number on the page it
   * opens. Counted by the database in twelve queries at most, grouped by agency, however many agencies
   * there are - never one query per row. (Ten until 2026-12-12; the last visit / call / text added the
   * worked plans by kind and the Matrix ticks.)
   *
   * Management only (the controller), like the list itself: it is every agency's figures side by
   * side, which the owner called confidential. An agency with nothing to show is left out of the
   * answer rather than sent as a row of zeros; the page reads a missing agency as zeros.
   *
   * Over a period (2026-12-10, Agencies → Scores: "a from–to date search", "all years, a single
   * year, or several years"): the same conditions with the period's dates added (`masterWhere`,
   * master-period.rules), still in twelve queries. No period is all time, exactly as before. A won deal
   * is placed by the day it was sold; one with no date is counted under all time only, and
   * `undatedWonLeftOut` says how many a period could not place. `lastContact` is the latest contact
   * of any kind in the period - the Scores page's "no contact for N days".
   *
   * `lastVisit`, `lastCall`, `lastText` and `lastActivity` (manager, 2026-12-12: "show last visit
   * date, last call date ... so we can see each agency's last activity") read every worked plan by
   * its kind (last-activity.rules), so a Matrix C or a call_followup is a call there while the counts
   * beside them keep their own, older rule.
   */
  async masterStats(period: MasterPeriod | null = null) {
    const wonKeys = (await this.prisma.dealStage.findMany({ where: { isWon: true }, select: { key: true } })).map((k) => k.key);
    const anyAgency = { not: null } as const;
    const w = masterWhere(anyAgency, period);
    const [won, visits, callText, phone, office, attended, withVisit, leads, workedKinds, marks] = await Promise.all([
      wonKeys.length
        ? this.prisma.booking.findMany({ where: w.won(wonKeys), select: { agencyId: true, ...WON_DEAL_SELECT } })
        : Promise.resolve([]),
      this.prisma.visitPlan.groupBy({ by: ['agencyId'], where: w.visits, _count: { _all: true }, _max: { planDate: true } }),
      this.prisma.visitPlan.groupBy({ by: ['agencyId'], where: w.callText, _count: { _all: true }, _max: { planDate: true } }),
      this.prisma.callHistory.groupBy({ by: ['agencyId'], where: w.phone, _count: { _all: true }, _max: { startedAt: true, createdAt: true } }),
      this.prisma.officeVisit.groupBy({ by: ['agencyId'], where: w.office, _count: { _all: true }, _max: { visitAt: true } }),
      this.prisma.appointment.findMany({ where: w.attended, select: { id: true, agencyId: true, apptDate: true } }),
      this.prisma.officeVisit.findMany({ where: { deletedAt: null, appointmentId: anyAgency }, select: { appointmentId: true } }),
      this.prisma.customerLead.groupBy({ by: ['agencyId'], where: w.leads, _count: { _all: true }, _max: { createdAt: true } }),
      // The last visit / call / text (manager, 2026-12-12): every worked plan, grouped by what
      // decides its kind, so the kind is read by the one rule (last-activity.rules) and not in SQL.
      this.prisma.visitPlan.groupBy({
        by: ['agencyId', 'workflowTemplate', 'actionType', 'communicationType', 'plannedCommunicationType'],
        where: w.worked, _max: { planDate: true },
      }),
      // A Matrix L tick is the only record of that text; V and C ticks are there for completeness.
      // Soft: the list is still the list if the Matrix cannot be read.
      Promise.resolve()
        .then(() => this.prisma.agencyActivityMark.groupBy({ by: ['agencyId', 'activityType'], where: w.marks, _max: { date: true } }))
        .catch((e) => { this.logger.warn(`masterStats: matrix ticks unreadable: ${(e as Error).message}`); return [] as { agencyId: string; activityType: string; _max: { date: Date | null } | null }[]; }),
    ]);

    // A won deal belongs to the period it was SOLD in (SALE_DATE_BASIS). Undated: all time only.
    const allWon = won as WonDealRow[];
    const wonInPeriod = period ? allWon.filter((d) => dayInPeriod(saleDateOf(d)?.date, period)) : allWon;
    const undatedWonLeftOut = period ? allWon.filter((d) => !saleDateOf(d)).length : 0;

    // `plan_date` and `appt_date` are calendar dates (UTC midnight), so their day is the UTC one;
    // the other columns are instants, read as Bangkok days.
    const lastVisitWeMade = new Map<string, string>();
    for (const g of visits) {
      const d = g._max?.planDate;
      if (g.agencyId && d) lastVisitWeMade.set(g.agencyId, new Date(d).toISOString().slice(0, 10));
    }
    const attendedAppointments = new Map<string, string[]>();
    const lastAppointment = new Map<string, string>();
    for (const a of attended) {
      if (!a.agencyId) continue;
      attendedAppointments.set(a.agencyId, [...(attendedAppointments.get(a.agencyId) ?? []), a.id]);
      const day = calendarDayOf(a.apptDate);
      if (day && day > (lastAppointment.get(a.agencyId) ?? '')) lastAppointment.set(a.agencyId, day);
    }
    // The latest day of each kind of contact, in lastContactOf's order (a tie is named by the first).
    const lastContacts = new Map<string, { kind: ContactKind; date: string | null }[]>();
    const contact = (agencyId: string | null, kind: ContactKind, date: string | null) => {
      if (!agencyId || !date) return;
      lastContacts.set(agencyId, [...(lastContacts.get(agencyId) ?? []), { kind, date }]);
    };
    for (const [id, day] of lastVisitWeMade) contact(id, 'visit', day);
    for (const g of callText) contact(g.agencyId, 'call_text', calendarDayOf(g._max?.planDate));
    // a phone call is dated by when it was made; the phone's upload time only when it sent none
    for (const g of phone) contact(g.agencyId, 'phone_call', bangkokDayOf(g._max?.startedAt ?? g._max?.createdAt));
    for (const g of office) contact(g.agencyId, 'visited_us', bangkokDayOf(g._max?.visitAt));
    for (const [id, day] of lastAppointment) contact(id, 'visited_us', day);
    for (const g of leads) contact(g.agencyId, 'customer', bangkokDayOf(g._max?.createdAt));

    // The last visit, call and text, by one classification (last-activity.rules); the counts are untouched.
    const lastDates = new Map<string, LastDates>();
    for (const g of workedKinds) noteLastDay(lastDates, g.agencyId, lastKindOfPlan(g), calendarDayOf(g._max?.planDate));
    for (const g of marks) noteLastDay(lastDates, g.agencyId, MARK_LAST_KIND[g.activityType], calendarDayOf(g._max?.date));
    for (const g of phone) noteLastDay(lastDates, g.agencyId, 'call', bangkokDayOf(g._max?.startedAt ?? g._max?.createdAt));

    const inputs = {
      wonDeals: byAgency(await this.withProjectNames(wonInPeriod)),
      visitsWeMade: countsByAgency(visits),
      lastVisitWeMade,
      callTextActivities: countsByAgency(callText),
      phoneCalls: countsByAgency(phone),
      officeVisits: countsByAgency(office),
      attendedAppointments,
      appointmentIdsWithOfficeVisit: new Set(withVisit.map((v) => v.appointmentId).filter((x): x is string => !!x)),
      customersBrought: countsByAgency(leads),
      lastContacts,
      lastDates,
    };
    const ids = new Set<string>([
      ...inputs.wonDeals.keys(), ...inputs.visitsWeMade.keys(), ...inputs.callTextActivities.keys(),
      ...inputs.phoneCalls.keys(), ...inputs.officeVisits.keys(), ...attendedAppointments.keys(),
      ...inputs.customersBrought.keys(), ...lastDates.keys(),
    ]);
    const agencies: Record<string, MasterFigures> = {};
    for (const id of ids) {
      const f = masterFigures(id, inputs);
      if (hasAnyFigure(f)) agencies[id] = f;
    }
    return {
      agencies,
      period: period ? { label: period.label, windows: period.windows } : null,
      undatedWonLeftOut,
      basis: MASTER_BASIS,
    };
  }

  /**
   * What a seller last wrote about each agency (manager, 2026-12-12: "show ... the text the seller
   * entered"). Management only, like `masterStats` beside it: the list page reads it once.
   *
   * ONE query for every agency, never one per row: the newest written words from every place a seller
   * writes about an agency, joined in a UNION and cut to one row per agency by `DISTINCT ON`:
   *
   *   visit_reports        through its plan's agency; summary, result, problems and next plan
   *   conversation_logs    the agency's own, or one on a plan of the agency
   *   agency_notes         the red notes on the agency's page
   *   customer_records     notes and conversations on a customer of the agency - the lead's agency,
   *                        or the agency of one of the customer's deals (the deal's "Last report")
   *   office_visits        our result and the note, when the agency's customer came to us
   *   call_history         a phone call's summary
   *   agency_activity_marks the note on a Matrix tick (the appointment's own mark is not a person's words)
   *   deal_follow_ups      a follow-up recorded on one of the agency's deals
   *
   * Each branch keeps 400 characters at most, so the sort carries no long text; the people are named
   * only for the one row kept per agency. Every source is read whole: there are no indexes for "the
   * newest note of an agency" across eight tables, and at today's size (about 2,000 agencies, tens of
   * thousands of notes) one sort of them is cheaper than eight indexed lookups per agency.
   */
  async latestNotes(): Promise<{ notes: Record<string, LatestNote>; basis: string }> {
    const rows = await this.prisma.$queryRaw<LatestNoteRow[]>`
      WITH written AS (
        SELECT vp.agency_id,
               LEFT(concat_ws(' · ', NULLIF(btrim(vr.summary), ''), NULLIF(btrim(vr.conversation), ''),
                    NULLIF(btrim(vr.problems), ''), NULLIF(btrim(vr.action_plan), '')), 400) AS text,
               vr.created_at AS at, NULL::text AS by_name, NULL::text AS by_user_id, vp.employee_id AS by_employee_id,
               'visit_report'::text AS kind
          FROM visit_reports vr JOIN visit_plans vp ON vp.id = vr.visit_plan_id
        UNION ALL
        SELECT COALESCE(cl.agency_id, vp.agency_id),
               LEFT(COALESCE(NULLIF(concat_ws(' · ', NULLIF(btrim(cl.result), ''), NULLIF(btrim(cl.details), '')), ''), btrim(cl.topic)), 400),
               cl.created_at, NULL, cl.author_id, NULL, 'conversation'
          FROM conversation_logs cl LEFT JOIN visit_plans vp ON vp.id = cl.visit_plan_id
        UNION ALL
        SELECT an.agency_id, LEFT(btrim(an.body), 400), an.created_at, an.created_by_name, an.created_by_id, NULL, 'agency_note'
          FROM agency_notes an
        UNION ALL
        SELECT ag.agency_id,
               LEFT(COALESCE(NULLIF(btrim(cr.data->>'note'), ''), NULLIF(btrim(cr.data->>'message'), ''), NULLIF(btrim(cr.data->>'text'), ''),
                    concat_ws(' · ', NULLIF(btrim(cr.data->>'callOutcome'), ''), NULLIF(btrim(cr.data->>'description'), ''),
                    NULLIF(btrim(cr.data->>'feedback'), ''))), 400),
               cr.created_at, NULL, cr.created_by_id, NULL, 'customer_note'
          FROM customer_records cr
          JOIN (
            SELECT id AS lead_id, agency_id FROM customer_leads WHERE agency_id IS NOT NULL
            UNION
            SELECT lead_id, agency_id FROM bookings WHERE deleted_at IS NULL AND lead_id IS NOT NULL AND agency_id IS NOT NULL
          ) ag ON ag.lead_id = cr.customer_lead_id
         WHERE cr.kind IN ('conversation', 'note')
        UNION ALL
        SELECT ov.agency_id,
               LEFT(concat_ws(' · ', NULLIF(btrim(ov.result), ''), NULLIF(btrim(ov.note), ''), NULLIF(btrim(ov.feedback), '')), 400),
               ov.visit_at, NULL, COALESCE(ov.sale_id, ov.created_by_id), NULL, 'office_visit'
          FROM office_visits ov
         WHERE ov.deleted_at IS NULL AND ov.agency_id IS NOT NULL
        UNION ALL
        SELECT ch.agency_id, LEFT(btrim(ch.summary), 400), COALESCE(ch.started_at, ch.created_at), NULL, ch.created_by_id, ch.employee_id, 'phone_call'
          FROM call_history ch
         WHERE ch.agency_id IS NOT NULL
        UNION ALL
        SELECT m.agency_id, LEFT(NULLIF(NULLIF(btrim(m.note), '[appointment]'), '[matrix]'), 400), m.created_at, NULL, NULL, m.employee_id, 'matrix'
          FROM agency_activity_marks m
        UNION ALL
        SELECT b.agency_id, LEFT(btrim(f.note), 400), f.created_at, NULL, f.by_id, NULL, 'deal_follow_up'
          FROM deal_follow_ups f JOIN bookings b ON b.id = f.booking_id AND b.deleted_at IS NULL
         WHERE b.agency_id IS NOT NULL
      ), latest AS (
        SELECT DISTINCT ON (agency_id) *
          FROM written
         WHERE agency_id IS NOT NULL AND text IS NOT NULL AND text <> ''
         ORDER BY agency_id, at DESC
      )
      SELECT l.agency_id AS "agencyId", l.text, l.at, l.kind,
             COALESCE(NULLIF(btrim(l.by_name), ''), e.name, u.name) AS "byName",
             COALESCE(l.by_user_id, e.user_id) AS "byUserId",
             l.by_employee_id AS "byEmployeeId"
        FROM latest l
        LEFT JOIN employees e ON e.id = l.by_employee_id
        LEFT JOIN users u ON u.id = l.by_user_id`;
    const notes: Record<string, LatestNote> = {};
    for (const r of rows) {
      const n = latestNoteOf(r);
      if (n && r.agencyId) notes[r.agencyId] = n;
    }
    return { notes, basis: LAST_ACTIVITY_BASIS.latestNote };
  }

  /**
   * The records behind one of an agency's master figures, over the same period (2026-12-10,
   * Agencies → Scores: "every number clickable, opening the records behind it", "showing who did
   * it, with faces").
   *
   * Read with the SAME conditions the figure was counted with (`masterWhere`), so the list holds
   * exactly as many rows as the number said - for "calls" the Call / Text activities and the phone
   * calls together, for "visitedUs" the office visits and the attended appointments without one.
   * Each row names the people on it by the ids the record holds (employee or login), for their faces.
   * Capped at MASTER_RECORDS_MAX rows, newest first; `truncated` says when the cap bit.
   *
   * `{ not: null }` or `{ in: [...] }` lists the records of every agency, or of those (owner,
   * 2026-12-15: the totals at the top of the Scores page open what they count). Each row then names
   * its agency, and a row whose agency no longer exists is left out, as it is from the totals.
   */
  async masterRecords(agencyId: AgencyIdFilter, kind: MasterRecordKind, period: MasterPeriod | null = null) {
    const w = masterWhere(agencyId, period);
    const take = MASTER_RECORDS_MAX + 1;
    const many = typeof agencyId !== 'string';
    let capped = false;
    /** The agency a row is of, kept beside the row until the agencies are named. */
    const ofAgency = new Map<MasterRecordRow, string | null>();
    const mark = <T extends { agencyId?: string | null }>(from: T, row: MasterRecordRow): MasterRecordRow => {
      if (many) ofAgency.set(row, from.agencyId ?? null);
      return row;
    };
    const person = { select: { id: true, name: true, userId: true } } as const;
    const empRef = (e: { id: string; name: string; userId: string | null } | null | undefined): MasterRecordPerson[] =>
      e ? [{ name: e.name, employeeId: e.id, userId: e.userId }] : [];
    let rows: MasterRecordRow[] = [];

    if (kind === 'visits' || kind === 'calls') {
      const plans = await this.prisma.visitPlan.findMany({
        where: kind === 'visits' ? w.visits : w.callText,
        select: {
          id: true, agencyId: true, planDate: true, planTime: true, workflowTemplate: true, actionType: true, purpose: true, outcome: true,
          communicationType: true, communicationPlatform: true,
          employee: person,
          attendees: { select: { employee: person } },
          report: { select: { summary: true } },
        },
        orderBy: [{ planDate: 'desc' }, { createdAt: 'desc' }],
        take,
      });
      capped = plans.length >= take;
      rows = plans.map((p) => mark(p, {
        id: p.id,
        source: 'plan',
        date: calendarDayOf(p.planDate),
        time: p.planTime ?? null,
        type: kind === 'visits' ? 'Visit' : p.communicationType === 'text' ? 'Text' : 'Call',
        who: [...empRef(p.employee), ...p.attendees.flatMap((a) => empRef(a.employee))],
        title: kind === 'calls'
          ? [p.communicationType === 'text' ? 'Text' : 'Call', p.communicationPlatform].filter(Boolean).join(' · ')
          : (p.purpose?.length ? p.purpose.join(', ') : p.actionType) || 'Visit',
        detail: p.report?.summary ?? null,
        outcome: p.outcome ?? null,
      }));
      if (kind === 'calls') {
        const calls = await this.prisma.callHistory.findMany({
          where: w.phone,
          select: { id: true, agencyId: true, leadId: true, employeeId: true, contactName: true, startedAt: true, createdAt: true, durationSec: true },
          orderBy: { createdAt: 'desc' },
          take,
        });
        capped ||= calls.length >= take;
        const emps = await this.employeesById(calls.map((c) => c.employeeId));
        rows.push(...calls.map((c): MasterRecordRow => {
          const at = c.startedAt ?? c.createdAt;
          return mark(c, {
            id: c.id,
            source: 'phone_call',
            date: bangkokDayOf(at),
            time: at ? at.toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' }) : null,
            type: 'Phone call',
            who: empRef(c.employeeId ? emps.get(c.employeeId) : null),
            title: c.contactName ? `Phone call to ${c.contactName}` : 'Phone call',
            detail: c.durationSec != null ? `${Math.floor(c.durationSec / 60)} min ${c.durationSec % 60} s` : null,
            outcome: null,
            customerId: c.leadId ?? null,
          });
        }));
      }
    } else if (kind === 'customers') {
      const leads = await this.prisma.customerLead.findMany({
        where: w.leads,
        select: { id: true, agencyId: true, name: true, createdAt: true, ownerIds: true, ownerName: true, primaryType: true, status: true, leadType: true },
        orderBy: { createdAt: 'desc' },
        take,
      });
      capped = leads.length >= take;
      const emps = await this.employeesById(leads.flatMap((l) => l.ownerIds ?? []));
      rows = leads.map((l) => {
        const owners = (l.ownerIds ?? []).flatMap((id) => empRef(emps.get(id)));
        return mark(l, {
          id: l.id,
          source: 'customer',
          date: bangkokDayOf(l.createdAt),
          time: null,
          type: 'Customer',
          who: owners.length ? owners : l.ownerName ? [{ name: l.ownerName }] : [],
          title: l.name,
          detail: [l.primaryType, l.leadType].filter(Boolean).join(' · ') || null,
          outcome: l.status ?? null,
          customerId: l.id,
        });
      });
    } else if (kind === 'units') {
      const wonKeys = (await this.prisma.dealStage.findMany({ where: { isWon: true }, select: { key: true } })).map((k) => k.key);
      const deals = wonKeys.length
        ? await this.prisma.booking.findMany({
            where: w.won(wonKeys),
            select: { ...WON_DEAL_SELECT, id: true, agencyId: true, leadId: true, bookingNo: true, saleId: true, customerName: true, agentName: true },
          })
        : [];
      const named = await this.withProjectNames(deals);
      const users = await this.usersById(named.map((d) => d.saleId));
      rows = named
        .map((d) => ({ d, on: saleDateOf(d) }))
        .filter(({ on }) => !period || dayInPeriod(on?.date, period))
        .map(({ d, on }): MasterRecordRow => mark(d, {
          id: d.id,
          source: 'deal',
          date: on?.date ?? null,
          time: null,
          type: 'Sale',
          who: d.saleId && users.get(d.saleId) ? [{ name: users.get(d.saleId) as string, userId: d.saleId }] : [],
          title: [dealProjectName(d), d.unit ? `unit ${d.unit}` : null, `${d.unitCount ?? 1} unit${(d.unitCount ?? 1) === 1 ? '' : 's'}`].filter(Boolean).join(' · '),
          detail: [d.bookingNo, d.customerName, d.agentName ? `agent ${d.agentName}` : null, on ? `dated by ${on.basis}` : 'no sale date recorded'].filter(Boolean).join(' · '),
          outcome: null,
          units: d.unitCount ?? 1,
          value: salesValueOf(d),
          customerId: d.leadId ?? null,
          dealId: d.id,
        }))
        .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
    } else {
      const [visits, appts] = await Promise.all([
        this.prisma.officeVisit.findMany({
          where: w.office,
          select: { id: true, agencyId: true, leadId: true, bookingId: true, visitAt: true, customerName: true, purpose: true, saleId: true, saleIds: true },
          orderBy: { visitAt: 'desc' },
          take,
        }),
        this.prisma.appointment.findMany({
          where: w.attended,
          select: { id: true, agencyId: true, leadId: true, apptDate: true, customerName: true, status: true, saleId: true },
          orderBy: { apptDate: 'desc' },
          take,
        }),
      ]);
      capped = visits.length >= take || appts.length >= take;
      const linked = appts.length
        ? new Set((await this.prisma.officeVisit.findMany({
            where: { deletedAt: null, appointmentId: { in: appts.map((a) => a.id) } },
            select: { appointmentId: true },
          })).map((v) => v.appointmentId))
        : new Set<string | null>();
      const users = await this.usersById([...visits.flatMap((v) => [v.saleId, ...(v.saleIds ?? [])]), ...appts.map((a) => a.saleId)]);
      const userRefs = (ids: (string | null | undefined)[]): MasterRecordPerson[] =>
        [...new Set(ids.filter((x): x is string => !!x))].flatMap((id) => (users.get(id) ? [{ name: users.get(id) as string, userId: id }] : []));
      rows = [
        ...visits.map((v): MasterRecordRow => mark(v, {
          id: v.id, source: 'office_visit', date: bangkokDayOf(v.visitAt), time: null, type: 'Office visit',
          who: userRefs([v.saleId, ...(v.saleIds ?? [])]), title: v.customerName, detail: v.purpose ?? null, outcome: null,
          customerId: v.leadId ?? null, dealId: v.bookingId ?? null,
        })),
        // an appointment whose arrival made an office visit is that visit, listed once (theyVisitedUsCount)
        ...appts.filter((a) => !linked.has(a.id)).map((a): MasterRecordRow => mark(a, {
          id: a.id, source: 'appointment', date: calendarDayOf(a.apptDate), time: null, type: 'Appointment',
          who: userRefs([a.saleId]), title: a.customerName || 'Appointment', detail: null, outcome: a.status,
          customerId: a.leadId ?? null,
        })),
      ].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
    }

    if (many) {
      const ids = [...new Set([...ofAgency.values()].filter((x): x is string => !!x))];
      const named = ids.length ? await this.prisma.agency.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
      const agency = new Map(named.map((a) => [a.id, { id: a.id, name: a.name }]));
      rows = rows.flatMap((r) => { const a = agency.get(ofAgency.get(r) ?? ''); return a ? [{ ...r, agency: a }] : []; });
    }
    const sorted = rows.sort((a, b) => `${b.date ?? ''}${b.time ?? ''}`.localeCompare(`${a.date ?? ''}${a.time ?? ''}`));
    return {
      agencyId: many ? null : agencyId,
      kind,
      period: period ? { label: period.label, windows: period.windows } : null,
      truncated: capped || sorted.length > MASTER_RECORDS_MAX,
      rows: sorted.slice(0, MASTER_RECORDS_MAX),
      basis: MASTER_BASIS,
    };
  }

  /** Employees by id, as much as a face needs - one query for every id given. */
  private async employeesById(ids: (string | null | undefined)[]) {
    const list = [...new Set(ids.filter((x): x is string => !!x))];
    const rows = list.length
      ? await this.prisma.employee.findMany({ where: { id: { in: list } }, select: { id: true, name: true, userId: true } })
      : [];
    return new Map(rows.map((e) => [e.id, e]));
  }

  /** Logins by id, as names - one query for every id given. */
  private async usersById(ids: (string | null | undefined)[]) {
    const list = [...new Set(ids.filter((x): x is string => !!x))];
    const rows = list.length ? await this.prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, name: true } }) : [];
    return new Map(rows.map((u) => [u.id, u.name]));
  }

  /**
   * Which units each of the agency's own people sold with us (owner, 2026-12-10: "add also the
   * staff of agency contacts ... see which units him sold with us").
   *
   * Won deals of this agency, put to a person by the deal's own agent fields (agency-master.rules
   * `staffSalesOf`). `recorded` is false when no deal of this agency names anybody - then a "0" for a
   * person would be a guess, and the page says "Not recorded" instead.
   */
  async staffSales(user: RequestUser, agencyId: string) {
    await this.assertAgencyAccess(agencyId, user);
    const wonKeys = (await this.prisma.dealStage.findMany({ where: { isWon: true }, select: { key: true } })).map((k) => k.key);
    const [staff, won, named] = await Promise.all([
      this.prisma.agencyStaff.findMany({ where: { agencyId }, select: { id: true, name: true } }),
      wonKeys.length
        ? this.prisma.booking.findMany({
            where: { agencyId, deletedAt: null, status: { in: wonKeys } },
            select: { ...WON_DEAL_SELECT, agencyStaffId: true, agentName: true },
          })
        : Promise.resolve([]),
      this.prisma.booking.count({ where: agentNamedWhere(agencyId) }),
    ]);
    const { byStaff, unmatched } = staffSalesOf(staff, await this.withProjectNames(won as WonDealRow[]));
    return { recorded: named > 0, byStaff, unmatched, basis: STAFF_SALES_BASIS, saleDateBasis: SALE_DATE_BASIS };
  }

  /**
   * A deal's project by name. `Booking` keeps only `projectId` - there is no relation to `Project`
   * to select through - so one lookup names every project the rows mention. Before this the agency
   * page read `projectName` alone, which is filled only for an "Other" project, and an agency that
   * sold in projects picked from the list showed no projects at all.
   */
  private async withProjectNames<T extends { projectId?: string | null }>(rows: T[]): Promise<(T & { project: { name: string } | null })[]> {
    const ids = [...new Set(rows.map((r) => r.projectId).filter((x): x is string => !!x))];
    const names = new Map<string, string>(
      ids.length
        ? (await this.prisma.project.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((p) => [p.id, p.name])
        : [],
    );
    return rows.map((r) => ({ ...r, project: r.projectId && names.has(r.projectId) ? { name: names.get(r.projectId) as string } : null }));
  }

  /**
   * Everything an advertising request needs to know about the agency it is for (FR16).
   *
   * Its acceptance opens with "Displayed history and sold count belong to the selected agency ID",
   * which is a warning about the obvious failure: a screen that picks up whatever agency context
   * was loaded last. So this is ONE call for ONE id, and every part of the answer is read with that
   * id - there is no second source for any of it to drift from.
   *
   * It composes pieces that already existed rather than recomputing them. `relationship()` has
   * always produced the sold-unit figures (and had no caller anywhere in the product);
   * `getTimeline()` has always produced the history. This adds the agency's own identity, the
   * location view, and the active sellers - and trims the history, because an advertising form
   * wants recent context, not an audit.
   */
  async adContext(user: RequestUser, id: string, limit = 8) {
    await this.assertAgencyAccess(id, user);
    const agency = await this.prisma.agency.findUnique({
      where: { id },
      select: {
        id: true, code: true, name: true, logo: true, customerAlias: true,
        ownerName: true, managerName: true, phone: true, email: true, address: true,
        latitude: true, longitude: true, verificationStatus: true, lastVerifiedAt: true,
      },
    });
    if (!agency) throw new NotFoundException('Agency not found');

    const [relationship, timeline, assignments] = await Promise.all([
      this.relationship(user, id),
      this.getTimeline(id, undefined, user).catch(() => ({ events: [] as unknown[] })),
      this.prisma.agencyAssignment.findMany({
        where: { agencyId: id, isActive: true },
        select: { assignedAt: true, employee: { select: { id: true, name: true, code: true, photoUrl: true } } },
        orderBy: { assignedAt: 'desc' },
      }).catch(() => [] as { assignedAt: Date; employee: { id: string; name: string; code: string; photoUrl: string | null } }[]),
    ]);

    return {
      agency: {
        id: agency.id,
        code: agency.code,
        name: agency.name,
        alias: agency.customerAlias ?? null,
        logo: agency.logo ?? null,
        ownerName: agency.ownerName ?? null,
        managerName: agency.managerName ?? null,
        phone: agency.phone ?? null,
        email: agency.email ?? null,
        address: agency.address ?? null,
      },
      // FR16 - never a guess: see locationView for why an unchecked pin is labelled, not trusted.
      location: locationView(agency),
      sellers: assignments.map((a) => ({
        id: a.employee.id, name: a.employee.name, code: a.employee.code,
        photoUrl: a.employee.photoUrl ?? null, assignedAt: a.assignedAt,
      })),
      soldUnits: relationship.soldUnits,
      projects: relationship.projects,
      // Recent context, not the whole audit. The agency's own page is where the full history lives.
      history: ((timeline as { events?: unknown[] }).events ?? []).slice(0, limit),
      historyTotal: ((timeline as { events?: unknown[] }).events ?? []).length,
    };
  }

  async logCommunication(user: RequestUser, id: string, channel: string) {
    const ch = ['whatsapp', 'line', 'line_oa', 'phone', 'email'].includes(channel) ? channel : 'other';
    const label: Record<string, string> = { whatsapp: 'WhatsApp', line: 'LINE', line_oa: 'LINE OA', phone: 'Phone', email: 'Email' };
    await this.prisma.auditLog.create({
      data: { userId: user?.id ?? null, action: 'communication', entity: 'agency', entityId: id, metadata: { channel: ch, note: `Opened ${label[ch] ?? ch} chat` } },
    }).catch(() => {});
    return { ok: true, channel: ch };
  }

  /**
   * The records behind one "History with us" figure (owner, 15 Dec: each card opens the list of what
   * it counts, with the report text) - relationship-records.rules.ts.
   *
   * Read with the conditions `relationship` above counts with, figure by figure, so `total` is the
   * card's number and the rows are those records, newest first (at most RELATIONSHIP_RECORDS_MAX).
   * Whoever may open the agency may ask, as for `relationship`; what each row shows is the agency
   * history's rule (timeline-sight.rules): another seller's customer keeps its row, name and date, and
   * loses its link and the words written on it.
   */
  async relationshipRecords(user: RequestUser, id: string, figure: RelationshipFigure) {
    await this.assertAgencyAccess(id, user);
    const sight: Sight = user ? await this.sight.sightFor(user) : { all: true };
    const take = RELATIONSHIP_RECORDS_MAX;
    const person = { select: { id: true, name: true, userId: true } } as const;
    const emp = (e: { id: string; name: string; userId?: string | null } | null | undefined): RecordPerson[] =>
      e ? [{ name: e.name, employeeId: e.id, userId: e.userId ?? null }] : [];
    const usersAs = (users: Map<string, string>, ids: (string | null | undefined)[]): RecordPerson[] =>
      [...new Set(ids.filter((x): x is string => !!x))].flatMap((uid) => (users.get(uid) ? [{ name: users.get(uid) as string, userId: uid }] : []));
    const soft = <T>(what: string) => (e: unknown): T[] => {
      this.logger.warn(`relationshipRecords(${id}, ${figure}): ${what} unreadable: ${(e as Error).message}`);
      return [];
    };
    // The customers among these this viewer may see: every one for a company viewer; unreadable = none.
    const seenOf = async (leadIds: (string | null | undefined)[]): Promise<Set<string>> => {
      const ids = [...new Set(leadIds.filter((x): x is string => !!x))];
      if (sight.all || !ids.length) return new Set(ids);
      const leads = await this.prisma.customerLead.findMany({
        where: { id: { in: ids } }, select: { id: true, ownerIds: true, closerIds: true, teamId: true, agencyId: true },
      }).catch(soft<{ id: string; ownerIds: string[]; closerIds: string[]; teamId: string | null; agencyId: string | null }>('customer sight'));
      return new Set(leads.filter((l) => leadInSight(sight, l)).map((l) => l.id));
    };

    let rows: RelationshipRecord[] = [];
    let total = 0;

    if (figure === 'won' || figure === 'open') {
      // won: Units sold, Sales value, Last sale. open: Open deals. The stage rule `relationship` uses.
      const stages = figure === 'won' ? { isWon: true } : { isWon: false, isLost: false };
      const keys = (await this.prisma.dealStage.findMany({ where: stages, select: { key: true } })).map((k) => k.key);
      const deals = keys.length
        ? await this.prisma.booking.findMany({
            where: { agencyId: id, deletedAt: null, status: { in: keys } },
            select: {
              ...WON_DEAL_SELECT, id: true, bookingNo: true, customerName: true, status: true, createdAt: true,
              leadId: true, saleId: true, closerId: true, createdById: true,
            },
            orderBy: { createdAt: 'desc' },
          })
        : [];
      total = deals.length;
      const named = await this.withProjectNames(deals);
      const seen = await seenOf(named.map((d) => d.leadId));
      const shown = new Set(named.filter((d) => dealInSight(sight, d, seen)).map((d) => d.id));
      const [users, followUps] = await Promise.all([
        this.usersById(named.map((d) => d.saleId)),
        shown.size
          ? this.prisma.dealFollowUp.findMany({
              where: { bookingId: { in: [...shown] } }, select: { bookingId: true, note: true },
              orderBy: { createdAt: 'desc' }, take: 2000,
            }).catch(soft<{ bookingId: string; note: string }>('deal follow-ups'))
          : Promise.resolve([] as { bookingId: string; note: string }[]),
      ]);
      const lastNote = new Map<string, string>();
      for (const f of followUps) if (!lastNote.has(f.bookingId)) lastNote.set(f.bookingId, f.note);
      rows = named.map((d) => dealRecord(d, {
        kind: figure, seller: usersAs(users, [d.saleId])[0] ?? null, lastFollowUp: lastNote.get(d.id), shown: shown.has(d.id),
      }));
    } else if (figure === 'customers') {
      const where = { agencyId: id };
      const [count, leads] = await Promise.all([
        this.prisma.customerLead.count({ where }),
        this.prisma.customerLead.findMany({
          where,
          select: {
            id: true, name: true, createdAt: true, primaryType: true, leadType: true, status: true,
            ownerIds: true, ownerName: true, closerIds: true, teamId: true, agencyId: true,
          },
          orderBy: { createdAt: 'desc' },
          take,
        }),
      ]);
      total = count;
      const shown = new Set(leads.filter((l) => leadInSight(sight, l)).map((l) => l.id));
      const [emps, notes] = await Promise.all([
        this.employeesById(leads.flatMap((l) => l.ownerIds ?? [])),
        shown.size
          ? this.prisma.customerRecord.findMany({
              where: { kind: { in: ['conversation', 'note'] }, customerLeadId: { in: [...shown] } },
              select: { customerLeadId: true, data: true }, orderBy: { createdAt: 'desc' }, take: 2000,
            }).catch(soft<{ customerLeadId: string; data: unknown }>('customer notes'))
          : Promise.resolve([] as { customerLeadId: string; data: unknown }[]),
      ]);
      const lastNote = new Map<string, unknown>();
      for (const n of notes) if (!lastNote.has(n.customerLeadId)) lastNote.set(n.customerLeadId, n.data);
      rows = leads.map((l) => {
        const owners = (l.ownerIds ?? []).flatMap((eid) => emp(emps.get(eid)));
        return customerRecord(l, {
          owners: owners.length ? owners : l.ownerName ? [{ name: l.ownerName }] : [],
          lastNote: lastNote.get(l.id), shown: shown.has(l.id),
        });
      });
    } else if (figure === 'visitedUs') {
      const officeWhere = officeVisitsOfAgencyWhere(id);
      const [officeCount, visits, attended] = await Promise.all([
        this.prisma.officeVisit.count({ where: officeWhere }),
        this.prisma.officeVisit.findMany({
          where: officeWhere,
          select: {
            id: true, visitAt: true, customerName: true, purpose: true, status: true, leadId: true,
            saleId: true, saleIds: true, createdById: true, ...OFFICE_VISIT_WRITTEN_SELECT,
          },
          orderBy: { visitAt: 'desc' },
          take,
        }),
        this.prisma.appointment.findMany({
          where: { agencyId: id, deletedAt: null, status: { in: [...ATTENDED_APPOINTMENT_STATUSES] } },
          select: {
            id: true, apptDate: true, customerName: true, status: true, purpose: true, notes: true, saleId: true, createdById: true,
            report: { select: { purpose: true, result: true, nextAction: true, remarks: true } },
          },
          orderBy: { apptDate: 'desc' },
        }),
      ]);
      // an appointment whose arrival made an office visit is that visit, listed once (theyVisitedUsCount)
      const withVisit = attended.length
        ? await this.prisma.officeVisit.findMany({
            where: { deletedAt: null, appointmentId: { in: attended.map((a) => a.id) } }, select: { appointmentId: true },
          })
        : [];
      const linked = new Set(withVisit.map((v) => v.appointmentId));
      total = theyVisitedUsCount({
        officeVisits: officeCount,
        attendedAppointmentIds: attended.map((a) => a.id),
        appointmentIdsWithOfficeVisit: withVisit.map((v) => v.appointmentId),
      }).total;
      const own = attended.filter((a) => !linked.has(a.id));
      const [seen, users] = await Promise.all([
        seenOf(visits.map((v) => v.leadId)),
        this.usersById([...visits.flatMap((v) => [v.saleId, ...(v.saleIds ?? [])]), ...own.map((a) => a.saleId)]),
      ]);
      rows = [
        ...visits.map((v) => officeVisitRecord(v, {
          who: usersAs(users, [v.saleId, ...(v.saleIds ?? [])]), shown: officeVisitInSight(sight, v, seen),
        })),
        ...own.map((a) => appointmentRecord(a, { who: usersAs(users, [a.saleId]), report: a.report, shown: appointmentInSight(sight, a) })),
      ];
    } else if (figure === 'visits' || figure === 'calls') {
      // The plans are the agency's own (the Activity tab shows them to whoever opens the agency).
      const where: Prisma.VisitPlanWhereInput = { agencyId: id, ...(figure === 'visits' ? physicalVisitWhere() : callTextWhere()) };
      const [count, plans] = await Promise.all([
        this.prisma.visitPlan.count({ where }),
        this.prisma.visitPlan.findMany({
          where,
          select: {
            id: true, planDate: true, planTime: true, status: true, purpose: true, actionType: true, outcome: true,
            communicationType: true, plannedCommunicationType: true, communicationPlatform: true,
            ...PLAN_WRITTEN_SELECT,
            employee: person,
            attendees: { select: { employee: person } },
          },
          orderBy: [{ planDate: 'desc' }, { createdAt: 'desc' }],
          take,
        }),
      ]);
      total = count;
      const talks = await readPlanConversations(this.prisma, plans.map((p) => p.id), (why) => { soft('conversation logs')(new Error(why)); });
      rows = plans.map((p) => planRecord(p, {
        kind: figure === 'visits' ? 'visit' : 'call',
        who: [...emp(p.employee), ...(p.attendees ?? []).flatMap((a) => emp(a.employee))],
        conversation: talks.get(p.id) ?? null,
      }));
      if (figure === 'calls') {
        const callWhere = phoneCallsWeMadeWhere(id);
        const [callCount, calls] = await Promise.all([
          this.prisma.callHistory.count({ where: callWhere }),
          this.prisma.callHistory.findMany({
            where: callWhere,
            select: { id: true, leadId: true, employeeId: true, startedAt: true, createdAt: true, durationSec: true, contactName: true, summary: true, followUp: true },
            orderBy: { createdAt: 'desc' },
            take,
          }),
        ]);
        total += callCount;
        const [seen, emps] = await Promise.all([seenOf(calls.map((c) => c.leadId)), this.employeesById(calls.map((c) => c.employeeId))]);
        // a call about no customer is the agency's; one about a customer, the customer's (as on the timeline)
        rows.push(...calls.map((c) => phoneCallRecord(c, {
          who: emp(c.employeeId ? emps.get(c.employeeId) : null), shown: !c.leadId || seen.has(c.leadId),
        })));
      }
    } else {
      const where: Prisma.AuditLogWhereInput = { entity: 'agency', entityId: id, action: 'communication' };
      const [count, logs] = await Promise.all([
        this.prisma.auditLog.count({ where }),
        this.prisma.auditLog.findMany({ where, select: { id: true, createdAt: true, metadata: true, userId: true }, orderBy: { createdAt: 'desc' }, take }),
      ]);
      total = count;
      const users = await this.usersById(logs.map((l) => l.userId));
      rows = logs.map((l) => chatRecord(l, usersAs(users, [l.userId])[0] ?? null));
    }

    const listed = newestFirst(rows).slice(0, RELATIONSHIP_RECORDS_MAX);
    return {
      agencyId: id,
      figure,
      basis: RELATIONSHIP_RECORDS_BASIS[figure],
      /** How many the figure counted; `rows` carries the newest of them. */
      total,
      truncated: total > listed.length,
      rows: listed,
    };
  }

  /**
   * May this person open this agency? The one question every `GET /agencies/:id` route and every
   * `:id/*` sub-route asks (profile, ad context, relationship, timeline, staff, staff sales,
   * commissions, profile status, files, the edit, and the writes a non-manager can reach).
   *
   * The shared sight (common/customer-sight.ts; owner, 2026-12-10, "own agencies only", replacing the
   * 2026-12-09 decision that kept every profile open): managers every agency; anybody else an agency
   * assigned to them, the agency of a deal they are on, and - for the leader set on a team - the
   * team's. The closer role no longer opens every agency. Refuses with 403 `NOT_YOUR_AGENCY`.
   *
   * No-op without a user (internal callers) - every controller route passes the caller.
   */
  private async assertAgencyAccess(agencyId: string, user?: RequestUser) {
    if (!user) return;
    await this.sight.assertAgency(user, agencyId);
  }

  /** {@link assertAgencyAccess} for the controller, ahead of a write that takes no user. */
  async assertCanOpen(agencyId: string, user: RequestUser): Promise<void> {
    await this.assertAgencyAccess(agencyId, user);
  }

  async update(id: string, dto: UpdateAgencyDto, userId?: string, user?: RequestUser) {
    await this.assertCanEditAgency(id, user);
    dto = withoutApprovalStatus(dto) as UpdateAgencyDto; // decided only by submit / approve / reject
    const before = await this.get(id);
    const rate = this.checkAgencyRate(dto, before, user);
    if (dto.totalUnitsSold !== undefined) {
      dto.agencyScore = calcAgencyScore(dto.totalUnitsSold);
    }
    // เลขผู้เสียภาษี/บัตรประชาชน: แก้แล้วต้องไม่ซ้ำ agency อื่น
    if (dto.taxId !== undefined) {
      const tid = normAgencyTaxId(dto.taxId);
      dto.taxId = tid || undefined;
      if (tid) {
        const taken = await this.prisma.agency.findFirst({ where: { taxId: tid, id: { not: id } }, select: { name: true } });
        if (taken) throw new ConflictException({ message: `This Tax ID / National ID is already registered (${taken.name})`, code: 'DUPLICATE_TAX_ID' });
      }
    }
    const { profileData: pd, ...rest } = dto;
    this.coerceDates(rest);
    const data: Prisma.AgencyUpdateInput = {
      ...rest,
      ...(pd !== undefined ? { profileData: pd as Prisma.InputJsonValue } : {}),
    };
    if (dto.latitude != null && dto.longitude != null) data.geocodeSource = 'manual';
    const after = await this.prisma.agency.update({ where: { id }, data });
    // บันทึก fields ที่เปลี่ยน
    const changes = Object.keys(dto).filter(
      (k) => (before as any)[k] !== (dto as any)[k],
    );
    if (changes.length) {
      // Changed field names always; their values only when they are short and not private - a
      // phone, email, LINE id, tax or bank number is named as changed but never copied (2026-12-01).
      const meta = safeChanges(before as never, after as never, changes, { name: (after as any).name });
      this.auditRow({ userId, action: 'update', entity: 'agency', entityId: id,
        metadata: { ...meta, changes } });
    }
    await this.logAgencyRateChanges(id, rate, user);
    this.notifyCtn('agency.updated', after);
    return after;
  }

  /**
   * Agency type + contract commission rate (Commission PR 1, owner's rule 2026-09-24).
   * Reads and normalises the two fields in place on `dto`. Only a manager or an administrator may
   * change them; anyone else saving the form without changing them is not refused (the fields are
   * simply left as they were). A contract rate needs a type, because the type decides the default
   * the rate falls back to when the agreement expires.
   */
  private checkAgencyRate(
    dto: CreateAgencyDto | UpdateAgencyDto,
    before: { agencyType?: string | null; commissionRatePct?: number | null },
    user?: RequestUser,
  ): RateChangeRow[] {
    const body = dto as unknown as Record<string, unknown>;
    const input = readAgencyRateInput(body);
    if (!input.present) return [];
    if (input.error) throw new BadRequestException(input.error);
    const next = {
      agencyType: input.agencyType !== undefined ? input.agencyType : before.agencyType ?? null,
      commissionRatePct: input.commissionRatePct !== undefined ? input.commissionRatePct : before.commissionRatePct ?? null,
    };
    const changes = agencyRateChanges(before, next);
    if (!changes.length) {
      delete body.agencyType;
      delete body.commissionRatePct;
      return [];
    }
    if (!canSetAgencyRate(user?.role)) {
      throw new ForbiddenException("Only a manager or an administrator can change an agency's type or commission rate.");
    }
    if (next.commissionRatePct !== null && !next.agencyType) {
      throw new BadRequestException('Set the agency type (Company or Freelance) before giving it a contract commission rate.');
    }
    body.agencyType = next.agencyType;
    body.commissionRatePct = next.commissionRatePct;
    return changes;
  }

  private async logAgencyRateChanges(agencyId: string, rows: RateChangeRow[], user?: RequestUser) {
    if (!rows.length) return;
    await this.prisma.commissionRateChange.createMany({
      data: rows.map((r) => ({
        scope: 'agency', agencyId, field: r.field, fromValue: r.fromValue, toValue: r.toValue,
        changedById: user?.id ?? null, changedByName: user?.name ?? null,
      })),
    });
  }

  /** Agreements running out within 90 days - of the agencies in the caller's sight (2026-12-10). */
  async getContractExpiryAlerts(user?: RequestUser): Promise<{ agencyId: string; name: string; expiry: Date; daysLeft: number }[]> {
    const today = new Date();
    const in90 = new Date(today);
    in90.setDate(today.getDate() + 90);
    const scoped = await this.viewerScope(user);
    const results = await this.prisma.agency.findMany({
      where: {
        agreementActive: true,
        agreementExpiry: { gte: today, lte: in90 },
        status: 'active',
        ...(scoped ? { AND: [scoped] } : {}),
      },
      select: { id: true, name: true, agreementExpiry: true },
      orderBy: { agreementExpiry: 'asc' },
    });
    return results
      .filter((a) => a.agreementExpiry)
      .map((a) => {
        const daysLeft = Math.ceil((a.agreementExpiry!.getTime() - today.getTime()) / 86400000);
        return { agencyId: a.id, name: a.name, expiry: a.agreementExpiry!, daysLeft };
      });
  }

  // ── Agency Timeline ────────────────────────────────────────────────────────
  async getTimeline(agencyId: string, filters?: { from?: string; to?: string; type?: string; employeeId?: string; project?: string }, user?: RequestUser) {
    await this.assertAgencyAccess(agencyId, user);
    // Whose customers this viewer may see (owner, 2026-12-10; common/customer-sight.ts): opening the
    // agency does not open its customers. Read once; every customer entry below is judged by it.
    const sight: Sight = user ? await this.sight.sightFor(user) : { all: true };
    /**
     * Upcoming apart from what happened (manager, 2026-12-12, timeline-activity.rules). A plan is
     * dated by its plan day, so plans for next week stood above this morning's visit, and the 100
     * plans read were the newest by plan day - plans ahead took the room of the ones made. Plans and
     * appointments up to today are read newest first with their own room; the ones after today have
     * their own read, soonest first.
     */
    const today = bangkokToday();
    const endOfToday = new Date(`${today}T00:00:00.000Z`); // a DATE column's day sits at UTC midnight
    const planInclude = {
      employee: { select: { id: true, name: true, code: true } },
      report: { select: { ...PLAN_WRITTEN_SELECT.report.select, visitType: true, purposes: true, interestLevel: true, newLeads: true } },
      checkin: {
        select: {
          checkinAt: true, checkOutAt: true, durationMinutes: true,
          // Check-in photos (owner, 2026-10-05): the visit's pictures were taken and stored,
          // and the agency's own page was the one place that never showed them.
          photos: { select: { id: true, url: true, phase: true }, orderBy: { takenAt: 'asc' as const } },
        },
      },
      workPhotos: { select: { id: true, url: true, caption: true }, orderBy: { takenAt: 'asc' as const } },
      // FR14 - participants. A visit run by three sellers is ONE visit with three people on
      // it, and the agency's own history was the place that showed only the owner.
      attendees: { select: { employee: { select: { id: true, name: true } } } },
    } satisfies Prisma.VisitPlanInclude;
    const [agency, pastVisits, aheadVisits, auditEntries, assignments, bookings, officeVisits, promotions] = await Promise.all([
      this.prisma.agency.findUnique({ where: { id: agencyId }, select: { name: true, code: true, createdAt: true } }),
      this.prisma.visitPlan.findMany({
        where: { agencyId, planDate: { lte: endOfToday } },
        include: planInclude,
        orderBy: { planDate: 'desc' },
        take: TIMELINE_CAPS.pastPlans,
      }),
      this.prisma.visitPlan.findMany({
        where: { agencyId, planDate: { gt: endOfToday } },
        include: planInclude,
        orderBy: { planDate: 'asc' },
        take: TIMELINE_CAPS.upcomingPlans,
      }),
      this.prisma.auditLog.findMany({
        where: { entity: 'agency', entityId: agencyId },
        include: { user: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      this.prisma.agencyAssignment.findMany({
        where: { agencyId },
        include: { employee: { select: { name: true, code: true } } },
        orderBy: { assignedAt: 'desc' },
      }),
      this.prisma.booking.findMany({
        where: { agencyId }, orderBy: { createdAt: 'desc' }, take: 50,
      }),
      // The same filter the "They visited us" figure counts with (relationship.rules).
      this.prisma.officeVisit.findMany({
        where: officeVisitsOfAgencyWhere(agencyId), orderBy: { visitAt: 'desc' }, take: 50,
      }).catch(() => [] as any[]),
      /**
       * FR15 - promotions belong in the agency's own history.
       *
       * They were missing entirely: a promotion issued to this agency left no trace on the one
       * page that is supposed to show everything that happened with it. `.catch` because a
       * timeline must still render if this one table is unreadable - the rest of the history is
       * more use than an error page.
       */
      this.prisma.agencyPromotion.findMany({
        where: { agencyId },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: {
          id: true, promotionNumber: true, title: true, promotionType: true, status: true,
          startDate: true, endDate: true, createdAt: true, publishedAt: true,
          createdBy: { select: { name: true } },
          offers: { select: { offerType: true, offerValue: true, offerUnit: true, currency: true, description: true }, orderBy: { sortOrder: 'asc' } },
        },
      }).catch(() => [] as any[]),
    ]);

    if (!agency) throw new NotFoundException('Agency not found');

    /**
     * Deposits (FR02). `AgencyLead` has no agencyId, so the ONLY link between an agency and its
     * deposits is the lead's agency name as text. Renaming an agency therefore did not merely
     * leave an old label behind - it silently dropped every deposit off this timeline, because
     * nothing matched the new name any more.
     *
     * `agencyNamesEverUsed` works out which names to match - see agency-names.rules.ts for why the
     * old ones are recoverable without a column or a backfill.
     *
     * This has its own query on purpose: the timeline's audit list is capped at 50 rows, and a
     * rename old enough to fall off the end of that list is exactly the one that needs matching.
     */
    const renames = await this.prisma.auditLog.findMany({
      where: { entity: 'agency', entityId: agencyId, action: 'update' },
      select: { metadata: true },
    }).catch(() => [] as { metadata: unknown }[]);
    const agencyNames = agencyNamesEverUsed(agency.name, renames);
    const deposits = await this.prisma.agencyDeposit.findMany({
      where: { lead: { agencyName: { in: agencyNames } } },
      orderBy: { createdAt: 'desc' }, take: 50,
    }).catch(() => [] as never[]);

    type TimelineEvent = {
      type: string; date: string; actor?: string;
      icon?: string; description: string; metadata?: any;
      /** Not happened yet: answered under `upcoming`, apart from the history. */
      upcoming?: boolean;
      /** Where it came in and what was keyed in (timeline-facts.rules, owner 2026-12-26). */
      from?: string | null;
      facts?: { label: string; value: string }[];
    };
    // Each plan once, however the two reads meet.
    const visits = uniqueById(pastVisits, aheadVisits);

    // FR03 — office visits store a projectId, not a name; the timeline shows names.
    const ovProjectIds = [...new Set((officeVisits as any[]).map((o) => o.projectId).filter(Boolean))] as string[];
    const ovProjectMap = new Map<string, string>(
      ovProjectIds.length
        ? (await this.prisma.project.findMany({ where: { id: { in: ovProjectIds } }, select: { id: true, name: true } })
            .catch(() => [] as { id: string; name: string }[])).map((pr) => [pr.id, pr.name])
        : [],
    );
    const events: TimelineEvent[] = [];

    // Audit events (create/update)
    for (const a of auditEntries) {
      if (a.action === 'create') {
        events.push({ type: 'created', date: a.createdAt.toISOString(),
          actor: a.user?.name ?? 'System', icon: 'create',
          description: 'Added agency to the system' });
      } else if (a.action === 'update') {
        const meta = a.metadata as any;
        const changed: string[] = meta?.changes ?? [];
        events.push({ type: 'updated', date: a.createdAt.toISOString(),
          actor: a.user?.name ?? 'System', icon: 'edit',
          description: `Updated${changed.length ? ': ' + changed.join(', ') : ''}`,
          metadata: meta });
      }
    }

    // Assignment events
    for (const asg of assignments) {
      events.push({ type: 'assigned', date: asg.assignedAt.toISOString(),
        actor: 'System', icon: 'person',
        description: `Assigned to ${asg.employee.name} (${asg.employee.code})${asg.isActive ? '' : ' [removed]'}` });
    }

    // Visit events
    for (const v of visits) {
      const statusLabel: Record<string, string> = {
        done: '✅ Done', cancelled: '❌ Cancelled', pending: '📅 Pending',
        on_route: '🚗 On route', waiting_confirmation: '⏳ Awaiting confirmation', postponed: '📌 Postponed',
      };
      const reported = reportOnlyType(v.workflowTemplate)?.label ?? null; // an orientation is not a visit we made (2026-12-08)
      /**
       * What the plan WAS (manager, 2026-12-12): every plan read "Visit agency" / "Site visit", so a
       * Call Agency plan, a Text Agency plan or a Matrix C looked like a trip to the office. The kind
       * is read by the one rule the work ledger uses (template first, action second), with the
       * seller's own type name when there is one (last-activity.rules).
       */
      const kind = planKind(v);
      const kindLabel = planKindLabel(v);
      const typeLabel = reported ?? (kind === 'visit' && v.report?.visitType === 'agency_brings_client' ? 'Agency brings client' : kindLabel);
      const ahead = isUpcoming(calendarDayOf(v.planDate), today, planState(v));
      /**
       * The visit's pictures (owner, 2026-10-05). A visit can carry two sets that were taken in
       * different ways — work photos, which need no check-in, and the check-in photos themselves —
       * and the agency's page showed neither. They are merged into one list here, in the order they
       * were taken, because to someone reading the agency's history they are simply "the photos
       * from that visit"; which button took them is not a distinction worth making on this screen.
       */
      const photos = [
        ...(v.workPhotos ?? []).map((p) => ({ id: p.id, url: p.url, caption: p.caption ?? null })),
        ...(v.checkin?.photos ?? []).map((p) => ({ id: p.id, url: p.url, caption: p.phase ?? null })),
      ];
      events.push({
        type: 'visit', date: v.planDate.toISOString(),
        actor: v.employee.name, icon: 'visit',
        description: `${statusLabel[v.status] ?? v.status} — ${typeLabel}${photos.length ? ` · 📷 ${photos.length}` : ''}`,
        ...(ahead ? { upcoming: true } : {}),
        metadata: {
          status: v.status,
          reportType: reported,
          // what the plan was: 'visit' | 'call' | 'text' | 'line' | ..., and its name
          kind,
          kindLabel: typeLabel,
          actionType: v.actionType ?? null,
          workflowTemplate: v.workflowTemplate ?? null,
          communicationType: v.communicationType ?? v.plannedCommunicationType ?? null,
          planTime: v.planTime ?? null,
          authorEmployeeId: v.employee.id,
          visitType: v.report?.visitType,
          purposes: v.report?.purposes ?? [],
          // everything the seller wrote on it, not the summary box alone (2026-12-08); a plan's own note is no report
          summary: planWritten({ ...v, note: null }) ?? undefined,
          interestLevel: v.report?.interestLevel,
          newLeads: v.report?.newLeads ?? 0,
          checkinAt: v.checkin?.checkinAt,
          duration: v.checkin?.durationMinutes,
          employee: v.employee.name,
          /**
           * FR14 - planned purpose and actual outcome are two different things, and the timeline
           * carried only the second.
           *
           * `visit_plans.purpose` is what the seller SAID they were going for, set at the Plan
           * stage before leaving. `visit_reports.purposes` (above) is what they reported doing
           * once back. Showing only the report's version meant a plan with no report yet looked
           * like a visit with no purpose, and there was no way to see what had been intended.
           */
          plannedPurpose: v.purpose ?? [],
          participants: (v.attendees ?? [])
            .map((a) => a.employee?.name)
            .filter((n): n is string => !!n),
          planId: v.id,
          photos,
        },
      });
    }

    /**
     * Promotion events (FR15).
     *
     * Dated by `publishedAt` where there is one, else `createdAt`: a promotion's place in the
     * history is when it reached the agency, not when somebody started typing it. A draft has no
     * publish date and sits at its creation, which is correct - it is in the history as a draft.
     *
     * `attachmentCount` comes from the shared attachments table, which is where FR15's
     * "show executed activity attachments in ... agency history" is satisfied: the count says
     * there is something, and the entry opens the record where the files already work.
     */
    const promoIds = (promotions as any[]).map((x) => x.id);
    const attachCounts = new Map<string, number>();
    const attachNames = new Map<string, string[]>();
    if (promoIds.length) {
      const files = await this.prisma.attachment.findMany({
        where: { entity: 'agency_promotion', entityId: { in: promoIds } },
        select: { entityId: true, name: true },
        orderBy: { createdAt: 'asc' },
      }).catch(() => [] as { entityId: string; name: string }[]);
      for (const f of files) {
        attachCounts.set(f.entityId, (attachCounts.get(f.entityId) ?? 0) + 1);
        const names = attachNames.get(f.entityId) ?? [];
        if (names.length < 5) names.push(f.name);
        attachNames.set(f.entityId, names);
      }
    }
    for (const pr of promotions as any[]) {
      const offerBits = (pr.offers ?? []).map((o: any) => {
        if (o.offerValue != null) {
          const unit = o.offerUnit === '%' ? '%' : ` ${o.offerUnit ?? o.currency ?? ''}`.trimEnd();
          return `${Number(o.offerValue).toLocaleString()}${unit}`;
        }
        return o.description ?? null;
      }).filter(Boolean);
      events.push({
        type: 'promotion',
        date: new Date(pr.publishedAt ?? pr.createdAt).toISOString(),
        actor: pr.createdBy?.name ?? undefined,
        icon: 'promotion',
        description: `${pr.promotionNumber} · ${pr.title}`,
        metadata: {
          promotionId: pr.id,
          promotionNumber: pr.promotionNumber,
          title: pr.title,
          promotionType: pr.promotionType,
          status: pr.status,
          startDate: pr.startDate,
          endDate: pr.endDate,
          published: !!pr.publishedAt,
          offers: offerBits,
          attachmentCount: attachCounts.get(pr.id) ?? 0,
          attachmentNames: attachNames.get(pr.id) ?? [],
        },
      });
    }

    // Booking events
    for (const b of bookings) {
      events.push({
        type: 'booking', date: b.createdAt.toISOString(), icon: 'booking',
        description: `📄 Booking [${b.status}]${b.projectName ? ' · ' + b.projectName : ''}${b.unit ? ' · Unit ' + b.unit : ''}${b.customerName ? ' · Customer ' + b.customerName : ''}`,
        metadata: {
          status: b.status, project: b.projectName, unit: b.unit, customer: b.customerName,
          // what was keyed in on the deal, for its facts (timeline-facts.rules); its phone stays on the deal
          dataSource: b.dataSource ?? null, dealType: b.dealType ?? null, dealName: b.dealName ?? null, note: b.note ?? null,
          sellingPrice: b.sellingPrice ?? null, rentMonthly: b.rentMonthly ?? null, rentMonths: b.rentMonths ?? null,
          viewingDate: b.viewingDate ? b.viewingDate.toISOString().slice(0, 10) : null,
        },
      });
    }

    // Deposit events
    for (const d of deposits) {
      events.push({
        type: 'deposit', date: d.createdAt.toISOString(), icon: 'deposit',
        description: `💰 Deposit ฿${Number(d.depositAmount).toLocaleString()} [${d.depositStatus}]${d.paymentMethod ? ' · ' + d.paymentMethod : ''}`,
        metadata: { amount: Number(d.depositAmount), status: d.depositStatus, method: d.paymentMethod },
      });
    }

    // Office Visit events (ลูกค้าเข้ามาที่ออฟฟิศ)
    if (officeVisits.length) {
      const ovSaleIds = [...new Set(officeVisits.map((o: any) => o.saleId).filter(Boolean) as string[])];
      const ovSales = ovSaleIds.length
        ? await this.prisma.user.findMany({ where: { id: { in: ovSaleIds } }, select: { id: true, name: true } })
        : [];
      const ovSaleMap = new Map(ovSales.map((u) => [u.id, u.name]));
      const purposeLabel: Record<string, string> = {
        walk_in: 'Walk-in', appointment: 'Appointment', payment: 'Payment',
        document: 'Document signing', inspection: 'Follow-up', other: 'Other',
      };
      // Another seller's customer keeps the entry and loses its note, result, photos and link
      // (timeline-sight.rules). The customers among the visits this viewer may see, read once.
      const ovLeadIds = sight.all ? [] : [...new Set((officeVisits as any[]).map((o) => o.leadId).filter(Boolean))] as string[];
      const ovSeen = new Set(ovLeadIds.length
        ? (await this.prisma.customerLead.findMany({
          where: { id: { in: ovLeadIds } }, select: { id: true, ownerIds: true, closerIds: true, teamId: true, agencyId: true },
        }).catch(() => [] as { id: string; ownerIds: string[]; closerIds: string[]; teamId: string | null; agencyId: string | null }[]))
          .filter((l) => leadInSight(sight, l)).map((l) => l.id)
        : []);
      for (const o of officeVisits as any[]) {
        const shown = officeVisitInSight(sight, o, ovSeen);
        const photoCount = shown && Array.isArray(o.photos) ? o.photos.length : 0;
        const metadata = {
          project: o.projectId ? ovProjectMap.get(o.projectId) ?? null : null,
          visitId: o.id, purpose: o.purpose, customerName: o.customerName,
          note: o.note, result: o.result, status: o.status, photoCount,
          // With ids: stored as `[{ url, name }]`, they were passed through as they were and the
          // page keyed every thumbnail `undefined`.
          photos: shown ? officeVisitPhotos(o.id, o.photos) : [],
        };
        events.push({
          type: 'office_visit', date: new Date(o.visitAt).toISOString(),
          actor: o.saleId ? ovSaleMap.get(o.saleId) : undefined, icon: 'office_visit',
          description: `🏢 Customer office visit · ${purposeLabel[o.purpose] ?? o.purpose} · ${o.customerName}${photoCount ? ` · 📷 ${photoCount} photos` : ''}${o.status === 'completed' ? ' ✅' : ''}`,
          metadata: shown ? metadata : maskedMetadata('office_visit', metadata),
        });
      }
    }

    // ── Additional sources: appointments, follow-ups, tasks, conversation logs, leads ──
    const visitIds = visits.map((v) => v.id);
    const seenTasks = await seenBy(this.prisma, user?.id);
    const [pastAppts, aheadAppts, followUps, tasks, convLogs, leads] = await Promise.all([
      // up to today and after it apart, like the plans: appointments ahead must not take the room
      this.prisma.appointment.findMany({
        where: { agencyId, deletedAt: null, apptDate: { lte: endOfToday } }, include: { sale: { select: { id: true, name: true } } },
        orderBy: { apptDate: 'desc' }, take: TIMELINE_CAPS.appointments,
      }).catch(() => [] as any[]),
      this.prisma.appointment.findMany({
        where: { agencyId, deletedAt: null, apptDate: { gt: endOfToday } }, include: { sale: { select: { id: true, name: true } } },
        orderBy: { apptDate: 'asc' }, take: TIMELINE_CAPS.appointments,
      }).catch(() => [] as any[]),
      this.prisma.followUpTask.findMany({
        where: { agencyId }, orderBy: { createdAt: 'desc' }, take: 50,
      }).catch(() => [] as any[]),
      this.prisma.task.findMany({
        where: { agencyId, AND: [seenTasks] }, include: { assignedTo: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 50,
      }).catch(() => [] as any[]),
      this.prisma.conversationLog.findMany({
        where: { OR: [{ agencyId }, { visitPlanId: { in: visitIds.length ? visitIds : ['_'] } }] },
        orderBy: { createdAt: 'desc' }, take: 50,
      }).catch(() => [] as any[]),
      this.prisma.customerLead.findMany({
        where: { agencyId },
        select: {
          id: true, name: true, primaryType: true, leadType: true, phone: true, createdAt: true, dealStages: true, dataScope: true, venioDealNo: true,
          // where they came in and what they were registered with (timeline-facts.rules)
          dataSource: true, onlineChannel: true, source: true, interestedIn: true, qualProject: true, nationality: true,
          // whose customer it is, for the viewer's sight (timeline-sight.rules)
          ownerIds: true, closerIds: true, teamId: true, agencyId: true,
        },
        orderBy: { createdAt: 'desc' }, take: 50,
      }).catch(() => [] as any[]),
    ]);

    const convAuthorIds = [...new Set((convLogs as any[]).map((c) => c.authorId).filter(Boolean))];
    const convAuthors = convAuthorIds.length ? await this.prisma.user.findMany({ where: { id: { in: convAuthorIds } }, select: { id: true, name: true } }) : [];
    const convAuthorMap = new Map(convAuthors.map((u) => [u.id, u.name]));
    // resolve follow-up assignee names (loose column, no relation)
    const fuEmpIds = [...new Set((followUps as any[]).map((f) => f.assigneeId).filter(Boolean))];
    const fuEmps = fuEmpIds.length ? await this.prisma.employee.findMany({ where: { id: { in: fuEmpIds } }, select: { id: true, name: true } }) : [];
    const fuEmpMap = new Map(fuEmps.map((e) => [e.id, e.name]));

    for (const a of uniqueById(pastAppts as any[], aheadAppts as any[]) as any[]) {
      const ahead = isUpcoming(calendarDayOf(a.apptDate), today, appointmentState(a.status));
      const metadata = { status: a.status, apptType: a.apptType, purpose: a.purpose, customerName: a.customerName, project: a.projectName ?? null, authorUserId: a.sale?.id ?? null };
      events.push({
        type: 'appointment', date: new Date(a.apptDate).toISOString(), actor: a.sale?.name, icon: 'appointment',
        description: `📅 Appointment [${a.status}]${a.apptType ? ' · ' + a.apptType : ''}${a.meetingRoom ? ' @' + a.meetingRoom : ''}`,
        ...(ahead ? { upcoming: true } : {}),
        // another seller's customer: the appointment stays, its purpose does not (timeline-sight.rules)
        metadata: appointmentInSight(sight, a) ? metadata : maskedMetadata('appointment', metadata),
      });
    }
    for (const f of followUps as any[]) {
      events.push({
        type: 'followup', date: (f.doneAt ?? f.createdAt).toISOString(), actor: f.assigneeId ? fuEmpMap.get(f.assigneeId) : undefined, icon: 'followup',
        description: `📌 Follow-up [${f.status}] · ${f.title}`,
        metadata: { status: f.status, title: f.title, dueDate: f.dueDate, detail: f.detail },
      });
    }
    for (const t of tasks as any[]) {
      events.push({
        type: 'task', date: (t.doneAt ?? t.createdAt).toISOString(), actor: t.assignedTo?.name, icon: 'task',
        description: `🗒️ Task [${t.status}] · ${t.title}`,
        metadata: { status: t.status, title: t.title, dueDate: t.dueDate, tag: t.tag, priority: t.priority ?? null, sourceType: t.sourceType ?? null, taskType: t.type ?? null },
      });
    }
    for (const c of convLogs as any[]) {
      events.push({
        type: 'conversation', date: c.createdAt.toISOString(), actor: c.authorId ? convAuthorMap.get(c.authorId) : undefined, icon: 'conversation',
        description: `💬 Conversation${c.topic ? ' · ' + c.topic : ''}${c.editCount ? ` (edited ${c.editCount}×)` : ''}`,
        metadata: { id: c.id, topic: c.topic, result: c.result, nextAction: c.nextAction, editCount: c.editCount },
      });
    }
    for (const l of leads as any[]) {
      const metadata = {
        leadId: l.id, name: l.name, primaryType: l.primaryType, leadType: l.leadType, phone: l.phone, dealStages: l.dealStages, fromVenio: leadIsFromVenio(l), venioDealNo: l.venioDealNo ?? null,
        dataSource: l.dataSource ?? null, onlineChannel: l.onlineChannel ?? null, source: l.source ?? null,
        interestedIn: l.interestedIn ?? null, qualProject: l.qualProject ?? null, nationality: l.nationality ?? null,
      };
      events.push({
        type: 'lead', date: l.createdAt.toISOString(), icon: 'lead',
        description: `🎯 Lead · ${l.name}${l.leadType ? ` (${l.leadType})` : ''} [${l.primaryType}]${l.dealStages?.length ? ' · ' + l.dealStages.join(', ') : ''}${leadIsFromVenio(l) ? ' · from Venio' : ''}`,
        // Leads imported from Venio were always listed here, as ordinary leads with nothing to say
        // where they came from - which is why an agency could show 50 leads on its history and 8
        // on its customer list (the list leaves imported rows out).
        // Another seller's customer: the entry stays, its phone and link do not (timeline-sight.rules).
        metadata: leadInSight(sight, l) ? metadata : maskedMetadata('lead', metadata),
      });
    }

    // -- Venio deals, and the photos kept on this agency's leads (owner, 2026-11-17) --
    //
    // Both are read here rather than in the big Promise.all above: they depend on the agency's
    // code and on its leads' ids. Each is best-effort - a history page must not fail because one
    // of thirteen sources could not be read - but a failure is LOGGED, since a source swallowed
    // in silence looks exactly like an agency with nothing in it.
    const venioDeals = await this.prisma.venioDeal.findMany({
      // By id, and by code as well: `agencyId` is resolved from the code at sync time and is
      // empty for a deal synced before its agency existed here.
      where: { OR: [{ agencyId }, ...(agency?.code ? [{ agencyCode: agency.code }] : [])] },
      orderBy: { createdAt: 'desc' }, take: 200,
    }).catch((e) => { this.logger.warn(`timeline(${agencyId}): venio deals unreadable: ${(e as Error).message}`); return []; });
    for (const d of venioDeals) events.push(venioDealEvent(d) as TimelineEvent);

    // Every lead of this agency, not only the fifty newest shown as entries above: a photo belongs
    // on the history however old the lead it was taken for.
    const agencyLeads = await this.prisma.customerLead.findMany({
      where: { agencyId }, select: { id: true, name: true, ownerIds: true, closerIds: true, teamId: true, agencyId: true }, take: 2000,
    }).catch(() => [] as { id: string; name: string; ownerIds: string[]; closerIds: string[]; teamId: string | null; agencyId: string | null }[]);
    // Only the photos of customers this viewer may see: a photo is the customer's own record
    // (timeline-sight.rules), and the page could not open another seller's anyway.
    const photoLeadIds = agencyLeads.filter((l) => leadInSight(sight, l)).map((l) => l.id);
    if (photoLeadIds.length) {
      const photoRows = await this.prisma.customerRecord.findMany({
        where: { kind: 'photo', customerLeadId: { in: photoLeadIds } },
        select: { id: true, customerLeadId: true, createdAt: true, data: true },
        orderBy: { createdAt: 'desc' }, take: 600,
      }).catch((e) => { this.logger.warn(`timeline(${agencyId}): lead photos unreadable: ${(e as Error).message}`); return []; });
      const names = new Map(agencyLeads.map((l) => [l.id, l.name]));
      for (const ev of leadPhotoEvents(photoRows, names)) events.push(ev as TimelineEvent);
    }

    // -- What the sellers did and wrote around this agency (manager, 2026-12-12) --
    //
    // "All seller activities under each agency need to show in the agency activities": the notes and
    // conversations on its customers (a deal's "Last report"), the follow-ups on its deals, phone
    // calls, the notes on the agency itself and the Matrix ticks' own words - none of which the
    // history read (timeline-activity.rules). A customer is the agency's when the lead is registered
    // to it OR one of the customer's deals is with it: Khun Pallavi's note was on a lead of the deal.
    // Each source is best-effort and logged, like the two above.
    //
    // Customer sight (owner, 2026-12-10; common/customer-sight.ts): opening an agency does NOT open
    // its customers. What is tied to a customer - their notes, a call about them, a follow-up on their
    // deal - is shown only for a customer the viewer may see (their own, their team's as its leader,
    // or one of a deal they are on), or on a deal they are on. Company viewers see all of it. What is
    // tied to the agency alone - its notes, the Matrix, a call with no customer - is the agency's.
    const soft = <T>(what: string) => (e: unknown): T[] => {
      this.logger.warn(`timeline(${agencyId}): ${what} unreadable: ${(e as Error).message}`);
      return [];
    };
    const deals = await this.prisma.booking.findMany({
      where: { agencyId, deletedAt: null },
      select: { id: true, leadId: true, customerName: true, projectName: true, unit: true, saleId: true, closerId: true, createdById: true },
      orderBy: { createdAt: 'desc' }, take: 2000,
    }).catch(soft<DealRef & { saleId: string | null; closerId: string | null; createdById: string | null }>('deals'));
    const agencyLeadIds = new Set(agencyLeads.map((l) => l.id));
    const leadNames = new Map(agencyLeads.map((l) => [l.id, l.name]));
    const dealOfLead = new Map<string, DealRef>();
    for (const d of deals) if (d.leadId && !dealOfLead.has(d.leadId)) dealOfLead.set(d.leadId, d);
    const dealLeadIds = [...dealOfLead.keys()].filter((id) => !agencyLeadIds.has(id));
    const customerIds = [...agencyLeadIds, ...dealLeadIds];
    // The customers among them this viewer may see; read once, unreadable = none (the safe answer).
    const seenIds = sight.all || !customerIds.length ? customerIds : (await this.prisma.customerLead.findMany({
      where: { id: { in: customerIds } }, select: { id: true, ownerIds: true, closerIds: true, teamId: true, agencyId: true },
    }).catch(soft<{ id: string; ownerIds: string[]; closerIds: string[]; teamId: string | null; agencyId: string | null }>('customer sight')))
      .filter((l) => leadInSight(sight, l)).map((l) => l.id);
    const seen = new Set(seenIds);
    const dealsSeen = deals.filter((d) => dealInSight(sight, d, seen));
    const [customerNotes, phoneCalls, agencyNotes, dealFollowUps, pastMarks, aheadMarks, dealLeads] = await Promise.all([
      seenIds.length
        ? this.prisma.customerRecord.findMany({
          where: { kind: { in: ['conversation', 'note'] }, customerLeadId: { in: seenIds } },
          select: { id: true, customerLeadId: true, kind: true, data: true, createdById: true, createdAt: true },
          orderBy: { createdAt: 'desc' }, take: TIMELINE_CAPS.customerReports,
        }).catch(soft<CustomerNoteRow>('customer notes'))
        : Promise.resolve([] as CustomerNoteRow[]),
      this.prisma.callHistory.findMany({
        // a company viewer: every call with the agency or its customers; anybody else: the agency's
        // calls about no customer, and the calls about the customers they may see
        where: sight.all
          ? { OR: [{ agencyId }, ...(customerIds.length ? [{ leadId: { in: customerIds } }] : [])] }
          : { OR: [{ agencyId, leadId: null }, ...(seenIds.length ? [{ leadId: { in: seenIds } }] : [])] },
        select: {
          id: true, leadId: true, employeeId: true, createdById: true, direction: true, status: true, startedAt: true, createdAt: true,
          durationSec: true, summary: true, followUp: true, contactName: true,
        },
        orderBy: { createdAt: 'desc' }, take: TIMELINE_CAPS.phoneCalls,
      }).catch(soft<PhoneCallRow>('phone calls')),
      this.prisma.agencyNote.findMany({
        where: { agencyId }, orderBy: { createdAt: 'desc' }, take: TIMELINE_CAPS.agencyNotes,
      }).catch(soft<AgencyNoteRow>('agency notes')),
      dealsSeen.length
        ? this.prisma.dealFollowUp.findMany({
          where: { bookingId: { in: dealsSeen.map((d) => d.id) } }, orderBy: { createdAt: 'desc' }, take: TIMELINE_CAPS.dealFollowUps,
        }).catch(soft<DealFollowUpRow>('deal follow-ups'))
        : Promise.resolve([] as DealFollowUpRow[]),
      // ticks up to today and after it apart, like the plans
      this.prisma.agencyActivityMark.findMany({
        where: { agencyId, date: { lte: endOfToday } }, orderBy: { date: 'desc' }, take: TIMELINE_CAPS.matrixMarks,
      }).catch(soft<MatrixMarkRow>('matrix ticks')),
      this.prisma.agencyActivityMark.findMany({
        where: { agencyId, date: { gt: endOfToday } }, orderBy: { date: 'asc' }, take: TIMELINE_CAPS.upcomingPlans,
      }).catch(soft<MatrixMarkRow>('matrix ticks ahead')),
      dealLeadIds.length
        ? this.prisma.customerLead.findMany({ where: { id: { in: dealLeadIds } }, select: { id: true, name: true } })
          .catch(soft<{ id: string; name: string }>('deal customers'))
        : Promise.resolve([] as { id: string; name: string }[]),
    ]);
    for (const l of dealLeads) leadNames.set(l.id, l.name);
    const marks = uniqueById(pastMarks, aheadMarks);
    // Who did it, named once for all of them: logins by user id, staff by employee id.
    const userIds = [...new Set([
      ...customerNotes.map((r) => r.createdById), ...phoneCalls.map((c) => c.createdById),
      ...agencyNotes.map((n) => n.createdById), ...dealFollowUps.map((f) => f.byId),
    ].filter((x): x is string => !!x))];
    const employeeIds = [...new Set([...phoneCalls.map((c) => c.employeeId), ...marks.map((m) => m.employeeId)].filter((x): x is string => !!x))];
    const [users, staff] = await Promise.all([
      userIds.length
        ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }).catch(soft<PersonRef>('people'))
        : Promise.resolve([] as PersonRef[]),
      employeeIds.length
        ? this.prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, name: true, userId: true } }).catch(soft<PersonRef>('staff'))
        : Promise.resolve([] as PersonRef[]),
    ]);
    const people: People = { users: new Map(users.map((u) => [u.id, u])), employees: new Map(staff.map((e) => [e.id, e])) };
    const sellerEvents = [
      ...customerReportEvents(customerNotes, { agencyLeadIds, leadNames, dealOfLead, people }),
      ...phoneCallEvents(phoneCalls, { leadNames, people }),
      ...agencyNoteEvents(agencyNotes, people),
      ...dealFollowUpEvents(dealFollowUps, { deals: new Map(deals.map((d) => [d.id, d])), people }),
    ];
    for (const ev of sellerEvents) events.push(ev as TimelineEvent);
    const markById = new Map(marks.map((m) => [m.id, m]));
    for (const ev of matrixMarkEvents(marks, people)) {
      const m = markById.get(String(ev.metadata?.markId));
      const ahead = !!m && isUpcoming(calendarDayOf(m.date), today, markState(m.status));
      events.push({ ...(ev as TimelineEvent), ...(ahead ? { upcoming: true } : {}) });
    }
    // An added note is on the history now, with its words: its bare "Updated" entry would say it twice.
    const notesShown = new Set(agencyNotes.map((n) => n.id));
    for (let i = events.length - 1; i >= 0; i--) {
      const noteId = events[i].type === 'updated' ? events[i].metadata?.noteId : null;
      if (noteId && notesShown.has(String(noteId))) events.splice(i, 1);
    }

    /**
     * Where each entry came in and what was keyed in (owner, 2026-12-26: "in every activities
     * everywhere ... from which page"; timeline-facts.rules). Read from the metadata as it stands,
     * so another seller's customer, masked above, gives nothing back. respond.io is named unless it
     * is hidden.
     */
    const respondIo = !respondIoHidden();
    for (let i = 0; i < events.length; i++) events[i] = withTimelineDetails(events[i], respondIo);

    // ── Filters (date range / type / responsible) ──
    // Upcoming and the history go through the same filters; only the history is newest first.
    let out = events.filter((e) => !e.upcoming);
    let upcoming = events.filter((e) => e.upcoming);
    const keep = (test: (e: TimelineEvent) => boolean) => { out = out.filter(test); upcoming = upcoming.filter(test); };
    // Bangkok days (owner, 2026-11-19). Most events are timestamps; the date-only ones (a plan's or
    // an appointment's day) sit at UTC midnight, which is inside the same Bangkok day, so one instant
    // range serves both. Read by the shared rule: a bad or backwards range is a 400, not an empty list.
    const asked = businessInstants(dayRangeFilter(filters?.from, filters?.to, 'The timeline date range'));
    if (asked?.gte) { const f = asked.gte.getTime(); keep((e) => new Date(e.date).getTime() >= f); }
    if (asked?.lt) { const t = asked.lt.getTime(); keep((e) => new Date(e.date).getTime() < t); }
    if (filters?.type) { const types = filters.type.split(',').filter(Boolean); if (types.length) keep((e) => types.includes(e.type)); }
    if (filters?.employeeId) {
      const emp = await this.prisma.employee.findUnique({ where: { id: filters.employeeId }, select: { name: true } }).catch(() => null);
      const name = emp?.name;
      if (name) keep((e) => e.actor === name);
    }

    /**
     * FR03 — narrow to one project.
     *
     * Only a few event kinds have a project at all: booking, appointment, office_visit, lead, and
     * (2026-12-12) a customer note or deal follow-up on one of the agency's deals. The others -
     * created, updated, assigned, visit, deposit, followup, task, conversation, phone calls, notes
     * on the agency, Matrix ticks - have no project dimension in the data, so asking for a
     * project legitimately removes them. That is not a bug, but it IS surprising: pick a project
     * and most of the timeline disappears.
     *
     * So the response says how many events there were before the project narrowed them, and the
     * screen says which kinds it can apply to. A filter that silently empties a page teaches
     * people the page is broken.
     */
    const beforeProject = out.length;
    // Built BEFORE the filter runs, or choosing a project would empty the picker that chose it.
    const projectsOnTimeline = [...new Set(
      [...out, ...upcoming].map((e) => String(e.metadata?.project ?? '').trim()).filter(Boolean),
    )].sort();
    if (filters?.project) {
      const want = filters.project.trim().toLowerCase();
      out = out.filter((e) => String(e.metadata?.project ?? '').trim().toLowerCase() === want);
      upcoming = upcoming.filter((e) => String(e.metadata?.project ?? '').trim().toLowerCase() === want);
    }

    out.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    upcoming.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    return {
      agencyId,
      agencyName: agency.name,
      /** What happened, newest first. */
      events: out,
      /** Plans, appointments and Matrix ticks that have not happened yet, soonest first (timeline-activity.rules). */
      upcoming,
      /** Events before the project filter, so the screen can say "N of M". */
      totalBeforeProject: beforeProject,
      /** Every project on this agency's timeline, for the picker. Unaffected by the filter. */
      projects: projectsOnTimeline,
      /**
       * What the Venio entries cover and what they cannot. Sent with every answer, so a history
       * with no Venio photos or chats is not read as an agency that had none.
       */
      venioBasis: VENIO_TIMELINE_BASIS,
    };
  }

  // ── Bulk Import (Venio CRM / Excel) ──────────────────────────────────────
  async bulkImport(rows: any[], actorId?: string): Promise<{ created: number; updated: number; skipped: number; errors: string[] }> {
    const res = await this.bulkImportRows(rows);
    this.audited(actorId, 'update', undefined, { via: 'bulk_import', rows: rows.length, created: res.created, updated: res.updated, skipped: res.skipped, errors: res.errors.length });
    return res;
  }

  private async bulkImportRows(rows: any[]): Promise<{ created: number; updated: number; skipped: number; errors: string[] }> {
    let created = 0, updated = 0, skipped = 0;
    const errors: string[] = [];

    for (const row of rows) {
      const code = String(row.code || '').trim();
      if (!code) { skipped++; continue; }
      const name = String(row.name || '').trim();
      if (!name || name === '-' || name === '- -') { skipped++; continue; }

      try {
        const existing = await this.prisma.agency.findUnique({ where: { code } });
        const agencyScore = row.totalUnitsSold != null ? calcAgencyScore(Number(row.totalUnitsSold)) : row.agencyScore;

        const data: Prisma.AgencyCreateInput = {
          code,
          name,
          ...(row.status && { status: row.status }),
          ...(row.level && { level: row.level }),
          ...(row.tier && { tier: row.tier }),
          ...(row.pipelineStage && { pipelineStage: row.pipelineStage }),
          ...(row.phone && { phone: String(row.phone) }),
          ...(row.email && { email: String(row.email) }),
          ...(row.website && { website: String(row.website) }),
          ...(row.tiktok && { tiktok: String(row.tiktok) }),
          ...(row.ownerName && { ownerName: String(row.ownerName) }),
          ...(row.type && { type: String(row.type) }),
          ...(row.classification && { classification: String(row.classification) }),
          ...(row.gradeQuality && { gradeQuality: String(row.gradeQuality) }),
          ...(row.gradeRelationship && { gradeRelationship: String(row.gradeRelationship) }),
          ...(row.source && { source: String(row.source) }),
          ...(row.tags && { tags: String(row.tags) }),
          ...(row.remark && { remark: String(row.remark) }),
          ...(row.province && { province: String(row.province) }),
          ...(row.zone && { zone: String(row.zone) }),
          ...(row.address && { address: String(row.address) }),
          ...(row.latitude != null && { latitude: Number(row.latitude) }),
          ...(row.longitude != null && { longitude: Number(row.longitude) }),
          ...(row.geocodeSource && { geocodeSource: String(row.geocodeSource) }),
          ...(agencyScore && { agencyScore }),
          ...(row.advertisesOurProjects != null && { advertisesOurProjects: Boolean(row.advertisesOurProjects) }),
          ...(row.sellsOurProjects != null && { sellsOurProjects: Boolean(row.sellsOurProjects) }),
        };

        if (existing) {
          const { code: _c, ...updateData } = data as any;
          await this.prisma.agency.update({ where: { code }, data: updateData });
          updated++;
        } else {
          const made = await this.prisma.agency.create({ data });
          created++;
          // Only the rows this upload CREATED. An updated row is an agency the company already
          // had, and re-uploading a spreadsheet must not open an onboarding for each of them.
          await this.onboardingAuto?.autoStart(made.id).catch((e) =>
            this.logger.warn(`onboarding autoStart(${made.id}) after upload failed: ${(e as Error).message}`),
          );
        }
      } catch (e: any) {
        errors.push(`${code}: ${e.message}`);
        if (errors.length >= 20) break;
      }
    }

    return { created, updated, skipped, errors };
  }

  // เติมพิกัดอัตโนมัติให้ agency ที่ยังไม่มี ผ่าน Google Geocoding API
  // ── ดึงพิกัดจากลิงก์ Google Maps (รองรับลิงก์ย่อที่ต้อง follow redirect) ──────
  private static extractLatLng(text: string): { lat: number; lng: number } | null {
    const pats = [
      /@(-?\d{1,2}\.\d+),(-?\d{2,3}\.\d+)/,
      /!3d(-?\d{1,2}\.\d+)!4d(-?\d{2,3}\.\d+)/,
      /[?&](?:q|ll|sll|daddr|destination|center)=(-?\d{1,2}\.\d+),\s*(-?\d{2,3}\.\d+)/,
      /(-?\d{1,2}\.\d{4,}),\s*(-?\d{2,3}\.\d{4,})/,
    ];
    for (const p of pats) {
      const m = text.match(p);
      if (m) {
        const lat = Number(m[1]);
        const lng = Number(m[2]);
        if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng };
      }
    }
    return null;
  }

  async resolveMapLink(url: string): Promise<{ latitude: number; longitude: number }> {
    const raw = (url || '').trim();
    if (!raw) throw new BadRequestException('Please paste a Google Maps link');
    // 1) ลองอ่านจากลิงก์ตรง ๆ ก่อน
    let hit = AgencyService.extractLatLng(raw);
    // 2) ถ้าไม่เจอ (เช่นลิงก์ย่อ) → follow redirect เอา URL ปลายทาง + body มาอ่าน
    if (!hit) {
      try {
        const res = await fetch(raw, {
          redirect: 'follow',
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AgencyCareBot/1.0)' },
        });
        hit = AgencyService.extractLatLng(res.url || '');
        if (!hit) {
          const body = await res.text();
          hit = AgencyService.extractLatLng(body);
        }
      } catch (e) {
        throw new BadRequestException('Failed to open the link — check that it is a valid Google Maps link');
      }
    }
    if (!hit) throw new BadRequestException('No coordinates found in this link — try the full Google Maps link (with @lat,long)');
    return { latitude: hit.lat, longitude: hit.lng };
  }

  async geocodeMissing(limit = 50, actorId?: string) {
    const res = await this.geocodeMissingRows(limit);
    this.audited(actorId, 'update', undefined, { via: 'auto_geocode', changes: ['latitude', 'longitude'], processed: res.processed, found: res.found, failed: res.failed });
    return res;
  }

  private async geocodeMissingRows(limit: number) {
    const key = this.config.get<string>('GOOGLE_MAPS_API_KEY');
    if (!key) {
      throw new BadRequestException('GOOGLE_MAPS_API_KEY is not set in .env');
    }
    // Three fields build the address and one updates the row; a `select` says so, where reading
    // every column to geocode a name does not.
    const targets = await this.prisma.agency.findMany({
      where: { latitude: null },
      take: limit,
      orderBy: { code: 'asc' },
      select: { id: true, name: true, zone: true },
    });

    let found = 0;
    const failedNames: string[] = [];
    for (const a of targets) {
      const address = encodeURIComponent(`${a.name} ${a.zone ?? 'Pattaya'} Thailand`);
      const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${address}&region=th&language=th&key=${key}`;
      try {
        const res = await fetch(url);
        const data = (await res.json()) as {
          results?: { geometry?: { location?: { lat: number; lng: number } } }[];
        };
        const loc = data.results?.[0]?.geometry?.location;
        if (loc?.lat && loc?.lng) {
          await this.prisma.agency.update({
            where: { id: a.id },
            data: { latitude: loc.lat, longitude: loc.lng, geocodeSource: 'google' },
          });
          found++;
        } else {
          failedNames.push(a.name);
        }
      } catch {
        failedNames.push(a.name);
      }
      // กัน rate limit
      await new Promise((r) => setTimeout(r, 120));
    }

    const remaining = await this.prisma.agency.count({ where: { latitude: null } });
    return {
      processed: targets.length,
      found,
      failed: failedNames.length,
      failedNames: failedNames.slice(0, 20),
      remaining,
      note: 'Coordinates were found automatically (Google). Check them before using them for check-in.',
    };
  }

  // ─── Agency Approval Workflow ──────────────────────────────────────────────

  async submitForApproval(id: string, userId: string) {
    const agency = await this.prisma.agency.findUnique({ where: { id } });
    if (!agency) throw new Error('Agency not found');
    const updated = await this.prisma.agency.update({
      where: { id },
      data: { approvalStatus: AGENCY_AWAITING_APPROVAL },
    });
    this.auditRow({ userId, action: 'update', entity: 'agency', entityId: id,
      metadata: { changes: [`approvalStatus: ${agency.approvalStatus} → ${AGENCY_AWAITING_APPROVAL}`] } });
    return updated;
  }

  async approveAgency(id: string, userId: string) {
    const agency = await this.prisma.agency.findUnique({
      where: { id },
      include: {
        assignments: { where: { isActive: true }, include: { employee: true } },
        addedBy: { select: { id: true } },
      },
    });
    if (!agency) throw new NotFoundException('Agency not found');
    assertAwaitingDecision(agency);
    const updated = await this.prisma.agency.update({
      where: { id },
      data: { approvalStatus: 'approved', pipelineStage: 'onboarding' },
    });
    this.auditRow({ userId, action: 'approve', entity: 'agency', entityId: id,
      metadata: { changes: [`approvalStatus: ${agency.approvalStatus} → approved`, 'pipelineStage → onboarding'] } });

    // Approval is the moment a submitted agency enters, so this is where its onboarding starts.
    //
    // This used to raise four tasks inline - with an `agencyId` and no `onboardingId`, and
    // without creating the onboarding itself: four tasks about a record that did not exist, for
    // an agency that never appeared on the Onboarding page. The same four are raised by
    // `autoStart` now, linked to the onboarding, with the same owner rule (the assigned seller,
    // else whoever added the agency) - see agency-onboarding/onboarding-auto.rules.ts.
    await this.onboardingAuto?.autoStart(id, userId).catch((e) =>
      this.logger.warn(`onboarding autoStart(${id}) after approval failed: ${(e as Error).message}`),
    );

    // Phase 1: Welcome email + LINE greeting
    // The seller in charge is the agency's MAIN seller (owner, 2026-12-22), never a support manager.
    const assigneeEmployee = sellerRoles(agency.assignments).main?.employee ?? null;
    const assigneeName = assigneeEmployee?.name ?? 'Our team';
    await this.sendWelcomeEmail(
      { name: agency.name, email: agency.email, code: agency.code },
      assigneeName,
    );
    await this.sendFirstLineGreeting(agency.name, assigneeName, assigneeEmployee as any);

    return updated;
  }

  private async sendFirstLineGreeting(
    agencyName: string,
    assigneeName: string,
    assigneeEmployee: { lineUserId?: string | null } | null,
  ) {
    if (!assigneeEmployee?.lineUserId || !this.line.enabled) return;
    const text = [
      `🎉 New agency approved!`,
      ``,
      `🏢 ${agencyName}`,
      `👤 Seller in charge: ${assigneeName}`,
      ``,
      `📋 Next steps:`,
      `1. Invite them to the project LINE group`,
      `2. Send POSM / catalog within 3 days`,
      `3. Book an orientation within 1 week`,
      ``,
      `Onboarding tasks have been created automatically in /tasks`,
    ].join('\n');
    await this.line.pushTextFor('agency_onboarding_greeting', assigneeEmployee.lineUserId, text);
  }

  async rejectAgency(id: string, userId: string, reason?: string) {
    const agency = await this.prisma.agency.findUnique({ where: { id } });
    if (!agency) throw new NotFoundException('Agency not found');
    assertAwaitingDecision(agency);
    const updated = await this.prisma.agency.update({
      where: { id },
      data: { approvalStatus: 'draft' },
    });
    this.auditRow({ userId, action: 'update', entity: 'agency', entityId: id,
      metadata: { changes: [`approvalStatus: ${agency.approvalStatus} → draft`], reason } });
    return updated;
  }

  /** The approval queue - of the agencies in the caller's sight; a manager's is everybody's (2026-12-10). */
  async listByApprovalStatus(status: string, user?: RequestUser) {
    const scoped = await this.viewerScope(user);
    return this.prisma.agency.findMany({
      where: { approvalStatus: status, ...(scoped ? { AND: [scoped] } : {}) },
      select: { id: true, code: true, name: true, zone: true, approvalStatus: true,
        createdAt: true, addedBy: { select: { name: true, code: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  // ─── Commission / Bonus ─────────────────────────────────────────────────────

  async listCommissions(agencyId: string, user?: RequestUser) {
    await this.assertAgencyAccess(agencyId, user);
    return this.prisma.agencyCommission.findMany({
      where: { agencyId },
      orderBy: { periodDate: 'desc' },
    });
  }

  async addCommission(
    agencyId: string,
    data: { type: string; amount: number; periodDate: string; description?: string },
    userId: string,
  ) {
    const row = await this.prisma.agencyCommission.create({
      data: {
        agencyId,
        type: data.type,
        amount: data.amount,
        periodDate: new Date(data.periodDate),
        description: data.description,
        recordedById: userId,
      },
    });
    this.audited(userId, 'update', agencyId, {
      note: `recorded ${data.type} ${data.amount} for ${String(data.periodDate).slice(0, 10)}`, commissionId: row?.id,
    });
    return row;
  }

  async deleteCommission(agencyId: string, commissionId: string, actorId?: string) {
    const row = await this.prisma.agencyCommission.delete({
      where: { id: commissionId, agencyId },
    });
    this.audited(actorId, 'update', agencyId, {
      note: `deleted ${row?.type ?? 'commission'} ${row?.amount ?? ''}`.trim(), commissionId,
    });
    return row;
  }

  // ── Stop/Resume Automation ────────────────────────────────────────────────
  async toggleAutomation(id: string, actorId?: string) {
    const agency = await this.prisma.agency.findUnique({ where: { id }, select: { automationPaused: true, name: true } });
    if (!agency) throw new NotFoundException('Agency not found');
    const next = !agency.automationPaused;
    await this.prisma.agency.update({ where: { id }, data: { automationPaused: next } });
    this.audited(actorId, 'update', id, {
      name: agency.name, changes: ['automationPaused'],
      before: { automationPaused: agency.automationPaused }, after: { automationPaused: next },
    });
    return { id, automationPaused: next, message: next ? `Automation paused for ${agency.name}` : `Automation enabled for ${agency.name}` };
  }

  // สร้างโค้ดผูก LINE (agency ส่งโค้ดให้ bot → webhook ผูก lineUserId)
  async generateLineBindCode(id: string, actorId?: string) {
    const agency = await this.prisma.agency.findUnique({ where: { id }, select: { id: true, name: true, lineUserId: true } });
    if (!agency) throw new NotFoundException('Agency not found');
    // โค้ด AG-XXXXXX (ตัดตัวที่สับสน 0/O/1/I ออก)
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = 'AG-';
    for (let i = 0; i < 6; i++) code += alphabet[Math.floor(Math.random() * alphabet.length)];
    await this.prisma.agency.update({ where: { id }, data: { lineBindCode: code } });
    // That a code was issued, never the code itself (it binds a LINE account to the agency).
    this.audited(actorId, 'update', id, { name: agency.name, changes: ['lineBindCode'], note: 'issued a LINE link code' });
    const botId = process.env.LINE_BOT_BASIC_ID ?? '';
    return {
      code,
      alreadyLinked: !!agency.lineUserId,
      instructions: `1) Add our LINE Official Account${botId ? ` (${botId})` : ''}\n2) Send this code in the chat: ${code}`,
    };
  }

  async unlinkLine(id: string, actorId?: string) {
    const before = await this.prisma.agency.findUnique({ where: { id }, select: { lineUserId: true } });
    await this.prisma.agency.update({ where: { id }, data: { lineUserId: null, lineBindCode: null } });
    this.audited(actorId, 'update', id, { changes: ['lineUserId'], note: 'unlinked LINE' });
    await this.richMenu.refreshFor(before?.lineUserId); // back to the default menu
    return { id, unlinked: true };
  }

  // ── Send Welcome Email (called from approveAgency) ────────────────────────
  async sendWelcomeEmail(agency: { name: string; email: string | null; code: string }, assigneeName: string) {
    if (!agency.email) return false;
    const appUrl = process.env.APP_URL ?? 'https://agency.chaithanin.com';
    const html = `
<h2>Welcome to the Chaithanin Agency Network!</h2>
<p>Dear ${agency.name} team,</p>
<p>Welcome to Chaithanin! Your Agency Partner application has been approved.</p>
<h3>Login details</h3>
<ul>
  <li><b>Agency code:</b> ${agency.code}</li>
  <li><b>Price List & quote request link:</b> <a href="${appUrl}/products">${appUrl}/products</a></li>
</ul>
<h3>Next steps</h3>
<ol>
  <li>Download the catalog and project information from the link above</li>
  <li>Our Seller team will contact you to schedule an Orientation within 7 days</li>
  <li>Receive marketing materials (POSM) and start referring customers</li>
</ol>
<p>For questions, contact your Seller: <b>${assigneeName}</b></p>
<p>Thank you for being part of the Chaithanin family 🙏</p>`;
    return this.notif.sendEmailFor('agency_welcome_email', agency.email, `Welcome ${agency.name} to the Chaithanin Agency Network!`, html);
  }

  /**
   * Agency Performance — deals introduced per agency, per year.
   *
   * The three decisions behind the numbers live in `agency-performance.rules.ts`; this method is
   * only the query that feeds them.
   *
   * Aggregated in the DATABASE, not in Node. Fetching one row per deal and counting here would
   * work today and quietly stop working as the history grows — and this report exists precisely to
   * read years of history. One grouped scan returns at most (agencies x years) rows.
   *
   * No `dataScope` filter, deliberately: legacy Venio deals are most of 2023 and 2024.
   * `deleted_at IS NULL` is NOT optional — a deleted deal must not count for anybody.
   */
  async performance(years?: string, project?: string, q?: string, sold?: string, sellerId?: string, sellerRole?: string) {
    /**
     * Years are filtered in the RULES, not in this query, on purpose.
     *
     * The picker has to keep offering a year the current view has hidden, and it can only know
     * which years exist if something has seen them all. The full aggregate is at most
     * (agencies x years) rows — a few thousand — so one unfiltered scan is cheaper than the
     * second query it would take to list the years separately, and the two can never disagree.
     */
    const selected = (years ?? '')
      .split(',')
      .map((y) => Number.parseInt(y.trim(), 10))
      .filter((y) => Number.isInteger(y) && y >= 1900 && y <= 2999);

    /**
     * `booking_date`, falling back to the Venio mirror's expected close date.
     *
     * The owner asked on 2026-11-09 why the earlier years were empty. The reason is in the import,
     * not in this report: the Venio branch of `deals.service.importFromVenio` writes a booking with
     * the stage, the value and the seller and **no `booking_date` at all**, while the excel import
     * sets it from the sheet's "Deal Date". So Venio-imported history has no deal date anywhere in
     * this database and nothing could place it in a year.
     *
     * `venio_deals.expected_close_date` is the only date left for those rows. It is a PROXY — the
     * day the deal was expected to close, not the day it was made — so the rows that rely on it
     * are counted separately and the page says so. A proxy presented as a fact is the failure this
     * whole report was written to avoid.
     *
     * The real fix is to re-import with a deal date; this makes the history visible meanwhile.
     *
     * ── Nothing dated in the future becomes a column ────────────────────────
     *
     * The owner saw a **2027** column holding one deal on 2026-11-09. A performance report covers
     * work that has happened; a future year is either a typo in a booking date or, more often, the
     * expected close date of a deal that is still OPEN — which says when somebody hopes it will
     * close and nothing at all about when it was introduced. Either way it invents a year.
     *
     * Cut off at today in Bangkok rather than the database's own idea of today, which is UTC and
     * would move the boundary by seven hours. Counted as `future` and reported, not dropped.
     */
    const today = bangkokToday();
    const projectSql = performanceProjectSql(project);
    const role = performanceSellerRole(sellerRole);
    const { seller, rest } = await this.performanceSeller(sellerId, q);
    q = rest;
    // every query below takes the seller with the search, so all the figures count the same deals
    const searchSql = Prisma.sql`${performanceSearchSql(q)} ${performanceSellerSql(seller, role)}`;
    const [rows, counts] = await Promise.all([
      this.prisma.$queryRaw<Array<{ agencyId: string | null; agencyName: string | null; year: number; deals: bigint }>>`
        SELECT b.agency_id                                                            AS "agencyId",
               a.name                                                                 AS "agencyName",
               EXTRACT(YEAR FROM COALESCE(b.booking_date, vd.expected_close_date))::int AS "year",
               COUNT(*)                                                               AS "deals"
          FROM bookings b
          LEFT JOIN agencies a ON a.id = b.agency_id
          LEFT JOIN venio_deals vd ON vd.deal_no = b.venio_deal_no
          LEFT JOIN projects p ON p.id = b.project_id
         WHERE b.deleted_at IS NULL
           AND COALESCE(b.booking_date, vd.expected_close_date) IS NOT NULL
           AND COALESCE(b.booking_date, vd.expected_close_date)::date <= ${today}::date
           ${projectSql}
           ${searchSql}
      GROUP BY b.agency_id, a.name, EXTRACT(YEAR FROM COALESCE(b.booking_date, vd.expected_close_date))
      `,
      // All three in one pass over the same rows, so they cannot disagree with the table above.
      // `byProxy` and `future` deliberately overlap: an open deal counts in both, because both
      // facts are true of it and each note answers a different question.
      this.prisma.$queryRaw<Array<{ undated: bigint; byProxy: bigint; future: bigint }>>`
        SELECT COUNT(*) FILTER (
                 WHERE b.booking_date IS NULL AND vd.expected_close_date IS NULL
               ) AS "undated",
               COUNT(*) FILTER (
                 WHERE b.booking_date IS NULL
                   AND vd.expected_close_date IS NOT NULL
                   AND vd.expected_close_date::date <= ${today}::date
               ) AS "byProxy",
               COUNT(*) FILTER (
                 WHERE COALESCE(b.booking_date, vd.expected_close_date)::date > ${today}::date
               ) AS "future"
          FROM bookings b
          LEFT JOIN agencies a ON a.id = b.agency_id
          LEFT JOIN venio_deals vd ON vd.deal_no = b.venio_deal_no
          LEFT JOIN projects p ON p.id = b.project_id
         WHERE b.deleted_at IS NULL
           ${projectSql}
           ${searchSql}
      `,
    ]);
    const table = buildPerformanceTable(
      rows.map((r) => ({ ...r, deals: Number(r.deals) })),
      Number(counts[0]?.undated ?? 0),
      selected,
      Number(counts[0]?.byProxy ?? 0),
      Number(counts[0]?.future ?? 0),
    );

    /**
     * Beside the deals introduced (owner, 2026-11-26): how many UNITS each agency SOLD — a deal in a
     * won stage — in the years shown, and the sellers who look after the agency. Same rows, same
     * date rule, same project filter as the table, so "sold" is always a part of "introduced".
     */
    const shown = table.years;
    const wonKeys = (await this.prisma.dealStage.findMany({ where: { isWon: true }, select: { key: true } })).map((k) => k.key);
    const [won, assignments, projects] = await Promise.all([
      wonKeys.length && shown.length
        ? this.prisma.$queryRaw<Array<{ agencyId: string | null; deals: bigint; units: bigint }>>`
            SELECT b.agency_id AS "agencyId", COUNT(*) AS "deals", COALESCE(SUM(GREATEST(b.unit_count, 1)), 0) AS "units"
              FROM bookings b
              LEFT JOIN agencies a ON a.id = b.agency_id
              LEFT JOIN venio_deals vd ON vd.deal_no = b.venio_deal_no
              LEFT JOIN projects p ON p.id = b.project_id
             WHERE b.deleted_at IS NULL
               AND b.status IN (${Prisma.join(wonKeys)})
               AND EXTRACT(YEAR FROM COALESCE(b.booking_date, vd.expected_close_date))::int IN (${Prisma.join(shown)})
               AND COALESCE(b.booking_date, vd.expected_close_date)::date <= ${today}::date
               ${projectSql}
               ${searchSql}
          GROUP BY b.agency_id`
        : Promise.resolve([] as Array<{ agencyId: string | null; deals: bigint; units: bigint }>),
      this.prisma.agencyAssignment.findMany({
        where: { isActive: true },
        select: { agencyId: true, employee: { select: { id: true, name: true } } },
      }),
      this.prisma.$queryRaw<Array<{ name: string }>>`
        SELECT DISTINCT COALESCE(p.name, b.project_name) AS name
          FROM bookings b
          LEFT JOIN projects p ON p.id = b.project_id
         WHERE b.deleted_at IS NULL AND COALESCE(p.name, b.project_name) IS NOT NULL AND COALESCE(p.name, b.project_name) <> ''
      ORDER BY 1`,
    ]);
    const wonBy = new Map(won.map((w) => [w.agencyId ?? '', { deals: Number(w.deals), units: Number(w.units) }]));
    const sellersBy = new Map<string, string[]>();
    /**
     * The same sellers with their EMPLOYEE ids (owner, 2026-11-30: "assign a task to the seller or
     * manager to contact this agency"). `Task.assignedToId` is an employee id, so this is the id the
     * task dialog pre-selects - never a user id.
     */
    const sellerEmployeesBy = new Map<string, Array<{ id: string; name: string }>>();
    for (const a of assignments) {
      const name = a.employee?.name?.trim();
      if (!name) continue;
      const list = sellersBy.get(a.agencyId) ?? [];
      if (!list.includes(name)) list.push(name);
      sellersBy.set(a.agencyId, list);
      const emps = sellerEmployeesBy.get(a.agencyId) ?? [];
      if (a.employee?.id && !emps.some((x) => x.id === a.employee.id)) emps.push({ id: a.employee.id, name });
      sellerEmployeesBy.set(a.agencyId, emps);
    }

    /**
     * `?sold=none` (2026-12-03): only the agencies that introduced deals in this selection and won
     * none of them. What that means, and why an agency with an undated won deal is left out rather
     * than listed, is in agency-performance.rules.ts (`agenciesWithoutSales`).
     *
     * Applied here, to the server's own table, so the Grand Total row is the total of the rows that
     * are listed. The extra query runs only when the filter is on: the won deals the table could NOT
     * count - no date at all, or a date after today - by agency, under the same project and search.
     */
    const soldFilter = performanceSoldFilter(sold);
    let view = table;
    let soldUncountedLeftOut = 0;
    if (soldFilter === 'none') {
      const uncounted = wonKeys.length
        ? await this.prisma.$queryRaw<Array<{ agencyId: string }>>`
            SELECT DISTINCT b.agency_id AS "agencyId"
              FROM bookings b
              LEFT JOIN agencies a ON a.id = b.agency_id
              LEFT JOIN venio_deals vd ON vd.deal_no = b.venio_deal_no
              LEFT JOIN projects p ON p.id = b.project_id
             WHERE b.deleted_at IS NULL
               AND b.agency_id IS NOT NULL
               AND b.status IN (${Prisma.join(wonKeys)})
               AND (COALESCE(b.booking_date, vd.expected_close_date) IS NULL
                    OR COALESCE(b.booking_date, vd.expected_close_date)::date > ${today}::date)
               ${projectSql}
               ${searchSql}`
        : [];
      const filtered = agenciesWithoutSales(
        table,
        new Set(won.filter((w) => w.agencyId && Number(w.deals) > 0).map((w) => w.agencyId as string)),
        new Set(uncounted.map((u) => u.agencyId)),
      );
      view = filtered.table;
      soldUncountedLeftOut = filtered.leftOut;
    }

    return {
      ...view,
      project: (project ?? '').trim() || null,
      /** The search as applied - the words, so the page can say what it is showing. */
      q: performanceSearchWords(q).join(' ') || null,
      /** The salesperson the figures are narrowed to (picked, or the name typed in the search). */
      seller: seller ? { employeeId: seller.employeeId, name: seller.name } : null,
      /** Their deals as the seller, the closer or both (2026-12-15, #41); 'seller' when nobody is picked. */
      sellerRole: role,
      /** The sold filter as applied, and how many agencies it left out for an uncountable won deal. */
      soldFilter,
      soldUncountedLeftOut,
      /** How many agencies are listed - the row for deals with no agency is not one (2026-12-03). */
      agencyCount: view.agencies.filter((a) => a.agencyId).length,
      // Summed from the full grouped aggregate, never from rows a page might cap. Under `sold=none`
      // every row listed has sold nothing, so the total of the rows listed is nothing.
      soldTotal: soldFilter === 'none'
        ? { deals: 0, units: 0 }
        : won.reduce((t, w) => ({ deals: t.deals + Number(w.deals), units: t.units + Number(w.units) }), { deals: 0, units: 0 }),
      projects: projects.map((x) => x.name),
      agencies: view.agencies.map((a) => ({
        ...a,
        sold: wonBy.get(a.agencyId ?? '') ?? { deals: 0, units: 0 },
        sellers: a.agencyId ? sellersBy.get(a.agencyId) ?? [] : [],
        sellerEmployees: a.agencyId ? sellerEmployeesBy.get(a.agencyId) ?? [] : [],
      })),
    };
  }

  /**
   * Agency performance per seller (owner, 2026-12-15, #30). Each active seller's row is the report
   * itself narrowed to them - `performance()` with their `sellerId`, the same queries and the same
   * rule of who sold a deal (`performanceSellerSql`) - so a row here and the report filtered to that
   * seller can never show two numbers. Asked a few sellers at a time; the year columns are the whole
   * report's, so every row has the same ones.
   *
   * A deal two people sold is in both rows, and a deal with nobody's name is in none: the rows do not
   * add up to the report's Grand Total, and the page says so.
   */
  async performanceBySeller(years?: string, project?: string) {
    const whole = await this.performance(years, project);
    const columns = whole.years.length ? whole.years.join(',') : years;
    const sellers = await this.prisma.employee.findMany({
      where: { isActive: true, position: { in: [...SELLING_POSITIONS] as never } },
      select: { id: true, name: true, code: true, position: true, team: { select: { name: true } } },
      orderBy: { name: 'asc' },
    });
    const rows: Array<{
      employeeId: string; name: string; code: string; position: string; team: string | null;
      agencies: number; byYear: Record<number, number>; total: number; sold: { deals: number; units: number };
    }> = [];
    for (let i = 0; i < sellers.length; i += PERFORMANCE_SELLERS_AT_ONCE) {
      const batch = sellers.slice(i, i + PERFORMANCE_SELLERS_AT_ONCE);
      rows.push(...await Promise.all(batch.map(async (e) => {
        const p = await this.performance(columns, project, undefined, undefined, e.id);
        return {
          employeeId: e.id, name: e.name, code: e.code, position: String(e.position), team: e.team?.name ?? null,
          agencies: p.agencyCount, byYear: p.grandTotal.byYear, total: p.grandTotal.total, sold: p.soldTotal,
        };
      })));
    }
    const shown = rows.filter((r) => r.total > 0 || r.sold.deals > 0)
      .sort((a, b) => b.total - a.total || b.sold.units - a.sold.units || a.name.localeCompare(b.name));
    return {
      years: whole.years, availableYears: whole.availableYears, projects: whole.projects,
      project: whole.project, grandTotal: whole.grandTotal, soldTotal: whole.soldTotal,
      sellers: shown, sellersWithNone: rows.length - shown.length,
    };
  }

  /**
   * Who the performance figures are narrowed to. An explicit `sellerId` (Employee or User id) wins.
   * Otherwise a search that is exactly one active salesperson's name - "harry", or "Harry" for
   * "Harry Smith" - is read as that person and taken out of the text search, because typing a
   * seller's name is how the owner asks for their figures. A name two people share stays text.
   */
  private async performanceSeller(sellerId?: string, q?: string): Promise<{ seller: PerformanceSeller | null; rest: string | undefined }> {
    if (sellerId) {
      const e = await this.prisma.employee.findFirst({
        where: { OR: [{ id: sellerId }, { userId: sellerId }] }, select: { id: true, userId: true, name: true },
      });
      if (!e) throw new BadRequestException('That salesperson is not on the staff list');
      return { seller: { employeeId: e.id, userId: e.userId, name: e.name }, rest: q };
    }
    const typed = (q ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!typed) return { seller: null, rest: q };
    const first = typed.split(' ')[0];
    const candidates = await this.prisma.employee.findMany({
      where: { isActive: true, name: { contains: first, mode: 'insensitive' } },
      select: { id: true, userId: true, name: true },
    });
    const norm = (n: string) => n.trim().toLowerCase().replace(/\s+/g, ' ');
    const exact = candidates.filter((e) => norm(e.name) === typed);
    const byFirst = candidates.filter((e) => norm(e.name).split(' ')[0] === typed);
    const hit = exact.length === 1 ? exact[0] : exact.length === 0 && byFirst.length === 1 ? byFirst[0] : null;
    return hit ? { seller: { employeeId: hit.id, userId: hit.userId, name: hit.name }, rest: undefined } : { seller: null, rest: q };
  }

  /**
   * The deals behind one row of the performance report (owner, 2026-11-26: "when we click we can
   * see the units they sold for us, and the data we have"). Same date rule, years and project as the
   * row, so the list adds up to the number that was clicked. Won deals first.
   */
  async performanceDeals(agencyId: string | null, years?: string, project?: string, q?: string, sellerId?: string, sellerRole?: string) {
    const selected = (years ?? '')
      .split(',')
      .map((y) => Number.parseInt(y.trim(), 10))
      .filter((y) => Number.isInteger(y) && y >= 1900 && y <= 2999);
    const today = bangkokToday();
    const projectSql = performanceProjectSql(project);
    // The row's own search and seller too, so the list adds up to the number that was clicked.
    const role = performanceSellerRole(sellerRole);
    const { seller, rest } = await this.performanceSeller(sellerId, q);
    const searchSql = Prisma.sql`${performanceSearchSql(rest)} ${performanceSellerSql(seller, role)}`;
    const agencySql = agencyId ? Prisma.sql`AND b.agency_id = ${agencyId}` : Prisma.sql`AND b.agency_id IS NULL`;
    const yearSql = selected.length
      ? Prisma.sql`AND EXTRACT(YEAR FROM COALESCE(b.booking_date, vd.expected_close_date))::int IN (${Prisma.join(selected)})`
      : Prisma.empty;
    const rows = await this.prisma.$queryRaw<Array<{
      id: string; bookingNo: string; dealName: string | null; status: string; customerName: string | null;
      projectName: string | null; unit: string | null; roomType: string | null; units: number;
      value: number | null; date: Date | null; saleId: string | null; closerId: string | null; byProxy: boolean;
    }>>`
      SELECT b.id, b.booking_no AS "bookingNo", b.deal_name AS "dealName", b.status,
             b.customer_name AS "customerName", COALESCE(p.name, b.project_name) AS "projectName",
             b.unit, b.room_type AS "roomType", GREATEST(b.unit_count, 1)::int AS "units",
             (COALESCE(b.selling_price, 0) - COALESCE(b.discount, 0))::float AS "value",
             COALESCE(b.booking_date, vd.expected_close_date) AS "date",
             (b.booking_date IS NULL) AS "byProxy",
             b.sale_id AS "saleId", b.closer_id AS "closerId"
        FROM bookings b
        LEFT JOIN agencies a ON a.id = b.agency_id
        LEFT JOIN venio_deals vd ON vd.deal_no = b.venio_deal_no
        LEFT JOIN projects p ON p.id = b.project_id
       WHERE b.deleted_at IS NULL
         AND COALESCE(b.booking_date, vd.expected_close_date) IS NOT NULL
         AND COALESCE(b.booking_date, vd.expected_close_date)::date <= ${today}::date
         ${agencySql} ${yearSql} ${projectSql} ${searchSql}
    ORDER BY COALESCE(b.booking_date, vd.expected_close_date) DESC
       LIMIT 1000`;
    const userIds = [...new Set(rows.flatMap((r) => [r.saleId, r.closerId]).filter((x): x is string => !!x))];
    const [stages, users] = await Promise.all([
      this.prisma.dealStage.findMany({ select: { key: true, label: true, isWon: true, isLost: true } }),
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
    ]);
    const stageBy = new Map(stages.map((x) => [x.key, x]));
    const nameBy = new Map(users.map((u) => [u.id, u.name]));
    const deals = rows.map((r) => ({
      id: r.id,
      bookingNo: r.bookingNo,
      dealName: r.dealName,
      customerName: r.customerName,
      projectName: r.projectName,
      unit: r.unit,
      roomType: r.roomType,
      units: Number(r.units),
      value: Number(r.value ?? 0),
      date: r.date,
      byProxy: r.byProxy,
      stage: stageBy.get(r.status)?.label ?? r.status,
      won: !!stageBy.get(r.status)?.isWon,
      lost: !!stageBy.get(r.status)?.isLost,
      sale: r.saleId ? nameBy.get(r.saleId) ?? null : null,
      closer: r.closerId ? nameBy.get(r.closerId) ?? null : null,
    }));
    deals.sort((a, b) => Number(b.won) - Number(a.won));
    const sold = deals.filter((d) => d.won);
    return {
      deals,
      capped: rows.length >= 1000,
      sold: { deals: sold.length, units: sold.reduce((n, d) => n + d.units, 0) },
    };
  }
}
