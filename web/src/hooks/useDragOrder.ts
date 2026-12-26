import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { moveOnto } from '../utils/boxOrder';

/**
 * Drag a box by its handle to another place among its neighbours, in a list or a grid, with a mouse,
 * a pen or a finger (owner, 2026-12-26: "we can drag them from their location to rearrange the graph
 * according to what we want to see"). Pointer events, so a phone drags as a mouse does: the handle
 * carries `touch-action: none`, and the page scrolls by itself while the box is held near the top or
 * the bottom of the screen.
 *
 * Each box carries `data-drag-key="<its key>"` (or the attribute `attr` names, so a list of boxes can
 * hold another list - the parts of Agency Report & Score hold the chart boxes - and a box of one is
 * never taken for a box of the other). The held box follows the pointer; the others make room as it
 * passes them. While a box is held, `order` is the order on screen and `dragging` its key;
 * when it is let go `onDone` gets the new order (only when it changed).
 *
 * A box takes another's place once the pointer is past that box's middle, the way it is moving, so
 * boxes of different heights do not swap back and forth under a still pointer.
 */
export function useDragOrder<K extends string>({ order, onDone, attr = 'data-drag-key' }: {
  order: readonly K[]; onDone: (order: K[]) => void; attr?: string;
}) {
  const selector = `[${attr}]`;
  const [live, setLive] = useState<K[] | null>(null);
  const [dragging, setDragging] = useState<K | null>(null);
  const stop = useRef<(() => void) | null>(null);
  // once the other boxes have moved on screen, the held one is put back under the pointer before the
  // screen is drawn, so it does not jump
  const follow = useRef<(() => void) | null>(null);
  useLayoutEffect(() => { follow.current?.(); }, [live]);
  // a box being held when the page goes away is let go, and nothing is saved
  useEffect(() => () => stop.current?.(), []);

  const start = useCallback((key: K, e: ReactPointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (stop.current) return;
    const held = e.currentTarget.closest<HTMLElement>(selector);
    if (!held) return;
    e.preventDefault();
    const scroller = scrollerOf(held);
    let current = [...order];
    const first = current.join('|');
    let x = e.clientX;
    let y = e.clientY;
    // where in the box it was taken, so the box keeps that spot under the pointer
    const r0 = held.getBoundingClientRect();
    const grab = { x: x - r0.left, y: y - r0.top };
    let shift = { x: 0, y: 0 };
    let frame = 0;
    const select = document.body.style.userSelect;
    document.body.style.userSelect = 'none';
    setDragging(key);
    setLive(current);

    /** Where the held box stands among the others, leaving out how far it is carried. */
    const home = () => {
      const r = held.getBoundingClientRect();
      return { top: r.top - shift.y, left: r.left - shift.x };
    };
    /** Put the held box under the pointer, wherever the boxes now stand. */
    const carry = () => {
      const h = home();
      shift = { x: x - grab.x - h.left, y: y - grab.y - h.top };
      held.style.transform = `translate(${Math.round(shift.x)}px, ${Math.round(shift.y)}px)`;
    };
    /** The box under the pointer (not the held one) takes its turn once the pointer is past its middle. */
    const place = () => {
      const over = document.elementsFromPoint(x, y).map((n) => n.closest<HTMLElement>(selector)).find((n) => n && n !== held);
      const target = (over?.getAttribute(attr) ?? undefined) as K | undefined;
      if (over && target && current.includes(target)) {
        const later = current.indexOf(target) > current.indexOf(key);
        if (isPast(over, home(), later, x, y)) {
          current = moveOnto(current, key, target);
          setLive(current);
        }
      }
    };
    const update = () => { place(); carry(); };
    // the page scrolls by itself near the edges while a finger or the mouse holds the box there, only
    // the way it is being carried: a grip taken near the top of a phone's screen and pulled down does
    // not scroll the page up
    const startY = y;
    const step = () => {
      if (autoScroll(scroller, y, Math.sign(Math.round((y - startY) / 8)))) update();
      frame = requestAnimationFrame(step);
    };
    const onMove = (ev: PointerEvent) => { x = ev.clientX; y = ev.clientY; update(); };
    const onScroll = () => carry();
    const end = (save: boolean) => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('scroll', onScroll, true);
      document.body.style.userSelect = select;
      held.style.transform = '';
      stop.current = null;
      follow.current = null;
      setDragging(null);
      setLive(null);
      if (save && current.join('|') !== first) onDone(current);
    };
    // let go, or the browser took the pointer (a call came in): keep where it got to
    const onUp = () => end(true);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('scroll', onScroll, true);
    stop.current = () => end(false);
    follow.current = carry;
    frame = requestAnimationFrame(step);
  }, [order, onDone, selector, attr]);

  return { order: (live ?? order) as readonly K[], dragging, start };
}

/**
 * Whether the pointer is past the middle of `over`, the way the held box is moving. Side by side (the
 * two columns of a wide screen) left and right decide; one above the other, up and down do.
 */
function isPast(over: HTMLElement, from: { top: number; left: number }, later: boolean, x: number, y: number): boolean {
  const r = over.getBoundingClientRect();
  const sameRow = Math.abs(from.top - r.top) < 8 && Math.abs(from.left - r.left) > 8;
  const middle = sameRow ? r.left + r.width / 2 : r.top + r.height / 2;
  const at = sameRow ? x : y;
  return later ? at > middle : at < middle;
}

/** The box the page scrolls in: the nearest parent that scrolls, else the window (null). */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let n = el.parentElement; n; n = n.parentElement) {
    const s = getComputedStyle(n);
    if (/(auto|scroll)/.test(s.overflowY) && n.scrollHeight > n.clientHeight) return n;
  }
  return null;
}

/**
 * Near the top or the bottom of the screen, scroll that way, faster the nearer the edge - only the
 * way the box is carried (`way`: -1 up, 1 down, 0 not yet moved).
 */
function autoScroll(scroller: HTMLElement | null, y: number, way: number): boolean {
  const top = scroller ? Math.max(0, scroller.getBoundingClientRect().top) : 0;
  const bottom = scroller ? Math.min(window.innerHeight, scroller.getBoundingClientRect().bottom) : window.innerHeight;
  const edge = 80;
  let by = 0;
  if (way < 0 && y < top + edge) by = -Math.ceil((top + edge - y) / 5);
  else if (way > 0 && y > bottom - edge) by = Math.ceil((y - (bottom - edge)) / 5);
  if (!by) return false;
  if (scroller) scroller.scrollTop += by;
  else window.scrollBy(0, by);
  return true;
}
