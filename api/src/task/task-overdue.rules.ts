import { Prisma } from '@prisma/client';

/**
 * How often an overdue task nags, and when it stops being a digest (owner, 5 October 2026).
 *
 * The ask was: when a task's due date, visit date or calling date arrives and it is not done, show
 * it as overdue and pending, and remind the person every two hours during working hours until they
 * deal with it.
 *
 * Taken literally that is FIVE messages a day per overdue task. Somebody holding six gets thirty,
 * and the predictable result is that they switch notifications off — at which point every reminder
 * in the system stops working, including the ones that matter. That was put to the owner, who
 * settled on:
 *
 *   Day one overdue    a DIGEST, twice a day: one list per person, not one message per task.
 *   Day two onwards    the two-hourly pace, 09:00-18:00.
 *
 * So the pace escalates with how long something has been ignored, which is the behaviour the
 * original ask was reaching for, without training people to mute the system on day one.
 */

/** Working hours the two-hourly reminders are confined to, in Bangkok time. */
export const WORK_START_HOUR = 9;
export const WORK_END_HOUR = 18;

/** The two digest sends on the first day a task is overdue, in Bangkok time. */
export const DIGEST_HOURS = [9, 14];

/** The hours the escalation fires on: every two hours from 09:00 up to and including 17:00. */
export const ESCALATION_HOURS = [9, 11, 13, 15, 17];

export type Pace = 'none' | 'digest' | 'every_two_hours';

/** Whole days between a due date and a day, both as plain YYYY-MM-DD. Negative before it is due. */
export function daysOverdue(dueDate: string | Date | null | undefined, today: string): number | null {
  if (!dueDate) return null;
  const d = typeof dueDate === 'string' ? dueDate.slice(0, 10) : dueDate.toISOString().slice(0, 10);
  const a = Date.parse(`${d}T00:00:00.000Z`);
  const b = Date.parse(`${today}T00:00:00.000Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86400000);
}

/**
 * Which pace a task is on.
 *
 * `none` before the due date and on the day itself — a task due today is not late yet, and nagging
 * someone about work they still have the day to do is how a reminder loses its meaning.
 */
export function paceFor(dueDate: string | Date | null | undefined, today: string): Pace {
  const over = daysOverdue(dueDate, today);
  if (over === null || over <= 0) return 'none';
  return over === 1 ? 'digest' : 'every_two_hours';
}

/** Whether a send should happen at this Bangkok hour, for a given pace. */
export function sendsAt(pace: Pace, hour: number): boolean {
  if (pace === 'digest') return DIGEST_HOURS.includes(hour);
  if (pace === 'every_two_hours') return ESCALATION_HOURS.includes(hour);
  return false;
}

export function withinWorkingHours(hour: number): boolean {
  return hour >= WORK_START_HOUR && hour < WORK_END_HOUR;
}

/**
 * How many messages a single task causes in one day, at each pace. Not used by the sender — it is
 * here so the cost of a change to the hours above is visible, and asserted by the tests.
 */
export function sendsPerDay(pace: Pace): number {
  if (pace === 'digest') return DIGEST_HOURS.length;
  if (pace === 'every_two_hours') return ESCALATION_HOURS.length;
  return 0;
}

// ── What "overdue" means for a task (owner, 2026-12-01) ─────────────────────────────────────────
//
// "The Overdue counter is always 0 - should it count tasks that are past their due date and not
// done?" Yes. It was 0 because of the nightly roll-over (task.service.ts rollOverdueTasks): at 00:05
// Bangkok every unfinished late task has its due date moved ONTO TODAY and the days it was late
// added to `carry_count`. Every reader that asked `dueDate < today` therefore found nothing after
// midnight - the roll-over hid the very tasks it was ageing.
//
// So there is ONE definition, here, and every reader uses it:
//
//   overdue       open (not done, not cancelled)  AND  (carryCount > 0  OR  dueDate < today)
//   days overdue  carryCount + max(0, today - dueDate)
//
// plus one older case kept on purpose: a task whose STATUS is `overdue` (somebody flagged it, or a
// row with no due date the roll-over cannot touch) is overdue too, by at least a day - every reader
// that used to count that status still counts it.
//
// `carry_count` IS the record of lateness - the roll-over is not changed. A done or cancelled task
// may keep its carry_count; it is not open, so it never counts. Re-dating a task (someone sets a new
// due date) clears the carry - see carryAfterRedate - or a task moved to next week would stay
// "overdue" for ever.

/** Statuses that are not open work. Anything else (pending, in_progress, waiting, submitted, overdue) is open. */
export const CLOSED_TASK_STATUSES = ['done', 'cancelled'] as const;

export function isTaskOpen(status: string | null | undefined): boolean {
  return !!status && !(CLOSED_TASK_STATUSES as readonly string[]).includes(status);
}

/** A day as 'YYYY-MM-DD'. `dueDate` is a @db.Date, read back as midnight UTC of its day. */
function dayKey(d: string | Date): string {
  return typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10);
}

export interface OverdueTaskFields {
  status?: string | null;
  dueDate?: string | Date | null;
  carryCount?: number | null;
}

/**
 * How many days a task is overdue on `today` (Bangkok, 'YYYY-MM-DD' or its UTC-midnight Date).
 * 0 = not overdue. A rolled task (due today, carry 3) is 3; a task due 2 days ago never rolled is 2.
 */
export function taskDaysOverdue(t: OverdueTaskFields, today: string | Date): number {
  if (!isTaskOpen(t.status)) return 0;
  const carry = Math.max(0, Number(t.carryCount ?? 0) || 0);
  const gap = t.dueDate ? daysOverdue(t.dueDate, dayKey(today)) ?? 0 : 0;
  const days = carry + Math.max(0, gap);
  return days === 0 && t.status === 'overdue' ? 1 : days;
}

export function isTaskOverdue(t: OverdueTaskFields, today: string | Date): boolean {
  return taskDaysOverdue(t, today) > 0;
}

/**
 * The same rule as a Prisma `where` fragment. It carries its own `OR`, so put it inside an `AND`
 * (or spread it into a where that has no other `OR`).
 */
export function overdueTaskWhere(today: string | Date): Prisma.TaskWhereInput {
  const day = new Date(`${dayKey(today)}T00:00:00.000Z`);
  return {
    status: { notIn: [...CLOSED_TASK_STATUSES] },
    OR: [{ carryCount: { gt: 0 } }, { dueDate: { lt: day } }, { status: 'overdue' }],
  };
}

/**
 * The same rule for raw SQL against "tasks" (unqualified columns). `today` is bound as a parameter.
 */
export function overdueTaskSql(today: string | Date): Prisma.Sql {
  return Prisma.sql`(status::text NOT IN ('done', 'cancelled') AND (COALESCE(carry_count, 0) > 0 OR due_date < ${dayKey(today)}::date OR status::text = 'overdue'))`;
}

/**
 * Writing a due date: the carry belongs to the OLD date. When the day actually changes, the task
 * starts again from the new date - `{ carryCount: 0 }` - and is overdue only if that date has passed
 * (by `today - dueDate`, so nothing is counted twice). Re-saving the same day changes nothing.
 */
export function carryAfterRedate(
  before: string | Date | null | undefined,
  after: string | Date | null | undefined,
): { carryCount: 0 } | Record<string, never> {
  const a = before ? dayKey(before) : null;
  const b = after ? dayKey(after) : null;
  return a === b ? {} : { carryCount: 0 };
}
