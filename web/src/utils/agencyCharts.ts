/**
 * The charts under Top performers on Agency Report & Score (owner, 2026-12-25): their words, and the
 * dates they count. Pure.
 *
 * The owner chose (2026-12-25) that the charts follow the page's period. The page offers all years,
 * years, or a From–To; the charts are counted like the Management Dashboard, which takes one From–To
 * of at most MAX_RANGE_DAYS (api/src/intelligence/intelligence.rules.ts). So a period the charts
 * cannot count says so instead of showing other dates.
 */
import type { AgencyChartKey } from '../api/intelligence';
import type { PeriodChoice } from './agencyScores';

/** The longest From–To the charts count: MAX_RANGE_DAYS of api/src/intelligence/intelligence.rules.ts. */
export const CHART_MAX_DAYS = 400;

const DAY = 86_400_000;
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY) + 1;

export const TOO_LONG = `These charts count up to ${CHART_MAX_DAYS} days at a time. Choose one year, or a From – To, to see them.`;
export const NOT_YET = 'This period has not started yet, so there is nothing to count.';

export type ChartRange = { from: string; to: string; problem: null } | { from: null; to: null; problem: string };

const refused = (problem: string): ChartRange => ({ from: null, to: null, problem });

/**
 * The From–To the charts count for the page's period, up to today. Several years are one span: when
 * the years picked skip one, the span would count it too, so it is refused like a long span.
 */
export function chartRangeOf(p: PeriodChoice, today: string): ChartRange {
  let from: string;
  let to: string;
  if (p.kind === 'all') return refused(TOO_LONG);
  if (p.kind === 'years') {
    const ys = [...p.years].sort((a, b) => a - b);
    if (!ys.length) return refused(TOO_LONG);
    if (ys[ys.length - 1] - ys[0] + 1 !== ys.length) return refused(TOO_LONG);
    from = `${ys[0]}-01-01`;
    to = `${ys[ys.length - 1]}-12-31`;
  } else {
    from = p.from;
    to = p.to;
  }
  if (to > today) to = today;
  if (from > to) return refused(NOT_YET);
  if (days(from, to) > CHART_MAX_DAYS) return refused(TOO_LONG);
  return { from, to, problem: null };
}

export interface ChartInfo {
  title: string;
  hint: string;
  /** What the bar counts, for the tooltip: "Calls and messages: 4". */
  measure: string;
  /** The words of `extra`, in the order shown. */
  extra?: [string, string][];
  /** The chart counts money too: the tooltip shows it, and a bar's label beside the count. */
  money?: string;
}

export const CHART_INFO: Record<AgencyChartKey, ChartInfo> = {
  communications: {
    title: 'Calls and messages',
    hint: 'Which agencies we called or messaged, and which seller did it.',
    measure: 'Calls and messages',
    extra: [['calls', 'Calls'], ['texts', 'Messages']],
  },
  visits: { title: 'Visits we made', hint: 'Our salespeople at the agency\'s office.', measure: 'Visits' },
  visited_us: { title: 'They visited us', hint: 'Agencies at our office or showroom.', measure: 'Visits to us' },
  customers: { title: 'Customers brought', hint: 'Customers each agency introduced, each counted once.', measure: 'Customers' },
  customers_by_project: {
    title: 'Customers by project', hint: 'The projects those customers asked about, and the agencies that brought them.', measure: 'Customers',
  },
  sales: { title: 'Units sold by agency', hint: 'Won deals on the deal board, by sale date: units and sales value.', measure: 'Units sold', extra: [['deals', 'Deals']], money: 'Sales value' },
  sales_by_project: { title: 'Units sold by project', hint: 'The same sales by project, with the sellers and agencies.', measure: 'Units sold', extra: [['deals', 'Deals']], money: 'Sales value' },
  holdings: {
    title: 'Holding and reservation by agency', hint: 'Deals on hold on the deal board now, with their price: the dates do not change it.',
    measure: 'Deals on hold', extra: [['holding', 'Holding'], ['reservation', 'Reservation']], money: 'Price',
  },
  holdings_by_project: {
    title: 'Holding and reservation by project', hint: 'The same deals by project, with the sellers and agencies.',
    measure: 'Deals on hold', extra: [['holding', 'Holding'], ['reservation', 'Reservation']], money: 'Price',
  },
};
