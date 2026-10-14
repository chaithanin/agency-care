/**
 * "Notify on ... due date changes" (FR08) — pure rules.
 *
 * ── What was already there ───────────────────────────────────────────────────
 *
 * FR08's other three triggers were built: `task_assigned` fires when a task is created or somebody
 * is added to one, `task_overdue_daily` and `task_overdue_escalation` chase it afterwards, and the
 * overdue jobs read `dueDate` at run time - so FR08's "rescheduling changes future reminders" was
 * already satisfied for free. What nobody was told is the RESCHEDULING ITSELF. A manager could pull
 * a task's due date forward by a week and the person who has to do it would find out only when the
 * overdue reminder arrived, late, for a deadline they never saw.
 *
 * ── Why the comparison is by DAY ─────────────────────────────────────────────
 *
 * `dueDate` is a timestamp, and the edit form sends a date. Saving an unchanged form re-parses the
 * same date into a new Date object, so comparing instants (or object identity) would announce a
 * change that nobody made - a notification that is wrong in the quietest way, because the reader
 * cannot tell it is noise. The day string is what the user set and what the reminder reads, so the
 * day string is what decides.
 *
 * No Prisma and no I/O here.
 */

export function dayOf(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  const date = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

/**
 * Did the deadline move?
 *
 * Setting a date where there was none, clearing one, and moving one all count. Re-saving the same
 * day does not, however the two values are typed.
 */
export function dueDateChanged(
  before: Date | string | null | undefined,
  after: Date | string | null | undefined,
): boolean {
  return dayOf(before) !== dayOf(after);
}

/**
 * Who hears about it: everybody responsible for the task, except whoever moved it.
 *
 * The actor already knows - they did it - and telling people their own actions is how a
 * notification list becomes something people stop reading. `assignedToId` and `assigneeIds`
 * overlap by design (the owner is always in the list), so the result is de-duplicated.
 */
export function dueChangeRecipients(
  task: { assignedToId?: string | null; assigneeIds?: string[] | null },
  actorEmployeeId?: string | null,
): string[] {
  const all = [task.assignedToId, ...(task.assigneeIds ?? [])].filter(Boolean) as string[];
  return [...new Set(all)].filter((id) => id !== actorEmployeeId);
}

export const dueChangeTitle = 'Task due date changed';

/**
 * The message says both dates, because "the due date changed" without them sends the reader to
 * look it up - and the one thing they need is whether it got sooner.
 */
export function dueChangeBody(input: {
  title: string;
  before: Date | string | null | undefined;
  after: Date | string | null | undefined;
  byName?: string | null;
}): string {
  const from = dayOf(input.before);
  const to = dayOf(input.after);
  const who = input.byName ? ` by ${input.byName}` : '';
  if (!from && to) return `${input.title}\nA due date was set${who}: ${to}`;
  if (from && !to) return `${input.title}\nThe due date was removed${who} (it was ${from})`;
  const sooner = from && to && to < from ? ' - sooner than before' : '';
  return `${input.title}\nDue date moved${who}: ${from} → ${to}${sooner}`;
}
