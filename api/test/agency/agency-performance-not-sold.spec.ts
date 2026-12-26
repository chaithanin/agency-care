import { readFileSync } from 'fs';
import { join } from 'path';
import { fakeDb, serviceOn, SAMPLE as RECORDS } from './performance-fake-db';
import {
  agenciesWithoutSales, buildPerformanceTable, performanceSoldFilter, type PerformanceRow,
} from '../../src/agency/agency-performance.rules';

/**
 * Agency Performance: a running number on every agency, and "agency brought customers, not sold".
 *
 * Requested 2026-12-03 from two screenshots of the Performance tab:
 *  - "running number from 1 2 3 4 5 so we can see total how many agency";
 *  - "add button 'Agency bring customer and not sold for us' - we want to see the agency list
 *    performance whom bring us the customer but they did not sold for us".
 *
 * What "not sold" means here: an agency that BROUGHT customers in the selection (years, project,
 * search) none of whom has a deal at Booking or a later stage (owner, 2026-12-26; it was "no won deal"
 * among the deals introduced before) - the rows whose Sold units cell is blank. One exception, proved
 * below: an agency whose only customer who booked has no date or a future one has a blank cell and HAS
 * sold, so it is left out of the list and counted, not listed. The customers themselves are proved in
 * performance-customers.spec.ts.
 *
 * What these tests prove:
 *  - the rule: which agencies stay, which go, and that the totals are the totals of what stays;
 *  - the negative cases: an agency that sold is never listed; the "no agency recorded" row is never
 *    listed; an agency whose only sale is undated is left out AND counted;
 *  - the service applies it only when asked, to the same customers as the rest of the report;
 *  - the page sends `sold=none`, numbers only agencies, and says how many there are.
 */

const row = (agencyId: string | null, agencyName: string | null, year: number, deals: number): PerformanceRow =>
  ({ agencyId, agencyName, year, deals });

// Siam sold, Bangkok and Pattaya did not, and some deals have no agency at all.
const SAMPLE = [
  row('siam', 'Siam Homes', 2025, 10),
  row('siam', 'Siam Homes', 2026, 4),
  row('bkk', 'Bangkok Realty', 2025, 3),
  row('pty', 'Pattaya Living', 2026, 2),
  row(null, null, 2026, 7),
];

describe('the rule: agencies that brought customers and sold nothing', () => {
  const table = buildPerformanceTable(SAMPLE);

  it('keeps the agencies with no sale, in the table order, and drops the one that sold', () => {
    const { table: t, leftOut } = agenciesWithoutSales(table, new Set(['siam']));
    expect(t.agencies.map((a) => a.agencyId)).toEqual(['bkk', 'pty']);
    expect(leftOut).toBe(0);
  });

  it('the totals are the totals of the rows that remain', () => {
    const { table: t } = agenciesWithoutSales(table, new Set(['siam']));
    expect(t.grandTotal.total).toBe(5);
    expect(t.grandTotal.byYear).toEqual({ 2025: 3, 2026: 2 });
    // CONTROL - the unfiltered table counted Siam and the no-agency deals too
    expect(table.grandTotal.total).toBe(26);
  });

  it('a year none of the remaining agencies has deals in is not a column', () => {
    const t = buildPerformanceTable([row('siam', 'Siam', 2024, 5), row('bkk', 'Bangkok', 2025, 1)]);
    expect(t.years).toEqual([2024, 2025]);
    expect(agenciesWithoutSales(t, new Set(['siam'])).table.years).toEqual([2025]);
  });

  it('NEGATIVE - the "No agency recorded" row is never listed: nobody can be called about it', () => {
    const { table: t } = agenciesWithoutSales(table, new Set());
    expect(t.agencies.some((a) => a.agencyId === null)).toBe(false);
    expect(t.agencies.map((a) => a.agencyId)).toEqual(['siam', 'bkk', 'pty']);
  });

  it('NEGATIVE - an agency whose only sale has no countable date is left out, and counted', () => {
    // Pattaya won a deal, but it is undated or dated after today, so no year column holds it and
    // its Sold cell is blank. It HAS sold: listing it would send somebody to ask why it never sells.
    const { table: t, leftOut } = agenciesWithoutSales(table, new Set(['siam']), new Set(['pty']));
    expect(t.agencies.map((a) => a.agencyId)).toEqual(['bkk']);
    expect(leftOut).toBe(1);
  });

  it('a counted sale wins over an uncounted one - the agency is simply one that sold', () => {
    const { leftOut } = agenciesWithoutSales(table, new Set(['siam']), new Set(['siam']));
    expect(leftOut).toBe(0);
  });

  it('every agency sold: an empty list with zero totals, not an error', () => {
    const { table: t } = agenciesWithoutSales(table, new Set(['siam', 'bkk', 'pty']));
    expect(t.agencies).toEqual([]);
    expect(t.grandTotal).toEqual({ byYear: {}, total: 0 });
    expect(t.years).toEqual([]);
  });

  it('the notes about undated, proxy-dated and future deals are carried through unchanged', () => {
    const noted = buildPerformanceTable(SAMPLE, 7, null, 12, 1);
    const { table: t } = agenciesWithoutSales(noted, new Set(['siam']));
    expect([t.undated, t.byProxyDate, t.future]).toEqual([7, 12, 1]);
    expect(t.availableYears).toEqual(noted.availableYears);
  });

  it('only the exact word "none" turns the filter on', () => {
    expect(performanceSoldFilter('none')).toBe('none');
    expect(performanceSoldFilter(' NONE ')).toBe('none');
    for (const v of [undefined, null, '', 'all', 'sold', 'nonee']) expect(performanceSoldFilter(v)).toBeNull();
  });
});

