import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { OutboxService } from '../notification-outbox/outbox.service';
import { CatchCron } from '../common/catch-cron';
import { bangkokToday } from '../common/day-range';
import { HoldingService } from './holding.service';
import { daysRemaining, isLive } from './holding.rules';
import { escalationReason, isComplete, recurringDays, shouldWarnExpiry } from './follow-up.rules';
import { reviewOverdueDays } from './refund.rules';

/**
 * Holding reminders (spec sections 5, 6 and 13), phase 3.
 *
 * ── What runs, and why only twice a day ─────────────────────────────────────
 *
 * Morning: create today's recurring follow-up where one is due, tell each seller what is waiting,
 * warn on holdings close to their deadline, and mark the ones that have run out. Evening: chase
 * what is still not recorded and escalate to a manager.
 *
 * Twice, not hourly: every message here is about a day, not a minute, and an hourly job that sends
 * nothing 22 times is 22 chances to send something twice.
 *
 * ── How a duplicate is prevented ────────────────────────────────────────────
 *
 * Three different ways, because this is the spec's own worry:
 *   · the unique index on (holding, kind, due day) refuses a second row for the same day;
 *   · `shouldCreateRecurring` yields to a closing follow-up on the same day, and to an open
 *     recurring one;
 *   · each message's `refId` carries the day, so the outbox drops a repeat even if the job runs
 *     twice - which it does whenever an instance restarts.
 *
 * The kill switch is the same env var the other reminder jobs use, so one setting silences them all.
 */
@Injectable()
export class HoldingReminders {
  private readonly logger = new Logger(HoldingReminders.name);

  constructor(
    private prisma: PrismaService,
    private outbox: OutboxService,
    private holdings: HoldingService,
  ) {}

