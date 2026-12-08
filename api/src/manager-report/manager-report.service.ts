import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { ReadTally } from '../common/partial-read';
import { planTypeLabel } from '../common/report-types';
import { PLAN_WRITTEN_SELECT, planWritten, readPlanConversations } from '../common/written-report';
import { bangkokToday, businessInstants, dayRangeFilter, isDayString } from '../common/day-range';
import { SELLING_POSITIONS } from '../common/positions';
import { sumMoney } from '../common/money';
import { Crm360Service } from '../crm360/crm360.service';
import { ManagementService, MGMT_TASKS, peopleOn } from '../management/management.service';
import { CLOSED_TASK_STATUSES, isTaskOverdue, overdueTaskWhere } from '../task/task-overdue.rules';
import { seenBy } from '../task/task-private.rules';
import {
  SELLER_ACTIVITY_BUCKETS, SellerActivityBucket, SellerActivitySplit, addToSplit, emptySplit, isDonePlan, isPlannedPlan,
  sellerActivityBucket,
} from '../dashboard/seller-activity-split';
import { isRental, rentalValueOf, salesValueOf } from '../deals/deal-kind';
import { SellerLinkService } from '../deals/seller-link.service';
import { mangoConnected } from '../integrations/mango-re/mango-re.client';
import { MangoSaleRow, cancelledIn, sellerKeyOf, soldIn } from '../integrations/mango-re/mango-sales.rules';
import { isPhysicalVisitDone } from '../common/reporting-metrics';
import {
  DealMove, MISSED_CALL_STATUSES, SaleForTarget, achievement, dealMoveOf, eachDay, latestMovePerDeal, mangoSellerUsers, monthEndOf, monthOf,
  monthStartOf, moveStands, splitSales, targetAsOf, targetPace,
} from './manager-report.rules';

/** The two Freya reports the Marketing Report links to (web/src/pages/MarketingReportPage.tsx). */
const FREYA_LINKS = [
  { label: 'Freya Online Manager', url: 'https://claude.ai/artifact/X6rNjb5UqjgKVVbGQuosEa' },
  { label: 'GTG Freya Content Studio', url: 'https://claude.ai/artifact/TWjjDWCaANcguSbnvDYDvq' },
];

const PLAN_SELECT = {
  id: true, planDate: true, planTime: true, status: true, outcome: true, employeeId: true,
  workflowTemplate: true, actionType: true, communicationType: true, plannedCommunicationType: true,
  employee: { select: { name: true } },
  agency: { select: { id: true, code: true, name: true } },
  ...PLAN_WRITTEN_SELECT,
  report: { select: { ...PLAN_WRITTEN_SELECT.report.select, recipientName: true } },
  checkin: { select: { checkinAt: true, photos: { select: { url: true }, take: 8 }, _count: { select: { photos: true } } } },
} as const;

type PlanPayload = Prisma.VisitPlanGetPayload<{ select: typeof PLAN_SELECT }>;
/** A plan as every list of the report shows it, with what the seller wrote. */
const planRowOf = (p: PlanPayload, talks: Map<string, string>, name?: string) => ({
  id: p.id,
  date: p.planDate.toISOString().slice(0, 10),
  time: p.planTime ?? null,
  employeeId: p.employeeId,
  seller: p.employee?.name ?? name ?? '—',
  agencyId: p.agency?.id ?? null,
  agency: `${p.agency?.code ?? ''} ${p.agency?.name ?? ''}`.trim() || '—',
  type: planTypeLabel(p),
  status: p.status,
  outcome: p.outcome ?? null,
  done: isDonePlan(p),
  reportComplete: !!p.report,
  summary: p.report?.summary ?? null,
  written: planWritten(p, talks.get(p.id)),
  recipient: p.report?.recipientName ?? null,
});

/** Rows a list on the page carries. The figure above a list is counted by the database, never from it. */
const LIST_ROWS = 300;
/** A guard on the reads that are summed in memory, not a working limit: a busy year is far below it. */
const READ_GUARD = 50_000;

