import { createHmac, timingSafeEqual } from 'crypto';
import { intakeTarget } from '../../online-sale/online-sale.rules';
import { CustomerIndex, emailKey, emailKeysOf, phoneKeysOf } from '../zoho/zoho-import.rules';

/**
 * Lead Ads → Online Lead (2026-11-26, Meta Ads Management Center phase 2, approved with phase 1).
 *
 * A person fills a Lead Ads form on Facebook or Instagram; the lead becomes an Online Lead here,
 * or joins the customer it already is (same email or phone, matched exactly as the Zoho import
 * matches). Pure functions only — the service does the reading and writing.
 *
 * No message is sent to anyone and no owner is chosen: a new lead lands in the unassigned pile,
 * where Online Leads from other sources already wait.
 */

export const LEAD_FIELDS = [
  'id', 'created_time', 'field_data', 'form_id', 'ad_id', 'ad_name', 'adset_id', 'adset_name',
  'campaign_id', 'campaign_name', 'platform', 'is_organic',
];

export interface MetaLead {
  id: string;
  created_time?: string;
  field_data?: { name?: string; values?: unknown[] }[];
  form_id?: string;
  ad_id?: string; ad_name?: string; adset_id?: string; adset_name?: string;
  campaign_id?: string; campaign_name?: string;
  platform?: string; // fb | ig
  is_organic?: boolean;
}

/** The form's answers as name → text. Multiple values are joined; empty answers are dropped. */
export function answersOf(lead: Pick<MetaLead, 'field_data'>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of lead.field_data ?? []) {
    const name = typeof f?.name === 'string' ? f.name.trim() : '';
    if (!name) continue;
    const v = (f.values ?? []).map((x) => String(x ?? '').trim()).filter(Boolean).join(', ');
    if (v) out[name] = v;
  }
  return out;
}

const pick = (a: Record<string, string>, ...keys: string[]) => {
  for (const k of keys) if (a[k]) return a[k];
  return null;
};

/** Who the lead is, from Meta's standard question names. A custom question never becomes a name. */
export function contactOf(a: Record<string, string>) {
  const firstName = pick(a, 'first_name');
  const lastName = pick(a, 'last_name');
  const rawEmail = pick(a, 'email', 'work_email');
  return {
    name: pick(a, 'full_name') ?? ([firstName, lastName].filter(Boolean).join(' ') || null),
    firstName,
    lastName,
    email: emailKey(rawEmail),
    phone: pick(a, 'phone_number', 'phone', 'mobile_number', 'whatsapp_number', 'work_phone_number'),
  };
}

export const channelOfPlatform = (p: string | undefined) => (String(p ?? '').toLowerCase() === 'ig' ? 'instagram' : 'facebook');

export const externalIdOfLead = (leadgenId: string) => `meta:lead:${leadgenId}`;

export type LeadOutcome = 'new' | 'link_email' | 'link_phone' | 'possible_duplicate';

/**
 * What happens to one lead. Several customers on one key, or the email and the phone pointing at
 * two customers, is NOT left for later as the Zoho import did: a live inquiry must not wait, so it
 * becomes a new Online Lead and the candidates are recorded beside it for a person to look at.
 */
export function decide(contact: { email: string | null; phone: string | null }, idx: CustomerIndex): { outcome: LeadOutcome; customerId?: string; candidates: string[] } {
  const byEmail = new Set<string>();
  for (const e of emailKeysOf({ email: contact.email })) for (const id of idx.byEmail.get(e) ?? []) byEmail.add(id);
  const byPhone = new Set<string>();
  for (const p of phoneKeysOf([contact.phone])) for (const id of idx.byPhone.get(p) ?? []) byPhone.add(id);
  const all = [...new Set([...byEmail, ...byPhone])];
  if (byEmail.size > 1 || byPhone.size > 1) return { outcome: 'possible_duplicate', candidates: all };
  const [em] = [...byEmail];
  const [ph] = [...byPhone];
  if (em && ph && em !== ph) return { outcome: 'possible_duplicate', candidates: all };
  if (em) return { outcome: 'link_email', customerId: em, candidates: [] };
  if (ph) return { outcome: 'link_phone', customerId: ph, candidates: [] };
  return { outcome: 'new', candidates: [] };
}

