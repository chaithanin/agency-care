import { BadRequestException } from '@nestjs/common';
import { agencyChartsOf, chartFindOf, chartOnlyOf } from '../../src/intelligence/intelligence.agency-charts';
import { AGENCY_CHARTS, AGENCY_CHART_BARS } from '../../src/intelligence/intelligence.contract';
import type { Dataset } from '../../src/intelligence/intelligence.figures';

/**
 * Find on the charts of Agency Report & Score (owner, 2026-12-26: "when we search it can find and
 * bring us to where we was searching"): one agency or project, marked in every chart of its kind with
 * its place among every bar - past the ten shown too - and `only`, one chart for a box counted on its
 * own dates ("from this date to this date for all the categories individually").
 */

/** Twelve agencies called: a1 twelve times ... a12 once, so a12 is 12th, below the ten shown. */
function dataset(): Dataset {
  const agencies = Array.from({ length: 12 }, (_, i) => ({ id: `a${i + 1}`, name: `Agency ${String(i + 1).padStart(2, '0')}` }));
  const activities = agencies.flatMap((a, i) => Array.from({ length: 12 - i }, (_, n) => ({
    type: 'comm', agencyId: a.id, people: ['anna'], call: true, text: false, reportState: 'written', id: `${a.id}-${n}`,
  })));
  const customers = [
    { introduced: true, agencyId: 'a1', projects: ['Unio Ramkhamhaeng', 'Rich Park'], people: ['anna'] },
    { introduced: true, agencyId: 'a2', projects: ['Rich Park'], people: ['anna'] },
  ];
  return {
    range: { from: '2026-12-01', to: '2026-12-26', today: '2026-12-26' },
    sees: 'company',
    notes: [],
    people: [{ id: 'anna', name: 'ANNA' }],
    agencies,
    activities,
    customers,
    sales: [],
    holds: [],
    inSight: null,
    choices: { sellers: [{ id: 'anna', name: 'ANNA', teamId: null }], teams: [], projects: ['Rich Park', 'Unio Ramkhamhaeng'], agencies: agencies.map((a) => ({ ...a, code: null })) },
  } as unknown as Dataset;
}

describe('what Find and only may be', () => {
  it('nothing is no find; an agency by its id, a project by its name', () => {
    expect(chartFindOf(undefined)).toBeNull();
    expect(chartFindOf('')).toBeNull();
    expect(chartFindOf('   ')).toBeNull();
    expect(chartFindOf('agency:a12')).toEqual({ by: 'agency', key: 'a12' });
    expect(chartFindOf(' project: Rich Park ')).toEqual({ by: 'project', key: 'Rich Park' });
    // a project name may hold a colon of its own
    expect(chartFindOf('project:Phase 2: Tower A')).toEqual({ by: 'project', key: 'Phase 2: Tower A' });
  });

  it('NEGATIVE - anything else is a 400, never a find quietly dropped', () => {
    for (const bad of ['a12', 'seller:anna', 'agency:', ':a12', 'agency:   ', `agency:${'x'.repeat(201)}`, ['agency:a1', 'agency:a2'], 12]) {
      expect(() => chartFindOf(bad)).toThrow(BadRequestException);
    }
  });

  it('only is one chart of the list, or every chart', () => {
    expect(chartOnlyOf(undefined)).toBeNull();
    expect(chartOnlyOf('')).toBeNull();
    for (const k of AGENCY_CHARTS) expect(chartOnlyOf(k)).toBe(k);
    for (const bad of ['calls', 'VISITS', ['visits'], 3]) expect(() => chartOnlyOf(bad)).toThrow(BadRequestException);
  });
});

describe('a found bar, wherever it ranks', () => {
  const comm = (a: ReturnType<typeof agencyChartsOf>) => a.charts.find((c) => c.key === 'communications')!;

  it('past the ten shown: still found, with its place, and the ten stay as they are', () => {
    const a = agencyChartsOf(dataset(), { find: { by: 'agency', key: 'a12' } });
    const c = comm(a);
    expect(c.bars).toHaveLength(AGENCY_CHART_BARS);
    expect(c.bars.map((b) => b.key)).toEqual(['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9', 'a10']);
    expect(c.barsTotal).toBe(12);
    expect(c.found).toMatchObject({ rank: 12, bar: { key: 'a12', label: 'Agency 12', value: 1 } });
    // the total still counts every record, found or not
    expect(c.total).toBe(78);
  });

  it('among the ten: the same bar as the one drawn, at its place', () => {
    const c = comm(agencyChartsOf(dataset(), { find: { by: 'agency', key: 'a3' } }));
    expect(c.found?.rank).toBe(3);
    expect(c.found?.bar).toEqual(c.bars[2]);
  });

  it('an agency is marked in the charts by agency only; a project in the charts by project, in any case', () => {
    const byAgency = agencyChartsOf(dataset(), { find: { by: 'agency', key: 'a1' } });
    expect(byAgency.charts.find((c) => c.key === 'customers')?.found?.rank).toBe(1);
    expect(byAgency.charts.find((c) => c.key === 'customers_by_project')?.found).toBeNull();
    const byProject = agencyChartsOf(dataset(), { find: { by: 'project', key: 'rich PARK' } });
    expect(byProject.charts.find((c) => c.key === 'customers_by_project')?.found).toMatchObject({ rank: 1, bar: { key: 'Rich Park', value: 2 } });
    expect(byProject.charts.find((c) => c.key === 'customers_by_project')?.bars.map((b) => b.key)).toEqual(['Rich Park', 'Unio Ramkhamhaeng']);
    expect(comm(byProject).found).toBeNull();
  });

  it('NEGATIVE - nothing asked, or nothing here: no bar is found', () => {
    expect(agencyChartsOf(dataset()).charts.every((c) => c.found === null)).toBe(true);
    expect(comm(agencyChartsOf(dataset(), { find: { by: 'agency', key: 'nobody' } })).found).toBeNull();
    // a3 brought no customer: it is not made up there
    expect(agencyChartsOf(dataset(), { find: { by: 'agency', key: 'a3' } }).charts.find((c) => c.key === 'customers')?.found).toBeNull();
  });
});

describe('one chart for a box on its own dates, and the lists to find and filter by', () => {
  it('only answers that chart, counted the same', () => {
    const all = agencyChartsOf(dataset());
    const one = agencyChartsOf(dataset(), { only: 'visits' });
    expect(one.charts.map((c) => c.key)).toEqual(['visits']);
    expect(agencyChartsOf(dataset(), { only: 'communications' }).charts[0]).toEqual(all.charts[0]);
    expect(all.charts.map((c) => c.key)).toEqual([...AGENCY_CHARTS]);
  });

  it('every answer carries the dashboard\'s lists: agencies, projects, sellers and teams', () => {
    const ds = dataset();
    expect(agencyChartsOf(ds).choices).toBe(ds.choices);
    expect(agencyChartsOf(ds, { only: 'visits' }).choices.projects).toEqual(['Rich Park', 'Unio Ramkhamhaeng']);
  });
});
