import { readFileSync } from 'fs';
import { join } from 'path';
import { FIGURES } from '../../src/intelligence/intelligence.contract';

/**
 * The Visits tab's "Sales activity day by day" and "Who is in charge" (owner, 2026-12-26: "add sale.
 * Holding. Bring customer. And show also whom assigned on this activities so we can see clearly the
 * amount figures and whom assigned in charge of this activities"). The counting is tested in
 * test/intelligence/day-activity.spec.ts; this holds the page to it.
 */

const ROOT = join(__dirname, '..', '..', '..');
const read = (...p: string[]) => readFileSync(join(ROOT, ...p), 'utf8').replace(/\r\n/g, '\n');
const DAY = read('web', 'src', 'components', 'intelligence', 'DayActivity.tsx');
const VISITS = read('web', 'src', 'components', 'intelligence', 'sectionsActivity.tsx');
const CHARTS = read('web', 'src', 'components', 'intelligence', 'IntelCharts.tsx');

describe('the Visits tab shows the five parts and who was in charge', () => {
  it('the old two-part "Day by day" gave way to the new panels', () => {
    expect(VISITS).not.toContain('Visits both ways, a day a bar');
    expect(VISITS).toContain('<DayActivityPanels activity={v.activity} />');
    expect(DAY).toContain('title="Sales activity day by day"');
    expect(DAY).toContain('title="Who is in charge"');
  });

  it('every part is a series of the chart, in the order the server sends', () => {
    expect(DAY).toContain('const series: Series[] = DAY_PARTS.map((p) => ({');
    for (const label of ['We visited agencies', 'Agencies visited us', 'Customers brought', 'Holds placed', 'Units sold']) expect(DAY).toContain(`label: '${label}'`);
  });

  it('a part of a bar opens that day\'s records of the part; a day\'s holds are the ones placed that day', () => {
    expect(DAY).toContain('DAY_PART_INFO[p].key, narrowBy.period(b))');
    expect(DAY).toContain("holds: { label: 'Holds placed', short: 'Holds', what: 'Holds placed', figure: 'holdings', key: 'placed' }");
    const figures = [...DAY.matchAll(/figure: '([a-z_]+)'/g)].map((m) => m[1]);
    expect(figures).toEqual(['visits', 'visited_us', 'customers', 'holdings', 'sales']);
    for (const f of figures) expect(FIGURES as readonly string[]).toContain(f);
  });

  it('hovering a day names the salespeople of each part with their faces', () => {
    expect(DAY).toContain('tipFor={(b) => { const d = byDay.get(b.key); return d ? <DayTip day={d} colors={colors} /> : null; }}');
    expect(DAY).toContain('<StaffName name={p.label} employeeId={p.id} size={18} variant="caption" />');
    expect(CHARTS).toContain('{tipFor ? (');
    expect(CHARTS).toContain('rows[Number((payload[0].payload as { __i?: number }).__i)]');
  });

  it('the table: a face a salesperson, every number opens its records, the rows that name nobody do not pretend to', () => {
    expect(DAY).toContain('<StaffName name={r.name} employeeId={r.sellerId} size={24} bold sub={r.team} />');
    expect(DAY).toContain('const narrow: IntelFilters = { sellerId: r.sellerId };');
    expect(DAY).toContain("{r.sellerId ? <DrillCell n={r.counts[p]}");
    expect(DAY).toContain('drill={drillFor(p, r)}');
    expect(DAY).not.toMatch(/<CellNumber\b/);
    expect(DAY).toContain('Total, each record once');
    expect(DAY).toContain('counts for each of them, so the rows can add up to more than the total');
    expect(DAY).toContain('Records made only by colleagues outside your view count in the total and on the chart');
  });
});
