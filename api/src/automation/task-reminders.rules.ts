/**
 * Who a task reminder goes to (FR08, 2026-10-12).
 *
 * THE GAP: both task reminder crons grouped by `assignedToId` alone.
 *
 *     prisma.task.groupBy({ by: ['assignedToId'], ... })
 *
 * A task can have several people on it - `assigneeIds` holds all of them - and the task LIST
 * already respects that: `OR: [{ assignedToId: empId }, { assigneeIds: { has: empId } }]`. So a
 * co-assignee could see the task on their own page and never once be reminded about it. The
 * requirement puts it as "apply these rules to assigned users, not only sellers".
 *
 * ── Why the union, and why it is not optional ─────────────────────────────────
 *
 * `assigneeIds` is written only by `TaskService.create`, and the column defaults to `[]`. Every
 * task created before the field existed therefore has an EMPTY array while still having a real
 * `assignedToId`. Counting from `assigneeIds` alone would silently stop reminding the owners of
 * every one of those older tasks - a regression that would look like "the reminders just stopped
 * for some people" and would be very hard to trace back here.
 *
 * So the recipient set is always the union, deduped. A task with no assignee at all contributes
 * nobody rather than an empty-string key.
 */

export interface TaskAssignees {
  assignedToId?: string | null;
  assigneeIds?: string[] | null;
}

/** Everyone responsible for one task: the primary assignee plus any co-assignees, each once. */
export function assigneesOf(task: TaskAssignees): string[] {
  const out = new Set<string>();
  const primary = (task.assignedToId ?? '').trim();
  if (primary) out.add(primary);
  for (const raw of task.assigneeIds ?? []) {
    const id = (raw ?? '').trim();
    if (id) out.add(id);
  }
  return [...out];
}

/**
 * How many of these tasks each person is responsible for.
 *
 * One task shared by three people counts once FOR EACH of them, because the message is "you have
 * N tasks" and all three do. That is the opposite of the visit rule, where a shared visit counts
 * once for the company - the difference is that this is a personal reminder, not a company total.
 */
export function tallyByAssignee(tasks: TaskAssignees[]): { empId: string; n: number }[] {
  const counts = new Map<string, number>();
  for (const t of tasks ?? []) {
    for (const id of assigneesOf(t)) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return [...counts.entries()].map(([empId, n]) => ({ empId, n }));
}
