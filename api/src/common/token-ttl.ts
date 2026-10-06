/**
 * Turning a configured token lifetime into a number of seconds (#2/#7, 2026-10-06).
 *
 * `jsonwebtoken` accepts `expiresIn` as either a number of SECONDS or a duration string that the
 * `ms` package understands. The code used to pass the configured string straight through, cast as
 * `as unknown as number` so the build would pass whether or not `@types/jsonwebtoken` resolved.
 * That cast was a lie about the type, and it hid a real failure: an unparseable TTL is not caught
 * anywhere, so `JWT_ACCESS_TTL="15 minutes"` or an accidentally empty value throws inside
 * jsonwebtoken at sign time — which means **nobody can log in**, discovered by users rather than by
 * a deploy check.
 *
 * Converting to seconds here removes both problems. The value handed to jsonwebtoken is a plain
 * number, which needs no cast and is unambiguous, and anything unparseable falls back to the
 * documented default instead of breaking sign-in.
 *
 * ONE INPUT CHANGES MEANING, deliberately. A bare number in the env, `JWT_ACCESS_TTL=120`, used to
 * be passed as the STRING "120", which `ms` reads as 120 MILLISECONDS — a token that has expired
 * before the response reaches the browser. It is now read as 120 seconds. Nobody can have wanted
 * the old behaviour, and production uses "15m"/"7d", so nothing real changes.
 */

const UNIT_SECONDS: Record<string, number> = {
  s: 1,
  m: 60,
  h: 3600,
  d: 86_400,
  w: 604_800,
  y: 31_557_600, // 365.25 days, the same as `ms`
};

/** A year is the longest unit `ms` supports; anything beyond this is a typo, not an intention. */
const MAX_SECONDS = 10 * UNIT_SECONDS.y;

/**
 * Parse a duration into whole seconds, or return null when it is not a duration.
 *
 * Accepts what is actually used and documented: a bare number of seconds, or a number with one of
 * the `ms` units (`30s`, `15m`, `2h`, `7d`, `1w`, `1y`), with optional spaces and any case. A
 * fractional value is allowed and rounded, because `0.5h` is a reasonable thing to write.
 */
export function parseTtlSeconds(value: string | number | undefined | null): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 && value <= MAX_SECONDS ? Math.round(value) : null;
  }
  const text = value.trim().toLowerCase();
  if (!text) return null;

  const m = /^(\d+(?:\.\d+)?)\s*(s|m|h|d|w|y)?$/.exec(text);
  if (!m) return null;

  const amount = Number(m[1]);
  if (!Number.isFinite(amount) || amount <= 0) return null;

  // No unit means seconds. This is the one case whose meaning differs from the old string path.
  const seconds = amount * (m[2] ? UNIT_SECONDS[m[2]] : 1);
  if (seconds <= 0 || seconds > MAX_SECONDS) return null;
  return Math.round(seconds);
}

/**
 * The TTL to use, with the default applied when the configured value is unusable.
 *
 * `onInvalid` is called for anything rejected so the problem is visible in the logs rather than
 * silently papered over — a deployment running on the fallback TTL should say so.
 */
export function ttlSecondsOr(
  value: string | number | undefined | null,
  fallback: string,
  onInvalid?: (raw: string | number | null | undefined, usedSeconds: number) => void,
): number {
  const parsed = parseTtlSeconds(value);
  if (parsed !== null) return parsed;
  const def = parseTtlSeconds(fallback);
  // The fallbacks are literals in this repo, so this cannot be null in practice; 900s keeps the
  // function total rather than asserting.
  const used = def ?? 900;
  // Only worth a warning when something WAS configured. An unset variable using its default is
  // normal and would be noise on every boot.
  if (value !== null && value !== undefined && String(value).trim() !== '') onInvalid?.(value, used);
  return used;
}
