import { readFileSync } from 'fs';
import { join } from 'path';
import {
  BUSINESS_TIME_ZONE, businessDay, businessDayStart, businessInstantRange,
} from '../../src/common/day-range';

/**
 * Timestamp columns are bounded by the BUSINESS day, not the UTC one (owner, 2026-11-11).
 *
 * ── The gap ────────────────────────────────────────────────────────────────
 *
 * Bangkok is UTC+7, so anything recorded between 00:00 and 06:59 local carries a UTC timestamp on
 * the PREVIOUS day. A range built from UTC midnights therefore files seven hours of every day under
 * the day before — silently, with no error and no missing-row warning, because the row exists and
 * simply answers a different question than the one the label on the screen asks.
 *
 * `day-range.ts` already drew this distinction for TODAY (`businessDay()` returns `dateKey` for
 * date-only columns and `start`/`endExclusive` for timestamps) but had nothing for a chosen month or
 * a chosen From–To range. So `scheduling.service.ts` built one pair of UTC midnights and fed it to
 * both kinds of column from the same object.
 *
 * ── What this pins ─────────────────────────────────────────────────────────
 *
 *   1. The conversion itself, including the 17:00Z shape and the half-open end.
 *   2. The GAP, demonstrated: an instant inside the business month that the UTC-midnight range
 *      misses, and one the UTC range wrongly includes. Without both directions a test passes on a
 *      conversion that merely moves the window rather than moving it the right way.
 *   3. `businessDayStart` agreeing with `businessDay()`, which derives the same instant by another
 *      route — the two must not drift.
 *   4. The four call sites in `scheduling.service.ts` using the instant pair, and no bound on a
 *      timestamp column being left on the date-only pair.
 */

const repo = (...p: string[]) => join(__dirname, '..', '..', ...p);
const D = (iso: string) => new Date(iso);

describe('businessDayStart', () => {
  it('turns a UTC-midnight date key into 17:00Z the previous day', () => {
    expect(businessDayStart(D('2026-11-01T00:00:00.000Z')).toISOString())
      .toBe('2026-10-31T17:00:00.000Z');
    expect(businessDayStart(D('2026-12-01T00:00:00.000Z')).toISOString())
      .toBe('2026-11-30T17:00:00.000Z');
  });

  it('agrees with businessDay(), which reaches the same instant another way', () => {
    // Pick an instant, ask businessDay() for its day, then convert that day's key back.
    const b = businessDay(D('2026-11-11T02:30:00.000Z')); // 09:30 in Bangkok
    expect(b.ymd).toBe('2026-11-11');
    expect(businessDayStart(b.dateKey).toISOString()).toBe(b.start.toISOString());
  });

  it('is derived from the zone, not a hardcoded +7', () => {
    // A zone with a different offset moves the answer, which a literal 7 could not do.
    expect(businessDayStart(D('2026-11-01T00:00:00.000Z'), 'UTC').toISOString())
      .toBe('2026-11-01T00:00:00.000Z');
    expect(BUSINESS_TIME_ZONE).toBe('Asia/Bangkok');
  });
});

