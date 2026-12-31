import { onTaskWhere } from '../task/task-people.rules';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SELLING_POSITIONS } from '../common/positions';
import { bangkokToday, businessDay, businessDayStart } from '../common/day-range';
import { isTaskOverdue } from '../task/task-overdue.rules';
import { seenBy } from '../task/task-private.rules';

import { physicalVisitWhere } from '../common/reporting-metrics';
const DAY = 86400000;

/**
 * Bangkok days (owner, 2026-11-19). The month, today and this week, each as the two things a query
 * needs: date KEYS for `@db.Date` columns (`planDate`, a task's `dueDate`) and the INSTANTS the same
 * Bangkok days span for timestamps (`createdAt`, `closedAt`, `nextFollowUpAt`). Ends are exclusive.
 *
 * This used `new Date(y, m - 1, 1)` and `setHours(0, 0, 0, 0)` - server-local, which on Cloud Run is
 * UTC - and fed both kinds of column from one pair, so every timestamp count was seven hours out.
 */
function insightBounds(period?: string) {
  const day = businessDay();
  const [y, m] = (period ?? day.ymd.slice(0, 7)).split('-').map(Number);
  const monthKey = new Date(Date.UTC(y, m - 1, 1));
  const monthKeyEnd = new Date(Date.UTC(y, m, 1));
  const weekKey = new Date(day.dateKey.getTime() - day.dateKey.getUTCDay() * DAY); // Sunday
  return {
    monthKey, monthKeyEnd, monthStart: businessDayStart(monthKey), monthEnd: businessDayStart(monthKeyEnd),
    todayKey: day.dateKey, tomorrowKey: new Date(day.dateKey.getTime() + DAY),
    todayStart: day.start, todayEnd: day.endExclusive,
    weekKey, weekStart: businessDayStart(weekKey),
  };
}

// จัด stage ดิบจาก Venio/manual ให้เป็นกลุ่มมาตรฐานเดียว (ตาม docx: first/second/third follow up, sold, rented, holding, ...)
function normStage(raw?: string | null): string {
  const s = (raw ?? '').toLowerCase().trim();
  if (!s) return 'no_stage';
  if (/won|sold|ปิดการขาย/.test(s)) return 'sold';
  if (/rent|เช่า/.test(s)) return 'rented';
  if (/cancel.*hold|ยกเลิก.*hold/.test(s)) return 'cancelled_holding';
  if (/hold/.test(s)) return 'holding';
  if (/wait.*money|รอเงิน|รอโอน/.test(s)) return 'waiting_money';
  if (/lost|เสีย|แพ้/.test(s)) return 'lost';
  if (/cancel|ยกเลิก/.test(s)) return 'cancelled';
  if (/3rd|third|3.*follow|ติดตาม.*3/.test(s)) return 'third_followup';
  if (/2nd|second|2.*follow|ติดตาม.*2/.test(s)) return 'second_followup';
  if (/1st|first|1.*follow|follow.*up|ติดตาม/.test(s)) return 'first_followup';
  if (/pending|รอ/.test(s)) return 'pending';
  if (/open|new|prospect|ใหม่/.test(s)) return 'open';
  return 'other';
}
const CLOSED_STAGES = new Set(['sold', 'rented']);
const DEAD_STAGES = new Set(['sold', 'rented', 'lost', 'cancelled', 'cancelled_holding']);

// stage ปัจจุบัน = ตัวท้ายสุดของ dealStages (ล่าสุด) ไม่งั้น fallback status
function currentStage(lead: { dealStages: string[]; status: string }): string {
  const last = lead.dealStages?.length ? lead.dealStages[lead.dealStages.length - 1] : null;
  if (last) return normStage(last);
  if (lead.status === 'closed') return 'sold';
  return 'no_stage';
}

@Injectable()
export class InsightsService {
  constructor(private prisma: PrismaService) {}

  private ownsLead(lead: { ownerIds: string[]; ownerName: string | null }, empId: string, empName: string): boolean {
    if (lead.ownerIds?.includes(empId)) return true;
    if (lead.ownerName && empName && lead.ownerName.toLowerCase().includes(empName.toLowerCase())) return true;
    return false;
  }

