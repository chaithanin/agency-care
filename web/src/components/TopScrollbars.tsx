import { useEffect } from 'react';
import { findScroller, mirrorScrollLeft, needsTopBar } from './topScroll';

/**
 * A second horizontal scrollbar, above every table that is wider than the screen.
 *
 * Owner, 2026-10-27: "ทุกหน้าที่มีข้อมูลล้นจอ ให้ทำ scroll ทั้งบนและล่าง". Mounted once in
 * `Layout`; renders nothing of its own. The reasoning for doing it here rather than on 105 pages is
 * in `topScroll.ts`.
 *
 * ## Two decisions that keep this safe
 *
 * **The bar is inserted as a SIBLING of the scroller, never as its child.** A child would scroll
 * away with the content it is supposed to control. A sibling sits still.
 *
 * **It is marked and skipped.** Every bar carries `data-xtop`, and the scan ignores marked nodes,
 * so a re-scan cannot stack bars on top of each other — which is what happens the first time a
 * MutationObserver fires on its own insertions.
 *
 * ## What it deliberately does not do
 *
 * It does not touch the page's own layout, add a wrapper, or change any existing `overflowX`. If
 * the scan finds nothing, nothing happens anywhere — which is also how it behaves on a phone, where
 * every table overflows and a 10px bar above each one would be the whole screen. Below 900px it
 * stays out of the way and the normal bottom bar is left to do the job.
 */

const MARK = 'data-xtop';
const MIN_VIEWPORT = 900;

export default function TopScrollbars() {
  useEffect(() => {
    const bars = new Map<Element, HTMLDivElement>();
    const ro = new ResizeObserver(() => schedule());
    let frame = 0;
    let syncing = false;

    const styleId = 'xtop-style';
    if (!document.getElementById(styleId)) {
      const s = document.createElement('style');
      s.id = styleId;
      // A real scrollbar, not a drawn one: the browser's own thumb is what people already know how
      // to drag, and it stays in step with the platform's scrollbar settings.
      s.textContent = `
[${MARK}]{overflow-x:auto;overflow-y:hidden;height:12px;margin-bottom:2px}
[${MARK}]>div{height:1px}
[${MARK}]::-webkit-scrollbar{height:10px}
[${MARK}]::-webkit-scrollbar-thumb{background:rgba(100,116,139,.45);border-radius:5px}
[${MARK}]::-webkit-scrollbar-thumb:hover{background:rgba(100,116,139,.7)}
[${MARK}]::-webkit-scrollbar-track{background:transparent}
@media print{[${MARK}]{display:none}}
`;
      document.head.appendChild(s);
    }

    /** Remove a bar and forget the scroller, so a later scan can pair it again cleanly. */
    const drop = (scroller: Element) => {
      const bar = bars.get(scroller);
      if (bar) { bar.remove(); bars.delete(scroller); }
      ro.unobserve(scroller);
    };

    const pair = (scroller: Element) => {
      const bar = document.createElement('div');
      bar.setAttribute(MARK, '1');
      bar.setAttribute('aria-hidden', 'true');   // it duplicates a control the table already has
      bar.appendChild(document.createElement('div'));
      scroller.parentElement!.insertBefore(bar, scroller);

      bar.addEventListener('scroll', () => {
        if (syncing) return;
        syncing = true;
        scroller.scrollLeft = mirrorScrollLeft(bar, scroller);
        syncing = false;
      });
      scroller.addEventListener('scroll', () => {
        if (syncing) return;
        syncing = true;
        bar.scrollLeft = mirrorScrollLeft(scroller, bar);
        syncing = false;
      });

      bars.set(scroller, bar);
      ro.observe(scroller);
      return bar;
    };

    const scan = () => {
      if (window.innerWidth < MIN_VIEWPORT) {
        for (const s of [...bars.keys()]) drop(s);
        return;
      }
      const seen = new Set<Element>();
      for (const table of Array.from(document.querySelectorAll('table'))) {
        const scroller = findScroller(table, (el) => getComputedStyle(el), document.body);
        if (!scroller || scroller.hasAttribute(MARK) || scroller.closest(`[${MARK}]`)) continue;
        if (scroller.hasAttribute('data-no-xtop')) continue;      // per-page opt-out
        if (!scroller.parentElement) continue;
        seen.add(scroller);
        const bar = bars.get(scroller) ?? pair(scroller);
        // the inner spacer is what gives the bar something to scroll; it tracks the table's width
        (bar.firstElementChild as HTMLElement).style.width = `${scroller.scrollWidth}px`;
        bar.scrollLeft = mirrorScrollLeft(scroller, bar);
      }
      // a table that shrank, got filtered away, or left the page
      for (const s of [...bars.keys()]) {
        if (!seen.has(s) || !s.isConnected || !needsTopBar(s)) drop(s);
      }
    };

    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(scan);
    }

    schedule();
    const mo = new MutationObserver((records) => {
      // ignore our own insertions, or the observer feeds itself for ever
      if (records.every((r) => [...r.addedNodes, ...r.removedNodes].every(
        (n) => n instanceof Element && n.hasAttribute(MARK),
      ))) return;
      schedule();
    });
    mo.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', schedule);

    return () => {
      cancelAnimationFrame(frame);
      mo.disconnect();
      ro.disconnect();
      window.removeEventListener('resize', schedule);
      for (const s of [...bars.keys()]) drop(s);
    };
  }, []);

  return null;
}
