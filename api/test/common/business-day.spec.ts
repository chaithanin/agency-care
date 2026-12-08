import 'reflect-metadata';
import { activityTodayWhere } from '../../src/dashboard/activity-today.rules';
import { readFileSync } from 'fs';
import { join } from 'path';
import { businessDay, zoneOffsetMs } from '../../src/common/day-range';

/**
 * A business day is TWO values, and using one for the other counts the wrong day (2026-10-06).
 *
 * The Dashboard service had a method called `bkkDay()` whose body was pure UTC:
 *
 *     const d0 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
 *
 * So the dashboard showed yesterday's figures until 07:00 every morning, and the name is why nobody
 * noticed. It returned ONE pair of bounds and fed both kinds of column from it, which is the second
 * half of the problem:
 *
 *   DATE-ONLY columns (`planDate`, `apptDate`, holiday and leave dates) are stored at UTC midnight.
 *   The thing to compare them with is the DATE — `dateKey`.
 *
 *   TIMESTAMP columns (`checkinAt`, `createdAt`, `visitAt`) hold a real instant. The Thai day spans
 *   17:00 UTC yesterday to 17:00 UTC today — `start` to `endExclusive`.
 *
 * Swapping them is subtle and silent: using `start` on `planDate` pulls in yesterday's plans,
 * because yesterday's midnight-stored date is after 17:00 the day before.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

/** 02:00 Bangkok on 7 Oct — the window where UTC still says the 6th. */
const earlyMorning = new Date('2026-10-06T19:00:00.000Z');
/** 17:00 Bangkok on 6 Oct — a time when UTC and Bangkok agree on the date. */
const afternoon = new Date('2026-10-06T10:00:00.000Z');

describe('the offset is read from the zone, not written down', () => {
  it('is +7 for Bangkok at any time of year', () => {
    for (const iso of ['2026-01-15T00:00:00Z', '2026-06-30T23:30:00Z', '2026-10-06T09:00:00Z']) {
      expect(zoneOffsetMs(new Date(iso)) / 3_600_000).toBe(7);
    }
  });
});

describe('the two values a business day needs', () => {
  it('names the Thai date, not the UTC one', () => {
    expect(businessDay(earlyMorning).ymd).toBe('2026-10-07');
    expect(earlyMorning.toISOString().slice(0, 10)).toBe('2026-10-06');
  });

  it('dateKey is UTC midnight OF the Thai date, for date-only columns', () => {
    expect(businessDay(earlyMorning).dateKey.toISOString()).toBe('2026-10-07T00:00:00.000Z');
  });

  it('start and endExclusive are the instants the Thai day really spans', () => {
    const d = businessDay(earlyMorning);
    expect(d.start.toISOString()).toBe('2026-10-06T17:00:00.000Z');
    expect(d.endExclusive.toISOString()).toBe('2026-10-07T17:00:00.000Z');
  });

  it('the instant window is exactly 24 hours', () => {
    const d = businessDay(afternoon);
    expect(d.endExclusive.getTime() - d.start.getTime()).toBe(86_400_000);
  });

  it('start really is midnight when read back in Bangkok', () => {
    const d = businessDay(afternoon);
    expect(d.start.toLocaleString('sv-SE', { timeZone: 'Asia/Bangkok' })).toBe('2026-10-06 00:00:00');
  });

  it('dateKey and start are DIFFERENT values — the whole point', () => {
    const d = businessDay(afternoon);
    expect(d.dateKey.toISOString()).not.toBe(d.start.toISOString());
    expect(d.dateKey.getTime() - d.start.getTime()).toBe(7 * 3_600_000);
  });
});