/** What each figure counts, in words the page shows under the figure. */
const COUNTING = {
  visitors: 'Office visits recorded in the period, as CRM 360 counts them (new-agency visits are listed apart).',
  agencyVisits: 'We Visit Them plans done with a report, as the Dashboard Seller Performance counts them.',
  calls: 'Call plans done with a report (Seller Performance), and the phone call log.',
  onlineLeads: 'Customers registered in the period with lead type Online, as the Dashboard counts new leads.',
  marketing: 'Meta ad spend and impressions by day, from the same synced figures as the Marketing Report.',
  sales: 'Rooms booked in Mango in the period (by book date), cancellations not counted, at the net price - the same figure as Deals Closed on CRM 360. Cancelled = rooms Mango cancelled in the period.',
  salesFallback: 'Mango is not connected, so these are the deals moved to a won or a lost stage in Agency Care in the period and still there.',
  deals: 'Deals that moved on the deal board in the period, from their stage history; each deal once per move. Closed and Cancelled only while the deal is still there. A sale itself is counted above, from Mango.',
  tasks: 'Management tasks (the Management board), open and overdue by the shared overdue rule.',
  photos: 'Check-in photos on visit plans, and photo reports added to customers (their Photo report tab), in the period.',
  targets: 'Monthly targets per seller - the same targets the KPI page shows. Visits = visits done this month that are not calls or texts, as the KPI page counts them; calls = Call plans done; sales = rooms booked in Mango this month at the net price, as Deals Closed on CRM 360.',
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
const LEAD_PAGE = 100;

/** An online lead as the report counts and lists it; the total, a channel and a seller use the one rule. */
const onlineLeadWhere = (instants: { gte: Date; lt: Date }, employeeId?: string) => ({
  createdAt: instants, dataScope: { not: 'legacy' }, leadType: 'online', ...(employeeId ? { ownerIds: { has: employeeId } } : {}),
});
/** A channel as the report names it; a lead saved without one is "unspecified". */
const channelName = (v: string | null | undefined) => (v ?? '').trim() || 'unspecified';
const LEAD_SELECT = { id: true, name: true, onlineChannel: true, createdAt: true, ownerIds: true } as const;
const leadRow = (l: { id: string; name: string; onlineChannel: string | null; createdAt: Date; ownerIds: string[] }, empName: Map<string, string>) => ({
  id: l.id, name: l.name, channel: l.onlineChannel ?? null, at: l.createdAt.toISOString(),
  owners: l.ownerIds.map((id) => empName.get(id)).filter(Boolean) as string[],
});

export type ManagerReportQuery = { from?: string; to?: string; employeeId?: string };

@Injectable()
export class ManagerReportService {
  private readonly logger = new Logger(ManagerReportService.name);

  constructor(
    private prisma: PrismaService,
    private crm360: Crm360Service,
    private management: ManagementService,
    private sellerLinks: SellerLinkService,
  ) {}

  /** The selling staff a report is about: everyone selling, or the one person asked for. */
  private async people(employeeId?: string) {
    const sellers = await this.prisma.employee.findMany({
      where: { isActive: true, userId: { not: null }, position: { in: [...SELLING_POSITIONS] as never } },
      select: { id: true, name: true, code: true, position: true, userId: true, photoUrl: true, user: { select: { photoUrl: true } } },
      orderBy: { name: 'asc' },
    });
    if (!employeeId) return { list: sellers, one: null as (typeof sellers)[number] | null };
    const one = sellers.find((e) => e.id === employeeId) ?? await this.prisma.employee.findFirst({
      where: { id: employeeId },
      select: { id: true, name: true, code: true, position: true, userId: true, photoUrl: true, user: { select: { photoUrl: true } } },
    });
    if (!one) throw new BadRequestException('That person is not in the staff list.');
    return { list: [one], one };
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
  async callLog(q: ManagerReportQuery & { kind?: string; skip?: string }) {
    const kind = (q.kind?.trim() || 'all') as CallLogKind;
    if (!CALL_LOG_KINDS.includes(kind)) throw new BadRequestException('Ask for all, outbound or missed calls.');
    const skip = Math.max(0, Math.floor(Number(q.skip ?? 0)) || 0);
    const { instants } = this.rangeOf(q);
    const where: Prisma.CallHistoryWhereInput = { startedAt: instants, ...(q.employeeId ? { employeeId: q.employeeId } : {}), ...CALL_KIND_WHERE[kind] };
    const [total, rows] = await Promise.all([
      this.prisma.callHistory.count({ where }),
      this.prisma.callHistory.findMany({
        where, select: CALL_SELECT, orderBy: [{ startedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }], skip, take: CALL_LOG_PAGE,
      }),
    ]);
    return { kind, total, skip, rows: await this.describeCalls(rows, new ReadTally(this.logger, 'Manager Report call log')) };
  }

  /**
   * The plans behind a seller's "Visits vs target" or "Calls vs target": the whole month, by the two
   * rules the figures are counted with in `report` below.
   */
  async monthPlans(q: { period?: string; employeeId?: string; kind?: string }) {
    const period = q.period?.trim() || bangkokToday().slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new BadRequestException('The month must be yyyy-mm.');
    if (!q.employeeId) throw new BadRequestException('Say whose visits or calls to list.');
    if (q.kind !== 'visits' && q.kind !== 'calls') throw new BadRequestException('Ask for visits or calls.');
    const counts = q.kind === 'visits' ? isPhysicalVisitDone : (p: PlanPayload) => isPlannedPlan(p) && isDonePlan(p) && sellerActivityBucket(p) === 'call';
    const keys = dayRangeFilter(`${period}-01`, monthEndOf(`${period}-01`), 'The month') as { gte: Date; lt: Date };
    const plans = (await this.prisma.visitPlan.findMany({
      where: { planDate: keys, employeeId: q.employeeId }, select: PLAN_SELECT, orderBy: [{ planDate: 'desc' }, { planTime: 'desc' }], take: READ_GUARD,
    })).filter(counts);
    const talks = await readPlanConversations(this.prisma, plans.map((p) => p.id), (why) => this.logger.warn(`Conversation logs not read: ${why}`));
    return { period, kind: q.kind, rows: plans.map((p) => planRowOf(p, talks)) };
  }

  /**
   * The online leads behind one channel, or of one seller, newest first, a page at a time
   * (2026-12-08: "if we click the number it need to open up"). Counted with the report's own rule; the
   * report carries only the newest leads of all channels together.
   */
  async onlineLeads(q: ManagerReportQuery & { channel?: string; skip?: string }) {
    const skip = Math.max(0, Math.floor(Number(q.skip ?? 0)) || 0);
    const channel = q.channel?.trim();
    const base = onlineLeadWhere(this.rangeOf(q).instants, q.employeeId);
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
    return { total, skip, rows: leads.map((l) => leadRow(l, name)) };
  }

  /** The calls as the page shows them: who called, whom, and how it ended. */
  private async describeCalls(rows: CallLogRow[], reads: ReadTally) {
    const idsOf = (pick: (c: CallLogRow) => string | null) => [...new Set(rows.map(pick).filter(Boolean))] as string[];
    const [empIds, leadIds, agencyIds] = [idsOf((c) => c.employeeId), idsOf((c) => c.leadId), idsOf((c) => c.agencyId)];
    const [emps, leads, agencies] = await Promise.all([
      empIds.length ? this.prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, name: true } }).catch(reads.emptyOn('staff names')) : [],
      leadIds.length ? this.prisma.customerLead.findMany({ where: { id: { in: leadIds } }, select: { id: true, name: true } }).catch(reads.emptyOn('call contacts')) : [],
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }).catch(reads.emptyOn('call contacts')) : [],
    ]);
    const empName = new Map(emps.map((e) => [e.id, e.name]));
    const leadName = new Map(leads.map((l) => [l.id, l.name]));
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
    const monthKeys = dayRangeFilter(monthStartOf(to), monthEndOf(to), 'The month') as { gte: Date; lt: Date };
    const monthInstants = businessInstants(monthKeys) as { gte: Date; lt: Date };

    const { list: sellers, one } = await this.people(q.employeeId);
    const personIds = sellers.map((e) => e.id);
    const personUserIds = sellers.map((e) => e.userId).filter(Boolean) as string[];
    const scopeEmp = one ? { in: [one.id] } : undefined;
    const photoOf = (e: (typeof sellers)[number]) => e.photoUrl || e.user?.photoUrl || null;

    const stagesP = this.prisma.dealStage.findMany({ select: { key: true, isWon: true, isLost: true } }).catch(reads.emptyOn('the deal stages'));
    // Each list below is capped, so each figure is a count of its own (2026-12-07: November showed
    // 1,000 calls of 3,005 because the total was the length of the list).
    const callWhere = { startedAt: instants, ...(scopeEmp ? { employeeId: scopeEmp } : {}) };
    const leadWhere = onlineLeadWhere(instants, one?.id);
    const photoWhere = { kind: 'photo', createdAt: instants, ...(one ? { createdById: one.userId ?? '__none__' } : {}) };
    // the task figures open lists that leave out what is kept private from this person, so they do too
    const seenTasks = await seenBy(this.prisma, user.id);
    const mangoOn = mangoConnected();
    const [callGroups, leadGroups, leadOwners, photoGroups, mangoRows, sellerNames] = await Promise.all([
      this.prisma.callHistory.groupBy({ by: ['employeeId', 'direction', 'status'], where: callWhere, _count: { _all: true } }).catch(reads.emptyOn('the call log')),
      this.prisma.customerLead.groupBy({ by: ['onlineChannel'], where: leadWhere, _count: { _all: true } }).catch(reads.emptyOn('online leads')),
      this.prisma.customerLead.findMany({ where: leadWhere, select: { ownerIds: true }, take: READ_GUARD }).catch(reads.emptyOn('online leads')),
      this.prisma.customerRecord.groupBy({ by: ['customerLeadId'], where: photoWhere, _count: { _all: true } }).catch(reads.emptyOn('photo reports')),
      (mangoOn ? this.prisma.mangoSale.findMany({ take: READ_GUARD }) : Promise.resolve([])).catch(reads.emptyOn('the Mango sales')),
      mangoOn ? reads.of('the Mango seller names', this.sellerLinks.resolver(), null) : null,
    ]);
    const mango = mangoRows as unknown as MangoSaleRow[];

    const [crm, plans, callLog, leads, adRows, campaignRows, lastSync, moves, meetings, stages, targetRows, monthPlans, monthMoves, mgmtCounts, team, sellerTasks, photoRecords] = await Promise.all([
      reads.of('visitors', this.crm360.daily(user, { dateFrom: from, dateTo: to, ownerId: one?.userId ?? undefined }), null),
      this.prisma.visitPlan.findMany({ where: { planDate: keys, ...(scopeEmp ? { employeeId: scopeEmp } : {}) }, select: PLAN_SELECT, orderBy: [{ planDate: 'asc' }, { planTime: 'asc' }], take: READ_GUARD })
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
        orderBy: { createdAt: 'desc' }, take: LIST_ROWS,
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
        where: { meetingDate: keys, deletedAt: null, ...(one ? { attendeeIds: { has: one.id } } : {}) },
        select: {
          id: true, type: true, title: true, meetingDate: true, startTime: true, attendeeIds: true,
          _count: { select: { agendaItems: { where: { deletedAt: null } }, actionItems: { where: { deletedAt: null } } } },
        },
        orderBy: [{ meetingDate: 'asc' }, { startTime: 'asc' }], take: 200,
      }).catch(reads.emptyOn('meetings')),
      stagesP,
      this.prisma.kpiTarget.findMany({ where: { period, employeeId: { in: personIds } }, select: { employeeId: true, salesTarget: true, visitTarget: true, callTarget: true } })
        .catch(reads.emptyOn('targets')),
      this.prisma.visitPlan.findMany({
        where: { planDate: monthKeys, employeeId: { in: personIds } },
        select: { employeeId: true, status: true, workflowTemplate: true, actionType: true, communicationType: true, plannedCommunicationType: true, report: { select: { id: true } } },
        take: READ_GUARD,
      }).catch(reads.emptyOn("the month's visits and calls")),
      this.prisma.leadStatusHistory.findMany({ where: { changedAt: monthInstants }, select: { bookingId: true, newStage: true, newSubStatus: true, changedAt: true }, take: READ_GUARD })
        .catch(reads.emptyOn("the month's closed deals")),
      this.mgmtCounts(one?.id, today, seenTasks).catch(reads.nullOn('management tasks')),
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

    // ── names for the ids the rows carry ───────────────────────────────────────────────────────
    const empIds = [...new Set(plans.map((p) => p.employeeId))] as string[];
    const emps = empIds.length
      ? await this.prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, name: true } }).catch(reads.emptyOn('staff names'))
      : [];
    const empName = new Map<string, string>([...emps.map((e) => [e.id, e.name] as [string, string]), ...sellers.map((e) => [e.id, e.name] as [string, string])]);

    // ── agency visits, calls and texts: the Seller Performance split, row by row ──────────────
    type PlanRow = (typeof plans)[number];
    const talks = await readPlanConversations(this.prisma, plans.map((p) => p.id), reads.emptyOn('the conversation logs'));
    const planRow = (p: PlanRow) => planRowOf(p, talks, empName.get(p.employeeId));
    const doneIn = (bucket: SellerActivityBucket) => plans.filter((p) => isPlannedPlan(p) && isDonePlan(p) && sellerActivityBucket(p) === bucket);
    const plannedIn = (bucket: SellerActivityBucket) => plans.filter((p) => isPlannedPlan(p) && sellerActivityBucket(p) === bucket);
    // "planned" counts the done ones as well, so its list is the done rows plus these
    const notDoneIn = (bucket: SellerActivityBucket) => plannedIn(bucket).filter((p) => !isDonePlan(p)).map(planRow).reverse();
    const weVisitDone = doneIn('weVisit');
    const bySellerVisits = new Map<string, { employeeId: string; seller: string; count: number; agencies: Set<string> }>();
    for (const p of weVisitDone) {
      const r = bySellerVisits.get(p.employeeId) ?? { employeeId: p.employeeId, seller: p.employee?.name ?? empName.get(p.employeeId) ?? '—', count: 0, agencies: new Set<string>() };
      r.count++;
      if (p.agency?.id) r.agencies.add(p.agency.id);
      bySellerVisits.set(p.employeeId, r);
    }
    const agencyVisits = {
      done: weVisitDone.length,
      planned: plannedIn('weVisit').length,
      agencies: new Set(weVisitDone.map((p) => p.agency?.id).filter(Boolean)).size,
      bySeller: [...bySellerVisits.values()].sort((a, b) => b.count - a.count).map((r) => ({ employeeId: r.employeeId, seller: r.seller, count: r.count, agencies: r.agencies.size })),
      rows: weVisitDone.map(planRow).reverse(),
      notDoneRows: notDoneIn('weVisit'),
      /** The agency came to us: the "Visit us" figure of the sellers' table. */
      visitUsRows: doneIn('visitUs').map(planRow).reverse(),
    };

    const callsDone = doneIn('call');
    const textsDone = doneIn('text');
    const callCount = (match: (g: (typeof callGroups)[number]) => boolean) => callGroups.reduce((n, g) => n + (match(g) ? g._count._all : 0), 0);
    const calls = {
      done: callsDone.length,
      planned: plannedIn('call').length,
      textsDone: textsDone.length,
      unmarked: doneIn('callTextUnmarked').length,
      rows: callsDone.map(planRow).reverse(),
      notDoneRows: notDoneIn('call'),
      textRows: textsDone.map(planRow).reverse(),
      log: {
        total: callCount(() => true),
        outbound: callCount((g) => g.direction !== 'inbound'),
        missed: callCount((g) => MISSED_CALL_STATUSES.includes(g.status)),
        rows: await this.describeCalls(callLog, reads),
      },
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
    const reportCards = new Map<string, { leadId: string; customer: string; by: string; date: string; at: string; recordIds: string[] }>();
    for (const r of photoRecords) {
      const date = bangkokToday(r.createdAt); // the Bangkok day of that instant
      const k = `${r.customerLeadId}|${r.createdById ?? ''}|${date}`;
      const c = reportCards.get(k) ?? {
        leadId: r.customerLeadId, customer: photoLeadName.get(r.customerLeadId) ?? '—',
        by: r.createdById ? (photoUserName.get(r.createdById) ?? '—') : '—', date, at: r.createdAt.toISOString(), recordIds: [],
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
    const onlineLeads = {
      total: leadGroups.reduce((n, g) => n + g._count._all, 0),
      byChannel: [...channelCount.entries()].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ key, count })),
      rows: leads.map((l) => leadRow(l, empName)),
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
    const monthWon = mangoOn ? [] : classify(monthMoves).filter((m) => m.move === 'closed'); // Mango's own sales otherwise
    const bookingIds = [...new Set([...rangeMoves, ...monthWon].map((m) => m.bookingId))];
    const deals = bookingIds.length
      ? await this.prisma.booking.findMany({
          where: { id: { in: bookingIds }, deletedAt: null, dataScope: { not: 'legacy' } },
          select: {
            id: true, status: true, customerName: true, projectName: true, interestedProjects: true, unit: true, unitCount: true,
            sellingPrice: true, discount: true, dealType: true, rentMonthly: true, rentMonths: true,
            saleId: true, closerId: true, leadId: true, agencyId: true, agentName: true,
          },
        }).catch(reads.emptyOn('the deals that moved'))
      : [];
    const dealAt = new Map(deals.map((d) => [d.id, d]));
    const dealUserIds = [...new Set(deals.flatMap((d) => [d.saleId, d.closerId]).filter(Boolean))] as string[];
    const dealAgencyIds = [...new Set(deals.map((d) => d.agencyId).filter(Boolean))] as string[];
    const [dealUsers, dealAgencies] = await Promise.all([
      dealUserIds.length ? this.prisma.user.findMany({ where: { id: { in: dealUserIds } }, select: { id: true, name: true } }).catch(reads.emptyOn('deal sellers')) : [],
      dealAgencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: dealAgencyIds } }, select: { id: true, name: true } }).catch(reads.emptyOn('deal agencies')) : [],
    ]);
    const userName = new Map(dealUsers.map((u) => [u.id, u.name]));
    const dealAgencyName = new Map(dealAgencies.map((a) => [a.id, a.name]));
    const inScope = (d: (typeof deals)[number]) => !one?.userId || d.saleId === one.userId || d.closerId === one.userId;
    const dealValue = (d: (typeof deals)[number]) => (isRental(d) ? rentalValueOf(d) : salesValueOf(d));
    const dealRows = rangeMoves
      .map((m) => ({ m, d: dealAt.get(m.bookingId) }))
      .filter((x): x is { m: (typeof rangeMoves)[number]; d: (typeof deals)[number] } => !!x.d && inScope(x.d) && moveStands(x.m.move, x.d.status, wonKeys, lostKeys))
      .map(({ m, d }) => ({
        bookingId: d.id, move: m.move, at: m.changedAt.toISOString(), reason: (m as { reason?: string | null }).reason ?? null,
        customer: d.customerName || '—', project: d.projectName || d.interestedProjects?.[0] || '—', room: d.unit || '—',
        units: d.unitCount ?? 1, value: dealValue(d), rental: isRental(d),
        seller: d.saleId ? (userName.get(d.saleId) ?? '—') : '—',
        agencyId: d.agencyId ?? null, agency: d.agencyId ? (dealAgencyName.get(d.agencyId) ?? d.agentName ?? '—') : (d.agentName || null),
        leadId: d.leadId ?? null,
      }));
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
    };

    // ── sold and cancelled: Mango's rooms, the rule of CRM 360's Deals Closed (owner, 2026-11-26) ──
    // The deal board is not where a sale is recorded: in the first week of December it held six
    // "closed" deals without a room or a price while Mango held the one room sold, at 3.40M.
    const sellerUsers = sellerNames
      ? mangoSellerUsers(mango, (name) => ({ userId: this.sellerLinks.resolve(name, sellerNames).userId, userName: null }))
      : new Map<string, string>();
    const mangoUserOf = (r: MangoSaleRow) => sellerUsers.get(sellerKeyOf(r)) ?? null;
    const nameOfUser = new Map(sellers.filter((e) => e.userId).map((e) => [e.userId as string, e.name]));
    const mangoSeller = (r: MangoSaleRow) => nameOfUser.get(mangoUserOf(r) ?? '') || r.saleName || r.saleCode || 'No seller on the record';
    const mine = (r: MangoSaleRow) => !one || (!!one.userId && mangoUserOf(r) === one.userId);
    const mangoRow = (r: MangoSaleRow, state: 'sold' | 'cancelled') => {
      const at = state === 'sold' ? r.bookDate : r.cancelDate;
      return {
        id: `${r.maincode}:${r.docno}`, state, date: at ? bangkokToday(at) : null, bookingId: null as string | null,
        project: r.projectName || r.projectCode || '—', room: [r.building, r.room].filter(Boolean).join(' · ') || r.unitCode || '—',
        customer: r.customerName || '—', seller: mangoSeller(r), number: r.contractNumber || r.bookNumber || null, units: 1, value: r.netAmount,
      };
    };
    const boardRow = (r: (typeof dealRows)[number], state: 'sold' | 'cancelled') => ({
      id: `${state}:${r.bookingId}`, state, date: bangkokToday(new Date(r.at)), bookingId: r.bookingId as string | null,
      project: r.project, room: r.room, customer: r.customer, seller: r.seller, number: null as string | null, units: r.units, value: r.value,
    });
    const soldRows = mangoOn
      ? soldIn(mango, 'book', instants.gte, instants.lt).filter(mine).map((r) => mangoRow(r, 'sold'))
      : dealRows.filter((r) => r.move === 'closed' && !r.rental).map((r) => boardRow(r, 'sold'));
    const cancelledRows = mangoOn
      ? cancelledIn(mango, instants.gte, instants.lt).filter(mine).map((r) => mangoRow(r, 'cancelled'))
      : dealRows.filter((r) => r.move === 'cancelled' && !r.rental).map((r) => boardRow(r, 'cancelled'));
    const saleTotal = (rows: { units: number; value: number }[]) => ({ units: rows.reduce((n, r) => n + r.units, 0), value: sumMoney(rows.map((r) => r.value)) });
    const sales = {
      source: mangoOn ? 'mango' as const : 'agency_care' as const,
      sold: saleTotal(soldRows),
      cancelled: saleTotal(cancelledRows),
      rows: [...soldRows, ...cancelledRows].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')),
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
    const monthSplit = new Map<string, SellerActivitySplit>();
    for (const p of monthPlans) {
      if (!monthSplit.has(p.employeeId)) monthSplit.set(p.employeeId, emptySplit());
      addToSplit(monthSplit.get(p.employeeId)!, p);
    }
    // Visits against the visit target are counted as the KPI page counts them (kpi.service.ts: a done
    // plan that is not a call or text, by the plan's own seller), because both pages read the one
    // saved target - two pages measuring it two ways would show two different progresses.
    const physicalBy = new Map<string, number>();
    for (const p of monthPlans) if (isPhysicalVisitDone(p)) physicalBy.set(p.employeeId, (physicalBy.get(p.employeeId) ?? 0) + 1);
    const userToEmp = new Map(sellers.filter((e) => e.userId).map((e) => [e.userId as string, e.id]));
    const monthSold: SaleForTarget[] = mangoOn
      ? soldIn(mango, 'book', monthInstants.gte, monthInstants.lt).map((r) => ({ userId: mangoUserOf(r), seller: mangoSeller(r), units: 1, value: r.netAmount }))
      : monthWon.flatMap((m) => {
        const d = dealAt.get(m.bookingId);
        // a lease is not a sale (deals/deal-kind.ts), and a close since undone is not one either
        if (!d || isRental(d) || !moveStands('closed', d.status, wonKeys, lostKeys)) return [];
        return [{ userId: d.saleId ?? null, seller: d.saleId ? (userName.get(d.saleId) ?? '—') : 'No seller on the deal', units: d.unitCount ?? 1, value: salesValueOf(d) }];
      });
    const monthSales = splitSales(monthSold, userToEmp);

    // ── the seller table: the period's work, and the month against its targets ────────────────
    const rangeSplit = new Map<string, SellerActivitySplit>();
    for (const p of plans) {
      if (!rangeSplit.has(p.employeeId)) rangeSplit.set(p.employeeId, emptySplit());
      addToSplit(rangeSplit.get(p.employeeId)!, p);
    }
    const logBy = new Map<string, number>();
    for (const g of callGroups) if (g.employeeId) logBy.set(g.employeeId, (logBy.get(g.employeeId) ?? 0) + g._count._all);
    const leadsBy = new Map<string, number>();
    for (const l of leadOwners) for (const id of l.ownerIds) leadsBy.set(id, (leadsBy.get(id) ?? 0) + 1);
    const sellerRows = sellers.map((e) => {
      const split = rangeSplit.get(e.id) ?? emptySplit();
      const ms = monthSplit.get(e.id) ?? emptySplit();
      const t = targetOf.get(e.id);
      const sold = monthSales.by.get(e.id) ?? { value: 0, units: 0 };
      const target = (actual: number, value: number | null | undefined) => ({
        actual, target: value ?? null, pct: achievement(actual, value), pace: targetPace(actual, value, asOf),
      });
      return {
        employeeId: e.id, name: e.name, code: e.code, position: e.position, photoUrl: photoOf(e),
        split, callLog: logBy.get(e.id) ?? 0, onlineLeads: leadsBy.get(e.id) ?? 0,
        tasks: sellerTaskCount.get(e.id) ?? { open: 0, overdue: 0 },
        month: {
          visits: target(physicalBy.get(e.id) ?? 0, t?.visitTarget),
          calls: target(ms.call.done, t?.callTarget),
          sales: { ...target(sold.value, t?.salesTarget), units: sold.units },
        },
      };
    });
    const sum = (pick: (r: (typeof sellerRows)[number]) => { actual: number; target: number | null }) => {
      const actual = sellerRows.reduce((s, r) => s + pick(r).actual, 0);
      const target = sellerRows.reduce((s, r) => s + (pick(r).target ?? 0), 0);
      return { actual, target: target || null, pct: achievement(actual, target), pace: targetPace(actual, target, asOf) };
    };

    // The team's sales are the whole month's, the sellers below plus the rest, so the figure is the
    // one CRM 360 shows for the month. One person's report is that person's alone.
    const sellerSales = sum((r) => r.month.sales);
    const teamSales = one ? sellerSales.actual : sumMoney([sellerSales.actual, monthSales.other.value]);

    const v = crm;
    // Read from the drill tags, not from `discussion`: that list is the top ten purposes only, so a
    // quiet week's orientations could drop off it and read as zero. A tag holds each visit once,
    // which is also what its list shows when the figure is opened.
    const tagged = (tag: string) => v?.drill?.tags?.[tag]?.length ?? 0;
    return {
      range: { from, to, today, period, monthStart: monthStartOf(to), asOf },
      person: one ? { employeeId: one.id, name: one.name, photoUrl: photoOf(one) } : null,
      ...reads.status,
      counting: COUNTING,
      headline: {
        visitors: v?.kpis.totalVisitors ?? 0,
        agencyVisits: agencyVisits.done,
        calls: calls.done,
        callLog: calls.log.total,
        onlineLeads: onlineLeads.total,
        sold: sales.sold.units,
        soldValue: sales.sold.value,
        cancelled: sales.cancelled.units,
        cancelledValue: sales.cancelled.value,
        reserved: dealsOut.reservation.deals,
        putOnHold: dealsOut.holding.deals,
        holdingNow: dealsOut.now?.holding ?? 0,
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
      tasks: { ...(mgmtCounts ?? { open: 0, overdue: 0, waiting: 0, awaiting: 0 }), team },
      meetings: meetings.map((m) => ({
        id: m.id, type: m.type, title: m.title, date: m.meetingDate.toISOString().slice(0, 10), time: m.startTime ?? null,
        attendees: m.attendeeIds.length, agendaItems: m._count.agendaItems, actionItems: m._count.actionItems,
      })),
      photos,
      sellers: sellerRows,
      targets: {
        period,
        visits: sum((r) => r.month.visits),
        calls: sum((r) => r.month.calls),
        sales: { actual: teamSales, target: sellerSales.target, pct: achievement(teamSales, sellerSales.target), pace: targetPace(teamSales, sellerSales.target, asOf) },
        salesOther: one || !monthSales.other.units ? null : monthSales.other,
        sellersWithTargets: sellerRows.filter((r) => r.month.visits.target !== null || r.month.calls.target !== null || r.month.sales.target !== null).length,
      },
      buckets: SELLER_ACTIVITY_BUCKETS,
    };
  }

  /** The Management board's own four numbers: open, overdue, waiting, awaiting approval. */
  private async mgmtCounts(employeeId: string | undefined, today: string, seen: Prisma.TaskWhereInput) {
    const base = { AND: [MGMT_TASKS, seen], ...(employeeId ? { OR: [{ assignedToId: employeeId }, { assigneeIds: { has: employeeId } }] } : {}) };
    const open = { status: { notIn: [...CLOSED_TASK_STATUSES] as never } };
    const [openN, overdue, waiting, awaiting] = await Promise.all([
      this.prisma.task.count({ where: { ...base, ...open } }),
      this.prisma.task.count({ where: { AND: [base, overdueTaskWhere(today)] } }),
      this.prisma.task.count({ where: { ...base, status: 'waiting' } }),
      this.prisma.task.count({ where: { ...base, status: 'submitted' } }),
    ]);
    return { open: openN, overdue, waiting, awaiting };
  }

  /** The month's targets for every seller, for the Targets dialog. */
  async targets(period: string) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new BadRequestException('The month must be yyyy-mm, for example 2026-12.');
    const { list } = await this.people();
    const rows = await this.prisma.kpiTarget.findMany({
      where: { period, employeeId: { in: list.map((e) => e.id) } },
      select: { employeeId: true, salesTarget: true, visitTarget: true, callTarget: true, updatedAt: true },
    });
    const at = new Map(rows.map((r) => [r.employeeId, r]));
    return {
      period,
      sellers: list.map((e) => {
        const t = at.get(e.id);
        return {
          employeeId: e.id, name: e.name, code: e.code, position: e.position, photoUrl: e.photoUrl || e.user?.photoUrl || null,
          salesTarget: t?.salesTarget ?? null, visitTarget: t?.visitTarget ?? null, callTarget: t?.callTarget ?? null,
          updatedAt: t?.updatedAt ? t.updatedAt.toISOString() : null,
        };
      }),
    };
  }
}
