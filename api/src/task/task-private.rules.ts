import { BadRequestException, ForbiddenException, Logger } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@prisma/client';
import { ADMIN_ROLES, RoleHolder, can } from '../common/role-access';
import { AGENCY_TEAM_REQUEST_SOURCE } from '../task-link/task-link.rules';
import { EditableTask, managedIn } from './task-edit.rules';

/**
 * Who may see a task (owner, 2026-12-08: "make options for task to be visible to all manager or only
 * to you and the manager above you").
 *
 * `Task.privateOwnerId` is the EMPLOYEE who keeps the task private. Null - every task made before the
 * option, and every one since that did not ask for it - is seen by every manager, as always.
 *
 * A private task is seen by:
 *   - the person who keeps it private;
 *   - the person they report to (`Employee.reportsToId`, read when asked: a new boss sees it, the old
 *     one no longer does);
 *   - everybody on it, and whoever made it: it is their work.
 * Nobody else, whatever their role. Somebody named with @ on a task may still open it to answer
 * (ManagementService.assertTaskAccess).
 *
 * This only ever takes a task AWAY from somebody. What each screen already refuses (a salesperson
 * reading a colleague's tasks) it goes on refusing: the screens ask this as well as their own rule.
 */
export interface TaskViewer {
  userId: string | null;
  employeeId: string | null;
  /** The employees who report directly to this person. */
  reportIds: string[];
}

export interface PrivateTask {
  privateOwnerId?: string | null;
  assignedToId?: string | null;
  assigneeIds?: string[] | null;
  createdById?: string | null;
}

/** The columns `maySeeTask` reads, for a query that selects. */
export const PRIVATE_TASK_SELECT = { privateOwnerId: true, assignedToId: true, assigneeIds: true, createdById: true } as const;

/** What a list that has nobody to ask for shows: the tasks that are not private. */
export const NOT_PRIVATE = { privateOwnerId: null } satisfies Prisma.TaskWhereInput;

export function maySeeTask(v: TaskViewer, t: PrivateTask): boolean {
  if (!t.privateOwnerId) return true;
  if (v.employeeId) {
    if (t.privateOwnerId === v.employeeId || t.assignedToId === v.employeeId || (t.assigneeIds ?? []).includes(v.employeeId)) return true;
    if (v.reportIds.includes(t.privateOwnerId)) return true;
  }
  // `createdById` is a user id or an employee id, depending on the screen that made the task
  return !!t.createdById && (t.createdById === v.userId || t.createdById === v.employeeId);
}

/** The same rule as a Prisma `where`. It carries its own `OR`, so put it inside an `AND`. */
export function seenTaskWhere(v: TaskViewer): Prisma.TaskWhereInput {
  const ids = [v.userId, v.employeeId].filter(Boolean) as string[];
  return {
    OR: [
      NOT_PRIVATE,
      ...(v.employeeId ? [
        { privateOwnerId: { in: [v.employeeId, ...v.reportIds] } },
        { assignedToId: v.employeeId },
        { assigneeIds: { has: v.employeeId } },
      ] : []),
      ...(ids.length ? [{ createdById: { in: ids } }] : []),
    ],
  };
}

/** A title for a record that outlives the task, or is not tied to it: the audit log. */
const PRIVATE_TITLE = 'Private task';
export const auditTitle = (t: PrivateTask & { title: string }) => (t.privateOwnerId ? PRIVATE_TITLE : t.title);

const logger = new Logger('TaskPrivacy');

/**
 * Who is looking. No user, or a person who cannot be read, sees the tasks that are not private: a
 * failure here hides a private task for a moment, and never shows one.
 *
 * `db` is the Prisma client. It is not typed as one because several services are tested with a
 * hand-made client that has no `employee`, which then simply finds nobody.
 */
export async function taskViewer(db: unknown, userId?: string | null): Promise<TaskViewer> {
  const viewer: TaskViewer = { userId: userId ?? null, employeeId: null, reportIds: [] };
  if (!userId) return viewer;
  try {
    const me = await (db as PrismaClient).employee.findFirst({
      where: { userId }, select: { id: true, directReports: { select: { id: true } } },
    });
    viewer.employeeId = me?.id ?? null;
    viewer.reportIds = (me?.directReports ?? []).map((r) => r.id);
  } catch (e) {
    logger.warn(`Who reports to user ${userId} could not be read: ${(e as Error)?.message ?? e}`);
  }
  return viewer;
}

/** `seenTaskWhere` for a signed-in person, in one step. */
export async function seenBy(db: unknown, userId?: string | null): Promise<Prisma.TaskWhereInput> {
  return seenTaskWhere(await taskViewer(db, userId));
}

/** What the log keeps of a deleted task: who could see a private one, so its history stays theirs. */
export function deletedTaskRecord(t: PrivateTask & { title: string }): Prisma.InputJsonObject {
  if (!t.privateOwnerId) return { before: { title: t.title } };
  const { privateOwnerId, assignedToId, assigneeIds, createdById } = t;
  return {
    before: { title: auditTitle(t) },
    privateTask: { privateOwnerId, assignedToId: assignedToId ?? null, assigneeIds: [...(assigneeIds ?? [])], createdById: createdById ?? null },
  };
}

