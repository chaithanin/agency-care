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

  it('a signed-out visitor ON A PUBLIC PAGE is not "expired" — there was never a session', () => {
    const visitor = { hasAccessToken: false, hasRefreshToken: false, onPublicPath: true };
    expect(on(visitor)).toBe('ignore');
    expect(on({ ...visitor, retried: true })).toBe('ignore');
  });
});

/**
 * The same tab, found again on 2026-10-30 — bigger (600 refused polls in 24 hours, two tabs at 23
 * and a half hours each, the whole window the logs cover). The 7 and 8 October fixes were both
 * correct and neither closed this door.
 *
 * The way in is ordinary: `localStorage` is shared between tabs, so signing out in ONE tab empties
 * the tokens for every other tab still mounted. Those tabs have no tokens, so they can never 401
 * their way to `exit`; `exitToLogin()` never runs, so `endSession()` never runs, so
 * `isSessionOver()` stays false and both 60-second pollers carry on against a dead session.
 *
 * `exit` would be wrong — nothing to clear, and the redirect would yank a tab somebody is reading.
 */
describe('no tokens on an APP page: stop asking, change nothing else', () => {
  const stranded = { hasAccessToken: false, hasRefreshToken: false };

  it('says stop rather than ignore — ignore is what let it run for a day', () => {
    expect(on(stranded)).toBe('stop');
    expect(on({ ...stranded, retried: true })).toBe('stop');
  });

  it('and stop, not exit — there is nothing to clear and nowhere to send them', () => {
    expect(on(stranded)).not.toBe('exit');
  });

  it('the public page is still untouched, so signing in again still works', () => {
    // `isSessionOver()` never goes back to false in a live page. Latching it on /login would leave
    // the pollers switched off for whoever signs in next without a full page load.
    expect(on({ ...stranded, onPublicPath: true })).toBe('ignore');
  });

  it('a bad password on a public page is still the password error, not a stop', () => {
    expect(on({ ...stranded, isAuthEndpoint: true, onPublicPath: true })).toBe('ignore');
    expect(on({ ...stranded, isAuthEndpoint: true })).toBe('ignore');
  });

  it('and this only applies to 401 — a 500 with no tokens is a server problem', () => {
    for (const status of [400, 403, 404, 500, 502]) {
      expect(on({ ...stranded, status })).toBe('ignore');
    }
  });

  it('having ANY token still goes down the old paths, untouched', () => {
    expect(on({ hasAccessToken: true, hasRefreshToken: true })).toBe('refresh');
    expect(on({ hasAccessToken: true, hasRefreshToken: false })).toBe('exit');
  });
});

describe('what was already right, and stays right (part 2)', () => {

  it('nothing but 401 is a session problem', () => {
    for (const status of [undefined, 0, 400, 403, 404, 500, 502]) {
      expect(on({ status })).toBe('ignore');
    }
  });
});

describe('the interceptor acts on the decision', () => {
  // A correct decision nothing calls changes nothing. These read client.ts with comment lines
  // stripped, because the file explains all of this in prose directly above the code and an
  // earlier guard in this repo passed by matching exactly such a comment.
  const CLIENT = readFileSync(
    join(__dirname, '..', '..', '..', 'web', 'src', 'api', 'client.ts'), 'utf8',
  ).split('\n').filter((l) => {
    const t = l.trimStart();
    return !t.startsWith('*') && !t.startsWith('/*') && !t.startsWith('//');
  }).join('\n');

  it('tells nextForFailure whether the page is public', () => {
    expect(CLIENT).toMatch(/onPublicPath: PUBLIC_PATHS\.includes\(window\.location\.pathname\)/);
  });

  it('ends the session on "stop", which is what stops the pollers', () => {
    expect(CLIENT).toMatch(/if \(next === 'stop'\) endSession\(\)/);
  });

  it('but does NOT redirect on "stop" — that would yank a tab somebody is reading', () => {
    expect(CLIENT).not.toMatch(/if \(next === 'stop'\)[^\n]*exitToLogin/);
  });

  it('"exit" still redirects, unchanged', () => {
    expect(CLIENT).toMatch(/if \(next === 'exit'\) exitToLogin\(\)/);
  });
});

describe('every combination is decided, none fall through', () => {
  it('no input returns something outside the four outcomes', () => {
    const bools = [true, false];
    for (const isAuthEndpoint of bools) {
      for (const retried of bools) {
        for (const hasAccessToken of bools) {
          for (const hasRefreshToken of bools) {
            for (const onPublicPath of bools) {
              const out = nextForFailure({ status: 401, isAuthEndpoint, retried, hasAccessToken, hasRefreshToken, onPublicPath });
              expect(['refresh', 'exit', 'ignore', 'stop']).toContain(out);
            }
          }
        }
      }
    }
  });

  it('only a tokenless app page can produce "stop"', () => {
    // The outcome that stops a poller must not be reachable by any other combination — a stray
    // `stop` would switch the bell off for somebody who is perfectly well signed in.
    const bools = [true, false];
    for (const isAuthEndpoint of bools) {
      for (const retried of bools) {
        for (const hasAccessToken of bools) {
          for (const hasRefreshToken of bools) {
            for (const onPublicPath of bools) {
              const out = nextForFailure({ status: 401, isAuthEndpoint, retried, hasAccessToken, hasRefreshToken, onPublicPath });
              if (out === 'stop') {
                expect({ hasAccessToken, hasRefreshToken, isAuthEndpoint, onPublicPath })
                  .toEqual({ hasAccessToken: false, hasRefreshToken: false, isAuthEndpoint: false, onPublicPath: false });
              }
            }
          }
        }
      }
    }
  });

  it('and a tokenless app page always produces it, whatever else is true', () => {
    for (const retried of [true, false]) {
      expect(nextForFailure({ status: 401, isAuthEndpoint: false, retried, hasAccessToken: false, hasRefreshToken: false, onPublicPath: false })).toBe('stop');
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
