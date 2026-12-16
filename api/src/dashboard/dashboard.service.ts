import { BadRequestException, ForbiddenException, Injectable, Logger, Optional } from '@nestjs/common';
import { CustomerSightService, NOT_YOUR_AGENCY, agencySightWhere, type Sight } from '../common/customer-sight';
import { WorkVisibilityService } from '../common/work-visibility';
import { PrismaService } from '../prisma/prisma.service';
import { MERGED_STAGE } from '../common/report-status-stage';
import { PROGRESS_SELECT, progressOf } from '../common/activity-progress';
import { RequestUser } from '../common/current-user.decorator';
import { bangkokToday, businessDay, businessDayStart, businessInstants, dayRangeFilter, parseDayUTC } from '../common/day-range';
import { type LeadBrief, leadReader, readLeadBriefs } from '../common/lead-brief';
import { officeVisitProgress } from '../common/office-visit-progress';
import { SELLING_POSITIONS } from '../common/positions';
import { COMPANY_WIDE_ROLES } from '../common/work-visibility';
import { OFFICE_VISIT_WRITTEN_SELECT, officeVisitWritten, readPlanConversations } from '../common/written-report';
import { purposeLabels } from '../crm360/crm360.service';
import { loadHoldingExtras } from '../deals/holding-extras';
import { deadlineState } from '../deals/hold-follow-up.rules';
import { seenBy } from '../task/task-private.rules';
import {
  ACTIVITY_KINDS, type ActivityDayKind, type ActivityTodayKind, activityDayWhere, activityFigures, activityTodayWhere, callActivityKey,
  callLine, callNumber, callWritten, isActivityKind, leftAsReports, mayReadCall, meetingTypeLabel,
} from './activity-today.rules';
import { PLAN_ROW_SELECT, inPlanBucket, planBucket, planCategory, planRow, planVsActual, type RowPlan } from './plan-rows.rules';
import {
  SELLER_ACTIVITY_BUCKETS, addToSplit, emptySplit, isDonePlan, isPlannedPlan, sellerActivityBucket,
  type SellerActivityBucket, type SellerActivitySplit,
} from './seller-activity-split';

// Phase 1: Holding is the merged stage plus its sub status. Old rows that were never
// remapped still answer to status 'holding', so both are matched. A deleted deal is not on hold:
// the board and CRM 360 never showed it, this card counted it (2026-12-08).
const HOLDING_WHERE = { deletedAt: null, OR: [{ status: MERGED_STAGE, subStatus: 'holding' }, { status: 'holding' }] };

/** Total Active Agencies, and the list behind it. */
const ACTIVE_AGENCY_WHERE = { status: 'active' as const };

const AGENCY_ROW_SELECT = {
  id: true, code: true, name: true, level: true, tier: true, zone: true, province: true, status: true, lastVisitAt: true,
} as const;

/** A reader's sight when it is limited - anybody but a manager (common/customer-sight.ts). */
type LimitedSight = Extract<Sight, { all: false }>;

/** One line of "Total Salespeople Activity Today", in the fields every activity list reads. */
export interface ActivityTodayRow {
  kind: ActivityTodayKind;
  id: string;
  date: string;
  time: string | null;
  agencyId: string | null;
  agency: string;
  seller: string;
  recipient: string | null;
  type: string;
  purpose: string | null;
  details: string | null;
  status: string | null;
  written: string | null;
  reportState?: string;
  followUpMissing?: boolean;
  unfinished?: boolean;
  /** The activity whose report this is; empty for a phone call nobody wrote an activity about. */
  planId: string | null;
  officeVisitId: string | null;
  /** The viewer may not read who was on the line. */
  restricted?: boolean;
  /**
   * The people who did it, each with the id the record holds - an Employee for a plan or a phone
   * call, a login for an office visit or an appointment - so the page can show their faces.
   */
  faces?: { employeeId?: string | null; userId?: string | null; name: string }[];
}

/** One line of the day's activity table on CRM 360: the kinds above, and meetings and reports. */
export type ActivityDayRow = Omit<ActivityTodayRow, 'kind'> & { kind: ActivityDayKind; appointmentId?: string | null };

@Injectable()
export class DashboardService {
  private readonly logger = new Logger(DashboardService.name);

  constructor(
    private prisma: PrismaService,
    // Who sees which customer and agency (common/customer-sight.ts). Global in the app; optional so
    // the bare unit tests can build this service with a database alone.
    @Optional() private sightService?: CustomerSightService,
  ) {}

  private get sight(): CustomerSightService {
    return (this.sightService ??= new CustomerSightService(this.prisma, new WorkVisibilityService(this.prisma)));
  }

  /**
   * What the reader may see (owner, 2026-12-10), or `null` for everything: a manager, or an in-process
   * caller with no user. This page is open to the closer role, and every list on it used to be the
   * whole company's; a closer now sees their own work, and the leader set on a team that team's.
   * See `scope`, which every figure and its list read, so a number and the rows behind it still agree.
   */
  private async sightOf(user?: RequestUser): Promise<LimitedSight | null> {
    if (!user) return null;
    const s = await this.sight.sightFor(user);
    return s.all ? null : s;
  }

