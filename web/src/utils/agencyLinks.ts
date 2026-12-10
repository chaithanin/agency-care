/**
 * An agency's links - website, social media, LINE, group chat, map - as things that can be
 * clicked (owner, 2026-12-10: the Agency Details card was "missing social media, address and
 * website links").
 *
 * The columns hold whatever was typed or imported from Venio: a full URL, a bare domain, or a
 * handle such as "@royalproperty". This turns each into a URL once, here, so the agency page, the
 * agency card and the list all link the same value the same way.
 *
 * Only http(s) links are produced. A stored value is somebody's typing: one starting with
 * "javascript:" or "data:" would run in our page if it were put in an href as it is, so anything
 * with a scheme other than http(s) is not linked at all.
 */

export type LinkKind =
  | 'website' | 'facebook' | 'instagram' | 'tiktok' | 'linkedin' | 'youtube'
  | 'lineOa' | 'lineId' | 'groupChat' | 'otherSocial';

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const HTTP = /^https?:\/\//i;
/** Looks like a domain or a path on one: "example.com", "fb.com/page". No spaces. */
const DOMAIN_LIKE = /^[^\s/@]+\.[a-z]{2,}(?:[/?#]\S*)?$/i;
/** Kinds whose bare value is usually a handle - "royal.property" is an Instagram name, not a site. */
const HANDLE_KINDS = new Set<string>(['facebook', 'instagram', 'tiktok', 'linkedin', 'youtube', 'lineOa', 'lineId']);

/** A value as a clickable URL, or null when it is empty or cannot be made into a safe one. */
export function toUrl(kind: LinkKind | string, raw?: string | null): string | null {
  const v = String(raw ?? '').trim();
  if (!v) return null;
  if (HTTP.test(v)) return v;
  if (HAS_SCHEME.test(v)) return null; // javascript:, data:, line:, anything not http(s)
  if (/\s/.test(v)) return null;       // a sentence, not a handle or an address
  // "www.example.com" and "facebook.com/page" are links without their scheme. For a social kind a
  // bare dotted value is taken as an address only when it has a path or starts with www.
  const addressy = v.includes('/') || /^www\./i.test(v);
  if (DOMAIN_LIKE.test(v) && !v.startsWith('@') && (!HANDLE_KINDS.has(kind) || addressy)) return `https://${v}`;
  const handle = v.replace(/^[@~]/, '');
  if (!handle) return null;
  const h = encodeURIComponent(handle);
  switch (kind) {
    case 'facebook': return `https://facebook.com/${h}`;
    case 'instagram': return `https://instagram.com/${h}`;
    case 'tiktok': return `https://tiktok.com/@${h}`;
    case 'linkedin': return `https://linkedin.com/company/${h}`;
    case 'youtube': return `https://youtube.com/@${h}`;
    // A LINE Official Account id carries its "@"; a personal LINE id is opened with "~".
    case 'lineOa': return `https://line.me/R/ti/p/@${h}`;
    case 'lineId': return `https://line.me/R/ti/p/~${h}`;
    default: return null; // a group chat or "other" that is not a link is shown as text, not guessed
  }
}

/** The agency's place on a map: its own map link, else its coordinates, else nothing. */
export function mapUrlOf(a: { locationLink?: string | null; latitude?: number | string | null; longitude?: number | string | null }): string | null {
  const link = toUrl('website', a.locationLink);
  if (link) return link;
  const lat = a.latitude == null || a.latitude === '' ? NaN : Number(a.latitude);
  const lng = a.longitude == null || a.longitude === '' ? NaN : Number(a.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return `https://www.google.com/maps?q=${lat},${lng}`;
}

export interface AgencyLink {
  kind: LinkKind;
  label: string;
  /** What was stored, for a tooltip. */
  value: string;
  /** Null when the stored value is not a link (it is still shown, as text). */
  url: string | null;
}

/** The fields this reads, in the order they are shown. */
export const LINK_FIELDS: readonly { kind: LinkKind; field: string; label: string }[] = [
  { kind: 'website', field: 'website', label: 'Website' },
  { kind: 'facebook', field: 'facebook', label: 'Facebook' },
  { kind: 'instagram', field: 'instagram', label: 'Instagram' },
  { kind: 'tiktok', field: 'tiktok', label: 'TikTok' },
  { kind: 'linkedin', field: 'linkedin', label: 'LinkedIn' },
  { kind: 'youtube', field: 'youtube', label: 'YouTube' },
  { kind: 'lineOa', field: 'lineOa', label: 'LINE OA' },
  { kind: 'lineId', field: 'lineId', label: 'LINE ID' },
  { kind: 'groupChat', field: 'groupChatLink', label: 'Group chat' },
  { kind: 'otherSocial', field: 'otherSocial', label: 'Other social' },
];

/** Every link the agency has, filled ones only, in LINK_FIELDS order. */
export function agencyLinks(a: Record<string, unknown> | null | undefined): AgencyLink[] {
  if (!a) return [];
  const out: AgencyLink[] = [];
  for (const f of LINK_FIELDS) {
    const value = String(a[f.field] ?? '').trim();
    if (!value) continue;
    out.push({ kind: f.kind, label: f.label, value, url: toUrl(f.kind, value) });
  }
  return out;
}
