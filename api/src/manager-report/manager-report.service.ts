import { BadRequestException, ForbiddenException, Injectable, Logger, Optional } from '@nestjs/common';
import { CustomerSightService } from '../common/customer-sight';
import { NOT_ALLOWED_MESSAGE, NOT_YOUR_TEAM_MESSAGE, WorkVisibilityService } from '../common/work-visibility';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { auditQuietly } from '../audit/audit-changes';
import { RequestUser } from '../common/current-user.decorator';
import { progressOf } from '../common/activity-progress';
import { type LeadBrief, leadReader, readLeadBriefs } from '../common/lead-brief';
import { ReadTally } from '../common/partial-read';
import { planTypeLabel } from '../common/report-types';
import { PLAN_WRITTEN_SELECT, planWritten, readPlanConversations } from '../common/written-report';
import { bangkokToday, businessInstants, dayRangeFilter, isDayString } from '../common/day-range';
import { SELLING_POSITIONS, isSellingPosition } from '../common/positions';
import { sumMoney } from '../common/money';
import { Crm360Service } from '../crm360/crm360.service';
import { ManagementService, MGMT_TASKS, peopleOn } from '../management/management.service';
import { CLOSED_TASK_STATUSES, isTaskOverdue, overdueTaskWhere } from '../task/task-overdue.rules';
import { AGENDA_TOPICS } from '../meetings/meeting-week.rules';
import { seenBy } from '../task/task-private.rules';
import {
  SELLER_ACTIVITY_BUCKETS, SellerActivityBucket, SellerActivitySplit, addToSplit, emptySplit, isDonePlan, isPlannedPlan,
  sellerActivityBucket,
} from '../dashboard/seller-activity-split';
import { isRental, rentalValueOf, salesValueOf } from '../deals/deal-kind';
import { reportsFor } from '../visit/visit-attendees.rules';
import type { RoomRow } from '../work-ledger/room-sales.rules';
import { byPerson, sumOf } from '../work-ledger/work-ledger.rules';
import { WorkLedgerService, type ItemQuery } from '../work-ledger/work-ledger.service';
import {
  ALL_TEAMS, DealMove, MISSED_CALL_STATUSES, callsBySeller, cleanTarget, contactSource, dealMoveOf, eachDay, latestMovePerDeal,
  addMonths, holdSegments, ledgerVisitRow, monthEndOf, monthOf, monthStartOf, monthsEndingAt, moveStands, onHoldDuring, platformKey,
  reportsWithoutLoggedCall, type StageChange, targetAsOf, targetRecord, teamTarget, visitDayOf, visitsNoPlanHolds, withSellerWork,
  TARGET_TOPICS, TOPIC_FIELDS, type TopicField, type TopicTargets, topicFigures,
} from './manager-report.rules';
import { HOLDING_STAGE_KEYS } from '../deals/holding-bucket.rules';
import { connectedCallWhere } from '../calling/agency-phone-match.rules';
import { PERIOD_RE, TargetListChange, onTargetList, targetListChange, targetListDecisions } from './target-list.rules';
import { AGENCY_TEAM, onAgencyTeam } from './agency-team.rules';

/** A person of the report, as every part of it reads one. */
const PERSON_SELECT = {
  id: true, name: true, code: true, position: true, userId: true, teamId: true, photoUrl: true,
  team: { select: { name: true } }, user: { select: { photoUrl: true } },
} as const;

/** The two Freya reports the Marketing Report links to (web/src/pages/MarketingReportPage.tsx). */
const FREYA_LINKS = [
  { label: 'Freya Online Manager', url: 'https://claude.ai/artifact/X6rNjb5UqjgKVVbGQuosEa' },
  { label: 'GTG Freya Content Studio', url: 'https://claude.ai/artifact/TWjjDWCaANcguSbnvDYDvq' },
];

const PLAN_SELECT = {
  id: true, planDate: true, planTime: true, status: true, outcome: true, employeeId: true,
  workflowTemplate: true, actionType: true, communicationType: true, plannedCommunicationType: true,
  communicationPlatform: true, communicationPlatformOther: true,
  employee: { select: { name: true } },
  agency: { select: { id: true, code: true, name: true } },
  attendees: { select: { employeeId: true } },
  ...PLAN_WRITTEN_SELECT,
  report: { select: { ...PLAN_WRITTEN_SELECT.report.select, recipientName: true } },
  checkin: { select: { checkinAt: true, photos: { select: { url: true }, take: 8 }, _count: { select: { photos: true } } } },
} as const;

type PlanPayload = Prisma.VisitPlanGetPayload<{ select: typeof PLAN_SELECT }>;
/** A plan as every list of the report shows it, with what the seller wrote. */
const planRowOf = (p: PlanPayload, talks: Map<string, string>, names: Map<string, string>, today: string) => ({
  id: p.id,
  date: p.planDate.toISOString().slice(0, 10),
  time: p.planTime ?? null,
  employeeId: p.employeeId,
  /** Everybody whose visit it is: the seller, and the colleagues who went along. */
  people: reportsFor(p.employeeId, p.attendees ?? []),
  seller: [p.employee?.name ?? names.get(p.employeeId) ?? '—', ...reportsFor(p.employeeId, p.attendees ?? []).filter((id) => id !== p.employeeId).map((id) => names.get(id))].filter(Boolean).join(', '),
  /** The same people with their names, so each shows with their face (2026-12-10). */
  faces: reportsFor(p.employeeId, p.attendees ?? []).map((id) => ({ employeeId: id, name: (id === p.employeeId ? p.employee?.name : null) ?? names.get(id) ?? '—' })),
  /** What a call or a text was made on (LINE, Mobile ...); null on a visit, or when nobody recorded it. */
  via: platformKey(p.communicationPlatform, p.communicationPlatformOther),
  /** Check-in photos taken on the visit. */
  photos: p.checkin?._count?.photos ?? 0,
  agencyId: p.agency?.id ?? null,
  agency: `${p.agency?.code ?? ''} ${p.agency?.name ?? ''}`.trim() || '—',
  type: planTypeLabel(p),
  status: p.status,
  outcome: p.outcome ?? null,
  done: isDonePlan(p),
  reportComplete: !!p.report,
  ...progressOf(p, today),
  summary: p.report?.summary ?? null,
  written: planWritten(p, talks.get(p.id)),
  recipient: p.report?.recipientName ?? null,
});

/** A guard on the reads that are summed in memory, not a working limit: a busy year is far below it. */
const READ_GUARD = 50_000;
/** Months a target history shows at a time (`targetHistory`): one read of the work ledger for all six. */
const HISTORY_MONTHS = 6;

/** What each figure counts, in words the page shows under the figure. */
const COUNTING = {
  visitors: 'Office visits recorded in the period, as CRM 360 counts them (new-agency visits are listed apart).',
  agencyVisits: "Visits to an agency's office from the team's plans and reports, appointments to visit an agency that took place, and V ticked on the Agency Matrix with no plan behind it - one visit in more than one of them is counted once. Made = checked in, reported or finished; a visit made without a report is counted and marked in red. Each visit counts on the day it really happened: the day of its check-in, or the day it was planned for when it was made without one.",
  calls: "Calls and messages from the team's plans and reports, and below them the phone call log. Made = recorded, reported or finished; a report that is missing is marked in red.",
  everyCall: 'Every call once: each call in the phone log (in and out, answered or not), and each call a seller reported that the phone log does not hold - a call plan made, or C ticked on the Agency Matrix with no plan behind it. A reported call is the same call as an answered outgoing call the phone log has from that seller to that agency on that day. Texts are counted apart, and so is a Call / Text the seller has not said was a call.',
  onHold: 'Deals on hold at any time on these days (Holding, or Holding / Reservation with no side chosen, as the deal board counts them), rebuilt from each deal\'s stage history. A stage change the history did not record is taken from the date the deal\'s stage last changed; a deal with no history counts from that date. Deleted deals and legacy imports are not counted.',
  onlineLeads: 'Customers registered in the period with lead type Online, as the Dashboard counts new leads.',
  marketing: 'Meta ad spend and impressions by day, from the same synced figures as the Marketing Report.',
  sales: 'Sold = rooms booked in Mango in the period (by book date), cancellations not counted, at the net price - the same figure as Deals Closed on CRM 360. Cancelled = sales Mango cancelled in the period. On hold, reserved and reservations cancelled come from the Booking system; the room size too.',
  salesFallback: 'Mango is not connected, so these are the deals moved to a won or a lost stage in Agency Care in the period and still there.',
  deals: 'Deals that moved on the deal board in the period, from their stage history; each deal once per move. Closed and Cancelled only while the deal is still there. A sale itself is counted above, from Mango.',
  tasks: 'Management tasks (the Management board), open and overdue by the shared overdue rule.',
  photos: 'Check-in photos on visit plans, and photo reports added to customers (their Photo report tab), in the period.',
  targets: "What each target means: agency visits office = visits made to an agency's office this month; agency visits us = visits an agency made to us this month (office visits by an agency, Agency Visits Us reports, showroom appointments that took place, U on the Agency Matrix); bring customer = customers who came this month, as the sellers' Have Customer column counts them; sales = rooms booked in Mango this month at the net price, as Deals Closed on CRM 360; calls = calls made to agencies this month, from the sellers' reports and the phone log. The KPI page counts the same. A team's target is the one set for the team, or the sum of its sellers' when none is set. The sellers are the month's target list: everybody who sells, less anybody taken off it in Set targets, plus anybody put on it there.",
} as const;

/** A deal as the report's deal lists show it. */
const DEAL_ROW_SELECT = {
  id: true, status: true, customerName: true, projectName: true, interestedProjects: true, unit: true, unitCount: true,
  sellingPrice: true, discount: true, dealType: true, rentMonthly: true, rentMonths: true,
  saleId: true, closerId: true, leadId: true, agencyId: true, agentName: true,
} as const;

const CALL_SELECT = {
  id: true, createdAt: true, startedAt: true, employeeId: true, contactName: true, toNumber: true, fromNumber: true,
  direction: true, status: true, durationSec: true, leadId: true, agencyId: true, campaignId: true, summary: true, followUp: true,
} as const;
type CallLogRow = Prisma.CallHistoryGetPayload<{ select: typeof CALL_SELECT }>;

