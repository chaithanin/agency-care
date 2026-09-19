/**
 * The webhook signature scheme shared with CTN Booking.
 *
 * Both systems sign the same way — HMAC-SHA256 over `{timestamp}.{rawBody}` with
 * a shared secret — so the one secret verifies CTN's inbound deliveries here and
 * signs ours to them. The timestamp is inside the signed material and checked on
 * receipt, so a captured request cannot be replayed later.
 *
 * This mirrors, byte for byte, CTN's server/services/agencyCareToken.ts. It is
 * duplicated rather than shared because the two systems are separate
 * deployments; the contract, not the code, is what is common. Keep them in step.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

/** Header names both sides use. */
export const SIGNATURE_HEADER = 'x-agencycare-signature';
export const TIMESTAMP_HEADER = 'x-agencycare-timestamp';
export const EVENT_ID_HEADER = 'x-agencycare-event-id';

/** Signs an outbound body. Returns the header values to send with it. */
export const signBody = (
  secret: string,
  body: string,
  now: number = Date.now(),
): { signature: string; timestamp: string } => {
  const timestamp = Math.floor(now / 1000).toString();
  const signature = createHmac('sha256', secret)
    .update(`${timestamp}.${body}`)
    .digest('hex');
  return { signature: `sha256=${signature}`, timestamp };
};

/**
 * Verifies an inbound body against its signature and timestamp headers.
 *
 * Constant-time comparison, and the timestamp must be within the tolerance so a
 * replay outside the window is refused even with a valid signature.
 */
export const verifyBody = (input: {
  secret: string;
  rawBody: string;
  signatureHeader: string;
  timestampHeader: string;
  toleranceSec?: number;
  now?: number;
}): { ok: true } | { ok: false; reason: string } => {
  const now = input.now ?? Date.now();
  const tolerance = (input.toleranceSec ?? 300) * 1000;

  const timestamp = Number(input.timestampHeader);
  if (!Number.isFinite(timestamp)) return { ok: false, reason: 'missing or invalid timestamp' };
  if (Math.abs(now - timestamp * 1000) > tolerance) {
    return { ok: false, reason: 'timestamp outside the accepted window' };
  }

  const expected = createHmac('sha256', input.secret)
    .update(`${timestamp}.${input.rawBody}`)
    .digest('hex');

  const provided = (input.signatureHeader || '').replace(/^sha256=/, '');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, reason: 'signature does not verify' };
  }
  return { ok: true };
};
