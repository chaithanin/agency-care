import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import type { BoxScroll } from '../utils/pageState';
import { flushParams, moveParams, navStore, noteHistoryStep, stepSettled } from '../utils/navMemory';

/**
 * Where each step of the history was scrolled to, put back on Back and Forward (owner, 2026-12-24:
 * "when a user opens a record from a list and clicks Back, return them to exactly where they were").
 * Mounted once, in the Layout; it renders nothing.
 *
 * The browser does try this itself, and on this app it could not: it scrolls the moment Back is
 * pressed, when the list it should scroll is still a spinner waiting for its rows, so there is
 * nothing to scroll and it gives up at the top. Here the browser is told to leave it
 * (`history.scrollRestoration = 'manual'`), each step's position is kept with that step's page
 * record (utils/pageState), and on Back or Forward it is put back once the page is long enough to
 * hold it — the rows have arrived — or as far as it gets within a few seconds. Touching the page
 * (a wheel, a key, a tap) stops it: somebody who has started scrolling is not pulled back.
 *
 * A table with its own scrollbar (a TableContainer with a maximum height) is kept too, by its place
 * among the page's tables; and so is an open box's list (a dialog's or a drawer's records), numbered
 * apart from the page's tables so a table still loading under it never takes its place (2026-12-26:
 * Back from an agency opened far down the Management Dashboard's records finds the records open at
 * that row).
 *
 * Opening another page starts it at the top, which a single-page app does not do by itself: a record
 * opened from far down a list used to open far down too. Changing only the address's query (a tab,
 * a filter written into the address) leaves the scroll alone.
 */

const RESTORE_FOR_MS = 5000;
/** Once there, held for a moment in case something above it is still drawing. */
const HOLD_MS = 350;
const SAVE_DELAY_MS = 120;
const PAGE_BOXES = '#main-content .MuiTableContainer-root, #main-content [data-scroll-memory]';
/** An open box's scrolling parts: a dialog (whichever of its parts scrolls) or a drawer that opens over the page. */
const OPEN_BOXES = [
  '.MuiDialog-root .MuiDialog-container', '.MuiDialog-root .MuiDialogContent-root', '.MuiDialog-root .MuiTableContainer-root',
  '.MuiDialog-root [data-scroll-memory]', '.MuiDrawer-modal .MuiDrawer-paper', '.MuiDrawer-modal [data-scroll-memory]',
].join(', ');
/** An open box's parts are numbered from here, apart from the page's own tables. */
const OPEN_BASE = 1000;

/** Every scrolling part kept, by its number. */
function boxes(): Map<number, HTMLElement> {
  const out = new Map<number, HTMLElement>();
  document.querySelectorAll<HTMLElement>(PAGE_BOXES).forEach((el, i) => out.set(i, el));
  document.querySelectorAll<HTMLElement>(OPEN_BOXES).forEach((el, i) => out.set(OPEN_BASE + i, el));
  return out;
}

function readBoxes(): BoxScroll[] {
  const out: BoxScroll[] = [];
  boxes().forEach((el, i) => { if (el.scrollTop > 0) out.push([i, Math.round(el.scrollTop)]); });
  return out;
}