/** The phone-log figures, and what each one counts. The list a figure opens reads the same condition. */
export const CALL_LOG_KINDS = ['all', 'outbound', 'missed'] as const;
export type CallLogKind = (typeof CALL_LOG_KINDS)[number];
const CALL_KIND_WHERE: Record<CallLogKind, Prisma.CallHistoryWhereInput> = {
  all: {},
  outbound: { direction: { not: 'inbound' } },
  missed: { status: { in: [...MISSED_CALL_STATUSES] } },
};
/** Rows one page of the phone log carries. */
const CALL_LOG_PAGE = 100;
/** Online leads one page carries. The figure above the list is counted by the database, never from it. */
const LEAD_PAGE = 100;

/**
 * An online lead as the report counts and lists it; the total, a channel and a seller use the one rule.
 * `team`: the people a team leader may see, when no one person is asked for.
 */
const onlineLeadWhere = (instants: { gte: Date; lt: Date }, employeeId?: string, team?: string[]) => ({
  createdAt: instants, dataScope: { not: 'legacy' }, leadType: 'online',
  ...(employeeId ? { ownerIds: { has: employeeId } } : team ? { ownerIds: { hasSome: team } } : {}),
});

/** The people a reader who is not a manager may open on this report: Employee ids and their User ids. */
type Reach = { employeeIds: string[]; userIds: string[]; teamIds: string[] };
/** A channel as the report names it; a lead saved without one is "unspecified". */
const channelName = (v: string | null | undefined) => (v ?? '').trim() || 'unspecified';
const LEAD_SELECT = { id: true, name: true, phone: true, mobile: true, onlineChannel: true, createdAt: true, ownerIds: true } as const;
type OnlineLead = Prisma.CustomerLeadGetPayload<{ select: typeof LEAD_SELECT }>;
/** `briefs` is null when the details could not be read: the page says so instead of "Not contacted". */
const leadRow = (l: OnlineLead, empName: Map<string, string>, briefs: Map<string, LeadBrief> | null) => ({
  id: l.id, name: l.name, phone: l.phone || l.mobile || null, brief: briefs?.get(l.id) ?? null, channel: l.onlineChannel ?? null, at: l.createdAt.toISOString(),
  owners: l.ownerIds.map((id) => empName.get(id)).filter(Boolean) as string[],
  /** The owners with their ids, for their faces (2026-12-10). */
  faces: l.ownerIds.filter((id) => empName.has(id)).map((id) => ({ employeeId: id, name: empName.get(id)! })),
});

export type ManagerReportQuery = { from?: string; to?: string; employeeId?: string };

@Injectable()
export class ManagerReportService {
  private readonly logger = new Logger(ManagerReportService.name);

  constructor(
    private prisma: PrismaService,
    private crm360: Crm360Service,
    private management: ManagementService,
    private ledger: WorkLedgerService,
    // Optional so a test can build the service with the four it reads; Nest always provides it.
    @Optional() private audit?: AuditService,
    // Who sees whom (common/customer-sight.ts). Global in the app; optional for the same reason.
    @Optional() private sightService?: CustomerSightService,
  ) {}

  private get sight(): CustomerSightService {
    return (this.sightService ??= new CustomerSightService(this.prisma, new WorkVisibilityService(this.prisma)));
  }

  /**
   * Whose work a reader may open here (owner, 2026-12-10). This report is open to the closer role,
   * and it named every customer and every seller's calls, leads and deals to every closer. Now:
   *
   *   manager, admin, super_admin     everybody (`reach: null`), as before
   *   the leader set on a team        their team; with nobody asked for, the team together
   *   anybody else                    themselves; with nobody asked for, their own report
   *
   * A person asked for outside that is refused in words, not quietly swapped for the reader.
   */
  private async reachFor(user: RequestUser, employeeId?: string): Promise<{ reach: Reach | null; employeeId?: string }> {
    const s = await this.sight.sightFor(user, { deals: false });
    if (s.all) return { reach: null, employeeId };
    const reach: Reach = { employeeIds: s.employeeIds, userIds: s.userIds, teamIds: s.teamIds };
    if (employeeId) {
      if (!reach.employeeIds.includes(employeeId)) throw new ForbiddenException(reach.teamIds.length ? NOT_YOUR_TEAM_MESSAGE : NOT_ALLOWED_MESSAGE);
      return { reach, employeeId };
    }
    if (reach.teamIds.length) return { reach };
    const me = reach.employeeIds[0];
    if (!me) throw new ForbiddenException('Your account is not linked to an employee record, so there is no work of yours to show. Ask an admin to link it.');
    return { reach, employeeId: me };
  }

  /**
   * The selling staff a report is about: everybody on the month's target list (target-list.rules.ts),
   * or the one person asked for - who may be off the list and still has a report of their own.
   * `changesOnFail`: the report goes on with the sellers by position when the list cannot be read,
   * and says it is incomplete; the Targets dialog does not, it would save against a wrong list.
   */
  private async people(period: string, employeeId?: string, changesOnFail?: (e: unknown) => TargetListChange[]) {
    const { decided, staff } = await this.targetList(period, changesOnFail);
    const sellers = staff.filter((e) => onTargetList(e.position, decided.get(e.id)));
    if (!employeeId) return { list: sellers, one: null as (typeof sellers)[number] | null };
    const one = sellers.find((e) => e.id === employeeId) ?? await this.prisma.employee.findFirst({
      where: { id: employeeId },
      select: PERSON_SELECT,
    });
    if (!one) throw new BadRequestException('That person is not in the staff list.');
    return { list: [one], one };
  }

