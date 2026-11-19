import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { notifEnabled } from './notif-enabled.util';
import { MessagingService } from './messaging.service';
import { LineService } from './line.service';
import { CatchCron } from '../common/catch-cron';
import { businessDayStart } from '../common/day-range';

const APP_URL = process.env.APP_URL ?? 'https://agency.chaithanin.com';

/**
 * Plan adherence escalation — Sales วางแผนแล้วไม่ทำตามแผน
 *   L1 17:00  → เตือน Sales
 *   L2 17:30  → พ้น grace period ยังไม่ทำ → escalate หา Manager/Team leader
 *   L3        → แจ้ง Sales ว่าผู้บริหารรับทราบแล้ว
 * ระบบไม่แก้แผนแทน Sales — แค่แจ้งเตือน และบันทึก NotificationLog ทุกครั้ง
 */
@Injectable()
export class PlanEscalationService {
  private readonly logger = new Logger(PlanEscalationService.name);

  constructor(
    private prisma: PrismaService,
    private messaging: MessagingService,
    private line: LineService,
    private config: ConfigService,
  ) {}

  private graceMinutes() {
    return Number(this.config.get('PLAN_GRACE_MINUTES') ?? 30);
  }

  /** ช่วงวันนี้ (Asia/Bangkok) */
  private todayRange() {
    const bkk = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
    return { start: new Date(`${bkk}T00:00:00.000Z`), end: new Date(`${bkk}T23:59:59.999Z`), day: bkk };
  }

  /** แผนที่ยังไม่ได้ทำ = ไม่ done/cancelled และยังไม่ check-in */
  private pendingWhere(start: Date, end: Date) {
    return {
      planDate: { gte: start, lte: end },
      status: { notIn: ['done', 'cancelled'] as never },
      checkin: { is: null },
    };
  }

  private async logNotif(params: {
    notifType: string; recipientId: string; role: string; body: string; status: 'sent' | 'failed';
  }) {
    await this.prisma.notificationLog.create({
      data: {
        notifType: params.notifType,
        channel: 'multi',
        recipientId: params.recipientId,
        role: params.role,
        messageBody: params.body,
        status: params.status,
        sentAt: params.status === 'sent' ? new Date() : null,
      },
    }).catch(() => {});
  }

  // ── L1: 17:00 เตือน Sales ─────────────────────────────────────────────
  /**
   * The scheduled entry points are separate from the methods themselves, because
   * `notification.controller` also calls these two by hand (a manual "run it now" endpoint).
   *
   * A cron must swallow and log — its next tick will try again, and a throw only reaches
   * @nestjs/schedule's blank `[Scheduler]` line. An API caller must get the opposite: the real
   * failure, not a silent 200. So `@CatchCron()` guards the cron's way in and the methods below it
   * keep throwing for the controller.
   */
  @Cron('0 17 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async remindersCron() {
    return this.runReminders();
  }

  @Cron('30 17 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async escalationsCron() {
    return this.runEscalations();
  }

  async runReminders() {
    if (!(await notifEnabled(this.prisma, 'plan_reminder'))) return;
    const { start, end } = this.todayRange();
    const plans = await this.prisma.visitPlan.findMany({
      where: { ...this.pendingWhere(start, end), reminderSentAt: null },
      include: { agency: { select: { name: true } }, employee: { select: { id: true, name: true } } },
    });
    if (!plans.length) return { reminded: 0 };

    // รวมตาม Sales — 1 ข้อความต่อคน
    const byEmp = new Map<string, { name: string; agencies: string[]; ids: string[] }>();
    for (const p of plans) {
      const k = p.employee.id;
      if (!byEmp.has(k)) byEmp.set(k, { name: p.employee.name, agencies: [], ids: [] });
      byEmp.get(k)!.agencies.push(p.agency?.name ?? '-');
      byEmp.get(k)!.ids.push(p.id);
    }

    for (const [empId, v] of byEmp) {
      const body = [
        `⏰ Reminder: You have not completed your planned activity for ${v.agencies.slice(0, 3).join(', ')}${v.agencies.length > 3 ? ` and ${v.agencies.length - 3} more` : ''}.`,
        'Please complete the activity or update the schedule.',
        `👉 ${APP_URL}/plans`,
      ].join('\n');
      const bubble = this.line.buildCard({
        title: '⏰ Plan Reminder',
        headerColor: '#F59E0B',
        heading: `Hi ${v.name}`,
        subheading: 'You have not completed your planned activity. Please complete it or update the schedule.',
        rows: [
          { label: '📋 Pending activities', value: `${v.ids.length} plan(s)`, color: '#F59E0B' },
          { label: '📅 Date', value: this.todayRange().day, color: '#374151' },
        ],
        listTitle: '🏢 Agencies:',
        list: v.agencies.slice(0, 5).map((a, i) => `${i + 1}. ${a}`),
        buttonLabel: '👉 Open My Plans',
        url: `${APP_URL}/plans`,
      });
      const r = await this.messaging.notifyEmployeeCard(empId, `Plan Reminder — ${v.name}`, bubble, body).catch(() => null);
      const ok = !!r && Object.values(r).some(Boolean);
      await this.logNotif({ notifType: 'plan_reminder', recipientId: empId, role: 'sales', body, status: ok ? 'sent' : 'failed' });
      await this.prisma.visitPlan.updateMany({ where: { id: { in: v.ids } }, data: { reminderSentAt: new Date() } });
      this.logger.log(`L1 reminder → ${v.name}: ${v.ids.length} plan(s)`);
    }
    return { reminded: byEmp.size, plans: plans.length };
  }

