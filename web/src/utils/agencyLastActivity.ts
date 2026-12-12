/**
 * Each agency's last activity on the agency list (manager, 2026-12-12: "need to show last visit date,
 * last call date, and the text the seller entered, and filter by category (visit, call, sold, text)
 * so we can see each agency's last activity and whether our team cares for it").
 *
 * The dates come from `GET /agencies/master-stats` (api/src/agency/last-activity.rules.ts says how
 * each is read) and the note from `GET /agencies/latest-notes`. What is here is how the list shows,
 * sorts and filters them. Pure, so a test can run it.
 */
import { businessToday } from './today';

export type LastActivityKind = 'visit' | 'call' | 'text' | 'sale';

export interface LastActivity {
  date: string;
  kind: LastActivityKind;
}

export interface LatestNote {
  text: string;
  /** When it was written, an ISO instant. */
  date: string;
  byName: string | null;
  byUserId: string | null;
  byEmployeeId: string | null;
  kind: string;
}

export const LAST_KIND_LABEL: Record<LastActivityKind, string> = { visit: 'Visit', call: 'Call', text: 'Text', sale: 'Sold' };
export const LAST_KIND_COLOR: Record<LastActivityKind, 'primary' | 'secondary' | 'success' | 'warning'> = {
  visit: 'primary', call: 'secondary', text: 'success', sale: 'warning',
};

/** Where the latest note was written, in words. */
export const NOTE_KIND_LABEL: Record<string, string> = {
  visit_report: 'Visit report',
  conversation: 'Conversation',
  agency_note: 'Note on the agency',
  customer_note: 'Note on a customer',
  office_visit: 'Office visit',
  phone_call: 'Phone call summary',
  matrix: 'Matrix note',
  deal_follow_up: 'Deal follow-up',
};

/** Whole days from `day` (yyyy-mm-dd) to `today`; null when there is no day. Negative for a day ahead. */
export function daysSince(day: string | null | undefined, today: string = businessToday()): number | null {
  if (!day) return null;
  const a = Date.parse(`${day.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${today.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

/** "Today", "Yesterday", "5 days ago", "3 weeks ago", "4 months ago", "2 years ago"; "—" when never. */
export function sinceLabel(day: string | null | undefined, today: string = businessToday()): string {
  const d = daysSince(day, today);
  if (d === null) return '—';
  if (d < 0) return d === -1 ? 'Tomorrow' : `In ${-d} days`;
  if (d === 0) return 'Today';
  if (d === 1) return 'Yesterday';
  const n = (k: number, unit: string) => `${k} ${unit}${k === 1 ? '' : 's'} ago`;
  if (d < 14) return n(d, 'day');
  if (d < 60) return n(Math.floor(d / 7), 'week');
  if (d < 730) return n(Math.floor(d / 30), 'month');
  return n(Math.floor(d / 365), 'year');
}

/** The "Last activity" filter: what the most recent activity was, or how long it has been quiet. */
export const LAST_ACTIVITY_FILTERS: { value: string; label: string }[] = [
  { value: 'visit', label: 'Visit' },
  { value: 'call', label: 'Call' },
  { value: 'text', label: 'Text' },
  { value: 'sale', label: 'Sold' },
  { value: 'quiet30', label: 'No activity in 30 days' },
  { value: 'quiet60', label: 'No activity in 60 days' },
  { value: 'quiet90', label: 'No activity in 90 days' },
];

/**
 * Does an agency pass the "Last activity" filter? Visit / Call / Text / Sold: its most recent activity
 * is of that kind. "No activity in N days": its last activity is more than N days ago, or it has none
 * (an activity exactly N days ago still counts as within them).
 */
export function matchesLastActivity(last: LastActivity | null | undefined, filter: string, today: string = businessToday()): boolean {
  if (!filter) return true;
  const quiet = /^quiet(\d+)$/.exec(filter);
  if (quiet) {
    const d = daysSince(last?.date, today);
    return d === null || d > Number(quiet[1]);
  }
  return last?.kind === filter;
}

/** "Nok · 12 Dec 2026, 15:02 · Note on a customer" - the hover under a note's full text. */
export function noteByline(n: LatestNote, when: string): string {
  return [n.byName ?? 'Unknown', when, NOTE_KIND_LABEL[n.kind] ?? n.kind].filter(Boolean).join(' · ');
}
