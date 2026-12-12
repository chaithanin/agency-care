import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { CatchCron } from '../common/catch-cron';
import { businessDay, businessDayStart, parseDayUTC } from '../common/day-range';
import { timeOfCron } from '../notification-gate/notify-time';
import { DAILY_KEY, DEFAULT_TIME, dueToSend, sellerDayText, sellerDays } from './follow-up-daily.rules';
import { PLAN_DAYS, shiftDay } from './online-follow-up.rules';
import { recentPlans } from './online-follow-up.plans';

/**
 * The seller's daily follow-up list (follow-up-daily.rules.ts). In-app (the bell and the phone push
 * that goes with it), like the other reminders a seller gets about their deals ("Deals to Follow Up",
 * "Deal Information Incomplete"), which send no LINE.
 *
 * The job looks every 10 minutes and sends in the half hour after the time set on the Notification
 * Center page (08:10 until changed), once a day per seller. Off on that page: nothing is read or sent.
 */
@Injectable()
export class FollowUpDailyService {
  private readonly logger = new Logger(FollowUpDailyService.name);

  constructor(private readonly prisma: PrismaService, private readonly notify: NotificationService) {}

  @Cron('*/10 * * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async tick() {
    await this.run(new Date());
  }

  /** `force`: send now whatever the time (tests, and a manual run). */
  async run(now: Date, opts: { force?: boolean } = {}): Promise<{ sent: number; skipped?: string }> {
    const setting = await this.prisma.notificationSetting.findUnique({ where: { notifType: DAILY_KEY }, select: { isEnabled: true, cronTime: true } }).catch(() => null);
    if (setting && !setting.isEnabled) return { sent: 0, skipped: 'switched off' };
    const time = timeOfCron(setting?.cronTime) ?? DEFAULT_TIME;
    if (!opts.force && !dueToSend(now, time)) return { sent: 0, skipped: 'not the time' };

    const day = businessDay(now);
    const told = new Set((await this.prisma.inAppNotification.findMany({
      where: { type: DAILY_KEY, createdAt: { gte: day.start } }, select: { userId: true },
    })).map((n) => n.userId));

    const open = await this.prisma.dealStage.findMany({ where: { isWon: false, isLost: false }, select: { key: true } });
    // a plan started up to two days ago is still running today
    const plans = await recentPlans(this.prisma, businessDayStart(parseDayUTC(shiftDay(day.ymd, -(PLAN_DAYS - 1)))!));
    const deals = await this.prisma.booking.findMany({
      where: {
        deletedAt: null, saleId: { not: null }, status: { in: open.map((s) => s.key) },
        OR: [{ nextFollowUpAt: { lt: day.endExclusive } }, ...(plans.size ? [{ id: { in: [...plans.keys()] } }] : [])],
      },
      select: { id: true, saleId: true, customerName: true, bookingNo: true, nextFollowUpAt: true },
      take: 5000,
    });

    let sent = 0;
    for (const s of sellerDays(deals, plans, now)) {
      if (told.has(s.userId)) continue;
      const { title, body } = sellerDayText(s);
      const made = await this.notify.createInAppFor(DAILY_KEY, s.userId, title, body, DAILY_KEY, '/tasks').catch(() => null);
      if (made) sent++;
    }
    this.logger.log(`Daily follow-up list: ${sent} seller(s) told`);
    return { sent };
  }
}
