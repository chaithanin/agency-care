import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from './payments.service';
import { NotificationService } from '../notification/notification.service';
import { notifEnabled } from '../notification/notif-enabled.util';
import { fmtDate, taskLink } from '../notification/notify-templates';
import {
  REMINDER_LABEL,
  ReminderKind,
  addDays,
  bangkokToday,
  fmtMoney,
  netPaid,
  reminderDueToday,
  round2,
} from './payment.rules';
import { CatchCron } from '../common/catch-cron';

/**
 * Payment reminders — 7 days before, 3 days before, on the due date, and one day overdue.
 *
 * They are rows in the existing `tasks` table, not a board of their own: a task already carries the
 * deal, the assignees, the due date and the follow-up flow, which is why the old Follow-up Board can
 * go without losing anything.
 *
 * A reminder must never fire twice. The guarantee is the unique key on
 * (schedule_id, kind, remind_on) in `deal_payment_reminders` — insert first, and only create the task
 * if the insert won. A check in code would not survive two instances, a restart, or a manual re-run.
 *
 * Kill switch: PAYMENT_REMINDERS_DISABLED=true.
 */
@Injectable()
export class PaymentsScheduler {
  private readonly logger = new Logger(PaymentsScheduler.name);

  constructor(
    private prisma: PrismaService,
    private payments: PaymentsService,
    private notify: NotificationService,
  ) {}

  @Cron('30 7 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async dailyPaymentReminders() {
    if (process.env.PAYMENT_REMINDERS_DISABLED === 'true') return;
    if (!(await notifEnabled(this.prisma, 'payment_reminder'))) return;
    await this.run();
  }

  /** Split out so it can be run once by hand (or from a test) without waiting for 07:30. */
  async run(today: Date = bangkokToday()): Promise<{ created: number; skipped: number }> {
    // the four reminder days span due dates from tomorrow-ish back to yesterday
    const rows = await this.payments.rowsForReminders(addDays(today, -1), addDays(today, 7));
    let created = 0;
    let skipped = 0;

    for (const row of rows) {
      const due = reminderDueToday(row, today);
      if (!due) continue;
      const outstanding = round2(Math.max(row.amount - netPaid(row.transactions), 0));
      if (outstanding <= 0) continue;

      const assignee = await this.assigneeFor(row.bookingId);
      if (!assignee) {
        // no staff member to give it to — leave the reminder unclaimed so it can still fire later
        skipped++;
        this.logger.warn(`Payment reminder ${due.kind} skipped: deal ${row.bookingId} has no linked employee`);
        continue;
      }

      // WIN THE ROW FIRST. If another instance already has it, this throws and we move on.
      const claimed = await this.prisma.dealPaymentReminder.create({
        data: { scheduleId: row.id, bookingId: row.bookingId, kind: due.kind, remindOn: due.remindOn },
      }).catch(() => null);
      if (!claimed) continue;

      const deal = await this.prisma.booking.findUnique({
        where: { id: row.bookingId },
        select: { bookingNo: true, dealName: true, customerName: true },
      });
      const kind = due.kind as ReminderKind;
      const who = deal?.customerName ?? deal?.dealName ?? deal?.bookingNo ?? 'this deal';
      const title = `Follow up payment: ${row.label} — ${who}`;
      const description = [
        `${row.label} is ${REMINDER_LABEL[kind]}.`,
        `Outstanding: ${fmtMoney(outstanding)}`,
        `Due: ${fmtDate(row.dueDate)}`,
        deal?.bookingNo ? `Deal: ${deal.bookingNo}` : null,
      ].filter(Boolean).join('\n');

      const task = await this.prisma.task.create({
        data: {
          title,
          description,
          assignedToId: assignee.employeeId,
          assigneeIds: [assignee.employeeId],
          dueDate: row.dueDate,
          priority: (kind === 'overdue1' ? 'high' : 'medium') as never,
          status: 'pending' as never,
          type: 'auto' as never,
          tag: 'payment',
          dealId: row.bookingId,
          customerName: deal?.customerName ?? null,
        },
      }).catch((err) => {
        this.logger.error(`Payment reminder task failed for deal ${row.bookingId}: ${err?.message ?? err}`);
        return null;
      });

      if (task) {
        await this.prisma.dealPaymentReminder.update({ where: { id: claimed.id }, data: { taskId: task.id } }).catch(() => {});
        if (assignee.userId) {
          await this.notify.createInApp(
            assignee.userId,
            `💰 Payment ${REMINDER_LABEL[kind]}`,
            description,
            'task_assigned',
            taskLink(task.id),
          ).catch(() => {});
        }
        created++;
      }
    }

    if (created || skipped) this.logger.log(`Payment reminders: ${created} raised, ${skipped} skipped`);
    return { created, skipped };
  }

  /** The deal's salesperson, then its closer, then whoever created it — as an Employee, which tasks need. */
  private async assigneeFor(dealId: string): Promise<{ employeeId: string; userId: string | null } | null> {
    const deal = await this.prisma.booking.findUnique({
      where: { id: dealId },
      select: { saleId: true, closerId: true, createdById: true },
    });
    if (!deal) return null;
    for (const userId of [deal.saleId, deal.closerId, deal.createdById]) {
      if (!userId) continue;
      const emp = await this.prisma.employee.findFirst({ where: { userId }, select: { id: true, userId: true } });
      if (emp) return { employeeId: emp.id, userId: emp.userId };
    }
    return null;
  }
}
