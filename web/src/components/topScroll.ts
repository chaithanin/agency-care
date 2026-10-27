/**
 * The decisions behind the top scrollbar, separated from the DOM so they can be tested.
 *
 * Owner, 2026-10-27: "ทุกหน้าที่มีข้อมูลล้นจอ ให้ทำ scroll ทั้งบนและล่าง" — a table wider than the
 * screen has its scrollbar at the BOTTOM only, so on a long table you scroll all the way down to
 * drag sideways, then all the way back up to read the header. Some of these tables are fifteen
 * columns wide (Office Visits) and hundreds of rows long.
 *
 * ## Why this is applied globally rather than page by page
 *
 * 105 files set `overflowX: 'auto'` and only 19 use `TableContainer` — the rest wrap a `<table>` in
 * a plain `Box`. There is no single component to change, so changing it per page would mean a
 * hundred edits, a diff nobody can review, and no benefit for the next page somebody writes.
 *
 * So one component mounted once in `Layout` finds the tables instead, keyed on the `<table>`
 * element itself. That covers every wrapper style and every page added later.
 */

/** Below this, a scrollbar is more noise than help — a few pixels of overflow is rounding. */
export const MIN_OVERFLOW = 8;

/**
 * Does this scroller need a top bar?
 *
 * `scrollWidth` is rounded up by the browser while `clientWidth` is not, so a table that fits
 * exactly can report one or two pixels of overflow. Treating that as overflow puts a dead
 * scrollbar above a table that does not scroll, on most pages in the app.
 */
export function needsTopBar(el: { scrollWidth: number; clientWidth: number }): boolean {
  return el.scrollWidth - el.clientWidth >= MIN_OVERFLOW;
}

/**
 * Keep the two scroll positions in step, in PROPORTION rather than in pixels.
 *
 * The bar and the table have the same scrollWidth, so a pixel copy is normally right — but during a
 * resize the two can report different clientWidths for a frame, and a pixel copy then jumps. The
 * proportional form degrades to the same answer when the widths agree and stays sane when they do
 * not.
 */
export function mirrorScrollLeft(
  from: { scrollLeft: number; scrollWidth: number; clientWidth: number },
  to: { scrollWidth: number; clientWidth: number },
): number {
  const fromMax = from.scrollWidth - from.clientWidth;
  const toMax = to.scrollWidth - to.clientWidth;
  if (fromMax <= 0 || toMax <= 0) return 0;
  const ratio = Math.min(1, Math.max(0, from.scrollLeft / fromMax));
  return Math.round(ratio * toMax);
}

/**
 * The scroller a table actually scrolls inside: the nearest ancestor that both CAN scroll
 * horizontally and DOES.
 *
 * Walks up rather than assuming the parent, because the overflow is set on `TableContainer` in some
 * places, on a plain `Box` in others, and occasionally on a wrapper two levels up.
 */
export function findScroller(
  table: Element,
  computed: (el: Element) => { overflowX: string },
  stopAt: Element | null,
): Element | null {
  let el: Element | null = table.parentElement;
  while (el && el !== stopAt) {
    const { overflowX } = computed(el);
    if ((overflowX === 'auto' || overflowX === 'scroll') && needsTopBar(el as unknown as { scrollWidth: number; clientWidth: number })) {
      return el;
    }
    el = el.parentElement;
  }
  return null;
}
