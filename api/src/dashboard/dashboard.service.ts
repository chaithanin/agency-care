import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MERGED_STAGE } from '../common/report-status-stage';
import { bangkokToday, businessDay, businessInstants, dayRangeFilter } from '../common/day-range';
import { SELLING_POSITIONS } from '../common/positions';
import { planTypeLabel } from '../common/report-types';
import { PLAN_WRITTEN_SELECT, planWritten, readPlanConversations } from '../common/written-report';
import { loadHoldingExtras } from '../deals/holding-extras';
import { deadlineState } from '../deals/hold-follow-up.rules';
import {
  SELLER_ACTIVITY_BUCKETS, addToSplit, emptySplit, isDonePlan, isPlannedPlan, sellerActivityBucket,
  type SellerActivityBucket, type SellerActivitySplit,
} from './seller-activity-split';

// Outcomes where the rep went/attempted but the visit did NOT succeed (kept out of "Visited Successfully").
const NON_SUCCESS_OUTCOMES = ['agency_closed', 'customer_not_available', 'cancelled_by_agency', 'cannot_contact'];

// Phase 1: Holding is the merged stage plus its sub status. Old rows that were never
// remapped still answer to status 'holding', so both are matched. A deleted deal is not on hold:
// the board and CRM 360 never showed it, this card counted it (2026-12-08).
const HOLDING_WHERE = { deletedAt: null, OR: [{ status: MERGED_STAGE, subStatus: 'holding' }, { status: 'holding' }] };

@Injectable()
export class DashboardService {
  private readonly logger = new Logger(DashboardService.name);

