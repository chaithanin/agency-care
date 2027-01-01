import { BadRequestException } from '@nestjs/common';
import {
  agencyChartsOf, chartAllOf, chartByOf, chartFigureOf, chartRecordsOf, narrowToChart,
} from '../../src/intelligence/intelligence.agency-charts';
import { AGENCY_CHARTS, AGENCY_CHART_ALL_BARS, AGENCY_CHART_BARS } from '../../src/intelligence/intelligence.contract';
import type { Dataset } from '../../src/intelligence/intelligence.figures';

/**
 * See more on the charts of Agency Report & Score (owner, 2026-12-26: "add option in each report graph
 * that we could click to see more and see the full list of all time date report we are looking so we
 * can see real report"): a box shows every agency or project it counts, not only the ten largest
 * (`only=<chart>&all=1`), and the records it opens are the ones it counts (`chart=<chart>`), so the
 * list has the box's number.
 */

/**
 * Twelve agencies visited: a1 twelve times ... a12 once - and two visits with no agency, which no
 * bar counts. Sales and holds with and without an agency and a project.
 */
function dataset(): Dataset {
  const agencies = Array.from({ length: 12 }, (_, i) => ({ id: `a${i + 1}`, name: `Agency ${String(i + 1).padStart(2, '0')}` }));
  const visits = agencies.flatMap((a, i) => Array.from({ length: 12 - i }, (_, n) => ({
    type: 'visit', agencyId: a.id, people: ['anna'], reportState: n === 0 ? 'missing' : 'written', id: `${a.id}-${n}`,
  })));
  const loose = [0, 1].map((n) => ({ type: 'visit', agencyId: null, people: ['anna'], reportState: 'missing', id: `loose-${n}` }));
  return {
    range: { from: '2026-01-01', to: '2026-12-26', today: '2026-12-26' },
    sees: 'company',
    notes: [],
    people: [{ id: 'anna', name: 'ANNA' }],
    agencies,
    activities: [...visits, ...loose],
    customers: [
      { introduced: true, agencyId: 'a1', projects: ['Rich Park'], people: ['anna'] },
      { introduced: true, agencyId: 'a2', projects: [], people: ['anna'] },
      { introduced: true, agencyId: null, projects: ['Rich Park'], people: ['anna'] },
    ],
    sales: [
      { agencyId: 'a1', project: 'Rich Park', units: 2, value: 5_000_000, people: ['anna'] },
      { agencyId: null, project: 'Rich Park', units: 1, value: 2_000_000, people: ['anna'] },
      { agencyId: 'a2', project: null, units: 1, value: 1_000_000, people: ['anna'] },
    ],
    holds: [
      { agencyId: 'a1', project: 'Rich Park', side: 'holding', value: 3_000_000, people: ['anna'] },
      { agencyId: null, project: null, side: 'reservation', value: 1_000_000, people: ['anna'] },
    ],
    inSight: null,
    choices: { sellers: [{ id: 'anna', name: 'ANNA', teamId: null }], teams: [], projects: ['Rich Park'], agencies: agencies.map((a) => ({ ...a, code: null })) },
  } as unknown as Dataset;
}

const visitsOf = (a: ReturnType<typeof agencyChartsOf>) => a.charts.find((c) => c.key === 'visits')!;

describe('See all: what all may be', () => {
  it('nothing is the ten largest; 1 or true with one chart is every bar', () => {
    for (const no of [undefined, null, '', '0', 'false']) expect(chartAllOf(no, 'visits')).toBe(false);
    expect(chartAllOf('1', 'visits')).toBe(true);
    expect(chartAllOf('true', 'holdings_by_project')).toBe(true);
  });

  it('NEGATIVE - every bar of every chart at once is refused: all needs only', () => {
    expect(() => chartAllOf('1', null)).toThrow(BadRequestException);
    expect(() => chartAllOf('1', null)).toThrow(/needs only=/);
  });

  it('NEGATIVE - anything else is a 400, never a quiet ten', () => {
    for (const bad of ['yes', '2', 'all', ['1'], 1, true]) expect(() => chartAllOf(bad, 'visits')).toThrow(BadRequestException);
  });
});