  /** Per person, what the target list's changes say for a month (target-list.rules.ts). */
  private async listDecisions(period: string, changesOnFail?: (e: unknown) => TargetListChange[]) {
    const read = this.prisma.targetListEntry.findMany({
      where: { fromPeriod: { lte: period } },
      select: { employeeId: true, fromPeriod: true, onList: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    });
    return targetListDecisions(await (changesOnFail ? read.catch(changesOnFail) : read), period);
  }

  /** What the changes say for a month, and the staff who may be on its list: the sellers, and anybody put on it. */
  private async targetList(period: string, changesOnFail?: (e: unknown) => TargetListChange[]) {
    const decided = await this.listDecisions(period, changesOnFail);
    const added = [...decided].filter(([, on]) => on).map(([id]) => id);
    const staff = await this.prisma.employee.findMany({
      where: {
        isActive: true, userId: { not: null },
        OR: [{ position: { in: [...SELLING_POSITIONS] as never } }, ...(added.length ? [{ id: { in: added } }] : [])],
      },
      select: PERSON_SELECT,
      orderBy: { name: 'asc' },
    });
    return { decided, staff };
  }

  /** The asked days: yyyy-mm-dd, today when none is asked, as day keys and as Bangkok instants. */
  private rangeOf(q: ManagerReportQuery) {
    const today = bangkokToday();
    const from = q.from?.trim() || today;
    const to = q.to?.trim() || from;
    if (!isDayString(from) || !isDayString(to)) throw new BadRequestException('The report dates must be real days, yyyy-mm-dd.');
    const keys = dayRangeFilter(from, to, 'The report dates') as { gte: Date; lt: Date };
    return { today, from, to, keys, instants: businessInstants(keys) as { gte: Date; lt: Date } };
  }

  /**
   * The calls behind one phone-log figure, newest first, a page at a time (2026-12-08: "when we click
   * on the number it need to take us there"). The report itself carries only the first page of the
   * whole log, so a month's 200 missed calls could not be listed from it.
   */
  async callLog(user: RequestUser, q: ManagerReportQuery & { kind?: string; skip?: string }) {
    const kind = (q.kind?.trim() || 'all') as CallLogKind;
    if (!CALL_LOG_KINDS.includes(kind)) throw new BadRequestException('Ask for all, outbound or missed calls.');
    const skip = Math.max(0, Math.floor(Number(q.skip ?? 0)) || 0);
    const { instants } = this.rangeOf(q);
    const { reach, employeeId } = await this.reachFor(user, q.employeeId);
    const who = employeeId ? { employeeId } : reach ? { employeeId: { in: reach.employeeIds } } : {};
    const where: Prisma.CallHistoryWhereInput = { startedAt: instants, ...who, ...CALL_KIND_WHERE[kind] };
    const [total, rows] = await Promise.all([
      this.prisma.callHistory.count({ where }),
      this.prisma.callHistory.findMany({
        where, select: CALL_SELECT, orderBy: [{ startedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }], skip, take: CALL_LOG_PAGE,
      }),
    ]);
    return { kind, total, skip, rows: await this.describeCalls(rows, new ReadTally(this.logger, 'Manager Report call log')) };
  }

  /**
   * The deals on hold at any time in [from, to) - the "On hold" tile (owner, 2026-12-15, #4: "the deals
   * that were on hold on that day, not today's live state"). Rebuilt from what is stored:
   *
   *  - the deals that could have been: in the bucket now, a stage changed since `from` (a move the
   *    history did not record shows only there), or a history row since `from` that left the bucket;
   *  - each one's stage history, all of it, read into stretches by `holdSegments` and asked by
   *    `onHoldDuring` (manager-report.rules.ts). Deleted deals and legacy imports are left out, as on
   *    the board. Everybody's: the report narrows them to the reader's people.
   */
  private async dealsOnHold(from: Date, to: Date, reads: ReadTally) {
    const left = await this.prisma.leadStatusHistory.findMany({
      where: { changedAt: { gte: from }, oldStage: { in: HOLDING_STAGE_KEYS } }, select: { bookingId: true }, take: READ_GUARD,
    }).catch(reads.emptyOn('the deals on hold on these days'));
    const leftIds = [...new Set(left.map((r) => r.bookingId))];
    const deals = await this.prisma.booking.findMany({
      where: {
        deletedAt: null, dataScope: { not: 'legacy' }, createdAt: { lt: to },
        OR: [{ status: { in: HOLDING_STAGE_KEYS } }, { stageChangedAt: { gte: from } }, ...(leftIds.length ? [{ id: { in: leftIds } }] : [])],
      },
      select: { ...DEAL_ROW_SELECT, subStatus: true, createdAt: true, stageChangedAt: true, expireDate: true },
      take: READ_GUARD,
    }).catch(reads.emptyOn('the deals on hold on these days'));
    if (!deals.length) return [];
    const history = await this.prisma.leadStatusHistory.findMany({
      where: { bookingId: { in: deals.map((d) => d.id) } },
      select: { bookingId: true, changedAt: true, oldStage: true, oldSubStatus: true, newStage: true, newSubStatus: true },
      orderBy: { changedAt: 'asc' }, take: READ_GUARD,
    }).catch(reads.emptyOn('the deals on hold on these days'));
    const historyOf = new Map<string, StageChange[]>();
    for (const h of history) {
      const rows = historyOf.get(h.bookingId);
      if (rows) rows.push(h); else historyOf.set(h.bookingId, [h]);
    }
    return deals.flatMap((deal) => {
      const segments = holdSegments(deal, historyOf.get(deal.id) ?? []);
      const hold = onHoldDuring(segments, from, to);
      return hold ? [{ deal, hold }] : [];
    });
  }

  /**
   * The records behind a number of the sellers' table or a target: the items the work ledger counted,
   * newest first, with search. Everyone's for a manager; the people in their reach for anybody else.
   */
  async work(user: RequestUser, q: ItemQuery & { team?: string }) {
    const { reach, employeeId } = await this.reachFor(user, q.employeeId);
    const { team, ...asked } = q;
    // `?team=agency`: the records behind a total of the Agency sales team report, which counts the
    // records of anybody on that team (agency-team.rules.ts). Management only; a reader in reach keeps it.
    const scope = reach ? reach.employeeIds
      : team === AGENCY_TEAM ? (await this.agencyTeam(user, monthOf(asked.to?.trim() || bangkokToday()))).sellers.map((e) => e.id) : null;
    return this.ledger.list(employeeId === asked.employeeId ? asked : { ...asked, employeeId }, scope);
  }

  /**
   * The agency sales team of a month (agency-team.rules.ts `onAgencyTeam`), or the one person asked
   * for, for the Agency sales team report. That report is management's (owner, 2026-12-09): a reader
   * whose sight is not the whole company is refused in words, as `reachFor` refuses.
   */
  async agencyTeam(user: RequestUser, period: string, employeeId?: string, changesOnFail?: (e: unknown) => TargetListChange[]) {
    const { reach } = await this.reachFor(user, employeeId);
    if (reach) throw new ForbiddenException('The agency sales team report is for management.');
    const { list, one } = await this.people(period, employeeId, changesOnFail);
    return { sellers: one ? list : list.filter((e) => onAgencyTeam(e.position)), one };
  }

  /**
   * The online leads behind one channel, or of one seller, newest first, a page at a time
   * (2026-12-08: "if we click the number it need to open up"). Counted with the report's own rule; the
   * report carries only the newest leads of all channels together.
   */
  async onlineLeads(user: RequestUser, q: ManagerReportQuery & { channel?: string; skip?: string }) {
    const skip = Math.max(0, Math.floor(Number(q.skip ?? 0)) || 0);
    const channel = q.channel?.trim();
    const { reach, employeeId } = await this.reachFor(user, q.employeeId);
    const base = onlineLeadWhere(this.rangeOf(q).instants, employeeId, reach?.employeeIds);
    let where: Prisma.CustomerLeadWhereInput = base;
    if (channel) {
      // the report names a channel after trimming it, so ask which stored values carry that name
      const groups = await this.prisma.customerLead.groupBy({ by: ['onlineChannel'], where: base, _count: { _all: true } });
      const stored = groups.map((g) => g.onlineChannel).filter((v) => channelName(v) === channel);
      where = { ...base, OR: [{ onlineChannel: { in: stored.filter((v): v is string => v !== null) } }, ...(stored.includes(null) ? [{ onlineChannel: null }] : [])] };
    }
    const [total, leads] = await Promise.all([
      this.prisma.customerLead.count({ where }),
      this.prisma.customerLead.findMany({ where, select: LEAD_SELECT, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip, take: LEAD_PAGE }),
    ]);
    const ownerIds = [...new Set(leads.flatMap((l) => l.ownerIds))];
    const owners = ownerIds.length ? await this.prisma.employee.findMany({ where: { id: { in: ownerIds } }, select: { id: true, name: true } }) : [];
    const name = new Map(owners.map((e) => [e.id, e.name]));
    const reads = new ReadTally(this.logger, 'Manager Report');
    const briefs = await this.leadBriefs(user, leads, reads);
    return { total, skip, rows: leads.map((l) => leadRow(l, name, briefs)) };
  }

  /** Contacted or not, what was discussed, the next plan, the deal: what this person may read of each lead. */
  private leadBriefs(user: RequestUser, leads: OnlineLead[], reads: ReadTally): Promise<Map<string, LeadBrief> | null> {
    if (!leads.length) return Promise.resolve(new Map());
    const read = async () => {
      const [seenTasks, reader] = await Promise.all([seenBy(this.prisma, user.id), leadReader(this.prisma, user)]);
      return readLeadBriefs(this.prisma, leads.map((l) => l.id), { seenTasks, reader });
    };
    return reads.of<Map<string, LeadBrief> | null>('the details of the online leads', read(), null);
  }

  /** The calls as the page shows them: who called, whom, and how it ended. */
  private async describeCalls(rows: CallLogRow[], reads: ReadTally) {
    const idsOf = (pick: (c: CallLogRow) => string | null) => [...new Set(rows.map(pick).filter(Boolean))] as string[];
    const [empIds, leadIds, agencyIds] = [idsOf((c) => c.employeeId), idsOf((c) => c.leadId), idsOf((c) => c.agencyId)];
    const [emps, leads, agencies] = await Promise.all([
      empIds.length ? this.prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, name: true } }).catch(reads.emptyOn('staff names')) : [],
      leadIds.length ? this.prisma.customerLead.findMany({ where: { id: { in: leadIds } }, select: { id: true, name: true, agencyId: true, leadType: true, onlineChannel: true } }).catch(reads.emptyOn('call contacts')) : [],
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }).catch(reads.emptyOn('call contacts')) : [],
    ]);
    const empName = new Map(emps.map((e) => [e.id, e.name]));
    const leadName = new Map(leads.map((l) => [l.id, l.name]));
    const leadOf = new Map(leads.map((l) => [l.id, l]));
    const agencyName = new Map(agencies.map((a) => [a.id, a.name]));
    return rows.map((c) => ({
      id: c.id,
      at: (c.startedAt ?? c.createdAt).toISOString(),
      employeeId: c.employeeId,
      seller: c.employeeId ? (empName.get(c.employeeId) ?? '—') : '—',
      contact: c.contactName || (c.leadId ? leadName.get(c.leadId) : null) || (c.agencyId ? agencyName.get(c.agencyId) : null) || c.toNumber || c.fromNumber || '—',
      direction: c.direction,
      status: c.status,
      durationSec: c.durationSec ?? null,
      leadId: c.leadId ?? null,
      agencyId: c.agencyId ?? null,
      /** Where the customer or agency on the line came from: the icon beside the contact. */
      source: contactSource(c, c.leadId ? leadOf.get(c.leadId) : null),
      campaign: !!c.campaignId,
      written: [c.summary?.trim(), c.followUp?.trim() && `Follow-up: ${c.followUp.trim()}`].filter(Boolean).join('\n') || null,
    }));
  }

  async report(user: RequestUser, q: ManagerReportQuery) {
    const reads = new ReadTally(this.logger, 'Manager Report');
    const { today, from, to, keys, instants } = this.rangeOf(q);
    const period = monthOf(to);
    // A target is for a month, so the month's figures are read for the whole month - the same range
    // the KPI page reads, so the two show the same visits against the same target. The pace is
    // judged on `targetAsOf`: the report's last day, or today when the range runs past today.
    const asOf = targetAsOf(to, today);
    const month = { from: monthStartOf(to), to: monthEndOf(to) };

    // A reader who is not a manager: one person in their reach, or the team they lead (`reachFor`).
    // `led` is that team when no one person is asked for; every list below is then theirs.
    const { reach, employeeId } = await this.reachFor(user, q.employeeId);
    const { list: listed, one } = await this.people(period, employeeId, reads.emptyOn('the target list'));
    const led = reach && !one ? reach : null;
    const sellers = led ? listed.filter((e) => led.employeeIds.includes(e.id)) : listed;
    const personIds = sellers.map((e) => e.id);
    const personUserIds = sellers.map((e) => e.userId).filter(Boolean) as string[];
    const scopeEmp = one ? { in: [one.id] } : led ? { in: led.employeeIds } : undefined;
    const planScope = one ? { OR: [{ employeeId: one.id }, { attendees: { some: { employeeId: one.id } } }] }
      : led ? { OR: [{ employeeId: { in: led.employeeIds } }, { attendees: { some: { employeeId: { in: led.employeeIds } } } }] } : {};
    const photoOf = (e: (typeof sellers)[number]) => e.photoUrl || e.user?.photoUrl || null;

    const stagesP = this.prisma.dealStage.findMany({ select: { key: true, isWon: true, isLost: true } }).catch(reads.emptyOn('the deal stages'));
    // Each list below is capped, so each figure is a count of its own (2026-12-07: November showed
    // 1,000 calls of 3,005 because the total was the length of the list).
    const callWhere = { startedAt: instants, ...(scopeEmp ? { employeeId: scopeEmp } : {}) };
    const leadWhere = onlineLeadWhere(instants, one?.id, led?.employeeIds);
    const photoWhere = { kind: 'photo', createdAt: instants, ...(one ? { createdById: one.userId ?? '__none__' } : led ? { createdById: { in: led.userIds } } : {}) };
    // CRM 360's visitors: one person, or the team (CRM 360 takes one team; a leader of several gets their own)
    const crmWho = one ? { ownerId: one.userId ?? (reach ? '__none__' : undefined) }
      : led ? (led.teamIds.length === 1 ? { teamId: led.teamIds[0] } : { ownerId: user.id }) : {};
    // the task figures open lists that leave out what is kept private from this person, so they do too
    const seenTasks = await seenBy(this.prisma, user.id);
    const wholeMonth = from === month.from && to === month.to;
    const [callGroups, leadGroups, leadOwners, photoGroups, work] = await Promise.all([
      this.prisma.callHistory.groupBy({ by: ['employeeId', 'direction', 'status'], where: callWhere, _count: { _all: true } }).catch(reads.emptyOn('the call log')),
      this.prisma.customerLead.groupBy({ by: ['onlineChannel'], where: leadWhere, _count: { _all: true } }).catch(reads.emptyOn('online leads')),
      this.prisma.customerLead.findMany({ where: leadWhere, select: { ownerIds: true }, take: READ_GUARD }).catch(reads.emptyOn('online leads')),
      this.prisma.customerRecord.groupBy({ by: ['customerLeadId'], where: photoWhere, _count: { _all: true } }).catch(reads.emptyOn('photo reports')),
      this.ledger.load({ from, to }),
    ]);
    const { mangoOn } = work.rooms;

    const [crm, plans, callLog, leads, adRows, campaignRows, lastSync, moves, meetings, stages, targetRows, teams, teamTargets, monthWork, mgmtCounts, team, sellerTasks, photoRecords] = await Promise.all([
      reads.of('visitors', this.crm360.daily(user, { dateFrom: from, dateTo: to, ...crmWho }), null),
      this.prisma.visitPlan.findMany({ where: { planDate: keys, ...planScope }, select: PLAN_SELECT, orderBy: [{ planDate: 'asc' }, { planTime: 'asc' }], take: READ_GUARD })
        .catch(reads.emptyOn('agency visits and calls')),
      // by startedAt on Bangkok days, as the Calls page counts them (calling.service.ts callWhere)
      this.prisma.callHistory.findMany({
        where: callWhere,
        select: CALL_SELECT,
        orderBy: [{ startedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }], take: CALL_LOG_PAGE,
      }).catch(reads.emptyOn('the call log')),
      this.prisma.customerLead.findMany({
        where: leadWhere,
        select: LEAD_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: LEAD_PAGE, // the rest: onlineLeads()
      }).catch(reads.emptyOn('online leads')),
      this.prisma.metaAdInsight.findMany({
        where: { level: 'ad', date: { gte: from, lte: to } },
        select: { date: true, account: true, campaign: true, adId: true, ad: true, spend: true, impressions: true, clicks: true, leads: true },
        take: READ_GUARD,
      }).catch(reads.emptyOn('ad figures')),
      this.prisma.metaAdInsight.findMany({
        where: { level: 'campaign', date: { gte: from, lte: to } },
        select: { date: true, spend: true, impressions: true, clicks: true, leads: true },
        take: READ_GUARD,
      }).catch(reads.emptyOn('ad figures')),
      this.prisma.metaAdInsight.findFirst({ orderBy: { date: 'desc' }, select: { date: true, syncedAt: true } }).catch(reads.nullOn('ad figures')),
      this.prisma.leadStatusHistory.findMany({ where: { changedAt: instants }, select: { bookingId: true, newStage: true, newSubStatus: true, changedAt: true, reason: true }, take: READ_GUARD })
        .catch(reads.emptyOn('deal stage changes')),
      this.prisma.meeting.findMany({
        where: { meetingDate: keys, deletedAt: null, ...(one ? { attendeeIds: { has: one.id } } : led ? { attendeeIds: { hasSome: led.employeeIds } } : {}) },
        select: {
          id: true, type: true, title: true, meetingDate: true, startTime: true, attendeeIds: true,
          _count: { select: { agendaItems: { where: { deletedAt: null } }, actionItems: { where: { deletedAt: null } } } },
          // What was written (owner, 2026-12-10: "show here the meeting topics and text user
          // inserted"): the agenda points with who added them, and the agenda and minutes text.
          agenda: true, minutes: true,
          agendaItems: { where: { deletedAt: null }, select: { text: true, topic: true, addedById: true }, orderBy: { createdAt: 'asc' }, take: 50 },
        },
        orderBy: [{ meetingDate: 'asc' }, { startTime: 'asc' }], take: 200,
      }).catch(reads.emptyOn('meetings')),
      stagesP,
      this.prisma.kpiTarget.findMany({ where: { period, employeeId: { in: personIds } }, select: { employeeId: true, salesTarget: true, visitTarget: true, callTarget: true, visitedUsTarget: true, customerTarget: true } })
        .catch(reads.emptyOn('targets')),
      this.prisma.team.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }).catch(reads.emptyOn('the teams')),
      this.prisma.teamTarget.findMany({ where: { period } }).catch(reads.emptyOn('the team targets')),
      wholeMonth ? work : this.ledger.load(month),
      this.mgmtCounts(one?.id, today, seenTasks, instants).catch(reads.nullOn('management tasks')),
      one ? Promise.resolve([]) : this.management.team(seenTasks).catch(reads.emptyOn('the management team')),
      this.prisma.task.findMany({
        where: { AND: [MGMT_TASKS, seenTasks], status: { notIn: [...CLOSED_TASK_STATUSES] as never }, OR: [{ assignedToId: { in: personIds } }, { assigneeIds: { hasSome: personIds } }] },
        select: { assignedToId: true, assigneeIds: true, status: true, dueDate: true, carryCount: true },
        take: READ_GUARD,
      }).catch(reads.emptyOn("the sellers' tasks")),
      // photo reports added to customers (the customer's "Photo report" tab); createdById is a user id
      this.prisma.customerRecord.findMany({
        where: photoWhere,
        select: { id: true, customerLeadId: true, createdById: true, createdAt: true },
        orderBy: { createdAt: 'desc' }, take: 500,
      }).catch(reads.emptyOn('photo reports')),
    ]);

    // ── tasks each person of the management team finished in the period ────────────────────────
    const teamIds = (team as Array<{ employeeId: string }>).map((t) => t.employeeId).filter(Boolean);
    const doneTasks = teamIds.length
      ? await this.prisma.task.findMany({
          where: { AND: [MGMT_TASKS, seenTasks], status: 'done', doneAt: instants, OR: [{ assignedToId: { in: teamIds } }, { assigneeIds: { hasSome: teamIds } }] },
          select: { assignedToId: true, assigneeIds: true }, take: READ_GUARD,
        }).catch(reads.emptyOn('the finished tasks'))
      : [];
    const doneBy = new Map<string, number>();
    for (const t of doneTasks) for (const id of peopleOn(t)) doneBy.set(id, (doneBy.get(id) ?? 0) + 1);
    // ── who added each meeting topic (a login id) ──────────────────────────────────────────────
    const topicUserIds = [...new Set(meetings.flatMap((m) => m.agendaItems.map((a) => a.addedById)))];
    const topicUsers = topicUserIds.length
      ? new Map((await this.prisma.user.findMany({ where: { id: { in: topicUserIds } }, select: { id: true, name: true } })
          .catch(reads.emptyOn('the meeting topics\' authors'))).map((u) => [u.id, u.name]))
      : new Map<string, string>();

    // ── names for the ids the rows carry ───────────────────────────────────────────────────────
    const empName = new Map<string, string>([...work.people, ...sellers].map((e) => [e.id, e.name]));

    // ── the day tiles' own reads (owner, 2026-12-15, #4) ─────────────────────────────────────
    const planIds = new Set(plans.map((p) => p.id));
    const [checkedInOtherDays, loggedAgencyCalls] = await Promise.all([
      // a visit planned for another day and checked in on these days happened on these days
      this.prisma.visitPlan.findMany({
        where: { checkin: { is: { checkinAt: instants } }, NOT: { planDate: keys }, ...planScope },
        select: PLAN_SELECT, orderBy: [{ planDate: 'asc' }, { planTime: 'asc' }], take: READ_GUARD,
      }).catch(reads.emptyOn('visits checked in on another day than planned')),
      // the answered agency calls of the phone log, which a call a seller reported can be (as the work ledger matches them)
      this.prisma.callHistory.findMany({
        where: { ...callWhere, agencyId: { not: null }, ...connectedCallWhere() },
        select: { id: true, employeeId: true, agencyId: true, startedAt: true, direction: true },
        take: READ_GUARD,
      }).catch(reads.emptyOn('the phone log')),
    ]);
    const lateVisits = checkedInOtherDays.filter((p) => !planIds.has(p.id));

    // ── agency visits, calls and texts: the Seller Performance split, row by row ──────────────
    type PlanRow = (typeof plans)[number];
    const talks = await readPlanConversations(this.prisma, [...plans, ...lateVisits].map((p) => p.id), reads.emptyOn('the conversation logs'));
    const planRow = (p: PlanRow) => planRowOf(p, talks, empName, today);
    const missing = (rows: PlanRow[]) => rows.filter((p) => !p.report).length;
    const doneIn = (bucket: SellerActivityBucket) => plans.filter((p) => isPlannedPlan(p) && isDonePlan(p) && sellerActivityBucket(p) === bucket);
    const plannedIn = (bucket: SellerActivityBucket) => plans.filter((p) => isPlannedPlan(p) && sellerActivityBucket(p) === bucket);
    // "planned" counts the done ones as well, so its list is the done rows plus these
    const notDoneIn = (bucket: SellerActivityBucket) => plannedIn(bucket).filter((p) => !isDonePlan(p)).map(planRow).reverse();
    // Who the ledger's records are for: the one person, the team led, or everybody (a record of the
    // whole company is read once and narrowed here, as the plans are by `planScope`).
    const inReach = (people: readonly string[]) => (one ? people.includes(one.id) : led ? people.some((p) => led.employeeIds.includes(p)) : true);
    // Visits by the day they really happened (owner, 2026-12-15, #4): the check-in's Bangkok day, or the
    // plan's day for one made without a check-in. A plan of another day checked in on these days is
    // read too; a plan of these days checked in on another day is not counted here.
    const visitDay = (p: PlanRow) => visitDayOf(p);
    const visitDone = (p: PlanRow) => isPlannedPlan(p) && isDonePlan(p) && sellerActivityBucket(p) === 'weVisit';
    const weVisitDone = [...plans, ...lateVisits].filter((p) => visitDone(p) && visitDay(p) >= from && visitDay(p) <= to);
    // The visits no plan holds - an appointment to visit the agency that took place, a V ticked on the
    // Matrix with nothing behind it - as the work ledger counted them, after it kept each visit once;
    // and once more against the plan visits on the day of their check-in.
    const otherVisits = visitsNoPlanHolds(
      work.items.filter((i) => i.source !== 'plan' && i.kinds.includes('visit_agency') && inReach(i.people)),
      weVisitDone.map((p) => ({ agencyId: p.agency?.id ?? null, day: visitDay(p), people: reportsFor(p.employeeId, p.attendees ?? []) })),
    );
    // C ticked on the Matrix (or an old C appointment that took place) with no plan behind it: a call
    // (owner, 2026-12-15, #4), though the letter also stands for a LINE message
    const tickCalls = work.items.filter((i) => (i.source === 'matrix' || i.source === 'appointment')
      && i.kinds.some((k) => k === 'call_or_text' || k === 'call_agency') && inReach(i.people));
    const otherAgencyIds = [...new Set([...otherVisits, ...tickCalls].map((i) => i.agencyId).filter(Boolean))] as string[];
    const otherAgency = new Map((otherAgencyIds.length
      ? await this.prisma.agency.findMany({ where: { id: { in: otherAgencyIds } }, select: { id: true, code: true, name: true } }).catch(reads.emptyOn('the agencies visited'))
      : []).map((a) => [a.id, `${a.code ?? ''} ${a.name ?? ''}`.trim()]));
    const otherRows = otherVisits.map((i) => ledgerVisitRow(i, { person: empName, agency: otherAgency }));
    const bySellerVisits = new Map<string, { employeeId: string; seller: string; count: number; missing: number; agencies: Set<string> }>();
    const creditVisit = (id: string, reported: boolean, agencyId: string | null | undefined) => {
      const r = bySellerVisits.get(id) ?? { employeeId: id, seller: empName.get(id) ?? '—', count: 0, missing: 0, agencies: new Set<string>() };
      r.count++;
      if (!reported) r.missing++;
      if (agencyId) r.agencies.add(agencyId);
      bySellerVisits.set(id, r);
    };
    for (const p of weVisitDone) for (const id of reportsFor(p.employeeId, p.attendees ?? [])) creditVisit(id, !!p.report, p.agency?.id);
    for (const r of otherRows) for (const id of r.people) creditVisit(id, r.reportComplete, r.agencyId);
    const otherMissing = otherRows.filter((r) => !r.reportComplete).length;
    const agencyVisits = {
      done: weVisitDone.length + otherRows.length,
      reported: weVisitDone.length - missing(weVisitDone) + otherRows.length - otherMissing,
      missing: missing(weVisitDone) + otherMissing,
      // "planned" counts the done ones as well; a visit nobody planned is still one that was made.
      // A plan of these days made on another day is in neither.
      planned: weVisitDone.length + notDoneIn('weVisit').length + otherRows.length,
      agencies: new Set([...weVisitDone.map((p) => p.agency?.id), ...otherRows.map((r) => r.agencyId)].filter(Boolean)).size,
      bySeller: [...bySellerVisits.values()].sort((a, b) => b.count - a.count).map((r) => ({ employeeId: r.employeeId, seller: r.seller, count: r.count, missing: r.missing, agencies: r.agencies.size })),
      // dated by the day the visit happened, and `plannedFor` the day of the plan (the planned time
      // is not shown on a visit made on another day)
      rows: [...weVisitDone.map((p) => {
        const row = planRow(p);
        return { ...row, date: visitDay(p), time: visitDay(p) === row.date ? row.time : null, plannedFor: row.date };
      }), ...otherRows]
        .sort((a, b) => b.date.localeCompare(a.date) || (b.time ?? '').localeCompare(a.time ?? '')),
      notDoneRows: notDoneIn('weVisit'),
      /** The agency came to us: the "Visit us" figure of the sellers' table. */
      visitUsRows: doneIn('visitUs').map(planRow).reverse(),
    };

    const callsDone = doneIn('call');
    const textsDone = doneIn('text');
    const callCount = (match: (g: (typeof callGroups)[number]) => boolean) => callGroups.reduce((n, g) => n + (match(g) ? g._count._all : 0), 0);
    // Every call once (owner, 2026-12-15, #4): each call of the phone log, and each call a seller
    // reported - a call plan made, a C on the Matrix with no plan behind it - that the log does not
    // already hold. Plans first, then the ticks, as the work ledger matches them.
    const reportedCalls = [
      ...callsDone.map((p) => ({ owner: reportsFor(p.employeeId, p.attendees ?? [])[0] ?? null, agencyId: p.agency?.id ?? null, day: p.planDate.toISOString().slice(0, 10), tick: false, row: planRow(p) })),
      ...tickCalls.map((i) => ({
        owner: i.people[0] ?? null, agencyId: i.agencyId, day: i.date, tick: true,
        row: ledgerVisitRow(i, { person: empName, agency: otherAgency }, i.source === 'appointment' ? 'Appointment · Call' : 'Agency Matrix · C (a call or a LINE message)'),
      })),
    ];
    const unlogged = reportsWithoutLoggedCall(reportedCalls, loggedAgencyCalls.map((c) => ({
      employeeId: c.employeeId, agencyId: c.agencyId, day: c.startedAt ? bangkokToday(c.startedAt) : '', direction: c.direction,
    })));
    const logTotal = callCount(() => true);
    const calls = {
      done: callsDone.length,
      reported: callsDone.length - missing(callsDone),
      missing: missing(callsDone),
      planned: plannedIn('call').length,
      textsDone: textsDone.length,
      textsMissing: missing(textsDone),
      unmarked: doneIn('callTextUnmarked').length,
      rows: callsDone.map(planRow).reverse(),
      notDoneRows: notDoneIn('call'),
      textRows: textsDone.map(planRow).reverse(),
      /**
       * The "Calls" tile: `logged` (the whole phone log, GET /manager-report/call-log) and `reported`,
       * the reported calls the log does not hold, which `rows` lists. `matched` reported calls are in
       * the log already; texts are not calls.
       */
      every: {
        total: logTotal + unlogged.unmatched.length,
        logged: logTotal,
        reported: unlogged.unmatched.length,
        matched: unlogged.matched,
        ticks: unlogged.unmatched.filter((r) => r.tick).length,
        rows: unlogged.unmatched.map((r) => r.row).sort((a, b) => b.date.localeCompare(a.date) || (b.time ?? '').localeCompare(a.time ?? '')),
      },
      log: {
        total: logTotal,
        outbound: callCount((g) => g.direction !== 'inbound'),
        missed: callCount((g) => MISSED_CALL_STATUSES.includes(g.status)),
        rows: await this.describeCalls(callLog, reads),
      },
      /**
       * Each seller under their face, counted from the same plans and groups as the figures above, with
       * the period's agency visits, customers agencies brought, rooms sold and holds beside the calls
       * (2026-12-15, #9) - from the work ledger, as the sellers' table counts them.
       */
      bySeller: withSellerWork(
        callsBySeller(
          {
            done: callsDone.map((p) => ({ people: reportsFor(p.employeeId, p.attendees ?? []), reportComplete: !!p.report })),
            texts: textsDone.map((p) => ({ people: reportsFor(p.employeeId, p.attendees ?? []), reportComplete: !!p.report })),
            planned: plannedIn('call').map((p) => ({ people: reportsFor(p.employeeId, p.attendees ?? []), reportComplete: !!p.report })),
          },
          callGroups.map((g) => ({ employeeId: g.employeeId, direction: g.direction, status: g.status, count: g._count._all })),
        ),
        // one person's report: their own work only (a colleague on their plans keeps the calls); a team's
        // or a reader's in reach: the people they may open
        personIds, work.items, (id) => (one ? id === one.id : !reach || reach.employeeIds.includes(id)),
      ).map((r) => ({ ...r, name: empName.get(r.employeeId) ?? '—' })),
    };

    // ── photo reports: agency visits in the period that carry check-in photos ─────────────────
    const withPhotos = plans.filter((p) => (p.checkin?._count?.photos ?? 0) > 0);
    // customer photo reports, one card per customer, person and day; the pictures are private, so
    // the page loads each through the customer-leads photo route by record id
    const photoLeadIds = [...new Set(photoRecords.map((r) => r.customerLeadId))];
    const photoUserIds = [...new Set(photoRecords.map((r) => r.createdById).filter(Boolean))] as string[];
    const [photoLeads, photoUsers] = await Promise.all([
      photoLeadIds.length ? this.prisma.customerLead.findMany({ where: { id: { in: photoLeadIds } }, select: { id: true, name: true } }).catch(reads.emptyOn('photo reports')) : [],
      photoUserIds.length ? this.prisma.user.findMany({ where: { id: { in: photoUserIds } }, select: { id: true, name: true } }).catch(reads.emptyOn('photo reports')) : [],
    ]);
    const photoLeadName = new Map(photoLeads.map((l) => [l.id, l.name]));
    const photoUserName = new Map(photoUsers.map((u) => [u.id, u.name]));
    const reportCards = new Map<string, { leadId: string; customer: string; by: string; byId: string | null; date: string; at: string; recordIds: string[] }>();
    for (const r of photoRecords) {
      const date = bangkokToday(r.createdAt); // the Bangkok day of that instant
      const k = `${r.customerLeadId}|${r.createdById ?? ''}|${date}`;
      const c = reportCards.get(k) ?? {
        leadId: r.customerLeadId, customer: photoLeadName.get(r.customerLeadId) ?? '—',
        by: r.createdById ? (photoUserName.get(r.createdById) ?? '—') : '—', byId: r.createdById ?? null, date, at: r.createdAt.toISOString(), recordIds: [],
      };
      c.recordIds.push(r.id);
      reportCards.set(k, c);
    }
    const photos = {
      visits: withPhotos.length,
      photos: withPhotos.reduce((s, p) => s + (p.checkin?._count?.photos ?? 0), 0),
      rows: withPhotos.slice(-60).reverse().map((p) => ({ ...planRow(p), urls: (p.checkin?.photos ?? []).map((x) => x.url) })),
      customerReports: { total: photoGroups.reduce((n, g) => n + g._count._all, 0), customers: photoGroups.length, cards: [...reportCards.values()].slice(0, 60) },
    };

    // ── online leads ──────────────────────────────────────────────────────────────────────────
    const channelCount = new Map<string, number>();
    for (const g of leadGroups) {
      const k = channelName(g.onlineChannel);
      channelCount.set(k, (channelCount.get(k) ?? 0) + g._count._all);
    }
    const leadDetails = await this.leadBriefs(user, leads, reads);
    const onlineLeads = {
      total: leadGroups.reduce((n, g) => n + g._count._all, 0),
      byChannel: [...channelCount.entries()].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ key, count })),
      rows: leads.map((l) => leadRow(l, empName, leadDetails)),
    };

    // ── marketing: totals and days from campaign rows (as the Marketing Report), ads from ad rows ──
    const days = eachDay(from, to).map((date) => ({ date, spend: 0, impressions: 0, clicks: 0, leads: 0 }));
    const dayAt = new Map(days.map((d) => [d.date, d]));
    for (const r of campaignRows) {
      const d = dayAt.get(r.date);
      if (!d) continue;
      d.spend += Number(r.spend); d.impressions += r.impressions; d.clicks += r.clicks; d.leads += r.leads;
    }
    for (const d of days) d.spend = Math.round(d.spend * 100) / 100;
    const adMap = new Map<string, { adId: string; ad: string; campaign: string; account: string; spend: number; impressions: number; clicks: number; leads: number; days: Set<string> }>();
    for (const r of adRows) {
      const a = adMap.get(r.adId) ?? { adId: r.adId, ad: r.ad || r.adId, campaign: r.campaign, account: r.account, spend: 0, impressions: 0, clicks: 0, leads: 0, days: new Set<string>() };
      a.spend += Number(r.spend); a.impressions += r.impressions; a.clicks += r.clicks; a.leads += r.leads; a.days.add(r.date);
      adMap.set(r.adId, a);
    }
    const ads = [...adMap.values()].sort((a, b) => b.spend - a.spend).slice(0, 40);
    const creatives = ads.length
      ? await this.prisma.metaAdObject.findMany({ where: { level: 'ad', metaId: { in: ads.map((a) => a.adId) } }, select: { metaId: true, creative: true, effectiveStatus: true } }).catch(reads.emptyOn('ad pictures'))
      : [];
    const creativeOf = new Map(creatives.map((c) => [c.metaId, c]));
    const marketing = {
      hasData: campaignRows.length > 0 || adRows.length > 0,
      lastDate: lastSync?.date ?? null,
      lastSyncedAt: lastSync?.syncedAt ? lastSync.syncedAt.toISOString() : null,
      spend: sumMoney(days.map((d) => d.spend)),
      impressions: days.reduce((s, d) => s + d.impressions, 0),
      clicks: days.reduce((s, d) => s + d.clicks, 0),
      leads: days.reduce((s, d) => s + d.leads, 0),
      days,
      ads: ads.map((a) => {
        const c = creativeOf.get(a.adId);
        const cr = (c?.creative ?? null) as { title?: string | null; thumbnailUrl?: string | null } | null;
        return {
          adId: a.adId, ad: a.ad, campaign: a.campaign, account: a.account,
          spend: Math.round(a.spend * 100) / 100, impressions: a.impressions, clicks: a.clicks, leads: a.leads, days: a.days.size,
          thumbnailUrl: cr?.thumbnailUrl ?? null, title: cr?.title ?? null, status: c?.effectiveStatus ?? null,
        };
      }),
      freya: FREYA_LINKS,
      companyWide: true,
    };

    // ── deals that moved: booked (reservation), holding, closed, cancelled ────────────────────
    const wonKeys = new Set(stages.filter((s) => s.isWon).map((s) => s.key));
    const lostKeys = new Set(stages.filter((s) => s.isLost).map((s) => s.key));
    if (!stages.length) { wonKeys.add('completed'); lostKeys.add('cancelled'); }
    const classify = <T extends { bookingId: string; newStage: string; newSubStatus: string | null; changedAt: Date }>(rows: T[]) =>
      latestMovePerDeal(rows
        .map((m) => ({ ...m, move: dealMoveOf(m.newStage, m.newSubStatus, wonKeys, lostKeys) }))
        .filter((m): m is T & { move: DealMove } => !!m.move));
    const rangeMoves = classify(moves);
    const bookingIds = [...new Set(rangeMoves.map((m) => m.bookingId))];
    // On hold on these days (owner, 2026-12-15, #4): up to now when the days run past it
    const holdTo = new Date(Math.min(instants.lt.getTime(), Date.now()));
    const [deals, heldDeals] = await Promise.all([
      bookingIds.length
        ? this.prisma.booking.findMany({
            where: { id: { in: bookingIds }, deletedAt: null, dataScope: { not: 'legacy' } },
            select: DEAL_ROW_SELECT,
          }).catch(reads.emptyOn('the deals that moved'))
        : Promise.resolve([]),
      this.dealsOnHold(instants.gte, holdTo, reads),
    ]);
    const dealAt = new Map(deals.map((d) => [d.id, d]));
    const dealUserIds = [...new Set([...deals, ...heldDeals.map((x) => x.deal)].flatMap((d) => [d.saleId, d.closerId]).filter(Boolean))] as string[];
    const dealAgencyIds = [...new Set([...deals, ...heldDeals.map((x) => x.deal)].map((d) => d.agencyId).filter(Boolean))] as string[];
    const [dealUsers, dealAgencies] = await Promise.all([
      dealUserIds.length ? this.prisma.user.findMany({ where: { id: { in: dealUserIds } }, select: { id: true, name: true } }).catch(reads.emptyOn('deal sellers')) : [],
      dealAgencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: dealAgencyIds } }, select: { id: true, name: true } }).catch(reads.emptyOn('deal agencies')) : [],
    ]);
    const userName = new Map(dealUsers.map((u) => [u.id, u.name]));
    const dealAgencyName = new Map(dealAgencies.map((a) => [a.id, a.name]));
    // one person's deals, the team's, or everybody's; a person with no login has none for a reader in reach
    const inScope = (d: { saleId: string | null; closerId: string | null }) => (one
      ? (!one.userId ? !reach : d.saleId === one.userId || d.closerId === one.userId)
      : led ? [d.saleId, d.closerId].some((id) => !!id && led.userIds.includes(id)) : true);
    const dealValue = (d: (typeof deals)[number]) => (isRental(d) ? rentalValueOf(d) : salesValueOf(d));
    /** A deal as the deal lists of the report show it. */
    const dealFields = (d: (typeof deals)[number]) => ({
      bookingId: d.id,
      customer: d.customerName || '—', project: d.projectName || d.interestedProjects?.[0] || '—', room: d.unit || '—',
      units: d.unitCount ?? 1, value: dealValue(d), rental: isRental(d),
      seller: d.saleId ? (userName.get(d.saleId) ?? '—') : '—',
      /** User ids, for the faces (2026-12-10); the closer is null when the deal names none. */
      saleId: d.saleId ?? null,
      closerId: d.closerId ?? null,
      closer: d.closerId ? (userName.get(d.closerId) ?? null) : null,
      agencyId: d.agencyId ?? null, agency: d.agencyId ? (dealAgencyName.get(d.agencyId) ?? d.agentName ?? '—') : (d.agentName || null),
      leadId: d.leadId ?? null,
    });
    const dealRows = rangeMoves
      .map((m) => ({ m, d: dealAt.get(m.bookingId) }))
      .filter((x): x is { m: (typeof rangeMoves)[number]; d: (typeof deals)[number] } => !!x.d && inScope(x.d) && moveStands(x.m.move, x.d.status, wonKeys, lostKeys))
      .map(({ m, d }) => ({ ...dealFields(d), move: m.move, at: m.changedAt.toISOString(), reason: (m as { reason?: string | null }).reason ?? null }));
    // the deals on hold on these days, the "On hold" tile, newest hold first
    const onHoldRows = heldDeals.filter((x) => inScope(x.deal)).map(({ deal: d, hold }) => ({
      ...dealFields(d),
      side: hold.side, since: hold.since.toISOString(), until: hold.until ? hold.until.toISOString() : null, how: hold.how,
      expires: d.expireDate ? d.expireDate.toISOString().slice(0, 10) : null,
    })).sort((a, b) => b.since.localeCompare(a.since));
    const moveTotals = (move: DealMove) => {
      const rows = dealRows.filter((r) => r.move === move);
      return { deals: rows.length, units: rows.reduce((s, r) => s + r.units, 0), value: sumMoney(rows.map((r) => r.value)) };
    };
    const rs = crm?.roomStatus;
    const dealsOut = {
      reservation: moveTotals('reservation'),
      holding: moveTotals('holding'),
      closed: moveTotals('closed'),
      cancelled: moveTotals('cancelled'),
      rows: dealRows,
      // the board as it stands now, from CRM 360 (deals/holding-bucket.rules.ts)
      now: rs ? { holding: rs.hrHolding, reservation: rs.hrReservation, total: rs.hrTotal, value: rs.hrValue } : null,
      /** The deals on hold at any time on the report's days, rebuilt from their stage history (`dealsOnHold`). */
      onHold: {
        deals: onHoldRows.length, units: onHoldRows.reduce((s, r) => s + r.units, 0), value: sumMoney(onHoldRows.map((r) => r.value)),
        upTo: holdTo.toISOString(), rows: onHoldRows,
      },
    };

    // ── sold and cancelled: Mango's rooms, the rule of CRM 360's Deals Closed (owner, 2026-11-26) ──
    // The deal board is not where a sale is recorded: in the first week of December it held six
    // "closed" deals without a room or a price while Mango held the one room sold, at 3.40M.
    const mine = (r: RoomRow) => (one ? !!one.userId && r.userId === one.userId : led ? !!r.userId && led.userIds.includes(r.userId) : true);
    const boardRow = (r: (typeof dealRows)[number], state: 'sold' | 'cancelled'): RoomRow => ({
      id: `${state}:${r.bookingId}`, state, date: bangkokToday(new Date(r.at)), project: r.project, room: r.room, building: null, roomNo: null,
      size: work.rooms.findRoom.typed(r.project, r.room)?.size ?? null, type: null, value: r.value, userId: r.saleId, seller: r.seller,
      closerUserId: r.closerId, closer: r.closer, agencyId: r.agencyId, agency: r.agency,
      customer: r.customer, number: null, source: 'board', bookingId: r.bookingId, url: null, again: false, units: r.units,
    });
    const soldRows = mangoOn ? work.rooms.sold.filter(mine) : dealRows.filter((r) => r.move === 'closed' && !r.rental).map((r) => boardRow(r, 'sold'));
    const cancelledRows = mangoOn ? work.rooms.cancelled.filter(mine) : dealRows.filter((r) => r.move === 'cancelled' && !r.rental).map((r) => boardRow(r, 'cancelled'));
    const moved = work.rooms.moves.filter(mine);
    const held = work.rooms.now.filter(mine);
    const newestRoom = (rows: RoomRow[]) => [...rows].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
    const saleTotal = (rows: RoomRow[]) => ({ units: rows.reduce((n, r) => n + r.units, 0), value: sumMoney(rows.map((r) => r.value ?? 0)) });
    const inState = (rows: RoomRow[], ...states: RoomRow['state'][]) => saleTotal(rows.filter((r) => states.includes(r.state)));
    const sales = {
      source: mangoOn ? 'mango' as const : 'agency_care' as const,
      mangoSyncedAt: work.rooms.mangoSyncedAt,
      booking: work.rooms.booking,
      sold: saleTotal(soldRows),
      cancelled: saleTotal(cancelledRows),
      /** What Booking recorded in the period. */
      putOnHold: inState(moved, 'on_hold'), reserved: inState(moved, 'reserved'), givenUp: inState(moved, 'reservation_cancelled', 'hold_released'),
      /** The rooms as they stand in Booking now, whatever the period. */
      now: { onHold: inState(held, 'on_hold'), reserved: inState(held, 'reserved'), rows: newestRoom(held) },
      rows: newestRoom([...soldRows, ...cancelledRows, ...moved]),
      /** With no sale in the period: the last ones before it, so an empty table is not read as a broken one. */
      latest: soldRows.length ? [] : work.rooms.latest.filter(mine),
    };

    // ── tasks: management board figures, the management team, and each seller's open work ─────
    const sellerTaskCount = new Map<string, { open: number; overdue: number }>();
    for (const t of sellerTasks) {
      for (const id of peopleOn(t)) {
        if (!personIds.includes(id)) continue;
        const c = sellerTaskCount.get(id) ?? { open: 0, overdue: 0 };
        c.open++;
        if (isTaskOverdue(t, today)) c.overdue++;
        sellerTaskCount.set(id, c);
      }
    }

    // ── targets for the month the report ends in ─────────────────────────────────────────────
    const targetOf = new Map(targetRows.map((t) => [t.employeeId, t]));
    // The month is counted by the work ledger, as the KPI page counts it: both pages read the one saved
    // target, and two pages measuring it two ways would show two different progresses.
    const shown = new Set(personIds);
    const inMonth = byPerson(monthWork.items, shown).by;
    const inPeriod = byPerson(work.items, shown).by;
    const monthSold = byPerson(monthWork.items.filter((i) => i.kinds.includes('sold')), shown);

    // ── the seller table: the period's work, and the month against its targets ────────────────
    const rangeSplit = new Map<string, SellerActivitySplit>();
    for (const p of plans) for (const id of reportsFor(p.employeeId, p.attendees ?? [])) {
      if (!rangeSplit.has(id)) rangeSplit.set(id, emptySplit());
      addToSplit(rangeSplit.get(id)!, p);
    }
    const logBy = new Map<string, number>();
    for (const g of callGroups) if (g.employeeId) logBy.set(g.employeeId, (logBy.get(g.employeeId) ?? 0) + g._count._all);
    const leadsBy = new Map<string, number>();
    for (const l of leadOwners) for (const id of l.ownerIds) leadsBy.set(id, (leadsBy.get(id) ?? 0) + 1);
    const none = sumOf([]);
    const sellerRows = sellers.map((e) => {
      const t = targetOf.get(e.id);
      const m = inMonth.get(e.id) ?? none;
      const w = inPeriod.get(e.id) ?? none;
      return {
        employeeId: e.id, name: e.name, code: e.code, position: e.position, photoUrl: photoOf(e), teamId: e.teamId, team: e.team?.name ?? null,
        split: rangeSplit.get(e.id) ?? emptySplit(), work: w.counts, reportsMissing: w.reportsMissing, soldValue: w.soldValue,
        callLog: logBy.get(e.id) ?? 0, onlineLeads: leadsBy.get(e.id) ?? 0,
        tasks: sellerTaskCount.get(e.id) ?? { open: 0, overdue: 0 },
        // the five target topics (owner, 2026-12-27), each against its own ledger kind
        month: topicFigures(m.counts, m.soldValue, asOf, (field) => ({ target: t?.[field] })),
      };
    });

    /**
     * A team against its target. An item two of its sellers did together is one visit of the team, so it
     * is counted from the items, not by adding the sellers up. The whole team is everybody's month: also
     * a manager's visit, and a room sold under a name nobody has mapped, which `salesOther` lists.
     */
    const setFor = new Map(teamTargets.map((t) => [t.teamKey, t]));
    const teamOf = new Map(monthWork.people.map((p) => [p.id, p.teamId]));
    const teamFigures = (key: string, members: typeof sellerRows) => {
      const ids = new Set(members.map((r) => r.employeeId));
      // a team is everybody in it, as the list a figure opens reads it (`work`, ?teamId=)
      // a team leader's "all" is their own people, against no company target
      const { counts, soldValue } = sumOf(monthWork.items.filter((i) => (one || (led && key === ALL_TEAMS) ? i.people.some((p) => ids.has(p)) : key === ALL_TEAMS || i.people.some((p) => teamOf.get(p) === key))));
      const set = one || (led && key === ALL_TEAMS) ? undefined : setFor.get(key);
      return topicFigures(counts, soldValue, asOf, (field) => {
        const { target, from } = teamTarget((set as TopicTargets | undefined)?.[field], members.map((r) => (targetOf.get(r.employeeId) as TopicTargets | undefined)?.[field]));
        return { target, from };
      });
    };

    const v = crm;
    // Read from the drill tags, not from `discussion`: that list is the top ten purposes only, so a
    // quiet week's orientations could drop off it and read as zero. A tag holds each visit once,
    // which is also what its list shows when the figure is opened.
    const tagged = (tag: string) => v?.drill?.tags?.[tag]?.length ?? 0;
    return {
      range: { from, to, today, period, monthStart: monthStartOf(to), asOf },
      person: one ? { employeeId: one.id, name: one.name, photoUrl: photoOf(one) } : null,
      incomplete: reads.incomplete || work.status.incomplete || monthWork.status.incomplete,
      missing: [...new Set([...reads.missing, ...work.status.missing, ...monthWork.status.missing])],
      counting: COUNTING,
      headline: {
        visitors: v?.kpis.totalVisitors ?? 0,
        agencyVisits: agencyVisits.done,
        calls: calls.every.total,
        callLog: calls.log.total,
        onlineLeads: onlineLeads.total,
        sold: sales.sold.units,
        soldValue: sales.sold.value,
        cancelled: sales.cancelled.units,
        cancelledValue: sales.cancelled.value,
        reserved: dealsOut.reservation.deals,
        putOnHold: dealsOut.holding.deals,
        holdingNow: dealsOut.now?.holding ?? 0,
        onHold: dealsOut.onHold.deals,
        adSpend: marketing.spend,
      },
      visitors: v ? {
        total: v.kpis.totalVisitors,
        withAgency: v.visitorSplit.agency,
        direct: v.visitorSplit.customer,
        walkIn: v.visitorFlow.customers.walkin,
        online: v.visitorFlow.customers.online,
        call: v.visitorFlow.customers.call,
        oldCustomers: v.visitorFlow.walkinKind.old,
        newCustomers: v.visitorFlow.walkinKind.new,
        agencyBroughtCustomer: v.visitorFlow.agencyBrought.yes,
        agencyNoCustomer: v.visitorFlow.agencyBrought.no,
        orientation: tagged('purpose:Project Orientation'),
        meetManagement: tagged('purpose:Meet Management'),
        modes: v.meetingModes.all,
        purposes: v.discussion ?? [],
        projects: (v.demand?.projects ?? []).map((p: { name: string; total: number }) => ({ name: p.name, total: p.total })),
        agencies: v.agencyVisits,
        newAgencies: v.newAgencyBranch.picPurpose.length,
        drill: v.drill,
      } : null,
      agencyVisits,
      calls,
      onlineLeads,
      marketing,
      sales,
      deals: dealsOut,
      tasks: {
        ...(mgmtCounts ?? { open: 0, overdue: 0, waiting: 0, awaiting: 0, done: 0 }),
        team: (team as Array<{ employeeId: string }>).map((t) => ({ ...t, done: doneBy.get(t.employeeId) ?? 0 })),
      },
      meetings: meetings.map((m) => ({
        id: m.id, type: m.type, title: m.title, date: m.meetingDate.toISOString().slice(0, 10), time: m.startTime ?? null,
        attendees: m.attendeeIds.length, agendaItems: m._count.agendaItems, actionItems: m._count.actionItems,
        agenda: m.agenda ?? null, minutes: m.minutes ?? null,
        topics: m.agendaItems.map((a) => ({
          text: a.text, topic: AGENDA_TOPICS.find((t) => t.key === a.topic)?.label ?? 'Other',
          byId: a.addedById, byName: topicUsers.get(a.addedById) ?? 'Former staff member',
        })),
      })),
      photos,
      sellers: sellerRows,
      targets: {
        period,
        ...teamFigures(ALL_TEAMS, sellerRows),
        teams: one ? [] : teams.filter((t) => !led || led.teamIds.includes(t.id)).map((t) => ({ teamId: t.id, name: t.name, members: sellerRows.filter((r) => r.teamId === t.id) })).filter((t) => t.members.length)
          .map((t) => ({ teamId: t.teamId, name: t.name, sellers: t.members.length, ...teamFigures(t.teamId, t.members) })),
        salesOther: one || led || !monthSold.rest.counts.sold ? null : { units: monthSold.rest.counts.sold, value: monthSold.rest.soldValue, names: monthSold.restNames },
        sellersWithTargets: sellerRows.filter((r) => TARGET_TOPICS.some((x) => r.month[x.key].target !== null)).length,
      },
      buckets: SELLER_ACTIVITY_BUCKETS,
    };
  }

  /** The Management board's own four numbers: open, overdue, waiting, awaiting approval. */
  private async mgmtCounts(employeeId: string | undefined, today: string, seen: Prisma.TaskWhereInput, period: { gte: Date; lt: Date }) {
    const base = { AND: [MGMT_TASKS, seen], ...(employeeId ? { OR: [{ assignedToId: employeeId }, { assigneeIds: { has: employeeId } }] } : {}) };
    const open = { status: { notIn: [...CLOSED_TASK_STATUSES] as never } };
    const [openN, overdue, waiting, awaiting, done] = await Promise.all([
      this.prisma.task.count({ where: { ...base, ...open } }),
      this.prisma.task.count({ where: { AND: [base, overdueTaskWhere(today)] } }),
      this.prisma.task.count({ where: { ...base, status: 'waiting' } }),
      this.prisma.task.count({ where: { ...base, status: 'submitted' } }),
      // Done IN THE PERIOD (owner, 2026-12-10: "another report, DONE TASK"): marked done on one of
      // the asked days - `doneAt`, stamped when a task is set to done (task.service).
      this.prisma.task.count({ where: { ...base, status: 'done', doneAt: period } }),
    ]);
    return { open: openN, overdue, waiting, awaiting, done };
  }

  /**
   * The month's targets for every team and every seller on the month's target list, for the Targets
   * dialog. `added`: on the list because a manager put them there, not by position. `others`: the
   * active staff with a login who are not on it, to add - `takenOff` when a manager took them off.
   */
  async targets(period: string) {
    this.checkPeriod(period);
    const { decided, staff } = await this.targetList(period);
    const list = staff.filter((e) => onTargetList(e.position, decided.get(e.id)));
    const onList = new Set(list.map((e) => e.id));
    const [rows, teams, teamRows, everybody] = await Promise.all([
      this.prisma.kpiTarget.findMany({
        where: { period, employeeId: { in: list.map((e) => e.id) } },
        select: { employeeId: true, salesTarget: true, visitTarget: true, callTarget: true, visitedUsTarget: true, customerTarget: true, updatedAt: true },
      }),
      this.prisma.team.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.prisma.teamTarget.findMany({ where: { period } }),
      this.prisma.employee.findMany({ where: { isActive: true, userId: { not: null } }, select: PERSON_SELECT, orderBy: { name: 'asc' } }),
    ]);
    const at = new Map(rows.map((r) => [r.employeeId, r]));
    const setFor = new Map(teamRows.map((t) => [t.teamKey, t]));
    // the five target topics (owner, 2026-12-27), null where none is set
    const fieldsOf = (t: TopicTargets | undefined) => Object.fromEntries(TOPIC_FIELDS.map((f) => [f, t?.[f] ?? null])) as Record<TopicField, number | null>;
    const teamRow = (teamKey: string, name: string, sellers: number) => {
      const t = setFor.get(teamKey);
      return { teamKey, name, sellers, ...fieldsOf(t) };
    };
    return {
      period,
      teams: [
        teamRow(ALL_TEAMS, 'Whole sales team', list.length),
        ...teams.map((t) => ({ t, n: list.filter((e) => e.teamId === t.id).length })).filter(({ n }) => n).map(({ t, n }) => teamRow(t.id, t.name, n)),
      ],
      sellers: list.map((e) => {
        const t = at.get(e.id);
        return {
          employeeId: e.id, name: e.name, code: e.code, position: e.position, photoUrl: e.photoUrl || e.user?.photoUrl || null, team: e.team?.name ?? null,
          ...fieldsOf(t),
          updatedAt: t?.updatedAt ? t.updatedAt.toISOString() : null,
          added: decided.get(e.id) === true && !isSellingPosition(e.position),
        };
      }),
      others: everybody.filter((e) => !onList.has(e.id)).map((e) => ({
        employeeId: e.id, name: e.name, code: e.code, position: e.position, photoUrl: e.photoUrl || e.user?.photoUrl || null, team: e.team?.name ?? null,
        takenOff: decided.get(e.id) === false,
      })),
    };
  }

  private checkPeriod(period: string) {
    if (!PERIOD_RE.test(period)) throw new BadRequestException('The month must be yyyy-mm, for example 2026-12.');
  }

  /**
   * One person's targets month by month, against what they made (owner, 2026-12-15, #5: "add or remove
   * anyone, search, and see each person's history and performance"). Six months at a time, ending with
   * `?to=` (this month when none is asked); the page steps back six months a click.
   *
   * Each month is counted as the Manager Report counts it when that month is shown: the targets saved in
   * kpi_targets, and the person's work from the work ledger - visits made to an agency's office, calls
   * to agencies, rooms sold in Mango - so a month here and the month on the report read the same, and a
   * figure opens the same records (`GET /manager-report/work`). The ledger is read once for the six
   * months, not once a month.
   *
   * Whose history: the reader's reach, as every other part of this report (`reachFor`) - everybody for
   * management, the team for its leader, their own for anybody else. Somebody off the target list still
   * has a history; each month says whether they were on the list.
   */
  async targetHistory(user: RequestUser, q: { employeeId?: string; to?: string }) {
    const { employeeId } = await this.reachFor(user, q.employeeId);
    if (!employeeId) throw new BadRequestException('Choose the person whose target history to show.');
    const today = bangkokToday();
    const thisMonth = monthOf(today);
    const last = q.to?.trim() || thisMonth;
    this.checkPeriod(last);
    if (last > thisMonth) throw new BadRequestException('The history ends this month at the latest.');
    const periods = monthsEndingAt(last, HISTORY_MONTHS);
    const reads = new ReadTally(this.logger, 'Manager Report target history');

    const person = await this.prisma.employee.findFirst({ where: { id: employeeId }, select: PERSON_SELECT });
    if (!person) throw new BadRequestException('That person is not in the staff list.');
    const [targets, changes, work] = await Promise.all([
      this.prisma.kpiTarget.findMany({
        where: { employeeId, period: { in: periods } },
        select: { period: true, salesTarget: true, visitTarget: true, callTarget: true, visitedUsTarget: true, customerTarget: true },
      }).catch(reads.emptyOn('targets')),
      this.prisma.targetListEntry.findMany({
        where: { employeeId, fromPeriod: { lte: last } },
        select: { employeeId: true, fromPeriod: true, onList: true, createdAt: true },
      }).catch(reads.emptyOn('the target list')),
      this.ledger.load({ from: `${periods[0]}-01`, to: monthEndOf(`${last}-01`) }),
    ]);
    const targetOf = new Map(targets.map((t) => [t.period, t]));
    const mine = work.items.filter((i) => i.people.includes(employeeId));

    const months = periods.map((period) => {
      const t = targetOf.get(period);
      const end = monthEndOf(`${period}-01`);
      const current = period === thisMonth;
      const asOf = current ? today : end;
      const { counts, soldValue } = sumOf(mine.filter((i) => i.date.startsWith(`${period}-`)));
      return {
        period, from: `${period}-01`, to: end, asOf, current,
        onList: onTargetList(person.position, targetListDecisions(changes, period).get(employeeId)),
        ...topicFigures(counts, soldValue, asOf, (field) => ({ target: (t as TopicTargets | undefined)?.[field] })),
      };
    });
    const record = (key: (typeof TARGET_TOPICS)[number]['key']) => targetRecord(months.map((m) => ({ finished: !m.current, fig: m[key] })));
    const later = addMonths(last, HISTORY_MONTHS);
    return {
      person: {
        employeeId: person.id, name: person.name, code: person.code, position: person.position,
        team: person.team?.name ?? null, photoUrl: person.photoUrl || person.user?.photoUrl || null,
      },
      range: { from: periods[0], to: last, today },
      /** Where the six months before these end, and the six after them - null when these end with this month. */
      earlier: addMonths(periods[0], -1),
      later: last < thisMonth ? (later < thisMonth ? later : thisMonth) : null,
      months: [...months].reverse(),
      record: Object.fromEntries(TARGET_TOPICS.map((x) => [x.key, record(x.key)])) as Record<(typeof TARGET_TOPICS)[number]['key'], ReturnType<typeof record>>,
      counting: COUNTING.targets,
      incomplete: reads.incomplete || work.status.incomplete,
      missing: [...new Set([...reads.missing, ...work.status.missing])],
    };
  }

  /**
   * Put a person on the target list, or take them off, from `period` on (target-list.rules.ts). One
   * row of changes, never an edit: the months before keep the list they had, and the person's targets
   * are not touched. Asking for what already is writes nothing.
   */
  async setTargetList(user: RequestUser, employeeId: string, period: string, dto: Record<string, unknown>) {
    this.checkPeriod(period);
    if (typeof dto?.onList !== 'boolean') throw new BadRequestException('Say whether the person is on the target list (onList: true or false).');
    const onList = dto.onList;
    const person = await this.prisma.employee.findFirst({
      where: { id: employeeId, isActive: true, userId: { not: null } },
      select: { id: true, name: true, position: true },
    });
    if (!person) throw new BadRequestException('That person is not active staff with a login.');
    const decided = await this.listDecisions(period);
    const change = targetListChange(person.position, decided.get(person.id), onList);
    if (!change) return { employeeId, period, onList, changed: false };
    await this.prisma.targetListEntry.create({ data: { employeeId, fromPeriod: period, onList, changedById: user.id } });
    // on the History, as the person it is about: who put them on or took them off, and from when
    auditQuietly(() => this.audit?.log(user.id, 'update', 'target_list', employeeId, {
      name: person.name, period, onList, note: `${onList ? 'put on' : 'taken off'} the target list from ${period}`,
    }));
    return { employeeId, period, onList, changed: true };
  }

  /** Save a team's targets for a month. A field left out keeps its value, and an empty one is cleared. */
  async setTeamTarget(user: RequestUser, teamKey: string, period: string, dto: Record<string, unknown>) {
    this.checkPeriod(period);
    if (teamKey !== ALL_TEAMS && !(await this.prisma.team.findUnique({ where: { id: teamKey }, select: { id: true } }))) {
      throw new BadRequestException('That team is not in the staff list.');
    }
    const data: Partial<Record<TopicField, number | null>> = {};
    for (const k of TOPIC_FIELDS) {
      const v = cleanTarget(k, dto?.[k]);
      if (v !== undefined) data[k] = v;
    }
    return this.prisma.teamTarget.upsert({
      where: { teamKey_period: { teamKey, period } },
      create: { teamKey, period, ...data, updatedById: user.id },
      update: { ...data, updatedById: user.id },
    });
  }
}