/**
 * The ids of the private tasks this person may NOT see, for a log that names tasks by id - the
 * deleted ones too: their earlier rows still hold the title and what was said. Decided by
 * `maySeeTask`, not by negating the `where`: in SQL, NOT of a comparison with an empty column is
 * neither true nor false, and the row would slip through.
 */
export async function hiddenTaskIds(db: unknown, userId?: string | null): Promise<string[]> {
  const prisma = db as PrismaClient;
  const [live, deleted] = await Promise.all([
    prisma.task.findMany({ where: { privateOwnerId: { not: null } }, select: { id: true, ...PRIVATE_TASK_SELECT } }),
    prisma.auditLog.findMany({
      where: { entity: 'task', action: 'delete', metadata: { path: ['before', 'title'], equals: PRIVATE_TITLE } },
      select: { entityId: true, metadata: true },
    }),
  ]);
  const gone = deleted.flatMap((l) => {
    const was = (l.metadata as { privateTask?: PrivateTask } | null)?.privateTask;
    return l.entityId && was ? [{ id: l.entityId, ...was }] : [];
  });
  const rows: (PrivateTask & { id: string })[] = [...live, ...gone];
  if (!rows.length) return [];
  const viewer = await taskViewer(db, userId);
  return rows.filter((t) => !maySeeTask(viewer, t)).map((t) => t.id);
}

/** What the forms send, and the pages show. */
export const TASK_VISIBILITY = ['managers', 'private'] as const;
export type TaskVisibility = (typeof TASK_VISIBILITY)[number];
export const visibilityOf = (t: PrivateTask): TaskVisibility => (t.privateOwnerId ? 'private' : 'managers');

/** Why this kind of task cannot be private, or null when it can. */
export function cannotBePrivate(t: Pick<EditableTask, 'tag' | 'helpRequestId' | 'sourceType' | 'workflowInstanceId'>): string | null {
  const owner = managedIn(t);
  // opened for a request that other people decide or answer: they have to find it
  if ((owner && owner !== 'management') || t.sourceType === AGENCY_TEAM_REQUEST_SOURCE) return 'This task belongs to a request that other people work on, so it stays visible to all managers.';
  if (t.workflowInstanceId) return 'This task is a step of a workflow, so it stays visible to all managers.';
  return null;
}

/** Whether this person may keep a task private, and who would still see it. */
export interface PrivateChoice {
  allowed: boolean;
  /** The employee who keeps it private: the person choosing. */
  employeeId: string | null;
  /** The manager above them, when one is set and can sign in. */
  manager: string | null;
  /** Why not, or what to know before choosing it. */
  note: string | null;
}

/**
 * Below management a private task needs somebody above who can see it, or a salesperson could keep
 * work where no manager ever looks. Management with nobody above them may: it is their own plan.
 */
export async function privateChoice(db: unknown, user: RoleHolder & { id: string }): Promise<PrivateChoice> {
  const me = await (db as PrismaClient).employee.findFirst({
    where: { userId: user.id },
    select: { id: true, reportsTo: { select: { name: true, isActive: true, userId: true } } },
  });
  if (!me) return { allowed: false, employeeId: null, manager: null, note: 'Your login has no employee record, so your tasks are visible to all managers.' };
  const above = me.reportsTo?.isActive && me.reportsTo.userId ? me.reportsTo.name : null;
  if (above) return { allowed: true, employeeId: me.id, manager: above, note: null };
  if (can(user, ADMIN_ROLES)) {
    return { allowed: true, employeeId: me.id, manager: null, note: 'No manager is set above you in People, so only you and the people on the task will see it.' };
  }
  return { allowed: false, employeeId: me.id, manager: null, note: 'No manager is set above you in People yet. Ask an admin to set it, then you can keep a task between the two of you.' };
}

/** The `privateOwnerId` to store for what was chosen on a NEW task. */
export async function privateOwnerFor(
  db: unknown, user: RoleHolder & { id: string }, visibility: string | undefined,
  task: Parameters<typeof cannotBePrivate>[0] = {},
): Promise<string | null> {
  if (visibility !== 'private') return null;
  const refusal = cannotBePrivate(task);
  if (refusal) throw new BadRequestException(refusal);
  const choice = await privateChoice(db, user);
  if (!choice.allowed) throw new BadRequestException(choice.note ?? 'This task cannot be private');
  return choice.employeeId;
}

/** May this person change who sees the task? Whoever made it, and whoever keeps it private. */
export function maySetVisibility(v: TaskViewer, t: PrivateTask): boolean {
  if (t.privateOwnerId && t.privateOwnerId === v.employeeId) return true;
  return !!t.createdById && (t.createdById === v.userId || t.createdById === v.employeeId);
}

/**
 * The `privateOwnerId` after an edit, or undefined when the choice did not change. The pages send the
 * choice with every save, so the same choice again is no change - even from somebody who could not
 * have made it.
 */
export async function privateOwnerAfter(
  db: unknown, user: RoleHolder & { id: string }, visibility: string | undefined,
  task: PrivateTask & Parameters<typeof cannotBePrivate>[0],
): Promise<string | null | undefined> {
  if (visibility === undefined || visibility === visibilityOf(task)) return undefined;
  if (!maySetVisibility(await taskViewer(db, user.id), task)) {
    throw new ForbiddenException('Only the person who made this task can change who sees it');
  }
  return privateOwnerFor(db, user, visibility, task);
}
