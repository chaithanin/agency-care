import 'reflect-metadata';
import { readdirSync, readFileSync } from 'fs';
import { join, relative } from 'path';
import {
  BUSINESS_TIME_ZONE, businessDateAnchor, businessDaysAgo, businessMonth, businessNowInput,
  businessToday, businessYmd, fromBusinessInput, monthRange, shiftYmd, ymdOf,
} from '../../../web/src/utils/today';
import { presetRange } from '../../../web/src/components/dateRangePresets';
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

/**
 * The block above is named for every page and asserts six of them.
 *
 * That is the shape this file shipped in on 2026-10-06, and on 2026-11-05 a sweep of `web/src`
 * found the other 40: sixteen `new Date().toISOString().slice(0, 10)`, eleven that read the DEVICE's
 * zone, nine that built a local `Date` and read it back as UTC, and a hand-rolled `+7`. An invariant
 * stated for a directory and enforced on a list of files does not hold the directory; the list is
 * simply the files somebody remembered. So the rule is a sweep now, and it cannot drift.
 */
describe('NO file in web/src keeps its own notion of today — swept, not listed', () => {
  const SRC = join(__dirname, '..', '..', '..', 'web', 'src');

  /** Every .ts/.tsx under web/src, except `today.ts`, which is where the rule lives. */
  const files = (function walk(dir: string, out: string[] = []): string[] {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p, out);
      else if (/\.tsx?$/.test(e.name) && p !== join(SRC, 'utils', 'today.ts')) out.push(p);
    }
    return out;
  })(SRC);

  /**
   * Code only — the comments have to go first.
   *
   * Several of the fixed files now carry a comment quoting the line they replaced, and `today.ts`
   * spells out all four wrong forms in its header. A sweep over raw text reports those, which is
   * measuring the explanation instead of the thing explained. The `(?<!:)` keeps `https://` intact.
   */
  const code = (text: string) =>
    text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<!:)\/\/.*$/gm, '');

  const FORBIDDEN: { name: string; re: RegExp; why: string }[] = [
    {
      name: 'UTC today',
      re: /new Date\(\)\.toISOString\(\)\.slice\(0, ?10\)/,
      why: 'UTC, so it is yesterday for the first seven hours of every Thai day — use businessToday()',
    },
    {
      name: "the device's offset",
      re: /getTimezoneOffset/,
      why: "answers the device's question, not the office's — use businessToday()/businessDateAnchor()",
    },
    {
      name: "the device's zone via sv-SE",
      re: /'sv-SE'(?![^)]*timeZone)/,
      why: 'ISO-shaped but in whatever zone the device is set to — pass the business zone, or use the helpers',
    },
    {
      name: 'a hand-rolled seven hours',
      re: /7 ?\* ?3600|7 ?\* ?60 ?\* ?60/,
      why: 'says nothing about which zone it meant and breaks when an offset changes — use businessNowInput()',
    },
    {
      name: 'a local Date read back as UTC',
      re: /(getFullYear|getMonth\(\)|getDate\(\))(?![\s\S]{0,400}?getUTC)[^\n]*toISOString/,
      why: 'local build + UTC read shifts the day east of UTC — use monthRange()/shiftYmd()',
    },
  ];

  it('CONTROL — the sweep is looking at the whole app, not at nothing', () => {
    // If this number collapses, every expectation below passes by finding no files to check.
    expect(files.length).toBeGreaterThan(300);
    expect(files.some((f) => f.endsWith('CalendarPage.tsx'))).toBe(true);
  });

  it('CONTROL — every pattern below still matches the line it was written for', () => {
    // Without this, a regex broken by a refactor reads exactly like a clean codebase. These are the
    // real lines, as they stood before 2026-11-05.
    const samples = [
      'const todayStr = () => new Date().toISOString().slice(0, 10);',
      'const t = new Date(d.getTime() - d.getTimezoneOffset() * 60000);',
      "const today = () => new Date().toLocaleDateString('sv-SE');",
      'setVisitAt(new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 16));',
      'const to = new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().slice(0, 10);',
    ];
    FORBIDDEN.forEach((f, i) => expect(samples[i]).toMatch(f.re));
    // ...and the sanctioned spelling is not caught by any of them
    const ok = "return now.toLocaleDateString('sv-SE', { timeZone: BUSINESS_TIME_ZONE });";
    for (const f of FORBIDDEN) expect(ok).not.toMatch(f.re);
  });

  for (const { name, re, why } of FORBIDDEN) {
    it(`no file computes a date with ${name}`, () => {
      const hits = files
        .filter((f) => re.test(code(readFileSync(f, 'utf8'))))
        .map((f) => relative(SRC, f).replace(/\\/g, '/'));
      // Listed, not counted: a count tells you to go and find them again.
      expect(hits).toEqual([]);
      expect(why).toBeTruthy();
    });
  }
});

