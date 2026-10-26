import { broughtACustomer } from '../common/agency-brought';
import type { SalesListRow } from './sales-list.rules';

/**
 * "On the agencies page, let me search for who brings customers and who sells" (owner, 2026-10-26).
 *
 * The agency list was pure master data — name, code, zone, grade — so the two questions a manager
 * actually opens it with could not be asked of it at all. These are the two answers, per agency,
 * over a period.
 *
 * Both come from rules that already exist: a customer brought is `broughtACustomer` (the CRM 360
 * rule), and a deal closed is a closed-won `SalesListRow` (the Closed Deals rule, with its
 * valuation). Nothing is counted a second way here.
 *
 * NOT the same as the Agency Activity Report, which has a `bringCustomers` of its own: that one is
 * copied out of the Agency Info Form, so it is what the agency SAYS about itself. This is what they
 * actually did. The two can disagree, and when they do the measured one is the answer — which is
 * why this is a separate figure under a separate name rather than an edit to that report.
 */

export interface AgencyActivityRow {
  agencyId: string;
  customersBrought: number;
  visits: number;
  dealsClosed: number;
  closedValue: number;
  closedUnits: number;
  lastVisitAt: string | null;
}

export interface ActivityVisit {
  agencyId?: string | null;
  broughtCustomer?: string | null;
  visitAt: Date | string;
}

/**
 * One row per agency that did ANYTHING in the period — a visit or a sale. An agency that did
 * nothing is absent rather than a row of zeros: the page already lists every agency from the master
 * data, so a zero row here would only be a second, emptier copy of that list.
 */
export function agencyActivityRows(
  visits: ActivityVisit[],
  deals: SalesListRow[],
): AgencyActivityRow[] {
  const map = new Map<string, AgencyActivityRow>();
  const get = (id: string) => {
    const existing = map.get(id);
    if (existing) return existing;
    const fresh: AgencyActivityRow = {
      agencyId: id, customersBrought: 0, visits: 0,
      dealsClosed: 0, closedValue: 0, closedUnits: 0, lastVisitAt: null,
    };
    map.set(id, fresh);
    return fresh;
  };

  for (const v of visits) {
    if (!v.agencyId) continue;
    const row = get(v.agencyId);
    row.visits += 1;
    if (broughtACustomer(v)) row.customersBrought += 1;
    const at = new Date(v.visitAt).toISOString();
    if (!row.lastVisitAt || at > row.lastVisitAt) row.lastVisitAt = at;
  }

  for (const d of deals) {
    if (!d.agencyId) continue;
    const row = get(d.agencyId);
    row.dealsClosed += 1;
    row.closedValue += d.value || 0;
    row.closedUnits += d.units || 0;
  }

  return [...map.values()].sort((a, b) =>
    b.closedValue - a.closedValue
    || b.customersBrought - a.customersBrought
    || a.agencyId.localeCompare(b.agencyId));
}

/** What the page prints beside the two columns, so neither is mistaken for the other. */
export const AGENCY_ACTIVITY_BASIS =
  'Customers brought counts office visits where "Did the agency bring a customer?" was answered '
  + 'yes. Deals closed counts deals closed in the period and credited to the agency, from the same '
  + 'rows as Closed Deals. An agency can bring customers without closing, and can close a deal in '
  + 'a period it did not visit in.';
