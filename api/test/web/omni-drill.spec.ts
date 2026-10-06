import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Drilling into a figure on the Omnichannel Overview (owner, 2026-10-06 — "clickable figures").
 *
 * The rule the page is built on is that ONE request fills every box, so no two boxes can disagree.
 * A drill therefore has to re-ask the same endpoint with a narrower range or channel — never open
 * some other page and hope its number matches. `/omnichannel` takes from, to and channel, so those
 * are exactly the two narrowings available, and both are now reachable by clicking.
 *
 * What is pinned here is the arithmetic and the guard, because both have a silent failure mode: an
 * off-by-one in the range asks for 29 or 31 days while the label still says 30, and a loose click
 * guard sets `from`/`to` to whatever string a chart library happened to hand back.
 */

/** The range the page sends, exactly as `load` builds it. */
function rangeFor(preset: string, day: string | null, today: string) {
  const days = Number(preset);
  const from = day ?? isoDaysAgoFrom(today, days - 1);
  const to = day ?? today;
  return { from, to };
}

/** `isoDaysAgo`, but against a fixed "today" so the test does not depend on the clock. */
function isoDaysAgoFrom(today: string, n: number) {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

/** Inclusive day count of a range, the way someone reading "Last 30 days" would count it. */
function daysInclusive(from: string, to: string) {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000) + 1;
}

/** The click guard: only an ISO date off the chart's own x-axis is allowed to set the day. */
function pickedDay(activeLabel: unknown): string | null {
  if (typeof activeLabel !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(activeLabel)) return null;
  return activeLabel;
}

const TODAY = '2026-10-06';

describe('the range each period preset asks for', () => {
  it('asks for exactly as many days as it says, counting today', () => {
    // `days - 1` is the whole reason this test exists: "Last 7 days" must be 7, not 6 or 8.
    for (const preset of ['7', '30', '90']) {
      const { from, to } = rangeFor(preset, null, TODAY);
      expect(daysInclusive(from, to)).toBe(Number(preset));
      expect(to).toBe(TODAY);
    }
  });

  it('ends today, so the newest figures are always in the range', () => {
    expect(rangeFor('30', null, TODAY).to).toBe(TODAY);
  });

  it('crosses a month boundary correctly', () => {
    expect(rangeFor('7', null, '2026-10-03').from).toBe('2026-09-27');
  });

  it('crosses a leap day correctly', () => {
    // 2028 is a leap year; a 3-day range ending 1 Mar must include 29 Feb.
    const { from, to } = rangeFor('3', null, '2028-03-01');
    expect(from).toBe('2028-02-28');
    expect(daysInclusive(from, to)).toBe(3);
  });
});

describe('drilling to one day', () => {
  it('sends that day as both ends, so every box is about it', () => {
    const { from, to } = rangeFor('30', '2026-09-14', TODAY);
    expect(from).toBe('2026-09-14');
    expect(to).toBe('2026-09-14');
    expect(daysInclusive(from, to)).toBe(1);
  });

  it('overrides the period preset entirely rather than intersecting with it', () => {
    // A day outside the 7-day preset still shows that day. The preset is disabled on screen while a
    // day is in force, so the two can never be read as both applying.
    const { from, to } = rangeFor('7', '2026-01-02', TODAY);
    expect(from).toBe('2026-01-02');
    expect(to).toBe('2026-01-02');
  });

  it('returns to the preset range when the day is cleared', () => {
    expect(rangeFor('30', null, TODAY)).toEqual(rangeFor('30', null, TODAY));
    expect(daysInclusive(...Object.values(rangeFor('30', null, TODAY)) as [string, string])).toBe(30);
  });
});

describe('what a click on a chart is allowed to set', () => {
  it('accepts the ISO date the endpoint itself returned', () => {
    expect(pickedDay('2026-10-01')).toBe('2026-10-01');
  });

  it('ignores a click on empty chart space, which yields no label', () => {
    // Deliberate: a stray click must not throw away the view someone chose.
    expect(pickedDay(undefined)).toBeNull();
    expect(pickedDay(null)).toBeNull();
  });

  it('ignores a label that is not a date', () => {
    // If the x-axis is ever re-pointed at a channel name or a week number, this fails closed rather
    // than sending that string to the server as `from`.
    expect(pickedDay('Incoming')).toBeNull();
    expect(pickedDay('Week 40')).toBeNull();
    expect(pickedDay(3)).toBeNull();
  });

  it('ignores a formatted date, because only the raw ISO value round-trips', () => {
    expect(pickedDay('1 Oct 2026')).toBeNull();
    expect(pickedDay('01/10/2026')).toBeNull();
  });
});

describe('when the trend has fewer than two points', () => {
  /** The page shows figures instead of a chart below this. */
  const showsChart = (points: number) => points >= 2;

  it('shows figures for a single day rather than a one-point line', () => {
    // A line chart of one point reads as broken rather than as narrow.
    expect(showsChart(1)).toBe(false);
    expect(showsChart(0)).toBe(false);
  });

  it('shows the chart as soon as there is something to join', () => {
    expect(showsChart(2)).toBe(true);
    expect(showsChart(30)).toBe(true);
  });
});

/**
 * The arithmetic above is written out a second time here, which only proves itself. So the page's
 * own source is read and checked to be the same shape — otherwise this file could keep passing
 * while the page sent a different range entirely.
 */
describe('the page really sends what is pinned above', () => {
  const src = readFileSync(
    join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'OmnichannelOverviewPage.tsx'),
    'utf8',
  ).replace(/\s+/g, ' ');

  it('derives the start of a preset range with days - 1, counting today', () => {
    expect(src).toContain('const from = day ?? isoDaysAgo(days - 1);');
  });

  it('lets a picked day override both ends', () => {
    expect(src).toContain('const to = day ?? isoToday();');
  });

  it('re-asks /omnichannel with that range rather than linking elsewhere', () => {
    expect(src).toContain("api.get<OmniData>('/omnichannel', { params: { from, to, channel: channel || undefined }, })");
  });

  it('reloads when the day changes', () => {
    // Without `day` in the dependency list the click would change the chip and nothing else — the
    // same fault as the Closed Deals project filter that was fixed last week.
    //
    // Asserted as "day is one of the dependencies" rather than as the exact list: pinning the whole
    // list made this test fail when `compare` was added later, which is a false alarm — the list
    // growing is fine, `day` falling out of it is not.
    const deps = /const load = useCallback\(\(\) => \{.*?\}, \[([^\]]*)\]\);/.exec(src)?.[1] ?? '';
    expect(deps.split(',').map((d) => d.trim())).toContain('day');
  });

  it('guards the click with the same ISO-date test', () => {
    expect(src).toContain(String.raw`/^\d{4}-\d{2}-\d{2}$/.test(label)`);
  });

  it('only lets a connected channel be clicked', () => {
    expect(src).toContain('onClick={c.connected ?');
  });
});
