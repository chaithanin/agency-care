/**
 * Units sold on the Management Dashboard: ONE list, each unit once (owner, 2026-12-27, replacing the
 * 2026-12-24 choice to keep the two apart):
 *
 *   "Mango + missing deals" - every room Mango sold in the period (by book date, cancelled ones left
 *   out), plus every won deal on our deal board that Mango does not have. A won deal Mango has is
 *   counted once, as Mango's room on Mango's book date, whatever period that is in; a won deal Mango
 *   has only as CANCELLED is not a sale and is left out (the page says how many).
 *
 * Mango names no agency on a sale, so the agency of a Mango room is looked for, in this order (owner,
 * 2026-12-27, "all sources, in order"), and every row says where it came from:
 *
 *   1. our deal on the same room;
 *   2. the room's agency in Booking (what the work ledger already used);
 *   3. our customer with the same name - their customer record, else their deal, else their office
 *      visit (a name two customers share with different agencies gives none: picking one would credit
 *      the wrong agency);
 *   4. the Mango sales report a manager uploaded (Agency Sales), which carries Mango's agent - an
 *      agency, never a person.
 *
 * The agent (the agency's own salesperson) comes from the same source when it has one: the deal's
 * agent, the agency staff met on the office visit. Pure: the service and sold-agency.reads.ts read.
 */
import { customerKey } from '../agency-sales/agency-sales.rules';

export type AgencyFrom = 'deal' | 'booking' | 'customer' | 'customer_deal' | 'customer_visit' | 'mango_report';

export const AGENCY_FROM_LABEL: Record<AgencyFrom, string> = {
  deal: 'Our deal',
  booking: 'Booking (the room)',
  customer: 'Our customer (same name)',
  customer_deal: "Customer's deal (same name)",
  customer_visit: "Customer's office visit (same name)",
  mango_report: 'Mango sales report',
};

/** Where a sold unit is recorded. */
export type SoldSource = 'mango' | 'deal';
export const SOLD_SOURCE_LABEL: Record<SoldSource, string> = { mango: 'Mango contract', deal: 'Deal board only' };

/** An agency found for a sale: `agencyId` null when the name is not one of our agencies. */
export interface AgencyHit { agencyId: string | null; agencyName: string | null; agentName: string | null; from: AgencyFrom }

const filled = (h: AgencyHit | null | undefined): h is AgencyHit => !!h && !!(h.agencyId || h.agencyName?.trim());

/**
 * The first source that names an agency, in the order given. When it names no agent, a later source
 * that names the SAME agency lends its agent - never one of another agency.
 */
export function firstAgency(hits: readonly (AgencyHit | null | undefined)[]): AgencyHit | null {
  const first = hits.find(filled);
  if (!first) return null;
  if (first.agentName?.trim() || !first.agencyId) return first;
  const lender = hits.find((h) => filled(h) && h !== first && h.agencyId === first.agencyId && h.agentName?.trim());
  return lender ? { ...first, agentName: lender.agentName } : first;
}

/**
 * One agency from the records found for one customer name: only when they all name the same agency.
 * The agent is the first named for that agency.
 */
export function onlyAgency(found: readonly { agencyId: string | null; agentName?: string | null }[], from: AgencyFrom): AgencyHit | null {
  const ids = [...new Set(found.map((x) => x.agencyId).filter((x): x is string => !!x))];
  if (ids.length !== 1) return null;
  const agentName = found.find((x) => x.agencyId === ids[0] && x.agentName?.trim())?.agentName?.trim() ?? null;
  return { agencyId: ids[0], agencyName: null, agentName, from };
}

/**
 * The words of a name worth searching the database by: the ones of three letters or more, title left
 * out. The match itself is `customerKey` equality, done after the read.
 */
export function nameWords(name: string | null | undefined): string[] {
  const words = String(name ?? '')
    .replace(/^(mister|madam|miss|mrs|mr|ms|dr|khun)(\.\s*|\s+)/i, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3);
  // the longest first: one word is enough to find the name, and the longest finds the fewest others
  return [...new Set(words)].sort((a, b) => b.length - a.length || a.localeCompare(b));
}

/** The key two spellings of one customer share (agency-sales.rules `customerKey`). */
export const nameKey = (name: string | null | undefined) => customerKey(name);

/** How a won deal stands against Mango. */
export type InMango = 'yes' | 'cancelled' | 'no';

/**
 * The one list of units sold: Mango's rooms, then the won deals Mango does not have. Returns the deals
 * left out because Mango has them only as cancelled, for the page to say so.
 */
export function mergeSold<T extends { id: string }>(mango: readonly T[], deals: readonly T[], inMango: (deal: T) => InMango): { sales: T[]; cancelledInMango: T[] } {
  const sales: T[] = [...mango];
  const cancelledInMango: T[] = [];
  for (const d of deals) {
    const where = inMango(d);
    if (where === 'no') sales.push(d);
    else if (where === 'cancelled') cancelledInMango.push(d);
  }
  return { sales, cancelledInMango };
}
