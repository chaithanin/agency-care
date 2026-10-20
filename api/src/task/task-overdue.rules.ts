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
