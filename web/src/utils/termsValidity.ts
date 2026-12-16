/**
 * Standard Terms: where a set stands against its valid dates, and the from–to search over them
 * (owner's feedback of 15 Dec 2026, #17). Imports nothing from React, so a test can hold it to
 * the server's own rule (api/src/agency-promotion/terms.rules.ts `termsCondition`).
 *
 * Dates are `yyyy-mm-dd` days. Either may be missing: no valid-from = valid from whenever, no
 * valid-to = valid until replaced.
 */

export interface TermsDates {
  validFrom?: string | null;
  validTo?: string | null;
}

export type TermsCondition = 'open' | 'in_effect' | 'not_yet' | 'expired';

const day = (d?: string | null) => (d ? d.slice(0, 10) : '');

/** The condition mark on a row: not yet valid, valid, or past its valid-to. No dates = `open`. */
export function termsCondition(t: TermsDates, today: string): TermsCondition {
  const from = day(t.validFrom);
  const to = day(t.validTo);
  if (from && from > today) return 'not_yet';
  if (to && to < today) return 'expired';
  return from || to ? 'in_effect' : 'open';
}

export const CONDITION_MARK: Record<TermsCondition, { label: string; color: 'success' | 'info' | 'warning' | 'default' }> = {
  in_effect: { label: 'Valid now', color: 'success' },
  open: { label: 'No end date', color: 'default' },
  not_yet: { label: 'Not valid yet', color: 'info' },
  expired: { label: 'Expired', color: 'warning' },
};

/**
 * The from–to search: does the set's valid period touch the searched one? Open ends reach as far
 * as they need to, so a set with no dates is in every search. A search with neither end is no
 * search at all.
 */
export function termsInRange(t: TermsDates, from?: string, to?: string): boolean {
  const a = day(t.validFrom);
  const b = day(t.validTo);
  if (to && a && a > to) return false;
  if (from && b && b < from) return false;
  return true;
}

/** "1 Jan 2027 – 31 Dec 2027", "From 1 Jan 2027", "Until 31 Dec 2027", or '' with no dates. */
export function validityLabel(t: TermsDates, fmt: (d: string) => string): string {
  const a = day(t.validFrom);
  const b = day(t.validTo);
  if (a && b) return `${fmt(a)} – ${fmt(b)}`;
  if (a) return `From ${fmt(a)}`;
  if (b) return `Until ${fmt(b)}`;
  return '';
}

/** The same check the server makes before it saves. */
export function validityError(t: TermsDates): string {
  const a = day(t.validFrom);
  const b = day(t.validTo);
  return a && b && b < a ? 'The valid-to date cannot be before the valid-from date' : '';
}
