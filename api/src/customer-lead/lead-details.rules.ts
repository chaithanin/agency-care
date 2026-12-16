import { contactOf } from '../integrations/meta/meta-leads.rules';

/**
 * What the customer page shows when the customer's own fields are blank (2026-12-12, Nina: a Zoho /
 * Facebook-ads lead with Telephone, Mobile, Email and Nationality all "—"). Read-only: nothing here
 * writes to the customer. Pure functions; the service reads the rows.
 *
 * Where the gaps come from:
 *   - Zoho fills email / phone / mobile from fixed fields only. When the Facebook lead form had already
 *     come in through Zoho (same Social Lead ID), the Meta read marked it `already_imported`, and the
 *     form's phone and email stayed only in `meta_lead_events.answers`.
 *   - respond.io keeps the phone, email and country on its own contact (`respondio_contacts`).
 *   - A WhatsApp customer's number is the WhatsApp id itself.
 * Nationality and the time of the last contact are not set by any importer.
 */

export interface ContactFallback { kind: 'phone' | 'email'; value: string; from: string }

export const FROM_FORM = (platform?: string | null) => (String(platform ?? '').toLowerCase() === 'instagram' ? 'Instagram lead form' : 'Facebook lead form');
export const FROM_RESPONDIO = 'respond.io';
export const FROM_WHATSAPP = 'WhatsApp';

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const answersObject = (v: unknown): Record<string, string> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (text(x)) out[k] = text(x);
  return out;
};

/**
 * The Lead Ads ids this customer's records name: the Social Lead ID Zoho kept (`socialLeadId`) and the
 * leadgen id of a form read from Meta (`leadgenId`). Digits only, as Meta writes them.
 */
export function leadAdIdsOf(records: Array<{ kind: string; data: unknown }>): string[] {
  const ids = records
    .filter((r) => r.kind === 'attribution' || r.kind === 'meta_lead')
    .flatMap((r) => { const d = (r.data ?? {}) as Record<string, unknown>; return [text(d.socialLeadId), text(d.leadgenId)]; })
    .filter((id) => /^\d+$/.test(id));
  return [...new Set(ids)];
}

/** The platform the customer's Meta attribution names (facebook | instagram), for the label of a stored form. */
export function formPlatformOf(records: Array<{ kind: string; data: unknown }>): string | null {
  const meta = records.find((r) => r.kind === 'attribution' && text((r.data as Record<string, unknown> | null)?.source) === 'meta');
  return text((meta?.data as Record<string, unknown> | undefined)?.platform) || null;
}

/** WhatsApp ids the customer's records name (`attribution` of a WhatsApp customer). */
export function waIdsOf(records: Array<{ kind: string; data: unknown }>): string[] {
  return records
    .filter((r) => r.kind === 'attribution')
    .map((r) => text((r.data as Record<string, unknown> | null)?.waId))
    .filter(Boolean);
}

const phoneKey = (v: string) => v.replace(/\D/g, '').replace(/^0+/, '').slice(-9);

/**
 * The phones and emails found elsewhere for a customer whose own are blank, first source first and
 * each value once: the Facebook lead form, then respond.io, then WhatsApp. Only the kinds asked for:
 * a phone when Telephone and Mobile are both blank, an email when Email is. `known`: the customer's
 * further numbers (#11), their own already, so never found "elsewhere" again.
 */
export function contactFallbacksOf(x: {
  need: { phone: boolean; email: boolean };
  forms: Array<{ answers: unknown; platform?: string | null }>;
  respondIo?: Array<{ phone?: string | null; email?: string | null }>;
  waIds?: string[];
  known?: string[];
}): ContactFallback[] {
  const out: ContactFallback[] = [];
  const seen = new Set<string>();
  for (const k of x.known ?? []) { const key = phoneKey(text(k)); if (key) seen.add(`phone:${key}`); }
  const add = (kind: 'phone' | 'email', raw: string | null | undefined, from: string) => {
    const value = text(raw);
    if (!value || !x.need[kind]) return;
    const key = kind === 'phone' ? phoneKey(value) : value.toLowerCase();
    if (!key || seen.has(`${kind}:${key}`)) return;
    seen.add(`${kind}:${key}`);
    out.push({ kind, value, from });
  };
  for (const f of x.forms) {
    const c = contactOf(answersObject(f.answers));
    add('phone', c.phone, FROM_FORM(f.platform));
    add('email', c.email, FROM_FORM(f.platform));
  }
  for (const r of x.respondIo ?? []) { add('phone', r.phone, FROM_RESPONDIO); add('email', r.email, FROM_RESPONDIO); }
  for (const w of x.waIds ?? []) { const digits = w.replace(/\D/g, ''); if (digits) add('phone', `+${digits}`, FROM_WHATSAPP); }
  return out;
}

const regionName = (() => {
  let names: Intl.DisplayNames | null = null;
  try { names = new Intl.DisplayNames(['en'], { type: 'region' }); } catch { names = null; }
  return (code: string): string | null => {
    const c = code.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(c) || !names) return null;
    try { const n = names.of(c); return n && n !== c ? n : null; } catch { return null; }
  };
})();

/**
 * The country somebody else knows for a customer with no nationality: Zoho's Country, then the
 * country of the respond.io contact. Labelled as a country, never as the nationality: a customer
 * living in Thailand is not therefore Thai.
 */
export function countryHintOf(x: {
  nationality?: string | null; zohoCountry?: string | null; respondIoCountryCodes?: Array<string | null | undefined>;
}): { country: string; from: string } | null {
  if (text(x.nationality)) return null;
  if (text(x.zohoCountry)) return { country: text(x.zohoCountry), from: 'Zoho' };
  for (const code of x.respondIoCountryCodes ?? []) {
    const name = code ? regionName(code) : null;
    if (name) return { country: name, from: FROM_RESPONDIO };
  }
  return null;
}
