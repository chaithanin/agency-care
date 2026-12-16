import { readFileSync } from 'fs';
import { join } from 'path';
import { Prisma } from '@prisma/client';
import { AgencyService } from '../../src/agency/agency.service';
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
 * What "not sold" means here: an agency that INTRODUCED deals in the selection (years, project,
 * search) and has no deal in a won stage in that same selection - the rows whose Sold units cell is
 * blank. One exception, proved below: an agency whose won deal has no date or a future date has a
 * blank cell and HAS sold, so it is left out of the list and counted, not listed.
 *
 * What these tests prove:
 *  - the rule: which agencies stay, which go, and that the totals are the totals of what stays;
 *  - the negative cases: an agency that sold is never listed; the "no agency recorded" row is never
 *    listed; an agency whose only sale is undated is left out AND counted;
 *  - the service applies it only when asked, with one extra query that carries the same project
 *    and search as the rest of the report;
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

/** A database that answers each query of the report the way Postgres would for SAMPLE. */
function fakeDb(opts: { uncounted?: string[] } = {}) {
  const calls: Prisma.Sql[] = [];
  const db = {
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = Prisma.sql(strings, ...(values as never[]));
      calls.push(q);
      if (q.sql.includes('GROUP BY b.agency_id, a.name')) {
        return SAMPLE.map((r) => ({ ...r, deals: BigInt(r.deals) }));
      }
      if (q.sql.includes('"undated"')) return [{ undated: 0n, byProxy: 0n, future: 0n }];
      if (q.sql.includes('SELECT DISTINCT COALESCE')) return [{ name: 'Olympus' }];
      if (q.sql.includes('"units"')) return [{ agencyId: 'siam', deals: 3n, units: 4n }];
      if (q.sql.includes('SELECT DISTINCT b.agency_id')) return (opts.uncounted ?? []).map((agencyId) => ({ agencyId }));
      return [];
    },
    dealStage: { findMany: async () => [{ key: 'transferred' }] },
    // nobody on the staff list is called like the search, so it stays a text search
    employee: { findMany: async () => [], findFirst: async () => null },
    agencyAssignment: { findMany: async () => [] },
  };
  return { db, calls };
}
const service = (db: unknown) =>
  new AgencyService(db as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);

describe('performance() with ?sold=none', () => {
  it('lists only the agencies with no sale, and the totals and counts are theirs', async () => {
    const { db } = fakeDb();
    const r = await service(db).performance(undefined, undefined, undefined, 'none');
    expect(r.agencies.map((a) => a.name)).toEqual(['Bangkok Realty', 'Pattaya Living']);
    expect(r.grandTotal.total).toBe(5);
    expect(r.agencyCount).toBe(2);
    expect(r.soldFilter).toBe('none');
    // every row listed sold nothing, so the sold total of the rows listed is nothing
    expect(r.soldTotal).toEqual({ deals: 0, units: 0 });
    expect(r.agencies.every((a) => a.sold.units === 0)).toBe(true);
  });

  it('CONTROL - without the filter the report is unchanged, and counts agencies but not the no-agency row', async () => {
    const { db, calls } = fakeDb();
    const r = await service(db).performance(undefined, undefined, undefined);
    expect(r.agencies).toHaveLength(4);
    expect(r.agencyCount).toBe(3);
    expect(r.grandTotal.total).toBe(26);
    expect(r.soldTotal).toEqual({ deals: 3, units: 4 });
    expect(r.soldFilter).toBeNull();
    // the extra query is not run when nobody asked for the filter
    expect(calls.some((c) => c.sql.includes('SELECT DISTINCT b.agency_id'))).toBe(false);
  });

  it('NEGATIVE - an agency whose only sale is undated is left out and reported', async () => {
    const { db } = fakeDb({ uncounted: ['pty'] });
    const r = await service(db).performance(undefined, undefined, undefined, 'none');
    expect(r.agencies.map((a) => a.name)).toEqual(['Bangkok Realty']);
    expect(r.soldUncountedLeftOut).toBe(1);
  });

  it('the extra query looks for WON deals with no countable date, under the same project and search', async () => {
    const { db, calls } = fakeDb();
    await service(db).performance(undefined, 'Olympus', 'anna', 'none');
    const q = calls.find((c) => c.sql.includes('SELECT DISTINCT b.agency_id'));
    expect(q).toBeDefined();
    expect(q!.sql).toContain('b.status IN (');
    expect(q!.values).toContain('transferred');
    expect(q!.sql).toMatch(/COALESCE\(b\.booking_date, vd\.expected_close_date\) IS NULL\s+OR COALESCE\(b\.booking_date, vd\.expected_close_date\)::date >/);
    expect(q!.sql).toContain('b.deleted_at IS NULL');
    // same filters as every other query of the report, with the joins they need
    expect(q!.values).toContain('Olympus');
    expect(q!.values).toContain('%anna%');
    expect(q!.sql).toContain('LEFT JOIN agencies a ON a.id = b.agency_id');
    expect(q!.sql).toContain('LEFT JOIN projects p ON p.id = b.project_id');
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
