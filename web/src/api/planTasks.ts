/**
 * The tasks shown beside the visit plans on the Activity Plan (owner, 2026-11-17).
 *
 * FR10 says a created task "appears once in the assignee's schedule, activity plan and calendar".
 * The calendar merged tasks by `dueDate` and My Day listed them; the activity plan read no tasks at
 * all, so a follow-up raised from a deal was missing from the page a salesperson lays their week
 * out on.
 *
 * The one rule worth keeping out of the page is WHICH tasks the seller filter leaves: it is the
 * rule most likely to be quietly wrong, because the two id fields on a task hold different things
 * and this repository has already shipped a bug from mistaking one for the other.
 */

export interface PlanTaskLike {
  /** The owner. An EMPLOYEE id — the same kind `/employees/options` returns. Never a user id. */
  assignedTo?: { id: string } | null;
  /** Everyone responsible, the owner included. Employee ids too. */
  assigneeIds?: string[];
}

/**
 * The tasks belonging to the selected sellers, or all of them when nothing is selected.
 *
 * Shared ownership counts: a task somebody merely shares is still on their week, and leaving it out
 * would make this list quietly disagree with My Day, which uses the same "owner OR assignee" rule.
 *
 * Filtered here rather than by the endpoint because `GET /tasks` takes a single `assignedToId`
 * while this page filters by a set — sending one of several would show a task list that contradicts
 * the plan table directly above it on the same screen.
 */
export function tasksForSellers<T extends PlanTaskLike>(tasks: T[], employeeIds: string[]): T[] {
  // Blanks are dropped from both sides on purpose. A selection built from a form can carry an
  // empty string, and `assignedTo?.id ?? ''` would then match every task that has no owner at
  // all — a seller's filter silently gaining somebody else's unassigned work.
  const wanted = new Set(employeeIds.filter(Boolean));
  if (!wanted.size) return tasks;
  const mine = (id?: string | null) => !!id && wanted.has(id);
  return tasks.filter((t) => mine(t.assignedTo?.id) || (t.assigneeIds ?? []).some(mine));
}
