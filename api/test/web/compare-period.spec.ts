import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  comparedRange, delta, deltaTone, isWholeCalendarMonth, labelRange, lengthInDays, shiftPeriod,
} from '../../../web/src/utils/comparePeriod';

/**
 * Month-over-month and year-over-year comparison (owner, 2026-10-06).
 *
 * The subtraction is trivial; deciding WHICH earlier period a reader means is not, and getting it
 * wrong is invisible — a comparison against the wrong 28 days still renders a tidy percentage. So
 * the rule is pinned here with the cases that actually break it: short months, leap days, year
 * boundaries, and the two ways a figure can refuse to be a percentage.
 */

describe('which earlier period "previous" means', () => {
  it('a whole calendar month compares to the whole previous calendar month', () => {
    const r = comparedRange({ from: '2026-10-01', to: '2026-10-31' }, 'previous');
    expect(r).toMatchObject({ from: '2026-09-01', to: '2026-09-30', basis: 'calendar-month' });
  });

  it('March compares to the whole of February, not to 31 days', () => {
    // The case that makes the rule necessary: shifting 1-31 March back by its own 31 days gives
    // 29 Jan - 28 Feb, which looks plausible and is wrong.
    const r = comparedRange({ from: '2026-03-01', to: '2026-03-31' }, 'previous');
    expect(r).toMatchObject({ from: '2026-02-01', to: '2026-02-28', basis: 'calendar-month' });
    expect(lengthInDays(r)).toBe(28);
  });

  it('February in a leap year compares to January, keeping all 29 days of February', () => {
    expect(isWholeCalendarMonth({ from: '2028-02-01', to: '2028-02-29' })).toBe(true);
    const r = comparedRange({ from: '2028-02-01', to: '2028-02-29' }, 'previous');
    expect(r).toMatchObject({ from: '2028-01-01', to: '2028-01-31' });
  });

  it('January compares to December of the year before', () => {
    const r = comparedRange({ from: '2026-01-01', to: '2026-01-31' }, 'previous');
    expect(r).toMatchObject({ from: '2025-12-01', to: '2025-12-31' });
  });

  it('a rolling window compares to the window of the same length immediately before it', () => {
    const now = { from: '2026-09-07', to: '2026-10-06' }; // 30 days
    expect(lengthInDays(now)).toBe(30);
    const r = comparedRange(now, 'previous');
    expect(r).toMatchObject({ from: '2026-08-08', to: '2026-09-06', basis: 'same-length' });
    expect(lengthInDays(r)).toBe(30);
  });

  it('leaves no gap and no overlap between the two windows', () => {
    const now = { from: '2026-09-07', to: '2026-10-06' };
    const before = comparedRange(now, 'previous');
    // The earlier window ends the day before this one starts.
    expect(Date.parse(`${now.from}T00:00:00Z`) - Date.parse(`${before.to}T00:00:00Z`)).toBe(86_400_000);
  });

  it('compares a single day to the day before', () => {
    const r = comparedRange({ from: '2026-10-06', to: '2026-10-06' }, 'previous');
    expect(r).toMatchObject({ from: '2026-10-05', to: '2026-10-05' });
    expect(lengthInDays(r)).toBe(1);
  });

  it('does not treat a partial month as a calendar month', () => {
    // 1-30 October is not October; it is a 30-day window, and must shift by 30 days.
    expect(isWholeCalendarMonth({ from: '2026-10-01', to: '2026-10-30' })).toBe(false);
    expect(comparedRange({ from: '2026-10-01', to: '2026-10-30' }, 'previous').basis).toBe('same-length');
  });

  it('does not treat a range spanning two months as a calendar month', () => {
    expect(isWholeCalendarMonth({ from: '2026-09-01', to: '2026-10-31' })).toBe(false);
  });
});

