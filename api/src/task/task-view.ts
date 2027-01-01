import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { RequestUser } from '../common/current-user.decorator';
import { bangkokToday } from '../common/day-range';
import { overdueTaskWhere } from './task-overdue.rules';
import { seenTaskWhere, taskViewer } from './task-private.rules';
import { taskScopeFor, taskScopeWhere } from './task-sight';
import { assignedByMeWhere, peopleWhere, readCreatedBy, readPeople, type Assigner } from './task-assigned-by-me.rules';

/**
 * The filters of the task views, in ONE place (owner, 2027-01-01: "the four big tiles count every task
 * in the company while the list under them counts one person" -> "follow what's on screen").
 *
 *   GET /tasks                   the list: these, and its status
 *   GET /tasks/summary           the tiles: the same, without a status (the tiles are one per status)
 *   GET /tasks/assigned-by-me    the Assigned by me tab: the same, with createdBy=me
 *
 * So a tile and the list under it are one rule and cannot count different tasks. Whatever is asked, it
 * starts from whose tasks this person may see at all (task-sight.ts) and the private-task rule
 * (task-private.rules.ts); every parameter after that only narrows.
 */
export interface TaskViewQuery {
  status?: string;
  /** Somebody on the task (lead or sharing). Ignored for a salesperson, who sees only their own anyway. */
  assignedToId?: string;
  agencyId?: string;
  tag?: string;
  customerName?: string;
  /** Due day, yyyy-mm-dd, inclusive. */
  from?: string;
  to?: string;
  /** 'me': only the tasks I made for somebody else (task-assigned-by-me.rules.ts). */
  createdBy?: string;
  /** Employee ids, comma separated: tasks any of them is on. */
  people?: string;
}

function day(raw: string, what: string): Date {
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) throw new BadRequestException(`${what} is not a date`);
  return d;
}

/**
 * The `where` for a view, and who is asking (for the callers that need "me"). `withStatus` is false for
 * the tiles, which count every status.
 */
export async function taskViewWhere(
  prisma: unknown,
  user: RequestUser,
  q: TaskViewQuery,
  opts: { withStatus: boolean },
): Promise<{ where: Prisma.TaskWhereInput; me: Assigner }> {
  const createdBy = readCreatedBy(q.createdBy);
  if (createdBy.error) throw new BadRequestException(createdBy.error);

  const where: Prisma.TaskWhereInput = {};
  // "Involves this person" = the lead, or one of the people sharing it
  const involves = (empId: string): Prisma.TaskWhereInput => ({
    OR: [{ assignedToId: empId }, { assigneeIds: { has: empId } }],
  });
  // Kept as an AND: a filter's OR written over where.OR would wipe the scope out
  const viewer = await taskViewer(prisma, user.id);
  const and: Prisma.TaskWhereInput[] = [seenTaskWhere(viewer)];

  // Whose tasks: task-sight.ts (owner, 2026-12-10). Management sees every task; every other role is scoped.
  const scope = await taskScopeFor(prisma as never, user);
  if (scope) and.push(taskScopeWhere(scope));
  const me: Assigner = { userId: user.id, employeeId: viewer.employeeId ?? scope?.me ?? null };
  if (createdBy.me) and.push(assignedByMeWhere(me));
  const people = peopleWhere(readPeople(q.people));
  if (people) and.push(people);

  // `?status=overdue` means the one definition of overdue, not the stored status: the nightly roll-over
  // turns that status back into `pending` and moves the due date onto today (owner, 2026-12-01).
  if (opts.withStatus) {
    if (q.status === 'overdue') and.push(overdueTaskWhere(bangkokToday()));
    else if (q.status) where.status = q.status as never;
  }
  if (q.assignedToId && user.role !== 'sales') and.push(involves(q.assignedToId));
  where.AND = and;
  if (q.agencyId) where.agencyId = q.agencyId;
  if (q.tag) where.tag = q.tag;
  if (q.customerName) where.customerName = { contains: q.customerName, mode: 'insensitive' };
  if (q.from || q.to) {
    const due: Prisma.DateTimeNullableFilter = {};
    if (q.from) due.gte = day(q.from, 'From');
    if (q.to) due.lte = day(q.to, 'To');
    where.dueDate = due;
  }
  return { where, me };
}
