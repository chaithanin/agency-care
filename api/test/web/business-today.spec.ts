import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  BUSINESS_TIME_ZONE, businessDaysAgo, businessToday, businessYmd,
} from '../../../web/src/utils/today';
import { bangkokToday } from '../../src/common/day-range';

/**
 * One "today" in the browser too, and the same one the server uses (2026-10-06).
 *
 * The client had FIVE answers to what day it is:
 *
 *   new Date().toISOString().slice(0, 10)                        UTC
 *   new Date(Date.now() + 7 * 3600 * 1000).toISOString()         a hand-rolled +7
 *   new Date(d - d.getTimezoneOffset() * 60000).toISOString()    the laptop's zone
 *   new Date().toLocaleDateString('sv-SE')                       the laptop's zone again
 *   new Date().toLocaleDateString('sv-SE', { timeZone })         Bangkok
 *
 * They contradicted each other ON ONE SCREEN. The Calendar page highlighted "today" using the first
 * and its Today button jumped using the third, so before 07:00 in Thailand the highlighted day and
 * the button's day were different. Forms that prefill today filled in yesterday for anyone opening
 * them early.
 *
 * The device's zone is not the answer either: a manager opening the app from another country should
 * see the office's working day, because the data, the reports and the cron jobs are all about
 * Thailand's day.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

describe('the browser and the server agree', () => {
  it('use the same zone', () => {
    expect(BUSINESS_TIME_ZONE).toBe('Asia/Bangkok');
  });

  it('give the same answer at every hour of the day', () => {
    // If these ever diverge, a date picked in the browser would not be the date the server filters
    // by, which is the kind of off-by-one nobody can reproduce.
    for (let h = 0; h < 24; h++) {
      const at = new Date(Date.UTC(2026, 9, 6, h, 30, 0));
      expect(businessToday(at)).toBe(bangkokToday(at));
    }
  });
});

describe('what today is', () => {
  it('is already tomorrow when UTC still says today', () => {
    const at = new Date('2026-10-06T19:00:00.000Z'); // 02:00 Bangkok, the next day
    expect(at.toISOString().slice(0, 10)).toBe('2026-10-06');
    expect(businessToday(at)).toBe('2026-10-07');
  });

  it('agrees with UTC for the rest of the day', () => {
    const at = new Date('2026-10-06T10:00:00.000Z');
    expect(businessToday(at)).toBe('2026-10-06');
  });

  it('turns over at 17:00 UTC, which is Bangkok midnight', () => {
    expect(businessToday(new Date('2026-10-06T16:59:59.000Z'))).toBe('2026-10-06');
    expect(businessToday(new Date('2026-10-06T17:00:00.000Z'))).toBe('2026-10-07');
  });

  it('reads any date in the business zone', () => {
    expect(businessYmd('2026-10-06T19:00:00.000Z')).toBe('2026-10-07');
    expect(businessYmd(new Date('2026-10-06T10:00:00.000Z'))).toBe('2026-10-06');
  });
});

describe('counting days back', () => {
  it('counts whole days from the business date, not milliseconds from now', () => {
    // `Date.now() - n * 86_400_000` read in UTC is the same fault one layer down: during the first
    // seven hours of a Thai day it lands on the wrong date.
    const at = new Date('2026-10-06T19:00:00.000Z'); // 7 Oct in Bangkok
    expect(businessDaysAgo(0, at)).toBe('2026-10-07');
    expect(businessDaysAgo(1, at)).toBe('2026-10-06');
    expect(businessDaysAgo(29, at)).toBe('2026-09-08');
  });

  it('the 30-day window the Omnichannel page sends is 30 days inclusive', () => {
    const at = new Date('2026-10-06T10:00:00.000Z');
    const from = businessDaysAgo(29, at);
    const to = businessToday(at);
    const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
    expect(days).toBe(30);
  });

  it('crosses a month and a year end', () => {
    expect(businessDaysAgo(1, new Date('2026-11-01T05:00:00.000Z'))).toBe('2026-10-31');
    expect(businessDaysAgo(1, new Date('2027-01-01T05:00:00.000Z'))).toBe('2026-12-31');
  });
});

describe('no page keeps its own notion any more', () => {
  it('the Calendar page agrees with itself', () => {
    // The highlight and the Today button were two different days for seven hours a night.
    const src = WEB('pages', 'CalendarPage.tsx');
    expect(src).not.toContain('getTimezoneOffset');
    expect(src).toContain('const todayStr = businessToday();');
    expect(src).toContain('onClick={() => setDate(businessToday())}');
  });

  it('the shared month calendar uses the business zone, not the device', () => {
    expect(WEB('components', 'MonthCalendar.tsx')).toContain('const todayYmd = () => businessToday();');
  });

  it('the Omnichannel range is built from it', () => {
    const src = WEB('components', 'omnichannel', 'types.ts');
    expect(src).toContain('export const isoToday = () => businessToday();');
    expect(src).toContain('export const isoDaysAgo = (n: number) => businessDaysAgo(n);');
  });

  it('the payment dialog no longer adds seven hours by hand', () => {
    expect(WEB('components', 'RecordPaymentDialog.tsx')).not.toContain('7 * 3600 * 1000');
  });

  it('the forms that prefill today prefill the business today', () => {
    for (const parts of [['components', 'inventory', 'DistributionTab.tsx'],
      ['pages', 'AgencyAcquisitionPage.tsx'], ['pages', 'AgencyPromotionFormPage.tsx']]) {
      expect(WEB(...parts)).toContain('businessToday()');
    }
  });
});
