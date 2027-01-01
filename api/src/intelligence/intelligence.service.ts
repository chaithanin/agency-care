import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { RequestUser } from '../common/current-user.decorator';
import { workedWhere } from '../common/activity-progress';
import { CustomerSightService, NOT_YOUR_CUSTOMER, leadSightWhere, type Sight } from '../common/customer-sight';
import { readDealTalks, readLeadBriefs, type LeadReader } from '../common/lead-brief';
import { bangkokToday, businessDayStart } from '../common/day-range';
import { nextActionLabel } from '../common/next-actions';
import { SELLING_POSITIONS } from '../common/positions';
import { can } from '../common/role-access';
import { dealSightWhere, sightIds, type SightIds } from '../common/sight-ids';
import { NOT_ALLOWED_MESSAGE, NOT_YOUR_TEAM_MESSAGE, NO_TEAM_MESSAGE, WorkVisibilityService } from '../common/work-visibility';
import { ReadTally } from '../common/partial-read';
import { connectedCallWhere } from '../calling/agency-phone-match.rules';
import { dealProjectName, saleDateOf } from '../agency/agency-master.rules';
import { ATTENDED_APPOINTMENT_STATUSES } from '../agency/relationship.rules';
import { BOOKED_STAGES, bookedOn } from '../booking/booking-list.rules';
import { MERGED_STAGE } from '../common/report-status-stage';
import { HOLDING_STAGE_KEYS, holdingRow, holdingSideOf } from '../deals/holding-bucket.rules';
import { NOT_LEGACY } from '../deals/pipeline.rules';
import { enteredBucketAt } from '../deals/holding-extras';
import { taskScopeFor, taskScopeWhere } from '../task/task-sight';
import { overdueTaskWhere } from '../task/task-overdue.rules';
import { seenBy } from '../task/task-private.rules';
import { MARK_WORK_LETTERS, WORK_KIND_INFO, type WorkItem } from '../work-ledger/work-ledger.rules';
import { WorkLedgerService, type Ledger } from '../work-ledger/work-ledger.service';
import { toCsv, toXlsx } from '../events/reports.service';
import {
  CHANNEL_LABEL, CUSTOMER_STATUS_LABEL, EXPORT_LIMIT, FIGURES, RECORDS_PAGE, RESERVATION_STATUS_LABEL, TASK_STATE_LABEL,
  type AgencyChartsAnswer, type CustomerReportsAnswer, type Figure, type IntelFilters, type IntelRow, type OverviewAnswer, type RecordsAnswer,
} from './intelligence.contract';
import {
  LEGACY_BASIS, LOST_STATUSES, NO_FACT, activityTypeOf, agencyTableNote, assertRangeLength, channelOf, customerStatusOf, customersOnce,
  daysBetween, followUpStateOf, holdStatuses, isCall, isExpiringSoon, isText, journeyOf, monthStartOf, parseFilters,
  saleStatusOf, taskDaysLate, taskStateOf, unlinkedSellerOf, weekStartOf, type ParsedFilters,
} from './intelligence.rules';
import { NO_MANGO_SELLER } from '../work-ledger/room-sales.service';
import {
  type ActivityFact, type CustomerFact, type FollowUpFact, type HoldFact, type MangoFact, type SaleFact, type TaskFact, publicColumns, totalsOf,
} from './intelligence.rows';
import { OVERVIEW_AGENCY_ROWS, overviewOf, type AgencyInfo, type Dataset, type PersonInfo } from './intelligence.figures';
import { recordsOf } from './intelligence.records';
import { PEEK_ROWS, ReadKeeper, factCount, narrowed, type Gathered } from './intelligence.dataset';
import { firstAgency, mergeSold, type InMango } from './intelligence.sold';
import { soldRoomEvidence, type RoomEvidence } from './sold-agency.reads';
import { indexMango, matchDeal } from '../integrations/mango-re/deal-match.rules';
import { contractValueOf, isRental, rentalValueOf, salesValueOf } from '../deals/deal-kind';
import { agencyChartsOf, chartAllOf, chartFindOf, chartOnlyOf, chartRecordsOf, narrowToChart } from './intelligence.agency-charts';
import { summaryWorkbook } from './intelligence.export';
import { REPORTS_UNREAD, REPORT_TEXT_MAX, dealReportIds, hasReportColumn, withReports } from './intelligence.reports';

/** A guard on the reads summed in memory, not a working limit; the answer says when one was reached. */
const READ_GUARD = 50_000;

/** The roles that may open the Manager Report, where a salesperson row links to. */
const MANAGER_REPORT_ROLES = ['super_admin', 'admin', 'manager', 'closer'];


type Person = Ledger['people'][number];

/** Who is asking, and what they may see. */
interface Reader {
  user: RequestUser;
  /** Employee ids whose work and figures are in sight; null for everyone. */
  people: string[] | null;
  sight: Sight;
  ids: SightIds;
  leadIds: Set<string> | null;
  notes: string[];
  sellerLinks: boolean;
}

const day = (d: Date | null | undefined) => (d ? bangkokToday(d) : null);
const dateOnly = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const words = (v: string | null | undefined) => {
  const t = String(v ?? '').replace(/_/g, ' ').trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : null;
};
const joinText = (xs: readonly (string | null | undefined)[], sep = ' · ') => xs.map((x) => (x ?? '').trim()).filter(Boolean).join(sep) || null;
const uniq = <T>(xs: readonly (T | null | undefined)[]): T[] => [...new Set(xs.filter((x): x is T => x != null && x !== ''))];
/** Whose read it is and of which days: a reader's sight is their account and the role they act in. */
const readKey = (user: RequestUser, range: { from: string; to: string }) =>
  [user.id, (user as { activeRole?: string | null }).activeRole ?? '', (user as { role?: string | null }).role ?? '', range.from, range.to].join('|');

const PLAN_DETAIL = {
  id: true, communicationType: true, communicationPlatform: true, communicationPlatformOther: true, outcome: true, outcomeNote: true,
  nextActionType: true, nextActionAt: true, actionType: true, purpose: true,
  report: { select: { summary: true, recipientName: true, purposes: true, nextVisitDate: true, actionPlan: true } },
  checkin: { select: { contactName: true, contactPosition: true } },
} as const;

const DEAL_SELECT = {
  id: true, bookingNo: true, status: true, subStatus: true, agencyId: true, agentName: true, customerName: true, customerPhone: true, leadId: true,
  projectName: true, projectId: true, interestedProjects: true, building: true, floor: true, unit: true, roomType: true, sellingPrice: true,
  discount: true, unitCount: true, saleId: true, closerId: true, createdById: true, stageChangedAt: true, createdAt: true, dealType: true,
  customerSource: true, unitIds: true, unitId: true, rentMonthly: true, rentMonths: true, soldAt: true, contractDate: true, bookingDate: true,
  expireDate: true,
} as const;
type DealRow = Prisma.BookingGetPayload<{ select: typeof DEAL_SELECT }>;

const LEAD_SELECT = {
  id: true, name: true, firstName: true, lastName: true, phone: true, mobile: true, agencyId: true, ownerIds: true, closerIds: true, teamId: true,
  primaryType: true, status: true, createdAt: true, originalCreatedAt: true, interestedProjects: true, qualProject: true, nextFollowUpAt: true,
  firstContactedAt: true, lastContactedAt: true, reportStatus: true,
} as const;
type LeadRow = Prisma.CustomerLeadGetPayload<{ select: typeof LEAD_SELECT }>;

const TASK_SELECT = {
  id: true, title: true, status: true, dueDate: true, dueTime: true, carryCount: true, assignedToId: true, assigneeIds: true, agencyId: true,
  customerLeadId: true, customerName: true, dealId: true, projectName: true, unitNo: true, tag: true, priority: true, doneAt: true,
} as const;

const AGENCY_SELECT = {
  id: true, code: true, name: true, status: true, createdAt: true, originalCreatedAt: true,
  assignments: { where: { isActive: true }, select: { employeeId: true, role: true, assignedAt: true } },
} as const;
type AgencyRow = Prisma.AgencyGetPayload<{ select: typeof AGENCY_SELECT }>;

/**
 * The Management Dashboard (owner, 2026-12-24): who contacts which agency, our visits and theirs, the
 * customers agencies bring, the projects, what is on hold, the sales, the tasks, an agency and a
 * salesperson scorecard and the customer journey - every figure opening its records.
 *
 * Nothing is counted a new way where the system already counts it: the work comes from the work
 * ledger (WorkLedgerService.load, so the page agrees with Seller Report, KPI and the Manager Report),
 * sales from won deals dated by `saleDateOf` (as Agency Report & Score), holds from the holding bucket,
 * Mango from the rooms the ledger reads. Who sees what is the existing rules: the work ledger's levels
 * (common/work-visibility.ts), the customer, agency and deal sight (common/customer-sight.ts,
 * common/sight-ids.ts) and the task list's (task/task-sight.ts, task-private.rules.ts).
 *
 * Every read is one query over a set (never one per row), capped by READ_GUARD, and fails soft into
 * `notes` (common/partial-read.ts) rather than into a zero presented as a fact.
 */
