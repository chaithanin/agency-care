/**
 * How late a visit plan is.
 *
 * The Visit Plans page shows a row per plan with a Status chip, and nothing anywhere said how long
 * a plan had been sitting at "Pending" — a plan two days late and one from June looked identical.
 *
 * The tile above that table reads "Overdue Follow-up", which is a different thing entirely: it
 * counts CUSTOMER LEADS whose `nextFollowUpAt` has passed, not plans. That is why it read 1,272
 * over a table of 28 plans. The tile keeps counting what it always counted, under a name that says
 * so, and a second tile now counts the plans — using the rule below, so the number above the table
 * and the rows inside it mean the same thing.
 */

/** Plans in these states are finished with, however old they are. */
export const SETTLED_PLAN_STATUS = ['done', 'cancelled'] as const;

/**
 * Plans in these states are still expected to happen — `rescheduled` and `postponed` included,
 * because a plan moved to "some other day" with no new date is exactly the kind that goes quiet.
 */
export function isPlanSettled(status: string | null | undefined): boolean {
  return (SETTLED_PLAN_STATUS as readonly string[]).includes(String(status ?? ''));
}

/** Calendar days, which is what `plan_date` is: a date column, with no time of day to drift on. */
function dayNumber(d: Date | string): number {
  const iso = typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10);
  return Math.floor(Date.parse(`${iso}T00:00:00.000Z`) / 86400000);
}

/**
 * Whole days late, or 0 when it is not late.
 *
 * Today is not late, and neither is tomorrow — a plan is overdue the day AFTER its date, which is
 * the same boundary the "Today's Visits" tile uses to decide a plan belongs to today.
 */
export function overdueDays(
  plan: { planDate: Date | string; status?: string | null },
  today: Date = new Date(),
): number {
  if (isPlanSettled(plan.status)) return 0;
  const diff = dayNumber(today) - dayNumber(plan.planDate);
  return diff > 0 ? diff : 0;
}

export function isPlanOverdue(
  plan: { planDate: Date | string; status?: string | null },
  today: Date = new Date(),
): boolean {
  return overdueDays(plan, today) > 0;
}

/** "3 days overdue" / "1 day overdue" — the words the row shows. */
export function overdueLabel(days: number): string {
  if (days <= 0) return '';
  return `${days} day${days === 1 ? '' : 's'} overdue`;
}
