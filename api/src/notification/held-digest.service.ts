import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { CatchCron } from '../common/catch-cron';
import { RingHoursService } from '../ring-hours/ring-hours.service';
import {
  HELD_DIGEST_KEY, HELD_DIGEST_TYPE, HELD_LOOKBACK_DAYS, addDays, bangkokAt, bangkokYmd, heldDigestId, heldDigestMessage, heldSince,
  inRingHours, windowStart,
} from '../ring-hours/ring-hours.rules';
import { NotificationService } from './notification.service';

/**
 * The 09:00 ring (owner, 2027-01-02: "Hold it, ring at 09:00"; ring-hours.rules.ts).
 *
 * A notification that comes in outside a person's ringing hours is in the bell at once, silent. At 09:00
 * on their next working day their phone rings ONCE for all of them: "9 notifications while you were
 * away", counting the ones still unread that came in since their last ringing window closed (at most 14
 * days back). Nobody is rung on a day off; their next working day counts those days too.
 *
 * Once per person per day: the notice's id is made of the person and the day, so a second server or a
 * second run cannot write it twice. The job runs at 09:00 and looks again every 15 minutes until 11:45,
 * so a restart at 09:05 still rings the people the 09:00 run missed, and nobody else a second time.
 */
@Injectable()
export class HeldDigestService {
  private readonly logger = new Logger(HeldDigestService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notif: NotificationService,
    private readonly ringHours: RingHoursService,
    @Optional() private readonly gate?: NotificationGate,
  ) {}

  @Cron('0,15,30,45 9-11 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async heldDigestCron() {
    // the switch on the Notification Center page: off, the held notices stay in the bell, silent
    if (this.gate && !(await this.gate.isOn(HELD_DIGEST_KEY))) return;
    await this.sendHeldDigests();
  }

  /** Split out so a test can run it. Returns how many people were rung and how many were looked at. */
  async sendHeldDigests(now: Date = new Date()): Promise<{ rung: number; checked: number }> {
    // a ring, so only while phones may ring at all (a run by hand at night sends nothing)
    if (!inRingHours(now)) return { rung: 0, checked: 0 };
    const today = bangkokYmd(now);
    const opened = windowStart(today);
    const from = windowStart(addDays(today, -HELD_LOOKBACK_DAYS));
    const waiting = await this.prisma.inAppNotification.groupBy({
      by: ['userId'],
      where: { read: false, createdAt: { gte: from, lt: opened }, type: { not: HELD_DIGEST_TYPE } },
      _count: { _all: true },
    });
    const candidates = waiting.map((w) => w.userId);
    if (!candidates.length) return { rung: 0, checked: 0 };

    const [already, accounts] = await Promise.all([
      this.prisma.inAppNotification.findMany({
        where: { userId: { in: candidates }, type: HELD_DIGEST_TYPE, createdAt: { gte: bangkokAt(today, '00:00') } },
        select: { userId: true },
      }),
      // nobody who can no longer sign in
      this.prisma.user.findMany({ where: { id: { in: candidates }, isActive: true }, select: { id: true } }),
    ]);
    const done = new Set(already.map((r) => r.userId));
    const people = accounts.map((a) => a.id).filter((id) => !done.has(id));
    if (!people.length) return { rung: 0, checked: 0 };

    const days = await this.ringHours.workingDays(people, addDays(today, -HELD_LOOKBACK_DAYS), today);
    let rung = 0;
    for (const userId of people) {
      const isWorking = days.get(userId) ?? (() => true);
      if (!isWorking(today)) continue; // a day off: their next working day rings for these too
      const where = { userId, read: false, createdAt: { gte: heldSince(now, isWorking), lt: opened }, type: { not: HELD_DIGEST_TYPE } };
      const [count, latest] = await Promise.all([
        this.prisma.inAppNotification.count({ where }),
        this.prisma.inAppNotification.findMany({ where, select: { title: true }, orderBy: { createdAt: 'desc' }, take: 3 }),
      ]);
      if (!count) continue;
      const msg = heldDigestMessage(count, latest.map((l) => l.title));
      const n = await this.notif.createInAppFor(
        HELD_DIGEST_KEY, userId, msg.title, msg.body, HELD_DIGEST_TYPE, '/notifications',
        { tag: 'held-digest', ring: 'bell' }, { id: heldDigestId(userId, today) },
      ).catch(() => null); // the id is already there: another run rang them
      if (n) rung++;
    }
    if (rung) this.logger.log(`09:00 ring: ${rung} person(s) rung for what came in after hours`);
    return { rung, checked: people.length };
  }
}
