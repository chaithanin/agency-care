import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { RequestUser } from '../common/current-user.decorator';
import { bangkokToday } from '../common/day-range';
import { taskReportText } from '../management/task-board.rules';
import { isTeamRequestTask } from './agency-team-request.rules';
import {
  ASSIGNED_COUNT_MAX, ASSIGNED_LIST_MAX, countAssigned, matchesAssignedStatus, orderAssigned, othersOn, readAssignedStatus,
  readPeople, theirLastUpdate, type UpdateMark,
} from './task-assigned-by-me.rules';
import { completionOf } from './task-completion.rules';
import { canChangeTask, fieldRefusal, managedIn } from './task-edit.rules';
import { isTaskOpen, taskDaysOverdue } from './task-overdue.rules';
import { peopleOnTask } from './task-people.rules';
import { taskViewWhere } from './task-view';

/**
 * The Assigned by me tab of My Day & Tasks (owner, 2027-01-01) - which tasks count is in
 * task-assigned-by-me.rules.ts.
 *
 *   people   one chip per person I gave work to in these dates, with their open / late / done; the
 *            people chosen do not change the chips, so a chip never disappears when another is picked
 *   totals   of the people chosen (all when none), for the tiles; GET /tasks/summary?createdBy=me
 *            answers the same numbers from the same `where` (task-view.ts)
 *   tasks    the tasks of the people chosen, in the status chosen, late first - at most
 *            ASSIGNED_LIST_MAX; `found` says how many there were
 *
 * Each task says who it is for (with the ids the page needs for their faces), its status, due day and
 * days late, when THEY last did something on it (wrote in its chat or changed it - not my reminder),
 * when it was last reminded, its completion report, and whether I may move its due day.
 *
 * It starts from the same scope as the list (task-view.ts): a person is never shown a task here that
 * GET /tasks would not list for them.
 */
@Injectable()
export class AssignedByMeService {
  private readonly logger = new Logger(AssignedByMeService.name);
  constructor(private readonly prisma: PrismaService) {}

