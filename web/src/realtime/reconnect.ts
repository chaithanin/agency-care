/**
 * The rules the live connection reconnects by (2026-12-13). Pure, so they can be tested without a
 * browser or a socket; realtime.ts does the connecting.
 */

/** When the token runs out (seconds since 1970), read from its own payload; null when it cannot be read. */
export function tokenExpiry(token: string | null | undefined): number | null {
  try {
    const part = String(token ?? '').split('.')[1];
    if (!part) return null;
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, '=')));
    return typeof payload?.exp === 'number' ? payload.exp : null;
  } catch {
    return null;
  }
}

/** Whether a token runs out within `marginMs`. A token whose expiry cannot be read is sent as it is. */
export function needsRefresh(token: string | null | undefined, nowMs: number, marginMs = 60_000): boolean {
  const exp = tokenExpiry(token);
  return exp !== null && exp * 1000 - nowMs < marginMs;
}

/**
 * How long to wait before trying again after the server refused the connection for the n-th time in
 * a row (1, 2, 4, 8, 16 s), and null once it is time to stop: a server that refuses a token it has
 * just been handed fresh will not change its mind on the sixth try.
 */
export function retryDelay(refusals: number): number | null {
  if (refusals < 1 || refusals > 5) return null;
  return 1000 * 2 ** (refusals - 1);
}