describe('the helpers the sweep points people at', () => {
  const AT = new Date('2026-11-04T19:00:00.000Z'); // 02:00 Bangkok on 5 Nov — inside the 7-hour gap

  it('businessMonth is the business month, not the UTC one', () => {
    expect(AT.toISOString().slice(0, 7)).toBe('2026-11');
    expect(businessMonth(new Date('2026-10-31T19:00:00.000Z'))).toBe('2026-11');
    expect(new Date('2026-10-31T19:00:00.000Z').toISOString().slice(0, 7)).toBe('2026-10');
  });

  it('shiftYmd moves exactly one day, in either direction', () => {
    // The Calendar arrows: measured on a device set to Asia/Bangkok, the old line returned
    // 2026-11-05 for +1 (no movement at all) and 2026-11-03 for −1 (two days back).
    expect(shiftYmd('2026-11-05', 1)).toBe('2026-11-06');
    expect(shiftYmd('2026-11-05', -1)).toBe('2026-11-04');
    expect(shiftYmd('2026-11-05', 0)).toBe('2026-11-05');
  });

  it('shiftYmd crosses months, years and a leap day', () => {
    expect(shiftYmd('2026-11-30', 1)).toBe('2026-12-01');
    expect(shiftYmd('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftYmd('2027-01-01', -1)).toBe('2026-12-31');
    expect(shiftYmd('2028-02-28', 1)).toBe('2028-02-29');
  });

  it('shiftYmd returns the input rather than throwing on nonsense', () => {
    // `toISOString()` on an invalid Date throws RangeError, and in a render that empties the page.
    expect(shiftYmd('not-a-date', 1)).toBe('not-a-date');
    expect(shiftYmd('2026-11-05', NaN)).toBe('2026-11-05');
  });

  it('monthRange keeps the last day of the month — the bug was that it did not', () => {
    // On a device in Asia/Bangkok the old pair answered 2026-10-31 to 2026-11-29 for "this month":
    // a day of October included, and the 30th — the last day of November — left out.
    expect(monthRange('2026-11-05')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(monthRange('2026-11-05', -1)).toEqual({ from: '2026-10-01', to: '2026-10-31' });
  });

  it('monthRange gets February right without a table of month lengths', () => {
    expect(monthRange('2027-02-10').to).toBe('2027-02-28');
    expect(monthRange('2028-02-10').to).toBe('2028-02-29');
  });

  it('monthRange crosses a year end in both directions', () => {
    expect(monthRange('2026-01-15', -1)).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(monthRange('2026-12-15', 1)).toEqual({ from: '2027-01-01', to: '2027-01-31' });
  });

  it('businessDateAnchor is UTC midnight of the business day, so getUTC* is exact', () => {
    const d = businessDateAnchor(AT);
    expect(ymdOf(d)).toBe('2026-11-05');
    expect(d.getUTCHours()).toBe(0);
  });

  it('businessNowInput is what a datetime-local input accepts, in Bangkok wall clock', () => {
    expect(businessNowInput(new Date('2026-11-05T03:15:00.000Z'))).toBe('2026-11-05T10:15');
    // midnight is 00:00, never 24:00, which the input would refuse
    expect(businessNowInput(new Date('2026-11-04T17:00:00.000Z'))).toBe('2026-11-05T00:00');
  });

  it('a time opened in a form and saved again is the same moment, however often', () => {
    const iso = '2026-12-10T07:00:00.000Z'; // 14:00 in Thailand
    expect(businessNowInput(new Date(iso))).toBe('2026-12-10T14:00');
    let saved = iso;
    for (let i = 0; i < 3; i++) saved = fromBusinessInput(businessNowInput(new Date(saved)));
    expect(saved).toBe(iso);
    const page = readFileSync(join(__dirname, '../../../web/src/pages/BroadcastPage.tsx'), 'utf8');
    expect(page).not.toMatch(/scheduledAt\.slice/);
  });

  it('businessNowInput produces the same string the hand-rolled +7 did', () => {
    // Checked rather than assumed: `toISOString()` is UTC whatever the device is set to, so UTC+7h
    // really was Bangkok's wall clock. That line was correct but silent about what it meant — this
    // change is a clearer spelling, not a fix, and this test is what says so.
    for (const iso of ['2026-11-05T03:15:00.000Z', '2026-06-30T23:45:00.000Z', '2026-01-01T00:00:00.000Z']) {
      const at = new Date(iso);
      const handRolled = new Date(at.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 16);
      expect(businessNowInput(at)).toBe(handRolled);
    }
  });
});

describe('the shared report filter asks the office, not the device', () => {
  it('today and yesterday come from the business day', () => {
    // presetRange reads the clock, so this pins the relationship rather than a fixed date.
    expect(presetRange('today')).toEqual({ from: businessToday(), to: businessToday() });
    expect(presetRange('yesterday')).toEqual({ from: businessDaysAgo(1), to: businessDaysAgo(1) });
  });

  it('this_month is the whole month, both ends included', () => {
    expect(presetRange('this_month')).toEqual(monthRange(businessToday()));
    expect(presetRange('last_month')).toEqual(monthRange(businessToday(), -1));
  });

  it('a week is seven days and starts on a Monday', () => {
    const { from, to } = presetRange('this_week');
    expect(shiftYmd(from, 6)).toBe(to);
    expect(new Date(`${from}T00:00:00.000Z`).getUTCDay()).toBe(1);
  });

  it('last_week is the seven days before this one, with no gap and no overlap', () => {
    expect(shiftYmd(presetRange('last_week').to, 1)).toBe(presetRange('this_week').from);
  });

  it('a quarter is three whole months and the four of them tile the year', () => {
    const q = presetRange('this_quarter');
    expect(q.from.slice(8)).toBe('01');
    expect(Number(q.from.slice(5, 7)) % 3).toBe(1);
    expect(shiftYmd(presetRange('last_quarter').to, 1)).toBe(q.from);
  });

  it('an unknown key is today, not a crash and not an empty range', () => {
    expect(presetRange('nonsense')).toEqual({ from: businessToday(), to: businessToday() });
  });
});
