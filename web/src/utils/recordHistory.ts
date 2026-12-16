/**
 * Agencies → Scores: the dates a list of records is read for, and the history of the customer or the
 * deal behind a record, by seller and closer (owner, 2026-12-15). Pure rules; the API suite runs them.
 */
import type { ActivityEntry } from '../components/deal/dealActivity';
import { findActivity } from '../components/deal/dealActivity';
import { rangeIsValid } from './agencyScores';
import { businessYmd } from './today';

// ── From – To ───────────────────────────────────────────────────────────────

export interface FromTo { from: string; to: string }
export const NO_DATES: FromTo = { from: '', to: '' };

/**
 * A day somebody has finished choosing. A date box being typed into passes through the years 0002,
 * 0020 and 0202 on the way to 2026; none of those is a day to ask the server for.
 */
const chosen = (day: string) => /^2\d{3}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day));

/**
 * The days to read: both as chosen; with only a From, up to today; with only a To, since the first
 * record. `null` while nothing is chosen; `'backwards'` when From is after To, which is said on the
 * page and never sent.
 */
export function readDates(d: FromTo, today: string): FromTo | null | 'backwards' {
  const from = chosen(d.from) ? d.from : '';
  const to = chosen(d.to) ? d.to : '';
  if (!from && !to) return null;
  const range = { from: from || '2000-01-01', to: to || (from > today ? from : today) };
  return rangeIsValid(range.from, range.to) ? range : 'backwards';
}

/** Is a yyyy-mm-dd day within the dates chosen? Everything is, while none are; a record with no day is in none. */
export function dayWithin(day: string | null | undefined, range: FromTo | null | 'backwards'): boolean {
  if (!range) return true;
  if (range === 'backwards' || !day) return false;
  return day >= range.from && day <= range.to;
}

// ── The history behind a record ─────────────────────────────────────────────

export type WorkRole = 'seller' | 'closer';
export const ROLE_LABELS: Record<WorkRole, string> = { seller: 'Seller', closer: 'Closer' };

export type HistoryEntry = ActivityEntry & { roles: WorkRole[]; dealId: string | null };

export interface HistoryPerson {
  key: string; userId: string | null; name: string; photoUrl: string | null; roles: WorkRole[]; count: number; last: string | null;
}

export interface RecordHistory {
  customer: { id: string; name: string } | null;
  agencyId: string | null;
  deals: { id: string; title: string; bookingNo: string; stage: string }[];
  people: HistoryPerson[];
  entries: HistoryEntry[];
  /** A source was longer than one answer carries. */
  cut: boolean;
  /** Sources that could not be read. */
  missing: string[];
}

/** What to ask for; null when the record names neither a customer nor a deal, so has no such history. */
export function historyParams(r: { customerId?: string | null; dealId?: string | null }): Record<string, string> | null {
  const p = { ...(r.customerId ? { customerId: r.customerId } : {}), ...(r.dealId ? { dealId: r.dealId } : {}) };
  return Object.keys(p).length ? p : null;
}

export const entryPerson = (e: Pick<HistoryEntry, 'byId' | 'byName'>) => e.byId || `name:${(e.byName ?? '').trim()}`;

export interface HistoryFilter {
  query: string;
  role: WorkRole | null;
  /** One person, by `HistoryPerson.key`. */
  person: string | null;
  dates: FromTo | null | 'backwards';
}

export function filterHistory(entries: readonly HistoryEntry[], f: HistoryFilter): HistoryEntry[] {
  const found = new Set(findActivity([...entries], f.query, 'all').map((e) => e.id));
  return entries.filter((e) => found.has(e.id)
    && (!f.role || e.roles.includes(f.role))
    && (!f.person || entryPerson(e) === f.person)
    && dayWithin(businessYmd(e.at), f.dates));
}

/**
 * Where an entry is opened to be read in full, changed or commented on: an office visit on its own
 * page, what happened on a deal on the deal, what is kept on the customer on the customer.
 */
export function entryLink(e: Pick<HistoryEntry, 'id' | 'dealId'>, customerId: string | null | undefined): string | null {
  const visit = /^visit-(.+)$/.exec(e.id);
  if (visit) return `/office-visits?open=${encodeURIComponent(visit[1])}`;
  if (e.dealId) return `/deals?open=${encodeURIComponent(e.dealId)}`;
  return customerId ? `/customers/${encodeURIComponent(customerId)}` : null;
}
