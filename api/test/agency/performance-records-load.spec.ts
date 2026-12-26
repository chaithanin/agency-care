import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * What Agency Performance reads, and how (2026-11-09; customers since 2026-12-26).
 *
 * Until 2026-12-26 the report was a `$queryRaw`, and this file checked that every column the SQL named
 * was mapped in `schema.prisma`: a mistyped column in raw SQL compiles, passes every unit test and fails
 * for the first manager who opens the page. The report now counts customers in Node from records read
 * through Prisma (`performanceCustomersAll`), whose fields the compiler checks - so the guard became:
 * no raw SQL comes back, and the rules the SQL used to carry still hold in the loader.
 */

const repo = (...p: string[]) => join(__dirname, '..', '..', ...p);
const service = readFileSync(repo('src', 'agency', 'agency.service.ts'), 'utf8').replace(/\r\n/g, '\n');
const code = service.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<!:)\/\/.*$/gm, '');
const body = (name: string) => {
  const start = code.indexOf(name);
  expect(start).toBeGreaterThan(-1);
  return code.slice(start, code.indexOf('\n  }\n', start));
};

describe('Agency Performance reads its records through Prisma', () => {
  const perf = body('async performance(');
  const bySeller = body('async performanceBySeller(');
  const rows = body('async performanceCustomers(');
  const load = body('private async performanceCustomersAll(');

  it('CONTROL — the methods were extracted, not empty strings', () => {
    for (const m of [perf, bySeller, rows]) expect(m).toContain('performanceView(');
    expect(load).toContain('performanceCustomers({');
    expect(load.length).toBeGreaterThan(1000);
  });

  it('no raw SQL: nothing the compiler cannot check', () => {
    for (const m of [perf, bySeller, rows, load]) expect(m).not.toMatch(/\$queryRaw|Prisma\.sql/);
  });

  it('deleted records count for nobody: deals, office visits, appointments and arrivals', () => {
    expect(load).toMatch(/booking\.findMany\(\{\s*where: \{ deletedAt: null,/);
    expect((load.match(/officeVisit\.findMany\(\{\s*where: \{ deletedAt: null,/g) ?? []).length).toBe(2);
    expect(load).toMatch(/appointment\.findMany\(\{\s*where: \{ deletedAt: null,/);
  });

  it('still no dataScope filter — legacy imports are most of the history this report exists to show', () => {
    expect(load).not.toMatch(/dataScope|data_scope/);
  });

  it('the Venio expected close date is found by the deal\'s own Venio number, only for imports that kept no date', () => {
    expect(load).toMatch(/deals\.filter\(\(d\) => d\.venioDealNo && !d\.originalCreatedAt && !d\.bookingDate\)/);
    expect(load).toMatch(/venioDeal\.findMany\(\{\s*where: \{ dealNo: \{ in:/);
    expect(load).toContain('expectedCloseDate: d.venioDealNo ? expectedBy.get(d.venioDealNo) ?? null : null');
  });

  it('cuts the year columns off at Bangkok\'s today, not the server\'s', () => {
    // A performance report covers work already done; the server runs in UTC, seven hours behind.
    for (const m of [perf, bySeller, rows]) expect(m).toContain('bangkokToday()');
    expect(code).not.toMatch(/performanceView\([^)]*new Date\(\)/);
  });

  it('an IN list is asked in pieces, well under Postgres\' limit on one query\'s parameters', () => {
    expect(code).toContain('const PERFORMANCE_IDS_AT_ONCE = 5000;');
    expect((load.match(/slice\(i, i \+ PERFORMANCE_IDS_AT_ONCE\)/g) ?? []).length).toBe(2);
  });
});