describe('businessInstantRange — the seven hours that were filed under the wrong day', () => {
  // November 2026 as the date-only pair every caller already had.
  const utcMonth = { gte: D('2026-11-01T00:00:00.000Z'), lt: D('2026-12-01T00:00:00.000Z') };
  const bkkMonth = businessInstantRange(utcMonth);

  const inRange = (r: { gte: Date; lt: Date }, t: Date) => t >= r.gte && t < r.lt;

  it('spans 17:00Z to 17:00Z', () => {
    expect(bkkMonth.gte.toISOString()).toBe('2026-10-31T17:00:00.000Z');
    expect(bkkMonth.lt.toISOString()).toBe('2026-11-30T17:00:00.000Z');
  });

  it('CATCHES a row the UTC range missed — 03:00 Bangkok on the 1st', () => {
    const t = D('2026-10-31T20:00:00.000Z'); // 03:00 on 1 Nov in Bangkok
    expect(inRange(bkkMonth, t)).toBe(true);
    expect(inRange(utcMonth, t)).toBe(false); // the bug, stated
  });

  it('EXCLUDES a row the UTC range wrongly counted — 03:00 Bangkok on 1 December', () => {
    const t = D('2026-11-30T20:00:00.000Z'); // 03:00 on 1 Dec in Bangkok
    expect(inRange(bkkMonth, t)).toBe(false);
    expect(inRange(utcMonth, t)).toBe(true); // it leaked in before
    // Both directions matter: a conversion that only widened would pass the test above on its own.
  });

  it('keeps the ordinary case identical, which is why this never looked wrong', () => {
    for (const t of ['2026-11-05T05:00:00.000Z', '2026-11-20T09:30:00.000Z', '2026-11-29T23:00:00.000Z']) {
      expect(inRange(bkkMonth, D(t))).toBe(inRange(utcMonth, D(t)));
    }
  });

  it('is half-open: the end instant itself is out', () => {
    expect(inRange(bkkMonth, bkkMonth.gte)).toBe(true);
    expect(inRange(bkkMonth, bkkMonth.lt)).toBe(false);
    // and nothing falls between the old `lte: …23:59:59.999` boundary and the next bound
    const lostUnderOldBoundary = D('2026-11-30T16:59:59.999Z');
    expect(inRange(bkkMonth, lostUnderOldBoundary)).toBe(true);
  });

  it('a single day converts the same way a month does', () => {
    const oneDay = businessInstantRange({
      gte: D('2026-11-11T00:00:00.000Z'), lt: D('2026-11-12T00:00:00.000Z'),
    });
    expect(oneDay.gte.toISOString()).toBe('2026-11-10T17:00:00.000Z');
    expect(oneDay.lt.toISOString()).toBe('2026-11-11T17:00:00.000Z');
    expect(oneDay.lt.getTime() - oneDay.gte.getTime()).toBe(86_400_000);
  });
});

describe('scheduling.service.ts uses the right pair for each kind of column', () => {
  const SRC = readFileSync(repo('src', 'scheduling', 'scheduling.service.ts'), 'utf8');
  const code = SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<!:)\/\/.*$/gm, '');

  it('ym() returns both pairs', () => {
    expect(code).toContain('instantGte');
    expect(code).toContain('instantLt');
    expect(code).toContain('businessInstantRange');
  });

  it('every timestamp column is bounded by the instant pair', () => {
    // agency.createdAt in two places: newAgencyStatus here, and the seller leaderboard, whose `where`
    // moved to seller-performance.rules.ts on 2026-12-15 (#47) so its figure and its records share it
    const created = code.match(/createdAt: \{ gte[^}]*\}/g) ?? [];
    expect(created).toHaveLength(1);
    for (const m of created) expect(m).toContain('instantGte');
    const rules = readFileSync(repo('src', 'scheduling', 'seller-performance.rules.ts'), 'utf8');
    expect(rules).toContain('createdAt: { gte: w.instantGte, lt: w.instantLt }');
    expect(code).toContain('where: where.added');
    // officeVisit.visitAt / updatedAt in myDay
    expect(code).toContain('visitAt: rangeInstants');
    expect(code).toContain('updatedAt: rangeInstants');
    expect(code).toContain('lt: businessDayStart(');
  });

  it('no timestamp column is left on the date-only pair', () => {
    for (const bad of [
      'createdAt: { gte, lt }',
      'visitAt: { gte: rangeFrom',
      'updatedAt: { gte: rangeFrom',
      'rangeToEnd',
    ]) {
      expect(code).not.toContain(bad);
    }
    // Control: the date-only pair is still used, and SHOULD be — `planDate` is a calendar day and
    // bounding it by instants would be the same bug in the other direction. Without this the
    // assertions above would also pass on a file that had deleted every bound.
    expect(code).toContain('planDate: { gte, lt }');
  });

  it('myDay parses its days with the round-tripping parser', () => {
    // `new Date('2026-02-30')` is 2 March, which answers a range two days wider than asked for.
    expect(code).toContain('const dayUTC = (s?: string) => parseDayUTC(s)');
    expect(code).not.toContain('new Date(s as string)');
  });
});
