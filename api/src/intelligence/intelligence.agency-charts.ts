/**
 * The charts under Top performers on Agency Report & Score (owner, 2026-12-25: "add more graph same
 * style as top performer, that show different figure such as which agency we called this week and by
 * which seller made the call ... also visit them, visit us, bring customer, see which projects, how
 * many customer by which agency, how many sold, or holding by which project and seller and price").
 *
 * Owner's choices (2026-12-25): the charts follow the page's period; one colour a bar, the sellers
 * on hover; counted like the Management Dashboard. So this counts from the very facts
 * `overviewOf` and `recordsOf` count (intelligence.figures.ts, intelligence.records.ts), already
 * narrowed by the reader's sight and every filter, and a bar opens the records of exactly what it
 * counts. Pure.
 */
import { BadRequestException } from '@nestjs/common';
import { round2 } from '../common/money';
import {
  AGENCY_CHARTS, AGENCY_CHART_ALL_BARS, AGENCY_CHART_BARS, AGENCY_CHART_PARTS, CHART_FIND_KINDS,
  type AgencyChart, type AgencyChartBar, type AgencyChartKey, type AgencyChartsAnswer, type ChartParts, type Figure,
} from './intelligence.contract';
import { creditedTo, type Dataset } from './intelligence.figures';
import { FILTER_NOTE, LEGACY_BASIS, isAgencyTableNote } from './intelligence.rules';
import type { ActivityFact, CustomerFact, HoldFact, SaleFact } from './intelligence.rows';

/** How one chart reads its facts. */
interface Plan<T> {
  by: 'agency' | 'project';
  figure: Figure;
  figureKey: string | null;
  items: readonly T[];
  keysOf: (t: T) => readonly (string | null | undefined)[];
  /** Default 1 a record. */
  value?: (t: T) => number;
  amount?: (t: T) => number;
  missing?: (t: T) => boolean;
  extra?: Record<string, (t: T) => number>;
  agencyOf: (t: T) => string | null;
}

interface Tally { value: number; amount: number }

const add = (m: Map<string, Tally>, k: string, value: number, amount: number) => {
  const t = m.get(k) ?? { value: 0, amount: 0 };
  t.value += value;
  t.amount += amount;
  m.set(k, t);
};

/** The largest first (ties by name), the first AGENCY_CHART_PARTS by name, the rest summed. */
function partsOf(m: Map<string, Tally>, labelOf: (id: string) => string, money: boolean): ChartParts {
  const all = [...m.entries()]
    .map(([id, t]) => ({ id, label: labelOf(id), value: round2(t.value), amount: money ? round2(t.amount) : null }))
    .sort((a, b) => b.value - a.value || (b.amount ?? 0) - (a.amount ?? 0) || a.label.localeCompare(b.label));
  const parts = all.slice(0, AGENCY_CHART_PARTS);
  const rest = all.slice(AGENCY_CHART_PARTS);
  return { parts, more: rest.length ? { count: rest.length, value: round2(rest.reduce((n, p) => n + p.value, 0)) } : null };
}

/**
 * What the reader looks for in the charts (owner, 2026-12-26: "when we search it can find and bring
 * us to where we was searching"): one agency by its id, or one project by its name.
 */
export interface ChartFind { by: 'agency' | 'project'; key: string }

/**
 * `find=agency:<id>` or `find=project:<name>`; nothing (or blank) is no find. Anything else is a 400
 * naming the two forms - never a find quietly dropped, which would mark nothing and say nothing.
 */
export function chartFindOf(raw: unknown): ChartFind | null {
  if (raw == null || (typeof raw === 'string' && !raw.trim())) return null;
  const text = typeof raw === 'string' ? raw.trim() : '';
  const at = text.indexOf(':');
  const by = text.slice(0, at) as ChartFind['by'];
  const key = text.slice(at + 1).trim();
  if (at < 1 || !(CHART_FIND_KINDS as readonly string[]).includes(by) || !key || key.length > 200) {
    throw new BadRequestException('find is agency:<agency id> or project:<project name>.');
  }
  return { by, key };
}

