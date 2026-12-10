import { broughtACustomer } from '../common/agency-brought';
import { effectiveStatus, isLive } from '../holding/holding.rules';
import type { MangoFreshness } from '../integrations/mango-re/mango-sales.rules';
import { officeVisitKinds } from '../work-ledger/work-ledger.rules';
import type { SalesListRow } from './sales-list.rules';

/**
 * "How many customers do we have this period, how many deals closed, how much is on hold" — the
 * three figures the owner asked every report to carry (2026-10-26).
 *
 * They are computed ONCE, here, and every report draws the same strip from the same endpoint. The
 * alternative — each page counting for itself — is how this codebase ends up with two screens
 * giving a manager two answers to one question, and it has happened enough times to be worth
 * refusing outright.
 */

export interface PeriodSnapshot {
  from: string;
  to: string;
  customers: { total: number; newCustomers: number; agencyBrought: number };
  /**
   * Sold in the period. Since 2026-11-26 these are MANGO's rooms by book date (owner's choice), with
   * `source` saying so; Agency Care's own won deals are the fallback only when Mango is not connected.
   */
  closed: { deals: number; units: number; value: number; cancelled: number; source: 'mango' | 'agency_care' };
  /**
   * The Holding / Reservation bucket of the deal board, as it stands NOW (owner, 2026-11-26) — not
   * for the period, whatever dates the page shows, and labelled so (2026-12-10: a one-day report of
   * 7 December and a week's report both said 8, under their own dates). `enteredInPeriod` is the part
   * of it that entered the column inside the period; `startedInPeriod` is that same count under its old
   * name. `roomsGone` counts the deals whose room the unit list already has as booked or sold: they
   * should have moved on to a sale, and are the "not up to date" part of the figure.
   */
  holding: {
    liveNow: number; holding: number; reservation: number; enteredInPeriod: number;
    startedInPeriod: number; units: number; amount: number; roomsGone: number;
  };
  /**
   * How current each figure is. The customers and the deal board are read live; Mango is a copy of
   * Mango, read five times a day, and `mango` says when each company was last read (null when Mango
   * is not connected). `asOf` is when this answer was made: the moment "on hold now" means.
   */
  freshness: { asOf: string; mango: MangoFreshness | null };
  basis: { customers: string; closed: string; holding: string };
}

/** Mango's totals for the period, as the strip shows them. */
export function closedFromMango(t: { rooms: number; value: number; cancelled: number }): PeriodSnapshot['closed'] {
  return { deals: t.rooms, units: t.rooms, value: t.value, cancelled: t.cancelled, source: 'mango' };
}

export interface SnapshotVisit {
  leadId?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  customerKind?: string | null;
  agencyId?: string | null;
  broughtCustomer?: string | null;
  visitType?: string | null;
  purpose?: string | null;
}

/**
 * Was a customer on this office visit? (2026-12-10: "this data is not correct")
 *
 * The figure counted every office visit as a customer, so an agent who came to the office alone was
 * counted under the name the visit is filed under — the 12 "customers" of 7 December took in agencies
 * that CRM 360 lists, that same day, as come without a customer. It is the work ledger's answer now (`officeVisitKinds`):
 * a visit is a customer's when it is Have Customer or Old Customer. An agency alone, an orientation
 * without a customer and a new agency met for the first time are not, and are counted under "They
 * visited us" and "New agency" instead.
 */
export function isCustomerVisit(v: SnapshotVisit): boolean {
  const kinds = officeVisitKinds(v);
  return kinds.includes('have_customer') || kinds.includes('old_customer');
}

/**
 * One customer is one person, not one visit.
 *
 * A customer who came in three times in the period is one customer. The identity is the lead
 * record when there is one, and otherwise the name with the phone number beside it — a name alone
 * merges two different people who happen to share one, which overstates nothing but understates the
 * count, and that is the error that matters here. A visit with neither a lead nor a name cannot be
 * identified at all and is counted as its own customer rather than silently merged into one blank.
 */
export function customerIdentity(v: SnapshotVisit, index: number): string {
  if (v.leadId) return `lead:${v.leadId}`;
  const name = (v.customerName ?? '').trim().toLowerCase();
  const phone = (v.customerPhone ?? '').replace(/\D/g, '');
  if (!name && !phone) return `unidentified:${index}`;
  return `person:${name}|${phone}`;
}

/** The visits of customers, in the order given: what the figure counts and its list shows. */
export function customerVisits<V extends SnapshotVisit>(visits: readonly V[]): V[] {
  return visits.filter(isCustomerVisit);
}

