import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MERGED_STAGE } from '../common/report-status-stage';
import { ACTIVITY_KIND_DEFS, kindOf, type ActivityKind } from '../visit/activity-kinds';
import { RequestUser } from '../common/current-user.decorator';
import { maskEmail, maskPhone } from '../events/events.util';

// Outcomes where the rep went/attempted but the visit did NOT succeed (kept out of "Visited Successfully").
const NON_SUCCESS_OUTCOMES = ['agency_closed', 'customer_not_available', 'cancelled_by_agency', 'cannot_contact'];

// Phase 1: Holding is the merged stage plus its sub status. Old rows that were never
// remapped still answer to status 'holding', so both are matched.
const BKK_OFFSET_MS = 7 * 3600 * 1000;
/** "C001408 World Wide Properties" → "World Wide Properties" (agency codes are shown separately, never as a prefix). */
export const stripAgencyCode = (n?: string | null) => (n ?? '').replace(/^\s*[A-Za-z]\d{3,}\s+/, '').trim();
type SellerCard = { id: string; name: string; photoUrl: string | null };
export type ActivityMetric = 'checkin' | 'call' | 'office' | 'plan_all' | 'plan_visited' | 'plan_unable' | 'plan_visit' | 'plan_call' | 'plan_today';
const NON_SUCCESS = NON_SUCCESS_OUTCOMES;
const HOLDING_WHERE = { deletedAt: null, OR: [{ status: MERGED_STAGE, subStatus: 'holding' }, { status: 'holding' }] };

