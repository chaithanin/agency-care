/**
 * Did the agency bring a customer on this office visit?
 *
 * The rule was settled on the CRM 360 screen and is written down here so the Sales Dashboard cannot
 * answer the same question differently — the recurring bug in this codebase is two places deciding
 * one thing with two rules.
 *
 * It is STRICTLY the explicit answer to "Did the agency bring a customer?". A blank is not inferred
 * from anything else: the visitor's name is mandatory on every visit, so it cannot stand in as a
 * proxy, and an unanswered visit is counted in NEITHER column. That keeps the agency table
 * reconciled with the branch donuts beside it, which is the whole reason the rule is this narrow.
 */
export interface BroughtCustomerFields {
  agencyId?: string | null;
  broughtCustomer?: string | null;
}

/** An agency visit where the answer was recorded as yes. */
export function broughtACustomer(v: BroughtCustomerFields): boolean {
  return !!v.agencyId && v.broughtCustomer === 'yes';
}

/** An agency visit where the answer was recorded as no. Blank is neither this nor the above. */
export function broughtNoCustomer(v: BroughtCustomerFields): boolean {
  return !!v.agencyId && v.broughtCustomer === 'no';
}

/** The line a screen prints so nobody reconciles this against a wider count at a meeting. */
export const BROUGHT_CUSTOMER_BASIS =
  'Counts office visits where "Did the agency bring a customer?" was answered yes. '
  + 'Visits where nobody answered are counted in neither column, so this is never the same as the '
  + 'total number of agency visits.';
