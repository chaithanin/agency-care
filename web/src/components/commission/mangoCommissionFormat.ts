import type { Problem, RateSource } from '../../api/salesCommission';

/**
 * Small words and formats shared by the "From Mango sales" commission view's parts.
 *
 * Mango's dates are plain days (yyyy-mm-dd). They are written out by hand rather than through
 * `new Date(...)`, which reads a bare day as UTC midnight and shows the day before anywhere west of
 * Greenwich.
 */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-05-04" -> "04 May 2026"; blank -> "—". */
export function dayLabel(ymd: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd ?? '');
  return m ? `${m[3]} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : '—';
}

/** "2026-05-04" -> "04 May", for a chart's axis. */
export function shortDayLabel(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  return m ? `${m[3]} ${MONTHS[Number(m[2]) - 1]}` : ymd;
}

export const n = (v: number) => v.toLocaleString('en-US');

export const PROBLEM_LABEL: Record<Problem, string> = {
  needs_link: 'Not linked to an agency',
  name_shared: 'Name shared by several agencies',
  type_not_set: 'Agency type not set',
};

export const PROBLEM_HINT: Record<Problem, string> = {
  needs_link: 'No register agency is linked to this Mango agent, so there is no rate. Link it on Agencies > Agency Sales.',
  name_shared: 'More than one register agency has this name, so it is not guessed. Link the right one by hand on Agencies > Agency Sales.',
  type_not_set: 'The agency has no type (Company or Freelance), so no rate applies. Set it on the agency\'s page: Edit > 2. Agreement Information.',
};

export const RATE_SOURCE_LABEL: Record<RateSource, string> = {
  contract: 'Contract rate',
  default: 'Company default for its type',
  expired_default: 'Default: the agreement had expired by the sale',
  no_type: 'Agency type not set',
};
