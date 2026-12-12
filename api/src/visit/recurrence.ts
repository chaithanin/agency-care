/**
 * Recurring plans (#activity-overhaul) — turns "every day / week / month / N days until X" into the
 * list of plan dates. Dates are calendar dates (UTC midnight, like `visit_plans.plan_date`).
 * A hard cap keeps a typo ("until 2099") from generating thousands of rows.
 */
export const MAX_RECURRENCES = 120;

export type Recurrence = 'daily' | 'weekly' | 'monthly' | 'custom';

export function recurringDates(
  start: string | Date,
  until: string | Date,
  freq: string | undefined,
  intervalDays?: number,
): Date[] {
  const first = new Date(start);
  const last = new Date(until);
  if (isNaN(first.getTime()) || isNaN(last.getTime())) return isNaN(first.getTime()) ? [] : [first];
  const out: Date[] = [];
  let i = 0;
  let cur = new Date(first);
  while (cur <= last && out.length < MAX_RECURRENCES) {
    out.push(new Date(cur));
    i += 1;
    cur = new Date(first);
    if (freq === 'daily') cur.setUTCDate(first.getUTCDate() + i);
    else if (freq === 'weekly') cur.setUTCDate(first.getUTCDate() + 7 * i);
    else if (freq === 'custom') cur.setUTCDate(first.getUTCDate() + Math.max(1, intervalDays ?? 7) * i);
    else {
      // monthly: anchor on the original day-of-month and clamp (31 Jan → 28/29 Feb, not 3 Mar)
      const day = first.getUTCDate();
      cur.setUTCDate(1);
      cur.setUTCMonth(first.getUTCMonth() + i);
      const dim = new Date(Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth() + 1, 0)).getUTCDate();
      cur.setUTCDate(Math.min(day, dim));
    }
  }
  return out;
}
