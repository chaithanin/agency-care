import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { monthRangeUTC } from '../../src/common/day-range';

/**
 * The KPI month was a day short, for anything with a time of day (2026-10-06).
 *
 * Four methods built the period as:
 *
 *     const startDate = new Date(year, month - 1, 1)
 *     const endDate   = new Date(year, month, 0)   // last day of month
 *
 * and compared with `lte: endDate`. `new Date(year, month, 0)` is MIDNIGHT on the last day. Against
 * `planDate`, a date-only column stored at midnight, that is harmless. Against a real timestamp it
 * is not: a task with `doneAt` at 10am on 31 October is after midnight on 31 October, so
 * `lte: midnight` excluded it and October's figure was simply smaller. Same for an agency's
 * `createdAt`. Sixteen comparisons, seven of them against timestamps.
 *
 * It also showed up as an inconsistency anyone could see: the drill-down list had its own
 * `endDate.setHours(23, 59, 59, 999)` and the count it drills into did not — so clicking a number
 * opened a list longer than the number said.
 *
 * The range is half-open now, `[start, endExclusive)`, which includes every instant of the last day
 * whatever time the column carries, and needs no end-of-day arithmetic at the call site.
 */

const SRC = readFileSync(join(__dirname, '..', '..', 'src', 'kpi', 'kpi.service.ts'), 'utf8');

describe('the month as a half-open UTC range', () => {
  it('starts at midnight UTC on the first', () => {
    expect(monthRangeUTC('2026-10')?.start.toISOString()).toBe('2026-10-01T00:00:00.000Z');
  });

  it('ends at midnight UTC on the first of the NEXT month, exclusive', () => {
    expect(monthRangeUTC('2026-10')?.endExclusive.toISOString()).toBe('2026-11-01T00:00:00.000Z');
  });

  it('includes the last instant of the last day — the bug this fixes', () => {
    const r = monthRangeUTC('2026-10')!;
    const taskDoneAt10am = new Date('2026-10-31T10:00:00.000Z');
    const lastMillisecond = new Date('2026-10-31T23:59:59.999Z');
    // Both are inside the half-open range...
    expect(taskDoneAt10am >= r.start && taskDoneAt10am < r.endExclusive).toBe(true);
    expect(lastMillisecond >= r.start && lastMillisecond < r.endExclusive).toBe(true);
    // ...and both were OUTSIDE the old one.
    const oldEnd = new Date(Date.UTC(2026, 10, 0));
    expect(taskDoneAt10am <= oldEnd).toBe(false);
    expect(lastMillisecond <= oldEnd).toBe(false);
  });

  it('excludes the first instant of the next month', () => {
    const r = monthRangeUTC('2026-10')!;
    expect(new Date('2026-11-01T00:00:00.000Z') < r.endExclusive).toBe(false);
  });

  it('crosses a year end', () => {
    const r = monthRangeUTC('2026-12')!;
    expect(r.start.toISOString().slice(0, 10)).toBe('2026-12-01');
    expect(r.endExclusive.toISOString().slice(0, 10)).toBe('2027-01-01');
  });

  it('gets February right in both a leap and a common year', () => {
    expect(monthRangeUTC('2028-02')?.endExclusive.toISOString().slice(0, 10)).toBe('2028-03-01');
    expect(monthRangeUTC('2026-02')?.endExclusive.toISOString().slice(0, 10)).toBe('2026-03-01');
    // 29 Feb 2028 is inside its month; the old midnight end excluded any time of day on it.
    const leapDay = new Date('2028-02-29T15:00:00.000Z');
    const r = monthRangeUTC('2028-02')!;
    expect(leapDay >= r.start && leapDay < r.endExclusive).toBe(true);
  });

  it('is UTC, not the server\'s local midnight', () => {
    // `new Date(year, month - 1, 1)` is local. On a server east of UTC that is the previous month,
    // so the range would start hours early and pull in the month before.
    expect(monthRangeUTC('2026-10')?.start.getUTCHours()).toBe(0);
    expect(monthRangeUTC('2026-10')?.start.getUTCDate()).toBe(1);
  });

  it('refuses what is not a month, rather than guessing one', () => {
    expect(monthRangeUTC('2026-13')).toBeUndefined();
    expect(monthRangeUTC('2026-00')).toBeUndefined();
    expect(monthRangeUTC('2026-1')).toBeUndefined();
    expect(monthRangeUTC('2026-10-06')).toBeUndefined();
    expect(monthRangeUTC('')).toBeUndefined();
    expect(monthRangeUTC('October')).toBeUndefined();
  });
});

describe('the KPI service uses it everywhere', () => {
  it('has no midnight end date left', () => {
    expect(SRC).not.toContain('new Date(year, month, 0)');
  });

  it('compares with an exclusive upper bound, never lte', () => {
    expect(SRC).not.toContain('lte: endDate');
    expect(SRC).toContain('lt: endExclusive');
  });

  it('no longer patches the end date in the drill-down alone', () => {
    // That line is why a number and the list behind it disagreed.
    expect(SRC).not.toContain('endDate.setHours(23, 59, 59, 999)');
  });

  it('refuses a malformed period instead of reporting zeros for some other month', () => {
    // An arbitrary fallback month would answer "this person did nothing" to a question that was
    // never about a month.
    expect(SRC).toContain('is not a month — use yyyy-mm');
    expect(SRC).toContain('throw new BadRequestException(');
  });

  it('builds the range in all four methods through the one guard', () => {
    expect(SRC.split('this.monthRange(period)').length - 1).toBe(4);
  });
});