describe('See all: the bars', () => {
  it('the ten largest by default, with how many there are', () => {
    const c = visitsOf(agencyChartsOf(dataset(), { only: 'visits' }));
    expect(c.bars).toHaveLength(AGENCY_CHART_BARS);
    expect(c.barsTotal).toBe(12);
  });

  it('every agency, largest first, when the box asks for all - the total and the missing reports as they were', () => {
    const ten = visitsOf(agencyChartsOf(dataset(), { only: 'visits' }));
    const all = visitsOf(agencyChartsOf(dataset(), { only: 'visits', all: true }));
    expect(all.bars.map((b) => b.key)).toEqual(Array.from({ length: 12 }, (_, i) => `a${i + 1}`));
    expect(all.bars.map((b) => b.value)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
    expect(all.barsTotal).toBe(12);
    expect(all.bars.slice(0, AGENCY_CHART_BARS)).toEqual(ten.bars);
    // 78 visits at an agency; the two with no agency are on no bar and not in the number
    expect(all.total).toBe(78);
    expect(ten.total).toBe(78);
    expect(all.reportsMissing).toBe(12);
  });

  it('NEGATIVE - all without only answers the ten of every chart, as before', () => {
    const a = agencyChartsOf(dataset(), { all: true });
    expect(a.charts.map((c) => c.key)).toEqual([...AGENCY_CHARTS]);
    expect(visitsOf(a).bars).toHaveLength(AGENCY_CHART_BARS);
  });

  it('the guard is far above the agencies the company has', () => {
    expect(AGENCY_CHART_ALL_BARS).toBeGreaterThanOrEqual(2000);
  });
});

describe('a box\'s records are the ones it counts (chart=)', () => {
  it('every chart names its figure and whether its bars are agencies or projects', () => {
    expect(AGENCY_CHARTS.map((k) => [k, chartFigureOf(k), chartByOf(k)])).toEqual([
      ['communications', 'communications', 'agency'],
      ['visits', 'visits', 'agency'],
      ['visited_us', 'visited_us', 'agency'],
      ['customers', 'customers', 'agency'],
      ['customers_by_project', 'customers', 'project'],
      ['sales', 'sales', 'agency'],
      ['sales_by_project', 'sales', 'project'],
      ['holdings', 'holdings', 'agency'],
      ['holdings_by_project', 'holdings', 'project'],
    ]);
    // the figure each chart answers with is the one it is checked against
    for (const c of agencyChartsOf(dataset()).charts) expect(c.figure).toBe(chartFigureOf(c.key));
  });

  it('nothing is the figure\'s own records; a chart of that figure is taken', () => {
    expect(chartRecordsOf(undefined, 'visits')).toBeNull();
    expect(chartRecordsOf('', 'visits')).toBeNull();
    for (const k of AGENCY_CHARTS) expect(chartRecordsOf(k, chartFigureOf(k))).toBe(k);
  });

  it('NEGATIVE - a chart of another figure, or no chart at all, is a 400', () => {
    expect(() => chartRecordsOf('visits', 'sales')).toThrow(/counts visits, not sales/);
    expect(() => chartRecordsOf('customers_by_project', 'holdings')).toThrow(BadRequestException);
    for (const bad of ['calls', 'VISITS', ['visits'], 3]) expect(() => chartRecordsOf(bad, 'visits')).toThrow(BadRequestException);
  });

  it('a chart by agency keeps the records with an agency; one by project those with a project', () => {
    const ds = dataset();
    const byAgency = narrowToChart(ds, 'visits');
    expect(byAgency.activities).toHaveLength(78);
    expect(byAgency.activities.every((f) => !!f.agencyId)).toBe(true);
    expect(byAgency.customers).toHaveLength(2);
    expect(byAgency.sales).toHaveLength(2);
    expect(byAgency.holds).toHaveLength(1);
    const byProject = narrowToChart(ds, 'sales_by_project');
    expect(byProject.customers).toHaveLength(2);
    expect(byProject.sales.map((s) => s.project)).toEqual(['Rich Park', 'Rich Park']);
    expect(byProject.holds).toHaveLength(1);
    // the project charts have no activity: those stay as they are
    expect(byProject.activities).toHaveLength(80);
    // the dataset itself is not changed
    expect(ds.activities).toHaveLength(80);
  });

  it('what is left is what the chart counts, chart by chart', () => {
    const ds = dataset();
    const charts = agencyChartsOf(ds).charts;
    const count = (k: (typeof AGENCY_CHARTS)[number]) => {
      const n = narrowToChart(ds, k);
      switch (chartFigureOf(k)) {
        case 'visits': return n.activities.filter((f) => f.type === 'visit').length;
        case 'customers': return n.customers.filter((c) => c.introduced).length;
        case 'sales': return n.sales.reduce((s, x) => s + x.units, 0);
        case 'holdings': return n.holds.length;
        default: return n.activities.filter((f) => f.type === (k === 'visited_us' ? 'visitedUs' : 'comm')).length;
      }
    };
    for (const c of charts) expect([c.key, count(c.key)]).toEqual([c.key, c.total]);
  });
});
