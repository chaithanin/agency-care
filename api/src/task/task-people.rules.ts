/**
 * Whose a task is, for every screen that lists one person's work (owner, 2026-12-05: "when we
 * assign task it needs to show in seller calendar schedule and agency matrix as well").
 *
 * A task is everybody's on it: `assignedToId` is the lead and is always set, `assigneeIds` holds
 * everybody, lead included - but older rows and other writers may leave it empty. The calendar,
 * Sale Plan and month view read `assignedToId` alone, so a task given to two people appeared in the
 * lead's calendar and nobody else's. These are the one way to ask.
 */

/**
 * Who a person may put on a task. Acting as sales, only themselves; every other role, anyone. The one
 * rule of TaskService.create, also used for a main task's sub-tasks (owner, 2026-12-16: "a seller may
 * give main-task sub-tasks only to themselves, the same rule as ordinary tasks").
 *
 * `people` and `callerEmployeeId` are EMPLOYEE ids; a caller with no employee record has none, and
 * then acting as sales they may put nobody on a task.
 */
export const SALES_SELF_ONLY = 'Sales can only create tasks for themselves';
export function assignsOthersAsSales(
  user: { activeRole?: string | null }, callerEmployeeId: string | null | undefined, people: (string | null | undefined)[],
): boolean {
  return user.activeRole === 'sales' && people.some((id) => !callerEmployeeId || id !== callerEmployeeId);
}

/** Prisma `where` for the tasks a person is on. */
export function onTaskWhere(employeeId: string) {
  return { OR: [{ assignedToId: employeeId }, { assigneeIds: { has: employeeId } }] };
}

/** Prisma `where` for the tasks any of these people is on. */
export function onAnyTaskWhere(employeeIds: string[]) {
  return { OR: [{ assignedToId: { in: employeeIds } }, { assigneeIds: { hasSome: employeeIds } }] };
}

/** Everybody on a task, lead first, each once; limited to `among` when given. */
export function peopleOnTask(t: { assignedToId?: string | null; assigneeIds?: string[] | null }, among?: Set<string>): string[] {
  const all = [...new Set([t.assignedToId, ...(t.assigneeIds ?? [])].filter(Boolean) as string[])];
  return among ? all.filter((id) => among.has(id)) : all;
}

/**
 * The Agency Matrix letter a task under an agency is shown as, from its type (`tag`). A visit not
 * done yet is a Plan, as for a visit plan; anything the matrix has no letter for is Other.
 */
export function taskMatrixType(
  tag: string | null | undefined, done: boolean,
): 'plan' | 'call' | 'line' | 'visit' | 'visit_us' | 'bring_customer' | 'event' | 'other' {
  const t = String(tag ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (t === 'call' || t === 'call_followup' || t === 'call_appointment') return 'call';
  if (t === 'line' || t === 'line_followup') return 'line';
  if (t === 'visit' || t === 'routine_visit' || t === 'visit_agency' || t === 'site_visit') return done ? 'visit' : 'plan';
  if (t === 'visit_us' || t === 'showroom') return 'visit_us';
  if (t === 'customer' || t === 'bring_customer' || t === 'agency_brings_client') return 'bring_customer';
  if (t === 'event' || t === 'orientation' || t === 'training' || t === 'onboarding') return 'event';
  return 'other';
}
