import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { bangkokToday } from '../common/day-range';
import { activityTodayWhere, callLine } from '../dashboard/activity-today.rules';
import { appointmentIsFor } from '../scheduling/calendar-merge.rules';
import { taskDaysOverdue } from '../task/task-overdue.rules';
import { onAnyTaskWhere, peopleOnTask } from '../task/task-people.rules';
import { seenBy } from '../task/task-private.rules';
import { MGMT_TASKS, ManagementService } from './management.service';
import { TASK_MARK_LABEL, bangkokTime, byTime, markedWhere, marksOf, reportDay } from './daily-report.rules';

/** The most lines of one kind a person's card carries; the figure above them counts all. */
const LINES = 30;

/**
 * The managers' day, one card each (daily-report.rules.ts says where every line comes from). The
 * people are the Management team of the Team page (ManagementService.team), and only what the person
 * asking may see is read: a task kept private from them is not in it.
 */
@Injectable()
export class DailyReportService {
  constructor(private prisma: PrismaService, private management: ManagementService) {}

  async report(user: RequestUser, day?: string) {
    const today = bangkokToday();
    const d = reportDay(day, today);
    if (!d) throw new BadRequestException('Choose a day, yyyy-mm-dd, that is not still to come.');
    const seen = await seenBy(this.prisma, user.id);
    const team = await this.management.team(seen);
    const empIds = team.map((p) => p.employeeId);
    const userIds = team.map((p) => p.userId).filter((v): v is string => !!v);
    if (!empIds.length) return { day: d.ymd, today, isToday: d.isToday, people: [] };
    const act = activityTodayWhere({ start: d.at.gte, endExclusive: d.at.lt }, { empIds, userIds });

    const [tasks, meetings, appointments, calls, texts, checkins, office, seenInApp] = await Promise.all([
      this.prisma.task.findMany({
        where: { AND: [MGMT_TASKS, seen, onAnyTaskWhere(empIds), markedWhere(d)] },
        select: {
          id: true, title: true, status: true, dueDate: true, carryCount: true, doneAt: true, submittedAt: true, startedAt: true,
          assignedToId: true, assigneeIds: true,
        },
        orderBy: { createdAt: 'asc' }, take: 1000,
      }),
      this.prisma.meeting.findMany({
        where: { deletedAt: null, meetingDate: d.keys.gte, attendeeIds: { hasSome: empIds } },
        select: { id: true, title: true, type: true, startTime: true, attendeeIds: true },
      }),
      this.prisma.appointment.findMany({
          where: {
            deletedAt: null, apptDate: d.keys.gte, status: { not: 'cancelled' },
            OR: [{ saleId: { in: userIds } }, { closerId: { in: userIds } }, { coSaleIds: { hasSome: userIds } }, { participantIds: { hasSome: userIds } }],
          },
          select: {
            id: true, startTime: true, status: true, customerName: true, apptType: true, meetingType: true,
            saleId: true, closerId: true, coSaleIds: true, participantIds: true,
            agency: { select: { name: true } }, report: { select: { id: true } },
          },
        }),
      this.prisma.callHistory.findMany({
        where: act.call,
        select: { employeeId: true, direction: true, status: true, durationSec: true, contactName: true, startedAt: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.visitPlan.findMany({
        where: act.text,
        select: { employeeId: true, communicationAt: true, communicationPlatform: true, communicationPlatformOther: true, agency: { select: { name: true } } },
        orderBy: { communicationAt: 'asc' },
      }),
      this.prisma.visitCheckin.findMany({
        // the day's check-ins, and for today one not checked out yet: where they are now
        where: { employeeId: { in: empIds }, checkinAt: d.at },
        select: { employeeId: true, checkinAt: true, checkOutAt: true, visitPlan: { select: { agency: { select: { name: true } } } } },
        orderBy: { checkinAt: 'asc' },
      }),
      this.prisma.officeVisit.findMany({ where: act.office, select: { saleId: true, saleIds: true } }),
      this.prisma.auditLog.groupBy({ by: ['userId'], where: { userId: { in: userIds }, createdAt: d.at }, _count: { _all: true }, _max: { createdAt: true } }),
    ]);

    const people = team.map((p) => {
      const uid = p.userId ?? null;
      const theirTasks = tasks
        .filter((t) => peopleOnTask(t).includes(p.employeeId))
        .map((t) => ({ t, marks: marksOf(t, d) }))
        .filter((x) => x.marks.length);
      const theirCalls = calls.filter((c) => c.employeeId === p.employeeId);
      const theirTexts = texts.filter((v) => v.employeeId === p.employeeId);
      const theirCheckins = checkins.filter((c) => c.employeeId === p.employeeId);
      const open = d.isToday ? [...theirCheckins].reverse().find((c) => !c.checkOutAt) : undefined;
      const app = uid ? seenInApp.find((a) => a.userId === uid) : undefined;
      return {
        employeeId: p.employeeId, name: p.name, position: p.position, photoUrl: p.photoUrl, workload: p.workload,
        now: d.isToday
          ? {
            atAgency: open ? { agency: open.visitPlan?.agency?.name ?? null, since: bangkokTime(open.checkinAt) } : null,
            working: theirTasks.filter((x) => x.marks.includes('in_progress')).map((x) => ({ id: x.t.id, title: x.t.title })),
          }
          : null,
        app: { actions: app?._count._all ?? 0, last: bangkokTime(app?._max.createdAt ?? null) },
        tasks: theirTasks.slice(0, LINES).map(({ t, marks }) => ({
          id: t.id, title: t.title, status: t.status, late: taskDaysOverdue(t, today),
          marks: marks.map((m) => ({ key: m, label: TASK_MARK_LABEL[m] })),
        })),
        taskCount: theirTasks.length,
        meetings: byTime([
          ...meetings.filter((m) => m.attendeeIds.includes(p.employeeId)).map((m) => ({
            kind: 'meeting' as const, id: m.id, title: m.title, time: m.startTime ?? null, detail: m.type, reported: null, link: `/management/meetings/${m.id}`,
          })),
          ...(uid ? appointments.filter((a) => appointmentIsFor(a, uid)) : []).map((a) => ({
            kind: 'appointment' as const, id: a.id, title: a.agency?.name || a.customerName || a.apptType || 'Appointment', time: bangkokTime(a.startTime),
            detail: (a.meetingType ?? '').replace(/_/g, ' '), reported: !!a.report, link: `/appointments/${a.id}`,
          })),
        ]),
        calls: {
          total: theirCalls.length,
          outgoing: theirCalls.filter((c) => c.direction !== 'inbound').length,
          incoming: theirCalls.filter((c) => c.direction === 'inbound').length,
          answered: theirCalls.filter((c) => c.status === 'completed').length,
          minutes: Math.round(theirCalls.reduce((s, c) => s + (c.durationSec ?? 0), 0) / 60),
          rows: theirCalls.slice(0, LINES).map((c) => ({ time: bangkokTime(c.startedAt ?? c.createdAt), who: c.contactName, line: callLine(c) })),
        },
        texts: {
          total: theirTexts.length,
          rows: theirTexts.slice(0, LINES).map((v) => ({
            time: bangkokTime(v.communicationAt), who: v.agency?.name ?? null,
            how: v.communicationPlatform === 'Others' ? v.communicationPlatformOther : v.communicationPlatform,
          })),
        },
        agencyVisits: theirCheckins.length,
        officeVisits: uid ? office.filter((o) => o.saleId === uid || o.saleIds.includes(uid)).length : 0,
      };
    });
    return { day: d.ymd, today, isToday: d.isToday, people };
  }
}
