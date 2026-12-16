import 'reflect-metadata';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { validateSync } from 'class-validator';
import { IsOptional } from 'class-validator';
import { IsRealDate, isRealDateString } from '../../src/common/is-real-date';

/**
 * A date a caller sends must be a day that exists.
 *
 * `@IsDateString()` and `@IsISO8601()` both delegate to validator.js's `isISO8601`, which checks the
 * SHAPE and not the calendar. So `2026-02-30` passed validation, `new Date` turned it into 2 March,
 * and the value was stored as a day nobody chose — a promotion running on the wrong dates, a task
 * deadline quietly moved.
 *
 * This is the same defect #252 fixed for query strings (`?to=2026-02-30` silently widened a range
 * by two days), arriving through a DTO instead. It reuses the same calendar check, so the write side
 * and the read side now agree on what a day is.
 *
 * The first test below is the one that matters: it demonstrates that the validator being REPLACED
 * accepts the bad value, so the change is not a tidy-up.
 */

describe('what the old validator let through', () => {
  it('@IsDateString accepts 2026-02-30 — this is why the change exists', () => {
    // Asserted against class-validator itself, not from memory of its behaviour.
    const { IsDateString } = require('class-validator') as typeof import('class-validator');
    class Old { @IsDateString() d!: string; }
    const o = new Old();
    o.d = '2026-02-30';
    expect(validateSync(o)).toEqual([]); // accepted
    // and this is what it then becomes
    expect(new Date('2026-02-30').toISOString().slice(0, 10)).toBe('2026-03-02');
  });

  it('and the new one refuses it', () => {
    class New { @IsRealDate() d!: string; }
    const n = new New();
    n.d = '2026-02-30';
    const errs = validateSync(n);
    expect(errs).toHaveLength(1);
    expect(JSON.stringify(errs[0].constraints)).toMatch(/real calendar date/);
  });
});

describe('what it accepts', () => {
  it('a plain day, and an ISO timestamp with or without an offset', () => {
    for (const s of [
      '2026-10-31',
      '2026-10-31T08:00:00Z',
      '2026-10-31T08:00:00.123Z',
      '2026-10-31T08:00:00+07:00',
      '  2026-10-31  ',      // trimmed
      '2026-10-31 08:00:00', // a space instead of T, which Date reads
    ]) {
      expect(isRealDateString(s)).toBe(true);
    }
  });

  it('a leap day only in a leap year', () => {
    expect(isRealDateString('2024-02-29')).toBe(true);
    expect(isRealDateString('2026-02-29')).toBe(false);
    expect(isRealDateString('2100-02-29')).toBe(false); // century, not a leap year
    expect(isRealDateString('2000-02-29')).toBe(true);  // divisible by 400
  });

  it('an offset that puts the instant on another UTC day is still the day it says', () => {
    // 23:00 +07:00 is the previous day in UTC. Validating the parsed instant's UTC day would
    // reject or mis-read this; the day in the TEXT is what the sender meant.
    expect(isRealDateString('2026-10-31T23:00:00+07:00')).toBe(true);
    expect(isRealDateString('2026-10-01T00:30:00+07:00')).toBe(true);
  });
});

describe('what it refuses', () => {
  it('a day that does not exist', () => {
    for (const s of ['2026-02-30', '2026-04-31', '2026-13-01', '2026-00-10', '2026-10-32', '2026-10-00']) {
      expect(isRealDateString(s)).toBe(false);
    }
  });

  it('an impossible day with a time attached — the time does not rescue it', () => {
    expect(isRealDateString('2026-02-30T00:00:00Z')).toBe(false);
    expect(isRealDateString('2026-13-01T08:00:00+07:00')).toBe(false);
  });

  it('nothing, blank, and garbage', () => {
    for (const v of ['', '   ', 'garbage', 'yesterday', 'null', undefined, null, 0, {}, [], new Date()]) {
      expect(isRealDateString(v)).toBe(false);
    }
  });

  it('a real day followed by an unreadable time', () => {
    expect(isRealDateString('2026-10-31T99:99:99Z')).toBe(false);
    expect(isRealDateString('2026-10-31Tnope')).toBe(false);
  });

  it('and ISO forms this product does not send, which is the narrowing', () => {
    // Accepted by @IsDateString, refused here. Listed so the narrowing is explicit rather than
    // discovered by somebody whose request stopped working.
    for (const s of ['20261031', '2026-305', '2026-W44-6', '2026-10']) {
      expect(isRealDateString(s)).toBe(false);
    }
  });
});

describe('as a decorator it behaves like the one it replaces', () => {
  it('optional still means optional', () => {
    class D { @IsOptional() @IsRealDate() d?: string; }
    const d = new D();
    expect(validateSync(d)).toEqual([]);
    d.d = '2026-10-31';
    expect(validateSync(d)).toEqual([]);
    d.d = '2026-02-30';
    expect(validateSync(d)).toHaveLength(1);
  });

  it('a custom message is kept', () => {
    class D { @IsRealDate({ message: 'Invalid start date' }) d!: string; }
    const d = new D();
    d.d = '2026-02-30';
    expect(validateSync(d)[0].constraints).toEqual({ isRealDate: 'Invalid start date' });
  });
});

describe('nothing is left on the loose validator', () => {
  const SRC = join(__dirname, '..', '..', 'src');

  function sources(dir: string, acc: string[] = []): string[] {
    for (const e of readdirSync(dir)) {
      const p = join(dir, e);
      if (statSync(p).isDirectory()) sources(p, acc);
      else if (e.endsWith('.ts') && !e.includes('.spec.')) acc.push(p);
    }
    return acc;
  }

  // Comments stripped: is-real-date.ts explains at length what it replaces, and a guard must not
  // match its own documentation — the third time that trap has come up today.
  const code = (f: string) => readFileSync(f, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

  it('no DTO still uses @IsDateString or @IsISO8601', () => {
    const offenders = sources(SRC)
      .filter((f) => /@Is(DateString|ISO8601)\s*\(/.test(code(f)))
      .map((f) => f.slice(f.indexOf('src')));
    expect(offenders).toEqual([]);
  });

  it('and the replacement is actually applied in all four DTO files', () => {
    const used = sources(SRC).filter((f) => /@IsRealDate\s*\(/.test(code(f)));
    expect(used.length).toBe(4);
    const total = used.reduce((n, f) => n + (code(f).match(/@IsRealDate\s*\(/g)?.length ?? 0), 0);
    // (2026-12-15: + the Standard Terms' valid-from and valid-to, both on the strict validator)
    expect(total).toBe(24); // 3 agency + 10 promotion + 4 task + 7 visit
  });
});
