import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { VisitService } from './visit.service';
import { notifEnabled } from '../notification/notif-enabled.util';
import { CatchCron } from '../common/catch-cron';
import { FIELD_VISIT_POSITIONS } from '../common/positions';

/**
 * Compliance reminders (เฟส 3) — แจ้งเตือนเรื่อง "ยังไม่สร้างแผนวันนี้" และ "report ค้าง"
 * ส่ง in-app ให้เจ้าตัว/หัวหน้าteamเท่านั้น (ไม่ broadcast) ยิงตาม schedule
 *
 *  Rule 1 (09:00) Sales ยังไม่มีแผนวันนี้        → เตือน Sales
 *  Rule 4 (09:00) Sales มี report ค้าง            → เตือน Sales
 *  Rule 2 (10:00) ยังไม่มีแผน                      → แจ้ง Manager (ชื่อ Sales)
 *  Rule 3 (10:00) หลังแจ้ง Manager                 → แจ้ง Sales ว่าถูก escalate แล้ว
 *  Rule 5 (14:00) report ค้างเกิน SLA              → แจ้ง Manager ซ้ำ
 *
 * kill switch: env VISIT_COMPLIANCE_REMINDERS=off
 */
@Injectable()
export class ComplianceReminderService {
  private readonly logger = new Logger(ComplianceReminderService.name);
  private get enabled() { return process.env.VISIT_COMPLIANCE_REMINDERS !== 'off'; }

  constructor(
    private prisma: PrismaService,
    private notify: NotificationService,
    private visit: VisitService,
  ) {}

