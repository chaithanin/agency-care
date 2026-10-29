/**
 * Agency activity or customer activity? (owner, 2026-10-29: "separate between agency report visit
 * or calls or any activities to customer report, now all reports come together")
 *
 * The Office Visits report mixes two things that are read by different people for different
 * reasons. A visit from an agency's agent — with or without an appointment, or a brand-new agency
 * walking in — is a record of the agency relationship. A walk-in customer, a call, an online chat
 * is a record of a customer. Printing them in one table makes both harder to read and neither
 * easy to total.
 *
 * ## Why the entry token decides, and not `visitType`
 *
 * Two columns could answer this, which is exactly the shape of bug this codebase keeps producing:
 *
 *   - `purpose` carries an ENTRY TOKEN as its first comma-separated part — `agency_appointment`,
 *     `old_customer`, `direct_call`. It is what the form asks for first, what every row has, and
 *     what the Type column on screen already shows.
 *   - `visitType` (`agency_visit|site_visit|customer_visit|other`) was added later for the Visit
 *     sheet. It is nullable and most rows do not carry it.
 *
 * If both decided, the same row could be agency in one report and customer in another. So the
 * entry token decides, here, once — the column the reader is already looking at. `visitType` is
 * not consulted at all; when it is backfilled and trustworthy, this is the one function to change.
 *
 * A row whose token is missing or unrecognised is **not** quietly filed under either one. It is
 * `unclassified`, and the report shows it as its own group. Dropping it would make two reports that
 * do not add up to the one they replaced, and nobody would see which rows went missing.
 */

export type ActivityScope = 'agency' | 'customer' | 'unclassified';

/** Entry tokens that mean "this was about an agency". Legacy keys included — history must classify. */
export const AGENCY_ENTRY_KEYS = [
  'agency_appointment', 'agency_no_appointment', 'new_agency',
  'agency_brings', 'agency', // legacy
] as const;

/** Entry tokens that mean "this was about a customer". Legacy keys included. */
export const CUSTOMER_ENTRY_KEYS = [
  'old_customer', 'online', 'direct_call',
  'walk_in', 'repeat_customer', // legacy
] as const;

const AGENCY = new Set<string>(AGENCY_ENTRY_KEYS);
const CUSTOMER = new Set<string>(CUSTOMER_ENTRY_KEYS);

/**
 * Which report a row belongs in.
 *
 * `purpose` holds the entry token and the purposes together, comma-separated, in that order. Only
 * the entry tokens are consulted, wherever they sit: a purpose like `sign_agreement` says what was
 * done, not who it was with, and a row could carry several purposes.
 */
export function activityScope(purpose?: string | null): ActivityScope {
  const parts = String(purpose ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.some((p) => AGENCY.has(p))) return 'agency';
  if (parts.some((p) => CUSTOMER.has(p))) return 'customer';
  return 'unclassified';
}

export const SCOPE_LABELS: Record<ActivityScope, string> = {
  agency: 'Agency activity',
  customer: 'Customer activity',
  unclassified: 'Not classified',
};

/**
 * Whose closer is on this row (owner, 2026-10-29: "need to show closer name").
 *
 * The report showed "-" in every Closer cell. The column was never broken: it reads the closer
 * named ON THE VISIT, and most visits name none — the person filling the form is the salesperson,
 * and the closer is on the deal.
 *
 * So the deal's closer is used when the visit names nobody, and **the row says which it is**. A
 * name with no provenance would be worse than the dash: somebody would read "Closer: Anna" as
 * "Anna was at this meeting", which is a different claim from "Anna closes this deal". The report
 * marks an inherited name, and the two can never be confused.
 *
 * One rule, returned with its source, so the table and every export say the same thing.
 */
export type CloserSource = 'visit' | 'deal' | null;

export function closerFor(
  visitCloserId?: string | null,
  dealCloserId?: string | null,
): { closerId: string | null; source: CloserSource } {
  if (visitCloserId) return { closerId: visitCloserId, source: 'visit' };
  if (dealCloserId) return { closerId: dealCloserId, source: 'deal' };
  return { closerId: null, source: null };
}

/** How an inherited name is written, everywhere it is written. */
export function closerLabel(name: string | null | undefined, source: CloserSource): string {
  if (!name) return '-';
  return source === 'deal' ? `${name} (deal closer)` : name;
}