  async list(user: RequestUser, q: { from?: string; to?: string; people?: string; status?: string }) {
    const status = readAssignedStatus(q.status);
    if (status === null) throw new BadRequestException('Choose a status the list knows: open, pending, in_progress, late, done, cancelled or all');
    const today = bangkokToday();
    const chosen = readPeople(q.people);

    // Every task I gave somebody in these dates. The people chosen are applied below, in code, so the
    // chips keep everybody; the statuses too, so the counts are of every status.
    const { where, me } = await taskViewWhere(this.prisma, user, { createdBy: 'me', from: q.from, to: q.to }, { withStatus: false });
    const found = await this.prisma.task.findMany({
      where,
      select: {
        id: true, status: true, type: true, dueDate: true, carryCount: true, createdById: true,
        assignedToId: true, assigneeIds: true, doneAt: true, updatedAt: true, createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: ASSIGNED_COUNT_MAX,
    });
    const everyone = countAssigned(found, me, today);
    const picked = new Set(chosen);
    const ofChosen = picked.size ? found.filter((t) => peopleOnTask(t).some((id) => picked.has(id))) : found;
    const { totals } = countAssigned(ofChosen, me, today);
    const matching = orderAssigned(ofChosen.filter((t) => matchesAssignedStatus(t, status, today)), today);
    const ids = matching.slice(0, ASSIGNED_LIST_MAX).map((t) => t.id);

    const [rows, actor] = await Promise.all([
      ids.length
        ? this.prisma.task.findMany({
          where: { id: { in: ids } },
          include: { agency: { select: { id: true, name: true } }, assignedTo: { select: { teamId: true } } },
        })
        : Promise.resolve([]),
      this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true, teamId: true } }).catch(() => null),
    ]);
    const order = new Map(ids.map((id, i) => [id, i]));
    rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

    // names and faces for the chips and the rows; somebody who has left still has their tasks
    const staffIds = [...new Set([...everyone.people.map((p) => p.employeeId), ...rows.flatMap((t) => peopleOnTask(t))])];
    const staff = staffIds.length
      ? await this.prisma.employee.findMany({
        where: { id: { in: staffIds } },
        select: { id: true, name: true, userId: true, photoUrl: true, user: { select: { photoUrl: true } } },
      })
      : [];
    const person = new Map(staff.map((e) => [e.id, { employeeId: e.id, name: e.name, photoUrl: e.photoUrl || e.user?.photoUrl || null, userId: e.userId }]));
    const marks = await this.marksOf(rows.map((t) => t.id), [...new Set(staff.map((e) => e.userId).filter((x): x is string => !!x))]);
    const editor = { userId: user.id, employeeId: actor?.id ?? me.employeeId, teamId: actor?.teamId ?? null };

    return {
      from: q.from || null,
      to: q.to || null,
      status,
      people: everyone.people.map((p) => {
        const who = person.get(p.employeeId);
        return { ...p, name: who?.name ?? 'Unknown', photoUrl: who?.photoUrl ?? null };
      }),
      chosen,
      totals,
      found: matching.length,
      limit: ASSIGNED_LIST_MAX,
      /** false when more tasks were found than are counted (ASSIGNED_COUNT_MAX): narrow the dates. */
      complete: found.length < ASSIGNED_COUNT_MAX,
      tasks: rows.map((t) => {
        const others = othersOn(t, me);
        const logins = new Set(others.map((id) => person.get(id)?.userId).filter((x): x is string => !!x));
        const last = theirLastUpdate(marks.updates.get(t.id) ?? [], logins);
        const lastBy = last ? staff.find((e) => e.userId === last.byUserId) : undefined;
        const completion = completionOf(t.report);
        const canEdit = canChangeTask(user, editor, t);
        return {
          id: t.id, title: t.title, description: t.description, status: t.status, priority: t.priority, tag: t.tag,
          dueDate: t.dueDate ? t.dueDate.toISOString().slice(0, 10) : null, dueTime: t.dueTime,
          daysLate: taskDaysOverdue(t, today),
          createdAt: t.createdAt, doneAt: t.doneAt,
          reason: t.status === 'cancelled' ? t.reason : null,
          agency: t.agency, customerName: t.customerName,
          people: others.map((id) => {
            const p = person.get(id);
            return { employeeId: id, name: p?.name ?? 'Unknown', photoUrl: p?.photoUrl ?? null };
          }),
          withMe: !!me.employeeId && peopleOnTask(t).includes(me.employeeId),
          lastUpdate: last ? { at: last.at, what: last.what, employeeId: lastBy?.id ?? null, name: lastBy?.name ?? null } : null,
          lastReminderAt: marks.reminded.get(t.id) ?? null,
          completion: completion ? { text: completion.text, byName: completion.byName, at: completion.at || null } : null,
          workReport: taskReportText(t.report),
          managedIn: managedIn(t),
          teamRequest: isTeamRequestTask(t),
          // the same rule PATCH /tasks/:id applies: who may change the task, and a Management task's
          // due day is a manager's (task-edit.rules.ts)
          canMoveDue: isTaskOpen(t.status) && canEdit && !fieldRefusal(user, t, { dueDate: true }),
          canRemind: isTaskOpen(t.status),
        };
      }),
    };
  }

  /**
   * What the people on these tasks last did on them: a line in the task's chat (not a Remind, which is
   * mine) or a change the History recorded; and when each task was last reminded. Never fails the list.
   */
  private async marksOf(taskIds: string[], logins: string[]) {
    const updates = new Map<string, UpdateMark[]>();
    const reminded = new Map<string, Date>();
    if (!taskIds.length) return { updates, reminded };
    const push = (id: string, m: UpdateMark) => { if (!updates.has(id)) updates.set(id, []); updates.get(id)!.push(m); };
    try {
      const [lines, changes, nudges] = await Promise.all([
        logins.length
          ? this.prisma.taskComment.findMany({
            where: { taskId: { in: taskIds }, authorId: { in: logins }, reminder: false },
            orderBy: { createdAt: 'desc' }, distinct: ['taskId', 'authorId'],
            select: { taskId: true, authorId: true, createdAt: true },
          })
          : Promise.resolve([]),
        logins.length
          ? this.prisma.auditLog.findMany({
            where: { entity: 'task', entityId: { in: taskIds }, userId: { in: logins } },
            orderBy: { createdAt: 'desc' }, distinct: ['entityId', 'userId'],
            select: { entityId: true, userId: true, createdAt: true },
          })
          : Promise.resolve([]),
        this.prisma.taskComment.findMany({
          where: { taskId: { in: taskIds }, reminder: true },
          orderBy: { createdAt: 'desc' }, distinct: ['taskId'],
          select: { taskId: true, createdAt: true },
        }),
      ]);
      for (const l of lines) if (l.taskId) push(l.taskId, { at: l.createdAt, byUserId: l.authorId, what: 'wrote' });
      for (const c of changes) if (c.entityId && c.userId) push(c.entityId, { at: c.createdAt, byUserId: c.userId, what: 'changed' });
      for (const n of nudges) if (n.taskId) reminded.set(n.taskId, n.createdAt);
    } catch (e) {
      this.logger.warn(`Assigned by me: the last updates could not be read: ${(e as Error)?.message ?? e}`);
    }
    return { updates, reminded };
  }
}
