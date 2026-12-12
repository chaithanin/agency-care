import type { Sight } from '../common/customer-sight';
import { ANOTHER_SELLERS_CUSTOMER } from './customers-brought.rules';

/**
 * Customer sight on the agency's history, for the entries it showed before 2026-12-12 (owner,
 * 2026-12-10: "every seller can only see this customer and agency list, only if we add him to deals").
 *
 * Opening an agency does not open its customers (common/customer-sight.ts). The history listed every
 * customer of the agency to anyone who could open it: each lead with its phone and a link to it, the
 * photos kept on each lead, and each customer office visit with its note, result and photos. The
 * agency's "Customers brought" tab, decided the same day, keeps another seller's customer on the list
 * as a row - its name and what happened with the agency - and holds back its phone, its link and
 * anything written about it (customers-brought.rules.ts `rowInSight`, "Another seller's customer").
 * The history now does the same:
 *
 *   lead           kept; no phone, no link to the customer
 *   lead photos    left out: a photo is the customer's record itself, and only its own reader opens it
 *   office visit   kept; no note, result, photos or link
 *   appointment    kept; no purpose
 *
 * Bookings, deposits and Venio deals are left as they are: "Customers brought" shows a customer's
 * deals to the agency's reader too; a deposit belongs to an agency being signed up, not to a customer
 * (deposits.service.ts); and Venio deals follow the agency (venio.service.ts). The entries added on
 * 2026-12-12 - customer notes, calls about a customer, deal follow-ups - are not masked but left out
 * (agency.service.ts getTimeline): what they are is what was written.
 *
 * A company viewer (manager, admin, super_admin) sees everything, as before.
 */

export { ANOTHER_SELLERS_CUSTOMER };

/** An office visit about the agency itself - its staff came in, or a new agency - is the agency's, not a customer's. */
export function isAgencyOfficeVisit(purpose: string | null | undefined): boolean {
  const p = (purpose ?? '').trim().toLowerCase();
  return p === 'new_agency' || p.startsWith('agency');
}

/**
 * May the viewer read this office visit's details? A visit about the agency itself, yes. Otherwise when
 * its customer is in their sight (`seenLeadIds`, read with `leadInSight`), or when they are on the
 * visit - one of its sales, or who recorded it.
 */
export function officeVisitInSight(
  sight: Sight,
  v: { purpose?: string | null; leadId?: string | null; saleId?: string | null; saleIds?: readonly string[] | null; createdById?: string | null },
  seenLeadIds: ReadonlySet<string>,
): boolean {
  if (sight.all) return true;
  if (isAgencyOfficeVisit(v.purpose)) return true;
  if (v.leadId && seenLeadIds.has(v.leadId)) return true;
  return [v.saleId, ...(v.saleIds ?? []), v.createdById].some((id) => !!id && sight.userIds.includes(id));
}

/** An appointment has no customer record: the viewer's when they are its sale or made it. */
export function appointmentInSight(sight: Sight, a: { saleId?: string | null; createdById?: string | null }): boolean {
  if (sight.all) return true;
  return [a.saleId, a.createdById].some((id) => !!id && sight.userIds.includes(id));
}

/** What a masked entry of each kind holds back. Anything else on it stays. */
const HELD_BACK: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  lead: { phone: null, leadId: null },
  office_visit: { visitId: null, note: null, result: null, photos: [], photoCount: 0 },
  appointment: { purpose: null },
};

/**
 * The entry's details as another seller's customer shows them: the held-back fields emptied, and
 * `masked` with the label the page shows (the "Customers brought" one). An unknown kind keeps all of
 * its details - it is not a customer's.
 */
export function maskedMetadata(type: string, metadata: Record<string, unknown> | null | undefined): Record<string, unknown> {
  const held = HELD_BACK[type];
  if (!held) return { ...(metadata ?? {}) };
  return { ...(metadata ?? {}), ...held, masked: true, maskedLabel: ANOTHER_SELLERS_CUSTOMER };
}
