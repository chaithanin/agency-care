import 'reflect-metadata';
import { parseTtlSeconds, ttlSecondsOr } from '../../src/common/token-ttl';
import { AuthService } from '../../src/auth/auth.service';

/**
 * Token lifetimes, parsed rather than cast (#2/#7, 2026-10-06).
 *
 * The old code passed the configured TTL string to jsonwebtoken cast as `as unknown as number`.
 * The cast kept the build green and hid the failure that matters: an unparseable value throws
 * inside jsonwebtoken at sign time, which means **nobody can log in**, and nothing catches it
 * before a user does. These tests pin what is accepted, what is rejected, and that a rejection
 * falls back rather than breaking sign-in.
 */

describe('what counts as a token lifetime', () => {
  it('reads the units in use and documented', () => {
    expect(parseTtlSeconds('15m')).toBe(900);
    expect(parseTtlSeconds('7d')).toBe(604_800);
    expect(parseTtlSeconds('2h')).toBe(7200);
    expect(parseTtlSeconds('30s')).toBe(30);
    expect(parseTtlSeconds('1w')).toBe(604_800);
  });

  it('matches how `ms` counts a year, so a migration from the string path changes nothing', () => {
    expect(parseTtlSeconds('1y')).toBe(31_557_600);
  });

  it('tolerates spacing and case, because env files are typed by hand', () => {
    expect(parseTtlSeconds(' 15M ')).toBe(900);
    expect(parseTtlSeconds('15 m')).toBe(900);
  });

  it('allows a fraction, since 0.5h is a reasonable thing to write', () => {
    expect(parseTtlSeconds('0.5h')).toBe(1800);
    expect(parseTtlSeconds('1.5d')).toBe(129_600);
  });

  it('reads a bare number as SECONDS — the one meaning that changed, deliberately', () => {
    // The old string path handed "120" to `ms`, which reads it as 120 MILLISECONDS: a token that
    // has expired before the response reaches the browser. Nobody can have wanted that.
    expect(parseTtlSeconds('120')).toBe(120);
    expect(parseTtlSeconds(120)).toBe(120);
  });

  it('rejects what jsonwebtoken would have thrown on', () => {
    expect(parseTtlSeconds('15 minutes')).toBeNull();
    expect(parseTtlSeconds('fifteen')).toBeNull();
    expect(parseTtlSeconds('15x')).toBeNull();
    expect(parseTtlSeconds('')).toBeNull();
    expect(parseTtlSeconds('   ')).toBeNull();
    expect(parseTtlSeconds(undefined)).toBeNull();
    expect(parseTtlSeconds(null)).toBeNull();
  });

  it('rejects zero and negative values, which would mean an unusable token', () => {
    expect(parseTtlSeconds('0')).toBeNull();
    expect(parseTtlSeconds('0m')).toBeNull();
    expect(parseTtlSeconds('-5m')).toBeNull();
    expect(parseTtlSeconds(-1)).toBeNull();
  });

  it('rejects an absurd value as a typo rather than an intention', () => {
    // Ten years is the ceiling. A refresh token good for a century is a mistake, not a policy.
    expect(parseTtlSeconds('100y')).toBeNull();
    expect(parseTtlSeconds('9y')).not.toBeNull();
  });

  it('rejects a non-finite number', () => {
    expect(parseTtlSeconds(Number.NaN)).toBeNull();
    expect(parseTtlSeconds(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe('falling back instead of breaking sign-in', () => {
  it('uses the configured value when it is readable', () => {
    expect(ttlSecondsOr('30m', '15m')).toBe(1800);
  });

  it('uses the default when nothing is configured', () => {
    expect(ttlSecondsOr(undefined, '15m')).toBe(900);
    expect(ttlSecondsOr('', '7d')).toBe(604_800);
  });

  it('uses the default when the configured value is unreadable', () => {
    // This is the case that used to take logins down.
    expect(ttlSecondsOr('15 minutes', '15m')).toBe(900);
  });

  it('warns when something WAS configured and could not be used', () => {
    const seen: { raw: unknown; used: number }[] = [];
    ttlSecondsOr('15 minutes', '15m', (raw, used) => seen.push({ raw, used }));
    expect(seen).toEqual([{ raw: '15 minutes', used: 900 }]);
  });

  it('stays quiet when the variable is simply unset', () => {
    // An unset variable using its default is normal, and a warning on every boot is noise that
    // trains people to ignore the log.
    const seen: unknown[] = [];
    ttlSecondsOr(undefined, '15m', (raw) => seen.push(raw));
    ttlSecondsOr('', '15m', (raw) => seen.push(raw));
    ttlSecondsOr('   ', '15m', (raw) => seen.push(raw));
    expect(seen).toEqual([]);
  });

  it('always returns a usable number, even if a default were wrong', () => {
    // Keeps the function total: a caller can never be handed null and sign a token with it.
    expect(ttlSecondsOr('nonsense', 'also nonsense')).toBe(900);
  });
});

describe('the values this deployment actually uses', () => {
  it('15m and 7d, from deploy.ps1 and .env.example, parse to the documented numbers', () => {
    // SECURITY.md and the integration docs both state 15 minutes and 7 days. If either of these
    // ever stops matching, the documentation is wrong and this test says so.
    expect(parseTtlSeconds('15m')).toBe(15 * 60);
    expect(parseTtlSeconds('7d')).toBe(7 * 24 * 60 * 60);
  });
});

/**
 * And the service really uses it.
 *
 * The parser passing proves only the parser. What matters is that `issueTokens` hands jsonwebtoken
 * a NUMBER — the whole point of the change — and that a bad TTL produces a working token on the
 * fallback rather than an exception. So the real method is called with a fake signer and a fake
 * config, and what it passed is read back off the fake.
 */
describe('issueTokens passes seconds to the signer', () => {
  const build = (env: Record<string, string | undefined>) => {
    const calls: { payload: unknown; opts: { secret?: string; expiresIn?: unknown } }[] = [];
    const jwt = {
      signAsync: async (payload: unknown, opts: { secret?: string; expiresIn?: unknown }) => {
        calls.push({ payload, opts });
        return 'signed';
      },
    };
    const config = { get: (key: string, def?: string) => env[key] ?? def };
    const svc = new AuthService({} as never, jwt as never, config as never, {} as never);
    return { svc, calls };
  };

  it('converts the configured durations to numbers of seconds', async () => {
    const { svc, calls } = build({ JWT_ACCESS_TTL: '15m', JWT_REFRESH_TTL: '7d' });
    await (svc as unknown as { issueTokens: (p: unknown) => Promise<unknown> })
      .issueTokens({ sub: 'u1' });
    expect(calls).toHaveLength(2);
    expect(calls[0].opts.expiresIn).toBe(900);
    expect(calls[1].opts.expiresIn).toBe(604_800);
    // A number, not a string — the lie the old cast told.
    expect(typeof calls[0].opts.expiresIn).toBe('number');
  });

  it('still issues tokens when the TTL is misconfigured', async () => {
    // Previously this threw inside jsonwebtoken and nobody could log in.
    const { svc, calls } = build({ JWT_ACCESS_TTL: '15 minutes', JWT_REFRESH_TTL: 'a week' });
    const out = await (svc as unknown as { issueTokens: (p: unknown) => Promise<{ accessToken: string; refreshToken: string }> })
      .issueTokens({ sub: 'u1' });
    expect(out.accessToken).toBe('signed');
    expect(out.refreshToken).toBe('signed');
    expect(calls[0].opts.expiresIn).toBe(900);
    expect(calls[1].opts.expiresIn).toBe(604_800);
  });

  it('uses the defaults when nothing is configured', async () => {
    const { svc, calls } = build({});
    await (svc as unknown as { issueTokens: (p: unknown) => Promise<unknown> })
      .issueTokens({ sub: 'u1' });
    expect(calls[0].opts.expiresIn).toBe(900);
    expect(calls[1].opts.expiresIn).toBe(604_800);
  });

  it('signs the access and refresh tokens with DIFFERENT secrets', () => {
    // Not the subject of this change, but it is read off the same call and is worth holding: one
    // secret for both would let a refresh token be presented as an access token.
    return (async () => {
      const { svc, calls } = build({ JWT_ACCESS_SECRET: 'a', JWT_REFRESH_SECRET: 'b' });
      await (svc as unknown as { issueTokens: (p: unknown) => Promise<unknown> })
        .issueTokens({ sub: 'u1' });
      expect(calls[0].opts.secret).toBe('a');
      expect(calls[1].opts.secret).toBe('b');
      expect(calls[0].opts.secret).not.toBe(calls[1].opts.secret);
    })();
  });
});