describe('what the old UTC window actually got wrong', () => {
  /** The bounds the dashboard used before: UTC midnight to UTC 23:59:59.999. */
  const oldWindow = (now: Date) => {
    const d0 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const dayEnd = new Date(d0); dayEnd.setUTCHours(23, 59, 59, 999);
    return { d0, dayEnd };
  };

  it('counted a Thai evening check-in as the wrong day', () => {
    // A check-in at 23:00 Bangkok on 6 Oct is 16:00 UTC on 6 Oct. The old window for "today",
    // asked at that moment, was 6 Oct 00:00-23:59 UTC — so it was counted. Asked an hour later, at
    // 00:00 Bangkok on the 7th (17:00 UTC on the 6th), the old window was STILL 6 Oct UTC, so the
    // dashboard labelled "today" with a window that had already ended in Thailand.
    const checkin = new Date('2026-10-06T16:00:00.000Z'); // 23:00 Bangkok, 6 Oct
    const askedAt = new Date('2026-10-06T19:00:00.000Z'); // 02:00 Bangkok, 7 Oct

    const old = oldWindow(askedAt);
    const now = businessDay(askedAt);

    // The old window still says 6 October and still contains a check-in from the previous Thai day.
    expect(old.d0.toISOString().slice(0, 10)).toBe('2026-10-06');
    expect(checkin >= old.d0 && checkin <= old.dayEnd).toBe(true);

    // The business day correctly says 7 October, and that check-in belongs to the 6th.
    expect(now.ymd).toBe('2026-10-07');
    expect(checkin >= now.start && checkin < now.endExclusive).toBe(false);
  });

  it('missed a check-in from the first hours of the Thai day', () => {
    // 01:00 Bangkok on 7 Oct is 18:00 UTC on the 6th. The old window for the 6th includes it; the
    // old window computed on the 7th (once UTC rolls over) excludes it. Either way it never lands
    // in the Thai 7th, which is the day the person was working.
    const checkin = new Date('2026-10-06T18:00:00.000Z');
    const now = businessDay(new Date('2026-10-07T05:00:00.000Z')); // noon Bangkok, 7 Oct
    expect(now.ymd).toBe('2026-10-07');
    expect(checkin >= now.start && checkin < now.endExclusive).toBe(true);

    const old = oldWindow(new Date('2026-10-07T05:00:00.000Z'));
    expect(checkin >= old.d0).toBe(false);   // the old window started seven hours too late
  });

  it('agrees with the old window during Thai working hours, which is why it was never noticed', () => {
    const askedAt = new Date('2026-10-06T07:00:00.000Z'); // 14:00 Bangkok
    expect(businessDay(askedAt).ymd).toBe(oldWindow(askedAt).d0.toISOString().slice(0, 10));
  });
});

describe('the dashboard uses the right one for each column', () => {
  const src = SRC('dashboard', 'dashboard.service.ts');

  it('no longer computes the day itself in UTC', () => {
    expect(src).not.toContain('Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())');
    expect(src).toContain('const d = businessDay();');
  });

  it('timestamp columns use the instant window, exclusively', () => {
    // the conditions are in activity-today.rules.ts since 2026-12-08; the service hands it the instants
    expect(src).toContain('activityTodayWhere({ start: dayStart, endExclusive: dayEndExcl }');
    const day = businessDay(new Date('2026-10-07T05:00:00.000Z'));
    const w = activityTodayWhere(day, null);
    const at = { gte: new Date('2026-10-06T17:00:00.000Z'), lt: new Date('2026-10-07T17:00:00.000Z') };
    expect(w.visit.checkinAt).toEqual(at);
    expect(w.text.communicationAt).toEqual(at);
    expect(w.office.visitAt).toEqual(at);
    expect(w.call.OR).toEqual([{ startedAt: at }, { startedAt: null, createdAt: at }]);
    expect(src).toContain('const created = { gte: askedAt?.gte ?? dayStart, lt: askedAt?.lt ?? dayEndExcl };');
  });

  it('date-only columns use the date key', () => {
    expect(src).toContain('planDate: { gte: weekStart, lte: dayKey }');
    expect(src).toContain('{ where: { date: dayKey }');
    expect(src).toContain('startDate: { lte: dayKey }, endDate: { gte: dayKey }');
    expect(src).toContain('where: { apptDate: dayKey,');
  });

  it('labels the range with the Thai date, not a UTC slice of an exclusive bound', () => {
    expect(src).toContain('to: toStr ? new Date(toStr).toISOString().slice(0, 10) : todayStr');
  });
});

describe('the controller defaults are the Thai date too', () => {
  it('the report controller defaults from/to to it', () => {
    const src = SRC('report', 'report.controller.ts');
    expect(src).not.toContain('new Date().toISOString().slice(0, 10)');
    expect(src).toContain('bangkokToday()');
  });

  it('the omnichannel controller does', () => {
    expect(SRC('omnichannel', 'omnichannel.controller.ts')).toContain('bangkokToday()');
  });

  it('the scheduling default window is centred on it', () => {
    expect(SRC('scheduling', 'scheduling.service.ts')).toContain('const todayUTC = businessDay().dateKey;');
  });
});
