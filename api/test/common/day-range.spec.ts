import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { dayStringOr, endOfDayExclusive, isDayString, parseDayUTC } from '../../src/common/day-range';

/**
 * One date guard, replacing five copies (2026-10-06).
 *
 * Training, expenses, bookings, scheduling and agency onboarding had each written the same guard,
 * differing only in `isNaN` versus `Number.isNaN`, and all five shared one hole:
 *
 *   new Date('2026-02-30')  →  a valid Date of 2 March
 *
 * An isNaN check passes that, so a range asked for "to 30 Feb" came back two days wider than
 * requested, with nothing on screen or in the log to say so. The guard here is a ROUND TRIP, so a
 * value that does not come back as the string that went in is refused.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

describe('reading a day', () => {
  it('accepts a real day, at midnight UTC', () => {
    const d = parseDayUTC('2026-10-06');
    expect(d?.toISOString()).toBe('2026-10-06T00:00:00.000Z');
  });

  it('accepts 29 February in a leap year', () => {
    expect(parseDayUTC('2028-02-29')?.toISOString().slice(0, 10)).toBe('2028-02-29');
  });

  it('REFUSES 29 February in a non-leap year instead of sliding to 1 March', () => {
    expect(new Date('2026-02-29T00:00:00.000Z').toISOString().slice(0, 10)).toBe('2026-03-01');
    expect(parseDayUTC('2026-02-29')).toBeUndefined();
  });

  it('REFUSES 30 February — the hole all five copies had', () => {
    expect(new Date('2026-02-30T00:00:00.000Z').toISOString().slice(0, 10)).toBe('2026-03-02');
    expect(parseDayUTC('2026-02-30')).toBeUndefined();
  });

  it('refuses 31 April the same way', () => {
    expect(parseDayUTC('2026-04-31')).toBeUndefined();
  });

  it('refuses absent, empty and whitespace', () => {
    expect(parseDayUTC(undefined)).toBeUndefined();
    expect(parseDayUTC(null)).toBeUndefined();
    expect(parseDayUTC('')).toBeUndefined();
    expect(parseDayUTC('   ')).toBeUndefined();
  });

  it('refuses anything that is not yyyy-mm-dd', () => {
    expect(parseDayUTC('06/10/2026')).toBeUndefined();
    expect(parseDayUTC('2026-10')).toBeUndefined();
    expect(parseDayUTC('2026-10-06T10:00:00Z')).toBeUndefined();
    expect(parseDayUTC('last month')).toBeUndefined();
    expect(parseDayUTC('2026-1-6')).toBeUndefined();
  });

  it('refuses month and day 00, which parse to the month before', () => {
    expect(parseDayUTC('2026-00-10')).toBeUndefined();
    expect(parseDayUTC('2026-10-00')).toBeUndefined();
  });

  it('is midnight UTC and not local, so the boundary does not move with the server', () => {
    // The callers compare against stored timestamps; a local parse would shift every range by the
    // machine's offset, which is the sort of thing that only shows up after a server move.
    expect(parseDayUTC('2026-10-06')?.getUTCHours()).toBe(0);
    expect(parseDayUTC('2026-10-06')?.getUTCMinutes()).toBe(0);
  });
});

describe('isDayString', () => {
  it('agrees with parseDayUTC', () => {
    expect(isDayString('2026-10-06')).toBe(true);
    expect(isDayString('2026-02-30')).toBe(false);
    expect(isDayString('')).toBe(false);
  });
});

describe('dayStringOr, for controllers that pass a string on', () => {
  it('keeps a real day', () => {
    expect(dayStringOr('2026-10-06', '2026-10-01')).toBe('2026-10-06');
  });

  it('falls back for the empty string that `??` lets through', () => {
    expect(dayStringOr('', '2026-10-01')).toBe('2026-10-01');
    expect(dayStringOr(undefined, '2026-10-01')).toBe('2026-10-01');
  });

  it('falls back for an impossible day', () => {
    expect(dayStringOr('2026-02-30', '2026-10-01')).toBe('2026-10-01');
  });

  it('always returns something that makes a valid Date', () => {
    for (const bad of ['', 'x', '2026-02-30', '0000-00-00', '2026-13-01']) {
      expect(isNaN(new Date(dayStringOr(bad, '2026-10-01')).getTime())).toBe(false);
    }
  });
});

describe('endOfDayExclusive', () => {
  it('is the next midnight, so the last day counts in full', () => {
    // `lte: that day` matches only timestamps at exactly midnight, so anything recorded later in
    // the day falls out of its own range and reads as missing data.
    expect(endOfDayExclusive('2026-10-06')?.toISOString()).toBe('2026-10-07T00:00:00.000Z');
  });

  it('crosses a month end', () => {
    expect(endOfDayExclusive('2026-10-31')?.toISOString().slice(0, 10)).toBe('2026-11-01');
  });

  it('crosses a leap day', () => {
    expect(endOfDayExclusive('2028-02-28')?.toISOString().slice(0, 10)).toBe('2028-02-29');
    expect(endOfDayExclusive('2028-02-29')?.toISOString().slice(0, 10)).toBe('2028-03-01');
  });

  it('refuses what parseDayUTC refuses', () => {
    expect(endOfDayExclusive('2026-02-30')).toBeUndefined();
    expect(endOfDayExclusive('')).toBeUndefined();
  });
});

describe('the five endpoints now share it', () => {
  const files = [
    ['training', 'training.controller.ts'],
    ['expenses', 'expenses.controller.ts'],
    // the booking list's filter moved into its rules file, shared with the stage counts (2026-12-09)
    ['booking', 'booking-list.rules.ts'],
    ['agency-onboarding', 'agency-onboarding.service.ts'],
    ['scheduling', 'scheduling.service.ts'],
  ] as const;

  for (const parts of files) {
    it(`${parts[0]} imports the shared guard`, () => {
      // The names beside it are not pinned: `scheduling.service.ts` also takes `requireDayUTC` for
      // its write path. What matters is that `parseDayUTC` comes from day-range and not from a copy
      // of its own, which is what the next test holds.
      expect(SRC(...parts)).toMatch(/import \{[^}]*\bparseDayUTC\b[^}]*\} from '\.\.\/common\/day-range';/);
    });

    it(`${parts[0]} no longer keeps its own copy`, () => {
      // The copies are what let five endpoints disagree about whether 30 February exists.
      expect(SRC(...parts)).not.toContain('const day = (v?: string) => {');
    });
  }
});