export default function NavigationMemory() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const here = useRef<{ key: string; path: string } | null>(null);
  /** The step being scrolled back into place, if one is: its own scroll events are not saved. */
  const restoring = useRef<{ key: string; stop: () => void } | null>(null);

  // Keep each step's position as it is scrolled, read at the moment of scrolling (a moment later the
  // page may already be another one), written a little after.
  useEffect(() => {
    const prev = window.history.scrollRestoration;
    try { window.history.scrollRestoration = 'manual'; } catch { /* ignore */ }

    let pending: { key: string; path: string; y: number; b: BoxScroll[] } | null = null;
    let t: ReturnType<typeof setTimeout> | null = null;
    /** The tables' positions of the step on screen: read again only when a table is scrolled. */
    let tables: { key: string; b: BoxScroll[] } = { key: '', b: [] };
    const write = () => {
      t = null;
      if (pending) navStore.setScroll(pending.key, pending.path, pending.y, pending.b);
      pending = null;
    };
    const onScroll = (e: Event) => {
      const h = here.current;
      if (!h || restoring.current?.key === h.key) return;
      if (tables.key !== h.key) tables = { key: h.key, b: navStore.read(h.key, h.path)?.b ?? [] };
      if (e.target instanceof Element) tables = { key: h.key, b: readBoxes() };
      pending = { key: h.key, path: h.path, y: Math.round(window.scrollY), b: tables.b };
      if (!t) t = setTimeout(write, SAVE_DELAY_MS);
    };
    const onLeave = () => {
      if (t) clearTimeout(t);
      write();
      flushParams();
    };
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    window.addEventListener('pagehide', onLeave);
    return () => {
      document.removeEventListener('scroll', onScroll, { capture: true });
      window.removeEventListener('pagehide', onLeave);
      onLeave();
      try { window.history.scrollRestoration = prev; } catch { /* ignore */ }
    };
  }, []);

  useLayoutEffect(() => {
    const was = here.current;
    const now = { key: location.key, path: location.pathname };
    if (was && was.key === now.key && was.path === now.path) return;
    here.current = now;
    stepSettled();
    noteHistoryStep({ k: now.key, p: now.path }, navigationType);

    // a page that replaced its own address is still the same step of the history
    if (navigationType === 'REPLACE' && was && was.path === now.path) {
      navStore.move(was.key, now.key, now.path);
      moveParams(was.key, now.key, now.path);
      return;
    }

    restoring.current?.stop();
    restoring.current = null;

    const restoreFrom = (location.state as { restoreFrom?: unknown } | null)?.restoreFrom;
    const record = navigationType === 'POP'
      ? navStore.read(now.key, now.path)
      : typeof restoreFrom === 'string' ? navStore.read(restoreFrom, now.path) : null;

    if (record && ((record.y ?? 0) > 0 || (record.b?.length ?? 0) > 0)) {
      restoring.current = { key: now.key, stop: restore(record.y ?? 0, record.b ?? [], () => { restoring.current = null; }) };
      return;
    }
    if (navigationType !== 'POP' && was && was.path !== now.path && !location.hash) window.scrollTo(0, 0);
    if (navigationType === 'POP' && was && was.path !== now.path) window.scrollTo(0, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key, location.pathname]);

  // No stop on unmount: React's StrictMode unmounts and mounts every component once more on its first
  // appearance, and stopping here cut off the scroll a reload had just started to put back. A restore
  // ends on its own within a few seconds, or at the first touch.

  return null;
}

/**
 * Scroll the window to `y`, and each kept table to its place, as soon as the page is long enough;
 * stop when there, when somebody touches the page, or after a few seconds. Returns a stop function.
 */
function restore(y: number, kept: BoxScroll[], done: () => void): () => void {
  const started = performance.now();
  let reachedAt: number | null = null;
  let frame = 0;
  let stopped = false;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(frame);
    for (const ev of INPUTS) window.removeEventListener(ev, stop, true);
    done();
  };

  const step = () => {
    if (stopped) return;
    const doc = document.documentElement;
    const room = doc.scrollHeight - window.innerHeight;
    const els = boxes();
    const windowFits = room >= y - 1;
    const boxesFit = kept.every(([i, top]) => { const el = els.get(i); return !!el && el.scrollHeight - el.clientHeight >= top - 1; });
    const timedOut = performance.now() - started > RESTORE_FOR_MS;

    if (windowFits || timedOut) {
      if (Math.abs(window.scrollY - Math.min(y, Math.max(0, room))) > 1) window.scrollTo(0, Math.min(y, Math.max(0, room)));
    }
    for (const [i, top] of kept) {
      const el = els.get(i);
      if (el && (el.scrollHeight - el.clientHeight >= top - 1 || timedOut) && Math.abs(el.scrollTop - top) > 1) el.scrollTop = top;
    }
    if ((windowFits && boxesFit) || timedOut) {
      reachedAt = reachedAt ?? performance.now();
      if (timedOut || performance.now() - reachedAt > HOLD_MS) { stop(); return; }
    }
    frame = requestAnimationFrame(step);
  };

  for (const ev of INPUTS) window.addEventListener(ev, stop, true);
  frame = requestAnimationFrame(step);
  return stop;
}

const INPUTS = ['wheel', 'touchstart', 'keydown', 'mousedown'] as const;
