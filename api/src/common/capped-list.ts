/**
 * Reading a list that has a row cap, and saying so when the cap was hit.
 *
 * The lists people read are all capped: the deal board takes 2,000 rows, Closed Deals 3,000, the
 * leads list 3,000, the deal report 5,000. Nothing said so. The board and the report do not just
 * show the rows either — they sum them, so the headline "N deals · M units · ฿X" was computed from
 * whatever survived the cap and reported as the whole pipeline. A reader had no way to tell the
 * difference between "this is the total" and "this is the total of the first 2,000".
 *
 * The caps themselves are reasonable: these screens draw cards and run in-memory grouping, and an
 * unbounded read on a growing table is how a page stops loading at all. What was wrong was the
 * silence. So: read one row more than the cap, and if that extra row exists, drop it and tell the
 * caller there is more. One extra row is all it takes to know — no second COUNT query.
 */

/** The caps the list endpoints read with, in one place so a screen and its test agree. */
export const LIST_CAP = {
  /** Deal board — cards, and the totals shown above them. */
  board: 2000,
  /** Closed Deals, with its own stats. */
  closedDeals: 3000,
  /**
   * The leads list, which paginates in memory after merging agency rows in. Raised from 3,000 on
   * 2026-11-26: the Zoho import took the list past it, and the scan is now light (only the fields
   * filters, segments and sorting read; full rows for one page) — a guard, not a working limit.
   */
  leads: 50_000,
  /** The deal report's source rows. */
  dealReport: 5000,
  /** Booking → All deals: the cap it always read with (it said nothing until 2026-12-09). */
  bookings: 500,
} as const;

/** What to ask the database for: one more than the cap, so the extra row reveals there is more. */
export function cappedTake(cap: number): number {
  return cap + 1;
}

/**
 * Trims the extra row and answers whether it was there.
 *
 * `truncated` means "there is at least one more row than you are seeing", never "there are exactly
 * this many". Nothing here guesses a total: a figure presented as a total when it is not is the
 * problem this exists to stop.
 */
export function applyCap<T>(rows: T[], cap: number): { rows: T[]; truncated: boolean } {
  return rows.length > cap
    ? { rows: rows.slice(0, cap), truncated: true }
    : { rows, truncated: false };
}

// What to SAY about it belongs to the screen, not here: the endpoints answer with `truncated` and
// `cap` — data — and `web/src/components/TruncatedNotice.tsx` holds the one wording all four use.