describe('year-over-year', () => {
  it('is the same dates one year earlier', () => {
    const r = comparedRange({ from: '2026-10-01', to: '2026-10-31' }, 'yearAgo');
    expect(r).toMatchObject({ from: '2025-10-01', to: '2025-10-31', basis: 'calendar-year' });
  });

  it('clamps 29 February to 28 February rather than rolling into March', () => {
    // 2028 is a leap year, 2027 is not. Rolling over would put a March day in a February figure.
    const r = comparedRange({ from: '2028-02-01', to: '2028-02-29' }, 'yearAgo');
    expect(r).toMatchObject({ from: '2027-02-01', to: '2027-02-28' });
  });

  it('keeps a whole February when the earlier year is also a leap year', () => {
    const r = comparedRange({ from: '2028-02-01', to: '2028-02-29' }, 'yearAgo');
    expect(lengthInDays(r)).toBe(28);
    const leapToLeap = comparedRange({ from: '2028-02-29', to: '2028-02-29' }, 'yearAgo');
    expect(leapToLeap.from).toBe('2027-02-28');
  });

  it('handles a range that crosses new year', () => {
    const r = comparedRange({ from: '2025-12-20', to: '2026-01-10' }, 'yearAgo');
    expect(r).toMatchObject({ from: '2024-12-20', to: '2025-01-10' });
  });
});

describe('shifting a yyyy-mm period, for the reports that take one', () => {
  it('goes back a month', () => {
    expect(shiftPeriod('2026-10', -1)).toBe('2026-09');
  });

  it('crosses the year boundary in both directions', () => {
    expect(shiftPeriod('2026-01', -1)).toBe('2025-12');
    expect(shiftPeriod('2025-12', 1)).toBe('2026-01');
  });

  it('goes back a year', () => {
    expect(shiftPeriod('2026-10', -12)).toBe('2025-10');
  });

  it('survives a shift of more than a year', () => {
    expect(shiftPeriod('2026-03', -15)).toBe('2024-12');
  });
});

describe('labelling the compared range so the reader is never guessing', () => {
  it('collapses a single month', () => {
    expect(labelRange({ from: '2026-09-01', to: '2026-09-30' })).toBe('1–30 Sep 2026');
  });

  it('names a single day once', () => {
    expect(labelRange({ from: '2026-10-05', to: '2026-10-05' })).toBe('5 Oct 2026');
  });

  it('spells out both months when the range crosses one', () => {
    expect(labelRange({ from: '2026-08-08', to: '2026-09-06' })).toBe('8 Aug – 6 Sep 2026');
  });

  it('spells out both years when the range crosses one', () => {
    expect(labelRange({ from: '2025-12-20', to: '2026-01-10' })).toBe('20 Dec 2025 – 10 Jan 2026');
  });
});

describe('comparing two figures', () => {
  it('reports the change and the percentage', () => {
    expect(delta(120, 100)).toMatchObject({ change: 20, pct: 20, direction: 'up', note: null });
    expect(delta(80, 100)).toMatchObject({ change: -20, pct: -20, direction: 'down' });
  });

  it('reports no change as flat rather than as 0% up', () => {
    expect(delta(100, 100)).toMatchObject({ change: 0, pct: 0, direction: 'flat' });
  });

  it('refuses to express a rise from zero as a percentage', () => {
    // +100%, +∞ and "new" are three different claims; only the last is true, so the screen shows
    // the absolute change and says there was none before.
    expect(delta(7, 0)).toMatchObject({ change: 7, pct: null, direction: 'up', note: 'from-zero' });
  });

  it('says both-zero rather than flat 0%', () => {
    expect(delta(0, 0)).toMatchObject({ change: 0, pct: null, note: 'both-zero' });
  });

  it('keeps "not measured" distinct from zero', () => {
    // A report with no response times yet must never read as "0 seconds, unchanged".
    expect(delta(null, 100)).toMatchObject({ change: null, pct: null, direction: 'unknown', note: 'missing' });
    expect(delta(100, null)).toMatchObject({ note: 'missing' });
    expect(delta(undefined, undefined)).toMatchObject({ note: 'missing' });
  });

  it('uses the magnitude of the earlier figure, so a negative baseline does not flip the sign', () => {
    // Rare here, but a figure that can go negative would otherwise report a worsening as a rise.
    expect(delta(-5, -10)).toMatchObject({ change: 5, pct: 50, direction: 'up' });
  });

  it('rounds the percentage to one decimal place', () => {
    expect(delta(101, 300).pct).toBe(-66.3);
  });
});