  // ภาพรวมของวัน (default = วันนี้)
  async summary(dateStr?: string) {
    const date = dateStr ? new Date(dateStr) : new Date();
    const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));

    const [
      totalAgencies, activeAgencies, plansToday, doneToday, employees, perEmployeeRaw,
    ] = await Promise.all([
      this.prisma.agency.count(),
      this.prisma.agency.count({ where: { status: 'active' } }),
      this.prisma.visitPlan.count({ where: { planDate: day } }),
      this.prisma.visitPlan.count({ where: { planDate: day, status: 'done' } }),
      this.prisma.employee.count({ where: { isActive: true } }),
      this.prisma.visitPlan.groupBy({ by: ['employeeId', 'status'], where: { planDate: day }, _count: true }),
    ]);

    const byEmp = new Map<string, { planned: number; done: number }>();
    for (const row of perEmployeeRaw) {
      const e = byEmp.get(row.employeeId) ?? { planned: 0, done: 0 };
      e.planned += row._count;
      if (row.status === 'done') e.done += row._count;
      byEmp.set(row.employeeId, e);
    }
    const empInfo = await this.prisma.employee.findMany({
      where: { id: { in: [...byEmp.keys()] } },
      select: { id: true, name: true, code: true },
    });
    const perEmployee = empInfo.map((emp: { id: string; name: string; code: string }) => {
      const e = byEmp.get(emp.id)!;
      return { employeeId: emp.id, name: emp.name, code: emp.code, planned: e.planned, done: e.done, completionPct: e.planned ? Math.round((e.done / e.planned) * 100) : 0 };
    });

    const pending = plansToday - doneToday;
    return {
      date: day.toISOString().slice(0, 10),
      agencies: { total: totalAgencies, active: activeAgencies, inactive: totalAgencies - activeAgencies },
      visits: { planned: plansToday, done: doneToday, pending, completionPct: plansToday ? Math.round((doneToday / plansToday) * 100) : 0 },
      employees,
      perEmployee: perEmployee.sort((a: { done: number }, b: { done: number }) => b.done - a.done),
    };
  }

  // สถิติ 7 วันย้อนหลัง
  async weekly() {
    const today = new Date();
    const days: { date: string; planned: number; done: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
      const [planned, done] = await Promise.all([
        this.prisma.visitPlan.count({ where: { planDate: day } }),
        this.prisma.visitPlan.count({ where: { planDate: day, status: 'done' } }),
      ]);
      days.push({ date: day.toISOString().slice(0, 10), planned, done });
    }
    return { days };
  }

  // แผนวันนี้พร้อมรายละเอียด (รองรับ from/to range)
  async todayPlans(dateStr?: string, fromStr?: string, toStr?: string, user?: RequestUser) {
    let where: any;
    if (fromStr || toStr) {
      where = { planDate: { ...(fromStr ? { gte: new Date(fromStr) } : {}), ...(toStr ? { lte: new Date(toStr) } : {}) } };
    } else {
      const date = dateStr ? new Date(dateStr) : new Date();
      const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
      where = { planDate: day };
    }
    // the plans of the people in the reader's sight: themselves, or the team they lead
    const sight = await this.sightOf(user);
    if (sight) where.employeeId = { in: sight.employeeIds };
    return this.prisma.visitPlan.findMany({
      where,
      orderBy: [{ planDate: 'asc' }, { employee: { name: 'asc' } }],
      include: {
        agency: { select: { id: true, code: true, name: true, phone: true, zone: true } },
        employee: { select: { id: true, name: true, code: true } },
        checkin: { select: { checkinAt: true, withinRadius: true } },
        report: { select: { id: true } },
      },
    });
  }

  // Options for the Team + Seller filter dropdowns (Seller carries teamId so the UI can cascade).
  // A reader who is not a manager is offered only the teams they lead and the people in their sight.
  async filters(user?: RequestUser) {
    const sight = await this.sightOf(user);
    const [teams, sellers] = await Promise.all([
      this.prisma.team.findMany({ where: sight ? { id: { in: sight.teamIds } } : undefined, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.prisma.employee.findMany({
        where: { isActive: true, userId: { not: null }, position: { in: [...SELLING_POSITIONS] as never }, ...(sight ? { id: { in: sight.employeeIds } } : {}) },
        select: { id: true, name: true, code: true, teamId: true, position: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    return { teams, sellers };
  }

  // Filter scope: seller = Employee id; team = Team id. filtered=false → everyone.
  // `sight` (a reader who is not a manager) narrows it to the people in it, and is always a filter -
  // so a closer's figures and lists are their own, or their team's when they lead one.
  private async scope(team?: string, seller?: string, sight?: LimitedSight | null) {
    const all = await this.prisma.employee.findMany({
      where: { isActive: true, userId: { not: null }, position: { in: [...SELLING_POSITIONS] as never } },
      select: { id: true, name: true, code: true, position: true, userId: true, teamId: true },
      orderBy: { name: 'asc' },
    });
    let emps = sight ? all.filter((e) => sight.employeeIds.includes(e.id)) : all;
    if (seller) emps = emps.filter((e) => e.id === seller);
    else if (team) emps = emps.filter((e) => e.teamId === team);
    return { emps, empIds: emps.map((e) => e.id), userIds: emps.map((e) => e.userId).filter(Boolean) as string[], filtered: !!(seller || team || sight) };
  }

  /**
   * Today, for a dashboard people read in Thailand.
   *
   * This method was called `bkkDay()` and its body was pure UTC, which is why nobody noticed that
   * the dashboard showed yesterday's figures until 07:00 every morning. It also returned ONE pair
   * of bounds and fed both date-only columns (`planDate`, `apptDate`, holiday and leave dates) and
   * timestamp columns (`checkinAt`, `createdAt`, `visitAt`) from it — and those need different
   * values. See businessDay() in common/day-range.ts.
   *
   * `dayKey` compares against a date stored at UTC midnight. `dayStart`/`dayEndExcl` are the real
   * instants the Thai day spans.
   */
  private bkkDay() {
    const d = businessDay();
    return { dayKey: d.dateKey, dayStart: d.start, dayEndExcl: d.endExclusive, todayStr: d.ymd };
  }

  /** `bkkDay` for a chosen day, yyyy-mm-dd; today when none is chosen. A day that does not exist is a 400. */
  private dayOf(date?: string) {
    if (!date) return this.bkkDay();
    const dayKey = parseDayUTC(date);
    if (!dayKey) throw new BadRequestException('The day must be a real date, yyyy-mm-dd.');
    const dayStart = businessDayStart(dayKey);
    return { dayKey, dayStart, dayEndExcl: new Date(dayStart.getTime() + 86_400_000), todayStr: date };
  }

  /**
   * The `planDate` bounds of the dashboard's date range - what the Seller Performance table counts.
   *
   * One function because two places must use the same bounds: the table (`overview`) and the list
   * behind each of its cells (`sellerPlans`, 2026-12-03). If they disagreed, clicking "1/4" would
   * open a list of some other length. `planDate` is a date key (UTC midnight), so it is bounded by
   * the range's keys, not by Bangkok instants. A missing range is today.
   */
  private plannedKeys(fromStr?: string, toStr?: string) {
    const { dayKey } = this.bkkDay();
    const asked = dayRangeFilter(fromStr, toStr, 'The dashboard date range');
    return { asked, planned: { gte: asked?.gte ?? dayKey, lt: asked?.lt ?? new Date(dayKey.getTime() + 86_400_000) } };
  }

  // ── Interactive overview — New Lead (date-range) + live snapshots (Holding / Active / Plan vs Actual) ──
  async overview(fromStr?: string, toStr?: string, team?: string, seller?: string, user?: RequestUser) {
    const { dayKey, dayStart, dayEndExcl, todayStr } = this.bkkDay();
    // `createdAt` is a timestamp, so an explicit `to` gets the whole of its last day and the
    // default is the end of the Thai day, not of the UTC day.
    // Bangkok days (owner, 2026-11-19). An asked range is read and refused by the shared rule (a bad
    // or backwards range is a 400, not a 500 or an empty board); its keys bound `planDate` (@db.Date)
    // and its Bangkok instants bound `createdAt`. A missing end is today, as before.
    const { asked, planned } = this.plannedKeys(fromStr, toStr);
    const askedAt = businessInstants(asked);
    const created = { gte: askedAt?.gte ?? dayStart, lt: askedAt?.lt ?? dayEndExcl };

    const sight = await this.sightOf(user);
    const { emps, empIds, userIds, filtered } = await this.scope(team, seller, sight);
    // Total Active Agencies: the whole company for a manager, the agencies in sight for anybody else
    // - the same condition as the list it opens (agencyList 'active').
    const agencyInSight = sight ? agencySightWhere(sight) : null;
    const scopeEmp = filtered ? { in: empIds } : undefined;
    const scopeUser = filtered ? { in: userIds } : undefined;
    const act = this.activityWhere({ empIds, userIds, filtered });

    const [
      leadRows, holdings, checkins, calls, texts, officeVisits, weekPlans,
      activeAgencies, assignments, assignedAgencyRows, rangePlans,
      holsToday, leavesToday, todayAppts,
    ] = await Promise.all([
      this.prisma.customerLead.findMany({
        where: { createdAt: created, dataScope: { not: 'legacy' }, ...(filtered ? { ownerIds: { hasSome: empIds } } : {}) },
        select: { leadType: true, onlineChannel: true },
      }),
      // after the merge a Holding deal is the merged stage + sub status 'holding'
      this.prisma.booking.count({ where: { ...HOLDING_WHERE, ...(filtered ? { saleId: scopeUser } : {}) } }),
      this.prisma.visitCheckin.count({ where: act.visit }),
      this.prisma.callHistory.count({ where: act.call }),
      this.prisma.visitPlan.count({ where: act.text }),
      this.prisma.officeVisit.count({ where: act.office }),
      this.prisma.visitPlan.findMany({ where: this.weekWhere({ empIds, filtered }), select: { ...PROGRESS_SELECT, outcome: true } }),
      this.prisma.agency.count({ where: agencyInSight ? { AND: [ACTIVE_AGENCY_WHERE, agencyInSight] } : ACTIVE_AGENCY_WHERE }), // Total Active Agencies (the whole company for a manager)
      this.prisma.agencyAssignment.groupBy({ by: ['employeeId'], where: { isActive: true, ...(filtered ? { employeeId: scopeEmp } : {}) }, _count: { _all: true } }),
      this.prisma.agencyAssignment.findMany({ where: this.assignedWhere({ empIds, filtered }), select: { agencyId: true } }), // Total Assigned Agencies (distinct, scoped)
      this.prisma.visitPlan.findMany({ where: { planDate: planned, ...(filtered ? { employeeId: scopeEmp } : {}) }, select: { ...PROGRESS_SELECT, employeeId: true, workflowTemplate: true, actionType: true, plannedCommunicationType: true } }), // Seller table (range-driven, split by kind)
      this.prisma.employeeHoliday.findMany({ where: { date: dayKey }, select: { employeeId: true } }),
      this.prisma.leaveRequest.findMany({ where: { status: 'approved', startDate: { lte: dayKey }, endDate: { gte: dayKey } }, select: { employeeId: true, leaveType: true } }),
      this.prisma.appointment.findMany({
        where: { apptDate: dayKey, status: { not: 'cancelled' }, deletedAt: null, ...(filtered ? { saleId: scopeUser } : {}) },
        select: { id: true, apptType: true, meetingType: true, meetingMode: true, status: true, startTime: true, contactPerson: true, customerName: true, saleId: true, agency: { select: { name: true } }, sale: { select: { name: true } } },
        orderBy: { startTime: 'asc' },
      }),
    ]);

    // New Lead Registered — total + by lead type + online-platform breakdown (range)
    const CH_LABEL: Record<string, string> = {
      facebook: 'Facebook', instagram: 'Instagram', google_ads: 'Google Ads', direct_call: 'Direct Call',
      whatsapp: 'WhatsApp', line: 'LINE', line_official: 'LINE Official', tiktok: 'TikTok', telegram: 'Telegram',
    };
    const byType = { walk_in: 0, online: 0, call: 0, agency: 0, unspecified: 0 };
    const platformCount = new Map<string, number>();
    for (const l of leadRows) {
      const t = (l.leadType as string) || '';
      if (t === 'walk_in') byType.walk_in++;
      else if (t === 'online') byType.online++;
      else if (t === 'call') byType.call++; // Direct Customer → Call (lead type added with Gallery Appointments)
      else if (t === 'agency') byType.agency++;
      else byType.unspecified++;
      if (t === 'online') {
        const raw = (l.onlineChannel ?? '').trim();
        const key = raw ? (CH_LABEL[raw] ? raw : 'other') : 'unspecified';
        platformCount.set(key, (platformCount.get(key) ?? 0) + 1);
      }
    }
    const platforms = [...platformCount.entries()].sort((a, b) => b[1] - a[1])
      .map(([k, v]) => ({ key: k, label: k === 'other' ? 'Other' : k === 'unspecified' ? 'Not specified' : (CH_LABEL[k] ?? k), count: v }));
    const newLeads = { total: leadRows.length, byType, platforms };

    // Total Salespeople Activity Today: each figure opens the rows its own condition found (activityToday)
    const activity = activityFigures({ visit: checkins, call: calls, text: texts, office: officeVisits });

    // Plan vs Actual: plan-rows.rules.ts decides which plans each tile counts, here and in planList
    const weekPlan = planVsActual(weekPlans);

    // Seller table (box 6) — x/y for the selected range:
    // x = activities MADE · y = total planned of that type, excl. cancelled/rescheduled. Whether the
    // report is written is a mark of its own (common/activity-progress.ts).
    // `split` is what the table shows (owner, 2026-11-30): We Visit Them / Visit Us / Call / Text /
    // Bring Customer, plus the unmarked Call / Text and event/other plans that have no column — see
    // seller-activity-split.ts. visitX/visitY/callX/callY are the old two-column figures, left in the
    // response unchanged for any other reader; the five columns + the two extras add up to them.
    const asgMap = new Map(assignments.map((g) => [g.employeeId, g._count._all]));
    type SX = { visitX: number; visitY: number; callX: number; callY: number };
    const sx = new Map<string, SX>();
    const splits = new Map<string, SellerActivitySplit>();
    const EXCL = ['cancelled', 'rescheduled', 'postponed'];
    for (const p of rangePlans) {
      if (!sx.has(p.employeeId)) sx.set(p.employeeId, { visitX: 0, visitY: 0, callX: 0, callY: 0 });
      if (!splits.has(p.employeeId)) splits.set(p.employeeId, emptySplit());
      addToSplit(splits.get(p.employeeId)!, p);
      const s = sx.get(p.employeeId)!;
      if (EXCL.includes(p.status)) continue;
      const isCall = p.workflowTemplate === 'call_appointment';
      if (isCall) { s.callY++; if (p.status === 'done' && p.report) s.callX++; }
      else { s.visitY++; if (p.status === 'done' && p.report) s.visitX++; }
    }
    const offSet = new Map<string, string>();
    for (const h of holsToday) offSet.set(h.employeeId, 'holiday');
    for (const l of leavesToday) offSet.set(l.employeeId, l.leaveType || 'leave');

    const sellers = emps.map((e) => {
      const s = sx.get(e.id) ?? { visitX: 0, visitY: 0, callX: 0, callY: 0 };
      return {
        id: e.id, name: e.name, code: e.code, position: e.position,
        agencies: asgMap.get(e.id) ?? 0,
        visitX: s.visitX, visitY: s.visitY, callX: s.callX, callY: s.callY,
        split: splits.get(e.id) ?? emptySplit(),
        status: offSet.get(e.id) ? 'off' : 'working',
        offReason: offSet.get(e.id) ?? null,
      };
    });
    const assignedAgencies = new Set(assignedAgencyRows.map((a) => a.agencyId)).size;
    const attendance = {
      working: sellers.filter((s) => s.status === 'working').map((s) => ({ name: s.name, code: s.code })),
      off: sellers.filter((s) => s.status === 'off').map((s) => ({ name: s.name, code: s.code, reason: s.offReason })),
    };

    return {
      date: todayStr,
      // The label is the Thai date, not the UTC date of an exclusive bound — those differ for the
      // first seven hours of every day, which is the whole point of this change.
      range: { from: fromStr || todayStr, to: toStr ? new Date(toStr).toISOString().slice(0, 10) : todayStr },
      newLeads,
      holdings,
      activity,
      weekPlan,
      totals: { activeAgencies, assignedAgencies, activeAssignments: assignments.reduce((s, g) => s + g._count._all, 0), sellers: sellers.length },
      attendance,
      sellers,
      todayAppointments: todayAppts.map((a) => ({
        id: a.id,
        time: a.startTime ? new Date(a.startTime).toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' }) : '',
        // a Direct Customer gallery appointment has no agency — show the customer instead of a blank
        seller: a.sale?.name ?? '', agency: a.agency?.name ?? a.customerName ?? '', contact: a.contactPerson ?? '',
        type: meetingTypeLabel(a),
        status: a.status,
      })),
    };
  }

  // ── what each figure counts: one condition for the number and for its list ──

  /** Plan vs Actual is this week, Sunday to today. `planDate` is a date key, bounded with keys. */
  private weekWhere({ empIds, filtered }: { empIds: string[]; filtered: boolean }) {
    const { dayKey } = this.bkkDay();
    const weekStart = new Date(dayKey);
    weekStart.setUTCDate(dayKey.getUTCDate() - dayKey.getUTCDay());
    return { planDate: { gte: weekStart, lte: dayKey }, ...(filtered ? { employeeId: { in: empIds } } : {}) };
  }

  private assignedWhere({ empIds, filtered }: { empIds: string[]; filtered: boolean }) {
    return { isActive: true, ...(filtered ? { employeeId: { in: empIds } } : {}) };
  }

  private activityWhere({ empIds, userIds, filtered }: { empIds: string[]; userIds: string[]; filtered: boolean }) {
    const { dayStart, dayEndExcl } = this.bkkDay();
    return activityTodayWhere({ start: dayStart, endExclusive: dayEndExcl }, filtered ? { empIds, userIds } : null);
  }

  /** The plans behind a tile of Plan vs Actual: planned | visited | unable | made. */
  async planList(bucket: string, team?: string, seller?: string, user?: RequestUser) {
    const asked = planBucket(bucket);
    const rows = await this.prisma.visitPlan.findMany({
      where: this.weekWhere(await this.scope(team, seller, await this.sightOf(user))),
      orderBy: [{ planDate: 'desc' }, { planTime: 'desc' }],
      select: PLAN_ROW_SELECT,
    });
    return this.planRows(rows.filter((p) => inPlanBucket(asked, p)));
  }

  private async planRows(plans: RowPlan[]) {
    const talks = await this.conversations(plans);
    const today = bangkokToday();
    return plans.map((p) => planRow(p, talks.get(p.id), today));
  }

  /** The agencies behind the two agency figures of Plan vs Actual, each with who looks after it. */
  async agencyList(kind: string, team?: string, seller?: string, user?: RequestUser) {
    const sight = await this.sightOf(user);
    const scope = await this.scope(team, seller, sight);
    const agencyInSight = sight ? agencySightWhere(sight) : null;
    const assignments = await this.prisma.agencyAssignment.findMany({
      where: kind === 'active' ? { isActive: true, agency: ACTIVE_AGENCY_WHERE } : this.assignedWhere(scope),
      select: { employee: { select: { name: true } }, agency: { select: AGENCY_ROW_SELECT } },
    });
    const sellers = new Map<string, Set<string>>();
    const found = new Map<string, NonNullable<(typeof assignments)[number]['agency']>>();
    for (const a of assignments) {
      if (!a.agency) continue;
      found.set(a.agency.id, a.agency);
      sellers.set(a.agency.id, (sellers.get(a.agency.id) ?? new Set()).add(a.employee?.name ?? ''));
    }
    // Total Active Agencies counts the ones nobody looks after too
    const list = kind === 'active'
      ? await this.prisma.agency.findMany({ where: agencyInSight ? { AND: [ACTIVE_AGENCY_WHERE, agencyInSight] } : ACTIVE_AGENCY_WHERE, select: AGENCY_ROW_SELECT })
      : [...found.values()];
    return list
      .map((a) => ({
        // the agency's Tier (platinum / gold / silver / bronze / new), which the dialog filters by (owner, 2026-12-15)
        id: a.id, code: a.code, name: a.name, level: a.level ?? null, tier: a.tier ?? null, zone: a.zone ?? null, province: a.province ?? null,
        status: a.status, lastVisitAt: a.lastVisitAt ? a.lastVisitAt.toISOString() : null,
        sellers: [...(sellers.get(a.id) ?? [])].filter(Boolean).sort(),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * The records behind one number of Total Salespeople Activity Today, or behind all of them, newest
   * first, with what the seller wrote about each.
   */
  async activityToday(user: RequestUser, kind?: string, team?: string, seller?: string): Promise<ActivityTodayRow[]> {
    const where = this.activityWhere(await this.scope(team, seller, await this.sightOf(user)));
    const kinds = isActivityKind(kind) ? [kind] : ACTIVITY_KINDS;
    const read: Record<ActivityTodayKind, () => Promise<Array<{ at: Date; row: ActivityTodayRow }>>> = {
      visit: () => this.checkinsToday(where.visit),
      call: () => this.callsToday(where.call, user),
      text: () => this.textsToday(where.text),
      office: () => this.officeVisitsToday(where.office),
    };
    const lists = await Promise.all(kinds.map((k) => read[k]()));
    return lists.flat().sort((a, b) => b.at.getTime() - a.at.getTime()).map((x) => x.row);
  }

  private clock = (at: Date) => at.toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' });

  /** A check-in or a text IS its plan: the plan's row, at the time it happened. */
  private async planActivities(kind: 'visit' | 'text', items: Array<{ id: string; at: Date; plan: RowPlan; by?: string; byId?: string | null }>) {
    const rows = await this.planRows(items.map((x) => x.plan));
    return items.map((x, i) => {
      const r = rows[i];
      const seller = x.by || r.seller;
      return {
        at: x.at,
        row: {
          ...r, kind, id: x.id, date: bangkokToday(x.at), time: this.clock(x.at), seller, planId: x.plan.id, officeVisitId: null,
          faces: seller ? [{ employeeId: (x.by ? x.byId : r.sellerId) ?? null, name: seller }] : [],
        },
      };
    });
  }

  private async checkinsToday(where: ReturnType<typeof activityTodayWhere>['visit']) {
    const rows = await this.prisma.visitCheckin.findMany({
      where, select: { id: true, checkinAt: true, employee: { select: { id: true, name: true } }, visitPlan: { select: PLAN_ROW_SELECT } },
    });
    return this.planActivities('visit', rows.map((c) => ({ id: c.id, at: c.checkinAt, plan: c.visitPlan, by: c.employee?.name, byId: c.employee?.id })));
  }

  private async textsToday(where: ReturnType<typeof activityTodayWhere>['text']) {
    const rows = await this.prisma.visitPlan.findMany({ where, select: { ...PLAN_ROW_SELECT, communicationAt: true } });
    return this.planActivities('text', rows.map((p) => ({ id: p.id, at: p.communicationAt ?? p.planDate, plan: p })));
  }

  /** `dayKey`: the day whose call activities hold the reports of these calls; today unless a day is asked. */
  private async callsToday(where: ReturnType<typeof activityTodayWhere>['call'], user: RequestUser, dayKey = this.bkkDay().dayKey) {
    const calls = await this.prisma.callHistory.findMany({
      where,
      select: {
        id: true, employeeId: true, agencyId: true, direction: true, fromNumber: true, toNumber: true, contactName: true,
        deviceName: true, status: true, startedAt: true, durationSec: true, summary: true, followUp: true, createdAt: true,
      },
    });
    const ids = (pick: (c: (typeof calls)[number]) => string | null) => [...new Set(calls.map(pick).filter(Boolean) as string[])];
    const empIds = ids((c) => c.employeeId);
    const agencyIds = ids((c) => c.agencyId);
    const everything = (COMPANY_WIDE_ROLES as readonly string[]).includes(user.role);
    const [me, emps, agencies, plans] = await Promise.all([
      everything ? null : this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true } }),
      empIds.length ? this.prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, name: true } }) : [],
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, code: true, name: true } }) : [],
      // the day's call activities of the same sellers with the same agencies: their reports are about these calls
      empIds.length && agencyIds.length
        ? this.prisma.visitPlan.findMany({
            where: { planDate: dayKey, communicationType: 'call', employeeId: { in: empIds }, agencyId: { in: agencyIds } },
            orderBy: { createdAt: 'asc' },
            select: PLAN_ROW_SELECT,
          })
        : [],
    ]);
    const reader = { everything, employeeId: me?.id ?? null };
    const empName = new Map(emps.map((e) => [e.id, e.name]));
    const agency = new Map(agencies.map((a) => [a.id, `${a.code} ${a.name}`.trim()]));
    const planRows = await this.planRows(plans);
    const planOf = new Map(planRows.map((r) => [callActivityKey(r.sellerId, r.agencyId), r]));
    return calls.map((c) => {
      const may = mayReadCall(reader, c);
      const key = callActivityKey(c.employeeId, c.agencyId);
      const activity = key ? planOf.get(key) : undefined;
      const at = c.startedAt ?? c.createdAt;
      const own = may ? callWritten(c) : null;
      const seller = (c.employeeId ? empName.get(c.employeeId) : null) ?? c.deviceName ?? '';
      return {
        at,
        row: {
          kind: 'call' as const, id: c.id, date: bangkokToday(at), time: this.clock(at),
          agencyId: c.agencyId, agency: c.agencyId ? agency.get(c.agencyId) ?? '' : '',
          seller,
          faces: seller ? [{ employeeId: c.employeeId, name: seller }] : [],
          recipient: may ? [c.contactName?.trim(), callNumber(c)].filter(Boolean).join(' · ') || null : null,
          type: c.direction === 'inbound' ? 'Phone call to us' : 'Phone call', purpose: activity?.purpose ?? null,
          details: callLine(c), status: null,
          written: [own, activity?.written].filter(Boolean).join('\n') || null,
          ...(activity ? { reportState: activity.reportState, followUpMissing: activity.followUpMissing } : {}),
          planId: activity?.id ?? null, officeVisitId: null, ...(may ? {} : { restricted: true }),
        },
      };
    });
  }

  /**
   * Every activity of one day, newest first, for the table on CRM 360 (activity-today.rules.ts
   * `ACTIVITY_DAY_KINDS`). `date` is yyyy-mm-dd, today when none is asked; `team` and `seller` are the
   * Dashboard's scope. A plan of the day is in it once: as its check-in, its text or its phone call,
   * and otherwise as a report.
   */
  async activityDay(user: RequestUser, date?: string, team?: string, seller?: string): Promise<ActivityDayRow[]> {
    const day = this.dayOf(date);
    const scope = await this.scope(team, seller, await this.sightOf(user));
    const where = activityDayWhere({ key: day.dayKey, start: day.dayStart, endExclusive: day.dayEndExcl }, scope.filtered ? scope : null);
    const [visits, calls, texts, office, meetings, plans] = await Promise.all([
      this.checkinsToday(where.visit),
      this.callsToday(where.call, user, day.dayKey),
      this.textsToday(where.text),
      this.officeVisitsToday(where.office),
      this.meetingsOn(where.meeting),
      this.prisma.visitPlan.findMany({ where: where.report, select: PLAN_ROW_SELECT }),
    ]);
    const shown = new Set([...visits, ...calls, ...texts].map((x) => x.row.planId).filter(Boolean) as string[]);
    const reports = await this.reportsOf(leftAsReports(plans, shown), day.dayStart);
    const all: Array<{ at: Date; row: ActivityDayRow }> = [...visits, ...calls, ...texts, ...office, ...meetings, ...reports];
    return all.sort((a, b) => b.at.getTime() - a.at.getTime()).map((x) => x.row);
  }

  /** The plans left over as reports: at their planned time on the day, or at its start when none was set. */
  private async reportsOf(plans: RowPlan[], dayStart: Date) {
    const rows = await this.planRows(plans);
    return rows.map((r) => {
      const clock = /^(\d{1,2}):(\d{2})/.exec(r.time ?? '');
      const minutes = clock ? Number(clock[1]) * 60 + Number(clock[2]) : 0;
      return {
        at: new Date(dayStart.getTime() + minutes * 60_000),
        row: {
          ...r, kind: 'report' as const, planId: r.id, officeVisitId: null,
          faces: r.seller ? [{ employeeId: r.sellerId, name: r.seller }] : [],
        },
      };
    });
  }

  /** The day's appointments: who holds them, with whom, and what was noted. */
  private async meetingsOn(where: ReturnType<typeof activityDayWhere>['meeting']) {
    const rows = await this.prisma.appointment.findMany({
      where,
      select: {
        id: true, startTime: true, status: true, meetingMode: true, apptType: true, meetingType: true, customerName: true, contactPerson: true,
        purpose: true, purposes: true, notes: true, agencyId: true, agency: { select: { code: true, name: true } }, saleId: true, coSaleIds: true,
      },
    });
    const holders = (a: (typeof rows)[number]) => [...new Set([a.saleId, ...(a.coSaleIds ?? [])].filter(Boolean) as string[])];
    const userIds = [...new Set(rows.flatMap(holders))];
    const users = userIds.length ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [];
    const userName = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((a) => {
      const faces = holders(a).filter((id) => userName.get(id)).map((id) => ({ userId: id, name: userName.get(id)! }));
      return {
        at: a.startTime,
        row: {
          kind: 'meeting' as const, id: a.id, date: bangkokToday(a.startTime), time: this.clock(a.startTime),
          agencyId: a.agencyId, agency: a.agency ? `${a.agency.code ?? ''} ${a.agency.name}`.trim() : '',
          seller: faces.map((f) => f.name).join(', '), faces,
          recipient: a.customerName?.trim() || a.contactPerson?.trim() || null,
          type: meetingTypeLabel(a), purpose: purposeLabels((a.purposes ?? []).join(',')).join(', ') || a.purpose?.trim() || null,
          details: null, status: a.status, written: a.notes?.trim() || null,
          planId: null, officeVisitId: null, appointmentId: a.id,
        },
      };
    });
  }

  private async officeVisitsToday(where: ReturnType<typeof activityTodayWhere>['office']) {
    const rows = await this.prisma.officeVisit.findMany({
      where,
      select: {
        id: true, visitAt: true, customerName: true, agencyId: true, newAgencyName: true, purpose: true, status: true,
        saleId: true, saleIds: true, ...OFFICE_VISIT_WRITTEN_SELECT,
      },
    });
    const salesOf = (v: (typeof rows)[number]) => (v.saleIds?.length ? v.saleIds : v.saleId ? [v.saleId] : []);
    const userIds = [...new Set(rows.flatMap(salesOf))];
    const agencyIds = [...new Set(rows.map((v) => v.agencyId).filter(Boolean) as string[])];
    const [users, agencies] = await Promise.all([
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, code: true, name: true } }) : [],
    ]);
    const userName = new Map(users.map((u) => [u.id, u.name]));
    const agency = new Map(agencies.map((a) => [a.id, `${a.code} ${a.name}`.trim()]));
    return rows.map((v) => ({
      at: v.visitAt,
      row: {
        kind: 'office' as const, id: v.id, date: bangkokToday(v.visitAt), time: this.clock(v.visitAt),
        agencyId: v.agencyId, agency: (v.agencyId ? agency.get(v.agencyId) : v.newAgencyName?.trim()) ?? '',
        seller: salesOf(v).map((id) => userName.get(id)).filter(Boolean).join(', '),
        faces: salesOf(v).filter((id) => userName.get(id)).map((id) => ({ userId: id, name: userName.get(id)! })),
        recipient: v.customerName, type: 'Office visit', purpose: purposeLabels(v.purpose).join(', ') || null,
        details: null, status: null, written: officeVisitWritten(v), ...officeVisitProgress(v),
        planId: null, officeVisitId: v.id,
      },
    }));
  }

  /** The conversation logs of these plans; a failed read leaves them out and says so in the log. */
  private conversations(plans: Array<{ id: string }>) {
    return readPlanConversations(this.prisma, plans.map((p) => p.id), (why) => this.logger.warn(`Conversation logs not read: ${why}`));
  }

  /**
   * The plans behind one cell of Seller Performance (requested 2026-12-03: "when we click the number
   * it should open and show the data").
   *
   * A cell reads "done / planned" for one salesperson and one kind of activity. This returns the
   * PLANNED plans of that cell - as many rows as the number after the slash - each saying whether it
   * is one of the DONE ones. It is the table's own counting, not a second copy of it:
   *  - the same `planDate` bounds (`plannedKeys`, shared with `overview`);
   *  - the same rule for which column a plan is in (`sellerActivityBucket`);
   *  - the same "planned" and "done" (`isPlannedPlan` / `isDonePlan`).
   * So the list cannot hold a different number of rows from the figure that was clicked.
   *
   * The salesperson must be one the table lists (`scope`, with no team: the same active selling
   * staff). Anyone else gets an empty list rather than plans the table never showed.
   */
  async sellerPlans(employeeId: string, bucket: string, fromStr?: string, toStr?: string, user?: RequestUser) {
    // No salesperson named means no list - NOT everybody's plans: `scope()` reads a missing seller as
    // "all", and Prisma drops an `employeeId: undefined` from the where.
    if (!employeeId || !(SELLER_ACTIVITY_BUCKETS as readonly string[]).includes(bucket)) return [];
    const { planned } = this.plannedKeys(fromStr, toStr);
    // somebody outside the reader's sight is not in their table, so their cell opens nothing
    const { emps } = await this.scope(undefined, employeeId, await this.sightOf(user));
    if (!emps.length) return [];
    const rows = await this.prisma.visitPlan.findMany({
      where: { planDate: planned, employeeId },
      orderBy: [{ planDate: 'asc' }, { planTime: 'asc' }],
      select: PLAN_ROW_SELECT,
    });
    const listed = rows.filter((p) => isPlannedPlan(p) && sellerActivityBucket(p) === (bucket as SellerActivityBucket));
    const out = await this.planRows(listed);
    return out.map((r, i) => ({ ...r, done: isDonePlan(listed[i]), summary: listed[i].report?.summary ?? null }));
  }

  /**
   * The agencies behind the AGENCY figure of a Seller Performance row (2026-12-03): the salesperson's
   * ACTIVE assignments - the rows `overview` counts with its `agencyAssignment.groupBy`, so the list
   * has exactly that many rows.
   */
  async sellerAgencies(employeeId: string, user?: RequestUser) {
    if (!employeeId) return []; // see sellerPlans: a missing id must not mean "everybody"
    const { emps } = await this.scope(undefined, employeeId, await this.sightOf(user));
    if (!emps.length) return [];
    const rows = await this.prisma.agencyAssignment.findMany({
      where: { isActive: true, employeeId },
      select: {
        id: true, assignedAt: true,
        agency: { select: { id: true, code: true, name: true, level: true, zone: true, province: true, status: true, lastVisitAt: true } },
      },
    });
    return rows
      .map((r) => ({
        assignmentId: r.id,
        assignedAt: r.assignedAt.toISOString(),
        agencyId: r.agency?.id ?? null,
        code: r.agency?.code ?? '',
        name: r.agency?.name ?? '',
        level: r.agency?.level ?? null,
        zone: r.agency?.zone ?? null,
        province: r.agency?.province ?? null,
        status: r.agency?.status ?? null,
        lastVisitAt: r.agency?.lastVisitAt ? r.agency.lastVisitAt.toISOString() : null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  // ── Report summary behind one plan (drill: click a plan → what the sales input) ──
  async planReport(planId: string, user?: RequestUser) {
    const plan = await this.prisma.visitPlan.findUnique({
      where: { id: planId },
      select: {
        id: true, employeeId: true, planDate: true, planTime: true, status: true, actionType: true, outcomeNote: true, callNote: true, checkinSkippedReason: true,
        workflowTemplate: true, communicationType: true, plannedCommunicationType: true, checkin: { select: { id: true } },
        agency: { select: { id: true, code: true, name: true } }, employee: { select: { name: true } },
        report: { select: { id: true, purposes: true, visitType: true, summary: true, conversation: true, problems: true, actionPlan: true, interestLevel: true, newLeads: true, nextVisitDate: true, recipientName: true } },
      },
    });
    // A plan of somebody outside the reader's sight, about an agency outside it, is refused.
    const sight = plan ? await this.sightOf(user) : null;
    if (plan && sight && !sight.employeeIds.includes(plan.employeeId)) {
      const agencyOk = plan.agency ? await this.sight.canSeeAgency(user!, plan.agency.id) : false;
      if (!agencyOk) throw new ForbiddenException(NOT_YOUR_AGENCY);
    }
    return plan && {
      ...plan, type: planCategory(plan), ...progressOf(plan, bangkokToday()),
      conversationLog: (await this.conversations([plan])).get(plan.id) ?? null,
    };
  }

  // ── New Lead Registered drill (range-driven + scoped) — matches the overview newLeads.total count ──
  // `user` decides what the brief of each lead may hold: a private task is nobody else's next step, and
  // a team lead reads the notes only of the customers they may open (common/lead-brief.ts).
  async newLeadsList(fromStr?: string, toStr?: string, team?: string, seller?: string, user?: RequestUser) {
    const { dayStart, dayEndExcl } = this.bkkDay();
    // Same range as the overview's New Lead figure, so the drill lists exactly what it counted.
    const askedAt = businessInstants(dayRangeFilter(fromStr, toStr, 'The dashboard date range'));
    const created = { gte: askedAt?.gte ?? dayStart, lt: askedAt?.lt ?? dayEndExcl };
    // a reader who is not a manager: the customers of the people in their sight (scope)
    const { empIds, filtered } = await this.scope(team, seller, await this.sightOf(user));
    const rows = await this.prisma.customerLead.findMany({
      where: { createdAt: created, dataScope: { not: 'legacy' }, ...(filtered ? { ownerIds: { hasSome: empIds } } : {}) },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, name: true, leadType: true, onlineChannel: true, phone: true, mobile: true, email: true,
        ownerIds: true, reportStatus: true, status: true, interestedProjects: true, agencyId: true, agencyName: true, createdAt: true,
        // where it came from, for the icon (2026-12-12): the importing system and Zoho's Lead_Source text
        dataSource: true, source: true,
      },
    });
    const ownerIdSet = new Set<string>();
    for (const r of rows) for (const o of r.ownerIds) ownerIdSet.add(o);
    const owners = ownerIdSet.size
      ? await this.prisma.employee.findMany({ where: { id: { in: [...ownerIdSet] } }, select: { id: true, name: true } })
      : [];
    const ownerMap = new Map(owners.map((o) => [o.id, o.name]));

    // Which agency brought the customer (requested 2026-12-03 — the list showed "Agency" as a type
    // and never said which one). `agencyName` is what registration stored; when a lead carries only
    // the link, the name is read from the agency itself so the column is not blank for it.
    const linkOnly = [...new Set(rows.filter((r) => r.agencyId && !r.agencyName?.trim()).map((r) => r.agencyId as string))];
    const linked = linkOnly.length
      ? await this.prisma.agency.findMany({ where: { id: { in: linkOnly } }, select: { id: true, name: true } })
      : [];
    const agencyMap = new Map(linked.map((a) => [a.id, a.name]));

    // Photo Evidence on each lead: the record ids only, oldest first. The picture itself is served
    // by GET /customer-leads/records/:id/photo, which checks access per customer — so this list
    // hands out no image and keeps no second copy of that rule.
    const photoRows = rows.length
      ? await this.prisma.customerRecord.findMany({
          where: { customerLeadId: { in: rows.map((r) => r.id) }, kind: 'photo' },
          orderBy: { createdAt: 'asc' },
          select: { id: true, customerLeadId: true },
        })
      : [];
    const photoMap = new Map<string, string[]>();
    for (const p of photoRows) photoMap.set(p.customerLeadId, [...(photoMap.get(p.customerLeadId) ?? []), p.id]);
    const CH_LABEL: Record<string, string> = {
      facebook: 'Facebook', instagram: 'Instagram', google_ads: 'Google Ads', direct_call: 'Direct Call',
      whatsapp: 'WhatsApp', line: 'LINE', line_official: 'LINE Official', tiktok: 'TikTok', telegram: 'Telegram',
    };
    const typeLabel = (t?: string | null, ch?: string | null) => {
      if (t === 'walk_in') return 'Walk-in';
      if (t === 'call') return 'Call';
      if (t === 'agency') return 'Agency';
      if (t === 'online') { const c = (ch ?? '').trim(); return c ? `Online · ${CH_LABEL[c] ?? c}` : 'Online'; }
      return 'Unspecified';
    };
    const briefs = await this.leadBriefs(rows.map((r) => r.id), user);
    return rows.map((r) => ({
      id: r.id, name: r.name, type: typeLabel(r.leadType, r.onlineChannel),
      // The raw fields behind `type`, so the page can show where the customer came from with an icon
      // (owner, 2026-12-12): Facebook Lead Ads, a WhatsApp chat, a Zoho lead from an Instagram form.
      leadType: r.leadType ?? null, onlineChannel: r.onlineChannel ?? null, dataSource: r.dataSource ?? null, leadSource: r.source ?? null,
      // null when the details could not be read: the page says so instead of "Not contacted"
      brief: briefs?.get(r.id) ?? null, agencyId: r.agencyId,
      phone: r.phone || r.mobile || '', email: r.email || '',
      sales: r.ownerIds.map((o) => ownerMap.get(o) || '').filter(Boolean).join(', ') || '—',
      status: r.reportStatus || r.status || '',
      interestedProject: (r.interestedProjects || []).join(', '),
      registered: r.createdAt.toISOString(),
      agency: r.agencyName?.trim() || (r.agencyId ? agencyMap.get(r.agencyId) ?? '' : ''),
      photoIds: photoMap.get(r.id) ?? [],
    }));
  }

  private async leadBriefs(ids: string[], user?: RequestUser): Promise<Map<string, LeadBrief> | null> {
    if (!ids.length) return new Map();
    try {
      const [seenTasks, reader] = await Promise.all([seenBy(this.prisma, user?.id), leadReader(this.prisma, user)]);
      return await readLeadBriefs(this.prisma, ids, { seenTasks, reader });
    } catch (e) {
      this.logger.warn(`Details of the new customers not read: ${(e as Error).message}`);
      return null;
    }
  }

  // ── Holding drill (live + scoped) — matches the overview holdings count (Booking.status='holding') ──
  // Each row says when the hold began, when it ends and how far past that it is (2026-12-08: "add
  // holding date, holding date finish, and add how many days is overdue"). The rule is the Holding
  // page's: began = the day it entered the column, from the stage history; ends = the deal's expiry.
  async holdingList(team?: string, seller?: string, user?: RequestUser) {
    // a reader who is not a manager: the holds of the people in their sight (scope)
    const { userIds, filtered } = await this.scope(team, seller, await this.sightOf(user));
    const scopeUser = filtered ? { in: userIds } : undefined;
    const rows = await this.prisma.booking.findMany({
      where: { ...HOLDING_WHERE, ...(filtered ? { saleId: scopeUser } : {}) },
      orderBy: { bookingDate: 'desc' },
      select: {
        id: true, bookingNo: true, dealName: true, customerName: true, customerPhone: true,
        agencyId: true, projectName: true, roomType: true, unit: true, building: true, floor: true,
        sellingPrice: true, bookingFee: true, quotaCategory: true, bookingDate: true, saleId: true, closerId: true,
        expireDate: true, stageChangedAt: true, createdAt: true, projectId: true, unitIds: true, unitId: true,
      },
    });
    const agencyIds = [...new Set(rows.map((r) => r.agencyId).filter(Boolean) as string[])];
    const userIdSet = [...new Set(rows.flatMap((r) => [r.saleId, r.closerId]).filter(Boolean) as string[])];
    const [agencies, users, extras] = await Promise.all([
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, code: true, name: true } }) : Promise.resolve([] as { id: string; code: string; name: string }[]),
      userIdSet.length ? this.prisma.user.findMany({ where: { id: { in: userIdSet } }, select: { id: true, name: true } }) : Promise.resolve([] as { id: string; name: string }[]),
      loadHoldingExtras(this.prisma as never, rows),
    ]);
    const agMap = new Map(agencies.map((a) => [a.id, `${a.code ? a.code + ' ' : ''}${a.name}`.trim()]));
    const uMap = new Map(users.map((u) => [u.id, u.name]));
    const today = bangkokToday();
    const out = rows.map((r) => {
      // the rooms picked with the unit picker; the text columns stay empty for those deals
      const units = [...new Set([r.unitId, ...(r.unitIds ?? [])].filter(Boolean) as string[])]
        .map((id) => extras.unit.get(id)).filter((u): u is NonNullable<typeof u> => !!u);
      const typedRoom = [r.building, r.floor, r.unit].filter(Boolean).join('/');
      const since = bangkokToday(extras.enteredAt.get(r.id) ?? r.stageChangedAt ?? r.createdAt);
      const finish = r.expireDate ? r.expireDate.toISOString().slice(0, 10) : null;
      return {
        id: r.id, bookingNo: r.bookingNo,
        customer: r.customerName || r.dealName || r.bookingNo, phone: r.customerPhone || '',
        agency: r.agencyId ? (agMap.get(r.agencyId) || '') : '', agencyId: r.agencyId,
        project: r.projectName || (r.projectId ? extras.project.get(r.projectId) : '') || units[0]?.project || '',
        unit: [r.roomType, typedRoom || units.map((u) => u.room).join(', ')].filter(Boolean).join(' · '),
        value: r.sellingPrice ?? null, bookingFee: r.bookingFee ?? null,
        quota: r.quotaCategory || '', bookingDate: r.bookingDate ? r.bookingDate.toISOString().slice(0, 10) : '',
        sales: r.saleId ? (uMap.get(r.saleId) || '') : '', closer: r.closerId ? (uMap.get(r.closerId) || '') : '',
        holdFrom: since,
        holdTo: finish,
        daysHeld: Math.max(0, Math.round((Date.parse(today) - Date.parse(since)) / 86_400_000)),
        ...deadlineState(finish, today),
      };
    });
    // the most overdue first, then the nearest finish; a hold with no finish date goes last, oldest first
    return out.sort((a, b) => (a.days ?? Infinity) === (b.days ?? Infinity) ? b.daysHeld - a.daysHeld : (a.days ?? Infinity) - (b.days ?? Infinity));
  }
}
