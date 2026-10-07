import axios from 'axios';
import { nextForFailure } from './sessionExpiry';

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

let refreshing: Promise<string> | null = null;

// Session-expiry safety net: when a 401 cannot be recovered (no refresh token, or refresh failed),
// end the session instead of leaving a zombie "logged-in" UI that silently 401s forever.
// - Redirects AT MOST ONCE (module flag; resets naturally on the full page load it causes).
// - Never fires on public pages (login / LIFF) so a failed login attempt still shows its error.
// - Clears ONLY the auth tokens (localStorage) — impersonation backups in sessionStorage are untouched.
const PUBLIC_PATHS = ['/login', '/line-link', '/line'];
let sessionExpiredRedirected = false;
function exitToLogin() {
  if (sessionExpiredRedirected) return;
  if (PUBLIC_PATHS.includes(window.location.pathname)) return;
  sessionExpiredRedirected = true;
  tokenStore.clear();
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
    });
    if (next === 'exit') exitToLogin();

    if (next === 'refresh') {
      // Existing silent-refresh path — unchanged: refresh once, retry the original request once.
      original._retry = true;
      try {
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
        const newToken = await refreshing;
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
