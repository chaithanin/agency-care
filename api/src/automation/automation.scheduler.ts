import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { WorkflowService } from './automation.service';
import { CatchCron } from '../common/catch-cron';
import { businessDay, businessDayStart } from '../common/day-range';
import { tallyByAssignee } from './task-reminders.rules';
import { alreadyEscalatedLevel, daysOverdue, describeOverdue, nextEscalation } from './followup-escalation.rules';

/**
 * Time-based workflows (WF5 reminders + WF6/WF13 escalation).
 * ใช้ in-app notification (bell + web push ถ้า subscribe) — ไม่ยิง LINE/email
 * ปิดได้ด้วย env WORKFLOW_AUTOMATION_DISABLED=true
 */
@Injectable()
export class WorkflowScheduler {
  private readonly logger = new Logger('WorkflowScheduler');
  private readonly enabled = process.env.WORKFLOW_AUTOMATION_DISABLED !== 'true';
  constructor(
    private prisma: PrismaService,
    private notify: NotificationService,
    private wf: WorkflowService,
    private gate: NotificationGate,
  ) {}

  /**
   * Bangkok days (owner, 2026-11-19). `day()` is the date KEY, for `@db.Date` columns like a task's
   * `dueDate`; `dayStart()` is the instant that day begins in Bangkok, for the `nextFollowUpAt`
   * timestamp. These crons run in Bangkok daytime, when the UTC date and the Thai date agree, so the
   * keys do not move; what moves is the 07:00 edge a timestamp range used to have.
   */
  private day(offset = 0) { return new Date(businessDay().dateKey.getTime() + offset * 86_400_000); }
  private dayStart(offset = 0) { return businessDayStart(this.day(offset)); }

  private async empToUser(empIds: string[]) {
    const ids = [...new Set(empIds.filter(Boolean))];
    if (!ids.length) return new Map<string, string>();
    const emps = await this.prisma.employee.findMany({ where: { id: { in: ids }, userId: { not: null } }, select: { id: true, userId: true } });
    return new Map(emps.map((e) => [e.id, e.userId as string]));
  }

  private async notifyEmp(items: { empId: string; n: number }[], msg: (n: number) => [string, string], link: string) {
    const map = await this.empToUser(items.map((i) => i.empId));
    for (const it of items) {
      const uid = map.get(it.empId);
      if (!uid) continue;
      const [title, body] = msg(it.n);
      await this.notify.createInApp(uid, title, body, 'reminder', link).catch(() => {});
    }
  }

  private async notifyByOwner(leads: { ownerIds: string[] }[], msg: (n: number) => [string, string], link: string) {
    const byOwner = new Map<string, number>();
    for (const l of leads) { const o = l.ownerIds?.[0]; if (o) byOwner.set(o, (byOwner.get(o) ?? 0) + 1); }
    await this.notifyEmp([...byOwner].map(([empId, n]) => ({ empId, n })), msg, link);
  }

  // WF5 · 08:00 — today's follow-ups
  @Cron('0 8 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async remind0800() {
    if (!this.enabled || !(await this.gate.isOn('followup_reminders'))) return;
    const leads = await this.prisma.customerLead.findMany({ where: { status: 'active', nextFollowUpAt: { gte: this.dayStart(0), lt: this.dayStart(1) } }, select: { ownerIds: true }, take: 3000 });
    await this.notifyByOwner(leads, (n) => ['🌅 Today\'s follow-ups', `${n} customer(s) to follow up today`], '/customers');
  }

  // WF5 · 13:00 — pending tasks
  @Cron('0 13 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async remind1300() {
    if (!this.enabled || !(await this.gate.isOn('followup_reminders'))) return;
    // FR08 — co-assignees are reminded too, not only the primary. groupBy cannot group by an
    // array column, so the tasks are read and tallied. See task-reminders.rules.ts.
    const rows = await this.prisma.task.findMany({
      where: { status: { in: ['pending', 'in_progress'] as never }, dueDate: { lte: this.day(0) } },
      select: { assignedToId: true, assigneeIds: true }, take: 5000,
    });
    await this.notifyEmp(tallyByAssignee(rows), (n) => ['📋 Pending tasks', `You have ${n} pending task(s)`], '/management/my-tasks');
  }

  // WF5 · 16:00 — upcoming follow-up (tomorrow)
  @Cron('0 16 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async remind1600() {
    if (!this.enabled || !(await this.gate.isOn('followup_reminders'))) return;
    const leads = await this.prisma.customerLead.findMany({ where: { status: 'active', nextFollowUpAt: { gte: this.dayStart(1), lt: this.dayStart(2) } }, select: { ownerIds: true }, take: 3000 });
    await this.notifyByOwner(leads, (n) => ['📅 Follow-ups tomorrow', `${n} customer(s) scheduled tomorrow`], '/customers');
  }

