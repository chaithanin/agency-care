/**
 * Conversions API: CRM stages back to Meta (2026-11-27, Meta Ads Management Center phase 5).
 * Pure functions.
 *
 * Owner (27 Nov): only customers whose marketing consent is recorded are sent, and only hashed.
 * Within those, only customers who came from Meta (a Lead Ads lead, a WhatsApp message, or an
 * online channel that is Facebook / Instagram / WhatsApp) - a customer Meta never brought adds
 * nothing to Meta's optimisation and is not sent.
 *
 * The stages follow Meta's CRM integration for lead ads: the same customer moves Lead → Viewing →
 * Reservation → Purchase, each sent once (event_id = customer + stage), action_source
 * `system_generated`, with the Lead Ads lead id when there is one.
 */
import { createHash } from 'crypto';

export const CAPI_STAGES = ['Lead', 'Viewing', 'Reservation', 'Purchase'] as const;
export type CapiStage = (typeof CAPI_STAGES)[number];

/** Meta refuses events older than 7 days. */
export const CAPI_WINDOW_MS = 7 * 86_400_000;

export const capiDisabled = () => process.env.META_CAPI_DISABLED === 'true';

export const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

/** Meta's normalisation: trimmed, lower case. Null when it is not an address at all. */
export function normEmail(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : null;
}

/**
 * Meta's normalisation: digits only, with the country code. A Thai number written the local way
 * (0812345678) becomes 66812345678; anything already international keeps its own code.
 */
export function normPhone(v: unknown): string | null {
  const raw = typeof v === 'string' ? v.trim() : '';
  if (!raw) return null;
  const intl = raw.startsWith('+') || raw.startsWith('00');
  let d = raw.replace(/\D/g, '');
  if (raw.startsWith('00')) d = d.slice(2);
  if (!intl && d.startsWith('0') && (d.length === 9 || d.length === 10)) d = `66${d.slice(1)}`;
  return d.length >= 8 && d.length <= 15 ? d : null;
}

export interface CapiCustomer {
  id: string; email: string | null; phone: string | null; mobile: string | null;
  marketingConsent: boolean; onlineChannel: string | null; leadgenId?: string | null; fromWhatsApp?: boolean;
}

/** Did Meta bring this customer? */
export const META_CHANNELS = ['facebook', 'instagram', 'whatsapp', 'messenger', 'meta'];
export function cameFromMeta(c: CapiCustomer): boolean {
  return !!c.leadgenId || !!c.fromWhatsApp || META_CHANNELS.includes((c.onlineChannel ?? '').toLowerCase());
}

/** Why this customer is not sent, or null. */
export function whyNotSend(c: CapiCustomer): string | null {
  if (!c.marketingConsent) return 'no marketing consent';
  if (!cameFromMeta(c)) return 'not a customer Meta brought';
  if (!c.leadgenId && !normEmail(c.email) && !normPhone(c.phone) && !normPhone(c.mobile)) return 'nothing Meta can match on';
  return null;
}

/** user_data: hashes only, never a raw email or phone. The Lead Ads lead id is Meta's own id. */
export function userData(c: CapiCustomer): Record<string, unknown> {
  const ud: Record<string, unknown> = { external_id: [sha256(c.id)] };
  const em = normEmail(c.email);
  if (em) ud.em = [sha256(em)];
  const ph = [...new Set([normPhone(c.phone), normPhone(c.mobile)].filter((x): x is string => !!x))];
  if (ph.length) ud.ph = ph.map(sha256);
  if (c.leadgenId && /^\d+$/.test(c.leadgenId)) ud.lead_id = Number(c.leadgenId);
  return ud;
}

export const capiEventId = (customerId: string, stage: CapiStage) => `ac:${customerId}:${stage}`;

export interface StageEvent { customerId: string; stage: CapiStage; at: Date; value?: number | null }

/** One event in Meta's shape. */
export function capiEvent(e: StageEvent, c: CapiCustomer): Record<string, unknown> {
  const custom: Record<string, unknown> = { event_source: 'crm', lead_event_source: 'Agency Care' };
  if (e.stage === 'Purchase' && e.value && e.value > 0) { custom.value = Math.round(e.value * 100) / 100; custom.currency = 'THB'; }
  return {
    event_name: e.stage,
    event_time: Math.floor(e.at.getTime() / 1000),
    event_id: capiEventId(e.customerId, e.stage),
    action_source: 'system_generated',
    user_data: userData(c),
    custom_data: custom,
  };
}

/** The earliest event per customer and stage, inside Meta's 7 days. */
export function firstPerStage(events: StageEvent[], now = Date.now()): StageEvent[] {
  const best = new Map<string, StageEvent>();
  for (const e of events) {
    if (now - e.at.getTime() > CAPI_WINDOW_MS || e.at.getTime() > now + 60_000) continue;
    const k = `${e.customerId}:${e.stage}`;
    const cur = best.get(k);
    if (!cur || e.at < cur.at) best.set(k, e);
  }
  return [...best.values()];
}
