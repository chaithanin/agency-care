/**
 * Where a new customer came from, as a channel with an icon (owner, 2026-12-12, on the Dashboard's
 * New Customers Registered list: "add icon ... this leads coming from, from facebook leads, whatsapp
 * or instagram ads, or anything else").
 *
 * Three things on the lead say it, and they are read in this order:
 *  1. `dataSource` - the system that brought it in. Meta's own imports name the exact kind:
 *     a Lead Ads form, a WhatsApp chat, a Facebook or Instagram message.
 *  2. `onlineChannel` - the channel set on the lead (Zoho's Lead_Source is mapped onto it).
 *  3. `leadSource` - the free text kept beside it (Zoho's Lead_Source, e.g. "Facebook : LOVE it
 *     form", "Website Visit"). Zoho maps anything it does not know to 'other', and this text still
 *     says what it was.
 *
 * `via` is the system in between when it is not the channel itself: a Zoho lead that began as a
 * Facebook ad shows the Facebook icon, and says it came through Zoho.
 *
 * `key` is one the existing LeadSourceIcon draws (components/LeadSourceIcon.tsx), so every page shows
 * the same icon for the same source.
 *
 * Pure, and nothing here is stored: it only reads what the list already has.
 */

export type SourceKey =
  | 'facebook' | 'instagram' | 'whatsapp' | 'line' | 'line_official' | 'tiktok' | 'telegram' | 'google_ads' | 'website'
  | 'email' | 'call' | 'walk_in' | 'agency' | 'other';

export interface LeadSource {
  key: SourceKey;
  /** What the icon means, e.g. "Facebook Lead Ads", "WhatsApp", "Walk-in". */
  label: string;
  /** The kind of customer, as the list has always said it: Online, Walk-in, Call, Agency; null if unknown. */
  kind: string | null;
  /** The system in between, e.g. "via Zoho"; null when the lead came straight from its channel. */
  via: string | null;
  /** The source's own words when they say more than the label (Zoho's Lead_Source); else null. */
  detail: string | null;
}

export interface LeadSourceInput {
  leadType?: string | null;
  onlineChannel?: string | null;
  dataSource?: string | null;
  leadSource?: string | null;
  /** The older list's text ("Online · Facebook", "Walk-in"), read only when the fields above are all missing. */
  type?: string | null;
}

const CHANNEL: Record<string, { key: SourceKey; label: string }> = {
  facebook: { key: 'facebook', label: 'Facebook' },
  instagram: { key: 'instagram', label: 'Instagram' },
  whatsapp: { key: 'whatsapp', label: 'WhatsApp' },
  line: { key: 'line', label: 'LINE' },
  line_official: { key: 'line_official', label: 'LINE Official' },
  tiktok: { key: 'tiktok', label: 'TikTok' },
  telegram: { key: 'telegram', label: 'Telegram' },
  google_ads: { key: 'google_ads', label: 'Google Ads' },
  direct_call: { key: 'call', label: 'Direct call' },
};

const VIA: Record<string, string> = {
  zoho_import: 'via Zoho',
  venio_import: 'via Venio',
  excel_import: 'Excel import',
  mango_sales_report: 'Mango sales report',
};

const KIND: Record<string, string> = { online: 'Online', walk_in: 'Walk-in', call: 'Call', agency: 'Agency' };

const clean = (v: string | null | undefined) => String(v ?? '').trim();