  // WF5 · 18:00 — incomplete tasks today
  @Cron('0 18 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async remind1800() {
    if (!this.enabled || !(await this.gate.isOn('followup_reminders'))) return;
    // FR08 — same as 13:00: everyone responsible, not only the primary assignee.
    const rows = await this.prisma.task.findMany({
      where: { status: { in: ['pending', 'in_progress'] as never }, dueDate: { gte: this.day(0), lt: this.day(1) } },
      select: { assignedToId: true, assigneeIds: true }, take: 5000,
    });
    await this.notifyEmp(tallyByAssignee(rows), (n) => ['🌙 Incomplete tasks today', `${n} task(s) still open today`], '/management/my-tasks');
  }

  // WF6/WF13 · 09:00 — overdue follow-up escalation, once per threshold REACHED (1/3/5/7).
  //
  // It used to test `days === 1 / 3 / 5 / 7`, so a lead overdue by two days, or nine, or four
  // hundred, matched nothing and was escalated never. Fourteen consecutive mornings in the logs:
  // "1272 overdue, 0 escalations sent". See followup-escalation.rules.ts.
  @Cron('0 9 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async escalateOverdue() {
    if (!this.enabled || !(await this.gate.isOn('followup_escalation'))) return;
    const today = this.day(0);
    const overdue = await this.prisma.customerLead.findMany({
      // Overdue = before today began in Bangkok. `today` (the key) stays the yardstick for the day
      // count, which is calendar arithmetic against follow-ups that are often stored as dates.
      where: { status: 'active', nextFollowUpAt: { lt: this.dayStart(0) } },
      select: {
        id: true, name: true, ownerIds: true, nextFollowUpAt: true,
        followupEscalatedDays: true, followupEscalatedFor: true,
      },
      take: 3000,
    });
    if (!overdue.length) return;
    const ownerUser = await this.empToUser(overdue.flatMap((l) => l.ownerIds ?? []));
    const mgrs = await this.prisma.user.findMany({ where: { role: { in: ['manager', 'super_admin', 'admin'] as never }, isActive: true }, select: { id: true } });
    const daysList: number[] = [];
    let escalated = 0;
    let quiet = 0;
    let undeliverable = 0;
    for (const l of overdue) {
      const days = daysOverdue(new Date(l.nextFollowUpAt as Date), today);
      daysList.push(days);
      const level = nextEscalation(days, alreadyEscalatedLevel(l));
      // Already escalated at this threshold, or not yet at one. Not an error — the usual case.
      if (level === null) { quiet++; continue; }

      // Nobody to tell. The level is deliberately NOT recorded, so the lead escalates as soon as
      // the account exists instead of being marked done and going quiet for good.
      const uid = ownerUser.get(l.ownerIds?.[0] ?? '');
      const recipientMissing = level <= 3 ? !uid : !mgrs.length;
      if (recipientMissing) { undeliverable++; continue; }

      if (level <= 3) {
        await this.notify.createInApp(uid as string, `⚠️ Follow-up overdue ${level} day(s)`, l.name, 'followup_overdue', `/customers/${l.id}`).catch(() => {});
      } else if (level === 5) {
        for (const m of mgrs) await this.notify.createInApp(m.id, '⚠️ Follow-up overdue 5 days', l.name, 'followup_overdue_mgr', `/customers/${l.id}`).catch(() => {});
      } else {
        // WF6 — no response 7 days → needs manager review (timeline once + notify managers)
        await this.wf.addTimeline('lead', l.id, 'status_changed', 'No response 7 days — needs manager review');
        for (const m of mgrs) await this.notify.createInApp(m.id, '🔴 Needs review — no response 7 days', l.name, 'need_review', `/customers/${l.id}`).catch(() => {});
      }
      // Written only after something was actually sent, so a failed run repeats rather than
      // silently consuming the lead's one escalation.
      await this.prisma.customerLead.update({
        where: { id: l.id },
        // The date is stored with the level: when the follow-up is rescheduled this no longer
        // matches and the lead starts again at one day, with no writer having to clear anything.
        data: { followupEscalatedDays: level, followupEscalatedFor: l.nextFollowUpAt },
      }).catch(() => {});
      escalated++;
    }
    // The distribution, because "0 escalations sent" on its own took fourteen days to notice and
    // could not be explained from the log alone.
    this.logger.log(
      `escalateOverdue: ${overdue.length} overdue (${describeOverdue(daysList)}), ${escalated} escalated, `
      + `${quiet} already escalated or not yet due, ${undeliverable} with nobody to notify`,
    );
  }
}