describe('performance() with ?sold=none', () => {
  it('lists only the agencies none of whose customers booked, and the totals and counts are theirs', async () => {
    const { db } = fakeDb(RECORDS);
    const r = await serviceOn(db).performance(undefined, undefined, undefined, 'none');
    // Siam sold (Somchai booked); Pattaya's only buyer is undated, so it is left out (below)
    expect(r.agencies.map((a) => a.name)).toEqual(['Bangkok Realty']);
    expect(r.grandTotal.total).toBe(2);
    expect(r.agencyCount).toBe(1);
    expect(r.soldFilter).toBe('none');
    // every row listed sold nothing, so the sold total of the rows listed is nothing
    expect(r.soldTotal).toEqual({ customers: 0, deals: 0, units: 0 });
    expect(r.agencies.every((a) => a.sold.units === 0)).toBe(true);
  });

  it('CONTROL - without the filter the report is unchanged: every agency, customers counted once', async () => {
    const { db } = fakeDb(RECORDS);
    const r = await serviceOn(db).performance(undefined, undefined, undefined);
    expect(r.agencies.map((a) => a.name).sort()).toEqual(['Bangkok Realty', 'Pattaya Living', 'Siam Homes']);
    expect(r.agencyCount).toBe(3);
    expect(r.grandTotal.total).toBe(6);
    expect(r.soldTotal).toEqual({ customers: 1, deals: 1, units: 2 });
    expect(r.soldFilter).toBeNull();
    expect(r.soldUncountedLeftOut).toBe(0);
  });

  it('NEGATIVE - an agency whose only customer who booked is undated is left out and reported', async () => {
    const { db } = fakeDb(RECORDS);
    const r = await serviceOn(db).performance(undefined, undefined, undefined, 'none');
    expect(r.agencies.some((a) => a.name === 'Pattaya Living')).toBe(false);
    expect(r.soldUncountedLeftOut).toBe(1);
  });

  it('NEGATIVE - a Reservation is not a sale: Bangkok Realty\'s Ann reserved and is still "not sold"', async () => {
    const { db } = fakeDb(RECORDS);
    const r = await serviceOn(db).performance(undefined, undefined, undefined, 'none');
    expect(r.agencies.find((a) => a.name === 'Bangkok Realty')?.byYear).toEqual({ 2024: 1, 2025: 1 });
  });

  it('under the same project and search as the rest of the report', async () => {
    const { db } = fakeDb(RECORDS);
    const r = await serviceOn(db).performance(undefined, 'Olympus', 'bangkok', 'none');
    expect(r.project).toBe('Olympus');
    expect(r.q).toBe('bangkok');
    expect(r.agencies.map((a) => a.name)).toEqual(['Bangkok Realty']);
  });
});

describe('the page', () => {
  const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/(?<!:)\/\/.*$/gm, '');
  const PAGE = strip(readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'AgencyPerformancePage.tsx'), 'utf8'));
  const CTL = readFileSync(join(__dirname, '..', '..', 'src', 'agency', 'agency.controller.ts'), 'utf8');

  it('CONTROL - comments were stripped and real code survived', () => {
    expect(PAGE).toContain('export default function AgencyPerformancePage');
    expect(PAGE).not.toContain('requested 2026-12-03');
  });

  it('the button sends sold=none, and the route passes it on', () => {
    expect(PAGE).toContain("if (unsold) params.sold = 'none';");
    expect(PAGE).toContain('Agency brought customers, not sold');
    expect(PAGE).toContain('onClick={() => setOnlyUnsold((v) => !v)}');
    expect(CTL).toContain("@Query('sold') sold?: string");
    expect(CTL).toContain('this.service.performance(years, project, q, sold, sellerId, sellerRole)');
  });

  it('a No. column, numbering agencies only, and the count beside the Grand Total', () => {
    expect(PAGE).toContain('<TableCell align="right" sx={{ width: 56 }}>No.</TableCell>');
    expect(PAGE).toMatch(/for \(const a of data\?\.agencies \?\? \[\]\) if \(a\.agencyId\) m\.set\(a, \+\+n\);/);
    expect(PAGE).toContain("{rowNo.get(a) ?? ''}");
    expect(PAGE).toContain("{agencyCount === 1 ? 'agency' : 'agencies'}");
    // the export carries the same numbers
    expect(PAGE).toContain("const head = ['No.', 'Agency Name'");
  });

  it('an empty result under the filter says why, and offers the way back', () => {
    expect(PAGE).toContain('title="Every agency in this selection has sold"');
    expect(PAGE).toContain('onClick={() => setOnlyUnsold(false)}>Show all agencies</Button>');
  });

  it('the agencies left out for an undated sale are reported, not silently dropped', () => {
    expect(PAGE).toMatch(/onlyUnsold && \(data\.soldUncountedLeftOut \?\? 0\) > 0 &&/);
  });
});
