import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * A background poller must not ask when it has no token to send.
 *
 * `isSessionOver()` alone is not enough, and the reason is written into `sessionExpiry.ts`: when a
 * tab's tokens are cleared by a sign-out in ANOTHER tab (localStorage is shared) and that tab is
 * showing a public path, `nextForFailure` returns `ignore` on purpose — so that the pollers are not
 * latched off for whoever signs in next — which means the session is never declared over and a
 * 60-second interval has nothing to stop it.
 *
 * ── The part worth keeping: this is NOT what the logs were showing ───────────
 *
 * The same symptom has been fixed three times (7, 8 and 30 October). On 31 October the logs showed
 * 1,699 refused notification polls over seven days, still arriving after that morning's deploys,
 * and a fourth fix would have been wrong: the gaps were 103 of 0s (both pollers on one tick) and 11
 * of exactly 900s (JWT_ACCESS_TTL=15m), with 214 of 214 refreshes returning 201 the same day.
 * Ordinary expiry, working correctly.
 *
 * So the guard below is cheap insurance for a case the measurement did NOT find, and the
 * discriminator is recorded in sessionState.ts so the fifth investigation is a query and not a
 * rewrite. A poll with no credentials can only be refused — that is true whatever the logs say.
 */

const web = (...p: string[]) => join(__dirname, '..', '..', '..', 'web', 'src', ...p);
const read = (...p: string[]) => readFileSync(web(...p), 'utf8');

/** Comments stripped: these files explain the history at length, and a guard must not match prose. */
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

const POLLERS: [string, string[]][] = [
  ['NotificationCenter', ['components', 'NotificationCenter.tsx']],
  ['PushBanner', ['components', 'PushBanner.tsx']],
];

describe('the credential precondition', () => {
  it('client.ts offers it, reading the access token and nothing else', () => {
    const c = code(read('api', 'client.ts'));
    expect(c).toMatch(/export function hasCredentials\(\): boolean \{\s*return !!tokenStore\.access;\s*\}/);
  });

  it.each(POLLERS)('%s checks it before polling', (_name, path) => {
    const c = code(read(...path));
    expect(c).toMatch(/hasCredentials/);
    // both halves, in one condition: the session being over AND having nothing to send
    expect(c).toMatch(/if \(isSessionOver\(\) \|\| !hasCredentials\(\)\) return;/);
  });

  it.each(POLLERS)('%s imports it rather than reading localStorage itself', (_name, path) => {
    const c = code(read(...path));
    expect(c).toMatch(/import \{[^}]*hasCredentials[^}]*\} from '\.\.\/api\/client'/);
    // a second place that knows the storage key is a second place to change
    expect(c).not.toMatch(/localStorage\.getItem\(\s*['"]agency_access_token/);
  });
});

describe('it does not skip a poll merely because the token is old', () => {
  it('hasCredentials does not look at expiry', () => {
    // An expired token is refreshed by the interceptor and the request succeeds. Skipping there
    // would stop the bell updating in the background to save a log line — the 31 Oct measurement
    // showed every one of those 401s was followed by a successful refresh.
    const c = code(read('api', 'client.ts'));
    const fn = /export function hasCredentials\(\)[\s\S]*?\n\}/.exec(c)?.[0] ?? '';
    // Word boundaries: a bare /exp/ matched the `export` in its own signature.
    expect(fn).not.toMatch(/\bexp\b|expires|decode|atob|Date\.now/);
  });
});

describe('the discriminator is written down where the next person will look', () => {
  const state = read('api', 'sessionState.ts');

  it('sessionState.ts records how to tell expiry from a zombie tab', () => {
    // Three fixes have started from "the logs are full of refused polls". The fourth look found
    // nothing to fix, and that finding is worth more than the fix would have been.
    expect(state).toMatch(/900/);
    expect(state).toMatch(/JWT_ACCESS_TTL/);
    expect(state).toMatch(/SUSTAINED 60s/);
    expect(state).toMatch(/refresh is succeeding|refresh returned 201|refresh/i);
  });

  it('and it names the measurement rather than asserting a conclusion', () => {
    expect(state).toMatch(/1,699/);
    expect(state).toMatch(/214 of 214/);
  });
});
