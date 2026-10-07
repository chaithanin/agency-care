/**
 * The page that breaks every time we deploy (2026-10-07).
 *
 * Found in the production logs: `404 /assets/mui-TFlRViWR.js`. That is a chunk filename from a
 * build that no longer exists. Someone had the app open, we deployed, the old files were replaced,
 * and the moment they navigated to a route they had not visited yet the lazy import 404'd.
 *
 * There are 105 lazy routes, and we deployed five times today, so this is not a rare event.
 *
 * What the user saw was `ErrorBoundary`'s generic "A display error occurred", offering **Try again**
 * — a button that cannot ever work here. Retrying re-imports the same missing URL and fails again,
 * forever. Only "Reload page" helps, because only a reload fetches the new index.html with the new
 * filenames, and nothing on screen said so.
 *
 * So: recognise this one failure and reload once, automatically.
 *
 * ONCE is the whole safety story. A reload loop is far worse than the error — it would make the app
 * unusable rather than briefly annoying — so the attempt is recorded in sessionStorage before the
 * reload, and a second chunk failure in the same tab shows an honest message instead of reloading
 * again. sessionStorage is used rather than localStorage so the memory dies with the tab, and every
 * access is wrapped: a private window or blocked site data makes it throw, and a storage failure
 * must not turn a recoverable error into a broken page.
 */

const KEY = 'chunk-reload-at';
/** A second failure this soon after a reload means the new build is broken too, not that it is stale. */
const COOLDOWN_MS = 60_000;

/**
 * Is this the browser failing to fetch a module we asked for?
 *
 * The wording differs per engine and there is no error code to match on, so the text is matched —
 * deliberately broadly, because the cost of missing one is the old dead-end, while the cost of a
 * false positive is a single reload that fixes nothing and is then blocked by the cooldown.
 */
export function isChunkLoadError(error: unknown): boolean {
  const name = (error as { name?: string })?.name ?? '';
  if (name === 'ChunkLoadError') return true; // webpack's own
  const message = error instanceof Error ? error.message : String(error ?? '');
  return [
    'Failed to fetch dynamically imported module', // Chrome, Edge
    'error loading dynamically imported module',   // Firefox
    'Importing a module script failed',            // Safari
    'Unable to preload CSS',                       // Vite's preload helper
    'Loading chunk',                               // webpack wording, kept for safety
    'Loading CSS chunk',
  ].some((m) => message.includes(m));
}

const now = () => Date.now();

/** Read the last attempt, treating a throwing or unparsable store as "never". */
function lastAttempt(): number {
  try {
    const raw = sessionStorage.getItem(KEY);
    const n = raw ? Number(raw) : NaN;
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

/** True when a reload has already been tried recently in this tab — so do not try again. */
export function alreadyReloaded(at = now()): boolean {
  const last = lastAttempt();
  return last > 0 && at - last < COOLDOWN_MS;
}

/**
 * Reload once for a stale build. Returns whether it is reloading, so the caller can decide what to
 * render in the moment before the page goes away.
 *
 * `reload` is injectable so a test can assert the decision without navigating.
 */
export function reloadForStaleBuild(
  reload: () => void = () => window.location.reload(),
  at = now(),
): boolean {
  if (alreadyReloaded(at)) return false;
  /**
   * NO MEMORY MEANS NO AUTOMATIC RELOAD.
   *
   * The attempt is written first and read back. If it cannot be stored — a private window, blocked
   * site data — then after the reload nothing would remember it happened, the same chunk would fail
   * again, and the page would reload FOREVER. An endless loop is far worse than the dead end this
   * fixes, so a tab that cannot remember gets the message and a button it presses itself.
   */
  try {
    sessionStorage.setItem(KEY, String(at));
    if (lastAttempt() !== at) return false; // written but not readable back — do not risk it
  } catch {
    return false;
  }
  reload();
  return true;
}
