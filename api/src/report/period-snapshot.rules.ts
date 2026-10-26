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
  closed: { deals: number; units: number; value: number };
  holding: { startedInPeriod: number; liveNow: number; units: number; amount: number };
  basis: { customers: string; closed: string; holding: string };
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
export function holdingTally(holdings: SnapshotHolding[], now: Date): PeriodSnapshot['holding'] {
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
    'Deals closed in the period, from the same rows and won stages as Closed Deals, valued through '
    + 'the same rule.',
  holding:
    'Holdings that STARTED in the period, with the number still live counted as of now — a holding '
    + 'past its expiry is not counted as holding a unit even if its stored status still says active.',
};

/** Re-exported so a caller does not reach into the holding module for the one helper it needs. */
export { effectiveStatus };
