/**
 * The charts under Top performers on Agency Report & Score (owner, 2026-12-25): their words, and the
 * dates they count. Pure.
 *
 * The owner chose (2026-12-25) that the charts follow the page's period. The page offers all years,
 * years, or a From–To; the charts are counted like the Management Dashboard, which takes one From–To
 * of at most MAX_RANGE_DAYS (api/src/intelligence/intelligence.rules.ts). So a period the charts
 * cannot count says so instead of showing other dates.
 */
import type { AgencyChart, AgencyChartBar, AgencyChartKey, OverviewAnswer } from '../api/intelligence';
import type { DateRange } from '../components/dateRangePresets';
import type { PeriodChoice } from './agencyScores';
import { formatDate } from './format';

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

/**
 * Under "Visits we made" in the Totals of Agency Report & Score: office visits keyed in by sellers
 * (common/reporting-metrics physicalVisitWhere, the Agency Score's count). The chart box of the same
 * name also counts the appointments and Matrix ticks that were never keyed in as a plan.
 */
export const VISITS_TOTAL_NOTE = 'Office visits keyed in by sellers.';

export const CHART_INFO: Record<AgencyChartKey, ChartInfo> = {
  communications: {
    title: 'Calls and messages',
    hint: 'Which agencies we called or messaged, and which seller did it.',
    measure: 'Calls and messages',
    extra: [['calls', 'Calls'], ['texts', 'Messages']],
  },
  // each of the two visit numbers says what it counts (owner, 2026-12-30: "Add a short note to both"): the box
  // reads the work ledger, which also has the site-visit appointments that took place and the V ticks on the Matrix
  visits: { title: 'Visits we made', hint: 'Office visits keyed in, plus finished visit appointments and Matrix visit ticks.', measure: 'Visits' },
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

// ─── the dates of every box, or of one (owner, 2026-12-26) ─────────────────────────────────────────
//
// "search ... from this date to this date for all the categories individually ... And 1 total for all
// or for single category": one From–To for every chart (the page's period until another is picked),
// and any box can count its own.

export const NO_DAYS = 'Choose a From day and a To day.';
export const BACKWARDS = 'Choose a From day on or before the To day.';

/** A From–To picked for the charts or for one box, checked as the page's is: up to today, at most CHART_MAX_DAYS. */
export function datesRangeOf(r: DateRange, today: string): ChartRange {
  if (!r.from || !r.to) return refused(NO_DAYS);
  if (r.from > r.to) return refused(BACKWARDS);
  return chartRangeOf({ kind: 'range', from: r.from, to: r.to }, today);
}

export const sameDates = (a: DateRange | null | undefined, b: DateRange | null | undefined) => !!a && !!b && a.from === b.from && a.to === b.to;

/** "1 Dec 2026 – 26 Dec 2026". */
export const datesText = (r: DateRange) => `${formatDate(r.from)} – ${formatDate(r.to)}`;

/** The charts the dates do not change: the deals on hold are the deal board now. */
export const UNDATED_CHARTS: readonly AgencyChartKey[] = ['holdings', 'holdings_by_project'];

// ─── Find: one agency or project, marked in every chart of its kind ────────────────────────────────

export interface FindOption { key: string; by: 'agency' | 'project'; label: string }

/** What Find offers: the answer's agencies (with their code), then its projects. */
export function findOptions(choices: Pick<OverviewAnswer['choices'], 'agencies' | 'projects'> | null | undefined): FindOption[] {
  if (!choices) return [];
  return [
    ...choices.agencies.map((a) => ({ key: `agency:${a.id}`, by: 'agency' as const, label: a.code ? `${a.name} (${a.code})` : a.name })),
    ...choices.projects.map((p) => ({ key: `project:${p}`, by: 'project' as const, label: p })),
  ];
}

/** The kind of bar a find looks for; null for no find. */
export function findKind(find: string): 'agency' | 'project' | null {
  if (find.startsWith('agency:')) return 'agency';
  if (find.startsWith('project:')) return 'project';
  return null;
}

/** A row the box draws: a bar with its place among every bar of the chart. */
export type DrawnBar = AgencyChartBar & { rank: number };

/**
 * The bars a box draws: the ten largest, and after them the bar looked for when it ranks lower, so it
 * is seen with its place ("#23") instead of not at all.
 */
export function barsToDraw(chart: Pick<AgencyChart, 'bars' | 'found'>): DrawnBar[] {
  const rows: DrawnBar[] = chart.bars.filter((b) => b.value > 0).map((b, i) => ({ ...b, rank: i + 1 }));
  const f = chart.found;
  if (f && f.bar.value > 0 && !rows.some((b) => b.key === f.bar.key)) rows.push({ ...f.bar, rank: f.rank });
  return rows;
}

/** The first box, in the reader's order, where the bar looked for is: the one to bring them to. */
export function firstFound<K extends string>(order: readonly K[], charts: ReadonlyMap<K, Pick<AgencyChart, 'found'> | null | undefined>): K | null {
  return order.find((k) => !!charts.get(k)?.found) ?? null;
}
