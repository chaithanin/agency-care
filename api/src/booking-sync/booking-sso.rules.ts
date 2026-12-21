import { createPublicKey, createVerify } from 'crypto';

/**
 * Booking's sign-in ticket, checked here (Marketing Materials, phase P2) — pure rules.
 *
 * The ticket is made by Booking (server/lib/ssoTicket.ts there; this is the other half of the same
 * format): a compact JWT, ES256, signature as IEEE-P1363 r||s, living at most 120 seconds, used once.
 *
 *   header  { alg: "ES256", typ: "JWT", kid }
 *   payload { iss: "booking.chaithanin.com", aud: "agency-care", sub: <Booking username>,
 *             agc: <Agency.code>, jti: <one-use id>, iat, exp }
 *
 * Nothing in the header selects a key or an algorithm: the key is the one this server was given, and
 * `alg` must be exactly ES256 (so `none`, HS256 with the public key as secret, and the like are refused).
 * One-use is not decided here — it needs the database (booking_sso_jti); see BookingSsoService.
 */

export const SSO_ISSUER = 'booking.chaithanin.com';
export const SSO_AUDIENCE = 'agency-care';
export const SSO_MAX_LIFETIME_SEC = 120;
/** How long a used ticket id is kept: past its own expiry plus the clock skew, a replay is refused by `exp` anyway. */
export const JTI_KEEP_AFTER_EXPIRY_SEC = 3600;

export interface SsoClaims { iss: string; aud: string; sub: string; agc: string; jti: string; iat: number; exp: number }
export type SsoVerdict = { ok: true; claims: SsoClaims } | { ok: false; reason: string };

export function verifySsoTicket(
  ticket: unknown,
  publicKeyPem: string,
  o: { now?: number; expectedKid?: string | null; skewSec?: number } = {},
): SsoVerdict {
  if (typeof ticket !== 'string') return { ok: false, reason: 'malformed' };
  const parts = ticket.split('.');
  if (parts.length !== 3 || parts.some((p) => !p)) return { ok: false, reason: 'malformed' };
  const [h, p, s] = parts;
  let header: { alg?: string; kid?: string };
  let claims: SsoClaims;
  try {
    header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8'));
    claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
  } catch { return { ok: false, reason: 'malformed' }; }
  if (!header || typeof header !== 'object' || !claims || typeof claims !== 'object') return { ok: false, reason: 'malformed' };
  if (header.alg !== 'ES256') return { ok: false, reason: 'alg' };
  if (o.expectedKid && header.kid !== o.expectedKid) return { ok: false, reason: 'kid' };
  try {
    const sig = Buffer.from(s, 'base64url');
    if (sig.length !== 64) return { ok: false, reason: 'signature' };
    const good = createVerify('SHA256').update(`${h}.${p}`).verify({ key: createPublicKey(publicKeyPem), dsaEncoding: 'ieee-p1363' }, sig);
    if (!good) return { ok: false, reason: 'signature' };
  } catch { return { ok: false, reason: 'signature' }; }

  const now = Math.floor((o.now ?? Date.now()) / 1000);
  const skew = o.skewSec ?? 5;
  if (claims.iss !== SSO_ISSUER) return { ok: false, reason: 'issuer' };
  if (claims.aud !== SSO_AUDIENCE) return { ok: false, reason: 'audience' };
  const text = (v: unknown) => typeof v === 'string' && v.trim().length > 0 && v.length <= 200;
  if (!text(claims.sub) || !text(claims.agc) || !text(claims.jti)) return { ok: false, reason: 'claims' };
  if (!Number.isFinite(claims.exp) || !Number.isFinite(claims.iat)) return { ok: false, reason: 'claims' };
  if (claims.exp - claims.iat > SSO_MAX_LIFETIME_SEC) return { ok: false, reason: 'lifetime' };
  if (now > claims.exp + skew) return { ok: false, reason: 'expired' };
  if (claims.iat > now + skew) return { ok: false, reason: 'not-yet-valid' };
  return { ok: true, claims };
}

export interface SsoVerifyConfig { publicKeyPem: string; expectedKid: string | null }

/** Off unless the public key is set. `\n` written as two characters is turned back into a newline (env/secret friendly). */
export function ssoVerifyConfig(env: Record<string, string | undefined> = process.env): SsoVerifyConfig | null {
  const pem = String(env.BOOKING_SSO_PUBLIC_KEY ?? '').replace(/\\n/g, '\n').trim();
  if (!pem) return null;
  try { createPublicKey(pem); } catch { return null; }
  return { publicKeyPem: pem, expectedKid: String(env.BOOKING_SSO_KEY_ID ?? '').trim() || null };
}

export const portalEnabled = (env: Record<string, string | undefined> = process.env): boolean =>
  ['1', 'true', 'yes'].includes(String(env.AGENCY_PORTAL_ENABLED ?? '').toLowerCase());

export const syncEnabled = (env: Record<string, string | undefined> = process.env): boolean =>
  ['1', 'true', 'yes'].includes(String(env.BOOKING_SYNC_ENABLED ?? '').toLowerCase());

/** The agency code on the account here must be the one Booking put in the ticket (ignoring case and spaces). */
export const sameAgencyCode = (a: string | null | undefined, b: string | null | undefined): boolean =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
