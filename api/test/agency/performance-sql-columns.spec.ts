import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * The raw SQL behind Agency Performance names columns that really exist (2026-11-09).
 *
 * `performance()` is a `$queryRaw`, which is the one place in this codebase where Prisma's types
 * do not help: a mistyped column compiles, passes every unit test, and fails for the first person
 * who opens the report. The report is management-only and needs a signed-in manager, so it cannot
 * be smoke-tested from outside after a deploy either — the canary would look healthy and the page
 * would 500.
 *
 * There is no database here to run the query against. What CAN be checked without one is that
 * every table and column it names is mapped in `schema.prisma`, which is the mistake this guards:
 * `venio_deals`, `deal_no`, `venio_deal_no` and `expected_close_date` are all snake_case `@map`
 * names, none of which the TypeScript compiler will ever look at.
 */

const repo = (...p: string[]) => join(__dirname, '..', '..', ...p);
const schema = readFileSync(repo('prisma', 'schema.prisma'), 'utf8');
const service = readFileSync(repo('src', 'agency', 'agency.service.ts'), 'utf8');

/** The SQL text of `performance()`, comments stripped so prose cannot be mistaken for a query. */
function performanceSql(): string {
  const code = service.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<!:)\/\/.*$/gm, '');
  const start = code.indexOf('async performance(');
  expect(start).toBeGreaterThan(-1);
  const end = code.indexOf('\n  }', start);
  return code.slice(start, end);
}

describe('Agency Performance raw SQL', () => {
  const sql = performanceSql();

  it('CONTROL — the SQL was actually extracted, not an empty string', () => {
    expect(sql).toContain('FROM bookings b');
    expect(sql).toContain('GROUP BY');
    expect(sql.length).toBeGreaterThan(400);
  });

  it('every table it reads is mapped in the schema', () => {
    for (const table of ['bookings', 'agencies', 'venio_deals']) {
      expect(sql).toContain(table);
      expect(schema).toContain(`@@map("${table}")`);
    }
  });

  it('every mapped column it names exists in the schema', () => {
    // Only the snake_case ones: those are @map names the compiler never sees.
    for (const col of ['agency_id', 'booking_date', 'deleted_at', 'venio_deal_no', 'deal_no', 'expected_close_date']) {
      expect(sql).toContain(col);
      expect(schema).toContain(`@map("${col}")`);
    }
  });

  it('CONTROL — the schema check is not vacuous: an invented column is NOT found', () => {
    // Without this, `toContain` on a schema that happens to hold everything proves nothing.
    expect(schema).not.toContain('@map("booking_date_typo")');
    expect(schema).not.toContain('@map("expected_close_dt")');
  });

  it('joins venio_deals on the pair of columns that actually link them', () => {
    // b.venio_deal_no is Booking.venioDealNo; vd.deal_no is VenioDeal.dealNo. Getting this pair
    // the wrong way round would silently join nothing and the earlier years would stay empty —
    // the exact symptom this change exists to fix, reappearing as a clean-looking empty report.
    expect(sql).toMatch(/venio_deals\s+vd\s+ON\s+vd\.deal_no\s*=\s*b\.venio_deal_no/);
  });

  it('counts the proxy rows and the undated rows as two different things', () => {
    // One says "placed by expected close date", the other "no date at all". Collapsing them would
    // make a proxy look like a measurement, which is what the page's warning exists to prevent.
    expect(sql).toContain('"undated"');
    expect(sql).toContain('"byProxy"');
    expect(sql).toMatch(/FILTER\s*\(\s*WHERE[^)]*booking_date IS NULL[^)]*expected_close_date IS NULL/);
    expect(sql).toMatch(/FILTER\s*\(\s*WHERE[^)]*booking_date IS NULL[^)]*expected_close_date IS NOT NULL/);
  });

  it('cuts the year columns off at TODAY, and at Bangkok s today, not the database s', () => {
    // A performance report covers work already done. Postgres CURRENT_DATE is UTC on this
    // instance, which would move the boundary by seven hours — the day-boundary class this
    // project keeps hitting — so the cut-off is passed in from `bangkokToday()`.
    expect(service).toContain('bangkokToday');
    expect(sql).toContain('const today = bangkokToday()');
    expect(sql).toMatch(/COALESCE\(b\.booking_date, vd\.expected_close_date\)::date <= \$\{today\}::date/);
    expect(sql).not.toContain('CURRENT_DATE');
  });

  it('counts the future rows it excluded, so they are reported rather than dropped', () => {
    expect(sql).toContain('"future"');
    expect(sql).toMatch(/FILTER\s*\(\s*WHERE\s*\n?\s*COALESCE\([^)]*\)::date > \$\{today\}::date/);
  });

  it('still has no dataScope filter — legacy deals are the point of the report', () => {
    expect(sql).not.toContain('data_scope');
  });

  it('and still excludes deleted deals', () => {
    expect(sql).toContain('b.deleted_at IS NULL');
  });
});