  // สรุปสถิติ seller ทุกคน (ตาราง Insights)
  async sellers(period?: string) {
    const { monthKey, monthKeyEnd, monthStart, monthEnd, todayEnd } = insightBounds(period);

    const [employees, leads, visitsMonth] = await Promise.all([
      this.prisma.employee.findMany({
        where: { isActive: true, position: { in: [...SELLING_POSITIONS] as never } },
        select: { id: true, name: true, code: true, position: true },
      }),
      this.prisma.customerLead.findMany({
        select: {
          id: true, ownerIds: true, ownerName: true, dealStages: true, status: true,
          dealValue: true, closedAt: true, nextFollowUpAt: true, createdAt: true, primaryType: true,
        },
      }),
      this.prisma.visitPlan.groupBy({
        by: ['employeeId'],
        // visits we made, keyed as a visit (2026-12-27, the Seller Report's rule)
        where: { planDate: { gte: monthKey, lt: monthKeyEnd }, ...physicalVisitWhere() },
        _count: { _all: true },
      }),
    ]);

    const visitMap = new Map(visitsMonth.map((v) => [v.employeeId, v._count._all]));
    return employees.map((e) => {
      const mine = leads.filter((l) => this.ownsLead(l, e.id, e.name));
      const byStage: Record<string, number> = {};
      let closed = 0, closedThisMonth = 0, activePipeline = 0, dealValueOpen = 0, todayActions = 0;
      for (const l of mine) {
        const st = currentStage(l);
        byStage[st] = (byStage[st] ?? 0) + 1;
        if (CLOSED_STAGES.has(st) || l.status === 'closed') {
          closed++;
          if (l.closedAt && l.closedAt >= monthStart && l.closedAt < monthEnd) closedThisMonth++;
        } else if (!DEAD_STAGES.has(st)) {
          activePipeline++;
          dealValueOpen += l.dealValue ?? 0;
          if (l.nextFollowUpAt && l.nextFollowUpAt < todayEnd) todayActions++;
        }
      }
      const newThisMonth = mine.filter((l) => l.createdAt >= monthStart && l.createdAt < monthEnd).length;
      return {
        employeeId: e.id, name: e.name, code: e.code, position: e.position,
        customers: mine.length, closed, closedThisMonth, activePipeline,
        dealValueOpen, byStage, visitsThisMonth: visitMap.get(e.id) ?? 0,
        newCustomersThisMonth: newThisMonth, todayActions,
      };
    }).sort((a, b) => b.closed - a.closed || b.customers - a.customers);
  }

