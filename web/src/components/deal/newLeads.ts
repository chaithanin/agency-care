/**
 * "New leads - no deal yet", the first column of the Online Pipeline (2026-12-12). The customers come
 * ready from the server (api/src/deals/new-leads.rules.ts); here they become words. A `.ts` file, so
 * the api suite can test it.
 */
import type { CardLeadSource } from './dealCard';

export interface NewLeadCard {
  /** The customer's id: the name opens /customers/:id, Create Deal posts to /deals/from-lead/:id. */
  id: string;
  name: string;
  /** When the customer reached out: the source's own time, else when the record was made. */
  arrivedAt: string;
  phone: string | null; mobile: string | null; email: string | null;
  nationality: string | null;
  projects: string[];
  leadSource: CardLeadSource | null;
  sellers: { id: string; name: string | null; left: boolean }[];
  /** An old record can hold only a seller's name. */
  sellerName: string | null;
}

export interface NewLeadsColumnData {
  /** False while a filter only a deal can answer is set: the column is hidden, not shown unfiltered. */
  shown: boolean;
  hiddenBy: string[];
  /** Every customer that matches, not only the cards sent; null when not read. */
  count: number | null;
  cap: number;
  truncated: boolean;
  /** The read failed: the column says so rather than show "none". */
  unavailable?: boolean;
  items: NewLeadCard[];
}

export const NEW_LEADS_TITLE = 'New leads — no deal yet';

/** "1 new lead", "12 new leads". */
export const newLeadsText = (n: number) => `${n} new lead${n === 1 ? '' : 's'}`;

/** What the board's header adds after its deal totals, e.g. " · 12 new leads"; '' when the column is not counted. */
export function newLeadsHeader(c: NewLeadsColumnData | null | undefined): string {
  if (!c?.shown || c.unavailable || c.count == null) return '';
  return ` · ${newLeadsText(c.count)}`;
}

/** The line under the column's title. */
export function newLeadsSubtitle(c: NewLeadsColumnData): string {
  if (c.unavailable || c.count == null) return 'Could not be read';
  const n = `${c.count} ${c.count === 1 ? 'lead' : 'leads'}`;
  return c.truncated ? `${n} · newest ${c.items.length} shown` : n;
}

/** Why the column is not there, while a filter only a deal can answer is set. */
export function newLeadsHiddenText(hiddenBy: string[]): string {
  return `New leads with no deal yet are hidden while filtering by ${hiddenBy.join(', ')}: those filters apply to deals only.`;
}
