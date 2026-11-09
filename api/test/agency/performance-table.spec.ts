import { readFileSync } from 'fs';
import { join } from 'path';
import {
  buildPerformanceTable, NO_AGENCY_LABEL, AGENCY_PERFORMANCE_DEFINITION,
  type PerformanceRow,
} from '../../src/agency/agency-performance.rules';

/**
 * Agency Performance — the Grand Total is the total of something (2026-11-09).
 *
 * The owner asked for a report they already keep as a spreadsheet: agency down the side, years
 * across the top, a Grand Total column and a Grand Total row. The attached sheet reads
 * 214 + 426 + 188 + 37 = 865.
 *
 * A table like this fails in one particular way: a row that has nowhere to go gets left out of the
 * query, and then the Grand Total is the total of the rows that happened to fit. Nobody can see
 * that from the page, because the column still adds up — to itself. Two kinds of deal can do it
 * here: one with no agency, and one with no booking date.
 *
 * So the invariant under test is not "the numbers are right" — it is that the totals RECONCILE,
 * and that nothing silently vanishes on the way in.
 */

const row = (agencyId: string | null, agencyName: string | null, year: number, deals: number): PerformanceRow =>
  ({ agencyId, agencyName, year, deals });

/** A small sheet with the owner's shape: several agencies, four years, holes in it. */
const SAMPLE: PerformanceRow[] = [
  row('a1', 'Siam Luxury Group Co., Ltd. (Agency)', 2023, 7),
  row('a1', 'Siam Luxury Group Co., Ltd. (Agency)', 2024, 80),
  row('a1', 'Siam Luxury Group Co., Ltd. (Agency)', 2025, 22),
  row('a1', 'Siam Luxury Group Co., Ltd. (Agency)', 2026, 13),
  row('a2', 'Walk In-Marina Show room (Agency)', 2023, 11),
  row('a2', 'Walk In-Marina Show room (Agency)', 2024, 20),
  row('a2', 'Walk In-Marina Show room (Agency)', 2025, 15),
  row('a2', 'Walk In-Marina Show room (Agency)', 2026, 3),
  row('a3', 'Yuanfeng Thailand Co., Ltd. (Agency)', 2024, 18),
];

