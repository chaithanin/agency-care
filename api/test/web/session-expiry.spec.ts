import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { type Attempt, nextForFailure } from '../../../web/src/api/sessionExpiry';

/**
 * The tab that was signed out for hours and never noticed (2026-10-07).
 *
 * From the production logs, not a report: **330 401s in 24 hours** on the two notification pollers —
 * `/api/notifications/my/unread-count` on a 60-second interval, and `/api/notifications/my` — with a
 * referer of a signed-in page. One tab, refused for about two and three quarter hours, still looking
 * logged in and still asking. `/api/auth/me` was being refused 22 times alongside them.
 *
 * The interceptor handled the two cases its comment named: refresh once and retry, and exit when
 * there is no refresh token to try. The case IN BETWEEN had no branch — the request was refreshed,
 * retried, AND REFUSED AGAIN. `!original._retry` was false so the first branch was skipped, a
 * refresh token still existed so the second was too, and control fell out of the bottom. Nothing
 * ended the session. The poller kept its rhythm, every call 401'd, the bell silently never updated,
 * and the person had no idea.
 *
 * Both pollers swallow their errors (`.catch(() => {})`), which is right for a background badge —
 * which is exactly why the recovery cannot be left to them.
 */

const base: Attempt = {
  status: 401, isAuthEndpoint: false, retried: false, hasAccessToken: true, hasRefreshToken: true,
};
const on = (over: Partial<Attempt>) => nextForFailure({ ...base, ...over });

describe('the case that had no branch', () => {
  it('refreshed, retried, refused again → end the session', () => {
    expect(on({ retried: true })).toBe('exit');
  });

  it('which is what 330 refusals in a day looked like', () => {
    // The old code, reinstated: neither branch matched, so nothing happened — over and over.
    const old = (a: Attempt) =>
      (a.status === 401 && !a.retried && a.hasRefreshToken) ? 'refresh'
        : (a.status === 401 && !a.isAuthEndpoint && a.hasAccessToken && !a.hasRefreshToken) ? 'exit'
          : 'ignore';
    expect(old({ ...base, retried: true })).toBe('ignore'); // the hole
    expect(on({ retried: true })).toBe('exit');
  });
});

describe('what was already right, and stays right', () => {
  it('a first 401 with a refresh token tries a silent refresh', () => {
    expect(on({})).toBe('refresh');
  });

  it('an access token with no refresh token ends the session', () => {
    // An expired impersonation token stores refresh = ''.
    expect(on({ hasRefreshToken: false })).toBe('exit');
  });

  it('a bad password shows its own error instead of bouncing the page', () => {
    expect(on({ isAuthEndpoint: true })).toBe('ignore');
    expect(on({ isAuthEndpoint: true, retried: true })).toBe('ignore');
  });

  it('a signed-out visitor is not "expired" — there was never a session', () => {
    expect(on({ hasAccessToken: false, hasRefreshToken: false })).toBe('ignore');
    expect(on({ hasAccessToken: false, hasRefreshToken: false, retried: true })).toBe('ignore');
  });

  it('nothing but 401 is a session problem', () => {
    for (const status of [undefined, 0, 400, 403, 404, 500, 502]) {
      expect(on({ status })).toBe('ignore');
    }
  });
});

describe('every combination is decided, none fall through', () => {
  it('no input returns something outside the three outcomes', () => {
    const bools = [true, false];
    for (const isAuthEndpoint of bools) {
      for (const retried of bools) {
        for (const hasAccessToken of bools) {
          for (const hasRefreshToken of bools) {
            const out = nextForFailure({ status: 401, isAuthEndpoint, retried, hasAccessToken, hasRefreshToken });
            expect(['refresh', 'exit', 'ignore']).toContain(out);
          }
        }
      }
    }
  });

  it('a 401 on a real endpoint with a live session is never ignored — that was the bug', () => {
    const bools = [true, false];
    for (const retried of bools) {
      for (const hasRefreshToken of bools) {
        const out = nextForFailure({
          status: 401, isAuthEndpoint: false, retried, hasAccessToken: true, hasRefreshToken,
        });
        expect(out).not.toBe('ignore');
      }
    }
  });
});

describe('the interceptor uses the decision', () => {
  const SRC = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'api', 'client.ts'), 'utf8');

  it('asks for it once, and acts on all three answers', () => {
    expect(SRC).toContain('const next = nextForFailure({');
    expect(SRC).toContain("if (next === 'exit') exitToLogin();");
    expect(SRC).toContain("if (next === 'refresh') {");
  });

  it('no hand-written 401 conditions left to drift from it', () => {
    expect(SRC).not.toContain('status === 401 && !original._retry');
    expect(SRC).not.toContain('tokenStore.access && !tokenStore.refresh');
  });

  it('still exits when the refresh request itself fails', () => {
    expect(SRC).toContain('// Refresh failed → session is over.');
    expect(SRC).toContain('exitToLogin();');
  });

  it('and still redirects at most once, never from a public page', () => {
    expect(SRC).toContain('if (sessionExpiredRedirected) return;');
    expect(SRC).toContain('if (PUBLIC_PATHS.includes(window.location.pathname)) return;');
  });
});