describe('which way is good news', () => {
  it('a rise is good when up is good', () => {
    expect(deltaTone(delta(120, 100), 'up')).toBe('good');
    expect(deltaTone(delta(80, 100), 'up')).toBe('bad');
  });

  it('a rise is bad for a figure where lower is better', () => {
    // Average response time. A chip that painted every rise green would congratulate the team for
    // getting slower.
    expect(deltaTone(delta(300, 100), 'down')).toBe('bad');
    expect(deltaTone(delta(60, 100), 'down')).toBe('good');
  });

  it('never colours a figure that has no better direction', () => {
    expect(deltaTone(delta(120, 100), 'none')).toBe('neutral');
  });

  it('never colours no-change or not-measured', () => {
    expect(deltaTone(delta(100, 100), 'up')).toBe('neutral');
    expect(deltaTone(delta(null, 100), 'up')).toBe('neutral');
  });
});

/**
 * The two pages wired to this really ask for the period that is pinned above.
 *
 * The rules are re-stated in this file as plain functions, which only proves themselves. So the
 * pages' own source is read as well, because the failure that matters is a page quietly comparing
 * against something else while these tests stay green.
 */
describe('the pages wired to the comparison', () => {
  const read = (rel: string) =>
    readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', rel), 'utf8').replace(/\s+/g, ' ');

  describe('Omnichannel Overview — a date range', () => {
    const src = read('pages/OmnichannelOverviewPage.tsx');

    it('derives the earlier range with comparedRange, not by hand', () => {
      expect(src).toContain('const r = comparedRange({ from, to }, compare);');
    });

    it('asks the SAME endpoint for the earlier figures', () => {
      // A comparison assembled from another source could disagree with the figure beside it.
      expect(src).toContain("return api.get<OmniData>('/omnichannel', { params: { from: r.from, to: r.to, channel: channel || undefined }, })");
    });

    it('keeps the channel filter on both halves', () => {
      // Without this, turning compare on would silently compare one channel against all channels.
      const call = src.slice(src.indexOf('const earlier = compare'), src.indexOf('Promise.all'));
      expect(call).toContain('channel: channel || undefined');
    });

    it('reloads when the comparison changes', () => {
      // "compare is one of the dependencies", not the exact list — see the note in omni-drill.spec.
      const deps = /const load = useCallback\(\(\) => \{.*?\}, \[([^\]]*)\]\);/.exec(src)?.[1] ?? '';
      expect(deps.split(',').map((d) => d.trim())).toContain('compare');
    });

    it('rebuilds the export when the comparison changes, so the file matches the screen', () => {
      const deps = /const exportRows = useMemo<.*?\}, \[([^\]]*)\]\);/.exec(src)?.[1] ?? '';
      const list = deps.split(',').map((d) => d.trim());
      expect(list).toContain('prev');
      expect(list).toContain('compare');
    });

    it('describes the compared range from the range the SERVER used', () => {
      expect(src).toContain('comparedRange({ from: data.range.from, to: data.range.to }, compare');
    });

    it('declares which direction is good news for the response-time figures', () => {
      expect(src).toContain(`avgFirstResponse: 'down'`);
      expect(src).toContain(`awaiting: 'down'`);
    });
  });

  describe('KPI report — a yyyy-mm period', () => {
    const src = read('pages/KpiPage.tsx');

    it('shifts by months, because this report is addressed by period and not by range', () => {
      expect(src).toContain("const earlier = shiftPeriod(period, compare === 'yearAgo' ? -12 : -1);");
    });

    it('asks the same /kpi/org endpoint for that month', () => {
      expect(src).toContain("const res = await api.get('/kpi/org', { params: { period: earlier } }).catch(() => null);");
    });

    it('reloads when the comparison changes', () => {
      const deps = /const loadData = useCallback\(async \(\) => \{.*?\}, \[([^\]]*)\]\);/.exec(src)?.[1] ?? '';
      expect(deps.split(',').map((d) => d.trim())).toContain('compare');
    });

    it('lets a failed comparison leave the report intact', () => {
      // The deltas are secondary; losing them must not take the KPI report down with them.
      expect(src).toContain('.catch(() => null)');
    });
  });

  describe('DeltaChip', () => {
    const src = read('components/DeltaChip.tsx');

    it('takes the two raw figures, not a pre-computed percentage', () => {
      // Passing in a percentage would flatten from-zero, both-zero and not-measured into one number
      // on the way in, and the chip could no longer tell the reader which it was.
      expect(src).toContain('now: number | null | undefined;');
      expect(src).toContain('before: number | null | undefined;');
    });

    it('colours by the declared good direction rather than by the arrow', () => {
      expect(src).toContain('const tone = deltaTone(d, good);');
    });
  });
});
