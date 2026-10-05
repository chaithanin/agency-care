import 'reflect-metadata';
import { buildMonthGrid, dayKeyOf, shiftMonth } from '../../../web/src/components/monthGrid';

/**
 * The arithmetic behind the shared month calendar (owner, stage 2 of the 137 requests).
 *
 * "Calendar view" is asked for on seven screens, so the grid is built once and handed items. What
 * goes wrong in a calendar is never the markup — it is the lead gap before the 1st, the end of a
 * 31-day month, February, and items that belong somewhere else or nowhere at all. None of that
 * needs a browser, so the arithmetic was pulled out of the component to be checked here.
 *
 * (It lives under the api test suite because that is where this repository runs jest; the web side
 * has no runner of its own.)
 */

const item = (id: string, date: string | null) => ({ id, date, label: id });

describe('reading an item\'s day', () => {
  it('takes a plain date as it stands', () => {
    expect(dayKeyOf('2026-10-05')).toBe('2026-10-05');
  });

  it('takes the date out of a full timestamp', () => {
    expect(dayKeyOf('2026-10-05T23:30:00.000Z')).toBe('2026-10-05');
  });

  it('gives nothing back for a missing or unreadable date', () => {
    expect(dayKeyOf(null)).toBe('');
    expect(dayKeyOf(undefined)).toBe('');
    expect(dayKeyOf('not a date')).toBe('');
  });
});

describe('stepping between months', () => {
  it('moves forward and back', () => {
    expect(shiftMonth('2026-10', 1)).toBe('2026-11');
    expect(shiftMonth('2026-10', -1)).toBe('2026-09');
  });

  it('crosses a year end in both directions', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
  });
});

describe('laying out a month', () => {
  it('always fills whole weeks', () => {
    for (const m of ['2026-01', '2026-02', '2026-10', '2026-11', '2028-02']) {
      expect(buildMonthGrid(m, []).cells.length % 7).toBe(0);
    }
  });

  it('starts the week on Monday and pads to the 1st', () => {
    // 1 October 2026 is a Thursday, so Mon/Tue/Wed are blank before it.
    const { cells } = buildMonthGrid('2026-10', []);
    expect(cells.slice(0, 3)).toEqual([null, null, null]);
    expect(cells[3]).toBe('2026-10-01');
  });

  it('needs no pad when the month begins on a Monday', () => {
    // 1 June 2026 is a Monday.
    expect(buildMonthGrid('2026-06', []).cells[0]).toBe('2026-06-01');
  });

  it('includes the last day of a 31-day month, a 30-day one, and a February', () => {
    expect(buildMonthGrid('2026-10', []).cells).toContain('2026-10-31');
    expect(buildMonthGrid('2026-11', []).cells).toContain('2026-11-30');
    expect(buildMonthGrid('2026-02', []).cells).toContain('2026-02-28');
    expect(buildMonthGrid('2026-02', []).cells).not.toContain('2026-02-29');
    // 2028 is a leap year.
    expect(buildMonthGrid('2028-02', []).cells).toContain('2028-02-29');
  });
});

describe('placing items', () => {
  it('groups several on the same day, keeping the order they came in', () => {
    const { byDay, plotted } = buildMonthGrid('2026-10', [
      item('a', '2026-10-02'), item('b', '2026-10-02'), item('c', '2026-10-15'),
    ]);
    expect(byDay.get('2026-10-02')?.map((i) => i.id)).toEqual(['a', 'b']);
    expect(plotted).toBe(3);
  });

  it('counts items with no date instead of silently dropping them', () => {
    // A figure the calendar cannot plot is still a figure. Losing it quietly is how a calendar and
    // the list beneath it stop agreeing, which is worse than showing no calendar.
    const { undated, plotted } = buildMonthGrid('2026-10', [item('a', '2026-10-02'), item('b', null)]);
    expect(undated).toBe(1);
    expect(plotted).toBe(1);
  });

  it('leaves out another month\'s items without counting them as undated', () => {
    // They do have a date; they are simply not this month's business.
    const { byDay, undated, plotted } = buildMonthGrid('2026-10', [
      item('a', '2026-09-30'), item('b', '2026-11-01'), item('c', '2026-10-01'),
    ]);
    expect([...byDay.keys()]).toEqual(['2026-10-01']);
    expect(undated).toBe(0);
    expect(plotted).toBe(1);
  });

  it('places the first and last day of the month on the right cells', () => {
    const { byDay } = buildMonthGrid('2026-10', [item('first', '2026-10-01'), item('last', '2026-10-31')]);
    expect(byDay.get('2026-10-01')?.[0].id).toBe('first');
    expect(byDay.get('2026-10-31')?.[0].id).toBe('last');
  });

  it('keeps whatever else the caller put on a row', () => {
    const rows = [{ id: 'a', date: '2026-10-02', label: 'Acme', anything: 42 }];
    expect(buildMonthGrid('2026-10', rows).byDay.get('2026-10-02')?.[0].anything).toBe(42);
  });

  it('an empty month is empty, not broken', () => {
    const g = buildMonthGrid('2026-10', []);
    expect(g.plotted).toBe(0);
    expect(g.undated).toBe(0);
    expect(g.byDay.size).toBe(0);
  });
});
