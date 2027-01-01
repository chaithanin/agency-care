import { readFileSync } from 'fs';
import { join } from 'path';
import { CLASS_MEASURE, classList, type AgencyClass, type AgencyScoreRow } from '../../src/intelligence/intelligence.contract';
import { agencyClasses, rankOrder } from '../../src/intelligence/intelligence.rules';

/**
 * Owner, 2026-12-29, the Management Dashboard's "Agencies: Bring the most customers" box on a phone:
 * "you can see from the higher rankings upper order list and running order going down as you slide
 * down so the higher is showing in the top list". The box listed the class in score order with each
 * agency's overall score rank (#3 above one that brought more customers).
 */

const agency = (name: string, over: Partial<AgencyScoreRow>): AgencyScoreRow => ({
  agencyId: name, name, code: null, sellers: [], communications: 0, meetings: 0, customers: 0, customersVisited: 0,
  reservations: 0, holdings: 0, sales: 0, salesValue: 0, avgValue: 0, conversion: null, lastActivity: null,
  score: 0, rank: 0, classes: [], ...over,
});

/** A scorecard as the dashboard ranks it: score first (rankOrder), rank 1 the best. */
function scorecard(): AgencyScoreRow[] {
  const rows = [
    agency('Alpha', { score: 90, customers: 2, salesValue: 9_000_000 }),
    agency('Bravo', { score: 70, customers: 12, salesValue: 1_000_000 }),
    agency('Charlie', { score: 49, customers: 6, salesValue: 0 }),
    agency('Delta', { score: 40, customers: 9, salesValue: 3_400_000 }),
    agency('Echo', { score: 30, customers: 6, salesValue: 500_000 }), // ties Charlie on customers, ranks below it
    agency('Foxtrot', { score: 10, customers: 0, salesValue: 0 }),
  ].sort(rankOrder);
  rows.forEach((r, i) => { r.rank = i + 1; });
  const classes = agencyClasses(rows.map((r) => ({ ...r, active: true, assigned: true, lastContact: null, lastCustomer: null, createdAt: null })), '2026-12-29');
  return rows.map((r) => ({ ...r, classes: classes.get(r.agencyId)! }));
}

describe('an agency class lists from its highest down, numbered 1, 2, 3', () => {
  const all = scorecard();

  it('"Bring the most customers": the most customers first; a tie goes to the better rank', () => {
    const xs = classList(all, 'most_customers');
    expect(xs.map((r) => [r.rank, r.name, r.customers])).toEqual([
      [1, 'Bravo', 12], [2, 'Delta', 9], [3, 'Charlie', 6], [4, 'Echo', 6], [5, 'Alpha', 2],
    ]);
  });

  it('"Highest sales value": the highest value first', () => {
    expect(classList(all, 'highest_value').map((r) => [r.rank, r.name])).toEqual([
      [1, 'Alpha'], [2, 'Delta'], [3, 'Bravo'], [4, 'Echo'],
    ]);
  });

  it('"Top-performing" is the score order, so its places are the scorecard ranks', () => {
    const xs = classList(all, 'top');
    expect(xs.map((r) => r.rank)).toEqual(xs.map((r) => all.find((a) => a.agencyId === r.agencyId)!.rank));
  });

  it('the places run 1, 2, 3 with no gap, going down the list', () => {
    for (const cls of Object.keys(CLASS_MEASURE) as AgencyClass[]) {
      const xs = classList(all, cls);
      expect(xs.map((r) => r.rank)).toEqual(xs.map((_, i) => i + 1));
      const f = CLASS_MEASURE[cls]!;
      for (let i = 1; i < xs.length; i++) expect(xs[i - 1][f]).toBeGreaterThanOrEqual(xs[i][f]);
    }
  });

  it('a class is picked by the same figure it is ordered by', () => {
    // nobody with none of the figure is in its list, and the ones in it are those with the most
    expect(classList(all, 'most_customers').map((r) => r.name)).not.toContain('Foxtrot');
    expect(classList(all, 'highest_value').map((r) => r.name)).not.toContain('Charlie');
  });

  it('the other classes, and the whole scorecard, keep the scorecard rank and its order', () => {
    const many = all.map((r) => ({ ...r, classes: r.customers >= 3 && r.sales === 0 ? ['enquiries_no_sales' as AgencyClass] : [] }));
    const xs = classList(many, 'enquiries_no_sales');
    expect(xs.map((r) => [r.rank, r.name])).toEqual([[2, 'Bravo'], [3, 'Charlie'], [4, 'Delta'], [5, 'Echo']]);
    expect(classList(all, '').map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('the rows handed in are not renumbered', () => {
    classList(all, 'most_customers');
    expect(all.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe('both places that list a class use that order', () => {
  const src = (p: string) => readFileSync(join(__dirname, '../..', p), 'utf8');
  it('the records box ("Agencies: <class>") and the Agency scorecard table with a class picked', () => {
    expect(src('src/intelligence/intelligence.records.ts')).toContain("isAgencyClass(k) ? classList(all, k) : all");
    const web = src('../web/src/components/intelligence/sectionsBusiness.tsx');
    expect(web).toContain('classList(data.agencies.rows, cls)');
    expect(web).not.toContain('.sort((a, b) => a.rank - b.rank), [data.agencies.rows, cls, q]');
  });
});
