import { effectiveStatus, isLive } from '../holding/holding.rules';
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
   * The Holding / Reservation bucket of the deal board, as it stands now (owner, 2026-11-26), with
   * how many of those entered it inside the period. `startedInPeriod` is that same count, kept under
   * its old name for any reader that still asks for it.
   */
  holding: {
    liveNow: number; holding: number; reservation: number; enteredInPeriod: number;
    startedInPeriod: number; units: number; amount: number;
  };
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

export function customerTally(visits: SnapshotVisit[]): PeriodSnapshot['customers'] {
  const seen = new Set<string>();
  const newOnes = new Set<string>();
  const broughtBy = new Set<string>();
  visits.forEach((v, i) => {
    const id = customerIdentity(v, i);
    seen.add(id);
    if (v.customerKind === 'new') newOnes.add(id);
    if (v.agencyId && v.broughtCustomer === 'yes') broughtBy.add(id);
  });
  return { total: seen.size, newCustomers: newOnes.size, agencyBrought: broughtBy.size };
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
    'Distinct customers who came in during the period — a customer who visited three times counts '
    + 'once. Identified by their lead record, or by name and phone when there is none.',
  closed:
    'Rooms booked in Mango in the period (by book date), cancellations not counted, valued at the net '
    + 'price — the same figures as the Mango sales report. When Mango is not connected, the deals '
    + 'moved to a won stage in Agency Care are shown instead.',
  holding:
    'Deals sitting in the Holding / Reservation column of the deal board right now — the same deals '
    + 'the CRM 360° card lists — and how many of them entered that column during the period.',
};

/** Which figure the drill-down is listing. */
export type SnapshotFigure = 'customers' | 'closed' | 'holding';
export function isSnapshotFigure(v: unknown): v is SnapshotFigure {
  return v === 'customers' || v === 'closed' || v === 'holding';
}

/** Re-exported so a caller does not reach into the holding module for the one helper it needs. */
export { effectiveStatus };
