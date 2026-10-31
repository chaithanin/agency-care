import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  endSession, isSessionOver, onSessionOver, resetSessionState,
} from '../../../web/src/api/sessionState';

/**
 * The tab that kept asking for seven hours after it was signed out (2026-10-08).
 *
 * Measured, not reported. Production logs, one client:
 *
 *     422 refused calls over 422 minutes, at a 1.0-minute gap
 *
 * on `agency-care-01010-tuc` — the revision live at the time, and already carrying the previous fix
 * for this (#84). Both notification pollers refused in equal pairs (71/69, 22/22, 21/21, 16/16),
 * and the referer moved across `/agency-matrix`, `/plans`, `/my-day`, `/customers`, `/deals`,
 * `/payments`: somebody using the app normally while every notification call was refused, never
 * landing on the login page.
 *
 * #84's decision table was not the problem and is untouched here. The hole was that
 * `window.location.href = '/login'` was the ONLY thing that stopped the two
 * `setInterval(…, 60000)` pollers — by unloading the page. Three facts make that a loop:
 *
 *   1. this app registers `beforeunload` guards (`useUnsavedGuard`, the promotion form), so the
 *      navigation can be held;
 *   2. `sessionExpiredRedirected` latches, so nothing tries again;
 *   3. the tokens are cleared first, so every later 401 reads as "never signed in" → `ignore`,
 *      which is right for a visitor on a public page and exactly wrong here.
 *
 * So the fix does not change any decision or permission. It makes "the session is over" a fact the
 * pollers can see, declared BEFORE the redirect is attempted, so they stop whether or not the
 * browser ever leaves the page.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

beforeEach(() => resetSessionState());

describe('the signal', () => {
  it('starts alive', () => {
    expect(isSessionOver()).toBe(false);
  });

  it('ending it is visible immediately', () => {
    endSession();
    expect(isSessionOver()).toBe(true);
  });

  it('tells every subscriber, once', () => {
    const calls: string[] = [];
    onSessionOver(() => calls.push('a'));
    onSessionOver(() => calls.push('b'));
    endSession();
    endSession(); // the interceptor reaches this from several failures at once
    expect(calls).toEqual(['a', 'b']);
  });

  it('a subscriber added after the end is told at once, not left waiting forever', () => {
    endSession();
    const calls: string[] = [];
    onSessionOver(() => calls.push('late'));
    expect(calls).toEqual(['late']);
  });

  it('unsubscribing stops it being told', () => {
    const calls: string[] = [];
    const off = onSessionOver(() => calls.push('x'));
    off();
    endSession();
    expect(calls).toEqual([]);
  });

  it('one broken subscriber does not stop the rest shutting down', () => {
    // A listener that throws would otherwise leave the other poller running, which is the exact
    // failure this whole change exists to end.
    const calls: string[] = [];
    onSessionOver(() => { throw new Error('boom'); });
    onSessionOver(() => calls.push('still ran'));
    expect(() => endSession()).not.toThrow();
    expect(calls).toEqual(['still ran']);
  });

  it('a subscriber that unsubscribes while being notified does not disturb the others', () => {
    const calls: string[] = [];
    let off2 = () => {};
    onSessionOver(() => { calls.push('first'); off2(); });
    off2 = onSessionOver(() => calls.push('second'));
    endSession();
    expect(calls).toContain('first');
  });
});

describe('the interceptor ends the session before it tries to leave the page', () => {
  const SRC = WEB('api', 'client.ts');
  const exit = /function exitToLogin\(\)[\s\S]*?\n}/.exec(SRC)?.[0] ?? '';

  it('captured the function', () => {
    expect(exit).toContain('window.location.href');
  });

  it('the public-path check is first — there is no session to end on the login page', () => {
    const publicAt = exit.indexOf('PUBLIC_PATHS');
    const endAt = exit.indexOf('endSession()');
    expect(publicAt).toBeGreaterThan(-1);
    expect(endAt).toBeGreaterThan(publicAt);
  });

  it('endSession comes BEFORE the redirect-once latch and the navigation', () => {
    // This ordering IS the fix: a held navigation must still stop the pollers.
    const endAt = exit.indexOf('endSession()');
    const latchAt = exit.indexOf('if (sessionExpiredRedirected) return;');
    const navAt = exit.indexOf('window.location.href');
    expect(endAt).toBeLessThan(latchAt);
    expect(endAt).toBeLessThan(navAt);
  });

  it('the decision table still owns what a 401 means, and stays pure', () => {
    // #84's rules decide; client.ts only reacts to the answer. That separation is the point, and
    // it still holds — sessionExpiry.ts must not reach for sessionState itself.
    const decision = WEB('api', 'sessionExpiry.ts');
    expect(decision).not.toContain('sessionState');
    expect(decision).toMatch(/export function nextForFailure\(a: Attempt\): Next/);
  });

  it('a tokenless app page is no longer ignored', () => {
    /**
     * This used to assert the opposite, pinning the literal line
     *
     *     if (!a.hasAccessToken && !a.hasRefreshToken) return 'ignore';
     *
     * as "untouched" — a scope guard for the 8 October change, which was right at the time. That
     * line turned out to BE the remaining hole: on 30 October production was carrying 600 refused
     * notification polls a day, two tabs at 23 and a half hours each, all of them tokenless tabs
     * left mounted after a sign-out in another tab. So the guard is restated as the rule it was
     * really protecting — client.ts does not make this decision — rather than as the answer.
     */
    const decision = WEB('api', 'sessionExpiry.ts');
    expect(decision).toContain("if (!a.hasAccessToken && !a.hasRefreshToken) return a.onPublicPath ? 'ignore' : 'stop';");
  });
});

describe('both pollers stop, and neither asks again', () => {
  const pollers: [string, string[]][] = [
    ['NotificationCenter (unread-count)', ['components', 'NotificationCenter.tsx']],
    ['PushBanner (notifications/my)', ['components', 'PushBanner.tsx']],
  ];

  it.each(pollers)('%s clears its interval when the session ends', (_name, parts) => {
    const src = WEB(...parts);
    expect(src).toMatch(/onSessionOver\(\(\) => clearInterval\(\w+\)\)/);
  });

  it.each(pollers)('%s also skips a tick already in flight', (_name, parts) => {
    // clearInterval stops future ticks; this stops the one that fires in the same moment.
    //
    // Asserted as an early return that CONSULTS isSessionOver, not as an exact line. The exact
    // line was `if (isSessionOver()) return;` and it failed the moment a second condition was
    // added beside it (`|| !hasCredentials()`, 31 Oct) — a correct change. What matters is that
    // the guard is there and returns, not how many reasons it has.
    // Bounded `.` and not `[^)]`: the other conditions in the guard contain their own parentheses.
    expect(WEB(...parts)).toMatch(/if \(.{0,80}?isSessionOver\(\).{0,80}?\) return;/);
  });

  it.each(pollers)('%s unsubscribes on unmount, so nothing is left holding it', (_name, parts) => {
    expect(WEB(...parts)).toContain('unsubSession()');
  });

  it('both still poll on the same 60-second rhythm — the cadence was never the bug', () => {
    for (const [, parts] of pollers) {
      expect(WEB(...parts)).toContain('60000');
    }
  });
});
