/**
 * When a 401 means the session is over (2026-10-07).
 *
 * Found in the production logs: **330 401s in 24 hours** on the two notification pollers —
 * `/api/notifications/my/unread-count` (every 60s) and `/api/notifications/my` — with a referer of
 * a signed-in page. One tab, refused for about two and three quarter hours, still looking logged in
 * and still asking.
 *
 * The interceptor already handled the two cases its comment names: refresh once and retry, and exit
 * when there is no refresh token to try. What it did not handle is the case in between — the
 * request was retried after a refresh AND WAS REFUSED AGAIN. That falls past the first branch
 * (`!original._retry` is false) and past the second (a refresh token still exists), out of the
 * bottom, and nothing ends the session. The poller keeps its 60-second rhythm, every call 401s, the
 * bell silently never updates, and the person has no idea they are signed out.
 *
 * The decision lives here, away from the axios plumbing, so every combination can be tested rather
 * than reasoned about.
 */

export interface Attempt {
  status?: number;
  /** /auth/login and /auth/refresh legitimately 401 on bad credentials. */
  isAuthEndpoint: boolean;
  /** This request has already been retried once with a freshly refreshed token. */
  retried: boolean;
  hasAccessToken: boolean;
  hasRefreshToken: boolean;
  /**
   * Is the page a public one (/login and friends)?
   *
   * Only `stop` needs this. On a public page a 401 with no tokens is an ordinary visitor and must
   * change nothing — latching the session dead there would leave the pollers switched off for the
   * person who signs in next WITHOUT a page load, since `isSessionOver()` never goes back to false.
   */
  onPublicPath?: boolean;
}

export type Next = 'refresh' | 'exit' | 'ignore' | 'stop';

/**
 * What to do with a failed request.
 *
 *   refresh — one silent refresh, then retry the original request once
 *   exit    — the session cannot be recovered: clear the tokens and go to the login page
 *   stop    — there is no session left to end and nowhere to redirect, but the pollers must
 *             still be told to stop asking (see below)
 *   ignore  — not a session problem; let the caller handle it
 */
export function nextForFailure(a: Attempt): Next {
  if (a.status !== 401) return 'ignore';
  // A bad password must show its own error, not bounce the page.
  if (a.isAuthEndpoint) return 'ignore';
  /**
   * No tokens at all, on an app page (2026-10-30).
   *
   * This used to be `ignore`, described as "never signed in — a public page asking for something it
   * is not entitled to". True on a public page. On an app page it was the hole that let the thing
   * the 7 October and 8 October fixes were both aimed at come back bigger: production was carrying
   * 600 refused notification polls a day, two tabs at 23 and a half hours each — the whole window
   * the logs cover, so very likely longer.
   *
   * The route in is ordinary. `localStorage` is shared between tabs, so signing out in one tab
   * empties the tokens for every other tab that is still mounted. Those tabs never 401 their way to
   * `exit` — they have no tokens, so they land here — which means `exitToLogin()` never runs, which
   * means `endSession()` never runs, which means `isSessionOver()` stays false and both 60-second
   * pollers keep their rhythm against a session that ended yesterday.
   *
   * `exit` is the wrong answer: there is nothing to clear and a redirect would yank a tab the
   * person may be reading. `stop` says the one true thing — these calls can only ever be refused
   * now, so stop making them.
   */
  if (!a.hasAccessToken && !a.hasRefreshToken) return a.onPublicPath ? 'ignore' : 'stop';
  if (!a.retried && a.hasRefreshToken) return 'refresh';
  /**
   * Everything left is a session that cannot be saved:
   *   - refreshed, retried, STILL refused — the hole that produced 330 of these;
   *   - an access token with no refresh token (an expired impersonation token stores refresh = '').
   */
  return 'exit';
}