/** Where the lead came from, kept on the customer as a record of kind `attribution`. */
export function attributionOf(lead: MetaLead, ctx: { pageId: string | null; formName: string | null }) {
  const out: Record<string, string | boolean> = { source: 'meta', leadgenId: lead.id, platform: channelOfPlatform(lead.platform) };
  const put = (k: string, v: unknown) => { if (typeof v === 'string' && v) out[k] = v; };
  put('pageId', ctx.pageId); put('formId', lead.form_id); put('leadForm', ctx.formName);
  put('campaignId', lead.campaign_id); put('campaign', lead.campaign_name);
  put('adSetId', lead.adset_id); put('adSet', lead.adset_name);
  put('adId', lead.ad_id); put('ad', lead.ad_name);
  if (lead.is_organic) out.organic = true;
  return out;
}

/** The customer row a new Online Lead gets. No follow-up date (no reminder fires); no owner. */
export function customerFromLead(lead: MetaLead, contact: ReturnType<typeof contactOf>, ctx: { formName: string | null; now: Date }) {
  const channel = channelOfPlatform(lead.platform);
  const created = lead.created_time ? new Date(lead.created_time.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')) : null;
  return {
    name: contact.name ?? contact.email ?? contact.phone ?? `Meta lead ${lead.id.slice(-6)}`,
    firstName: contact.firstName,
    lastName: contact.lastName,
    email: contact.email,
    phone: contact.phone,
    leadType: 'online',
    onlineChannel: channel,
    source: `${channel === 'instagram' ? 'Instagram' : 'Facebook'} Lead Ads${ctx.formName ? `: ${ctx.formName}` : ''}`,
    status: 'active',
    primaryType: 'lead',
    ownerIds: [] as string[],
    ownerName: null,
    dataSource: 'meta_lead_ads',
    externalRecordId: externalIdOfLead(lead.id),
    importedAt: ctx.now,
    originalCreatedAt: created && !Number.isNaN(created.getTime()) ? created : null,
    // Online Sale (2026-11-27): answer within 1 hour of when the customer filled the form
    responseDueAt: intakeTarget(created && !Number.isNaN(created.getTime()) ? created : null, ctx.now),
    dataScope: 'operational',
    reportEligible: true,
  };
}

/** Blank fields an existing customer gets from the lead. Never overwrites. */
export function blanksFromLead(existing: { email?: string | null; phone?: string | null }, contact: { email: string | null; phone: string | null }) {
  const fill: Record<string, string> = {};
  if (!existing.email && contact.email) fill.email = contact.email;
  if (!existing.phone && contact.phone) fill.phone = contact.phone;
  return fill;
}

/**
 * Meta signs every webhook body with the app secret (`X-Hub-Signature-256: sha256=<hex>`). Without
 * a secret configured nothing is accepted — an unsigned endpoint would let anyone create leads.
 */
export function signatureValid(raw: Buffer | undefined, header: string | undefined, appSecret: string | undefined): boolean {
  const secret = (appSecret ?? '').trim();
  if (!secret || !raw || !header || !header.startsWith('sha256=')) return false;
  const want = Buffer.from(createHmac('sha256', secret).update(raw).digest('hex'), 'utf8');
  const got = Buffer.from(header.slice(7), 'utf8');
  return want.length === got.length && timingSafeEqual(want, got);
}

/** `leadgen` changes in a webhook body → { leadgenId, pageId, formId }. Anything else is ignored. */
export function leadgenChanges(body: unknown): { leadgenId: string; pageId: string | null; formId: string | null }[] {
  const out: { leadgenId: string; pageId: string | null; formId: string | null }[] = [];
  const entries = (body as { object?: string; entry?: unknown[] } | null)?.entry;
  if ((body as { object?: string } | null)?.object !== 'page' || !Array.isArray(entries)) return out;
  for (const e of entries as { changes?: { field?: string; value?: Record<string, unknown> }[] }[]) {
    for (const c of e?.changes ?? []) {
      if (c?.field !== 'leadgen') continue;
      const id = String(c.value?.leadgen_id ?? '');
      if (!/^\d+$/.test(id)) continue;
      out.push({ leadgenId: id, pageId: c.value?.page_id ? String(c.value.page_id) : null, formId: c.value?.form_id ? String(c.value.form_id) : null });
    }
  }
  return out;
}