  // ── L2 + L3: 17:30 พ้น grace → แจ้ง Manager แล้วบอก Sales ────────────────
  async runEscalations() {
    if (!(await notifEnabled(this.prisma, 'plan_escalation'))) return;
    const { start, end } = this.todayRange();
    const cutoff = new Date(Date.now() - this.graceMinutes() * 60000);
    const plans = await this.prisma.visitPlan.findMany({
      where: {
        ...this.pendingWhere(start, end),
        reminderSentAt: { not: null, lte: cutoff },
        escalatedAt: null,
      },
      include: { agency: { select: { name: true } }, employee: { select: { id: true, name: true, teamId: true } } },
    });
    if (!plans.length) return { escalated: 0 };

    // ผู้รับ escalation: manager/admin + หัวหน้าทีมของ sales คนนั้น
    const mgrUsers = await this.prisma.user.findMany({
      where: { role: { in: ['admin', 'super_admin', 'manager'] as never }, isActive: true },
      select: { employee: { select: { id: true } } },
    });
    const mgrEmpIds = mgrUsers.map((u) => u.employee?.id).filter(Boolean) as string[];

    const byEmp = new Map<string, { name: string; teamId: string | null; agencies: string[]; ids: string[] }>();
    for (const p of plans) {
      const k = p.employee.id;
      if (!byEmp.has(k)) byEmp.set(k, { name: p.employee.name, teamId: p.employee.teamId ?? null, agencies: [], ids: [] });
      byEmp.get(k)!.agencies.push(p.agency?.name ?? '-');
      byEmp.get(k)!.ids.push(p.id);
    }

    let escalated = 0;
    for (const [empId, v] of byEmp) {
      // team leader ของ sales คนนี้
      const team = v.teamId
        ? await this.prisma.team.findUnique({ where: { id: v.teamId }, select: { leaderId: true } }).catch(() => null)
        : null;
      const recipients = [...new Set([...mgrEmpIds, team?.leaderId].filter(Boolean) as string[])].filter((id) => id !== empId);

      const body = [
        `🚨 Escalation Alert: Sales ${v.name} has not completed the scheduled visit/call for ${v.agencies.slice(0, 3).join(', ')}${v.agencies.length > 3 ? ` and ${v.agencies.length - 3} more` : ''}.`,
        'The activity is now overdue.',
        `👉 ${APP_URL}/reports`,
      ].join('\n');

      const escBubble = this.line.buildCard({
        title: '🚨 Escalation Alert',
        headerColor: '#EF4444',
        heading: `Sales: ${v.name}`,
        subheading: 'Has not completed the scheduled visit/call. The activity is now overdue.',
        rows: [
          { label: '⏳ Overdue activities', value: `${v.ids.length} plan(s)`, color: '#EF4444' },
          { label: '📅 Date', value: this.todayRange().day, color: '#374151' },
          { label: '⏱️ Grace period', value: `${this.graceMinutes()} min`, color: '#6B7280' },
        ],
        listTitle: '🏢 Agencies:',
        list: v.agencies.slice(0, 5).map((a, i) => `${i + 1}. ${a}`),
        buttonLabel: '👉 Open Report',
        url: `${APP_URL}/reports`,
      });
      for (const rid of recipients) {
        const r = await this.messaging.notifyEmployeeCard(rid, `Escalation — ${v.name}`, escBubble, body).catch(() => null);
        const ok = !!r && Object.values(r).some(Boolean);
        await this.logNotif({ notifType: 'plan_escalation', recipientId: rid, role: 'manager', body, status: ok ? 'sent' : 'failed' });
      }

      // L3 — บอก Sales ว่าผู้บริหารรับทราบแล้ว
      const notice = [
        '📣 Management has been notified that this activity has not been completed according to the plan.',
        `Agency: ${v.agencies.slice(0, 3).join(', ')}`,
        `👉 ${APP_URL}/plans`,
      ].join('\n');
      const noticeBubble = this.line.buildCard({
        title: '📣 Management Notified',
        headerColor: '#7C3AED',
        heading: `Hi ${v.name}`,
        subheading: 'Management has been notified that this activity has not been completed according to the plan.',
        rows: [
          { label: '⏳ Overdue activities', value: `${v.ids.length} plan(s)`, color: '#EF4444' },
          { label: '📅 Date', value: this.todayRange().day, color: '#374151' },
        ],
        listTitle: '🏢 Agencies:',
        list: v.agencies.slice(0, 5).map((a, i) => `${i + 1}. ${a}`),
        buttonLabel: '👉 Open My Plans',
        url: `${APP_URL}/plans`,
      });
      const r3 = await this.messaging.notifyEmployeeCard(empId, 'Management Notified', noticeBubble, notice).catch(() => null);
      const ok3 = !!r3 && Object.values(r3).some(Boolean);
      await this.logNotif({ notifType: 'plan_escalation_notice', recipientId: empId, role: 'sales', body: notice, status: ok3 ? 'sent' : 'failed' });

      await this.prisma.visitPlan.updateMany({
        where: { id: { in: v.ids } },
        data: { escalatedAt: new Date(), escalationNotifiedAt: new Date() },
      });
      escalated += v.ids.length;
      this.logger.log(`L2/L3 escalation → ${v.name}: ${v.ids.length} plan(s) → ${recipients.length} manager(s)`);
    }
    return { escalated, sales: byEmp.size };
  }

