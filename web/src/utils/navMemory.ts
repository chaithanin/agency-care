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
 * A box opened on a page - a list of records, a history, an activity, a feed card - as a step of
 * the history (owner, 2026-12-26: "if we click click and then want to go back send us to the back
 * page we been"). Opening it adds a step for the same address, marked with the box's name; Back
 * closes it, Forward opens it again, and Back from a page opened out of it finds it open (its value
 * is in that step's record). Closing it on the page steps back over the step it added, so the
 * history does not fill with closed boxes. `usePageState(name, closed, { step: true })` uses these.
 * ------------------------------------------------------------------------------------------- */

/** The mark a box's step carries in React Router's `location.state`. */
export const STEP_MARK = 'acStep';

/** Add the step for the box `name`: the same address, the same state, marked. */
export function openStep(navigate: NavigateFunction, name: string): void {
  const usr = (window.history.state as { usr?: unknown } | null)?.usr;
  const state: Record<string, unknown> = usr && typeof usr === 'object' && !Array.isArray(usr) ? { ...(usr as Record<string, unknown>) } : {};
  // "Back to …" landed here carrying the list's last visit: that was for this step, not the box's
  delete state.restoreFrom;
  state[STEP_MARK] = name;
  const { pathname, search, hash } = window.location;
  navigate({ pathname, search, hash }, { state });
}

/**
 * Close the box `name` by stepping back over the step it added, when the step on screen is that
 * step and the one behind it is this page. False when it is not (the box came with a link, or the
 * page was opened on it): the caller closes it where it is.
 *
 * The step back waits for the click to finish. A link in the box ("Open the record") often closes
 * the box and opens its page in one click; a Back sent at once would land after that page and bring
 * the box back. So when the same click moved on, the box's step is kept - Back from that page finds
 * the box open, as it was - and `inPlace` closes it where it is.
 */
export function closeStep(navigate: NavigateFunction, name: string, inPlace: () => void): boolean {
  const usr = (window.history.state as { usr?: unknown } | null)?.usr as Record<string, unknown> | null | undefined;
  if (!usr || typeof usr !== 'object' || usr[STEP_MARK] !== name) return false;
  const behind = historyStepBehind();
  if (!behind || behind.p !== window.location.pathname) return false;
  // Back is not at once: what the same click also changes on the page ("open the Activity tab") is
  // written to the step being returned to, not to the box's step being left (`stepTarget`).
  const from = historyKey();
  const at = historyIndex(); // a push moves it on; a replace keeps it
  closing = { from, to: behind.k };
  if (closingTimer) clearTimeout(closingTimer);
  closingTimer = setTimeout(() => { closing = null; }, 1500);
  setTimeout(() => {
    if (historyIndex() === at) { navigate(-1); return; }
    if (closing && closing.from === from) closing = null;
    inPlace();
  }, 0);
  return true;
}

let closing: { from: string; to: string } | null = null;
let closingTimer: ReturnType<typeof setTimeout> | null = null;

/** The step a write for `key` belongs to: the one Back is returning to while a box's step is closing. */
export function stepTarget(key: string): string {
  return closing && closing.from === key ? closing.to : key;
}

/** The history has moved: a box's step being closed is closed. */
export function stepSettled(): void {
  closing = null;
  if (closingTimer) clearTimeout(closingTimer);
  closingTimer = null;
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
  key = stepTarget(key);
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
