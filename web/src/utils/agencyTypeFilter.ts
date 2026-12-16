/**
 * The Type filter on the Agencies list (owner, 2026-12-15).
 *
 * An agency is a company or a freelancer (`agencyType`, unset until somebody sets it), and may also
 * be an online agency (`isOnline`, its own flag beside the type). So "Online" is a filter of its
 * own rather than a third type: an online company is found under both Company and Online - the
 * same groups a promotion can be issued to.
 */

export const TYPE_NONE = '__none__';

export const AGENCY_TYPE_FILTERS: readonly { value: string; label: string }[] = [
  { value: 'company', label: 'Company' },
  { value: 'freelance', label: 'Freelance' },
  { value: 'online', label: 'Online' },
  { value: TYPE_NONE, label: 'Type not set' },
];

export function matchesAgencyType(a: { agencyType?: string | null; isOnline?: boolean | null }, filter: string): boolean {
  if (!filter) return true;
  if (filter === 'online') return a.isOnline === true;
  if (filter === TYPE_NONE) return !a.agencyType;
  return a.agencyType === filter;
}
