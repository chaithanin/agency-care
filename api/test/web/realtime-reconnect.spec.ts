import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { needsRefresh, retryDelay, tokenExpiry } from '../../../web/src/realtime/reconnect';

/**
 * The live connection keeps working past the first quarter of an hour (2026-12-13).
 *
 * Reported as Employee Chat "not working": everybody showed Offline, and new messages did not appear
 * until the page was reloaded. The production logs showed why: a connection held 301 s (Cloud Run
 * closes it every 5 minutes), reconnected, and from the third or fourth time on lasted 0.15 s and was
 * never tried again. The connection kept the access token it was opened with - a 15-minute token - so
 * once that ran out the server refused it, and socket.io does not retry after the SERVER closes.
 *
 * What this proves:
 *  - a token's expiry is read from the token, and one about to run out is renewed before connecting;
 *  - an unreadable token is sent as it is rather than blocking the connection;
 *  - a refusal is retried with a renewed token, a few times with growing waits, then left alone;
 *  - the connection asks for the newest token on every attempt, and the page reloads after a gap.
 */

const b64url = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const tokenWith = (payload: object) => `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(payload)}.signature`;

describe("a token's expiry", () => {
  it('is read from its payload', () => {
    expect(tokenExpiry(tokenWith({ sub: 'u1', exp: 1_797_000_000 }))).toBe(1_797_000_000);
  });

  it('NEGATIVE - nothing readable gives null, never an error', () => {
    expect(tokenExpiry(null)).toBeNull();
    expect(tokenExpiry('')).toBeNull();
    expect(tokenExpiry('not-a-jwt')).toBeNull();
    expect(tokenExpiry('a.%%%.c')).toBeNull();
    expect(tokenExpiry(tokenWith({ sub: 'u1' }))).toBeNull();
    expect(tokenExpiry(tokenWith({ exp: 'soon' }))).toBeNull();
  });
});

describe('renewing before connecting', () => {
  const now = 1_797_000_000_000;

  it('renews a token that runs out within a minute, or already has', () => {
    expect(needsRefresh(tokenWith({ exp: now / 1000 + 30 }), now)).toBe(true);
    expect(needsRefresh(tokenWith({ exp: now / 1000 - 600 }), now)).toBe(true);
  });

  it('NEGATIVE - keeps a token with time left, and sends an unreadable one as it is', () => {
    expect(needsRefresh(tokenWith({ exp: now / 1000 + 600 }), now)).toBe(false);
    expect(needsRefresh('not-a-jwt', now)).toBe(false);
    expect(needsRefresh(null, now)).toBe(false);
  });
});

describe('after the server refuses', () => {
  it('tries again after 1, 2, 4, 8 and 16 seconds', () => {
    expect([1, 2, 3, 4, 5].map(retryDelay)).toEqual([1000, 2000, 4000, 8000, 16000]);
  });

  it('NEGATIVE - then stops, and never waits on a count that makes no sense', () => {
    expect(retryDelay(6)).toBeNull();
    expect(retryDelay(0)).toBeNull();
    expect(retryDelay(-1)).toBeNull();
  });
});

describe('the connection', () => {
  const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
  const rt = WEB('realtime', 'realtime.ts');
  const client = WEB('api', 'client.ts');

  it('asks for the newest token on every attempt, not the one it was opened with', () => {
    expect(rt).toMatch(/auth: \(cb\) => \{ void freshToken\(\)\.then\(\(token\) => cb\(\{ token \}\)\); \}/);
    expect(rt).not.toMatch(/auth: \{ token \}/);
  });

  it('renews and tries again when the server closed it, and only then', () => {
    expect(rt).toMatch(/if \(reason !== 'io server disconnect' \|\| socket !== s \|\| !tokenStore\.refresh\) return;/);
    expect(rt).toMatch(/refreshAccessToken\(\)\.catch\(\(\) => null\)\.finally\(\(\) => \{\s+if \(socket === s && !s\.connected\) s\.connect\(\);/);
  });

  it('tells the pages it is back, so they read what they missed', () => {
    expect(rt).toMatch(/if \(everConnected\) dispatch\('@realtime:reconnected', null\);/);
    expect(WEB('pages', 'ChatPage.tsx')).toMatch(/useRealtime\('@realtime:reconnected', \(\) => \{\s+void loadConversations\(\); void loadMessages\(\);/);
  });

  it('shares one renewal with the HTTP client, so the two never race', () => {
    expect(client).toMatch(/export function refreshAccessToken\(\): Promise<string> \{\s+if \(!refreshing\) \{/);
    expect(client).toMatch(/const newToken = await refreshAccessToken\(\);/);
    expect(client.match(/\/auth\/refresh`, \{ refreshToken/g)).toHaveLength(1);
  });
});