  constructor(private prisma: PrismaService) {}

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
  async todayPlans(dateStr?: string, fromStr?: string, toStr?: string) {
    let where: any;
    if (fromStr || toStr) {
      where = { planDate: { ...(fromStr ? { gte: new Date(fromStr) } : {}), ...(toStr ? { lte: new Date(toStr) } : {}) } };
    } else {
      const date = dateStr ? new Date(dateStr) : new Date();
      const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
      where = { planDate: day };
    }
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
  async filters() {
    const [teams, sellers] = await Promise.all([
      this.prisma.team.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.prisma.employee.findMany({
        where: { isActive: true, userId: { not: null }, position: { in: [...SELLING_POSITIONS] as never } },
        select: { id: true, name: true, code: true, teamId: true, position: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    return { teams, sellers };
  }

  // Filter scope: seller = Employee id; team = Team id. filtered=false → everyone.
  private async scope(team?: string, seller?: string) {
    const all = await this.prisma.employee.findMany({
      where: { isActive: true, userId: { not: null }, position: { in: [...SELLING_POSITIONS] as never } },
      select: { id: true, name: true, code: true, position: true, userId: true, teamId: true },
      orderBy: { name: 'asc' },
    });
    let emps = all;
    if (seller) emps = all.filter((e) => e.id === seller);
    else if (team) emps = all.filter((e) => e.teamId === team);
    return { emps, empIds: emps.map((e) => e.id), userIds: emps.map((e) => e.userId).filter(Boolean) as string[], filtered: !!(seller || team) };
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
  async overview(fromStr?: string, toStr?: string, team?: string, seller?: string) {
    const { dayKey, dayStart, dayEndExcl, todayStr } = this.bkkDay();
    // `createdAt` is a timestamp, so an explicit `to` gets the whole of its last day and the
    // default is the end of the Thai day, not of the UTC day.
    // Bangkok days (owner, 2026-11-19). An asked range is read and refused by the shared rule (a bad
    // or backwards range is a 400, not a 500 or an empty board); its keys bound `planDate` (@db.Date)
    // and its Bangkok instants bound `createdAt`. A missing end is today, as before.
    const { asked, planned } = this.plannedKeys(fromStr, toStr);
    const askedAt = businessInstants(asked);
    const created = { gte: askedAt?.gte ?? dayStart, lt: askedAt?.lt ?? dayEndExcl };
    const weekStart = new Date(dayKey); weekStart.setUTCDate(dayKey.getUTCDate() - dayKey.getUTCDay()); // Sunday

    const { emps, empIds, userIds, filtered } = await this.scope(team, seller);
    const scopeEmp = filtered ? { in: empIds } : undefined;
    const scopeUser = filtered ? { in: userIds } : undefined;

    const [
      leadRows, holdings, checkins, callsToday, officeVisitsToday, weekPlans,
      activeAgencies, assignments, assignedAgencyRows, rangePlans,
      holsToday, leavesToday, todayAppts,
    ] = await Promise.all([
      this.prisma.customerLead.findMany({
        where: { createdAt: created, dataScope: { not: 'legacy' }, ...(filtered ? { ownerIds: { hasSome: empIds } } : {}) },
        select: { leadType: true, onlineChannel: true },
      }),
      // after the merge a Holding deal is the merged stage + sub status 'holding'
      this.prisma.booking.count({ where: { ...HOLDING_WHERE, ...(filtered ? { saleId: scopeUser } : {}) } }),
      this.prisma.visitCheckin.findMany({ where: { checkinAt: { gte: dayStart, lt: dayEndExcl }, ...(filtered ? { employeeId: scopeEmp } : {}) }, select: { employeeId: true } }),
      this.prisma.callHistory.findMany({ where: { createdAt: { gte: dayStart, lt: dayEndExcl }, ...(filtered ? { employeeId: scopeEmp } : {}) }, select: { employeeId: true } }),
      this.prisma.officeVisit.findMany({ where: { visitAt: { gte: dayStart, lt: dayEndExcl }, deletedAt: null, ...(filtered ? { OR: [{ saleId: scopeUser }, { saleIds: { hasSome: userIds } }] } : {}) }, select: { id: true } }),
      this.prisma.visitPlan.findMany({ where: { planDate: { gte: weekStart, lte: dayKey }, ...(filtered ? { employeeId: scopeEmp } : {}) }, select: { employeeId: true, planDate: true, status: true, outcome: true } }),
      this.prisma.agency.count({ where: { status: 'active' } }), // Total Active Agencies (global, status='active')
      this.prisma.agencyAssignment.groupBy({ by: ['employeeId'], where: { isActive: true, ...(filtered ? { employeeId: scopeEmp } : {}) }, _count: { _all: true } }),
      this.prisma.agencyAssignment.findMany({ where: { isActive: true, ...(filtered ? { employeeId: scopeEmp } : {}) }, select: { agencyId: true } }), // Total Assigned Agencies (distinct, scoped)
      this.prisma.visitPlan.findMany({ where: { planDate: planned, ...(filtered ? { employeeId: scopeEmp } : {}) }, select: { employeeId: true, workflowTemplate: true, actionType: true, communicationType: true, plannedCommunicationType: true, status: true, report: { select: { id: true } } } }), // Seller table (range-driven, split by kind)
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

    // Total Salespeople Activity Today — sum of activities logged today (check-ins + calls + office visits), scoped
    const activity = {
      visitAgency: checkins.length,
      callText: callsToday.length,
      officeVisit: officeVisitsToday.length,
      total: checkins.length + callsToday.length + officeVisitsToday.length,
    };

    // Plan vs Actual — aggregate (box 5, new definitions) + per-employee (box 6, legacy shape)
    const todayISO = todayStr;
    const isMissed = (p: { planDate: Date; status: string }) => p.planDate.toISOString().slice(0, 10) < todayISO && !['done', 'cancelled', 'rescheduled', 'postponed'].includes(p.status);
    type Wk = { planned: number; completed: number; missed: number; agencyClosed: number; visitedSuccessfully: number; unableToComplete: number };
    const zero = (): Wk => ({ planned: 0, completed: 0, missed: 0, agencyClosed: 0, visitedSuccessfully: 0, unableToComplete: 0 });
    const weekMap = new Map<string, Wk>();
    const agg = zero();
    for (const p of weekPlans) {
      if (!weekMap.has(p.employeeId)) weekMap.set(p.employeeId, zero());
      const w = weekMap.get(p.employeeId)!;
      w.planned++; agg.planned++;
      if (p.status === 'done') {
        w.completed++; agg.completed++;
        const nonSuccess = !!p.outcome && NON_SUCCESS_OUTCOMES.includes(p.outcome);
        if (p.outcome === 'agency_closed') { w.agencyClosed++; agg.agencyClosed++; }
        if (nonSuccess) { w.unableToComplete++; agg.unableToComplete++; }
        else { w.visitedSuccessfully++; agg.visitedSuccessfully++; }
      } else if (p.status === 'cancelled') { w.unableToComplete++; agg.unableToComplete++; }
      else if (isMissed(p)) { w.missed++; agg.missed++; }
    }
    const weekPlan = { planned: agg.planned, visitedSuccessfully: agg.visitedSuccessfully, unableToComplete: agg.unableToComplete, completionPct: agg.planned ? Math.round((agg.completed / agg.planned) * 100) : 0 };

    // Seller table (box 6) — x/y for the selected range:
    // x = plans done AND report completed · y = total planned of that type, excl. cancelled/rescheduled.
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
        type: a.meetingMode
          ? ({ marina_office: 'Visit Marina Office', online_meeting: 'Online Meeting', project_visit: 'Project Visit' } as Record<string, string>)[a.meetingMode] ?? a.meetingMode
          : a.apptType === 'site_visit' ? 'Field Visit' : (a.meetingType || 'Showroom'),
        status: a.status,
      })),
    };
  }

  // ── Plan vs Actual drill lists (this week): bucket = planned | visited | unable ──
  async planList(bucket: string, team?: string, seller?: string) {
    const { dayKey } = this.bkkDay();
    const weekStart = new Date(dayKey); weekStart.setUTCDate(dayKey.getUTCDate() - dayKey.getUTCDay());
    const { empIds, filtered } = await this.scope(team, seller);
    const rows = await this.prisma.visitPlan.findMany({
      where: { planDate: { gte: weekStart, lte: dayKey }, ...(filtered ? { employeeId: { in: empIds } } : {}) },
      orderBy: { planDate: 'desc' },
      select: {
        id: true, planDate: true, status: true, outcome: true,
        workflowTemplate: true, communicationType: true, plannedCommunicationType: true,
        agency: { select: { code: true, name: true } }, employee: { select: { name: true } },
        ...PLAN_WRITTEN_SELECT,
      },
    });
    const isVisited = (p: { status: string; outcome: string | null }) => p.status === 'done' && !(p.outcome && NON_SUCCESS_OUTCOMES.includes(p.outcome));
    const isUnable = (p: { status: string; outcome: string | null }) => p.status === 'cancelled' || (p.status === 'done' && !!p.outcome && NON_SUCCESS_OUTCOMES.includes(p.outcome));
    let list = rows;
    if (bucket === 'visited') list = rows.filter(isVisited);
    else if (bucket === 'unable') list = rows.filter(isUnable);
    const talks = await this.conversations(list);
    return list.map((p) => ({
      id: p.id, date: p.planDate.toISOString().slice(0, 10),
      agency: `${p.agency?.code ?? ''} ${p.agency?.name ?? ''}`.trim(), seller: p.employee?.name ?? '',
      status: p.status, reportComplete: !!p.report,
      type: planTypeLabel(p) ?? 'Visit',
      outcome: p.outcome ?? null,
      reason: p.status === 'cancelled' ? (p.checkinSkippedReason || p.callNote || 'Cancelled') : (p.outcome ? `${p.outcome}${p.outcomeNote ? ` — ${p.outcomeNote}` : ''}` : ''),
      // what the seller wrote (2026-12-08): the list said "Completed" and nothing of the report itself
      written: planWritten(p, talks.get(p.id)),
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
  async sellerPlans(employeeId: string, bucket: string, fromStr?: string, toStr?: string) {
    // No salesperson named means no list - NOT everybody's plans: `scope()` reads a missing seller as
    // "all", and Prisma drops an `employeeId: undefined` from the where.
    if (!employeeId || !(SELLER_ACTIVITY_BUCKETS as readonly string[]).includes(bucket)) return [];
    const { planned } = this.plannedKeys(fromStr, toStr);
    const { emps } = await this.scope(undefined, employeeId);
    if (!emps.length) return [];
    const rows = await this.prisma.visitPlan.findMany({
      where: { planDate: planned, employeeId },
      orderBy: [{ planDate: 'asc' }, { planTime: 'asc' }],
      select: {
        id: true, planDate: true, planTime: true, status: true, outcome: true,
        workflowTemplate: true, actionType: true, communicationType: true, plannedCommunicationType: true,
        agency: { select: { id: true, code: true, name: true } },
        ...PLAN_WRITTEN_SELECT,
      },
    });
    const listed = rows.filter((p) => isPlannedPlan(p) && sellerActivityBucket(p) === (bucket as SellerActivityBucket));
    const talks = await this.conversations(listed);
    return listed
      .map((p) => ({
        id: p.id,
        date: p.planDate.toISOString().slice(0, 10),
        time: p.planTime ?? null,
        agencyId: p.agency?.id ?? null,
        agency: `${p.agency?.code ?? ''} ${p.agency?.name ?? ''}`.trim(),
        status: p.status,
        outcome: p.outcome ?? null,
        done: isDonePlan(p),
        reportComplete: !!p.report,
        summary: p.report?.summary ?? null,
        written: planWritten(p, talks.get(p.id)),
      }));
  }

  /**
   * The agencies behind the AGENCY figure of a Seller Performance row (2026-12-03): the salesperson's
   * ACTIVE assignments - the rows `overview` counts with its `agencyAssignment.groupBy`, so the list
   * has exactly that many rows.
   */
  async sellerAgencies(employeeId: string) {
    if (!employeeId) return []; // see sellerPlans: a missing id must not mean "everybody"
    const { emps } = await this.scope(undefined, employeeId);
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
  async planReport(planId: string) {
    const plan = await this.prisma.visitPlan.findUnique({
      where: { id: planId },
      select: {
        id: true, planDate: true, status: true, actionType: true, outcomeNote: true, callNote: true, checkinSkippedReason: true,
        agency: { select: { code: true, name: true } }, employee: { select: { name: true } },
        report: { select: { purposes: true, visitType: true, summary: true, conversation: true, problems: true, actionPlan: true, interestLevel: true, newLeads: true, nextVisitDate: true, recipientName: true } },
      },
    });
    return plan && { ...plan, conversationLog: (await this.conversations([plan])).get(plan.id) ?? null };
  }

  // ── New Lead Registered drill (range-driven + scoped) — matches the overview newLeads.total count ──
  async newLeadsList(fromStr?: string, toStr?: string, team?: string, seller?: string) {
    const { dayStart, dayEndExcl } = this.bkkDay();
    // Same range as the overview's New Lead figure, so the drill lists exactly what it counted.
    const askedAt = businessInstants(dayRangeFilter(fromStr, toStr, 'The dashboard date range'));
    const created = { gte: askedAt?.gte ?? dayStart, lt: askedAt?.lt ?? dayEndExcl };
    const { empIds, filtered } = await this.scope(team, seller);
    const rows = await this.prisma.customerLead.findMany({
      where: { createdAt: created, dataScope: { not: 'legacy' }, ...(filtered ? { ownerIds: { hasSome: empIds } } : {}) },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, name: true, leadType: true, onlineChannel: true, phone: true, mobile: true, email: true,
        ownerIds: true, reportStatus: true, status: true, interestedProjects: true, agencyId: true, agencyName: true, createdAt: true,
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
    return rows.map((r) => ({
      id: r.id, name: r.name, type: typeLabel(r.leadType, r.onlineChannel),
      phone: r.phone || r.mobile || '', email: r.email || '',
      sales: r.ownerIds.map((o) => ownerMap.get(o) || '').filter(Boolean).join(', ') || '—',
      status: r.reportStatus || r.status || '',
      interestedProject: (r.interestedProjects || []).join(', '),
      registered: r.createdAt.toISOString(),
      agency: r.agencyName?.trim() || (r.agencyId ? agencyMap.get(r.agencyId) ?? '' : ''),
      photoIds: photoMap.get(r.id) ?? [],
    }));
  }

  // ── Holding drill (live + scoped) — matches the overview holdings count (Booking.status='holding') ──
  // Each row says when the hold began, when it ends and how far past that it is (2026-12-08: "add
  // holding date, holding date finish, and add how many days is overdue"). The rule is the Holding
  // page's: began = the day it entered the column, from the stage history; ends = the deal's expiry.
  async holdingList(team?: string, seller?: string) {
    const { userIds, filtered } = await this.scope(team, seller);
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
        agency: r.agencyId ? (agMap.get(r.agencyId) || '') : '',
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
