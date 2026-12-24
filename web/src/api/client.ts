import axios from 'axios';
import { nextForFailure } from './sessionExpiry';
import { endSession } from './sessionState';
import { rememberReturnPath } from '../utils/navMemory';

const baseURL = import.meta.env.VITE_API_BASE_URL ?? '/api';

export const api = axios.create({ baseURL });

const ACCESS_KEY = 'agency_access_token';
const REFRESH_KEY = 'agency_refresh_token';

export const tokenStore = {
  get access() {
    return localStorage.getItem(ACCESS_KEY);
  },
  get refresh() {
    return localStorage.getItem(REFRESH_KEY);
  },
  set(access: string, refresh: string) {
    localStorage.setItem(ACCESS_KEY, access);
    localStorage.setItem(REFRESH_KEY, refresh);
  },
  clear() {
    localStorage.removeItem(ACCESS_KEY);
    localStorage.removeItem(REFRESH_KEY);
  },
};

api.interceptors.request.use((config) => {
  const token = tokenStore.access;
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

/**
 * Is there a token to send at all?
 *
 * For a BACKGROUND poller to check before it asks. A poll carrying no credentials can only ever be
 * refused, and `isSessionOver()` is not enough on its own: when a tab's tokens are cleared by a
 * sign-out in another tab (localStorage is shared) and that tab is showing a public path,
 * `nextForFailure` returns `ignore` on purpose — see the note in sessionExpiry.ts about not latching
 * the pollers off for whoever signs in next — so the session is never declared over and a 60-second
 * interval has nothing to stop it.
 *
 * Deliberately NOT a check on whether the token has expired. An expired token is refreshed by the
 * interceptor and the request succeeds, which is the system working; skipping the poll there would
 * stop the bell updating in the background to save a log line. See sessionState.ts for the
 * measurement that separates the two.
 */
export function hasCredentials(): boolean {
  return !!tokenStore.access;
}

let refreshing: Promise<string> | null = null;

/**
 * A new access token from the refresh token, ONE request for everybody asking at the same moment.
 *
 * Exported for the live connection (realtime/realtime.ts, 2026-12-13), which hands the token to the
 * server itself and so never passes through the interceptor below. A failure is the caller's to
 * handle; the interceptor ends the session on it, the live connection simply stops trying.
 */
export function refreshAccessToken(): Promise<string> {
  if (!refreshing) {
    refreshing = axios
      .post(`${baseURL}/auth/refresh`, { refreshToken: tokenStore.refresh })
      .then((r) => {
        tokenStore.set(r.data.accessToken, r.data.refreshToken);
        return r.data.accessToken as string;
      })
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
}

// Session-expiry safety net: when a 401 cannot be recovered (no refresh token, or refresh failed),
// end the session instead of leaving a zombie "logged-in" UI that silently 401s forever.
// - Redirects AT MOST ONCE (module flag; resets naturally on the full page load it causes).
// - Never fires on public pages (login / LIFF) so a failed login attempt still shows its error.
// - Clears ONLY the auth tokens (localStorage) — impersonation backups in sessionStorage are untouched.
const PUBLIC_PATHS = ['/login', '/line-link', '/line', '/sso/booking'];
let sessionExpiredRedirected = false;
function exitToLogin() {
  // The public-path check comes FIRST: on the login page there is no session to end and no poller
  // to stop, and ending one there would be a lie.
  if (PUBLIC_PATHS.includes(window.location.pathname)) return;
  /**
   * Stop the pollers before attempting the redirect, and unconditionally (2026-10-08).
   *
   * The redirect below used to be the only thing that stopped them, by unloading the page — and a
   * `beforeunload` guard (`useUnsavedGuard`, the promotion form) can hold that navigation. When it
   * did, the tokens were already cleared, so every later 401 read as "never signed in" and was
   * ignored, `sessionExpiredRedirected` had latched, and the two 60-second intervals ran for as
   * long as the tab stayed open: 422 refused calls from one client in 7 hours, in the logs.
   */
  endSession();
  if (sessionExpiredRedirected) return;
  sessionExpiredRedirected = true;
  tokenStore.clear();
  // signing in again comes back here (components/SignInReturn), not to Home
  rememberReturnPath(`${window.location.pathname}${window.location.search}${window.location.hash}`);
  window.location.href = '/login';
}

api.interceptors.response.use(
  (res) => res,
  async (error) => {
    const original = error.config;
    const status = error.response?.status;
    const url = String(original?.url ?? '');
    // /auth/login and /auth/refresh legitimately 401 on bad credentials — never treat as session expiry.
    const isAuthEndpoint = url.includes('/auth/login') || url.includes('/auth/refresh');

    /**
     * One decision, made in `./sessionExpiry` so every combination can be tested (2026-10-07).
     *
     * The case that was missing: a request refreshed, retried, and refused AGAIN fell past both
     * branches and out of the bottom, leaving the UI signed in and the pollers 401ing on their
     * 60-second rhythm — 330 of them in one day, for a bell that silently never updated.
     */
    const next = nextForFailure({
      status,
      isAuthEndpoint,
      retried: !!original?._retry,
      hasAccessToken: !!tokenStore.access,
      hasRefreshToken: !!tokenStore.refresh,
      onPublicPath: PUBLIC_PATHS.includes(window.location.pathname),
    });
    if (next === 'exit') exitToLogin();
    /**
     * No tokens left, on an app page: stop the pollers, change nothing else (2026-10-30).
     *
     * Deliberately NOT `exitToLogin()` — there is nothing to clear, and a redirect would yank a tab
     * the person may be reading. Signing out in one tab empties `localStorage` for every other tab
     * that is still mounted; those tabs cannot reach `exit`, so until now nothing ever told them to
     * stop. Two of them were still polling 23 and a half hours later.
     */
    if (next === 'stop') endSession();

    if (next === 'refresh') {
      // Existing silent-refresh path — unchanged: refresh once, retry the original request once.
      original._retry = true;
      try {
        const newToken = await refreshAccessToken();
        original.headers.Authorization = `Bearer ${newToken}`;
        return api(original);
      } catch {
        // Refresh failed → session is over. (Same behavior as before, now once-guarded.)
        exitToLogin();
      }
    }
    return Promise.reject(error);
  },
);

// Extract error message from backend (NestJS)
export function errMsg(e: unknown): string {
  const anyE = e as { response?: { data?: { message?: string | string[] } } };
  const m = anyE?.response?.data?.message;
  if (Array.isArray(m)) return m.join(', ');
  return m ?? 'An error occurred';
}

// Re-exported so callers keep importing error helpers from one place. It lives in its own file
// because this one cannot be imported by a test (it reads import.meta.env at module load).
export { refusalMsg } from './refusal';