/** `only=<chart>`: one chart, for a box counted on its own dates; nothing is every chart. */
export function chartOnlyOf(raw: unknown): AgencyChartKey | null {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'string' && (AGENCY_CHARTS as readonly string[]).includes(raw)) return raw as AgencyChartKey;
  throw new BadRequestException(`only is one of: ${AGENCY_CHARTS.join(', ')}.`);
}

/**
 * `all=1`: every bar of the one chart `only` names, for its "See more" (owner, 2026-12-26: "click to
 * see more and see the full list"); nothing is the ten largest. Every bar of every chart at once would
 * be a large answer for nobody, so `all` needs `only`.
 */
export function chartAllOf(raw: unknown, only: AgencyChartKey | null): boolean {
  if (raw == null || raw === '' || raw === '0' || raw === 'false') return false;
  if (raw !== '1' && raw !== 'true') throw new BadRequestException('all is 1 or nothing.');
  if (!only) throw new BadRequestException('all=1 needs only=<chart>: the one box whose bars are wanted.');
  return true;
}

/** A chart's bars: one an agency, or one a project. */
export const chartByOf = (chart: AgencyChartKey): 'agency' | 'project' => (chart.endsWith('_by_project') ? 'project' : 'agency');
/** The dashboard figure whose records a chart counts: its key without "_by_project". */
export const chartFigureOf = (chart: AgencyChartKey): Figure => chart.replace(/_by_project$/, '') as Figure;

/**
 * `chart=<chart>` on the records and their export: only the records that chart counts, so the list
 * a box opens has the box's number (owner, 2026-12-26: "see the full list ... so we can see real
 * report"). The chart must count the figure asked for; nothing is the figure's own records.
 */
export function chartRecordsOf(raw: unknown, figure: Figure): AgencyChartKey | null {
  if (raw == null || raw === '') return null;
  if (typeof raw !== 'string' || !(AGENCY_CHARTS as readonly string[]).includes(raw)) {
    throw new BadRequestException(`chart is one of: ${AGENCY_CHARTS.join(', ')}.`);
  }
  const chart = raw as AgencyChartKey;
  if (chartFigureOf(chart) !== figure) throw new BadRequestException(`The ${chart} chart counts ${chartFigureOf(chart)}, not ${figure}.`);
  return chart;
}

/**
 * The dataset with only what one chart counts: a chart by agency leaves out the records with no
 * agency, one by project those with no project - as chartOf does, record by record.
 */
export function narrowToChart(ds: Dataset, chart: AgencyChartKey): Dataset {
  if (chartByOf(chart) === 'agency') {
    const hasAgency = (f: { agencyId: string | null }) => !!f.agencyId;
    return {
      ...ds, activities: ds.activities.filter(hasAgency), customers: ds.customers.filter(hasAgency),
      sales: ds.sales.filter(hasAgency), holds: ds.holds.filter(hasAgency),
    };
  }
  return {
    ...ds, customers: ds.customers.filter((c) => c.projects.some((p) => !!p)),
    sales: ds.sales.filter((s) => !!s.project), holds: ds.holds.filter((h) => !!h.project),
  };
}

/** Whether a bar is the one looked for: an agency by its id, a project by its name in any case. */
const isFound = (by: 'agency' | 'project', find: ChartFind | null) => {
  if (!find || find.by !== by) return null;
  const want = by === 'project' ? find.key.toLowerCase() : find.key;
  return (bar: AgencyChartBar) => (by === 'project' ? bar.key.toLowerCase() : bar.key) === want;
};