  private bkkTodayDate(): Date {
    const ymd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }); // YYYY-MM-DD
    return new Date(ymd);
  }

  private async activeSales() {
    return this.prisma.employee.findMany({
      where: { isActive: true, userId: { not: null }, position: { in: [...FIELD_VISIT_POSITIONS] as never } },
      select: { id: true, name: true, userId: true, teamId: true },
    });
  }

  /** userId ของผู้จัดการที่ควรรับเรื่องของ sales คนนี้ = role managers + หัวหน้าteam */
  private async managerUserIds(teamId: string | null): Promise<string[]> {
    const mgrs = await this.prisma.user.findMany({
      where: { role: { in: ['manager', 'super_admin', 'admin'] as never }, isActive: true },
      select: { id: true },
    });
    let leaderUserId: string | null = null;
    if (teamId) {
      const team = await this.prisma.team.findUnique({ where: { id: teamId }, select: { leaderId: true } }).catch(() => null);
      if (team?.leaderId) {
        const leader = await this.prisma.employee.findUnique({ where: { id: team.leaderId }, select: { userId: true } }).catch(() => null);
        leaderUserId = leader?.userId ?? null;
      }
    }
    return [...new Set([...mgrs.map((m) => m.id), leaderUserId].filter(Boolean) as string[])];
  }

  private async hasPlanToday(employeeId: string): Promise<boolean> {
    const c = await this.prisma.visitPlan.count({ where: { employeeId, planDate: this.bkkTodayDate() } });
    return c > 0;
  }

  // ── Rule 1 + Rule 4 (09:00) ──
  @Cron('0 9 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async morningSalesReminders() {
    if (!this.enabled) { this.logger.log('morningSalesReminders: skipped — VISIT_COMPLIANCE_REMINDERS=off'); return; }
    if (!(await notifEnabled(this.prisma, 'visit_no_plan'))) {
      this.logger.log("morningSalesReminders: skipped — the 'visit_no_plan' switch is off");
      return;
    }
    const sales = await this.activeSales();
    let noPlan = 0, pendingWarned = 0;
    for (const s of sales) {
      if (!(await this.hasPlanToday(s.id))) {
        await this.notify.createInApp(s.userId!, '📋 No plan created today', 'You have not created today\'s plan. Please create your visit plan.', 'compliance_no_plan', '/plans').catch(() => {});
        noPlan++;
      }
      const pending = await this.visit.pendingReports(s.id);
      if (pending.length) {
        await this.notify.createInApp(s.userId!, '⭐ Pending reports', `You have ${pending.length} pending report(s). Please complete them.`, 'compliance_pending_report', '/plans').catch(() => {});
        pendingWarned++;
      }
    }
    this.logger.log(`morning reminders: no-plan ${noPlan}, pending ${pendingWarned} / ${sales.length} sales`);
  }

  // ── Rule 2 + Rule 3 (10:00) ──
  @Cron('0 10 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async escalateNoPlan() {
    if (!this.enabled) { this.logger.log('escalateNoPlan: skipped — VISIT_COMPLIANCE_REMINDERS=off'); return; }
    if (!(await notifEnabled(this.prisma, 'visit_escalate'))) {
      this.logger.log("escalateNoPlan: skipped — the 'visit_escalate' switch is off");
      return;
    }
    const sales = await this.activeSales();
    let escalated = 0;
    for (const s of sales) {
      if (await this.hasPlanToday(s.id)) continue;
      const mgrIds = await this.managerUserIds(s.teamId);
      for (const mid of mgrIds) {
        await this.notify.createInApp(mid, '⚠️ Sales has no plan today', `${s.name} has not created today's plan.`, 'compliance_escalation', '/plans').catch(() => {});
      }
      // Rule 3 — บอก sales ว่าถูก escalate แล้ว
      await this.notify.createInApp(s.userId!, '📣 Escalated to management', "Management has been notified that today's plan has not been created.", 'compliance_escalation_notice', '/plans').catch(() => {});
      escalated++;
    }
    this.logger.log(`escalateNoPlan: ${escalated} sales escalated`);
  }

  // ── Rule 5 (14:00) — report ค้างเกิน SLA แจ้ง Manager ──
  @Cron('0 14 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async slaPendingReports() {
    if (!this.enabled) { this.logger.log('slaPendingReports: skipped — VISIT_COMPLIANCE_REMINDERS=off'); return; }
    if (!(await notifEnabled(this.prisma, 'visit_sla'))) {
      this.logger.log("slaPendingReports: skipped — the 'visit_sla' switch is off");
      return;
    }
    const sales = await this.activeSales();
    let alerted = 0;
    for (const s of sales) {
      const pending = await this.visit.pendingReports(s.id);
      if (!pending.length) continue;
      const mgrIds = await this.managerUserIds(s.teamId);
      for (const mid of mgrIds) {
        await this.notify.createInApp(mid, '🔴 Reports over SLA', `${s.name} still has ${pending.length} pending report(s).`, 'compliance_sla', '/plans').catch(() => {});
      }
      alerted++;
    }
    this.logger.log(`slaPendingReports: ${alerted} sales over SLA`);
  }

  /** Dry-run — คืนสิ่งที่ "จะ" แจ้งเตือน โดยไม่ส่งจริง (ใช้ทดสอบ/ตรวจสอบ) */
  async preview() {
    const sales = await this.activeSales();
    const rows = [];
    for (const s of sales) {
      const hasPlan = await this.hasPlanToday(s.id);
      const pending = await this.visit.pendingReports(s.id);
      const mgrIds = !hasPlan || pending.length ? await this.managerUserIds(s.teamId) : [];
      rows.push({
        sales: s.name, hasPlanToday: hasPlan, pendingReports: pending.length,
        wouldNotifySales: (!hasPlan ? ['Rule1 no-plan', 'Rule3 escalated-notice'] : []).concat(pending.length ? ['Rule4 pending-report'] : []),
        wouldNotifyManagers: (!hasPlan ? ['Rule2 no-plan'] : []).concat(pending.length ? ['Rule5 SLA'] : []),
        managerRecipients: mgrIds.length,
      });
    }
    return { enabled: this.enabled, totalSales: sales.length, rows };
  }
}