  @Cron('20 8 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  morning() { return this.runMorning(); }

  @Cron('0 17 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  evening() { return this.runEvening(); }

  private disabled(): boolean {
    return process.env.NOTIFICATION_OUTBOX_REMINDERS_DISABLED === 'true';
  }

  /** Every live holding, with its follow-ups — the one query both runs start from. */
  private liveHoldings(now: Date) {
    return this.prisma.holdingUnit.findMany({
      where: { status: 'active' },
      include: { followUps: { orderBy: { dueDay: 'asc' } } },
    }).then((rows) => rows.filter((r) => isLive(r.status, r.expiresAt, now)));
  }

  async runMorning(now = new Date()): Promise<number> {
    if (this.disabled()) return 0;
    const today = bangkokToday(now);
    let sent = 0;
    const rows = await this.liveHoldings(now);

    for (const h of rows) {
      const startDay = h.startDate.toISOString().slice(0, 10);
      // A recurring follow-up only on a day the schedule actually names, so the job cannot invent
      // one on a closing day or on an off day.
      if (recurringDays(startDay, h.holdDays).includes(today)) {
        await this.holdings.ensureRecurringFollowUp(h.id, today, now).catch(() => null);
      }

      const due = h.followUps.filter(
        (f) => f.dueDay.toISOString().slice(0, 10) === today && !isComplete({ kind: f.kind as never, dueDay: today, result: f.result }),
      );
      for (const f of due) {
        const to = await this.outbox.userIdsForEmployees([f.sellerId ?? h.sellerId]);
        sent += await this.outbox.emit('holding_followup_due', to, {
          refId: `holding-fu-due:${f.id}:${today}`,
          link: '/holdings',
          title: `Follow up ${h.buyerName} today`,
          body: `${h.holdingNo} · ${h.project} ${h.room}\nRecord what happens — the follow-up is not complete until you do.`,
        });
      }

      const left = daysRemaining(h.expiresAt, now);
      if (shouldWarnExpiry(left)) {
        const to = await this.outbox.userIdsForEmployees([h.sellerId, h.closerId, h.managerId]);
        sent += await this.outbox.emit('holding_expiring', to, {
          refId: `holding-expiring:${h.id}:${left}`,
          link: '/holdings',
          title: left === 0 ? `${h.holdingNo} expires today` : `${h.holdingNo} expires in ${left} day${left === 1 ? '' : 's'}`,
          body: `${h.project} ${h.room} · ${h.buyerName}`,
        });
      }
    }

    // Holdings that have run out: the stored status is written here, which is what lets the list
    // stop having to say "stored active, actually expired".
    const ran = await this.prisma.holdingUnit.findMany({
      where: { status: 'active', expiresAt: { lte: now } },
      select: { id: true, holdingNo: true, project: true, room: true, buyerName: true, sellerId: true, closerId: true, managerId: true },
    });
    for (const h of ran) {
      await this.prisma.holdingUnit.update({ where: { id: h.id }, data: { status: 'expired', finalDecisionAt: now } }).catch(() => undefined);
      const to = await this.outbox.userIdsForEmployees([h.sellerId, h.closerId, h.managerId]);
      sent += await this.outbox.emit('holding_expired', to, {
        refId: `holding-expired:${h.id}`,
        link: '/holdings',
        title: `${h.holdingNo} has expired`,
        body: `${h.project} ${h.room} · ${h.buyerName}`,
      });
    }

    this.logger.log(`holding morning: ${rows.length} live, ${ran.length} expired, ${sent} notified`);
    return sent;
  }

  async runEvening(now = new Date()): Promise<number> {
    if (this.disabled()) return 0;
    const today = bangkokToday(now);
    let sent = 0;

    const overdue = await this.holdings.overdueFollowUps(today);
    for (const f of overdue) {
      const h = f.holding;
      const to = await this.outbox.userIdsForEmployees([f.sellerId ?? h.sellerId, h.managerId]);
      sent += await this.outbox.emit('holding_followup_overdue', to, {
        refId: `holding-fu-overdue:${f.id}:${today}`,
        link: '/holdings',
        title: `Follow-up not recorded: ${h.holdingNo}`,
        body: `${h.project} ${h.room} · ${h.buyerName}\nDue ${f.dueDay.toISOString().slice(0, 10)} and still no outcome.`,
      });
    }

    // Escalation is a manager's problem, so it goes to the manager rather than nagging the seller
    // a third time.
    const rows = await this.liveHoldings(now);
    for (const h of rows) {
      const followUps = h.followUps.map((f) => ({
        kind: f.kind as 'closing' | 'recurring',
        dueDay: f.dueDay.toISOString().slice(0, 10),
        result: f.result,
      }));
      const latest = [...h.followUps].reverse().find((f) => f.probability !== null)?.probability ?? null;
      const reason = escalationReason({ followUps, today, latestProbability: latest });
      if (!reason) continue;
      const to = await this.outbox.userIdsForEmployees([h.managerId, h.closerId]);
      sent += await this.outbox.emit('holding_escalation', to, {
        refId: `holding-escalate:${h.id}:${today}`,
        link: '/holdings',
        title: `${h.holdingNo} needs attention`,
        body: `${h.project} ${h.room} · ${h.buyerName}\n${reason}`,
      });
    }

    // A refund request nobody has decided on. The spec asks for "refund decision pending" to be
    // notified; with no limit it becomes wallpaper, so it starts after three days and names the
    // number of days, which is the fact that matters to the customer waiting for their money.
    const waiting = await this.prisma.holdingRefund.findMany({
      where: { status: { in: ['requested', 'under_review'] } },
      include: { holding: true },
    });
    for (const r of waiting) {
      const days = reviewOverdueDays(r.requestedAt, now);
      if (days === null) continue;
      const to = await this.outbox.userIdsForEmployees([r.holding.managerId]);
      sent += await this.outbox.emit('holding_refund_overdue_review', to, {
        refId: `holding-refund-waiting:${r.id}:${today}`,
        link: '/holdings',
        title: `Refund undecided for ${days} days: ${r.holding.holdingNo}`,
        body: `${r.holding.project} ${r.holding.room} · ${r.holding.buyerName}`
          + (r.refundableAtRequest ? '\nThis holding is REFUNDABLE by its terms.' : ''),
      });
    }

    this.logger.log(`holding evening: ${overdue.length} overdue, ${waiting.length} refunds waiting, ${sent} notified`);
    return sent;
  }
}
