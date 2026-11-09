import { displayStatus, todayFigures, type StatusInput } from '../../src/appointment/gallery-stats.rules';
// Its own module, not galleryAppointments: that one reaches api/client.ts, whose `import.meta.env`
// cannot be loaded here. The first version of this spec imported it and failed to start.
import { tileMatches, TILE_LABEL, type TodayTile } from '../../../web/src/api/todayTiles';

/**
 * Clicking a figure on the Dashboard shows the rows that figure counted (2026-11-09).
 *
 * The owner asked for the Dashboard to be clickable: "when we click it need to send us to the data
 * information". The obvious build is a link to the appointments list — and it would have been
 * wrong. The Today figures come from `/gallery-appointments/today`, which counts only rows with a
 * `meetingMode`, while `/appointments?view=list` queries a different endpoint over a wider set. A
 * tile reading 3 would have opened a list of 7, and the first person to notice would have had no
 * way to tell which number was the lie.
 *
 * So nothing navigates. `figures` and `items` arrive in the SAME payload and the server stamps
 * every item with the same `display` it counted by, so filtering the table beneath the tiles makes
 * the two agree by construction rather than by coincidence.
 *
 * That leaves exactly one thing that can drift: which displays each tile gathers. `tileMatches`
 * lives in the web package and mirrors `todayFigures` branch for branch, and this test runs BOTH
 * over one fixed set of appointments and fails if any tile disagrees with its own figure.
 */

const at = (hoursFromNow: number) => new Date(Date.now() + hoursFromNow * 3600_000);

/** A day with every display status in it, including two of some, so no count is coincidentally 1. */
const DAY: StatusInput[] = [
  { status: 'pending', startTime: at(3), postponeCount: 0 },     // upcoming
  { status: 'pending', startTime: at(5), postponeCount: 0 },     // upcoming
  { status: 'pending', startTime: at(2), postponeCount: 1 },     // postponed (to today)
  { status: 'pending', startTime: at(-2), postponeCount: 0 },    // late
  { status: 'confirmed', startTime: at(-4), postponeCount: 0 },  // late
  { status: 'checked_in', startTime: at(-1), postponeCount: 0 }, // arrived
  { status: 'completed', startTime: at(-6), postponeCount: 0 },  // arrived
  { status: 'no_show', startTime: at(-5), postponeCount: 0 },    // no_show
  { status: 'cancelled', startTime: at(1), postponeCount: 0 },   // cancelled
  { status: 'cancelled', startTime: at(-3), postponeCount: 0 },  // cancelled
];

const MOVED_AWAY = 4;
const figures = todayFigures(DAY, MOVED_AWAY);
/** What the server sends to the browser: one display per item, computed the same way. */
const items = DAY.map((a) => ({ display: displayStatus(a) }));

const countFor = (tile: TodayTile) => items.filter((a) => tileMatches(tile, a.display)).length;

describe('every clickable figure reveals exactly the rows it counted', () => {
  it('CONTROL — the fixture really does cover every display status', () => {
    // Without this the table below could pass while silently never testing, say, `postponed`.
    expect(new Set(items.map((a) => a.display))).toEqual(
      new Set(['upcoming', 'postponed', 'late', 'arrived', 'no_show', 'cancelled']),
    );
  });

  it('CONTROL — and no figure is zero, so a match of zero cannot pass by accident', () => {
    for (const [name, n] of Object.entries(figures)) expect([name, n > 0]).toEqual([name, true]);
  });

  const cases: Array<[TodayTile, number]> = [
    ['booked', figures.booked],
    ['arrived', figures.arrived],
    ['toCome', figures.toCome],
    ['late', figures.late],
    ['noShow', figures.noShow],
    ['cancelled', figures.cancelled],
  ];

  it.each(cases)('%s — the filtered rows equal the figure', (tile, figure) => {
    expect(countFor(tile)).toBe(figure);
  });

  it('Booked excludes cancellations, matching todayFigures — a cancellation is not a booking', () => {
    expect(figures.booked).toBe(DAY.length - figures.cancelled);
    expect(countFor('booked')).toBe(DAY.length - figures.cancelled);
  });

  it('the filterable tiles partition the day exactly once, with nothing left over', () => {
    // arrived + late + noShow + toCome must be the whole of `booked`, or some row is in no tile
    // and clicking every figure in turn would never show it.
    expect(countFor('arrived') + countFor('late') + countFor('noShow') + countFor('toCome'))
      .toBe(countFor('booked'));
    expect(countFor('booked') + countFor('cancelled')).toBe(items.length);
  });

  it('every filterable tile has a label, and movedAway is deliberately NOT one of them', () => {
    // Those were booked for today and postponed away, so they are not in `items` at all — a tile
    // for them could only ever empty the table, which reads as "none today" and means the opposite.
    expect(Object.keys(TILE_LABEL).sort())
      .toEqual(['arrived', 'booked', 'cancelled', 'late', 'noShow', 'toCome']);
    expect(Object.keys(TILE_LABEL)).not.toContain('movedAway');
    expect(figures.movedAway).toBe(MOVED_AWAY); // still reported, just not clickable
  });

  it('CONTROL — tileMatches actually discriminates, so the table above is not vacuous', () => {
    // The first version of this control compared two tile counts and asserted they differed. In
    // this fixture `arrived` and `cancelled` are both 2, so it failed on a coincidence while
    // testing nothing: two numbers being unequal is luck, not evidence. What needs proving is
    // that the function says NO to something — if it returned true for everything, every
    // assertion above would still pass.
    expect(tileMatches('arrived', 'cancelled')).toBe(false);
    expect(tileMatches('cancelled', 'arrived')).toBe(false);
    expect(tileMatches('booked', 'cancelled')).toBe(false);
    expect(tileMatches('toCome', 'late')).toBe(false);
    // and no tile gathers the whole day
    for (const [tile] of cases) expect(countFor(tile)).toBeLessThan(items.length);
  });
});
