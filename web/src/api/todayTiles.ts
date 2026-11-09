/**
 * Which rows each figure on the Dashboard's Today block gathers.
 *
 * ── Why this is its own file ────────────────────────────────────────────────
 *
 * It mirrors `todayFigures()` on the server branch for branch, so a test has to be able to run
 * BOTH and compare them — and the api jest config resolves `.ts` but cannot load anything that
 * reaches `api/client.ts`, which uses Vite's `import.meta.env`. Keeping this beside the gallery
 * types put it behind that import and the spec would not start.
 *
 * So the only import here is a TYPE, which TypeScript erases. Same lesson as the date-range
 * presets: logic a test needs is logic that must live somewhere a test can reach.
 */
import type { DisplayStatus } from './galleryAppointments';

/**
 * The tiles that can filter the table beneath them.
 *
 * `movedAway` is deliberately absent: those appointments were booked for today and then postponed
 * to another day, so they are NOT in `items` at all and there is nothing for a click to reveal.
 * A tile that filtered to an empty table would read as "none today", the opposite of what that
 * figure means.
 */
export type TodayTile = 'booked' | 'arrived' | 'toCome' | 'late' | 'noShow' | 'cancelled';

/**
 * Does an item belong under that tile?
 *
 * The derivation itself is NOT duplicated here — the server computes `display` for every item with
 * the same function it counts with, and sends it. This only says which displays each tile gathers,
 * and `api/test/appointment/today-tiles.spec.ts` runs it against the server's own `todayFigures`
 * over one fixed day and fails if any tile disagrees with its figure.
 */
export function tileMatches(tile: TodayTile, display: DisplayStatus): boolean {
  switch (tile) {
    // Everything booked for today EXCEPT cancelled — `todayFigures` increments `booked` only
    // after it has sent cancelled rows away, so a cancellation is not "a booking that fell over".
    case 'booked': return display !== 'cancelled';
    case 'arrived': return display === 'arrived';
    // `toCome` is the else-branch over there: not arrived, not late, not a no-show.
    case 'toCome': return display === 'upcoming' || display === 'postponed';
    case 'late': return display === 'late';
    case 'noShow': return display === 'no_show';
    case 'cancelled': return display === 'cancelled';
    default: return true;
  }
}

/** What the chip above a filtered table says, so the reader knows what they are looking at. */
export const TILE_LABEL: Record<TodayTile, string> = {
  booked: 'Booked',
  arrived: 'Arrived',
  toCome: 'Still to come',
  late: 'Late',
  noShow: 'No-show',
  cancelled: 'Cancelled',
};
