import { createHmac, timingSafeEqual } from 'crypto';

/**
 * respond.io's webhooks (developers.respond.io, read 2026-12-08). Each request carries
 * `X-Webhook-Signature`: the base64 HMAC-SHA256 of the body, made with the signing key shown when the
 * webhook is added. respond.io allows one event per webhook, and each webhook has its own key, so
 * RESPONDIO_WEBHOOK_KEYS holds one or more, separated by commas. No I/O here.
 */
export function signingKeys(env: Record<string, string | undefined> = process.env): string[] {
  return (env.RESPONDIO_WEBHOOK_KEYS ?? '').split(',').map((k) => k.trim()).filter(Boolean);
}

/**
 * Signed with one of our keys? No key, no body or no signature is a refusal: an open address would let
 * anybody write customers' messages. The exact bytes come first; the documented sample signs the body
 * parsed and written again, which differs when the sender used spaces or escapes.
 */
export function webhookSigned(raw: Buffer | undefined, body: unknown, header: unknown, keys: string[]): boolean {
  if (typeof header !== 'string' || !header.trim() || !raw?.length) return false;
  const got = Buffer.from(header.trim(), 'utf8');
  const texts = [raw, Buffer.from(JSON.stringify(body ?? null), 'utf8')];
  let ok = false;
  // every key and form is tried, so the time taken says nothing about which one was close
  for (const key of keys) {
    for (const text of texts) {
      const want = Buffer.from(createHmac('sha256', key).update(text).digest('base64'), 'utf8');
      if (want.length === got.length && timingSafeEqual(want, got)) ok = true;
    }
  }
  return ok;
}

export interface RespondIoEvent { contact: any; message?: any; channel?: any }

/**
 * The part of an event that is kept; null for an event that says nothing about a contact. `sender` is
 * beside the message in an event and inside it in the message list: it is put inside, so one rule
 * reads who answered.
 */
export function readEvent(body: unknown): RespondIoEvent | null {
  const b = body as { event_type?: unknown; contact?: any; message?: any; sender?: unknown; channel?: any; lifecycle?: unknown } | null;
  if (!b || typeof b !== 'object' || !b.contact || typeof b.contact !== 'object') return null;
  const type = String(b.event_type ?? '');
  const contact = type === 'contact.lifecycle.updated' && b.lifecycle !== undefined && b.contact.lifecycle === undefined
    ? { ...b.contact, lifecycle: b.lifecycle } : b.contact;
  if (!type.startsWith('message.') || !b.message || typeof b.message !== 'object') return { contact };
  return { contact, channel: b.channel, message: b.sender && !b.message.sender ? { ...b.message, sender: b.sender } : b.message };
}
