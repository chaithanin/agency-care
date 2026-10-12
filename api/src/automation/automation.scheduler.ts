import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { WorkflowService } from './automation.service';
import { CatchCron } from '../common/catch-cron';
import { tallyByAssignee } from './task-reminders.rules';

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

  private day(offset = 0) { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + offset); return d; }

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
    const leads = await this.prisma.customerLead.findMany({ where: { status: 'active', nextFollowUpAt: { gte: this.day(0), lt: this.day(1) } }, select: { ownerIds: true }, take: 3000 });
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
    const leads = await this.prisma.customerLead.findMany({ where: { status: 'active', nextFollowUpAt: { gte: this.day(1), lt: this.day(2) } }, select: { ownerIds: true }, take: 3000 });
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

  // WF6/WF13 · 09:00 — overdue follow-up escalation (fires once per threshold day: 1/3/5/7)
  @Cron('0 9 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async escalateOverdue() {
    if (!this.enabled || !(await this.gate.isOn('followup_escalation'))) return;
    const overdue = await this.prisma.customerLead.findMany({
      where: { status: 'active', nextFollowUpAt: { lt: this.day(0) } },
      select: { id: true, name: true, ownerIds: true, nextFollowUpAt: true }, take: 3000,
    });
    if (!overdue.length) return;
    const ownerUser = await this.empToUser(overdue.flatMap((l) => l.ownerIds ?? []));
    const mgrs = await this.prisma.user.findMany({ where: { role: { in: ['manager', 'super_admin', 'admin'] as never }, isActive: true }, select: { id: true } });
    let escalated = 0;
    for (const l of overdue) {
      const days = Math.floor((this.day(0).getTime() - new Date(l.nextFollowUpAt as Date).getTime()) / 86400000);
      const uid = ownerUser.get(l.ownerIds?.[0] ?? '');
      if ((days === 1 || days === 3) && uid) {
        await this.notify.createInApp(uid, `⚠️ Follow-up overdue ${days} day(s)`, l.name, 'followup_overdue', `/customers/${l.id}`).catch(() => {});
        escalated++;
      } else if (days === 5) {
        for (const m of mgrs) await this.notify.createInApp(m.id, '⚠️ Follow-up overdue 5 days', l.name, 'followup_overdue_mgr', `/customers/${l.id}`).catch(() => {});
        escalated++;
      } else if (days === 7) {
        // WF6 — no response 7 days → needs manager review (timeline once + notify managers)
        await this.wf.addTimeline('lead', l.id, 'status_changed', 'No response 7 days — needs manager review');
        for (const m of mgrs) await this.notify.createInApp(m.id, '🔴 Needs review — no response 7 days', l.name, 'need_review', `/customers/${l.id}`).catch(() => {});
        escalated++;
      }
    }
    this.logger.log(`escalateOverdue: ${overdue.length} overdue, ${escalated} escalations sent`);
  }
}