function chartOf<T extends { people: readonly string[] }>(
  ds: Dataset, key: AgencyChartKey, plan: Plan<T>, names: { person: (id: string) => string; agency: (id: string) => string },
  find: ChartFind | null = null, every = false,
): AgencyChart {
  const money = !!plan.amount;
  const valueOf = plan.value ?? (() => 1);
  const amountOf = plan.amount ?? (() => 0);
  const bars = new Map<string, {
    value: number; amount: number; missing: number; extra: Record<string, number>;
    sellers: Map<string, Tally>; agencies: Map<string, Tally>;
  }>();
  let total = 0;
  let amount = 0;
  let missing = 0;
  for (const t of plan.items) {
    const keys = [...new Set(plan.keysOf(t).filter((k): k is string => !!k))];
    if (!keys.length) continue;
    const v = valueOf(t);
    const a = amountOf(t);
    const gap = plan.missing?.(t) ? 1 : 0;
    // each record once in the chart's total, even when it is on two project bars
    total += v;
    amount += a;
    missing += gap;
    const people = creditedTo(ds, t);
    const agency = plan.agencyOf(t);
    for (const k of keys) {
      const b = bars.get(k) ?? {
        value: 0, amount: 0, missing: 0, extra: Object.fromEntries(Object.keys(plan.extra ?? {}).map((e) => [e, 0])),
        sellers: new Map<string, Tally>(), agencies: new Map<string, Tally>(),
      };
      b.value += v;
      b.amount += a;
      b.missing += gap;
      for (const [e, f] of Object.entries(plan.extra ?? {})) b.extra[e] = round2(b.extra[e] + f(t));
      for (const p of people) add(b.sellers, p, v, a);
      if (plan.by === 'project' && agency) add(b.agencies, agency, v, a);
      bars.set(k, b);
    }
  }
  const labelOf = (k: string) => (plan.by === 'agency' ? names.agency(k) : k);
  const all: AgencyChartBar[] = [...bars.entries()].map(([k, b]) => ({
    key: k,
    label: labelOf(k),
    value: round2(b.value),
    amount: money ? round2(b.amount) : null,
    reportsMissing: plan.missing ? b.missing : null,
    extra: b.extra,
    sellers: partsOf(b.sellers, names.person, money),
    agencies: plan.by === 'project' ? partsOf(b.agencies, names.agency, money) : null,
  }));
  all.sort((x, y) => y.value - x.value || (y.amount ?? 0) - (x.amount ?? 0) || x.label.localeCompare(y.label));
  // the bar looked for, with its place among them all: past the ten shown it is still found
  const match = isFound(plan.by, find);
  const at = match ? all.findIndex(match) : -1;
  return {
    key, by: plan.by, figure: plan.figure, figureKey: plan.figureKey,
    bars: all.slice(0, every ? AGENCY_CHART_ALL_BARS : AGENCY_CHART_BARS),
    barsTotal: all.length,
    total: round2(total),
    amount: money ? round2(amount) : null,
    reportsMissing: plan.missing ? missing : null,
    found: at < 0 ? null : { bar: all[at], rank: at + 1 },
  };
}

const missingReport = (f: ActivityFact) => f.reportState === 'missing';

/**
 * The dataset's notes that fit the charts on Agency Report & Score. The dashboard writes three for
 * its own page that read wrongly there (owner, 2026-12-26, a screenshot of the notes):
 *   - its agency table of the first 200 - the charts have no such table;
 *   - the legacy note, "Agency Report & Score counts them ... higher there" - said on that page; the
 *     charts' own caption says the old-system records are left out;
 *   - the keyword note - the page says which keyword narrows the charts, with a way to clear it.
 */
export function chartNotes(notes: readonly string[]): string[] {
  return notes.filter((n) => !isAgencyTableNote(n) && n !== LEGACY_BASIS && n !== FILTER_NOTE.q);
}

/**
 * Every chart of AGENCY_CHARTS, in that order - or only `only`, for a box counted on its own dates or
 * opened by its "See more" (`all`: every bar) - with `find` marked in the charts of its kind, and the
 * lists to find and filter by.
 */
