import { createHash, timingSafeEqual } from 'crypto';
import type { ZohoModule } from './zoho-import.rules';

/**
 * Zoho → Agency Care in real time (owner, 2026-12-03: "can leads from Zoho connect in real time?").
 *
 * A Workflow Rule in Zoho (on a Lead created or edited) calls a webhook here with the record's id.
 * The call is only a NUDGE: its fields are never used. The lead is read again from Zoho by id with
 * the read-only token and applied with exactly the rules of the 30-minute sync, which stays on as
 * the backstop for anything a webhook misses. These are the pure parts: the secret and the payload.
 */

/** Where the endpoint lives, for the Settings page to show. */
export const ZOHO_WEBHOOK_PATH = '/api/integrations/zoho/webhook';
/** The header Zoho is told to send the secret in; a `secret` parameter in the body works too. */
export const ZOHO_WEBHOOK_SECRET_HEADER = 'x-webhook-secret';
/** Webhooks waiting their turn on one server; past this they are left to the 30-minute sync. */
export const WEBHOOK_QUEUE_MAX = 50;
/** How long a webhook waits for another Zoho run (another server's sync, an import) to finish. */
export const WEBHOOK_CLAIM_WAIT_MS = 8_000;
export const WEBHOOK_CLAIM_RETRY_MS = 1_000;

/**
 * The secret the call carries equals ours - compared in constant time. Both sides are hashed first,
 * so a wrong LENGTH takes the same time as a wrong value. No secret configured, or none given: false.
 */
export function secretMatches(given: unknown, expected: string | null | undefined): boolean {
  const want = String(expected ?? '').trim();
  const got = typeof given === 'string' ? given.trim() : '';
  if (!want || !got) return false;
  const a = createHash('sha256').update(got).digest();
  const b = createHash('sha256').update(want).digest();
  return timingSafeEqual(a, b);
}

/** The secret from the header, else from a `secret` field of the body (Zoho's custom parameter). */
export function secretFrom(headers: Record<string, unknown>, body: unknown): string | null {
  const h = headers[ZOHO_WEBHOOK_SECRET_HEADER];
  const fromHeader = Array.isArray(h) ? h[0] : h;
  if (typeof fromHeader === 'string' && fromHeader.trim()) return fromHeader;
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>).secret : undefined;
  return typeof b === 'string' && b.trim() ? b : null;
}

export type WebhookTarget = { module: ZohoModule; id: string };

/**
 * Which Zoho record the call is about: `id` (the record id Zoho appends - digits only) and an
 * optional `module` (Leads by default; Contacts for a rule set up on Contacts). Anything else in the
 * body is ignored on purpose - the record is read again from Zoho.
 */
export function parseWebhook(body: unknown): WebhookTarget | { error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const rawId = b.id ?? b.zohoId ?? b.recordId;
  const id = typeof rawId === 'number' && Number.isSafeInteger(rawId) ? String(rawId) : typeof rawId === 'string' ? rawId.trim() : '';
  if (!/^\d{1,25}$/.test(id)) return { error: 'Send the Zoho record id as `id` (digits only)' };
  const m = String(b.module ?? 'Leads').trim().toLowerCase();
  if (m !== 'leads' && m !== 'contacts') return { error: 'module must be Leads or Contacts' };
  return { module: m === 'leads' ? 'Leads' : 'Contacts', id };
}

/** What happened to one webhook - every outcome answers 200 except a failure, so Zoho's log shows those. */
export type WebhookStatus =
  | 'applied'       // read from Zoho and applied: created, joined, filled, sent to review or already here
  | 'not_found'     // Zoho has no such record (deleted, or the rule sent another module's id)
  | 'deferred'      // another run held the data, or the queue was full: the 30-minute sync takes it
  | 'disabled'      // ZOHO_SYNC_DISABLED on the server
  | 'sync_off'      // the sync switch is off in Settings → Zoho CRM
  | 'not_connected' // Zoho is not connected
  | 'failed';

export interface WebhookOutcome {
  status: WebhookStatus;
  module?: ZohoModule;
  id?: string;
  leads?: { read: number; created: number; linked: number; updated: number; review: number; skippedDuplicated: number };
  batchId?: string | null;
  note?: string;
}