@Injectable()
export class IntelligenceService {
  private readonly logger = new Logger(IntelligenceService.name);
  /** The reads of the last moments, for the boxes numbers open under the mouse. */
  private readonly read = new ReadKeeper<Gathered<Reader>>(factCount);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: WorkLedgerService,
    private readonly visibility: WorkVisibilityService,
    private readonly sights: CustomerSightService,
  ) {}

  // ─── the three answers ──────────────────────────────────────────────────────────────────────

  async overview(user: RequestUser, raw: Partial<Record<keyof IntelFilters, unknown>>): Promise<OverviewAnswer> {
    const ds = await this.collect(user, raw, { recent: true, texts: false });
    return overviewOf(ds);
  }

  /**
   * The charts under Top performers on Agency Report & Score (intelligence.agency-charts.ts), with the
   * dashboard's filters; `find` marks one agency or project, `only` answers one chart (a box counted on
   * its own dates), `all=1` with it every bar of that chart (the box's See more). Both are read before anything is loaded, so a wrong one costs nothing.
   */
  async agencyCharts(user: RequestUser, raw: Partial<Record<keyof IntelFilters | 'find' | 'only' | 'all', unknown>>): Promise<AgencyChartsAnswer> {
    const { find, only, all, ...filters } = raw;
    const box = chartOnlyOf(only);
    const opt = { find: chartFindOf(find), only: box, all: chartAllOf(all, box) };
    const ds = await this.collect(user, filters, { recent: false, texts: false });
    return agencyChartsOf(ds, opt);
  }

  /**
   * `peek=1`: the first PEEK_ROWS only, for the box a number opens under the mouse - from a read of
   * the last moments when there is one (intelligence.dataset.ts ReadKeeper), never a page of a list.
   */
  async records(user: RequestUser, raw: Record<string, unknown>): Promise<RecordsAnswer> {
    const figure = figureOf(raw.figure);
    const key = typeof raw.key === 'string' && raw.key.trim() ? raw.key.trim() : null;
    const peek = raw.peek === true || raw.peek === '1' || raw.peek === 'true';
    const skip = peek ? 0 : Math.max(0, Math.floor(Number(raw.skip ?? 0)) || 0);
    // a chart box's records are the ones it counts (chartRecordsOf), read before anything is loaded
    const chart = chartRecordsOf(raw.chart, figure);
    const read = await this.collect(user, raw, { recent: figure === 'calls' && (key === 'this_week' || key === 'this_month'), texts: !peek }, { peek });
    const list = recordsOf(chart ? narrowToChart(read, chart) : read, figure, key);
    const page = list.rows.slice(skip, skip + (peek ? PEEK_ROWS : RECORDS_PAGE));
    // the customers' reports are read for the rows shown only: a list can hold thousands of customers
    const reported = hasReportColumn(list.columns) ? await this.reportsOn(user, page, REPORT_TEXT_MAX) : { rows: page };
    return {
      figure, key, title: list.title, counts: list.counts, columns: publicColumns(list.columns),
      rows: reported.rows, total: list.rows.length, skip, totals: totalsOf(list.columns, list.rows),
      ...(reported.error ? { reportsError: reported.error } : {}),
    };
  }

  /**
   * Every report keyed in about one customer, newest first: the "Latest report" column, pressed
   * (intelligence.reports.ts). Only for a customer in the reader's sight, as everywhere.
   */
  async customerReports(user: RequestUser, raw: Record<string, unknown>): Promise<CustomerReportsAnswer> {
    const id = typeof raw.customerId === 'string' ? raw.customerId.trim() : '';
    if (!id) throw new BadRequestException('Which customer?');
    const lead = await this.prisma.customerLead.findUnique({ where: { id }, select: { id: true, name: true } });
    if (!lead) throw new NotFoundException('This customer is no longer in the system.');
    const [seenTasks, reader] = await Promise.all([seenBy(this.prisma, user.id), this.leadReaderOf(user)]);
    const brief = (await readLeadBriefs(this.prisma, [id], { seenTasks, reader, talks: Number.MAX_SAFE_INTEGER })).get(id);
    if (!brief || brief.restricted) throw new ForbiddenException(NOT_YOUR_CUSTOMER);
    return { customer: { id: lead.id, name: lead.name }, reports: brief.discussed };
  }

  /** The reader of the customers' reports: the same customer sight as the rest of the page. */
  private async leadReaderOf(user: RequestUser): Promise<LeadReader> {
    const sight = await this.sights.sightFor(user);
    return { everything: sight.all, sight };
  }

  /**
   * The rows with their customers' newest reports (common/lead-brief.ts). A failed read leaves the rows
   * as they are and says so: a list without its reports is still the list, and must not read as
   * "nothing written".
   */
  private async reportsOn(user: RequestUser, rows: IntelRow[], max = Infinity): Promise<{ rows: IntelRow[]; error?: string }> {
    const ids = [...new Set(rows.map((r) => r.leadId).filter((x): x is string => !!x))];
    const dealIds = dealReportIds(rows);
    if (!ids.length && !dealIds.length) return { rows: withReports(rows, new Map(), max) };
    try {
      const sight = await this.sights.sightFor(user);
      // the newest one is all a row shows; `discussedTotal` still counts them all
      const [briefs, dealTalks] = await Promise.all([
        ids.length
          ? seenBy(this.prisma, user.id).then((seenTasks) => readLeadBriefs(this.prisma, ids, { seenTasks, reader: { everything: sight.all, sight }, talks: 1 }))
          : new Map(),
        // a deal with no customer at all: what was written on the deal itself (owner, 2026-12-30), on
        // the deals the reader may open (a Mango room's deal can be another seller's). With no customer,
        // only the people on the deal put it in sight, so the customers' ids are not read.
        dealIds.length
          ? readDealTalks(this.prisma, dealIds, {
            talks: 1,
            where: dealSightWhere(sight.all ? { all: true } : { all: false, leadIds: [], agencyIds: [], userIds: sight.userIds, employeeIds: sight.employeeIds }),
          })
          : new Map(),
      ]);
      return { rows: withReports(rows, briefs, max, dealTalks) };
    } catch (e) {
      this.logger.warn(`Management Dashboard: the customers' reports could not be read: ${(e as Error).message}`);
      return { rows, error: REPORTS_UNREAD };
    }
  }

  /** The rows of one figure as a file, or `figure=summary` as the management workbook. */
  async exportFile(user: RequestUser, raw: Record<string, unknown>): Promise<{ body: Buffer | string; type: string; name: string }> {
    const format = typeof raw.format === 'string' && raw.format.trim() ? raw.format.trim().toLowerCase() : 'xlsx';
    if (format !== 'xlsx' && format !== 'csv') throw new BadRequestException('The format must be xlsx or csv.');
    const summary = raw.figure === 'summary';
    if (summary && format !== 'xlsx') throw new BadRequestException('The summary is a workbook of several sheets: ask for format=xlsx.');
    const figure = summary ? null : figureOf(raw.figure);
    const key = typeof raw.key === 'string' && raw.key.trim() ? raw.key.trim() : null;
    const chart = figure ? chartRecordsOf(raw.chart, figure) : null;
    const read = await this.collect(user, raw, { recent: summary || (figure === 'calls' && (key === 'this_week' || key === 'this_month')), texts: true });
    const ds = chart ? narrowToChart(read, chart) : read;
    const stamp = `${ds.range.from}_to_${ds.range.to}`;
    const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    if (!figure) {
      return { body: await summaryWorkbook(ds, overviewOf(ds)), type: XLSX, name: `management-summary_${stamp}.xlsx` };
    }
    const list = recordsOf(ds, figure, key);
    const cols = list.columns.map((c) => ({ key: c.key, header: c.kind === 'percent' ? `${c.label} (%)` : c.label }));
    const percent = new Set(list.columns.filter((c) => c.kind === 'percent').map((c) => c.key));
    // the file has every report in full, like the page has the newest
    const inFile = list.rows.slice(0, EXPORT_LIMIT);
    const reported = hasReportColumn(list.columns) ? await this.reportsOn(user, inFile) : { rows: inFile };
    const rows: Record<string, unknown>[] = reported.rows.map((r) => Object.fromEntries(list.columns.map((c) => {
      const v = r.cells[c.key];
      return [c.key, percent.has(c.key) && typeof v === 'number' ? Math.round(v * 1000) / 10 : v];
    })));
    if (list.rows.length > EXPORT_LIMIT) rows.push({ [cols[0].key]: `Only the first ${EXPORT_LIMIT} of ${list.rows.length} rows are in this file.` });
    if (reported.error) rows.push({ [cols[0].key]: reported.error });
    const name = `management-${figure}${key ? `-${key.replace(/[^a-z0-9_-]/gi, '')}` : ''}_${stamp}.${format}`;
    return format === 'csv'
      ? { body: toCsv(cols, rows), type: 'text/csv; charset=utf-8', name }
      : { body: await toXlsx(cols, rows), type: XLSX, name };
  }

  // ─── who is asking ──────────────────────────────────────────────────────────────────────────

  /**
   * The reader's sight. Their work is the work ledger's level (common/work-visibility.ts: management
   * everyone, a closer their team, everyone else themselves), widened by the team they lead
   * (Team.leaderId, common/customer-sight.ts); customers, agencies and deals are the customer sight.
   */
  private async readerOf(user: RequestUser): Promise<Reader> {
    const [level, sight] = await Promise.all([this.visibility.levelFor(user), this.sights.sightFor(user)]);
    const ids = await sightIds(this.prisma, sight);
    const sellerLinks = can(user, MANAGER_REPORT_ROLES);
    if (level === 'company' || sight.all) return { user, people: null, sight, ids, leadIds: null, notes: [], sellerLinks };
    const notes: string[] = [];
    let team: string[] = [];
    if (level === 'team') {
      const got = await this.visibility.teamEmployeeIds(user);
      if (got) team = got;
      else notes.push(`${NO_TEAM_MESSAGE}. Until then this page shows your own work.`);
    }
    const me = await this.visibility.employeeIdFor(user);
    const people = uniq([...team, me, ...sight.employeeIds]);
    return { user, people, sight, ids, leadIds: ids.all ? null : new Set(ids.leadIds), notes, sellerLinks };
  }

  /** A salesperson or team asked for that the reader may not see is refused, never answered with less. */
  private async assertFilters(reader: Reader, f: ParsedFilters): Promise<void> {
    if (!reader.people) return;
    const mine = reader.people;
    const message = mine.length > 1 ? NOT_YOUR_TEAM_MESSAGE : NOT_ALLOWED_MESSAGE;
    if (f.sellerIds.some((id) => !mine.includes(id))) throw new ForbiddenException(message);
    if (!f.teamIds.length) return;
    const teams = new Set((await this.prisma.employee.findMany({ where: { id: { in: mine } }, select: { teamId: true } })).map((e) => e.teamId).filter(Boolean));
    const led = reader.sight.all ? [] : reader.sight.teamIds;
    for (const t of led) teams.add(t);
    if (f.teamIds.some((t) => !teams.has(t))) throw new ForbiddenException('You can only look at your own team.');
  }

  // ─── the reads ──────────────────────────────────────────────────────────────────────────────

  /**
   * Everything one answer needs, read once: one ledger load for the period (and one for this week and
   * month when the period does not cover them), and one query per kind of record - then narrowed by
   * the filters (`narrowed`, intelligence.dataset.ts).
   *
   * `peek` (the small box a number shows under the mouse) may use what an answer read for the same
   * reader and dates in the last PEEK_FRESH_MS, so the box opens at once instead of reading it all again.
   */
  async collect(
    user: RequestUser, raw: Partial<Record<keyof IntelFilters, unknown>>, opt: { recent: boolean; texts: boolean }, how: { peek?: boolean } = {},
  ): Promise<Dataset> {
    const F = parseFilters(raw);
    const range = this.ledger.rangeOf({ from: F.from, to: F.to });
    assertRangeLength(range.from, range.to);
    const want = { recent: opt.recent, texts: opt.texts || !!F.q };
    const kept = how.peek ? this.read.find(readKey(user, range), want) : null;
    if (kept) {
      const g = await kept;
      await this.assertFilters(g.reader, F);
      return narrowed(g, F);
    }
    const reader = await this.readerOf(user);
    await this.assertFilters(reader, F);
    const got = this.gather(reader, range, want);
    this.read.keep(readKey(user, range), want, got);
    return narrowed(await got, F);
  }

  /** The period's records before any filter: the facts, the agencies, the people and the notes. */
  private async gather(reader: Reader, range: ReturnType<WorkLedgerService['rangeOf']>, want: { recent: boolean; texts: boolean }): Promise<Gathered<Reader>> {
    const { from, to, today, keys, instants } = range;
    const reads = new ReadTally(this.logger, 'Management Dashboard');
    const notes = [...reader.notes];
    const capped = (what: string, n: number) => { if (n >= READ_GUARD) notes.push(`More than ${READ_GUARD.toLocaleString('en-US')} ${what} matched; the figures count the first ${READ_GUARD.toLocaleString('en-US')}.`); };
    const leadSight = leadSightWhere(reader.sight);
    const inLeadSight = (w: Prisma.CustomerLeadWhereInput): Prisma.CustomerLeadWhereInput => ({ AND: [NOT_LEGACY, w, ...(leadSight ? [leadSight] : [])] });
    const end = { planDate: { lt: keys.lt } };
    const people = reader.people;
    const peopleUserIds = reader.ids.all ? null : reader.ids.userIds;
    const todayStart = businessDayStart(new Date(`${today}T00:00:00.000Z`));

    const [taskScope, seen] = await Promise.all([taskScopeFor(this.prisma, reader.user, { requireEmployee: false, sights: this.sights }), seenBy(this.prisma, reader.user.id)]);

    const [ledger, stages, leads, dueLeads, won, holdDeals, tasks, baseAgencies, projects, lastPlans, lastCalls, lastMarks, lastOffice, lastLeadMade, lastLeadOriginal] = await Promise.all([
      this.ledger.load({ from, to }, want.texts),
      this.prisma.dealStage.findMany({ select: { key: true, label: true, isWon: true, isLost: true } }).catch(reads.emptyOn('the deal stages')),
      this.prisma.customerLead.findMany({
        where: inLeadSight({ OR: [{ originalCreatedAt: instants }, { originalCreatedAt: null, createdAt: instants }] }), select: LEAD_SELECT, take: READ_GUARD,
      }).catch(reads.emptyOn('the customers')),
      this.prisma.customerLead.findMany({
        where: inLeadSight({ nextFollowUpAt: { lt: todayStart }, status: { notIn: LOST_STATUSES } }), select: LEAD_SELECT, take: READ_GUARD,
      }).catch(reads.emptyOn('the customers to follow up')),
      this.prisma.dealStage.findMany({ where: { isWon: true }, select: { key: true } })
        .then((s) => (s.length ? this.prisma.booking.findMany({ where: { AND: [NOT_LEGACY, { deletedAt: null, status: { in: s.map((x) => x.key) } }] }, select: DEAL_SELECT, take: READ_GUARD }) : []))
        .catch(reads.emptyOn('the won deals')),
      this.prisma.booking.findMany({ where: { AND: [NOT_LEGACY, { deletedAt: null, status: { in: HOLDING_STAGE_KEYS } }] }, select: DEAL_SELECT, take: READ_GUARD })
        .catch(reads.emptyOn('the deals on hold')),
      this.prisma.task.findMany({
        where: { AND: [...(taskScope ? [taskScopeWhere(taskScope)] : []), seen, { OR: [{ dueDate: keys }, overdueTaskWhere(today)] }] },
        select: TASK_SELECT, take: READ_GUARD,
      }).catch(reads.emptyOn('the tasks')),
      this.prisma.agency.findMany({
        where: { AND: [NOT_LEGACY, { status: 'active', ...(reader.ids.all ? {} : { id: { in: reader.ids.agencyIds } }) }] }, select: AGENCY_SELECT, take: READ_GUARD,
      }).catch(reads.emptyOn('the agencies')),
      this.prisma.project.findMany({ select: { id: true, name: true, status: true } }).catch(reads.emptyOn('the projects')),
      // the last call, message or visit of each agency, any time up to the end of the period, by the people in sight
      this.prisma.visitPlan.groupBy({
        by: ['agencyId'], where: { AND: [workedWhere(), end, ...(people ? [{ employeeId: { in: people } }] : [])] }, _max: { planDate: true },
      }).catch(reads.emptyOn('the last activity of each agency')),
      this.prisma.callHistory.groupBy({
        by: ['agencyId'],
        where: { AND: [{ agencyId: { not: null }, startedAt: { lt: instants.lt } }, connectedCallWhere(), ...(people ? [{ employeeId: { in: people } }] : [])] },
        _max: { startedAt: true },
      }).catch(reads.emptyOn('the last call of each agency')),
      this.prisma.agencyActivityMark.groupBy({
        by: ['agencyId'], where: { status: 'done', activityType: { in: [...MARK_WORK_LETTERS] }, date: { lt: keys.lt }, ...(people ? { employeeId: { in: people } } : {}) },
        _max: { date: true },
      }).catch(reads.emptyOn('the last Matrix tick of each agency')),
      this.prisma.officeVisit.groupBy({
        by: ['agencyId'],
        where: {
          deletedAt: null, agencyId: { not: null }, visitAt: { lt: instants.lt },
          ...(peopleUserIds ? { OR: [{ saleId: { in: peopleUserIds } }, { saleIds: { hasSome: peopleUserIds } }, { createdById: { in: peopleUserIds } }] } : {}),
        },
        _max: { visitAt: true },
      }).catch(reads.emptyOn('the last office visit of each agency')),
      // the last customer of each agency, by its registration day
      this.prisma.customerLead.groupBy({
        by: ['agencyId'], where: inLeadSight({ agencyId: { not: null }, originalCreatedAt: null, createdAt: { lt: instants.lt } }), _max: { createdAt: true },
      }).catch(reads.emptyOn('the last customer of each agency')),
      this.prisma.customerLead.groupBy({
        by: ['agencyId'], where: inLeadSight({ agencyId: { not: null }, originalCreatedAt: { lt: instants.lt } }), _max: { originalCreatedAt: true },
      }).catch(reads.emptyOn('the last customer of each agency')),
    ]);
    capped('customers', leads.length);
    capped('won deals', won.length);
    capped('tasks', tasks.length);

    // ── the people ──
    const directory = new Map(ledger.people.map((p) => [p.id, p]));
    const empOfUser = (userId: string | null | undefined) => (userId ? ledger.personOfUser.get(userId) ?? null : null);
    const teamsOf = (ids: readonly string[]) => uniq(ids.map((id) => directory.get(id)?.teamId));
    const nameOf = (id: string) => directory.get(id)?.name ?? null;
    const inScope = (ids: readonly string[]) => !people || ids.some((id) => people.includes(id));

    // ── the deals in sight ──
    const leadIdsInSight = reader.leadIds;
    // common/sight-ids.ts `dealSightWhere`: a deal is in sight when one of the reader's people is on it, or its customer is theirs
    const dealUsers = reader.ids.all ? null : new Set(reader.ids.userIds);
    const dealInSight = (d: { saleId: string | null; closerId: string | null; createdById: string | null; leadId: string | null }) =>
      !dealUsers || [d.saleId, d.closerId, d.createdById].some((u) => !!u && dealUsers.has(u)) || (!!d.leadId && !!leadIdsInSight?.has(d.leadId));
    const wonInSight = won.filter(dealInSight);
    const holdsInSight = holdDeals.filter(dealInSight);
    const stageByKey = new Map(stages.map((s) => [s.key, s]));

    // ── the rooms Mango sold in the period, and who else knows the buyer (intelligence.sold.ts) ──
    const soldRooms = ledger.rooms.mangoOn ? ledger.rooms.sold : [];
    const soldIds = new Set(soldRooms.map((r) => r.id));
    const roomDealIds = uniq(soldRooms.map((r) => r.bookingId));
    const mangoRows = ledger.rooms.mango.map((r) => ({ ...r, id: `${r.maincode}:${r.docno}` }));

    // ── the second reads: the details of the work, the customers' journeys, the rooms ──
    const allLeads = [...leads, ...dueLeads];
    // the journey is the period's customers' (the follow-up list needs none of it)
    const leadIds = uniq(leads.map((l) => l.id));
    const recentFrom = [weekStartOf(today), monthStartOf(today)].sort()[0];
    const needRecent = want.recent && !(from <= recentFrom && to >= today);
    const userIdsNeeded = uniq([...wonInSight, ...holdsInSight].flatMap((d) => [d.saleId, d.closerId]));
    const [acts, recentLedger, journey, rooms, users, roomDeals, evidence] = await Promise.all([
      this.activities(ledger, reader, today, reads),
      needRecent ? this.ledger.load({ from: recentFrom, to: today }, want.texts) : Promise.resolve(null),
      this.journeyEvidence(leadIds, reads),
      this.roomsOf([...wonInSight, ...holdsInSight], reads),
      this.userNames(userIdsNeeded.filter((u) => !empOfUser(u)), reads),
      roomDealIds.length
        ? this.prisma.booking.findMany({
          where: { id: { in: roomDealIds } },
          select: {
            id: true, bookingNo: true, agencyId: true, agentName: true, saleId: true, closerId: true, createdById: true, leadId: true, floor: true, customerPhone: true,
          },
        }).catch(reads.emptyOn('the deals on the rooms Mango sold'))
        : [],
      soldRooms.length
        ? soldRoomEvidence(this.prisma, mangoRows.filter((r) => soldIds.has(r.id)), ledger.rooms.mango, { from, to }, reads)
          .catch((e) => { reads.emptyOn('the agencies of the rooms Mango sold')(e); return new Map<string, RoomEvidence>(); })
        : new Map<string, RoomEvidence>(),
    ]);
    const recentActs = recentLedger ? await this.activities(recentLedger, reader, today, reads) : null;
    const roomDeal = new Map(roomDeals.map((d) => [d.id, d]));

    // ── agency names, for every agency any record names ──
    const referenced = uniq([
      ...acts.facts.map((f) => f.agencyId), ...allLeads.map((l) => l.agencyId), ...wonInSight.map((d) => d.agencyId), ...holdsInSight.map((d) => d.agencyId),
      ...tasks.map((t) => t.agencyId), ...ledger.items.filter((i) => i.kinds.includes('sold')).map((i) => i.agencyId),
      ...roomDeals.map((d) => d.agencyId), ...[...evidence.values()].flatMap((e) => [e.customer?.agencyId, e.report?.agencyId]),
    ]);
    const known = new Set(baseAgencies.map((a) => a.id));
    const extraAgencies = referenced.filter((id) => !known.has(id));
    const more = extraAgencies.length
      ? await this.prisma.agency.findMany({ where: { id: { in: extraAgencies } }, select: AGENCY_SELECT }).catch(reads.emptyOn('the agencies named on the records'))
      : [];
    const agencyRows: AgencyRow[] = [...baseAgencies, ...more];
    const agencyById = new Map(agencyRows.map((a) => [a.id, a]));
    const agencyName = (id: string | null | undefined) => (id ? agencyById.get(id)?.name ?? null : null);
    const agencyCode = (id: string | null | undefined) => (id ? agencyById.get(id)?.code ?? null : null);
    const leadShown = (id: string | null | undefined) => (id && (!leadIdsInSight || leadIdsInSight.has(id)) ? id : null);
    const userName = (u: string | null | undefined) => (u ? (empOfUser(u) ? nameOf(empOfUser(u)!) : users.get(u) ?? null) : null);
    const projectName = new Map(projects.map((p) => [p.id, p.name] as [string, string]));
    const userMap = new Map(userIdsNeeded.map((u) => [u, userName(u) ?? '—'] as [string, string]));
    const agencyMap = new Map(agencyRows.map((a) => [a.id, a.name] as [string, string]));

    // ── the facts (the filters narrow them afterwards, in `narrowed`) ──
    const named = (f: ActivityFact): ActivityFact => ({
      ...f, agencyName: agencyName(f.agencyId) ?? f.agencyName, agencyCode: agencyCode(f.agencyId),
      sellerNames: f.people.map(nameOf).filter((x): x is string => !!x),
    });
    const withTexts = (f: ActivityFact): ActivityFact => ({
      ...f, texts: [...f.texts, f.agencyName, f.agencyCode, ...f.sellerNames, f.channel ? CHANNEL_LABEL[f.channel] : null],
    });
    const finish = (xs: ActivityFact[]) => xs.map(named).map(withTexts);
    const activities = finish(acts.facts);
    const recent = (recentActs ? finish(recentActs.facts) : activities).filter((f) => f.type === 'comm');
    const commById = new Map(activities.filter((f) => f.type === 'comm').map((f) => [f.id, f]));
    const followUps: FollowUpFact[] = acts.followUps
      .filter((fu) => commById.has(fu.activityId))
      .map((fu) => {
        const origin = commById.get(fu.activityId)!;
        const who = fu.employeeId && directory.has(fu.employeeId) ? [fu.employeeId] : origin.people;
        const f: FollowUpFact = {
          ...NO_FACT, id: fu.id, activityId: origin.id, activitySource: origin.source, activityRecordId: origin.recordId, taskId: fu.taskId,
          due: fu.due, state: fu.state, action: fu.action, closedAt: fu.closedAt, sellerName: who.map(nameOf).filter(Boolean).join(', ') || null,
          agencyName: origin.agencyName, from: `${origin.what} · ${origin.date}`,
          agencyId: origin.agencyId, people: who, teams: teamsOf(who), customer: origin.customer, phone: origin.phone, kinds: origin.kinds, channel: origin.channel,
          texts: [],
        };
        f.texts = [f.due, f.action, f.sellerName, f.agencyName, f.from, f.channel ? CHANNEL_LABEL[f.channel] : null, origin.result];
        return f;
      });

    // a customer bought: a won deal on them, or a room Mango sold this period that is theirs (the deal on it, or the buyer's name)
    const wonLeads = new Set(won.map((d) => d.leadId).filter((x): x is string => !!x));
    for (const d of roomDeals) if (d.leadId) wonLeads.add(d.leadId);
    for (const e of evidence.values()) for (const id of e.leadIds) wonLeads.add(id);
    const toCustomers = (rows: LeadRow[], withJourney: boolean) => customersOnce(rows.map((l) => ({ ...l, registeredAt: (l.originalCreatedAt ?? l.createdAt).toISOString() })))
      .map((g) => this.customerFact(g, { wonLeads, journey, stageByKey, directory, empOfUser, agencyName, withJourney }));
    const customers = toCustomers(leads, true);
    const followUpDue = toCustomers(dueLeads, false);

    const holds: HoldFact[] = holdsInSight.map((d) => {
      const sale = empOfUser(d.saleId);
      const closer = empOfUser(d.closerId);
      const unit = rooms.units.get(d.unitId ?? '') ?? (d.unitIds ?? []).map((id) => rooms.units.get(id)).find(Boolean) ?? null;
      const r = holdingRow(d, { user: userMap, agency: agencyMap, project: projectName, unit: rooms.unitInfo, enteredAt: rooms.enteredAt })!;
      const expiry = dateOnly(d.expireDate);
      const who = uniq([sale, closer]);
      const f: HoldFact = {
        ...NO_FACT, id: d.id, side: r.side, bookingNo: d.bookingNo, value: r.value, valueIsListPrice: r.valueIsListPrice, units: r.units, project: r.project,
        floor: d.floor ?? unit?.floor ?? null, roomType: r.roomType === '—' ? null : r.roomType, size: unit?.size ?? null,
        agencyName: d.agencyId ? agencyName(d.agencyId) : (d.agentName ?? null), sellerName: userName(d.saleId), closerName: userName(d.closerId),
        customerName: d.customerName, leadId: leadShown(d.leadId), reservationDate: bookedOn(d, rooms.firstBooked.get(d.id)).day, holdingDate: day(r.since ? new Date(r.since) : null),
        expiry, daysToExpiry: expiry ? daysBetween(today, expiry) : null, expired: !!expiry && expiry < today, expiring: isExpiringSoon(expiry, today), sellerId: sale,
        agencyId: d.agencyId, people: who, teams: teamsOf(who), projects: [r.project].filter((x) => x && x !== '—'), building: d.building ?? unit?.building ?? null,
        unit: r.room === '—' ? null : r.room, customer: d.customerName, phone: d.customerPhone, reservationStatuses: holdStatuses(r.side, expiry, today), saleStatuses: ['holding'],
        texts: [],
      };
      f.texts = [f.project, f.building, f.unit, f.roomType, f.agencyName, f.sellerName, f.closerName, f.customerName, f.bookingNo,
        RESERVATION_STATUS_LABEL[f.side], f.expired ? RESERVATION_STATUS_LABEL.expired : null];
      return f;
    });

    // ── units sold: the won deals of the period, the rooms Mango sold, then one list (intelligence.sold.ts) ──
    let undated = 0;
    const dealSales: SaleFact[] = [];
    const wonById = new Map(wonInSight.map((d) => [d.id, d]));
    for (const d of wonInSight) {
      const on = saleDateOf(d);
      if (!on) { undated++; continue; }
      if (on.date < from || on.date > to) continue;
      const sale = empOfUser(d.saleId);
      const closer = empOfUser(d.closerId);
      const who = uniq([sale, closer]);
      const unit = rooms.units.get(d.unitId ?? '') ?? (d.unitIds ?? []).map((id) => rooms.units.get(id)).find(Boolean) ?? null;
      const project = dealProjectName({ project: { name: d.projectId ? projectName.get(d.projectId) ?? null : null }, projectName: d.projectName })
        ?? unit?.project ?? d.interestedProjects?.[0] ?? null;
      const f: SaleFact = {
        ...NO_FACT, id: d.id, source: 'deal', date: on.date, basis: on.basis, dealId: d.id, number: null, bookingNo: d.bookingNo, project,
        floor: d.floor || unit?.floor || null, roomType: d.roomType ?? unit?.roomType ?? null, size: unit?.size ?? null,
        units: d.unitCount ?? 1, value: salesValueOf(d), rentalValue: rentalValueOf(d), rental: isRental(d),
        priceMissing: isRental(d) ? !((d.rentMonthly ?? 0) > 0) : !((d.sellingPrice ?? 0) > 0),
        agencyName: agencyName(d.agencyId), agentName: d.agentName?.trim() || null, agencyFrom: d.agencyId ? 'deal' : null,
        sellerName: userName(d.saleId), closerName: userName(d.closerId),
        customerName: d.customerName, leadId: leadShown(d.leadId), stage: stageByKey.get(d.status)?.label ?? d.status, sellerId: sale,
        agencyId: d.agencyId, people: who, teams: teamsOf(who), projects: project ? [project] : [], building: d.building ?? unit?.building ?? null,
        unit: d.unit || unit?.room || null, customer: d.customerName, phone: d.customerPhone, saleStatuses: ['won'], texts: [],
      };
      f.texts = [f.project, f.building, f.unit, f.roomType, f.agencyName, f.agentName, f.sellerName, f.closerName, f.customerName, f.bookingNo, f.stage, f.date];
      dealSales.push(f);
    }

    const soldRoom = new Map(soldRooms.map((r) => [`mango:${r.id}`, r]));
    const mango: MangoFact[] = [];
    const mangoSales: SaleFact[] = [];
    for (const i of ledger.items) {
      if (i.source !== 'mango' || !i.kinds.includes('sold') || !soldRoom.has(i.id)) continue;
      const r = soldRoom.get(i.id)!;
      const deal = r.bookingId ? roomDeal.get(r.bookingId) : undefined;
      // the room's agency is our deal's when the deal names one (or could not be read), else Booking's
      const roomFromDeal = !!r.bookingId && (!roomDeal.has(r.bookingId) || !!deal?.agencyId);
      const ev = evidence.get(r.id);
      const hit = firstAgency([
        deal?.agencyId ? { agencyId: deal.agencyId, agencyName: null, agentName: deal.agentName, from: 'deal' } : null,
        r.agencyId || r.agency ? { agencyId: r.agencyId, agencyName: r.agency, agentName: null, from: roomFromDeal ? 'deal' : 'booking' } : null,
        ev?.customer, ev?.report,
      ]);
      const agency = hit ? (hit.agencyId ? agencyName(hit.agencyId) ?? hit.agencyName : hit.agencyName) : null;
      const who = uniq([...i.people, empOfUser(deal?.saleId), empOfUser(deal?.closerId)]);
      if (!inScope(who)) continue;
      const seller = i.people.map(nameOf).filter(Boolean).join(', ') || r.seller;
      // credited to nobody: its own bar under Mango's name, and why (rules.ts `unlinkedSellerOf`)
      const unlinkedSeller = who.length ? null
        : unlinkedSellerOf(r.seller, r.userId ? 'no_profile' : !r.seller || r.seller === NO_MANGO_SELLER ? 'no_seller' : 'not_linked');
      const buyer = leadShown(deal?.leadId ?? ev?.leadIds[0]);
      // the buyer's phone is on our deal, and only for a reader who may open that deal
      const phone = deal && dealInSight(deal) ? deal.customerPhone?.trim() || null : null;
      const m: MangoFact = {
        ...NO_FACT, id: i.id, date: i.date, project: r.project, floor: deal?.floor?.trim() || null, roomType: r.type, size: r.size, value: r.value ?? 0, sellerName: seller,
        agencyName: agency, agentName: hit?.agentName?.trim() || null, agencyFrom: hit?.from ?? null, number: r.number, bookingId: r.bookingId, leadId: buyer,
        agencyId: hit?.agencyId ?? null, people: who, teams: teamsOf(who), projects: [r.project], building: r.building, unit: r.room, customer: r.customer,
        phone, saleStatuses: ['won'], texts: [], unlinkedSeller,
      };
      m.texts = [m.project, m.unit, m.roomType, m.sellerName, m.agencyName, m.agentName, m.customer, m.number, m.date];
      mango.push(m);
      const s: SaleFact = {
        ...NO_FACT, id: i.id, source: 'mango', date: i.date, basis: 'book', dealId: r.bookingId, number: r.number, bookingNo: deal?.bookingNo ?? null,
        project: r.project, floor: m.floor, roomType: r.type, size: r.size != null ? String(r.size) : null, units: r.units || 1, value: r.value ?? 0, rentalValue: 0, rental: false,
        agencyName: agency, agentName: m.agentName, agencyFrom: m.agencyFrom, sellerName: seller,
        closerName: r.closer ?? userName(deal?.closerId), customerName: r.customer, leadId: buyer, stage: 'Sold in Mango', sellerId: i.people[0] ?? null,
        agencyId: m.agencyId, people: who, teams: m.teams, projects: [r.project], building: r.building, unit: r.room, customer: r.customer, phone, saleStatuses: ['won'], texts: [],
        unlinkedSeller,
      };
      s.texts = [s.project, s.building, s.unit, s.roomType, s.agencyName, s.agentName, s.sellerName, s.closerName, s.customerName, s.number, s.stage, s.date];
      mangoSales.push(s);
    }
    // a won deal Mango has is counted once, as Mango's room on Mango's book date, whatever the period
    const live = ledger.rooms.mango.filter((r) => !r.cancelled);
    const dead = ledger.rooms.mango.filter((r) => r.cancelled);
    const liveIndex = indexMango(live);
    const deadIndex = indexMango(dead);
    const onRooms = new Set(roomDealIds);
    const merged = mergeSold(mangoSales, dealSales, (s): InMango => {
      if (!ledger.rooms.mangoOn) return 'no';
      if (s.dealId && onRooms.has(s.dealId)) return 'yes';
      const d = s.dealId ? wonById.get(s.dealId) : undefined;
      if (!d) return 'no';
      const probe = { id: d.id, bookingNo: d.bookingNo, projectName: s.project, unit: d.unit || s.unit, customerName: d.customerName, value: contractValueOf(d) };
      if (matchDeal(probe, liveIndex, { connected: true, rows: live.length }).docno) return 'yes';
      if (matchDeal(probe, deadIndex, { connected: true, rows: dead.length }).docno) return 'cancelled';
      return 'no';
    });

    const taskFacts: TaskFact[] = tasks.map((t) => {
      const who = uniq([t.assignedToId, ...(t.assigneeIds ?? [])]);
      const state = taskStateOf(t, today);
      const leadId = t.customerLeadId && (!leadIdsInSight || leadIdsInSight.has(t.customerLeadId)) ? t.customerLeadId : null;
      const f: TaskFact = {
        ...NO_FACT, id: t.id, title: t.title, due: dateOnly(t.dueDate), time: t.dueTime ?? null, state, assigneeNames: who.map(nameOf).filter((x): x is string => !!x),
        agencyName: agencyName(t.agencyId), leadId, dealId: t.dealId, daysOverdue: taskDaysLate(t, today), doneAt: day(t.doneAt), tag: words(t.tag), priority: t.priority,
        agencyId: t.agencyId, people: who, teams: teamsOf(who), projects: t.projectName ? [t.projectName] : [], unit: t.unitNo, customer: t.customerName, texts: [],
      };
      f.texts = [f.title, ...f.assigneeNames, f.agencyName, f.customer, t.projectName, t.unitNo, f.tag, TASK_STATE_LABEL[state]];
      return f;
    });

    // ── the agencies of the scorecard ──
    const lastContact = new Map<string, string>();
    const later = (m: Map<string, string>, id: string | null | undefined, d: string | null) => { if (id && d && d <= to && d > (m.get(id) ?? '')) m.set(id, d); };
    for (const g of lastPlans) later(lastContact, g.agencyId, dateOnly(g._max?.planDate ?? null));
    for (const g of lastCalls) later(lastContact, g.agencyId, day(g._max?.startedAt ?? null));
    for (const g of lastMarks) later(lastContact, g.agencyId, dateOnly(g._max?.date ?? null));
    for (const g of lastOffice) later(lastContact, g.agencyId, day(g._max?.visitAt ?? null));
    const lastCustomer = new Map<string, string>();
    for (const g of lastLeadMade) later(lastCustomer, g.agencyId, day(g._max?.createdAt ?? null));
    for (const g of lastLeadOriginal) later(lastCustomer, g.agencyId, day(g._max?.originalCreatedAt ?? null));
    const listed = new Set(baseAgencies.map((a) => a.id));
    const agencies: AgencyInfo[] = agencyRows.map((a) => ({
      id: a.id, name: a.name, code: a.code, active: a.status === 'active', listed: listed.has(a.id),
      sellerIds: [...a.assignments].sort((x, y) => (x.role === 'main' ? 0 : 1) - (y.role === 'main' ? 0 : 1) || x.assignedAt.getTime() - y.assignedAt.getTime())
        .map((x) => x.employeeId).filter((id) => directory.get(id)?.isActive !== false),
      createdAt: day(a.originalCreatedAt ?? a.createdAt), lastContact: lastContact.get(a.id) ?? null, lastCustomer: lastCustomer.get(a.id) ?? null,
    }));

    // ── the notes that no filter changes ──
    if (ledger.status.incomplete || reads.incomplete) {
      notes.push(`Some records could not be read (${uniq([...ledger.status.missing, ...reads.missing]).join(', ')}): the figures that use them are short.`);
    }
    if (!ledger.rooms.mangoOn) notes.push('Mango is not connected: the units sold are the won deals on the deal board only.');
    if (undated) notes.push(`${undated} won deal${undated === 1 ? ' has' : 's have'} no date at all (no sale, contract, booking or won date) and ${undated === 1 ? 'is' : 'are'} in no period.`);

    // ── the pickers that no filter changes ──
    const peopleInfo: PersonInfo[] = ledger.people
      .filter((p) => !people || people.includes(p.id))
      .map((p) => ({ id: p.id, name: p.name, teamId: p.teamId, team: p.team?.name ?? null, sells: sells(p) }));
    const teamNames = new Map<string, string>();
    for (const p of ledger.people) if (p.teamId && p.team?.name && (!people || people.includes(p.id))) teamNames.set(p.teamId, p.team.name);

    return {
      reader,
      range: { from, to, today },
      sees: !people ? 'company' : people.length > 1 ? 'team' : 'self',
      notesHead: notes,
      notesTail: ['Holdings and reservations are what is on the deal board now: the dates do not hide them.', LEGACY_BASIS],
      agencyNote: agencies.length > OVERVIEW_AGENCY_ROWS ? agencyTableNote(OVERVIEW_AGENCY_ROWS, agencies.length) : null,
      activities,
      recent,
      weekStart: weekStartOf(today),
      monthStart: monthStartOf(today),
      followUps,
      customers,
      followUpDue,
      holds,
      sales: merged.sales,
      cancelledInMango: merged.cancelledInMango,
      mango,
      mangoConnected: ledger.rooms.mangoOn,
      tasks: taskFacts,
      agencies,
      people: peopleInfo,
      inSight: people,
      sellerLinks: reader.sellerLinks,
      projectNames: projects.filter((p) => p.status !== 'inactive').map((p) => p.name.trim()),
      teams: [...teamNames].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
      agencyChoices: agencyRows.filter((a) => a.status === 'active' || referenced.includes(a.id)).map((a) => ({ id: a.id, name: a.name, code: a.code }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  /**
   * The calls, messages and visits of a ledger, with what the ledger does not carry read from the
   * records themselves - the channel, the outcome, who was met, the follow-up - in one query per
   * kind of record. Only the reader's people's work.
   */
  private async activities(ledger: Ledger, reader: Reader, today: string, reads: ReadTally) {
    const people = reader.people;
    const items = ledger.items.filter((i) => activityTypeOf(i.kinds) && (!people || i.people.some((p) => people.includes(p))));
    const idsOf = (s: WorkItem['source']) => uniq(items.filter((i) => i.source === s).map((i) => i.recordId));
    const planIds = idsOf('plan');
    const visitIds = idsOf('office_visit');
    const apptIds = idsOf('appointment');
    const callIds = idsOf('phone');
    const [plans, visits, appts, calls, fus] = await Promise.all([
      planIds.length ? this.prisma.visitPlan.findMany({ where: { id: { in: planIds } }, select: PLAN_DETAIL }).catch(reads.emptyOn('the activity reports')) : [],
      visitIds.length ? this.prisma.officeVisit.findMany({
        where: { id: { in: visitIds } },
        select: {
          id: true, agencyStaffId: true, saleId: true, saleIds: true, interestedProjects: true, visitProjectIds: true, projectId: true, discussionTopics: true,
          result: true, feedback: true, nextAction: true, nextVisitDate: true, followUpRequired: true, purpose: true, customerPhone: true, unitNo: true, leadId: true,
        },
      }).catch(reads.emptyOn('the office visits')) : [],
      apptIds.length ? this.prisma.appointment.findMany({
        where: { id: { in: apptIds } }, select: { id: true, contactPerson: true, purpose: true, projectName: true, projectId: true, leadId: true },
      }).catch(reads.emptyOn('the appointments')) : [],
      callIds.length ? this.prisma.callHistory.findMany({
        where: { id: { in: callIds } }, select: { id: true, leadId: true, summary: true, followUp: true, durationSec: true },
      }).catch(reads.emptyOn('the phone log')) : [],
      planIds.length || visitIds.length ? this.prisma.sellerFollowUp.findMany({
        where: { OR: [{ originType: 'visit_plan', originId: { in: planIds } }, { originType: 'office_visit', originId: { in: visitIds } }] },
        select: { id: true, originType: true, originId: true, taskId: true, employeeId: true, action: true, dueAt: true, closedAt: true },
      }).catch(reads.emptyOn('the follow-ups')) : [],
    ]);
    const staffIds = uniq(visits.map((v) => v.agencyStaffId));
    const projIds = uniq([...visits.flatMap((v) => [v.projectId, ...(v.visitProjectIds ?? [])]), ...appts.map((a) => a.projectId)]);
    const taskIds = uniq(fus.map((f) => f.taskId));
    const receivers = uniq(visits.flatMap((v) => [v.saleId, ...(v.saleIds ?? [])]));
    const [staff, projs, fuTasks, receiverNames] = await Promise.all([
      staffIds.length ? this.prisma.agencyStaff.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true, position: true } }).catch(reads.emptyOn('the agency staff')) : [],
      projIds.length ? this.prisma.project.findMany({ where: { id: { in: projIds } }, select: { id: true, name: true } }).catch(reads.emptyOn('the projects')) : [],
      taskIds.length ? this.prisma.task.findMany({ where: { id: { in: taskIds } }, select: { id: true, status: true, dueDate: true, carryCount: true } }).catch(reads.emptyOn('the follow-up tasks')) : [],
      this.userNames(receivers.filter((u) => !ledger.personOfUser.has(u)), reads),
    ]);
    const plan = new Map(plans.map((p) => [p.id, p]));
    const visit = new Map(visits.map((v) => [v.id, v]));
    const appt = new Map(appts.map((a) => [a.id, a]));
    const call = new Map(calls.map((c) => [c.id, c]));
    const staffName = new Map(staff.map((s) => [s.id, joinText([s.name, s.position], ', ')]));
    const projName = new Map(projs.map((p) => [p.id, p.name]));
    const taskOf = new Map(fuTasks.map((t) => [t.id, t]));
    const personName = new Map(ledger.people.map((p) => [p.id, p.name]));
    const userName = (u: string) => personName.get(ledger.personOfUser.get(u) ?? '') ?? receiverNames.get(u) ?? null;
    const fuState = new Map<string, { state: 'open' | 'done' | 'overdue'; due: string | null }>();
    const followUps: { id: string; activityId: string; taskId: string | null; employeeId: string | null; action: string | null; due: string | null; closedAt: string | null; state: 'open' | 'done' | 'overdue' }[] = [];
    const itemOfOrigin = new Map(items.filter((i) => i.source === 'plan' || i.source === 'office_visit').map((i) => [`${i.source === 'plan' ? 'visit_plan' : 'office_visit'}:${i.recordId}`, i]));
    for (const fu of fus) {
      const due = day(fu.dueAt);
      const state = followUpStateOf({ closedAt: fu.closedAt, dueDay: due }, fu.taskId ? taskOf.get(fu.taskId) : null, today);
      fuState.set(`${fu.originType}:${fu.originId}`, { state, due });
      const it = itemOfOrigin.get(`${fu.originType}:${fu.originId}`);
      if (it) followUps.push({ id: fu.id, activityId: it.id, taskId: fu.taskId, employeeId: fu.employeeId, action: fu.action ? nextActionLabel(fu.action) : null, due, closedAt: day(fu.closedAt), state });
    }
    const leadOk = (id: string | null | undefined) => (id && (!reader.leadIds || reader.leadIds.has(id)) ? id : null);

    const facts: ActivityFact[] = items.map((i) => {
      const type = activityTypeOf(i.kinds)!;
      const p = i.source === 'plan' ? plan.get(i.recordId) : undefined;
      const v = i.source === 'office_visit' ? visit.get(i.recordId) : undefined;
      const a = i.source === 'appointment' ? appt.get(i.recordId) : undefined;
      const c = i.source === 'phone' ? call.get(i.recordId) : undefined;
      const fu = fuState.get(`${i.source === 'plan' ? 'visit_plan' : 'office_visit'}:${i.recordId}`);
      const channel = type === 'comm'
        ? channelOf({ source: i.source, kinds: i.kinds, platform: p?.communicationPlatform, markType: i.source === 'matrix' && i.kinds.includes('text_agency') ? 'line' : null })
        : null;
      const projectNames = uniq([...(v?.interestedProjects ?? []), ...(v?.visitProjectIds ?? []).map((id) => projName.get(id)), v?.projectId ? projName.get(v.projectId) : null,
        a?.projectName, a?.projectId ? projName.get(a.projectId) : null, ...(i.source === 'office_visit' || i.source === 'appointment' ? [] : (i.project ?? '').split(', '))]);
      const purpose = p ? joinText(uniq([...(p.purpose ?? []), ...(p.report?.purposes ?? []), p.actionType]).map(words), ', ')
        : v ? joinText(String(v.purpose ?? '').split(',').map(words), ', ') : a ? words(a.purpose) : null;
      const result = p ? joinText([words(p.outcome), p.outcomeNote, p.report?.summary])
        : v ? joinText([v.result, v.feedback, (v.discussionTopics ?? []).length ? `Discussed: ${(v.discussionTopics ?? []).join(', ')}` : null])
          : c ? joinText([c.summary]) : i.written;
      const followUpNote = p ? joinText([p.nextActionType ? nextActionLabel(p.nextActionType) : null, p.report?.actionPlan])
        : v ? joinText([v.nextAction, v.followUpRequired === true ? 'Follow-up required' : null]) : c ? c.followUp?.trim() || null : null;
      const followUpDue = fu?.due ?? (p ? day(p.nextActionAt) ?? dateOnly(p.report?.nextVisitDate ?? null) : v ? dateOnly(v.nextVisitDate) : null);
      const contact = p ? joinText([p.report?.recipientName, p.checkin?.contactName], ', ')
        : v ? (v.agencyStaffId ? staffName.get(v.agencyStaffId) ?? null : null) : a ? a.contactPerson : c ? i.customer : null;
      const receivedBy = v ? joinText(uniq([v.saleId, ...(v.saleIds ?? [])]).map(userName), ', ') : null;
      const what = i.kinds.map((k) => WORK_KIND_INFO[k].label).join(' · ');
      const leadId = leadOk(i.leadId ?? v?.leadId ?? a?.leadId ?? c?.leadId);
      const f: ActivityFact = {
        ...NO_FACT, type, id: i.id, source: i.source, recordId: i.recordId, date: i.date, time: i.time, agencyName: i.agencyText, agencyCode: null, sellerNames: [],
        what, call: type === 'comm' && isCall(i.kinds), text: type === 'comm' && isText(i.kinds), leadId, contact, purpose, result,
        projectsText: projectNames.join(', ') || null, receivedBy, followUpNote, followUpDue, followUpState: fu?.state ?? null, reportState: i.reportState, bookingId: i.bookingId,
        agencyId: i.agencyId, people: i.people, teams: uniq(i.people.map((id) => ledger.people.find((x) => x.id === id)?.teamId)),
        projects: type === 'visitedUs' ? projectNames : [], unit: v?.unitNo ?? (type === 'visitedUs' ? i.room : null), customer: i.customer, phone: v?.customerPhone ?? null,
        kinds: i.kinds, channel, texts: [],
      };
      f.texts = [f.date, f.time, f.what, f.contact, f.purpose, f.result, f.projectsText, f.receivedBy, f.followUpNote, f.customer, i.written, i.sellerText];
      return f;
    });
    return { facts, followUps };
  }

  /** What each customer reached, read for all of them at once (intelligence.rules.ts `journeyOf`). */
  private async journeyEvidence(leadIds: string[], reads: ReadTally) {
    const empty = { deals: new Map<string, JourneyDeal[]>(), visits: new Map<string, { unitNo: string | null; site: boolean }[]>(), attended: new Set<string>(), tasks: new Set<string>(), calls: new Set<string>(), moves: new Map<string, { newStage: string; newSubStatus: string | null }[]>() };
    if (!leadIds.length) return empty;
    const [deals, visits, appts, tasks, calls] = await Promise.all([
      this.prisma.booking.findMany({
        where: { AND: [NOT_LEGACY, { leadId: { in: leadIds }, deletedAt: null }] },
        select: { id: true, leadId: true, status: true, subStatus: true, bookingDate: true, viewingDate: true, nextFollowUpAt: true, reportStatus: true, unit: true, projectName: true, projectId: true, interestedProjects: true },
      }).catch(reads.emptyOn('the customers\' deals')),
      this.prisma.officeVisit.findMany({ where: { leadId: { in: leadIds }, deletedAt: null }, select: { leadId: true, unitNo: true, visitType: true, meetingMode: true } })
        .catch(reads.emptyOn('the customers\' office visits')),
      this.prisma.appointment.groupBy({ by: ['leadId'], where: { leadId: { in: leadIds }, deletedAt: null, status: { in: [...ATTENDED_APPOINTMENT_STATUSES] } }, _count: { _all: true } })
        .catch(reads.emptyOn('the customers\' appointments')),
      this.prisma.task.groupBy({ by: ['customerLeadId'], where: { customerLeadId: { in: leadIds } }, _count: { _all: true } }).catch(reads.emptyOn('the customers\' tasks')),
      this.prisma.callHistory.groupBy({ by: ['leadId'], where: { leadId: { in: leadIds } }, _count: { _all: true } }).catch(reads.emptyOn('the customers\' calls')),
    ]);
    const dealIds = deals.map((d) => d.id);
    const moves = dealIds.length
      ? await this.prisma.leadStatusHistory.findMany({ where: { bookingId: { in: dealIds } }, select: { bookingId: true, newStage: true, newSubStatus: true } })
        .catch(reads.emptyOn('the customers\' deal history'))
      : [];
    const out = { ...empty, deals: new Map<string, JourneyDeal[]>(), visits: new Map<string, { unitNo: string | null; site: boolean }[]>(), moves: new Map<string, { newStage: string; newSubStatus: string | null }[]>() };
    for (const d of deals) if (d.leadId) out.deals.set(d.leadId, [...(out.deals.get(d.leadId) ?? []), d]);
    for (const v of visits) if (v.leadId) out.visits.set(v.leadId, [...(out.visits.get(v.leadId) ?? []), { unitNo: v.unitNo, site: v.visitType === 'site_visit' || v.meetingMode === 'project_visit' }]);
    out.attended = new Set(appts.map((a) => a.leadId).filter((x): x is string => !!x));
    out.tasks = new Set(tasks.map((t) => t.customerLeadId).filter((x): x is string => !!x));
    out.calls = new Set(calls.map((c) => c.leadId).filter((x): x is string => !!x));
    for (const m of moves) out.moves.set(m.bookingId, [...(out.moves.get(m.bookingId) ?? []), m]);
    return out;
  }

  /** One customer (a group of leads that are one person) as a fact. */
  private customerFact(
    group: (LeadRow & { registeredAt: string })[],
    ctx: {
      wonLeads: Set<string>; journey: Awaited<ReturnType<IntelligenceService['journeyEvidence']>>; stageByKey: Map<string, { label: string; isWon: boolean; isLost: boolean }>;
      directory: Map<string, Person>; empOfUser: (u: string | null | undefined) => string | null; agencyName: (id: string | null | undefined) => string | null; withJourney: boolean;
    },
  ): CustomerFact {
    const rep = group[0];
    const ids = group.map((l) => l.id);
    const agencyId = group.find((l) => l.agencyId)?.agencyId ?? null;
    const people = uniq(group.flatMap((l) => [...(l.ownerIds ?? []), ...(l.closerIds ?? []).map((id) => (ctx.directory.has(id) ? id : ctx.empOfUser(id)))]));
    const deals = ids.flatMap((id) => ctx.journey.deals.get(id) ?? []);
    const visits = ids.flatMap((id) => ctx.journey.visits.get(id) ?? []);
    const bought = ids.some((id) => ctx.wonLeads.has(id));
    const status = customerStatusOf(group, bought);
    const projects = uniq(group.flatMap((l) => (l.interestedProjects?.length ? l.interestedProjects : l.qualProject ? [l.qualProject] : [])).map((x) => x.trim()));
    const moves = deals.flatMap((d) => ctx.journey.moves.get(d.id) ?? []);
    const followStatus = (s: string | null | undefined) => /follow_up/.test(String(s ?? ''));
    const visited = visits.length > 0 || ids.some((id) => ctx.journey.attended.has(id));
    const steps = ctx.withJourney ? journeyOf({
      introduced: !!agencyId,
      assigned: people.length > 0,
      project: projects.length > 0 || deals.some((d) => d.projectId || d.projectName || d.interestedProjects?.length),
      contacted: group.some((l) => l.firstContactedAt || l.lastContactedAt) || ids.some((id) => ctx.journey.calls.has(id)),
      showroom: visited,
      viewing: deals.some((d) => d.viewingDate) || visits.some((v) => v.unitNo || v.site),
      followUp: ids.some((id) => ctx.journey.tasks.has(id)) || group.some((l) => l.nextFollowUpAt || followStatus(l.reportStatus))
        || deals.some((d) => d.nextFollowUpAt || followStatus(d.reportStatus)),
      reservation: deals.some((d) => d.bookingDate || holdingSideOf(d.status, d.subStatus) === 'reservation' || (BOOKED_STAGES as readonly string[]).includes(d.status))
        || moves.some((m) => (m.newStage === MERGED_STAGE && m.newSubStatus === 'reservation') || (BOOKED_STAGES as readonly string[]).includes(m.newStage)),
      holding: deals.some((d) => { const s = holdingSideOf(d.status, d.subStatus); return s === 'holding' || s === 'unsorted'; })
        || moves.some((m) => { const s = holdingSideOf(m.newStage, m.newSubStatus); return s === 'holding' || s === 'unsorted'; }),
      sold: status === 'customer',
      lost: status === 'lost',
    }) : [];
    const sellerNames = people.map((id) => ctx.directory.get(id)?.name).filter((x): x is string => !!x);
    const unitsViewed = uniq([...deals.filter((d) => d.viewingDate).map((d) => d.unit?.trim()), ...visits.map((v) => v.unitNo?.trim())]);
    const latest = (xs: (Date | null)[]) => xs.filter((x): x is Date => !!x).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    const nextFollowUp = group.map((l) => l.nextFollowUpAt).filter((x): x is Date => !!x).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
    const phone = rep.mobile || rep.phone || null;
    const name = rep.name?.trim() || joinText([rep.firstName, rep.lastName], ' ') || 'Name not recorded';
    const f: CustomerFact = {
      ...NO_FACT, id: rep.id, leadIds: ids, name, phoneShown: phone, agencyName: ctx.agencyName(agencyId), sellerNames,
      registered: bangkokToday(new Date(rep.registeredAt)), introduced: !!agencyId, status, bought: status === 'customer', steps, visited, unitsViewed,
      lastContact: day(latest(group.map((l) => l.lastContactedAt))), nextFollowUp: day(nextFollowUp),
      agencyId, people, teams: uniq([...people.map((id) => ctx.directory.get(id)?.teamId), ...group.map((l) => l.teamId)]), projects,
      customer: name, phone, customerStatus: status,
      saleStatuses: uniq(deals.map((d) => saleStatusOf(ctx.stageByKey.get(d.status), !!holdingSideOf(d.status, d.subStatus)))),
      texts: [],
    };
    f.texts = [f.name, phone, f.agencyName, ...sellerNames, ...projects, CUSTOMER_STATUS_LABEL[status], ...unitsViewed, f.registered];
    return f;
  }

  /** The rooms of the deals (size, floor, building) and when each hold began and was first reserved. */
  private async roomsOf(deals: DealRow[], reads: ReadTally) {
    const unitIds = uniq(deals.flatMap((d) => [d.unitId, ...(d.unitIds ?? [])]));
    const holdIds = deals.filter((d) => holdingSideOf(d.status, d.subStatus)).map((d) => d.id);
    const [units, history] = await Promise.all([
      unitIds.length ? this.prisma.unit.findMany({
        where: { id: { in: unitIds } },
        select: { id: true, project: true, building: true, floor: true, room: true, roomType: true, size: true, status: true, priceTC: true, priceFQ: true, priceTQ: true },
      }).catch(reads.emptyOn('the rooms')) : [],
      holdIds.length ? this.prisma.leadStatusHistory.findMany({
        where: { bookingId: { in: holdIds } }, orderBy: { changedAt: 'desc' }, select: { bookingId: true, oldStage: true, newStage: true, newSubStatus: true, changedAt: true },
      }).catch(reads.emptyOn('the deal board history')) : [],
    ]);
    const byDeal = new Map<string, typeof history>();
    for (const h of history) byDeal.set(h.bookingId, [...(byDeal.get(h.bookingId) ?? []), h]);
    const enteredAt = new Map<string, Date>();
    const firstBooked = new Map<string, Date>();
    for (const [id, list] of byDeal) {
      const at = enteredBucketAt(list);
      if (at) enteredAt.set(id, at);
      // booking-list.rules `bookedMoveWhere`: reserved on the merged column, or a booked stage
      const booked = list.filter((m) => (m.newStage === MERGED_STAGE && m.newSubStatus === 'reservation') || (BOOKED_STAGES as readonly string[]).includes(m.newStage));
      const first = booked[booked.length - 1];
      if (first) firstBooked.set(id, first.changedAt);
    }
    return {
      units: new Map(units.map((u) => [u.id, u])),
      unitInfo: new Map(units.map((u) => [u.id, { project: u.project, room: u.room, roomType: u.roomType, status: u.status, price: u.priceTC ?? u.priceFQ ?? u.priceTQ ?? null }])),
      enteredAt,
      firstBooked,
    };
  }

  private async userNames(ids: string[], reads: ReadTally): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const rows = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }).catch(reads.emptyOn('staff names'));
    return new Map(rows.map((u) => [u.id, u.name]));
  }
}

type JourneyDeal = {
  id: string; leadId: string | null; status: string; subStatus: string | null; bookingDate: Date | null; viewingDate: Date | null; nextFollowUpAt: Date | null;
  reportStatus: string | null; unit: string | null; projectName: string | null; projectId: string | null; interestedProjects: string[];
};

const sells = (p: Person) => p.isActive && !!p.userId && (SELLING_POSITIONS as readonly string[]).includes(p.position ?? '');

export function figureOf(v: unknown): Figure {
  if (typeof v === 'string' && (FIGURES as readonly string[]).includes(v)) return v as Figure;
  throw new BadRequestException(`Ask for one of the figures: ${FIGURES.join(', ')}.`);
}
