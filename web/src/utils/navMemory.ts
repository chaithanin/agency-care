/**
 * The one memory of page state for this tab (rules and reasons: `pageState.ts`).
 *
 * `startNavMemory()` runs once, in main.tsx, before the router exists: a history entry that React
 * Router has not stamped yet (`history.state` without an `idx`) is a tab opened afresh — a new tab,
 * an address typed in, a link from outside, the sign-in page after a session ends — and it starts
 * with no remembered pages. A reload, Back or Forward lands on an entry that is already stamped,
 * and keeps them.
 */
import type { NavigateFunction } from 'react-router-dom';
import {
  RETURN_KEY, createNavStore, noteStep, safeReturnPath, sessionKeyValue, stepBehind, withParams,
  type StackStep,
} from './pageState';

export const navKeyValue = typeof window === 'undefined' ? null : sessionKeyValue();
export const navStore = createNavStore(navKeyValue);

let started = false;
export function startNavMemory(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  const st = window.history.state as { idx?: unknown } | null;
  if (!st || typeof st.idx !== 'number') {
    navStore.clear();
    try { navKeyValue?.removeItem('ac_nav_stack'); } catch { /* ignore */ }
  }
}

/** This entry's position in the tab's history (React Router's `history.state.idx`). */
export function historyIndex(): number {
  const idx = (window.history.state as { idx?: unknown } | null)?.idx;
  return typeof idx === 'number' ? idx : -1;
}

/** React Router's key of the entry on screen; 'default' for the first entry, before it has one. */
export function historyKey(): string {
  const key = (window.history.state as { key?: unknown } | null)?.key;
  return typeof key === 'string' ? key : 'default';
}

export function noteHistoryStep(step: StackStep, action: 'PUSH' | 'REPLACE' | 'POP'): void {
  noteStep(navKeyValue, historyIndex(), step, action);
}

export function historyStepBehind(): StackStep | null {
  return stepBehind(navKeyValue, historyIndex());
}

/* ---------------------------------------------------------------------------------------------
 * Writing choices into the address. Batched and a moment late: a search box changes on every
 * letter, Safari refuses more than 100 `replaceState` calls in 30 seconds, and one replace for a
 * whole word (or for every filter a "Clear" button resets at once) is enough. Each write replaces
 * the entry it was made on and never adds one, so Back still goes to the page before.
 * ------------------------------------------------------------------------------------------- */

const URL_DELAY_MS = 350;
let pending: { key: string; path: string; params: Record<string, string | null> } | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let navigateFn: NavigateFunction | null = null;

function flush() {
  timer = null;
  const job = pending;
  pending = null;
  if (!job || !navigateFn) return;
  // the page moved on (another page, or another step of the history): the write is for an entry
  // that is no longer on screen, and the record already holds the values
  if (window.location.pathname !== job.path || historyKey() !== job.key) return;
  const search = withParams(window.location.search, job.params);
  if (search === window.location.search) return;
  const usr = (window.history.state as { usr?: unknown } | null)?.usr;
  navigateFn({ pathname: job.path, search, hash: window.location.hash }, { replace: true, state: usr });
}

export function queueParam(navigate: NavigateFunction, key: string, path: string, name: string, value: string | null): void {
  navigateFn = navigate;
  if (pending && (pending.key !== key || pending.path !== path)) pending = null;
  pending = pending ?? { key, path, params: {} };
  pending.params[name] = value;
  if (timer) clearTimeout(timer);
  timer = setTimeout(flush, URL_DELAY_MS);
}

/**
 * The page replaced its own address (a tab, `?open=` taken out) before a write was made: the write
 * goes with the entry to its new key, as its record does (navStore.move), instead of being lost.
 */
export function moveParams(fromKey: string, toKey: string, path: string): void {
  if (pending && pending.key === fromKey && pending.path === path) pending.key = toKey;
}

/** Write what is waiting now (before the page is left, or in a test). */
export function flushParams(): void {
  if (timer) clearTimeout(timer);
  flush();
}

/* ---------------------------------------------------------------------------------------------
 * The page to come back to after signing in again.
 * ------------------------------------------------------------------------------------------- */

export function rememberReturnPath(to: string): void {
  const safe = safeReturnPath(to);
  try {
    if (safe) window.sessionStorage.setItem(RETURN_KEY, safe);
  } catch { /* ignore */ }
}

/** The page noted, if any; it stays noted until `forgetReturnPath` (a render may run twice). */
export function peekReturnPath(): string | null {
  try {
    return safeReturnPath(window.sessionStorage.getItem(RETURN_KEY));
  } catch {
    return null;
  }
}

export function forgetReturnPath(): void {
  try { window.sessionStorage.removeItem(RETURN_KEY); } catch { /* ignore */ }
}
