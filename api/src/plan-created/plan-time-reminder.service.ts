import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { CatchCron } from '../common/catch-cron';
import { bangkokAt, bangkokYmd, clockTime, minutesLeft, timeNoticeId, timeStep, type TimeStep } from '../ring-hours/ring-hours.rules';
import { planKindLabel } from './plan-created.rules';
import { OPEN_PLAN_STATUSES, PLAN_REMIND_TYPE, PLAN_TIME_KEY, planTimeMessage } from './plan-ring.rules';

/**
 * 30 minutes before, and at, the time set on a plan (owner, 2027-01-02: "On assign + 30 min before + at
 * the time"; plan-ring.rules.ts): the seller and the people going along are rung. Every five minutes
 * 07:00-21:55, as the task time reminder runs; each ring keeps the person's ringing hours (outside them
 * it is in the bell without a sound, and the 09:00 ring counts it).
 *
 * No column: each reminder's notice has an id made of the step, the plan, its day and time and the
 * person (timeNoticeId), so it is written once whatever runs, and a plan moved to another time is
 * reminded again at the new one.
 */
@Injectable()
export class PlanTimeReminderService {
  private readonly logger = new Logger(PlanTimeReminderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notify: NotificationService,
    @Optional() private readonly gate?: NotificationGate,
  ) {}

  @Cron('*/5 7-21 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async planTimeCron() {
    if (this.gate && !(await this.gate.isOn(PLAN_TIME_KEY))) return;
    await this.ringPlansAroundTheirTime();
  }

  /** Split out so a test can run it. Returns how many reminders were sent, by step. */
  async ringPlansAroundTheirTime(now: Date = new Date()): Promise<Record<TimeStep, number>> {
    const sent: Record<TimeStep, number> = { soon: 0, now: 0 };
    const ymd = bangkokYmd(now);
    const plans = await this.prisma.visitPlan.findMany({
      where: { planDate: new Date(`${ymd}T00:00:00.000Z`), planTime: { not: null }, status: { in: [...OPEN_PLAN_STATUSES] }, checkin: { is: null } },
      select: {
        id: true, planTime: true, createdAt: true, actionType: true, workflowTemplate: true, plannedCommunicationType: true,
        agency: { select: { name: true } },
        employee: { select: { userId: true, isActive: true } },
        attendees: { select: { employee: { select: { userId: true, isActive: true } } } },
      },
      take: 2000,
    });
    const owed: { id: string; step: TimeStep; userId: string; planId: string; title: string; body: string }[] = [];
    for (const p of plans) {
      const time = clockTime(p.planTime);
      if (!time) continue;
      const dueAt = bangkokAt(ymd, time);
      const step = timeStep(dueAt, now, p.createdAt);
      if (!step) continue;
      const people = [p.employee, ...(p.attendees ?? []).map((a) => a.employee)]
        .filter((e) => e?.userId && e.isActive !== false).map((e) => e!.userId as string);
      const msg = planTimeMessage(step, { kind: planKindLabel(p), agencyName: p.agency?.name, time, minutes: minutesLeft(dueAt, now) });
      for (const userId of new Set(people)) {
        owed.push({ id: timeNoticeId(step, 'plan', p.id, ymd, time, userId), step, userId, planId: p.id, ...msg });
      }
    }
    if (!owed.length) return sent;
    const done = new Set((await this.prisma.inAppNotification.findMany({ where: { id: { in: owed.map((o) => o.id) } }, select: { id: true } })).map((n) => n.id));
    for (const o of owed) {
      if (done.has(o.id)) continue;
      const n = await this.notify.createInAppFor(PLAN_TIME_KEY, o.userId, o.title, o.body, PLAN_REMIND_TYPE, `/visits/${o.planId}`, { tag: `plan-time-${o.planId}` }, { id: o.id })
        .catch(() => null); // already written by another run
      if (n) sent[o.step]++;
    }
    if (sent.soon || sent.now) this.logger.log(`Plan time reminders: ${sent.soon} at 30 minutes, ${sent.now} at the time`);
    return sent;
  }
}
