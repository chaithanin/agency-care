/**
 * Which figure on the Activity Calendar overview an item is counted under - pure, so it can be
 * tested against the server that does the counting (asked 2026-11-18: "make the numbers
 * clickable to see the data behind them").
 *
 * The figures (six, plus Overdue since 2026-11-18) and the list under them come from ONE response (`GET /appointments/dashboard`):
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
/**
 * `all` is the period's total - every item in the list. `overdue` is a figure of its own that
 * OVERLAPS the buckets (an overdue item is also pending or confirmed), so it is never summed.
 */
export type OverviewFilter = OverviewBucket | 'overdue' | 'all';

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

/**
 * OVERDUE (owner, 2026-11-18: "search by ... pending, completed, overdue"): an item that is still
 * open - not completed, not cancelled, not a no-show (a visit plan: not done, not cancelled) - whose
 * date is before TODAY IN BANGKOK. An item dated today is not overdue, however late it is.
 *
 * `today` is the server's Bangkok day (`dashboard.today`), not the browser's clock, so the list and
 * the figure cannot disagree around midnight. The server's half of this rule is
 * api/src/appointment/overview-filters.ts; a test runs both on the same rows.
 */
const CLOSED_BUCKETS: readonly (OverviewBucket | null)[] = ['completed', 'cancelled', 'no_show'];

/** The day part of a @db.Date as it arrives - an ISO string over JSON, a Date in a test. */
function dayOf(d: unknown): string {
  if (!d) return '';
  return d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);
}

export function isOverdue(item: { sourceType?: string | null; status?: string | null; apptDate?: unknown }, today: string): boolean {
  if (!today) return false;
  if (CLOSED_BUCKETS.includes(overviewBucketOf(item))) return false;
  const day = dayOf(item.apptDate);
  return day !== '' && day < today;
}

export function inOverviewFilter(
  item: { sourceType?: string | null; status?: string | null; apptDate?: unknown },
  filter: OverviewFilter,
  today = '',
): boolean {
  if (filter === 'all') return true;
  if (filter === 'overdue') return isOverdue(item, today);
  return overviewBucketOf(item) === filter;
}

/** The overview's Status filter - the figures, as a choice. Applied on the server to every count. */
export const OVERVIEW_STATUS_OPTIONS: readonly { key: Exclude<OverviewFilter, 'all'>; label: string }[] = [
  { key: 'pending', label: 'Pending' },
  { key: 'confirmed', label: 'Confirmed' },
  { key: 'completed', label: 'Completed' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'no_show', label: 'No Show' },
  { key: 'cancelled', label: 'Cancelled' },
];

/** "Showing 25 cancelled of 472" - what the list says while a figure is selected. */
export function overviewFilterLine(filter: OverviewFilter, shown: number, total: number): string {
  if (filter === 'all') return '';
  const word: Record<Exclude<OverviewFilter, 'all'>, string> = {
    confirmed: 'confirmed', pending: 'pending', completed: 'completed', no_show: 'no-show', cancelled: 'cancelled',
    overdue: 'overdue',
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
