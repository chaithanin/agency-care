import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { CatchCron } from '../common/catch-cron';
import { bangkokToday } from '../common/day-range';
import { SELLING_POSITIONS } from '../common/positions';
import {
  WEEK_PLAN_HOW, addDays, agendaTaskTitle, nextMonday, reminderSource, shortDay, weekPlanTaskTitle,
} from './meeting-week.rules';

/**
 * The reminders around the Monday meeting (owner, 2026-12-05):
 *
 *   "every monday we have monday meeting so all managers need to send the agenda ... send
 *    notification to all managers every friday ... reminder on friday and saturday, need to submit
 *    it with last reminder, people should see it on their task and schedule calendar"
 *   "for seller need to set up reminder for them to make their agency plan week plan for their next
 *    week with good focus plan"
 *
 * Friday 09:00 (Bangkok):
 *   - the Monday meeting is made if nobody has made it yet (weekly, 09:00, the managers on it);
 *   - each manager who has not added a topic to it gets a TASK, due Saturday 17:00, and is rung.
 *     The task is on their task list and calendar, rings again at 17:00, and closes by itself when
 *     they add a topic (meetings.service addAgendaItem);
 *   - each seller with nothing planned for next week gets a task to plan it, due Saturday 17:00.
 * Saturday 10:00 - the last reminder:
 *   - managers with still no topic on the meeting are rung again;
 *   - sellers who have planned next week have their task closed; the others are rung again.
 *
 * Each task is made once per person (task.sourceType + sourceId is unique), so a re-run is safe.
 * Each half has its own switch in Notification settings.
 */
@Injectable()
export class MeetingRemindersService {
  private readonly logger = new Logger(MeetingRemindersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notif: NotificationService,
    private readonly gate: NotificationGate,
  ) {}

