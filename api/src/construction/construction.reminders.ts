import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { OutboxService } from '../notification-outbox/outbox.service';
import { constructionRef, constructionReminder, recipients } from '../notification-outbox/emit.rules';
import { describeError } from '../common/swallow';
import { CatchCron } from '../common/catch-cron';

const DAY = 86_400_000;

const TITLE = {
  construction_upcoming: 'Construction update coming up',
  construction_due: 'Construction update due today',
  construction_overdue: 'Construction update overdue',
} as const;

/**
 * Module 8 reminders for construction rounds (upcoming / due / overdue).
 * Runs twice a day; the outbox's (event, user, ref) index means each reminder reaches a
 * person once per round and due date, however many times the job runs. Moving a round's
 * due date starts a fresh set of reminders.
 */
@Injectable()
export class ConstructionReminders {
  private readonly logger = new Logger(ConstructionReminders.name);

  constructor(private prisma: PrismaService, private outbox: OutboxService) {}

  @Cron('10 8 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  morning() { return this.run(); }

  // after the default 17:00 deadline, so same-day overdue (remind-after 0) is caught
  @Cron('30 17 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  evening() { return this.run(); }

  async run(now = new Date()): Promise<number> {
    if (process.env.NOTIFICATION_OUTBOX_REMINDERS_DISABLED === 'true') return 0;
    let sent = 0;
    try {
      const rounds = await this.prisma.constructionRound.findMany({
        where: {
          reviewStatus: 'pending',
          // bounded window: nothing reminds about a round more than 60 days old or 31 days out
          dueDate: { gte: new Date(now.getTime() - 60 * DAY), lte: new Date(now.getTime() + 31 * DAY) },
        },
        include: { schedule: true },
      });
      const managers = await this.outbox.managerUserIds();
      for (const r of rounds) {
        const event = constructionReminder(r, r.schedule, now);
        if (!event) continue;
        const responsible = await this.outbox.userIdsForEmployees([r.schedule.responsibleId]);
        // overdue also goes to the approver (managers if none set)
        const extra = event === 'construction_overdue' ? (r.schedule.approverId ? [r.schedule.approverId] : managers) : [];
        const due = r.dueDate.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
        sent += await this.outbox.emit(event, recipients([...responsible, ...extra]), {
          refId: constructionRef(r.id, r.dueDate), link: '/construction',
          title: `${TITLE[event]}: ${r.schedule.project}`,
          body: `Round due ${due}, deadline ${r.schedule.deadlineTime}.`,
        });
      }
    } catch (e) {
      this.logger.warn(`construction reminders skipped: ${describeError(e, 120)}`);
    }
    return sent;
  }
}