export function agencyChartsOf(
  ds: Dataset, opt: { find?: ChartFind | null; only?: AgencyChartKey | null; all?: boolean } = {},
): AgencyChartsAnswer {
  const find = opt.find ?? null;
  // every bar, for the one box whose "See more" was pressed (chartAllOf); else the ten largest
  const every = !!opt.all && !!opt.only;
  const people = new Map(ds.people.map((p) => [p.id, p.name]));
  const agencies = new Map(ds.agencies.map((a) => [a.id, a.name]));
  const names = { person: (id: string) => people.get(id) ?? 'Unknown', agency: (id: string) => agencies.get(id) ?? 'Agency' };
  const acts = (type: ActivityFact['type']) => ds.activities.filter((f) => f.type === type);
  const introduced = ds.customers.filter((c) => c.introduced);
  const byAgency = (f: { agencyId: string | null }) => [f.agencyId];
  const agencyOf = (f: { agencyId: string | null }) => f.agencyId;
  const holdExtra = { holding: (h: HoldFact) => (h.side === 'reservation' ? 0 : 1), reservation: (h: HoldFact) => (h.side === 'reservation' ? 1 : 0) };
  const saleExtra = { deals: () => 1 };
  const units = (s: SaleFact) => s.units;
  const saleValue = (s: SaleFact) => s.value;
  const holdValue = (h: HoldFact) => h.value;

  const plans: { [K in AgencyChartKey]: () => AgencyChart } = {
    communications: () => chartOf<ActivityFact>(ds, 'communications', {
      by: 'agency', figure: 'communications', figureKey: null, items: acts('comm'), keysOf: byAgency, agencyOf, missing: missingReport,
      extra: { calls: (f) => (f.call ? 1 : 0), texts: (f) => (f.text ? 1 : 0) },
    }, names, find, every),
    visits: () => chartOf<ActivityFact>(ds, 'visits', {
      by: 'agency', figure: 'visits', figureKey: null, items: acts('visit'), keysOf: byAgency, agencyOf, missing: missingReport,
    }, names, find, every),
    visited_us: () => chartOf<ActivityFact>(ds, 'visited_us', {
      by: 'agency', figure: 'visited_us', figureKey: null, items: acts('visitedUs'), keysOf: byAgency, agencyOf,
    }, names, find, every),
    customers: () => chartOf<CustomerFact>(ds, 'customers', {
      by: 'agency', figure: 'customers', figureKey: null, items: introduced, keysOf: byAgency, agencyOf,
    }, names, find, every),
    customers_by_project: () => chartOf<CustomerFact>(ds, 'customers_by_project', {
      by: 'project', figure: 'customers', figureKey: null, items: introduced, keysOf: (c) => c.projects, agencyOf,
    }, names, find, every),
    sales: () => chartOf<SaleFact>(ds, 'sales', {
      by: 'agency', figure: 'sales', figureKey: null, items: ds.sales, keysOf: byAgency, agencyOf, value: units, amount: saleValue, extra: saleExtra,
    }, names, find, every),
    sales_by_project: () => chartOf<SaleFact>(ds, 'sales_by_project', {
      by: 'project', figure: 'sales', figureKey: null, items: ds.sales, keysOf: (s) => [s.project], agencyOf, value: units, amount: saleValue, extra: saleExtra,
    }, names, find, every),
    holdings: () => chartOf<HoldFact>(ds, 'holdings', {
      by: 'agency', figure: 'holdings', figureKey: 'all', items: ds.holds, keysOf: byAgency, agencyOf, amount: holdValue, extra: holdExtra,
    }, names, find, every),
    holdings_by_project: () => chartOf<HoldFact>(ds, 'holdings_by_project', {
      by: 'project', figure: 'holdings', figureKey: 'all', items: ds.holds, keysOf: (h) => [h.project], agencyOf, amount: holdValue, extra: holdExtra,
    }, names, find, every),
  };
  const keys = opt.only ? [opt.only] : AGENCY_CHARTS;
  return { range: ds.range, sees: ds.sees, notes: chartNotes(ds.notes), charts: keys.map((k) => plans[k]()), choices: ds.choices };
}