  /** รายงานผู้จัดการ: กิจกรรมที่ไม่เป็นไปตามแผน + ประวัติแจ้งเตือน */
  async adherenceReport(from?: string, to?: string) {
    const start = from ? new Date(from) : this.todayRange().start;
    const end = to ? new Date(`${to}T23:59:59.999Z`) : this.todayRange().end;

    const plans = await this.prisma.visitPlan.findMany({
      where: { planDate: { gte: start, lte: end } },
      include: {
        agency: { select: { name: true, code: true } },
        employee: { select: { id: true, name: true } },
        checkin: { select: { checkinAt: true } },
      },
      orderBy: { planDate: 'desc' },
      take: 500,
    });

    const rows = plans.map((p) => ({
      id: p.id,
      planDate: p.planDate,
      agency: p.agency?.name ?? '',
      agencyCode: p.agency?.code ?? '',
      sales: p.employee?.name ?? '',
      salesId: p.employee?.id,
      status: p.status,
      // 🟢 on_schedule | 🟡 reminder_sent | 🔴 escalated | 🔵 rescheduled | ✅ completed
      indicator:
        p.status === 'done' ? 'completed'
          : p.rescheduledTo ? 'rescheduled'
            : p.escalatedAt ? 'escalated'
              : p.reminderSentAt ? 'reminder_sent'
                : 'on_schedule',
      checkinAt: p.checkin?.checkinAt ?? null,
      reminderSentAt: p.reminderSentAt,
      escalatedAt: p.escalatedAt,
      escalationNotifiedAt: p.escalationNotifiedAt,
    }));

    const salesIds = [...new Set(rows.map((r) => r.salesId).filter(Boolean) as string[])];
    const notifications = salesIds.length
      ? await this.prisma.notificationLog.findMany({
          where: {
            notifType: { in: ['plan_reminder', 'plan_escalation', 'plan_escalation_notice'] },
            // `createdAt` is a timestamp; `start`/`end` are the `planDate` keys above, so the same days
            // are re-read as the instants they span in Bangkok (owner, 2026-11-19).
            createdAt: { gte: businessDayStart(start), lt: businessDayStart(new Date(end.getTime() + 1)) },
          },
          orderBy: { createdAt: 'desc' },
          take: 500,
        }).catch(() => [])
      : [];

    const summary = rows.reduce((acc: Record<string, number>, r) => {
      acc[r.indicator] = (acc[r.indicator] ?? 0) + 1;
      return acc;
    }, {});

    return { from: start, to: end, summary, rows, notifications };
  }
}