/** "By agency" is the CRM 360 answer to "Did the agency bring a customer?" (common/agency-brought). */
export function customerTally(visits: SnapshotVisit[]): PeriodSnapshot['customers'] {
  const seen = new Set<string>();
  const newOnes = new Set<string>();
  const broughtBy = new Set<string>();
  customerVisits(visits).forEach((v, i) => {
    const id = customerIdentity(v, i);
    seen.add(id);
    if (v.customerKind === 'new') newOnes.add(id);
    if (broughtACustomer(v)) broughtBy.add(id);
  });
  return { total: seen.size, newCustomers: newOnes.size, agencyBrought: broughtBy.size };
}

/** Of the deals on hold now, those whose room the unit list already has as booked or sold. */
export function roomsGoneCount(rows: readonly { roomsGone?: readonly string[] | null }[]): number {
  return rows.filter((r) => (r.roomsGone?.length ?? 0) > 0).length;
}

/**
 * Deals closed, from the same closed-won rows and the same valuation as Closed Deals and the sales
 * list. Nothing here re-decides what a deal is worth.
 */
export function closedTally(rows: SalesListRow[]): PeriodSnapshot['closed'] {
  return {
    deals: rows.length,
    units: rows.reduce((n, r) => n + (r.units || 0), 0),
    value: rows.reduce((n, r) => n + (r.value || 0), 0),
    cancelled: 0,
    source: 'agency_care',
  };
}

export interface SnapshotHolding {
  status: string;
  expiresAt?: Date | null;
  holdingAmount?: number | null;
  startedInPeriod: boolean;
}

/**
 * Holding is two different questions and both get asked, so both are answered.
 *
 *  - **started in this period** — how much holding work was done, which belongs beside the other
 *    period figures.
 *  - **live now** — how many units are actually tied up at this moment, which is what somebody
 *    looking at inventory needs and does NOT depend on the date range at all.
 *
 * "Live" is `isLive` from the holding rules, so a holding stored as active whose expiry has passed
 * is not counted as holding a unit. Reading the stored status directly would keep counting it.
 */
/**
 * The Holding Units table, tallied. NOT what the strip shows since 2026-11-26 — that table is empty in
 * practice and the owner chose the deal board's Holding / Reservation column (deals/holding-bucket.rules.ts).
 * Kept, with its tests, for the Holding Units page and in case that table comes into use.
 */
export function holdingTally(holdings: SnapshotHolding[], now: Date): { startedInPeriod: number; liveNow: number; units: number; amount: number } {
  let startedInPeriod = 0;
  let liveNow = 0;
  let amount = 0;
  for (const h of holdings) {
    if (h.startedInPeriod) {
      startedInPeriod += 1;
      amount += h.holdingAmount ?? 0;
    }
    if (isLive(h.status, h.expiresAt ?? null, now)) liveNow += 1;
  }
  // one holding is one unit; the field is `room`, and a holding never covers two
  return { startedInPeriod, liveNow, units: liveNow, amount };
}

/** Kept with the figures so a reader never has to guess which question a number answers. */
export const PERIOD_SNAPSHOT_BASIS = {
  customers:
    'Distinct customers who came to us during the period, from the office visits — a customer who '
    + 'visited three times counts once. Identified by their lead record, or by name and phone when '
    + 'there is none. An agent who came without a customer, an orientation without one and a new '
    + 'agency are visits, not customers, and are not counted here.',
  closed:
    'Rooms booked in Mango in the period (by book date), cancellations not counted, valued at the net '
    + 'price — the same figures as the Mango sales report. Cancelled: rooms Mango cancelled in the '
    + 'period. Mango is read five times a day (06:00, 10:00, 13:00, 16:00 and 19:00) and the time of '
    + 'the last read is shown beside the figure. When Mango is not connected, the deals moved to a won '
    + 'stage in Agency Care are shown instead.',
  holding:
    'Deals sitting in the Holding / Reservation column of the deal board right now, whatever dates the '
    + 'report shows — the same deals the CRM 360° card lists — and how many of them entered that '
    + 'column during the period. A deal whose room the unit list already has as booked or sold is '
    + 'counted, and flagged: it should have moved on to a sale.',
};

/** Which figure the drill-down is listing. */
export type SnapshotFigure = 'customers' | 'closed' | 'holding';
export function isSnapshotFigure(v: unknown): v is SnapshotFigure {
  return v === 'customers' || v === 'closed' || v === 'holding';
}

/** Re-exported so a caller does not reach into the holding module for the one helper it needs. */
export { effectiveStatus };
