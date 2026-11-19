import * as fs from 'fs';
import * as path from 'path';
import { endOfDayExclusive, parseDayUTC } from '../../src/common/day-range';

/**
 * CRM 360 built its own day range, and built it differently from every other report.
 *
 *   { gte: new Date(`${fromStr}T00:00:00`), lte: new Date(`${toStr}T23:59:59`) }
 *
 * Two things wrong. Without a `Z` the string is parsed in the SERVER's local time, so the window
 * would move the day anybody set a timezone on the container — while `common/day-range.ts` states
 * in as many words that these boundaries are midnight UTC "deliberately and consistently". And
 * `23:59:59` is one second short of the day: an office visit or a stage change recorded in that
 * last second fell out of CRM 360 while the same range in `/reports/*` kept it, so the two
 * disagreed about the same period.
 *
 * It now uses the shared helpers and a half-open range, which has no last second to miss.
 */
const SERVICE = fs.readFileSync(
  path.join(__dirname, '..', '..', 'src', 'crm360', 'crm360.service.ts'), 'utf8',
);

describe('CRM 360 uses the one day-range definition', () => {
  it('from the shared helper, not a string built on the spot', () => {
    // Moved to the Bangkok-day rule (owner, 2026-11-19): the same import now also brings
    // `bangkokToday` (the default day) and `businessInstantRange` (the timestamp columns), so the two
    // parsing helpers are asserted by name inside it rather than as the whole line.
    expect(SERVICE).toMatch(/import \{[^}]*\bendOfDayExclusive\b[^}]*\bparseDayUTC\b[^}]*\} from '\.\.\/common\/day-range'/);
    expect(SERVICE).toMatch(/const rangeFrom = parseDayUTC\(fromStr\)/);
    expect(SERVICE).toMatch(/const rangeToExcl = endOfDayExclusive\(toStr\)/);
  });

  it('half-open, like /reports/*', () => {
    expect(SERVICE).toMatch(/const range = allTime[\s\S]{0,200}lt: rangeToExcl/);
  });

  it('with no hand-written end-of-day left in the code', () => {
    // the comment above the fix quotes the old expression on purpose, so match the code only
    const code = SERVICE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    expect(code).not.toMatch(/T23:59:59/);
  });

  it('and the all-time floor is pinned to UTC too', () => {
    expect(SERVICE).toMatch(/new Date\('2000-01-01T00:00:00\.000Z'\)/);
  });
});

describe('the boundary the old form dropped', () => {
  const lastSecond = new Date('2026-10-26T23:59:59.500Z');

  it('a record in the last fraction of the final day is inside the range now', () => {
    const end = endOfDayExclusive('2026-10-26')!;
    expect(lastSecond < end).toBe(true);
  });

  it('and the old form excluded it', () => {
    // the exact expression that was in the file, minus the timezone question
    const oldEnd = new Date('2026-10-26T23:59:59.000Z');
    expect(lastSecond <= oldEnd).toBe(false);
  });

  it('the first instant of the day is included', () => {
    expect(parseDayUTC('2026-10-26')!.toISOString()).toBe('2026-10-26T00:00:00.000Z');
  });

  it('and the first instant of the NEXT day is not', () => {
    const end = endOfDayExclusive('2026-10-26')!;
    expect(end.toISOString()).toBe('2026-10-27T00:00:00.000Z');
    expect(new Date('2026-10-27T00:00:00.000Z') < end).toBe(false);
  });
});

describe('a malformed date does not become a silently wrong window', () => {
  it('a day that does not exist is refused by the helper', () => {
    // `new Date('2026-02-30')` is a valid Date of 2 March — the old form would have used it
    expect(parseDayUTC('2026-02-30')).toBeUndefined();
    expect(endOfDayExclusive('2026-02-30')).toBeUndefined();
  });

  it('so CRM 360 falls back to today rather than to an invalid date', () => {
    expect(SERVICE).toMatch(/parseDayUTC\(fromStr\) \?\? parseDayUTC\(todayStr\)!/);
    expect(SERVICE).toMatch(/endOfDayExclusive\(toStr\) \?\? endOfDayExclusive\(todayStr\)!/);
  });
});