  @Cron('0 9 * * 5', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async fridayCron() {
    await this.friday();
  }

  @Cron('0 10 * * 6', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async saturdayCron() {
    await this.saturday();
  }

  /** Friday's run. Split out so a test (or a person, by hand) can run it for a given moment. */
  async friday(now: Date = new Date()) {
    const today = bangkokToday(now);
    const monday = nextMonday(today);
    const due = addDays(monday, -2); // the Saturday before
    const out = { meetingId: null as string | null, agendaTasks: 0, weekPlanTasks: 0 };

    if (await this.gate.isOn('meeting_agenda_reminder')) {
      const managers = await this.managers();
      const meeting = await this.mondayMeeting(monday, managers.map((m) => m.id), true);
      if (meeting) {
        out.meetingId = meeting.id;
        const owing = await this.withoutTopic(meeting.id, managers);
        const link = `/management/meetings/${meeting.id}`;
        if (owing.length) {
          const made = await this.prisma.task.createMany({
            data: owing.map((e) => ({
              title: agendaTaskTitle(monday),
              description: `Add the topics you want to bring to the Monday meeting on ${shortDay(monday)}: ${link}`,
              dueDate: new Date(`${due}T00:00:00.000Z`), dueTime: '17:00',
              assignedToId: e.id, assigneeIds: [e.id],
              status: 'pending' as const, type: 'auto' as const, tag: 'general', priority: 'high' as const,
              ...reminderSource.agenda(meeting.id, e.id),
            })),
            skipDuplicates: true,
          });
          out.agendaTasks = made.count;
        }
        await this.ring('meeting_agenda_reminder', owing, `📝 Send your agenda for Monday (${shortDay(monday)})`,
          `Add your topics to the Monday meeting by Saturday 17:00.`, link);
      }
    }

    if (await this.gate.isOn('week_plan_reminder')) {
      const owing = await this.sellersWithoutPlans(monday);
      if (owing.length) {
        const made = await this.prisma.task.createMany({
          data: owing.map((e) => ({
            title: weekPlanTaskTitle(monday),
            description: WEEK_PLAN_HOW,
            dueDate: new Date(`${due}T00:00:00.000Z`), dueTime: '17:00',
            assignedToId: e.id, assigneeIds: [e.id],
            status: 'pending' as const, type: 'auto' as const, tag: 'general', priority: 'high' as const,
            ...reminderSource.weekPlan(monday, e.id),
          })),
          skipDuplicates: true,
        });
        out.weekPlanTasks = made.count;
      }
      await this.ring('week_plan_reminder', owing, `🗓️ Plan next week's agencies (from ${shortDay(monday)})`, WEEK_PLAN_HOW, '/plans');
    }
    this.logger.log(`Friday reminders for ${monday}: ${out.agendaTasks} agenda task(s), ${out.weekPlanTasks} week-plan task(s)`);
    return out;
  }

  /** Saturday's run: the last reminder. */
  async saturday(now: Date = new Date()) {
    const today = bangkokToday(now);
    const monday = nextMonday(today);
    const out = { managersReminded: 0, sellersReminded: 0, weekPlansClosed: 0 };

    if (await this.gate.isOn('meeting_agenda_reminder')) {
      const managers = await this.managers();
      const meeting = await this.mondayMeeting(monday, [], false);
      if (meeting) {
        const owing = await this.withoutTopic(meeting.id, managers);
        out.managersReminded = await this.ring('meeting_agenda_reminder', owing, `⏰ Last reminder: your agenda for Monday (${shortDay(monday)})`,
          'Today 17:00 is the last time to add your topics to the Monday meeting.', `/management/meetings/${meeting.id}`);
      }
    }

    if (await this.gate.isOn('week_plan_reminder')) {
      const sellers = await this.sellers();
      const owing = await this.sellersWithoutPlans(monday, sellers);
      const planned = sellers.filter((s) => !owing.some((o) => o.id === s.id));
      if (planned.length) {
        const closed = await this.prisma.task.updateMany({
          where: {
            sourceType: 'week_plan', sourceId: { in: planned.map((s) => reminderSource.weekPlan(monday, s.id).sourceId) },
            status: { notIn: ['done', 'cancelled'] },
          },
          data: { status: 'done', doneAt: new Date() },
        });
        out.weekPlansClosed = closed.count;
      }
      out.sellersReminded = await this.ring('week_plan_reminder', owing, `⏰ Last reminder: plan next week's agencies (from ${shortDay(monday)})`, WEEK_PLAN_HOW, '/plans');
    }
    return out;
  }

  // ── who ────────────────────────────────────────────────────────────────────
  /** "All managers": active accounts with the manager role, as their staff (employee) rows. */
  private async managers(): Promise<{ id: string; userId: string | null }[]> {
    const users = await this.prisma.user.findMany({ where: { role: 'manager' as never, isActive: true }, select: { id: true } });
    if (!users.length) return [];
    return this.prisma.employee.findMany({
      where: { userId: { in: users.map((u) => u.id) }, isActive: true }, select: { id: true, userId: true },
    });
  }

  private sellers(): Promise<{ id: string; userId: string | null }[]> {
    return this.prisma.employee.findMany({
      where: { isActive: true, userId: { not: null }, position: { in: [...SELLING_POSITIONS] as never } },
      select: { id: true, userId: true },
    });
  }

  /** Sellers with nothing on Activity Plan for the week starting `monday`. */
  private async sellersWithoutPlans(monday: string, sellers?: { id: string; userId: string | null }[]) {
    const all = sellers ?? (await this.sellers());
    if (!all.length) return [];
    const plans = await this.prisma.visitPlan.findMany({
      where: {
        employeeId: { in: all.map((s) => s.id) },
        planDate: { gte: new Date(`${monday}T00:00:00.000Z`), lte: new Date(`${addDays(monday, 6)}T00:00:00.000Z`) },
        status: { not: 'cancelled' },
      },
      select: { employeeId: true }, distinct: ['employeeId'],
    });
    const has = new Set(plans.map((p) => p.employeeId));
    return all.filter((s) => !has.has(s.id));
  }

  /** The managers who have not added a topic to the meeting yet. */
  private async withoutTopic(meetingId: string, managers: { id: string; userId: string | null }[]) {
    if (!managers.length) return [];
    const items = await this.prisma.meetingAgendaItem.findMany({
      where: { meetingId, deletedAt: null }, select: { addedById: true }, distinct: ['addedById'],
    });
    const gave = new Set(items.map((i) => i.addedById));
    return managers.filter((m) => !m.userId || !gave.has(m.userId));
  }

  /**
   * The weekly meeting on `monday`. Friday makes it if nobody has (a weekly meeting at 09:00 with
   * the managers on it); Saturday only looks.
   */
  private async mondayMeeting(monday: string, managerIds: string[], make: boolean) {
    const meetingDate = new Date(`${monday}T00:00:00.000Z`);
    const found = await this.prisma.meeting.findFirst({
      where: { type: 'weekly', meetingDate, deletedAt: null }, orderBy: { createdAt: 'asc' }, select: { id: true },
    });
    if (found || !make) return found;
    return this.prisma.meeting.create({
      data: {
        type: 'weekly', title: `Monday meeting ${shortDay(monday)}`, meetingDate, startTime: '09:00',
        attendeeIds: managerIds,
        agenda: 'Made by the Friday reminder. Each manager adds their topics under "Agenda from the team".',
      },
      select: { id: true },
    });
  }

  /** Ring each person (task_remind rings like a phone). Returns how many were told. */
  private async ring(
    key: 'meeting_agenda_reminder' | 'week_plan_reminder',
    people: { userId: string | null }[], title: string, body: string, link: string,
  ): Promise<number> {
    let told = 0;
    for (const p of people) {
      if (!p.userId) continue;
      const sent = await this.notif.createInAppFor(key, p.userId, title, body, 'task_remind', link).catch(() => null);
      if (sent) told += 1;
    }
    return told;
  }
}