describe('Agency Performance table', () => {
  const t = buildPerformanceTable(SAMPLE);

  it('CONTROL — the sample is big enough for a diff to mean something', () => {
    expect(t.agencies.length).toBe(3);
    expect(t.years).toEqual([2023, 2024, 2025, 2026]);
  });

  it('reproduces the owner s sheet for one agency, including the year with no deals', () => {
    const siam = t.agencies.find((a) => a.agencyId === 'a1')!;
    expect(siam.byYear).toEqual({ 2023: 7, 2024: 80, 2025: 22, 2026: 13 });
    expect(siam.total).toBe(122); // the Grand Total column on that row of the sheet
    const yuanfeng = t.agencies.find((a) => a.agencyId === 'a3')!;
    // One year only — the other three must be ABSENT, so the view can render a blank cell rather
    // than a 0. The sheet leaves them blank and a 0 reads as "we checked, there were none".
    expect(yuanfeng.byYear).toEqual({ 2024: 18 });
    expect(yuanfeng.byYear[2023]).toBeUndefined();
  });

  it('every year column is the sum of that column, and the corner is the sum of both', () => {
    for (const y of t.years) {
      const column = t.agencies.reduce((s, a) => s + (a.byYear[y] ?? 0), 0);
      expect(t.grandTotal.byYear[y]).toBe(column);
    }
    const rowsTotal = t.agencies.reduce((s, a) => s + a.total, 0);
    const colsTotal = t.years.reduce((s, y) => s + t.grandTotal.byYear[y], 0);
    expect(t.grandTotal.total).toBe(rowsTotal);
    expect(t.grandTotal.total).toBe(colsTotal);
  });

  it('sorts biggest first, like the sheet, and breaks ties by name so the order is stable', () => {
    expect(t.agencies.map((a) => a.total)).toEqual([122, 49, 18]);
    const tie = buildPerformanceTable([
      row('b', 'Bravo', 2024, 5),
      row('a', 'Alpha', 2024, 5),
    ]);
    expect(tie.agencies.map((a) => a.name)).toEqual(['Alpha', 'Bravo']);
  });

  describe('nothing is dropped on the way in', () => {
    it('a deal with NO agency gets its own row instead of disappearing', () => {
      const withOrphans = buildPerformanceTable([...SAMPLE, row(null, null, 2024, 9)]);
      const orphan = withOrphans.agencies.find((a) => a.agencyId === null)!;
      expect(orphan.name).toBe(NO_AGENCY_LABEL);
      expect(orphan.total).toBe(9);
      // And the corner moved by exactly that much — the point of keeping the row.
      expect(withOrphans.grandTotal.total).toBe(t.grandTotal.total + 9);
    });

    it('CONTROL — that row is not swallowed by an agency whose name is blank', () => {
      // Two different holes that both render as "no name": a null agency_id, and an agency row
      // whose name is empty. They must not merge, or one agency's deals land under the other.
      const mixed = buildPerformanceTable([
        row(null, null, 2024, 4),
        row('ghost', '   ', 2024, 6),
      ]);
      expect(mixed.agencies).toHaveLength(2);
      expect(mixed.grandTotal.total).toBe(10);
    });

    it('deals with no booking date are reported, not hidden', () => {
      // They cannot sit in a year column, so the only honest thing is to say how many there are.
      const withUndated = buildPerformanceTable(SAMPLE, 31);
      expect(withUndated.undated).toBe(31);
      // and they are NOT quietly added to any year
      expect(withUndated.grandTotal.total).toBe(t.grandTotal.total);
    });

    it('CONTROL — undated defaults to 0 rather than undefined, so the view can always print it', () => {
      expect(buildPerformanceTable(SAMPLE).undated).toBe(0);
    });
  });

  it('ignores rows that count nothing, without inventing an agency for them', () => {
    const noisy = buildPerformanceTable([...SAMPLE, row('zzz', 'Never Traded Co.', 2025, 0)]);
    expect(noisy.agencies.find((a) => a.agencyId === 'zzz')).toBeUndefined();
    expect(noisy.grandTotal.total).toBe(t.grandTotal.total);
  });

  it('an empty database is an empty table, not a crash or a NaN', () => {
    const empty = buildPerformanceTable([]);
    expect(empty.agencies).toEqual([]);
    expect(empty.years).toEqual([]);
    expect(empty.grandTotal.total).toBe(0);
  });

  it('years come from the DATA, so the report does not go blank on 1 January', () => {
    const next = buildPerformanceTable([row('a1', 'Siam', 2027, 3)]);
    expect(next.years).toEqual([2027]);
  });

  describe('the definition travels with the figure', () => {
    it('says it counts every deal, and says it is NOT the sold-unit figure', () => {
      expect(AGENCY_PERFORMANCE_DEFINITION).toMatch(/every deal/i);
      expect(AGENCY_PERFORMANCE_DEFINITION).toMatch(/not the sold-unit/i);
      expect(buildPerformanceTable([]).definition).toBe(AGENCY_PERFORMANCE_DEFINITION);
    });

    it('CONTROL — the narrower sold-unit rule still exists and still says won-only', () => {
      // If these two ever merge, one of the two questions stops being answerable. This report
      // counts introductions; that one counts closes.
      const soldUnits = readFileSync(
        join(__dirname, '..', '..', 'src', 'agency', 'sold-units.rules.ts'), 'utf8',
      );
      expect(soldUnits).toMatch(/reached a won stage/i);
    });
  });

  describe('the route cannot be swallowed by /agencies/:id', () => {
    it('declares performance ABOVE the :id route', () => {
      // The trap this controller already warns about twice, for `options` and `picker`.
      // Comments stripped FIRST. The first version searched the raw file, and the earliest match
      // for `@Get(':id')` was inside the comment on `options` that warns about this very trap —
      // so the test reported the route as mis-ordered while the code was correct. Measuring the
      // prose about a rule instead of the rule is a mistake this repo has made before.
      const src = readFileSync(
        join(__dirname, '..', '..', 'src', 'agency', 'agency.controller.ts'), 'utf8',
      ).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<!:)\/\/.*$/gm, '');
      const perf = src.indexOf(`@Get('performance')`);
      const byId = src.indexOf(`@Get(':id')`);
      expect(perf).toBeGreaterThan(-1);
      expect(byId).toBeGreaterThan(-1);
      expect(perf).toBeLessThan(byId);
      // CONTROL — stripping comments did not also remove the decorators being compared, which
      // would make both -1 and the ordering assertion pass on nothing.
      expect(src).toContain(`@Get('picker')`);
      expect(src).toContain(`@Controller('agencies')`);
    });
  });
});
