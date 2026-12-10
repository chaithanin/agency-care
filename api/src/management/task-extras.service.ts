import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { shortWritten } from '../common/written-report';
import { conversationsOfTasks } from '../record-chat/conversation';
import { inConversation } from '../record-chat/record-chat.rules';
import { peopleOnTask } from '../task/task-people.rules';
import { LastWritten, firstDueDay, lastWritten, taskReportText } from './task-board.rules';
import { TASK_KINDS, TaskKind, taskKind } from './task-category.rules';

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
  /** The newest line of its chat or the report handed in, whoever wrote it. */
  lastWritten: LastWritten | null;
  /**
   * The newest that one of the people ON the task wrote, when it is not `lastWritten` itself: a
   * manager's question written after the seller's update would otherwise hide the update.
   */
  theirLast: LastWritten | null;
  /** What kind of work it is, for the calendar (task-category.rules.ts). */
  category: { key: TaskKind; label: string };
}

/** A list shows the start of a long text; the task page holds all of it. */
const ROW_TEXT = 1200;

const sameWords = (a: LastWritten | null, b: LastWritten | null) =>
  !!a && !!b && a.kind === b.kind && a.byId === b.byId && a.text === b.text && (a.at?.getTime() ?? 0) === (b.at?.getTime() ?? 0);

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
    const tasks = await this.prisma.task.findMany({
      where: { id: { in: ids } },
      select: {
        id: true, description: true, createdAt: true, createdById: true, assignedToId: true, assigneeIds: true,
        dueDate: true, carryCount: true, report: true, submittedAt: true,
        privateOwnerId: true, visitPlanId: true, sourceType: true, sourceId: true, tag: true, dealId: true, customerLeadId: true,
      },
    });
    // The chat of a task made from an activity is the activity's (record-chat/): a line written on the
    // activity is on the task's page too, so it is the task's last word as well.
    const roots = await conversationsOfTasks(this.prisma, tasks);
    const shared = [...new Map([...roots.values()].filter((r) => r.type !== 'task').map((r) => [`${r.type}:${r.id}`, r])).values()];
    const planIds = [...new Set(tasks.map((t) => t.visitPlanId).filter((v): v is string => !!v))];
    const dealIds = [...new Set(tasks.map((t) => t.dealId).filter((v): v is string => !!v))];
    const [lines, plans, deals, won] = await Promise.all([
      // the newest line of each writer in each place it is kept: the newest of a task, and the newest of
      // the people on it, are among them. The Remind button writes a line too; it says nothing about the work.
      this.prisma.taskComment.findMany({
        where: { reminder: false, OR: [{ taskId: { in: ids } }, ...shared.map((r) => ({ recordType: r.type, recordId: r.id }))] },
        orderBy: { createdAt: 'desc' }, distinct: ['taskId', 'recordType', 'recordId', 'authorId'],
        select: { taskId: true, recordType: true, recordId: true, authorId: true, body: true, createdAt: true },
      }),
      planIds.length
        ? this.prisma.visitPlan.findMany({ where: { id: { in: planIds } }, select: { id: true, workflowTemplate: true, actionType: true, customerType: true } })
        : [],
      dealIds.length ? this.prisma.booking.findMany({ where: { id: { in: dealIds } }, select: { id: true, status: true } }) : [],
      dealIds.length ? this.prisma.dealStage.findMany({ where: { isWon: true }, select: { key: true } }) : [],
    ]);
    const people = [...new Set(tasks.flatMap((t) => peopleOnTask(t)))];
    const others = [...new Set([...tasks.map((t) => t.createdById), ...lines.map((c) => c.authorId)].filter(Boolean) as string[])];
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
    const loginOf = new Map(employees.filter((e) => e.userId).map((e) => [e.id, e.userId as string]));
    const task = new Map(tasks.map((t) => [t.id, t]));
    const plan = new Map(plans.map((p) => [p.id, p]));
    const wonKeys = new Set(won.map((s) => s.key));
    const sold = new Set(deals.filter((d) => wonKeys.has(d.status)).map((d) => d.id));
    const said = (c: (typeof lines)[number] | undefined): LastWritten | null => (c
      ? { kind: 'comment', text: shortWritten(c.body.trim(), ROW_TEXT) ?? '', at: c.createdAt, byId: c.authorId, byName: who.get(c.authorId)?.name ?? null, byPhoto: who.get(c.authorId)?.photoUrl ?? null }
      : null);

    return rows.map((r) => {
      const t = task.get(r.id);
      const on = t ? peopleOnTask(t) : [];
      const root = roots.get(r.id) ?? { type: 'task' as const, id: r.id };
      // newest first, as read
      const mine = lines.filter((l) => inConversation(l, root, r.id));
      const logins = new Set(on.map((id) => loginOf.get(id)).filter(Boolean));
      const reportText = taskReportText(t?.report);
      // the report does not say who filled it in: with several people on the task, nobody is named
      const by = on.length === 1 ? on[0] : null;
      const author = by ? who.get(by) : undefined;
      const report: LastWritten | null = reportText
        ? { kind: 'report', text: shortWritten(reportText, ROW_TEXT) ?? '', at: t?.submittedAt ?? null, byId: by, byName: author?.name ?? null, byPhoto: author?.photoUrl ?? null }
        : null;
      const last = lastWritten(said(mine[0]), report);
      // the report is written by the people on the task, so it is theirs too
      const theirs = lastWritten(said(mine.find((l) => logins.has(l.authorId))), report);
      const kind = taskKind({ ...t, dealWon: !!t?.dealId && sold.has(t.dealId), plan: t?.visitPlanId ? plan.get(t.visitPlanId) ?? null : null });
      return {
        ...r,
        createdAt: t?.createdAt ?? null,
        description: shortWritten(t?.description?.trim() || null, ROW_TEXT),
        people: on.flatMap((id) => { const p = who.get(id); return p ? [{ id, ...p }] : []; }),
        assignedBy: r.assignedBy ?? ((t?.createdById && who.get(t.createdById)?.name) || null),
        assignedById: t?.createdById ?? null,
        assignedByPhoto: (t?.createdById && who.get(t.createdById)?.photoUrl) || null,
        firstDue: t ? firstDueDay(t) : null,
        lastWritten: last,
        theirLast: sameWords(theirs, last) ? null : theirs,
        category: { key: kind, label: TASK_KINDS[kind] },
      };
    });
  }
}
