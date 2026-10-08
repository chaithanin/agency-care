/**
 * "The session is over" as a signal the app can act on (2026-10-08).
 *
 * Found by sweeping production logs, measured not guessed: **422 refused requests from one client
 * over 7 hours, at a 1.0-minute gap, on the revision that was live at the time.** Both notification
 * pollers 401 in equal pairs (71/69, 22/22, 21/21 …) and the referer moves across `/agency-matrix`,
 * `/plans`, `/my-day`, `/customers`, `/deals` — somebody using the app normally while every
 * notification call is refused, and never landing on the login page.
 *
 * ── Why the earlier fix did not stop it ───────────────────────────────────────
 *
 * `sessionExpiry.nextForFailure` decides correctly; the gap was never the decision. `exitToLogin`
 * clears the tokens and then sets `window.location.href`, and that is the ONLY thing that stops the
 * two `setInterval(…, 60000)` pollers — by unloading the page. Three facts together make that a
 * loop rather than a redirect:
 *
 *   1. the navigation can be blocked or deferred — this app registers `beforeunload` guards
 *      (`useUnsavedGuard`, and the promotion form), and a browser may hold the page;
 *   2. `sessionExpiredRedirected` latches true, so nothing tries again;
 *   3. the tokens are already cleared, so every later 401 reads as "never signed in" and returns
 *      `ignore` — correct for a visitor on a public page, and exactly wrong here.
 *
 * So the page keeps running with no tokens, React Router keeps moving between pages client-side
 * (which needs no server call, hence the changing referer), and the two intervals keep their rhythm
 * for as long as the tab is open.
 *
 * ── The fix ───────────────────────────────────────────────────────────────────
 *
 * Ending the session is a fact the app can observe, instead of something inferred from a navigation
 * that may not happen. `endSession()` is called BEFORE the redirect is attempted, so the pollers
 * stop whether or not the browser ever leaves the page. It changes no permission and no decision —
 * it only stops asking questions whose answer can no longer be anything but 401.
 */

let over = false;
const listeners = new Set<() => void>();

/** True once the session has been declared dead. Never goes back to false in a live page. */
export function isSessionOver(): boolean {
  return over;
}

/**
 * Declare the session over and tell every subscriber once.
 *
 * Idempotent, because the interceptor can reach it from several failures at once (two pollers plus
 * whatever the page itself was loading), and a listener that unsubscribes while being notified must
 * not disturb the others — hence the copy of the set.
 */
export function endSession(): void {
  if (over) return;
  over = true;
  for (const fn of [...listeners]) {
    // One broken listener must not stop the rest from shutting down.
    try { fn(); } catch { /* ignore */ }
  }
}

/** Subscribe; returns the unsubscribe. A subscriber added after the end is told immediately. */
export function onSessionOver(fn: () => void): () => void {
  if (over) {
    try { fn(); } catch { /* ignore */ }
    return () => {};
  }
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Tests only — a module-level flag would otherwise leak between cases. */
export function resetSessionState(): void {
  over = false;
  listeners.clear();
}