  // รายละเอียด seller คนเดียว — งานวันนี้ + ตารางติดตาม + agency พาลูกค้า
  async seller(employeeId: string, period?: string, viewerId?: string) {
    const now = Date.now();
    const {
      monthKey, monthKeyEnd, monthStart, monthEnd, todayKey, tomorrowKey, todayStart, todayEnd, weekKey, weekStart,
    } = insightBounds(period);

    const emp = await this.prisma.employee.findUnique({
      where: { id: employeeId }, select: { id: true, name: true, code: true, position: true },
    });
    if (!emp) return null;

    const seenTasks = await seenBy(this.prisma, viewerId);
    const [leads, tasks, visitsToday, visitsWeek, visitsMonth] = await Promise.all([
      this.prisma.customerLead.findMany({
        select: {
          id: true, name: true, ownerIds: true, ownerName: true, dealStages: true, status: true,
          dealValue: true, closedAt: true, nextFollowUpAt: true, lastContactedAt: true,
          createdAt: true, agencyName: true, primaryType: true,
        },
      }),
      this.prisma.task.findMany({
        where: { ...onTaskWhere(employeeId), AND: [seenTasks], status: { in: ['pending', 'in_progress'] }, dueDate: { lt: tomorrowKey } },
        select: { id: true, title: true, tag: true, dueDate: true, status: true, carryCount: true, agency: { select: { name: true } } },
        orderBy: { dueDate: 'asc' }, take: 100,
      }),
      this.prisma.visitPlan.count({ where: { employeeId, planDate: { gte: todayKey, lt: tomorrowKey }, ...physicalVisitWhere() } }),
      this.prisma.visitPlan.count({ where: { employeeId, planDate: { gte: weekKey, lt: tomorrowKey }, ...physicalVisitWhere() } }),
      this.prisma.visitPlan.count({ where: { employeeId, planDate: { gte: monthKey, lt: monthKeyEnd }, ...physicalVisitWhere() } }),
    ]);

    const mine = leads.filter((l) => this.ownsLead(l, emp.id, emp.name));
    const byStage: Record<string, number> = {};
    let closed = 0, closedThisMonth = 0, activePipeline = 0, dealValueOpen = 0;
    const followUps: { leadId: string; name: string; stage: string; due: Date; overdue: boolean }[] = [];
    for (const l of mine) {
      const st = currentStage(l);
      byStage[st] = (byStage[st] ?? 0) + 1;
      if (CLOSED_STAGES.has(st) || l.status === 'closed') {
        closed++;
        if (l.closedAt && l.closedAt >= monthStart && l.closedAt < monthEnd) closedThisMonth++;
      } else if (!DEAD_STAGES.has(st)) {
        activePipeline++;
        dealValueOpen += l.dealValue ?? 0;
        if (l.nextFollowUpAt) {
          followUps.push({ leadId: l.id, name: l.name, stage: st, due: l.nextFollowUpAt, overdue: l.nextFollowUpAt < todayStart });
        }
      }
    }
    followUps.sort((a, b) => a.due.getTime() - b.due.getTime());

    // งานที่ต้องทำวันนี้: follow-up ครบกำหนด/เลยกำหนด + task ครบกำหนด + เยี่ยมที่วางแผนวันนี้
    const dueFollowUps = followUps.filter((f) => f.due < todayEnd);
    const todayActions = [
      ...dueFollowUps.map((f) => ({
        type: 'followup' as const, title: f.name, stage: f.stage,
        due: f.due, overdue: f.overdue,
      })),
      ...tasks.map((tk) => ({
        type: 'task' as const, title: tk.title, stage: tk.tag ?? 'task',
        agency: tk.agency?.name ?? null, due: tk.dueDate, overdue: isTaskOverdue(tk, todayKey), // task-overdue.rules.ts
      })),
    ].sort((a: any, b: any) => (a.due?.getTime() ?? 0) - (b.due?.getTime() ?? 0));

    // agency พาลูกค้ามา: ลูกค้าใหม่ที่ seller ถือ แยกช่วงเวลา วันนี้/สัปดาห์/เดือน
    const newToday = mine.filter((l) => l.createdAt >= todayStart && l.createdAt < todayEnd).length;
    const newWeek = mine.filter((l) => l.createdAt >= weekStart && l.createdAt < todayEnd).length;
    const newMonth = mine.filter((l) => l.createdAt >= monthStart && l.createdAt < monthEnd).length;

    // ตารางติดตาม 14 วันข้างหน้า จัดกลุ่มตามวัน
    const schedByDay = new Map<string, number>();
    for (const f of followUps) {
      if (f.due >= todayEnd && f.due <= new Date(now + 14 * DAY)) {
        const key = bangkokToday(f.due); // the Bangkok day the follow-up falls on
        schedByDay.set(key, (schedByDay.get(key) ?? 0) + 1);
      }
    }
    const followSchedule = [...schedByDay.entries()].map(([date, count]) => ({ date, count })).sort((a, b) => a.date.localeCompare(b.date));

    return {
      employee: emp,
      period: monthKey.toISOString().slice(0, 7),
      customers: mine.length, closed, closedThisMonth, activePipeline, dealValueOpen, byStage,
      visits: { today: visitsToday, thisWeek: visitsWeek, thisMonth: visitsMonth },
      newCustomers: { today: newToday, thisWeek: newWeek, thisMonth: newMonth },
      todayActions, followSchedule,
      overdueCount: dueFollowUps.filter((f) => f.overdue).length + tasks.filter((tk) => isTaskOverdue(tk, todayKey)).length,
    };
  }
}
