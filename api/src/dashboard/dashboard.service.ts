import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class DashboardService {
  constructor(private prisma: PrismaService) {}

  // ภาพรวมของวัน (default = วันนี้)
  async summary(dateStr?: string) {
    const date = dateStr ? new Date(dateStr) : new Date();
    const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));

    const [
      totalAgencies,
      activeAgencies,
      plansToday,
      doneToday,
      employees,
      perEmployeeRaw,
    ] = await Promise.all([
      this.prisma.agency.count(),
      this.prisma.agency.count({ where: { status: 'active' } }),
      this.prisma.visitPlan.count({ where: { planDate: day } }),
      this.prisma.visitPlan.count({ where: { planDate: day, status: 'done' } }),
      this.prisma.employee.count({ where: { isActive: true } }),
      this.prisma.visitPlan.groupBy({
        by: ['employeeId', 'status'],
        where: { planDate: day },
        _count: true,
      }),
    ]);

    // รวมผลต่อเซลส์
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
      return {
        employeeId: emp.id,
        name: emp.name,
        code: emp.code,
        planned: e.planned,
        done: e.done,
        completionPct: e.planned ? Math.round((e.done / e.planned) * 100) : 0,
      };
    });

    const pending = plansToday - doneToday;
    return {
      date: day.toISOString().slice(0, 10),
      agencies: { total: totalAgencies, active: activeAgencies, inactive: totalAgencies - activeAgencies },
      visits: {
        planned: plansToday,
        done: doneToday,
        pending,
        completionPct: plansToday ? Math.round((doneToday / plansToday) * 100) : 0,
      },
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
      where = {
        planDate: {
          ...(fromStr ? { gte: new Date(fromStr) } : {}),
          ...(toStr ? { lte: new Date(toStr) } : {}),
        },
      };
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

  // ── ภาพรวมแบบ interactive: สถิติวันนี้/สัปดาห์/เดือน + ต่อเซลล์ + attendance + นัดวันนี้ ──
  async overview() {
    const now = new Date();
    const d0 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const todayStr = d0.toISOString().slice(0, 10);
    const weekStart = new Date(d0); weekStart.setUTCDate(d0.getUTCDate() - d0.getUTCDay()); // อาทิตย์
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    const dayEnd = new Date(d0); dayEnd.setUTCHours(23, 59, 59, 999);

    const [
      employees, assignments, visitDoneGroups, visitPlanGroups, callGroups, leadGroups,
      leadsToday, leadsWeek, leadsMonth, holdings, holsToday, leavesToday,
      todayAppts, totalAgencies,
      weekPlans,
    ] = await Promise.all([
      this.prisma.employee.findMany({
        where: { isActive: true, position: { in: ['sales', 'closer'] } },
        select: { id: true, name: true, code: true, position: true, userId: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.agencyAssignment.groupBy({ by: ['employeeId'], where: { isActive: true }, _count: { _all: true } }),
      this.prisma.visitPlan.groupBy({ by: ['employeeId'], where: { planDate: { gte: monthStart, lt: monthEnd }, status: 'done' }, _count: { _all: true } }),
      this.prisma.visitPlan.groupBy({ by: ['employeeId'], where: { planDate: { gte: monthStart, lt: monthEnd } }, _count: { _all: true } }),
      this.prisma.task.groupBy({ by: ['assignedToId'], where: { tag: 'call', status: 'done', doneAt: { gte: monthStart, lt: monthEnd } }, _count: { _all: true } }),
      this.prisma.agencyLead.groupBy({ by: ['assignedToId'], where: { assignedToId: { not: null } }, _count: { _all: true } }),
      this.prisma.agencyLead.count({ where: { createdAt: { gte: d0, lte: dayEnd } } }),
      this.prisma.agencyLead.count({ where: { createdAt: { gte: weekStart } } }),
      this.prisma.agencyLead.count({ where: { createdAt: { gte: monthStart, lt: monthEnd } } }),
      this.prisma.agencyDeposit.count({ where: { depositStatus: { in: ['pending', 'partial', 'holding'] } } }).catch(() => 0),
      this.prisma.employeeHoliday.findMany({ where: { date: d0 }, select: { employeeId: true } }),
      this.prisma.leaveRequest.findMany({ where: { status: 'approved', startDate: { lte: d0 }, endDate: { gte: d0 } }, select: { employeeId: true, leaveType: true } }),
      this.prisma.appointment.findMany({
        where: { apptDate: d0, status: { not: 'cancelled' }, deletedAt: null },
        select: {
          id: true, apptType: true, meetingType: true, status: true, startTime: true,
          contactPerson: true, saleId: true,
          agency: { select: { id: true, name: true } },
          sale: { select: { id: true, name: true } },
        },
        orderBy: { startTime: 'asc' },
      }),
      this.prisma.agency.count({ where: { status: 'active' } }),
      // แผนของสัปดาห์นี้ — ใช้คำนวณ Planned/Completed/Missed/Agency Closed ต่อคน
      this.prisma.visitPlan.findMany({
        where: { planDate: { gte: weekStart, lte: dayEnd } },
        select: { employeeId: true, planDate: true, status: true, outcome: true },
      }),
    ]);

    // Plan adherence รายสัปดาห์: Agency Closed = ไปตามแผนแต่ agency ปิด (นับเป็นทำตามแผน ไม่ใช่ visit สำเร็จ)
    type WeekStat = { planned: number; completed: number; missed: number; agencyClosed: number; visitedSuccessfully: number };
    const weekMap = new Map<string, WeekStat>();
    const isMissed = (p: { planDate: Date; status: string }) =>
      p.planDate.toISOString().slice(0, 10) < todayStr
      && !['done', 'cancelled', 'rescheduled', 'postponed'].includes(p.status);
    for (const p of weekPlans) {
      if (!weekMap.has(p.employeeId)) weekMap.set(p.employeeId, { planned: 0, completed: 0, missed: 0, agencyClosed: 0, visitedSuccessfully: 0 });
      const w = weekMap.get(p.employeeId)!;
      w.planned++;
      if (p.status === 'done') {
        w.completed++;
        if (p.outcome === 'agency_closed') w.agencyClosed++;
        else w.visitedSuccessfully++;
      } else if (isMissed(p)) w.missed++;
    }
    const weekTotals = [...weekMap.values()].reduce(
      (a, w) => ({
        planned: a.planned + w.planned, completed: a.completed + w.completed,
        missed: a.missed + w.missed, agencyClosed: a.agencyClosed + w.agencyClosed,
        visitedSuccessfully: a.visitedSuccessfully + w.visitedSuccessfully,
      }),
      { planned: 0, completed: 0, missed: 0, agencyClosed: 0, visitedSuccessfully: 0 },
    );

    const asgMap = new Map(assignments.map((g) => [g.employeeId, g._count._all]));
    const doneMap = new Map(visitDoneGroups.map((g) => [g.employeeId, g._count._all]));
    const planMap = new Map(visitPlanGroups.map((g) => [g.employeeId, g._count._all]));
    const callMap = new Map(callGroups.map((g) => [g.assignedToId, g._count._all]));
    const leadMap = new Map(leadGroups.map((g) => [g.assignedToId ?? '', g._count._all]));
    const userToApptCount = new Map<string, number>();
    for (const a of todayAppts) { if (a.saleId) userToApptCount.set(a.saleId, (userToApptCount.get(a.saleId) ?? 0) + 1); }

    const offSet = new Map<string, string>();
    for (const h of holsToday) offSet.set(h.employeeId, 'holiday');
    for (const l of leavesToday) offSet.set(l.employeeId, l.leaveType || 'leave');

    const sellers = employees.map((e) => ({
      id: e.id, name: e.name, code: e.code, position: e.position,
      agencies: asgMap.get(e.id) ?? 0,
      visitsDone: doneMap.get(e.id) ?? 0,
      visitsPlanned: planMap.get(e.id) ?? 0,
      calls: callMap.get(e.id) ?? 0,
      customers: leadMap.get(e.id) ?? 0,
      appointmentsToday: e.userId ? (userToApptCount.get(e.userId) ?? 0) : 0,
      status: offSet.get(e.id) ? 'off' : 'working',
      offReason: offSet.get(e.id) ?? null,
      // Plan vs Actual สัปดาห์นี้ (ผู้จัดการเทียบแผนกับผลได้จากหน้านี้)
      week: (() => {
        const w = weekMap.get(e.id) ?? { planned: 0, completed: 0, missed: 0, agencyClosed: 0, visitedSuccessfully: 0 };
        return { ...w, completionPct: w.planned > 0 ? Math.round((w.completed / w.planned) * 100) : 0 };
      })(),
    }));

    const attendance = {
      working: sellers.filter((s) => s.status === 'working').map((s) => ({ name: s.name, code: s.code })),
      off: sellers.filter((s) => s.status === 'off').map((s) => ({ name: s.name, code: s.code, reason: s.offReason })),
    };

    return {
      date: todayStr,
      totals: {
        agencies: totalAgencies,
        activeAssignments: assignments.reduce((s, g) => s + g._count._all, 0),
        holdings,
        appointmentsToday: todayAppts.length,
        sellers: sellers.length,
      },
      // Plan adherence รวมของสัปดาห์นี้ — Planned = Visited Successfully + Agency Closed + Missed
      weekPlan: { ...weekTotals, completionPct: weekTotals.planned > 0 ? Math.round((weekTotals.completed / weekTotals.planned) * 100) : 0 },
      customers: { today: leadsToday, week: leadsWeek, month: leadsMonth },
      attendance,
      sellers,
      todayAppointments: todayAppts.map((a) => ({
        id: a.id,
        time: a.startTime ? new Date(a.startTime).toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' }) : '',
        seller: a.sale?.name ?? '',
        agency: a.agency?.name ?? '',
        contact: a.contactPerson ?? '',
        type: a.apptType === 'site_visit' ? 'Field Visit' : (a.meetingType || 'Showroom'),
        status: a.status,
      })),
    };
  }
}
