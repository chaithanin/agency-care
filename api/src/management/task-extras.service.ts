import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { shortWritten } from '../common/written-report';
import { peopleOnTask } from '../task/task-people.rules';
import { LastWritten, firstDueDay, lastWritten, taskReportText } from './task-board.rules';

export interface TaskPerson { id: string; name: string; photoUrl: string | null }
export interface TaskExtras {
  createdAt: Date | null;
  description: string | null;
  /** Everybody responsible, the lead first. */
  people: TaskPerson[];
  /** The name too: the rows of Home come without it. */
  assignedBy: string | null;
  assignedById: string | null;
  assignedByPhoto: string | null;
  /** The day it was first due; the due date of a late task is moved every night. */
  firstDue: string | null;
  /** The newest comment or report on it. */
  lastWritten: LastWritten | null;
}

/** A list shows the start of a long text; the task page holds all of it. */
const ROW_TEXT = 1200;

/**
 * What a task row shows beside its title (owner, 2026-12-08: "must show seller photo profile picture,
 * show report text or content of this data, date this data was created"): faces, the task's own
 * words, the last thing written on it, the day it was made.
 *
 * It ADDS to rows another service has already decided this person may see, and is never asked about
 * a task from anywhere else.
 */
@Injectable()
export class TaskExtrasService {
  constructor(private readonly prisma: PrismaService) {}

  async add<T extends { id: string; assignedBy?: string | null }>(rows: T[]): Promise<(T & TaskExtras)[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const [tasks, comments] = await Promise.all([
      this.prisma.task.findMany({
        where: { id: { in: ids } },
        select: {
          id: true, description: true, createdAt: true, createdById: true, assignedToId: true, assigneeIds: true,
          dueDate: true, carryCount: true, report: true, submittedAt: true,
        },
      }),
      // the Remind button writes a comment too; it says nothing about the work
      this.prisma.taskComment.findMany({
        where: { taskId: { in: ids }, reminder: false },
        orderBy: { createdAt: 'desc' }, distinct: ['taskId'],
        select: { taskId: true, authorId: true, body: true, createdAt: true },
      }),
    ]);
    const people = [...new Set(tasks.flatMap((t) => peopleOnTask(t)))];
    const others = [...new Set([...tasks.map((t) => t.createdById), ...comments.map((c) => c.authorId)].filter(Boolean) as string[])];
    const [employees, users] = await Promise.all([
      this.prisma.employee.findMany({
        where: { OR: [{ id: { in: [...people, ...others] } }, { userId: { in: others } }] },
        select: { id: true, userId: true, name: true, photoUrl: true, user: { select: { photoUrl: true } } },
      }),
      this.prisma.user.findMany({ where: { id: { in: others } }, select: { id: true, name: true, photoUrl: true } }),
    ]);
    // one map for both kinds of id: `createdById` is a user on some tasks and an employee on others
    const who = new Map<string, { name: string; photoUrl: string | null }>();
    for (const u of users) who.set(u.id, { name: u.name, photoUrl: u.photoUrl ?? null });
    for (const e of employees) {
      const face = { name: e.name, photoUrl: e.photoUrl || e.user?.photoUrl || null };
      who.set(e.id, face);
      if (e.userId) who.set(e.userId, { name: who.get(e.userId)?.name ?? face.name, photoUrl: who.get(e.userId)?.photoUrl ?? face.photoUrl });
    }
    const task = new Map(tasks.map((t) => [t.id, t]));
    const comment = new Map(comments.map((c) => [c.taskId, c]));

    return rows.map((r) => {
      const t = task.get(r.id);
      const c = comment.get(r.id);
      const on = t ? peopleOnTask(t) : [];
      const report = taskReportText(t?.report);
      // the report does not say who filled it in: with several people on the task, nobody is named
      const by = on.length === 1 ? on[0] : null;
      const author = by ? who.get(by) : undefined;
      return {
        ...r,
        createdAt: t?.createdAt ?? null,
        description: shortWritten(t?.description?.trim() || null, ROW_TEXT),
        people: on.flatMap((id) => { const p = who.get(id); return p ? [{ id, ...p }] : []; }),
        assignedBy: r.assignedBy ?? ((t?.createdById && who.get(t.createdById)?.name) || null),
        assignedById: t?.createdById ?? null,
        assignedByPhoto: (t?.createdById && who.get(t.createdById)?.photoUrl) || null,
        firstDue: t ? firstDueDay(t) : null,
        lastWritten: lastWritten(
          c ? { kind: 'comment', text: shortWritten(c.body.trim(), ROW_TEXT) ?? '', at: c.createdAt, byId: c.authorId, byName: who.get(c.authorId)?.name ?? null, byPhoto: who.get(c.authorId)?.photoUrl ?? null } : null,
          report ? { kind: 'report', text: shortWritten(report, ROW_TEXT) ?? '', at: t?.submittedAt ?? null, byId: by, byName: author?.name ?? null, byPhoto: author?.photoUrl ?? null } : null,
        ),
      };
    });
  }
}
