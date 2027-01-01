import type { Prisma } from '@prisma/client';
import { canManageRecords, MGMT_RECORD_ROLES } from '../common/mgmt-records-access';
import { can, type RoleHolder } from '../common/role-access';
import { taskDaysOverdue } from '../task/task-overdue.rules';

/**
 * My Day for management (owner, 2026-12-04: "why does Lennie's My Day show nothing" → "make My Day
 * show executives their Tasks and Meetings too").
 *
 * My Day was built for field sales: visit plans, office visits and gallery appointments. Someone who
 * runs the business (Lennie: role admin, position Businessman) has no visit plans, so the page was
 * empty most days while their real work - Management tasks and meetings - lived on other pages.
 *
 * Who counts as management is the rule that already says who manages Meetings and Company Documents
 * (common/mgmt-records-access.ts): role manager / admin / super_admin, or position Businessman /
 * Agency Support Manager. Everyone else's My Day is unchanged.
 */
export function showsManagementWork(person: RoleHolder | null | undefined, position?: string | null): boolean {
  return canManageRecords(person, position);
}

/**
 * Somebody else's day that is not management's (owner, 2027-01-01: a manager picks a salesperson on
 * Today and "the Tasks and Meetings tiles vanish"). It shows that person's own tasks and meetings
 * instead of nothing. A person's own day that is not management's is unchanged: their tasks are the
 * tiles above the tabs, which now follow the person on screen.
 */
export function showsPersonWork(management: boolean, viewerUserId: string, targetUserId: string): boolean {
  return !management && viewerUserId !== targetUserId;
}

/**
 * The tasks on such a day: every task given to them by a person - any manual kind, not only the
 * Management board's - and not the system's automatic reminders (`type` auto / ai), which have their
 * own sections and pages.
 */
export const PERSON_TASKS = { type: 'manual' } satisfies Prisma.TaskWhereInput;

/**
 * The month's New Agency Target (owner, 2027-01-01: a manager with no plan was shown "New Agency
 * Target 2", the sales default). A target set in the person's monthly plan always shows; without one
 * the default is a salesperson's only. null = no figure.
 */
export function newAgencyTargetOf(planTarget: number | null | undefined, position: string | null | undefined, salesDefault: number): number | null {
  if (planTarget != null) return planTarget;
  return position === 'sales' ? salesDefault : null;
}

/**
 * May the VIEWER see the task list on this day? The task page's own read rule
 * (ManagementService.assertTaskAccess): the person themself, or a manager / admin / super_admin.
 * Anyone else who may open the day (a closer looking at a teammate) gets the meetings, which every
 * signed-in account reads, but not tasks they could not open.
 */
export function viewerMayReadTasks(viewer: RoleHolder & { id: string }, targetUserId: string): boolean {
  return viewer.id === targetUserId || can(viewer, MGMT_RECORD_ROLES);
}

/** Open work, as the Management page counts it (`overdue` is an older status that is still open). */
export const OPEN_TASK_STATUSES = ['pending', 'in_progress', 'waiting', 'submitted', 'overdue'] as const;

/**
 * The tasks on one person's day. The same shape as the office visits above them on the page:
 *   - OPEN work due on or before the last day of the range, or with no due date - late work always
 *     shows, and the nightly roll-over moves a late task's due date onto today anyway;
 *   - DONE work finished inside the range, as the record of the day.
 * `board` is the Management board's own filter (MGMT_TASKS): work a person was given, not the system's
 * automatic call and report reminders, which have their own sections and pages.
 */
export function managementTasksWhere(
  employeeId: string,
  board: Prisma.TaskWhereInput,
  lastDay: Date,
  doneIn: { gte: Date; lt: Date },
): Prisma.TaskWhereInput {
  return {
    AND: [
      board,
      { OR: [{ assignedToId: employeeId }, { assigneeIds: { has: employeeId } }] },
      {
        OR: [
          { status: { in: [...OPEN_TASK_STATUSES] }, OR: [{ dueDate: null }, { dueDate: { lte: lastDay } }] },
          // `doneAt` is written by approval; older ways of closing a task left it empty
          { status: 'done', OR: [{ doneAt: doneIn }, { doneAt: null, updatedAt: doneIn }] },
        ],
      },
    ],
  };
}

/**
 * Meetings on the days of the range that this person attends or recorded. `meetingDate` is a DATE,
 * compared with the range's UTC-midnight day keys like a visit plan's `planDate`.
 */
export function meetingsWhere(employeeId: string, userId: string, firstDay: Date, lastDay: Date): Prisma.MeetingWhereInput {
  return {
    deletedAt: null,
    meetingDate: { gte: firstDay, lte: lastDay },
    OR: [{ attendeeIds: { has: employeeId } }, { createdById: userId }],
  };
}

interface DayTask {
  status: string;
  dueDate: Date | null;
  carryCount?: number | null;
}

/** Late first (most days late at the top), then by due date; finished work last. */
export function orderTasks<T extends DayTask>(rows: T[], today: Date): T[] {
  const late = (t: T) => taskDaysOverdue(t, today);
  const due = (t: T) => (t.dueDate ? new Date(t.dueDate).getTime() : Number.MAX_SAFE_INTEGER);
  return [...rows].sort((a, b) =>
    Number(a.status === 'done') - Number(b.status === 'done')
    || late(b) - late(a)
    || due(a) - due(b));
}
