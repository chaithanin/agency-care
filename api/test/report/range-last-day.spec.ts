import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { endOfDayExclusive } from '../../src/common/day-range';

/**
 * The reports were missing their own last day, for anything with a time of day (2026-10-06).
 *
 * `new Date('2026-10-31')` is MIDNIGHT. Compared with `lte` that is correct for a date-only column
 * — `planDate`, `apptDate`, `periodDate`, `bookingDate` are all stored at midnight, so `lte`
 * includes their whole day, which is why this survived so long. Against a real timestamp it drops
 * everything after 00:00:00.000 on the last day:
 *
 *   an office visit at 14:00 on 31 Oct   →  excluded from a range ending 31 Oct
 *   a task done at 10:00 on 31 Oct       →  excluded
 *   a lead created at 09:00 on 31 Oct    →  excluded
 *
 * Seven comparisons in report.service.ts were on timestamp columns: officeVisit.visitAt twice,
 * task.doneAt twice, customerLead.createdAt three times. Every one of them under-reported its own
 * final day, and the figure just came out smaller.
 *
 * This is the same fault as the KPI month, found by sweeping for the pattern after fixing that one.
 */

const SRC = readFileSync(join(__dirname, '..', '..', 'src', 'report', 'report.service.ts'), 'utf8');

describe('what the old bound excluded and the new one includes', () => {
  const to = '2026-10-31';
  const oldBound = new Date(to);              // midnight, used with lte
  const newBound = endOfDayExclusive(to)!;    // next midnight, used with lt

  const cases: [string, string][] = [
    ['an office visit at 14:00', '2026-10-31T14:00:00.000Z'],
    ['a task completed at 10:00', '2026-10-31T10:00:00.000Z'],
    ['a lead created one second after midnight', '2026-10-31T00:00:01.000Z'],
    ['the last millisecond of the day', '2026-10-31T23:59:59.999Z'],
  ];

  for (const [what, iso] of cases) {
    it(`${what} was excluded, and is now included`, () => {
      const at = new Date(iso);
      expect(at <= oldBound).toBe(false);   // the bug
      expect(at < newBound).toBe(true);     // the fix
    });
  }

  it('midnight itself was the only instant of the last day that counted', () => {
    const midnight = new Date('2026-10-31T00:00:00.000Z');
    expect(midnight <= oldBound).toBe(true);
    expect(midnight < newBound).toBe(true);
  });

  it('the first instant of the next day is still out', () => {
    expect(new Date('2026-11-01T00:00:00.000Z') < newBound).toBe(false);
  });

  it('a date-only column was never affected, which is why lte stayed on those', () => {
    // planDate is stored at midnight, so `lte: midnight` always included its whole day.
    const planDate = new Date('2026-10-31T00:00:00.000Z');
    expect(planDate <= oldBound).toBe(true);
  });

  it('crosses a month end', () => {
    expect(endOfDayExclusive('2026-10-31')?.toISOString().slice(0, 10)).toBe('2026-11-01');
  });

  it('crosses a year end', () => {
    expect(endOfDayExclusive('2026-12-31')?.toISOString().slice(0, 10)).toBe('2027-01-01');
  });
});

describe('every timestamp comparison in the report service is exclusive now', () => {
  it('has no lte left on visitAt, doneAt or createdAt', () => {
    const offenders = [...SRC.matchAll(/(visitAt|doneAt|createdAt):\s*\{[^}]*lte:/g)].map((m) => m[0]);
    expect(offenders).toEqual([]);
  });

  it('has no shorthand `{ gte, lte }` left on doneAt', () => {
    // This one hid from a line-based search: the shorthand carries no column name beside `lte`.
    expect(SRC).not.toContain('doneAt: { gte, lte }');
  });

  it('keeps lte on the date-only columns, which are correct as they are', () => {
    // Asserted so a later sweep does not "fix" them into a different shape for no reason.
    expect(SRC).toContain('planDate: { gte, lte }');
    expect(SRC).toContain('periodDate: { gte, lte }');
  });

  it('derives the exclusive end through the shared helper', () => {
    // The import gained `businessDayStart` on 2026-11-16, so this asserts the symbol rather than
    // the whole line — pinning the line made the test fail on an unrelated addition to it.
    expect(SRC).toMatch(/import \{[^}]*\bendOfDayExclusive\b[^}]*\} from '\.\.\/common\/day-range';/);
    expect(SRC).toContain('const dayAfter = (iso: string) => endOfDayExclusive(iso)');
  });

  it('keeps the existing behaviour for a malformed date rather than widening the range', () => {
    // `lt: undefined` would drop the upper bound entirely and silently report on everything ever
    // recorded. The fallback keeps today's Invalid Date, which Prisma rejects loudly.
    expect(SRC).toContain('?? new Date(new Date(iso).getTime() + 86_400_000)');
  });
});