/** The channel a free-text source names, or null. Word boundaries, so "Online" is never LINE. */
export function channelInText(text: string | null | undefined): { key: SourceKey; label: string } | null {
  const s = clean(text).toLowerCase();
  if (!s) return null;
  if (/\binstagram\b|^ig\b|\big ?:/.test(s)) return { key: 'instagram', label: 'Instagram' };
  if (/\bfacebook\b|^fb\b|\bfb ?:|\bmessenger\b|\bmeta\b/.test(s)) return { key: 'facebook', label: 'Facebook' };
  if (/\bwhats ?app\b/.test(s)) return { key: 'whatsapp', label: 'WhatsApp' };
  if (/\bline\b/.test(s)) return { key: 'line', label: 'LINE' };
  if (/\btik ?tok\b/.test(s)) return { key: 'tiktok', label: 'TikTok' };
  if (/\btelegram\b/.test(s)) return { key: 'telegram', label: 'Telegram' };
  if (/\bgoogle\b|\badwords\b/.test(s)) return { key: 'google_ads', label: 'Google' };
  if (/\bweb ?site\b|\bweb\b|\blive chat\b|^chat$|\blanding\b/.test(s)) return { key: 'website', label: 'Website' };
  if (/\be-?mail\b/.test(s)) return { key: 'email', label: 'Email' };
  if (/\bwalk[ -]?in\b/.test(s)) return { key: 'walk_in', label: 'Walk-in' };
  if (/\bcall\b|\bphone\b/.test(s)) return { key: 'call', label: 'Call' };
  return null;
}

/** An older server sent only "Online · Facebook" / "Walk-in" / "Call" / "Agency": read that back. */
function fromTypeText(type: string): LeadSourceInput {
  const t = clean(type);
  if (t === 'Walk-in') return { leadType: 'walk_in' };
  if (t === 'Call') return { leadType: 'call' };
  if (t === 'Agency') return { leadType: 'agency' };
  if (t.startsWith('Online')) return { leadType: 'online', leadSource: t.replace(/^Online\s*·?\s*/, '') || null };
  return {};
}

export function leadSourceOf(input: LeadSourceInput): LeadSource {
  const r = input.leadType === undefined && input.dataSource === undefined && input.onlineChannel === undefined && input.type
    ? fromTypeText(input.type)
    : input;
  const data = clean(r.dataSource);
  const rawCh = clean(r.onlineChannel);
  const ch = rawCh.toLowerCase();
  const text = clean(r.leadSource);
  const type = clean(r.leadType);
  const kind = KIND[type] ?? null;
  const via = VIA[data] ?? null;
  const ig = ch === 'instagram';

  // Meta's own imports say exactly what it was, and came straight from Meta.
  if (data === 'meta_lead_ads') return { key: ig ? 'instagram' : 'facebook', label: ig ? 'Instagram Lead Ads' : 'Facebook Lead Ads', kind, via: null, detail: null };
  if (data === 'meta_whatsapp') return { key: 'whatsapp', label: 'WhatsApp', kind, via: null, detail: null };
  if (data === 'meta_message') return { key: ig ? 'instagram' : 'facebook', label: ig ? 'Instagram message' : 'Facebook message', kind, via: null, detail: null };

  if (type === 'walk_in') return { key: 'walk_in', label: 'Walk-in', kind: null, via, detail: null };
  if (type === 'agency') return { key: 'agency', label: 'Agency', kind: null, via, detail: null };
  if (type === 'call' && !CHANNEL[ch]) return { key: 'call', label: 'Call', kind: null, via, detail: null };

  // A free-text channel ("Agoda", "Website") is read like the source text.
  const known = CHANNEL[ch] ?? channelInText(text) ?? (ch && ch !== 'other' ? channelInText(rawCh) : null);
  if (known) {
    // Zoho's "Facebook : LOVE it form" says which form; "Facebook" alone says nothing more.
    const detail = text && text.toLowerCase() !== known.label.toLowerCase() ? text : null;
    return { key: known.key, label: known.label, kind, via, detail };
  }
  const freeChannel = ch && ch !== 'other' ? rawCh : '';
  return { key: 'other', label: text || freeChannel || 'Source not recorded', kind, via, detail: null };
}

/** One line for search and for a screen reader: "Facebook · Online · via Zoho · Facebook : LOVE it form". */
export function leadSourceText(s: LeadSource): string {
  return [s.label, s.kind !== s.label ? s.kind : null, s.via, s.detail].filter(Boolean).join(' · ');
}
