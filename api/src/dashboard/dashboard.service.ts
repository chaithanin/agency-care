import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

// Outcomes where the rep went/attempted but the visit did NOT succeed (kept out of "Visited Successfully").
const NON_SUCCESS_OUTCOMES = ['agency_closed', 'customer_not_available', 'cancelled_by_agency', 'cannot_contact'];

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
        select: { id: true, name: true, code: true, teamId: true, position: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    return { teams, sellers };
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

  private bkkDay() {
    const now = new Date();
    const d0 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const dayEnd = new Date(d0); dayEnd.setUTCHours(23, 59, 59, 999);
    return { d0, dayEnd };
  }

  // ── Interactive overview — New Lead (date-range) + live snapshots (Holding / Active / Plan vs Actual) ──
  async overview(fromStr?: string, toStr?: string, team?: string, seller?: string) {
    const { d0, dayEnd } = this.bkkDay();
    const todayStr = d0.toISOString().slice(0, 10);
    const from = fromStr ? new Date(fromStr) : d0;
    const to = toStr ? new Date(new Date(toStr).setUTCHours(23, 59, 59, 999)) : dayEnd;
    const weekStart = new Date(d0); weekStart.setUTCDate(d0.getUTCDate() - d0.getUTCDay()); // Sunday
    const monthStart = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), 1));
    const monthEnd = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + 1, 1));

    const { emps, empIds, userIds, filtered } = await this.scope(team, seller);
    const scopeEmp = filtered ? { in: empIds } : undefined;
    const scopeUser = filtered ? { in: userIds } : undefined;

    const [
      leadRows, holdings, checkins, doneTasksToday, callsToday, officeVisitsToday, weekPlans,
      totalAgencies, assignments, monthDone, monthPlanned, monthCalls, leadsByOwner,
      holsToday, leavesToday, todayAppts,
    ] = await Promise.all([
      this.prisma.customerLead.findMany({
        where: { createdAt: { gte: from, lte: to }, dataScope: { not: 'legacy' }, ...(filtered ? { ownerIds: { hasSome: empIds } } : {}) },
        select: { leadType: true, onlineChannel: true },
      }),
      this.prisma.booking.count({ where: { status: 'holding', ...(filtered ? { saleId: scopeUser } : {}) } }),
      this.prisma.visitCheckin.findMany({ where: { checkinAt: { gte: d0, lte: dayEnd }, ...(filtered ? { employeeId: scopeEmp } : {}) }, select: { employeeId: true } }),
      this.prisma.task.findMany({ where: { status: 'done', doneAt: { gte: d0, lte: dayEnd }, ...(filtered ? { assignedToId: scopeEmp } : {}) }, select: { assignedToId: true } }),
      this.prisma.callHistory.findMany({ where: { createdAt: { gte: d0, lte: dayEnd }, ...(filtered ? { employeeId: scopeEmp } : {}) }, select: { employeeId: true } }),
      this.prisma.officeVisit.findMany({ where: { visitAt: { gte: d0, lte: dayEnd }, deletedAt: null }, select: { saleId: true, saleIds: true } }),
      this.prisma.visitPlan.findMany({ where: { planDate: { gte: weekStart, lte: dayEnd }, ...(filtered ? { employeeId: scopeEmp } : {}) }, select: { employeeId: true, planDate: true, status: true, outcome: true } }),
      this.prisma.agency.count({ where: { status: 'active' } }),
      this.prisma.agencyAssignment.groupBy({ by: ['employeeId'], where: { isActive: true, ...(filtered ? { employeeId: scopeEmp } : {}) }, _count: { _all: true } }),
      this.prisma.visitPlan.groupBy({ by: ['employeeId'], where: { planDate: { gte: monthStart, lt: monthEnd }, status: 'done', ...(filtered ? { employeeId: scopeEmp } : {}) }, _count: { _all: true } }),
      this.prisma.visitPlan.groupBy({ by: ['employeeId'], where: { planDate: { gte: monthStart, lt: monthEnd }, ...(filtered ? { employeeId: scopeEmp } : {}) }, _count: { _all: true } }),
      this.prisma.task.groupBy({ by: ['assignedToId'], where: { tag: 'call', status: 'done', doneAt: { gte: monthStart, lt: monthEnd }, ...(filtered ? { assignedToId: scopeEmp } : {}) }, _count: { _all: true } }),
      this.prisma.agencyLead.groupBy({ by: ['assignedToId'], where: { assignedToId: { not: null } }, _count: { _all: true } }),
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

    // Sellers Active Today — did ≥1 of check-in / office visit / completed task / call today
    const activeEmp = new Set<string>();
    for (const c of checkins) if (c.employeeId) activeEmp.add(c.employeeId);
    for (const t of doneTasksToday) if (t.assignedToId) activeEmp.add(t.assignedToId);
    for (const c of callsToday) if (c.employeeId) activeEmp.add(c.employeeId);
    const ovUsers = new Set<string>();
    for (const o of officeVisitsToday) { if (o.saleId) ovUsers.add(o.saleId); for (const s of (o.saleIds ?? [])) ovUsers.add(s); }
    const isActive = (e: { id: string; userId: string | null }) => activeEmp.has(e.id) || (!!e.userId && ovUsers.has(e.userId));
    const sellersActive = emps.filter(isActive).length;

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

    // Seller table (box 6) — scoped
    const asgMap = new Map(assignments.map((g) => [g.employeeId, g._count._all]));
    const doneMap = new Map(monthDone.map((g) => [g.employeeId, g._count._all]));
    const planMap = new Map(monthPlanned.map((g) => [g.employeeId, g._count._all]));
    const callMap = new Map(monthCalls.map((g) => [g.assignedToId, g._count._all]));
    const leadMap = new Map(leadsByOwner.map((g) => [g.assignedToId ?? '', g._count._all]));
    const offSet = new Map<string, string>();
    for (const h of holsToday) offSet.set(h.employeeId, 'holiday');
    for (const l of leavesToday) offSet.set(l.employeeId, l.leaveType || 'leave');
    const userToApptCount = new Map<string, number>();
    for (const a of todayAppts) if (a.saleId) userToApptCount.set(a.saleId, (userToApptCount.get(a.saleId) ?? 0) + 1);

    const sellers = emps.map((e) => {
      const w = weekMap.get(e.id) ?? zero();
      return {
        id: e.id, name: e.name, code: e.code, position: e.position,
        agencies: asgMap.get(e.id) ?? 0,
        visitsDone: doneMap.get(e.id) ?? 0,
        visitsPlanned: planMap.get(e.id) ?? 0,
        calls: callMap.get(e.id) ?? 0,
        customers: leadMap.get(e.id) ?? 0,
        appointmentsToday: e.userId ? (userToApptCount.get(e.userId) ?? 0) : 0,
        active: isActive(e),
        status: offSet.get(e.id) ? 'off' : 'working',
        offReason: offSet.get(e.id) ?? null,
        week: { ...w, completionPct: w.planned ? Math.round((w.completed / w.planned) * 100) : 0 },
      };
    });
    const attendance = {
      working: sellers.filter((s) => s.status === 'working').map((s) => ({ name: s.name, code: s.code })),
      off: sellers.filter((s) => s.status === 'off').map((s) => ({ name: s.name, code: s.code, reason: s.offReason })),
    };

    return {
      date: todayStr,
      range: { from: from.toISOString().slice(0, 10), to: (toStr ? new Date(toStr) : dayEnd).toISOString().slice(0, 10) },
      newLeads,
      holdings,
      sellersActive,
      weekPlan,
      totals: { agencies: totalAgencies, activeAssignments: assignments.reduce((s, g) => s + g._count._all, 0), sellers: sellers.length },
      customers: { today: newLeads.total, week: newLeads.total, month: newLeads.total }, // legacy key kept; range-driven now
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
}
