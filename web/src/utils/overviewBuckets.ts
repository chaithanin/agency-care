/**
 * Which figure on the Activity Calendar overview an item is counted under - pure, so it can be
 * tested against the server that does the counting (asked 2026-11-18: "make the numbers
 * clickable to see the data behind them").
 *
 * The six figures and the list under them come from ONE response (`GET /appointments/dashboard`):
 * the counts, and every appointment and visit plan in the period. So a click can filter the list
 * already on the page - no second request that could disagree with the figure. What must match is
 * the rule that sorts an item into a figure, and that rule is the server's
 * (appointment.controller.ts, `dashboard`):
 *
 *   appointment   counted under its own status - confirmed, pending, completed, no_show,
 *                 cancelled. Any other status (waiting_confirmation, rescheduled, checked_in) is
 *                 in the period's total and under no other figure.
 *   visit plan    done -> completed, cancelled -> cancelled, anything else -> pending
 *
 * A test runs the server's `dashboard` on fixture data and checks that filtering its own list by
 * this rule gives exactly each of its figures.
 */

export type OverviewBucket = 'confirmed' | 'pending' | 'completed' | 'no_show' | 'cancelled';
/** `all` is the period's total - every item in the list. */
export type OverviewFilter = OverviewBucket | 'all';

const APPOINTMENT_BUCKETS: readonly string[] = ['confirmed', 'pending', 'completed', 'no_show', 'cancelled'];

export function overviewBucketOf(item: { sourceType?: string | null; status?: string | null }): OverviewBucket | null {
  const status = String(item.status ?? '');
  if (item.sourceType === 'site_visit') {
    if (status === 'done') return 'completed';
    if (status === 'cancelled') return 'cancelled';
    return 'pending';
  }
  return APPOINTMENT_BUCKETS.includes(status) ? (status as OverviewBucket) : null;
}

export function inOverviewFilter(item: { sourceType?: string | null; status?: string | null }, filter: OverviewFilter): boolean {
  return filter === 'all' || overviewBucketOf(item) === filter;
}

/** "Showing 25 cancelled of 472" - what the list says while a figure is selected. */
export function overviewFilterLine(filter: OverviewFilter, shown: number, total: number): string {
  if (filter === 'all') return '';
  const word: Record<OverviewBucket, string> = {
    confirmed: 'confirmed', pending: 'pending', completed: 'completed', no_show: 'no-show', cancelled: 'cancelled',
  };
  return `Showing ${shown} ${word[filter]} of ${total}`;
}

/**
 * The period the overview counts: the dates typed on it, else the Calendar tab's period (as it
 * was before the overview had its own dates). A blank end takes the start, so one date is one day.
 * An end before the start is an error to show, not a request to send - the server would answer it
 * with an empty period, and "0 appointments" reads as a fact about the business.
 */
export function overviewRange(from: string, to: string, fallback: { from: string; to: string }): { from: string; to: string; error: string | null } {
  if (!from && !to) return { ...fallback, error: null };
  const f = from || to;
  const t = to || from;
  if (t < f) return { from: f, to: t, error: 'The "To" date is before the "From" date.' };
  return { from: f, to: t, error: null };
}
