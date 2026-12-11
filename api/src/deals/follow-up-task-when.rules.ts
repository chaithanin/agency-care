import { parseDayUTC } from '../common/day-range';
import { dayAndTime } from '../seller-follow-up/seller-follow-up.rules';
import { carryAfterRedate } from '../task/task-overdue.rules';

/**
 * The day and time of a deal's follow-up task (2026-12-11), worked out from the deal's Next
 * follow-up.
 *
 * Two faults this fixes, both found while building the follow-up rules (owner, 2026-12-09, 53.jpg):
 *
 *  - **The wrong day.** The task's `due_date` is a calendar day (`@db.Date`). It was given the raw
 *    instant, so the database kept that instant's UTC day. Bangkok is UTC+7, so a follow-up set
 *    between 00:00 and 06:59 landed on the day before.
 *  - **No time.** The task had no `due_time`, so the reminder that rings a task at its time
 *    (`TaskService.ringTasksAtTheirTime`) never rang a deal's follow-up. Every task for a deal now
 *    needs a time (task-due.rules.ts), and this one carries the deal's.
 *
 * Both are the Bangkok day and time the seller chose (`dayAndTime`), stored the way every other
 * task stores them.
 */
export interface FollowUpTaskWhen { dueDate: Date; dueTime: string }

export function followUpTaskWhen(at: Date): FollowUpTaskWhen {
  const { date, time } = dayAndTime(at);
  return { dueDate: parseDayUTC(date)!, dueTime: time };
}

const dayKey = (d: Date | string | null | undefined) =>
  (d == null ? null : typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));

/**
 * What to write on the task for the follow-up at `at`, given what the task says now (null for a new
 * task).
 *
 * A new moment (another day or another time) can ring again: `time_reminded_at` is cleared, as
 * TaskService does when a task is moved by hand. Moving to another day also clears the lateness
 * the nightly roll-over carried (`carryAfterRedate`). Saving the deal again with the same follow-up
 * changes neither, so nothing rings twice.
 */
export function followUpTaskMoment(
  existing: { dueDate: Date | string | null; dueTime: string | null } | null,
  at: Date,
): FollowUpTaskWhen & { timeRemindedAt?: null; carryCount?: 0 } {
  const when = followUpTaskWhen(at);
  if (!existing) return when;
  const moved = dayKey(existing.dueDate) !== dayKey(when.dueDate) || (existing.dueTime ?? null) !== when.dueTime;
  return {
    ...when,
    ...(moved ? { timeRemindedAt: null } : {}),
    ...carryAfterRedate(existing.dueDate, when.dueDate),
  };
}