@Injectable()
export class DashboardService {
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
        where: { isActive: true, userId: { not: null }, position: { in: ['sales', 'closer'] as never } },
        select: { id: true, name: true, code: true, teamId: true, position: true, photoUrl: true, user: { select: { photoUrl: true } } },
        orderBy: { name: 'asc' },
      }),
    ]);
    return { teams, sellers: sellers.map(({ user, photoUrl, ...e }) => ({ ...e, photoUrl: photoUrl || user?.photoUrl || null })) };
  }

  // Filter scope: seller = Employee id; team = Team id. filtered=false → everyone.
  private async scope(team?: string, seller?: string) {
    const all = await this.prisma.employee.findMany({
      where: { isActive: true, userId: { not: null }, position: { in: ['sales', 'closer'] as never } },
      select: { id: true, name: true, code: true, position: true, userId: true, teamId: true },
      orderBy: { name: 'asc' },
    });
    let emps = all;
    if (seller) emps = all.filter((e) => e.id === seller);
    else if (team) emps = all.filter((e) => e.teamId === team);
    return { emps, empIds: emps.map((e) => e.id), userIds: emps.map((e) => e.userId).filter(Boolean) as string[], filtered: !!(seller || team) };
  }

  /**
   * "Today" in Bangkok time (UTC+7). d0/dayEnd are the calendar day as UTC-midnight DATE values (for @db.Date
   * columns). tsStart/tsEnd are the REAL instants that bound that Bangkok day, for timestamp columns
   * (check-ins, calls, office visits, lead created_at). Before this, timestamps were bounded by the UTC day,
   * which is 07:00→07:00 Bangkok, and between 00:00–07:00 Bangkok "today" was still yesterday.
   */
  private bkkDay(at: Date = new Date()) {
    const b = new Date(at.getTime() + BKK_OFFSET_MS);
    const d0 = new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate()));
    const dayEnd = new Date(d0); dayEnd.setUTCHours(23, 59, 59, 999);
    return { d0, dayEnd, ...this.tsBounds(d0, dayEnd) };
  }

  /** Bangkok-day instants for a [from, to] pair of UTC-midnight date values. */
  private tsBounds(from: Date, to: Date) {
    return { tsStart: new Date(from.getTime() - BKK_OFFSET_MS), tsEnd: new Date(to.getTime() - BKK_OFFSET_MS) };
  }

  // ── Interactive overview — New Lead (date-range) + live snapshots (Holding / Active / Plan vs Actual) ──
  async overview(fromStr?: string, toStr?: string, team?: string, seller?: string) {
    const { d0, dayEnd, tsStart, tsEnd } = this.bkkDay();
    const todayStr = d0.toISOString().slice(0, 10);
    const from = fromStr ? new Date(fromStr) : d0;
    const to = toStr ? new Date(new Date(toStr).setUTCHours(23, 59, 59, 999)) : dayEnd;
    const { tsStart: fromTs, tsEnd: toTs } = this.tsBounds(from, to);
    const weekStart = new Date(d0); weekStart.setUTCDate(d0.getUTCDate() - d0.getUTCDay()); // Sunday

    const { emps, empIds, userIds, filtered } = await this.scope(team, seller);
    const scopeEmp = filtered ? { in: empIds } : undefined;
    const scopeUser = filtered ? { in: userIds } : undefined;

    const [
      leadRows, holdings, checkins, callsToday, officeVisitsToday, weekPlans,
      activeAgencies, assignments, assignedAgencyRows, rangePlans,
      holsToday, leavesToday, todayAppts,
    ] = await Promise.all([
      this.prisma.customerLead.findMany({
        where: { createdAt: { gte: fromTs, lte: toTs }, dataScope: { not: 'legacy' }, ...(filtered ? { ownerIds: { hasSome: empIds } } : {}) },
        select: { leadType: true, onlineChannel: true },
      }),
      // after the merge a Holding deal is the merged stage + sub status 'holding'
      this.prisma.booking.count({ where: { ...HOLDING_WHERE, ...(filtered ? { saleId: scopeUser } : {}) } }),
      this.prisma.visitCheckin.findMany({ where: { checkinAt: { gte: tsStart, lte: tsEnd }, ...(filtered ? { employeeId: scopeEmp } : {}) }, select: { employeeId: true } }),
      this.prisma.callHistory.findMany({ where: { createdAt: { gte: tsStart, lte: tsEnd }, ...(filtered ? { employeeId: scopeEmp } : {}) }, select: { employeeId: true } }),
      this.prisma.officeVisit.findMany({ where: { visitAt: { gte: tsStart, lte: tsEnd }, deletedAt: null, ...(filtered ? { OR: [{ saleId: scopeUser }, { saleIds: { hasSome: userIds } }] } : {}) }, select: { id: true } }),
      this.prisma.visitPlan.findMany({ where: { planDate: { gte: weekStart, lte: dayEnd }, ...(filtered ? { employeeId: scopeEmp } : {}) }, select: { employeeId: true, planDate: true, status: true, outcome: true } }),
      this.prisma.agency.count({ where: { status: 'active' } }), // Total Active Agencies (global, status='active')
      this.prisma.agencyAssignment.groupBy({ by: ['employeeId'], where: { isActive: true, ...(filtered ? { employeeId: scopeEmp } : {}) }, _count: { _all: true } }),
      this.prisma.agencyAssignment.findMany({ where: { isActive: true, ...(filtered ? { employeeId: scopeEmp } : {}) }, select: { agencyId: true } }), // Total Assigned Agencies (distinct, scoped)
      this.prisma.visitPlan.findMany({ where: { planDate: { gte: from, lte: to }, ...(filtered ? { employeeId: scopeEmp } : {}) }, select: { employeeId: true, workflowTemplate: true, status: true, report: { select: { id: true } } } }), // Seller table (range-driven Visit/Calls)
      this.prisma.employeeHoliday.findMany({ where: { date: d0 }, select: { employeeId: true } }),
      this.prisma.leaveRequest.findMany({ where: { status: 'approved', startDate: { lte: d0 }, endDate: { gte: d0 } }, select: { employeeId: true, leaveType: true } }),
      this.prisma.appointment.findMany({
        where: { apptDate: d0, status: { not: 'cancelled' }, deletedAt: null, ...(filtered ? { saleId: scopeUser } : {}) },
        select: { id: true, apptType: true, meetingType: true, status: true, startTime: true, contactPerson: true, saleId: true, agency: { select: { name: true } }, sale: { select: { name: true } } },
        orderBy: { startTime: 'asc' },
      }),
    ]);

    // New Lead Registered — total + by lead type + online-platform breakdown (range)
    const CH_LABEL: Record<string, string> = {
      facebook: 'Facebook', instagram: 'Instagram', google_ads: 'Google Ads', direct_call: 'Direct Call',
      whatsapp: 'WhatsApp', line: 'LINE', line_official: 'LINE Official', tiktok: 'TikTok', telegram: 'Telegram',
    };
    const byType = { walk_in: 0, online: 0, agency: 0, unspecified: 0 };
    const platformCount = new Map<string, number>();
    for (const l of leadRows) {
      const t = (l.leadType as string) || '';
      if (t === 'walk_in') byType.walk_in++;
      else if (t === 'online') byType.online++;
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
    // #activity-overhaul — the same activity names as the Action Plan: completed plans of the day by kind
    const doneToday = await this.prisma.visitPlan.findMany({
      where: { planDate: { gte: d0, lte: dayEnd }, status: 'done', ...(filtered ? { employeeId: scopeEmp } : {}) },
      select: { activityKind: true, workflowTemplate: true, communicationType: true, actionType: true },
    }).catch(() => [] as { activityKind: string | null; workflowTemplate: string | null; communicationType: string | null; actionType: string | null }[]);
    const kindCount = new Map<ActivityKind, number>();
    for (const p of doneToday) { const k = kindOf(p); if (k) kindCount.set(k, (kindCount.get(k) ?? 0) + 1); }
    const byKind = [...kindCount.entries()].map(([key, count]) => ({ key, label: ACTIVITY_KIND_DEFS[key].label, count })).sort((a, b) => b.count - a.count);
    const activity = {
      byKind,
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

    // Seller table (box 6) — Visit / Calls are x/y for the selected range:
    // x = plans done AND report completed · y = total planned of that type, excl. cancelled/rescheduled.
    const asgMap = new Map(assignments.map((g) => [g.employeeId, g._count._all]));
    type SX = { visitX: number; visitY: number; callX: number; callY: number };
    const sx = new Map<string, SX>();
    const EXCL = ['cancelled', 'rescheduled', 'postponed'];
    for (const p of rangePlans) {
      if (!sx.has(p.employeeId)) sx.set(p.employeeId, { visitX: 0, visitY: 0, callX: 0, callY: 0 });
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
      range: { from: from.toISOString().slice(0, 10), to: (toStr ? new Date(toStr) : dayEnd).toISOString().slice(0, 10) },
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
        seller: a.sale?.name ?? '', agency: a.agency?.name ?? '', contact: a.contactPerson ?? '',
        type: a.apptType === 'site_visit' ? 'Field Visit' : (a.meetingType || 'Showroom'), status: a.status,
      })),
    };
  }

  // ── Plan vs Actual drill lists (this week): bucket = planned | visited | unable ──
  async planList(bucket: string, team?: string, seller?: string) {
    const { d0, dayEnd } = this.bkkDay();
    const weekStart = new Date(d0); weekStart.setUTCDate(d0.getUTCDate() - d0.getUTCDay());
    const { empIds, filtered } = await this.scope(team, seller);
    const rows = await this.prisma.visitPlan.findMany({
      where: { planDate: { gte: weekStart, lte: dayEnd }, ...(filtered ? { employeeId: { in: empIds } } : {}) },
      orderBy: { planDate: 'desc' },
      select: {
        id: true, planDate: true, status: true, outcome: true, outcomeNote: true, checkinSkippedReason: true, callNote: true,
        agency: { select: { code: true, name: true } }, employee: { select: { name: true } }, report: { select: { id: true } },
      },
    });
    const isVisited = (p: { status: string; outcome: string | null }) => p.status === 'done' && !(p.outcome && NON_SUCCESS_OUTCOMES.includes(p.outcome));
    const isUnable = (p: { status: string; outcome: string | null }) => p.status === 'cancelled' || (p.status === 'done' && !!p.outcome && NON_SUCCESS_OUTCOMES.includes(p.outcome));
    const map = (p: (typeof rows)[number]) => ({
      id: p.id, date: p.planDate.toISOString().slice(0, 10),
      agency: `${p.agency?.code ?? ''} ${p.agency?.name ?? ''}`.trim(), seller: p.employee?.name ?? '',
      status: p.status, reportComplete: !!p.report,
      reason: p.status === 'cancelled' ? (p.checkinSkippedReason || p.callNote || 'Cancelled') : (p.outcome ? `${p.outcome}${p.outcomeNote ? ` — ${p.outcomeNote}` : ''}` : ''),
    });
    let list = rows;
    if (bucket === 'visited') list = rows.filter(isVisited);
    else if (bucket === 'unable') list = rows.filter(isUnable);
    return list.map(map);
  }

  // ── Report summary behind one plan (drill: click a plan → what the sales input) ──
  async planReport(planId: string) {
    return this.prisma.visitPlan.findUnique({
      where: { id: planId },
      select: {
        id: true, planDate: true, status: true, actionType: true,
        agency: { select: { code: true, name: true } }, employee: { select: { name: true } },
        report: { select: { purposes: true, visitType: true, summary: true, conversation: true, problems: true, actionPlan: true, interestLevel: true, newLeads: true, nextVisitDate: true, recipientName: true } },
      },
    });
  }

  /**
   * Data-source freshness + data-quality counters for the dashboard footer. READ-ONLY: never calls Mango or the
   * Booking system, never returns secrets (only whether the env is configured).
   */
  async syncStatus() {
    const [evGroups, lastEvent, lastProcessed, unitMax, projMax, leadMax, bkMax, holdAll, holdDeleted, holdNoSeller, holdNoDeadline, stages, mangoBookings] = await Promise.all([
      this.prisma.bookingEvent.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.bookingEvent.findFirst({ orderBy: { receivedAt: 'desc' }, select: { receivedAt: true, occurredAt: true } }),
      this.prisma.bookingEvent.findFirst({ where: { processedAt: { not: null } }, orderBy: { processedAt: 'desc' }, select: { processedAt: true } }),
      this.prisma.unit.aggregate({ where: { source: 'mango' }, _max: { updatedAt: true }, _count: { _all: true } }),
      this.prisma.project.aggregate({ where: { source: 'mango' }, _max: { updatedAt: true }, _count: { _all: true } }),
      this.prisma.customerLead.aggregate({ where: { source: 'mango' }, _max: { updatedAt: true }, _count: { _all: true } }),
      this.prisma.booking.aggregate({ where: { source: 'mango' }, _max: { updatedAt: true }, _count: { _all: true } }),
      this.prisma.booking.count({ where: { OR: [{ status: MERGED_STAGE, subStatus: 'holding' }, { status: 'holding' }] } }),
      this.prisma.booking.count({ where: { deletedAt: { not: null }, OR: [{ status: MERGED_STAGE, subStatus: 'holding' }, { status: 'holding' }] } }),
      this.prisma.booking.count({ where: { ...HOLDING_WHERE, saleId: null } }),
      this.prisma.booking.count({ where: { ...HOLDING_WHERE, paymentDeadlineAt: null, expireDate: null } }),
      this.prisma.dealStage.findMany({ select: { key: true } }),
      this.prisma.booking.findMany({ where: { source: 'mango', deletedAt: null }, select: { status: true } }),
    ]);
    const counts: Record<string, number> = {};
    for (const g of evGroups) counts[g.status] = g._count._all;
    const stageKeys = new Set(stages.map((s) => s.key));
    const iso = (d?: Date | null) => (d ? d.toISOString() : null);
    const mangoConfigured = !!(process.env.MANGO_API_TOKEN && (process.env.MANGO_BASE_URL || process.env.MANGO_RE_BASE_URL));
    return {
      serverTime: new Date().toISOString(),
      bookingSystem: {
        mode: 'webhook (push) — only Booked/sale changes affect Agency Care; other status changes are stored as "ignored"',
        lastReceivedAt: iso(lastEvent?.receivedAt), lastEventOccurredAt: iso(lastEvent?.occurredAt), lastProcessedAt: iso(lastProcessed?.processedAt),
        eventCounts: counts, needsAttention: (counts.unmatched ?? 0) + (counts.failed ?? 0),
      },
      mango: {
        mode: 'manual pull / push only — no scheduled job; last sync is inferred from the newest Mango-sourced row',
        outboundConfigured: mangoConfigured, inboundConfigured: !!process.env.MANGO_SYNC_TOKEN,
        units: { rows: unitMax._count._all, lastSyncedAt: iso(unitMax._max.updatedAt) },
        projects: { rows: projMax._count._all, lastSyncedAt: iso(projMax._max.updatedAt) },
        customers: { rows: leadMax._count._all, lastSyncedAt: iso(leadMax._max.updatedAt) },
        bookings: { rows: bkMax._count._all, lastSyncedAt: iso(bkMax._max.updatedAt), unknownStatus: mangoBookings.filter((b) => !stageKeys.has(b.status) && b.status !== 'holding').length },
      },
      quality: { holdingsCounted: holdAll - holdDeleted, holdingsDeletedExcluded: holdDeleted, holdingsWithoutSeller: holdNoSeller, holdingsWithoutDeadline: holdNoDeadline },
    };
  }

  /**
   * ONE list behind every activity-style Dashboard number (activity tiles, planning target, Plan vs Actual,
   * Seller Performance cells). Rows are normalised so a single web component can render them.
   * Plan origin (who made it) comes from the audit log when the plan was created through an audited path;
   * otherwise it is reported as 'unknown' rather than guessed.
   */
  async activities(p: { metric: ActivityMetric; from?: string; to?: string; team?: string; seller?: string; employeeId?: string }) {
    const { d0, dayEnd } = this.bkkDay();
    const weekStart = new Date(d0); weekStart.setUTCDate(d0.getUTCDate() - d0.getUTCDay());
    const planMetric = p.metric.startsWith('plan_');
    const live = p.metric === 'plan_today' || !planMetric ? d0 : weekStart;
    const from = p.from ? new Date(p.from) : live;
    const to = p.to ? new Date(new Date(p.to).setUTCHours(23, 59, 59, 999)) : dayEnd;
    const { tsStart, tsEnd } = this.tsBounds(from, to);
    const { empIds, userIds, filtered } = await this.scope(p.team, p.seller);
    const emp = p.employeeId ? { in: [p.employeeId] } : filtered ? { in: empIds } : undefined;
    const LIMIT = 500;
    type Row = {
      key: string; source: 'plan' | 'checkin' | 'call' | 'office'; id: string; link: string; typeLabel: string; when: string;
      seller: SellerCard | null; agency: { id: string | null; name: string; code: string } | null; customer: string; planText: string;
      reportText: string; status: string; completed: boolean; origin: { kind: 'self' | 'other' | 'auto' | 'unknown'; by: string };
    };
    const rows: Row[] = [];
    const agencyOf = async (ids: string[]) => {
      const m = new Map<string, { id: string; name: string; code: string }>();
      if (ids.length) for (const a of await this.prisma.agency.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, code: true } })) m.set(a.id, { id: a.id, name: stripAgencyCode(a.name), code: a.code ?? '' });
      return m;
    };
    const planType = (pl: { workflowTemplate: string | null; communicationType: string | null; actionType: string | null }) => {
      if (pl.workflowTemplate === 'call_appointment') return pl.communicationType === 'text' ? 'Text' : pl.communicationType === 'call' ? 'Call' : 'Call / Text';
      if (pl.workflowTemplate === 'bring_customer') return 'Agency brings customer';
      if (pl.workflowTemplate === 'training') return 'Training';
      return pl.actionType || 'Visit agency';
    };

    if (planMetric) {
      const plans = await this.prisma.visitPlan.findMany({
        where: { planDate: { gte: p.metric === 'plan_today' ? d0 : from, lte: p.metric === 'plan_today' ? d0 : to }, ...(emp ? { employeeId: emp } : {}) },
        orderBy: { planDate: 'desc' }, take: LIMIT * 2,
        select: {
          id: true, planDate: true, status: true, outcome: true, note: true, requestDetails: true, purpose: true, actionType: true, workflowTemplate: true,
          communicationType: true, employeeId: true, agencyId: true, report: { select: { summary: true, conversation: true, problems: true, actionPlan: true, recipientName: true } },
        },
      });
      const keep = plans.filter((pl) => {
        const nonSuccess = !!pl.outcome && NON_SUCCESS.includes(pl.outcome);
        const isCall = pl.workflowTemplate === 'call_appointment';
        switch (p.metric) {
          case 'plan_visited': return pl.status === 'done' && !nonSuccess;
          case 'plan_unable': return pl.status === 'cancelled' || (pl.status === 'done' && nonSuccess);
          case 'plan_call': return isCall && !['cancelled', 'rescheduled', 'postponed'].includes(pl.status);
          case 'plan_visit': return !isCall && !['cancelled', 'rescheduled', 'postponed'].includes(pl.status);
          default: return true;
        }
      }).slice(0, LIMIT);
      const [cards, ags, audits] = await Promise.all([
        this.sellerCards([...new Set(keep.map((k) => k.employeeId))], 'employee'),
        agencyOf([...new Set(keep.map((k) => k.agencyId))]),
        this.prisma.auditLog.findMany({ where: { entity: 'visit_plan', action: 'create' as never, entityId: { in: keep.map((k) => k.id) } }, select: { entityId: true, userId: true } }),
      ]);
      const creators = new Map(audits.map((a) => [a.entityId as string, a.userId]));
      const creatorIds = [...new Set([...creators.values()].filter(Boolean) as string[])];
      const [users, empUsers] = await Promise.all([
        creatorIds.length ? this.prisma.user.findMany({ where: { id: { in: creatorIds } }, select: { id: true, name: true } }) : [],
        this.prisma.employee.findMany({ where: { id: { in: [...new Set(keep.map((k) => k.employeeId))] } }, select: { id: true, userId: true } }),
      ]);
      const uName = new Map(users.map((u) => [u.id, u.name]));
      const ownerUser = new Map(empUsers.map((e) => [e.id, e.userId]));
      for (const pl of keep) {
        const cid = creators.get(pl.id);
        const origin = !creators.has(pl.id) ? { kind: 'unknown' as const, by: '' }
          : !cid ? { kind: 'auto' as const, by: 'System' }
          : cid === ownerUser.get(pl.employeeId) ? { kind: 'self' as const, by: uName.get(cid) ?? '' }
          : { kind: 'other' as const, by: uName.get(cid) ?? '' };
        const r = pl.report;
        rows.push({
          key: `plan-${pl.id}`, source: 'plan', id: pl.id, link: `/visits/${pl.id}`, typeLabel: planType(pl), when: pl.planDate.toISOString(),
          seller: cards.get(pl.employeeId) ?? null, agency: ags.get(pl.agencyId) ?? null, customer: r?.recipientName ?? '',
          planText: [pl.purpose?.join(', '), pl.requestDetails, pl.note].filter(Boolean).join(' · '),
          reportText: r ? [r.summary, r.conversation, r.problems && `Problems: ${r.problems}`, r.actionPlan && `Next: ${r.actionPlan}`].filter(Boolean).join('\n') : '',
          status: pl.status === 'done' && pl.outcome ? `done · ${pl.outcome}` : pl.status, completed: pl.status === 'done', origin,
        });
      }
    } else if (p.metric === 'checkin') {
      const cks = await this.prisma.visitCheckin.findMany({
        where: { checkinAt: { gte: tsStart, lte: tsEnd }, ...(emp ? { employeeId: emp } : {}) }, orderBy: { checkinAt: 'desc' }, take: LIMIT,
        select: { id: true, checkinAt: true, employeeId: true, contactName: true, visitPlan: { select: { id: true, agencyId: true, status: true, actionType: true, purpose: true, requestDetails: true, note: true, report: { select: { summary: true, conversation: true } } } } },
      });
      const [cards, ags] = await Promise.all([this.sellerCards([...new Set(cks.map((c) => c.employeeId))], 'employee'), agencyOf([...new Set(cks.map((c) => c.visitPlan.agencyId))])]);
      for (const c of cks) {
        const vp = c.visitPlan;
        rows.push({
          key: `ck-${c.id}`, source: 'checkin', id: c.id, link: `/visits/${vp.id}`, typeLabel: 'Visit agency (check-in)', when: c.checkinAt.toISOString(),
          seller: cards.get(c.employeeId) ?? null, agency: ags.get(vp.agencyId) ?? null, customer: c.contactName ?? '',
          planText: [vp.purpose?.join(', '), vp.actionType, vp.requestDetails, vp.note].filter(Boolean).join(' · '),
          reportText: [vp.report?.summary, vp.report?.conversation].filter(Boolean).join('\n'), status: vp.status, completed: vp.status === 'done',
          origin: { kind: 'self', by: '' },
        });
      }
    } else if (p.metric === 'call') {
      const calls = await this.prisma.callHistory.findMany({
        where: { createdAt: { gte: tsStart, lte: tsEnd }, ...(emp ? { employeeId: emp } : {}) }, orderBy: { createdAt: 'desc' }, take: LIMIT,
        select: { id: true, createdAt: true, employeeId: true, agencyId: true, contactName: true, toNumber: true, direction: true, status: true, durationSec: true, summary: true, followUp: true, provider: true, createdById: true },
      });
      const [cards, ags] = await Promise.all([
        this.sellerCards([...new Set(calls.map((c) => c.employeeId).filter(Boolean) as string[])], 'employee'),
        agencyOf([...new Set(calls.map((c) => c.agencyId).filter(Boolean) as string[])]),
      ]);
      for (const c of calls) {
        rows.push({
          key: `call-${c.id}`, source: 'call', id: c.id, link: '/calls', typeLabel: `Call (${c.direction})`, when: c.createdAt.toISOString(),
          seller: c.employeeId ? cards.get(c.employeeId) ?? null : null, agency: c.agencyId ? ags.get(c.agencyId) ?? null : null,
          customer: c.contactName || c.toNumber || '', planText: c.followUp ?? '', reportText: c.summary ?? '',
          status: `${c.status}${c.durationSec ? ` · ${Math.round(c.durationSec / 60)} min` : ''}`, completed: c.status === 'completed',
          origin: c.provider === 'manual' ? { kind: 'self', by: '' } : { kind: 'auto', by: c.provider || 'Device call log' },
        });
      }
    } else if (p.metric === 'office') {
      const uids = p.employeeId
        ? [(await this.prisma.employee.findUnique({ where: { id: p.employeeId }, select: { userId: true } }))?.userId].filter(Boolean) as string[]
        : userIds;
      const ovs = await this.prisma.officeVisit.findMany({
        where: { visitAt: { gte: tsStart, lte: tsEnd }, deletedAt: null, ...(p.employeeId || filtered ? { OR: [{ saleId: { in: uids } }, { saleIds: { hasSome: uids } }] } : {}) },
        orderBy: { visitAt: 'desc' }, take: LIMIT,
        select: { id: true, visitAt: true, customerName: true, agencyId: true, saleId: true, createdById: true, purpose: true, note: true, result: true, nextAction: true, status: true },
      });
      const [cards, ags, creators] = await Promise.all([
        this.sellerCards([...new Set(ovs.map((o) => o.saleId).filter(Boolean) as string[])], 'user'),
        agencyOf([...new Set(ovs.map((o) => o.agencyId).filter(Boolean) as string[])]),
        this.prisma.user.findMany({ where: { id: { in: [...new Set(ovs.map((o) => o.createdById))] } }, select: { id: true, name: true } }),
      ]);
      const cName = new Map(creators.map((c) => [c.id, c.name]));
      for (const o of ovs) {
        rows.push({
          key: `ov-${o.id}`, source: 'office', id: o.id, link: `/office-visits?from=${o.visitAt.toISOString().slice(0, 10)}&to=${o.visitAt.toISOString().slice(0, 10)}`,
          typeLabel: `Office visit · ${o.purpose}`, when: o.visitAt.toISOString(), seller: o.saleId ? cards.get(o.saleId) ?? null : null,
          agency: o.agencyId ? ags.get(o.agencyId) ?? null : null, customer: o.customerName, planText: [o.note, o.nextAction].filter(Boolean).join(' · '),
          reportText: o.result ?? '', status: o.status, completed: o.status === 'completed',
          origin: o.createdById === o.saleId ? { kind: 'self', by: cName.get(o.createdById) ?? '' } : { kind: 'other', by: cName.get(o.createdById) ?? '' },
        });
      }
    }
    return rows;
  }

  // ── shared helpers for the two drill dialogs ──
  /** Roles that may see customer phone/email (everyone who can open the dashboard; others get masked values). */
  private canSeePii(user?: RequestUser) {
    if (!user) return true;
    return ['super_admin', 'admin', 'manager', 'closer'].includes(user.role) || ['super_admin', 'admin', 'manager', 'closer'].includes(user.activeRole);
  }

  /** Latest sales report text + follow-up plan + fallback contact details per lead (conversation / contact records). */
  private async leadExtras(leadIds: string[]) {
    const out = new Map<string, { reportText: string; reportAt: string | null; reportBy: string; followUpPlan: string; followUpDate: string | null; phone: string; email: string }>();
    if (!leadIds.length) return out;
    const recs = await this.prisma.customerRecord.findMany({
      where: { customerLeadId: { in: leadIds }, kind: { in: ['conversation', 'contact'] } },
      orderBy: { createdAt: 'desc' },
      select: { customerLeadId: true, kind: true, data: true, createdAt: true, createdById: true, dueDate: true },
    });
    const authorIds = [...new Set(recs.map((r) => r.createdById).filter(Boolean) as string[])];
    const authors = authorIds.length ? await this.prisma.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, name: true } }) : [];
    const aName = new Map(authors.map((a) => [a.id, a.name]));
    const get = (id: string) => {
      let e = out.get(id);
      if (!e) { e = { reportText: '', reportAt: null, reportBy: '', followUpPlan: '', followUpDate: null, phone: '', email: '' }; out.set(id, e); }
      return e;
    };
    const t = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    for (const r of recs) {
      const e = get(r.customerLeadId);
      const d = (r.data ?? {}) as Record<string, unknown>;
      if (r.kind === 'contact') {
        if (!e.phone) e.phone = t(d.mobile) || t(d.phone);
        if (!e.email) e.email = t(d.email);
        continue;
      }
      const text = t(d.note) || t(d.description) || t(d.summary) || t(d.callOutcome);
      if (!e.reportText && text) {
        e.reportText = text; e.reportAt = r.createdAt.toISOString(); e.reportBy = r.createdById ? (aName.get(r.createdById) ?? '') : '';
      }
      if (!e.followUpPlan && !e.followUpDate && (t(d.nextStep) || d.followUpDate || r.dueDate)) {
        e.followUpPlan = t(d.nextStep);
        const fd = (d.followUpDate as string | undefined) || (r.dueDate ? r.dueDate.toISOString() : '');
        e.followUpDate = fd ? new Date(fd).toISOString() : null;
      }
    }
    return out;
  }

  /** Employee (id, name, photo) keyed by Employee.id or by User.id. */
  private async sellerCards(ids: string[], by: 'employee' | 'user') {
    const map = new Map<string, { id: string; name: string; photoUrl: string | null }>();
    if (!ids.length) return map;
    const emps = await this.prisma.employee.findMany({
      where: by === 'employee' ? { id: { in: ids } } : { userId: { in: ids } },
      select: { id: true, name: true, userId: true, photoUrl: true, user: { select: { photoUrl: true } } },
    });
    for (const e of emps) map.set(by === 'employee' ? e.id : (e.userId as string), { id: e.id, name: e.name, photoUrl: e.photoUrl || e.user?.photoUrl || null });
    return map;
  }

  private isImported(r: { dataSource?: string | null; venioDealNo?: string | null; importBatchId?: string | null; externalRecordId?: string | null; source?: string | null }) {
    const ds = r.dataSource ?? 'system';
    return ds !== 'system' || !!r.venioDealNo || !!r.importBatchId || !!r.externalRecordId || r.source === 'venio';
  }

  // ── New Lead Registered drill (range-driven + scoped) — matches the overview newLeads.total count ──
  async newLeadsList(fromStr?: string, toStr?: string, team?: string, seller?: string, user?: RequestUser) {
    const { d0, dayEnd } = this.bkkDay();
    const from = fromStr ? new Date(fromStr) : d0;
    const to = toStr ? new Date(new Date(toStr).setUTCHours(23, 59, 59, 999)) : dayEnd;
    const { tsStart: fromTs, tsEnd: toTs } = this.tsBounds(from, to);
    const { empIds, filtered } = await this.scope(team, seller);
    const rows = await this.prisma.customerLead.findMany({
      where: { createdAt: { gte: fromTs, lte: toTs }, dataScope: { not: 'legacy' }, ...(filtered ? { ownerIds: { hasSome: empIds } } : {}) },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, name: true, leadType: true, onlineChannel: true, phone: true, mobile: true, email: true, nationality: true,
        ownerIds: true, ownerName: true, reportStatus: true, status: true, interestedProjects: true, agencyId: true, agencyName: true,
        nextFollowUpAt: true, createdAt: true, dataSource: true, venioDealNo: true, importBatchId: true, externalRecordId: true, source: true,
      },
    });
    const ownerIdSet = new Set<string>();
    for (const r of rows) for (const o of r.ownerIds) ownerIdSet.add(o);
    const [owners, extras] = await Promise.all([
      this.sellerCards([...ownerIdSet], 'employee'),
      this.leadExtras(rows.map((r) => r.id)),
    ]);
    // Agency-type leads keep their contact details on the Agency record when the lead itself has none.
    const agIds = [...new Set(rows.map((r) => r.agencyId).filter(Boolean) as string[])];
    const ags = agIds.length ? await this.prisma.agency.findMany({ where: { id: { in: agIds } }, select: { id: true, code: true, name: true, phone: true, email: true } }) : [];
    const agMap = new Map(ags.map((a) => [a.id, a]));
    const CH_LABEL: Record<string, string> = {
      facebook: 'Facebook', instagram: 'Instagram', google_ads: 'Google Ads', direct_call: 'Direct Call',
      whatsapp: 'WhatsApp', line: 'LINE', line_official: 'LINE Official', tiktok: 'TikTok', telegram: 'Telegram',
    };
    const typeLabel = (t?: string | null, ch?: string | null) => {
      if (t === 'walk_in') return 'Walk-in';
      if (t === 'agency') return 'Agency';
      if (t === 'online') { const c = (ch ?? '').trim(); return c ? `Online · ${CH_LABEL[c] ?? c}` : 'Online'; }
      return 'Unspecified';
    };
    const pii = this.canSeePii(user);
    return rows.map((r) => {
      const x = extras.get(r.id);
      const ag = r.agencyId ? agMap.get(r.agencyId) : undefined;
      const phone = r.phone || r.mobile || x?.phone || ag?.phone || '';
      const email = r.email || x?.email || ag?.email || '';
      const sellers = r.ownerIds.map((o) => owners.get(o)).filter(Boolean) as { id: string; name: string; photoUrl: string | null }[];
      return {
        id: r.id, name: r.name, type: typeLabel(r.leadType, r.onlineChannel),
        phone: pii ? phone : maskPhone(phone), email: pii ? email : maskEmail(email),
        nationality: r.nationality || '',
        agency: ag ? stripAgencyCode(ag.name) : stripAgencyCode(r.agencyName), agencyCode: ag?.code ?? '', agencyId: r.agencyId || null,
        sales: sellers.map((s) => s.name).join(', ') || r.ownerName || '—',
        sellers,
        status: r.reportStatus || r.status || '',
        followUpPlan: x?.followUpPlan || '',
        followUpDate: (r.nextFollowUpAt ?? (x?.followUpDate ? new Date(x.followUpDate) : null))?.toISOString() ?? null,
        reportText: x?.reportText || '', reportAt: x?.reportAt ?? null, reportBy: x?.reportBy || '',
        origin: this.isImported(r) ? 'imported' : 'manual',
        interestedProject: (r.interestedProjects || []).join(', '),
        registered: r.createdAt.toISOString(),
      };
    });
  }

  // ── Holding drill (live + scoped) — matches the overview holdings count (Booking.status='holding') ──
  async holdingList(team?: string, seller?: string, user?: RequestUser, fromStr?: string, toStr?: string) {
    const { userIds, filtered } = await this.scope(team, seller);
    const scopeUser = filtered ? { in: userIds } : undefined;
    const dateWhere = fromStr || toStr
      ? { bookingDate: { ...(fromStr ? { gte: new Date(fromStr) } : {}), ...(toStr ? { lte: new Date(toStr) } : {}) } }
      : {};
    const rows = await this.prisma.booking.findMany({
      where: { ...HOLDING_WHERE, ...dateWhere, ...(filtered ? { saleId: scopeUser } : {}) },
      orderBy: { bookingDate: 'desc' },
      select: {
        id: true, bookingNo: true, dealName: true, customerName: true, customerPhone: true,
        agencyId: true, projectName: true, roomType: true, unit: true, building: true, floor: true,
        sellingPrice: true, bookingFee: true, quotaCategory: true, bookingDate: true, saleId: true, closerId: true,
        leadId: true, status: true, subStatus: true, reportStatus: true, nextFollowUpAt: true, expireDate: true, paymentDeadlineAt: true,
        objection: true, note: true, source: true, venioDealNo: true, dataSource: true, importBatchId: true, externalRecordId: true,
      },
    });
    const agencyIds = [...new Set(rows.map((r) => r.agencyId).filter(Boolean) as string[])];
    const userIdSet = [...new Set(rows.flatMap((r) => [r.saleId, r.closerId]).filter(Boolean) as string[])];
    const leadIds = [...new Set(rows.map((r) => r.leadId).filter(Boolean) as string[])];
    const [agencies, users, cards, leads, extras] = await Promise.all([
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, code: true, name: true } }) : Promise.resolve([] as { id: string; code: string; name: string }[]),
      userIdSet.length ? this.prisma.user.findMany({ where: { id: { in: userIdSet } }, select: { id: true, name: true, photoUrl: true } }) : Promise.resolve([] as { id: string; name: string; photoUrl: string | null }[]),
      this.sellerCards(userIdSet, 'user'),
      leadIds.length ? this.prisma.customerLead.findMany({ where: { id: { in: leadIds } }, select: { id: true, name: true, phone: true, mobile: true, email: true, nationality: true } }) : Promise.resolve([]),
      this.leadExtras(leadIds),
    ]);
    const agMap = new Map(agencies.map((a) => [a.id, a]));
    const uMap = new Map(users.map((u) => [u.id, u]));
    const leadMap = new Map(leads.map((l) => [l.id, l]));
    const stages = await this.prisma.dealStage.findMany({ select: { key: true, label: true } });
    const stageLabel = new Map(stages.map((s) => [s.key, s.label]));
    const unitStr = (r: (typeof rows)[number]) => [r.roomType, [r.building, r.floor, r.unit].filter(Boolean).join('/')].filter(Boolean).join(' · ');
    const pii = this.canSeePii(user);
    const now = Date.now();
    const out = rows.map((r) => {
      const lead = r.leadId ? leadMap.get(r.leadId) : undefined;
      const x = r.leadId ? extras.get(r.leadId) : undefined;
      const ag = r.agencyId ? agMap.get(r.agencyId) : undefined;
      const sale = r.saleId ? uMap.get(r.saleId) : undefined;
      // The booking's own phone is often blank (it is typed on the lead) — fall back to the linked customer.
      const phone = r.customerPhone || lead?.phone || lead?.mobile || x?.phone || '';
      const email = lead?.email || x?.email || '';
      // Deadline: the explicit payment deadline; older deals fall back to their Expected Close Date (end of that day, Bangkok).
      const deadline = r.paymentDeadlineAt ?? (r.expireDate ? new Date(r.expireDate.getTime() + (23 * 60 + 59) * 60000 - 7 * 3600000) : null);
      const msLeft = deadline ? deadline.getTime() - now : null;
      const followAt = r.nextFollowUpAt ?? (x?.followUpDate ? new Date(x.followUpDate) : null);
      const card = r.saleId ? cards.get(r.saleId) : undefined;
      return {
        id: r.id, bookingNo: r.bookingNo,
        customer: r.customerName || lead?.name || r.dealName || r.bookingNo,
        phone: pii ? phone : maskPhone(phone), email: pii ? email : maskEmail(email),
        nationality: lead?.nationality || '',
        leadId: r.leadId || null,
        agency: ag ? stripAgencyCode(ag.name) : '', agencyCode: ag?.code ?? '', agencyId: ag?.id ?? null,
        project: r.projectName || '', unit: unitStr(r),
        value: r.sellingPrice ?? null, bookingFee: r.bookingFee ?? null,
        quota: r.quotaCategory || '', bookingDate: r.bookingDate ? r.bookingDate.toISOString().slice(0, 10) : '',
        sales: sale?.name || '', saleEmployeeId: card?.id ?? null, salePhoto: card?.photoUrl ?? sale?.photoUrl ?? null,
        closer: r.closerId ? (uMap.get(r.closerId)?.name || '') : '',
        stage: r.status, stageLabel: stageLabel.get(r.status) ?? r.status, subStatus: r.subStatus || 'holding',
        reportStatus: r.reportStatus || '',
        followUpPlan: x?.followUpPlan || r.objection || '', followUpDate: followAt?.toISOString() ?? null,
        reportText: x?.reportText || r.note || '', reportAt: x?.reportAt ?? null, reportBy: x?.reportBy || '',
        paymentDeadline: deadline?.toISOString() ?? null,
        deadlineSource: r.paymentDeadlineAt ? 'payment' : (r.expireDate ? 'expected_close' : null),
        msLeft, overdue: msLeft != null && msLeft < 0,
        followUpOverdue: !!followAt && followAt.getTime() < now,
        origin: this.isImported(r) ? 'imported' : 'manual',
      };
    });
    return out;
  }
}
