import { phoneKeys } from '../../calling/agency-phone-match.rules';

/**
 * Zoho → Online Lead, the rules (import plan approved 2026-11-26: https://claude.ai/artifact/R9Ntpx8oMKAduP1AdpCDsS).
 * No I/O. The dry run and, later, the import call these and nothing else decides.
 *
 *  - Every record becomes an Online Lead (`leadType` online) — owner decision 2.
 *  - A record joins an existing customer only when ONE key points at exactly ONE customer:
 *    the Zoho id, then email, then phone. A name is never a key. Anything less sure → review.
 *  - Operational only when created in the last 12 months AND its status is open; else legacy.
 *  - Status "Duplicated" is not imported.
 */

export type ZohoModule = 'Leads' | 'Contacts';

/** The fields read from Zoho — only what the plan maps (no IP, location, browser, GA client ids). */
export const LEAD_FIELDS = [
  'First_Name', 'Last_Name', 'Full_Name', 'Email', 'Phone', 'Mobile', 'Whatsapp_Number',
  // the Facebook lead form's own contact fields (owner, 2026-11-26): 1,202 leads with no other
  // email or phone carry one of these
  'Phone_FB_Profile', 'Email_FB_Profile',
  'Lead_Source', 'Lead_Status', 'Owner', 'Created_Time', 'Modified_Time',
  'Ad_Campaign', 'Ad_Set', 'Ads', 'Lead_Form', 'Facebook_Page', 'leadchain0__Social_Lead_ID',
  'Project_Interest', 'Unit_Type', 'Buy_or_Rent', 'Budget1',
] as const;
export const CONTACT_FIELDS = [
  'First_Name', 'Last_Name', 'Full_Name', 'Email', 'Phone', 'Mobile',
  'Lead_Source', 'Owner', 'Created_Time', 'Modified_Time',
] as const;
/**
 * Where the lead is, and the first page of our website they opened (owner, 2026-12-08). Asked for
 * beside the fields above and never as part of them: Zoho refuses a whole query over one field a
 * module does not have, and a lead must arrive with or without its city. The visitor's IP address
 * and the browser's position stay unread.
 */
export const PLACE_FIELDS = ['City', 'Country', 'First_Visited_URL'] as const;

export interface ZohoRecord {
  module: ZohoModule;
  id: string;
  email?: string | null;
  /** Further emails (the Facebook form's), matched like the main one. */
  altEmails?: (string | null | undefined)[];
  phones: (string | null | undefined)[];
  leadSource?: string | null;
  leadStatus?: string | null;
  ownerId?: string | null;
  ownerName?: string | null;
  createdTime?: string | null;
  hasAdCampaign?: boolean;
  hasLeadForm?: boolean;
  hasSocialLeadId?: boolean;
}

export const EXCLUDED_STATUSES = new Set(['Duplicated']);

/** Statuses after which nobody is working the lead. Everything else (and no status) is open. */
const ENDED = new Set([
  'Not Interested', "Can't Contact", 'Junk Lead', 'Lost Lead', 'Low Budget', 'Not Qualified',
  'None Active', 'Job Seeker',
]);

export function statusOf(zohoStatus: string | null | undefined): { status: 'active' | 'ended'; open: boolean } {
  const s = String(zohoStatus ?? '').trim();
  return ENDED.has(s) ? { status: 'ended', open: false } : { status: 'active', open: true };
}

/** Lead_Source → Agency Care's online channel. Unknown or web → other (the text is kept in `source`). */
export function channelOf(leadSource: string | null | undefined): string {
  const s = String(leadSource ?? '').trim().toLowerCase();
  if (!s) return 'other';
  if (s.startsWith('facebook') || s.startsWith('fb :') || s.startsWith('fb:')) return 'facebook';
  if (s.startsWith('instagram')) return 'instagram';
  if (s.startsWith('line oa') || s.startsWith('line -') || s === 'line employee') return 'line_official';
  if (s.startsWith('whatsapp')) return 'whatsapp';
  if (s.startsWith('google ads') || s.startsWith('google adwords')) return 'google_ads';
  if (s.startsWith('tiktok')) return 'tiktok';
  return 'other';
}

const YEAR_MS = 365 * 86_400_000;

export function scopeOf(createdTime: string | null | undefined, zohoStatus: string | null | undefined, now: Date): 'operational' | 'legacy' {
  const t = createdTime ? Date.parse(createdTime) : NaN;
  const recent = Number.isFinite(t) && now.getTime() - t <= YEAR_MS;
  return recent && statusOf(zohoStatus).open ? 'operational' : 'legacy';
}

export function emailKey(v: string | null | undefined): string | null {
  const s = String(v ?? '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : null;
}

/** Every usable email key of a Zoho record: its Email, then the Facebook form's. */
export function emailKeysOf(r: Pick<ZohoRecord, 'email' | 'altEmails'>): string[] {
  return [...new Set([r.email, ...(r.altEmails ?? [])].map((e) => emailKey(e)).filter((e): e is string => !!e))];
}

export function phoneKeysOf(values: (string | null | undefined)[]): string[] {
  return [...new Set(values.flatMap((v) => phoneKeys(v)))];
}

export function externalIdOf(r: { module: ZohoModule; id: string }): string {
  return `zoho:${r.module}:${r.id}`;
}

/** Agency Care's customers, indexed by the three keys. */
export interface CustomerIndex {
  byExternal: Map<string, string>;
  byEmail: Map<string, Set<string>>;
  byPhone: Map<string, Set<string>>;
}

/**
 * `stored`: the customers' further numbers (`customer_phones`, owner 2026-12-15 #11), already as keys.
 * A number stored for one customer finds that customer as their Telephone would; one stored for two
 * finds both, so nothing is joined on it (review / a new lead, never a guess).
 */
export function buildIndex(
  customers: { id: string; email?: string | null; phone?: string | null; mobile?: string | null; externalRecordId?: string | null }[],
  stored: { customerLeadId: string; normalized: string }[] = [],
): CustomerIndex {
  const idx: CustomerIndex = { byExternal: new Map(), byEmail: new Map(), byPhone: new Map() };
  const add = (m: Map<string, Set<string>>, k: string, id: string) => { const s = m.get(k) ?? new Set(); s.add(id); m.set(k, s); };
  for (const c of customers) {
    if (c.externalRecordId) idx.byExternal.set(c.externalRecordId, c.id);
    const e = emailKey(c.email);
    if (e) add(idx.byEmail, e, c.id);
    for (const p of phoneKeysOf([c.phone, c.mobile])) add(idx.byPhone, p, c.id);
  }
  for (const s of stored) if (s.normalized) add(idx.byPhone, s.normalized, s.customerLeadId);
  return idx;
}

export type Outcome =
  | 'excluded_duplicated'
  | 'update_existing'
  | 'link_email'
  | 'link_phone'
  | 'review_conflict'
  | 'review_multiple'
  | 'new'
  | 'new_no_contact';

/** What would happen to one Zoho record. */
export function classify(r: ZohoRecord, idx: CustomerIndex): { outcome: Outcome; customerId?: string } {
  if (r.module === 'Leads' && EXCLUDED_STATUSES.has(String(r.leadStatus ?? '').trim())) return { outcome: 'excluded_duplicated' };
  const existing = idx.byExternal.get(externalIdOf(r));
  if (existing) return { outcome: 'update_existing', customerId: existing };

  const emails = emailKeysOf(r);
  const byEmail = new Set<string>();
  for (const e of emails) for (const id of idx.byEmail.get(e) ?? []) byEmail.add(id);
  const byPhone = new Set<string>();
  for (const p of phoneKeysOf(r.phones)) for (const id of idx.byPhone.get(p) ?? []) byPhone.add(id);

  if (byEmail.size > 1 || byPhone.size > 1) return { outcome: 'review_multiple' };
  const [em] = [...byEmail];
  const [ph] = [...byPhone];
  if (em && ph && em !== ph) return { outcome: 'review_conflict' };
  if (em) return { outcome: 'link_email', customerId: em };
  if (ph) return { outcome: 'link_phone', customerId: ph };
  const hasContact = emails.length > 0 || phoneKeysOf(r.phones).length > 0;
  return { outcome: hasContact ? 'new' : 'new_no_contact' };
}

/**
 * Zoho records that share an email or phone with another Zoho record. Imported as they are they
 * would become two customers; the import keeps the oldest and links the rest to it. Counted here.
 */
export function zohoInternalDuplicates(records: ZohoRecord[]): { records: number; groups: number } {
  const parent = new Map<string, string>();
  const find = (x: string): string => { const p = parent.get(x) ?? x; if (p === x) return x; const r = find(p); parent.set(x, r); return r; };
  const union = (a: string, b: string) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
  const owner = new Map<string, string>();
  for (const r of records) {
    const me = externalIdOf(r);
    parent.set(me, parent.get(me) ?? me);
    const keys = [...emailKeysOf(r).map((e) => `e:${e}`), ...phoneKeysOf(r.phones).map((p) => `p:${p}`)];
    for (const k of keys) { const o = owner.get(k); if (o) union(me, o); else owner.set(k, me); }
  }
  const sizes = new Map<string, number>();
  for (const r of records) { const root = find(externalIdOf(r)); sizes.set(root, (sizes.get(root) ?? 0) + 1); }
  let groups = 0, inGroups = 0;
  for (const n of sizes.values()) if (n > 1) { groups++; inGroups += n; }
  return { records: inGroups, groups };
}

export interface DryRunReport {
  ranAt: string;
  totals: { leads: number; contacts: number; read: number };
  outcomes: Record<Outcome, number>;
  scope: { operational: number; legacy: number };
  byChannel: Record<string, number>;
  byStatus: { zohoStatus: string; count: number; becomes: string }[];
  byOwner: { ownerId: string; name: string; active: boolean | null; count: number; operational: number }[];
  zohoDuplicates: { records: number; groups: number };
  attribution: { adCampaign: number; leadForm: number; socialLeadId: number };
  createdRange: { first: string | null; last: string | null };
  /** Zoho ids only (no names, emails or phones), so a manager can open the review cases in Zoho. */
  reviewIds: { conflict: string[]; multiple: string[] };
  /** Records read against Zoho's own count, per module. Not ok = the figures are not to be trusted. */
  integrity?: Record<string, { read: number; zoho: number | null; ok: boolean }>;
}

/** The whole report — counts and Zoho ids only. No name, email or phone leaves this function. */
export function buildReport(records: ZohoRecord[], idx: CustomerIndex, users: Map<string, boolean>, now: Date): DryRunReport {
  const outcomes = {
    excluded_duplicated: 0, update_existing: 0, link_email: 0, link_phone: 0,
    review_conflict: 0, review_multiple: 0, new: 0, new_no_contact: 0,
  } as Record<Outcome, number>;
  const scope = { operational: 0, legacy: 0 };
  const byChannel: Record<string, number> = {};
  const status = new Map<string, number>();
  const owner = new Map<string, { name: string; count: number; operational: number }>();
  const reviewIds = { conflict: [] as string[], multiple: [] as string[] };
  let ad = 0, form = 0, social = 0;
  let first: string | null = null, last: string | null = null;
  const imported: ZohoRecord[] = [];

  for (const r of records) {
    const { outcome } = classify(r, idx);
    outcomes[outcome]++;
    if (r.module === 'Leads') status.set(String(r.leadStatus ?? '').trim() || '(no status)', (status.get(String(r.leadStatus ?? '').trim() || '(no status)') ?? 0) + 1);
    if (outcome === 'excluded_duplicated') continue;
    imported.push(r);
    if (outcome === 'review_conflict' && reviewIds.conflict.length < 50) reviewIds.conflict.push(externalIdOf(r));
    if (outcome === 'review_multiple' && reviewIds.multiple.length < 50) reviewIds.multiple.push(externalIdOf(r));
    const sc = scopeOf(r.createdTime, r.module === 'Leads' ? r.leadStatus : null, now);
    scope[sc]++;
    const ch = channelOf(r.leadSource);
    byChannel[ch] = (byChannel[ch] ?? 0) + 1;
    const oid = r.ownerId ?? '(none)';
    const o = owner.get(oid) ?? { name: r.ownerName ?? '(none)', count: 0, operational: 0 };
    o.count++;
    if (sc === 'operational') o.operational++;
    owner.set(oid, o);
    if (r.hasAdCampaign) ad++;
    if (r.hasLeadForm) form++;
    if (r.hasSocialLeadId) social++;
    if (r.createdTime) {
      if (!first || r.createdTime < first) first = r.createdTime;
      if (!last || r.createdTime > last) last = r.createdTime;
    }
  }

  return {
    ranAt: now.toISOString(),
    totals: {
      leads: records.filter((r) => r.module === 'Leads').length,
      contacts: records.filter((r) => r.module === 'Contacts').length,
      read: records.length,
    },
    outcomes,
    scope,
    byChannel,
    byStatus: [...status.entries()].sort((a, b) => b[1] - a[1]).map(([zohoStatus, count]) => ({
      zohoStatus,
      count,
      becomes: EXCLUDED_STATUSES.has(zohoStatus) ? 'not imported' : statusOf(zohoStatus === '(no status)' ? null : zohoStatus).status,
    })),
    byOwner: [...owner.entries()].sort((a, b) => b[1].count - a[1].count).map(([ownerId, o]) => ({
      ownerId, name: o.name, active: users.has(ownerId) ? users.get(ownerId)! : null, count: o.count, operational: o.operational,
    })),
    zohoDuplicates: zohoInternalDuplicates(imported),
    attribution: { adCampaign: ad, leadForm: form, socialLeadId: social },
    createdRange: { first, last },
    reviewIds,
  };
}

// ─── Stage 2: the import itself ───────────────────────────────────────────────────────────────

/**
 * Zoho owner (by name) → Agency Care employee (by code). Owner decision 3, 2026-11-26: Moonoy
 * Admin's leads go to Osman's pile; Osman's own stay his. Every other owner → unassigned (the
 * Online Sale assigner's list), decisions 3 and 4.
 */
export const OWNER_MAP: Record<string, string> = {
  'Moonoy Admin': 'Osman',
  Osman: 'Osman',
};

type Raw = Record<string, unknown>;
const str = (d: Raw, k: string): string | null => (typeof d[k] === 'string' && (d[k] as string).trim() ? (d[k] as string).trim() : null);

/** The customer row a new Online Lead gets. Never sets a follow-up date: no reminder fires for it. */
export function customerFromZoho(module: ZohoModule, d: Raw, o: {
  ownerIds: string[]; batchId: string; userId: string; now: Date; scope: 'operational' | 'legacy';
}) {
  const first = str(d, 'First_Name');
  const last = str(d, 'Last_Name');
  const email = emailKey(str(d, 'Email')) ? str(d, 'Email') : emailKey(str(d, 'Email_FB_Profile')) ? str(d, 'Email_FB_Profile') : null;
  const { phone = null, mobile = null } = phonesToKeep({}, d);
  const name = str(d, 'Full_Name') ?? ([first, last].filter(Boolean).join(' ') || email || `Zoho ${module === 'Leads' ? 'lead' : 'contact'} ${String(d.id).slice(-6)}`);
  const created = str(d, 'Created_Time');
  return {
    name,
    firstName: first,
    lastName: last,
    email: email ? email.toLowerCase() : null,
    phone,
    mobile,
    leadType: 'online',
    onlineChannel: channelOf(str(d, 'Lead_Source')),
    source: str(d, 'Lead_Source'),
    status: statusOf(module === 'Leads' ? str(d, 'Lead_Status') : null).status,
    primaryType: 'lead',
    ownerIds: o.ownerIds,
    ownerName: ((d.Owner as Raw | undefined)?.name as string | undefined) ?? null,
    dataSource: 'zoho_import',
    externalRecordId: externalIdOf({ module, id: String(d.id) }),
    importBatchId: o.batchId,
    importedByUserId: o.userId,
    importedAt: o.now,
    originalCreatedAt: created ? new Date(created) : null,
    dataScope: o.scope,
    reportEligible: o.scope === 'operational',
  };
}

/** Marketing attribution kept on the customer (a customer record, kind `attribution`). Null when Zoho has none. */
export function attributionFrom(d: Raw): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const [k, f] of [
    ['leadSource', 'Lead_Source'], ['campaign', 'Ad_Campaign'], ['adSet', 'Ad_Set'], ['ad', 'Ads'],
    ['leadForm', 'Lead_Form'], ['facebookPage', 'Facebook_Page'], ['socialLeadId', 'leadchain0__Social_Lead_ID'],
  ] as const) {
    const v = str(d, f);
    if (v) out[k] = v;
  }
  return Object.keys(out).length ? { source: 'zoho', ...out } : null;
}

/** Real-estate interest from Zoho (kind `zoho_interest`). */
export function interestFrom(d: Raw): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const [k, f] of [['project', 'Project_Interest'], ['unitType', 'Unit_Type'], ['buyOrRent', 'Buy_or_Rent'], ['budget', 'Budget1']] as const) {
    const v = str(d, f);
    if (v) out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

/** Lead sources Zoho's website tracking creates: their city and country are worked out from the visitor's IP. */
const TRACKED_VISITOR_SOURCES = new Set(['chat', 'live chat', 'website visit']);
/** What a form or a tracker writes when it has no answer. */
const NO_ANSWER = new Set(['-none-', 'none', 'n/a', 'unknown', 'null', 'undefined', '(not set)']);
const PLACE_MAX = 80;
const PAGE_MAX = 500;

export interface ZohoPlace { city?: string; country?: string; page?: string }

/** A city or country as somebody wrote it. Null for a number, a placeholder or a paragraph. */
function placeText(v: unknown): string | null {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  if (!s || s.length > PLACE_MAX || NO_ANSWER.has(s.toLowerCase()) || !/\p{L}/u.test(s)) return null;
  return s;
}

/**
 * A web page's address, safe to show and to open: http(s) only, and without its query and fragment,
 * which carry click ids and sometimes what the visitor typed. Null when it is not a web address.
 */
export function webPage(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s || /\s/.test(s)) return null;
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password || !u.hostname.includes('.')) return null;
  const page = `${u.origin}${u.pathname}`;
  return page.length <= PAGE_MAX ? page : `${u.origin}/`;
}

/**
 * City, country and first web page (kind `zoho_place`). On a tracked website visitor Zoho fills the
 * city and country itself, from the visitor's IP address: a guess nobody typed, so those keep the
 * page only (found 2026-12-08: a chat visitor with a city, state and country but no name).
 */
export function placeFrom(d: Raw): ZohoPlace | null {
  const tracked = !!str(d, 'First_Visited_URL') || TRACKED_VISITOR_SOURCES.has((str(d, 'Lead_Source') ?? '').toLowerCase());
  const city = tracked ? null : placeText(d.City);
  const country = tracked ? null : placeText(d.Country);
  const page = webPage(d.First_Visited_URL);
  if (!city && !country && !page) return null;
  return { ...(city ? { city } : {}), ...(country ? { country } : {}), ...(page ? { page } : {}) };
}

export interface PlaceRow { id: string; kind: string; data: unknown }
export type PlaceChange = { create: Raw } | { id: string; data: Raw } | null;

/**
 * What keeping `place` takes, given the customer's `zoho_link` and `zoho_place` records: a joined
 * Zoho record keeps it inside its link (Undo removes both together), one the import created has a
 * record of its own. A value Zoho has since emptied is kept. Null when nothing changes.
 */
export function placeChange(rows: PlaceRow[], zohoId: string, place: ZohoPlace): PlaceChange {
  const mine = rows.filter((r) => ((r.data ?? {}) as Raw).zohoId === zohoId);
  const row = mine.find((r) => r.kind === 'zoho_link') ?? mine.find((r) => r.kind === 'zoho_place');
  if (!row) return { create: { zohoId, ...place } };
  const data = (row.data ?? {}) as Raw;
  const had = (row.kind === 'zoho_link' ? data.place ?? {} : data) as Raw;
  if (Object.entries(place).every(([k, v]) => had[k] === v)) return null;
  return { id: row.id, data: row.kind === 'zoho_link' ? { ...data, place: { ...had, ...place } } : { ...data, ...place } };
}

/**
 * The one place shown for a customer: city and country from the same Zoho record, never a city of
 * one beside the country of another. Checked again on the way out, because a customer record can
 * also be written from the customer page.
 */
export function placeShown(rows: { kind: string; data: unknown }[]): { city: string | null; country: string | null; page: string | null } | null {
  const of = (kind: string) => rows.filter((r) => r.kind === kind).map((r) => (r.data ?? {}) as Raw);
  const places = [...of('zoho_place'), ...of('zoho_link').map((l) => (l.place ?? {}) as Raw)]
    .map((p) => ({ city: placeText(p.city), country: placeText(p.country), page: webPage(p.page) }));
  const at = places.find((p) => p.city || p.country);
  const page = places.find((p) => p.page)?.page ?? null;
  return at || page ? { city: at?.city ?? null, country: at?.country ?? null, page } : null;
}

/**
 * The numbers a Zoho record gives a customer's two phone columns (owner, 2026-12-15: "phone missing").
 * Zoho has four - Phone, Mobile, the Facebook form's phone and the WhatsApp number - and only the
 * first of Phone / Facebook / WhatsApp used to be kept, so a lead with a Phone lost its WhatsApp
 * number. Telephone takes Phone, else the Facebook form's, else WhatsApp's; Mobile takes Mobile,
 * else the next of the Facebook form's and WhatsApp's that is a different number. Zoho's Phone never
 * goes into Mobile: a customer whose Telephone differs from it may have had it changed by a seller.
 * Only blank columns are given a number; a number the customer already has is not given twice.
 */
export function phonesToKeep(existing: { phone?: string | null; mobile?: string | null }, d: Raw): { phone?: string; mobile?: string } {
  const seen = new Set<string>();
  const texts = new Set<string>();
  const note = (v: string | null | undefined) => {
    if (!v?.trim()) return;
    texts.add(v.trim());
    for (const k of phoneKeysOf([v])) seen.add(k);
  };
  const fresh = (v: string | null): v is string => !!v && !texts.has(v) && !phoneKeysOf([v]).some((k) => seen.has(k));
  note(existing.phone);
  note(existing.mobile);
  const out: { phone?: string; mobile?: string } = {};
  const fb = str(d, 'Phone_FB_Profile');
  const wa = str(d, 'Whatsapp_Number');
  if (!existing.phone) {
    const p = [str(d, 'Phone'), fb, wa].find(fresh);
    if (p) { out.phone = p; note(p); }
  }
  if (!existing.mobile) {
    const m = str(d, 'Mobile') ?? [fb, wa].find(fresh);
    if (m) out.mobile = m;
  }
  return out;
}

/**
 * The Zoho numbers that are not the customer's Telephone or Mobile once the import has filled them
 * (phonesToKeep), for the customer's further numbers (owner, 2026-12-15 #11): the WhatsApp number,
 * Mobile, Phone and the Facebook form's phone, in that order, so a number given twice is kept as
 * WhatsApp. Which are new, and each once, is decided where they are kept (customer-phones.rules.ts).
 */
export function zohoNumbers(d: Raw): { number: string | null; kind: 'whatsapp' | 'mobile' | 'phone' | 'other'; label?: string }[] {
  return [
    { number: str(d, 'Whatsapp_Number'), kind: 'whatsapp' },
    { number: str(d, 'Mobile'), kind: 'mobile' },
    { number: str(d, 'Phone'), kind: 'phone' },
    { number: str(d, 'Phone_FB_Profile'), kind: 'other', label: 'Facebook form' },
  ];
}

/**
 * Fields an existing customer is missing that a linked Zoho record can fill. Never overwrites.
 * Zoho's Country is not one of them: it is where the lead said they are, kept in the `zoho_place`
 * record and shown as a country beside the empty nationality (lead-details.rules.ts countryHintOf).
 */
export function blanksToFill(existing: { email?: string | null; phone?: string | null; mobile?: string | null }, d: Raw): Record<string, string> {
  const fill: Record<string, string> = {};
  // the first that IS an email: a Zoho Email holding junk no longer hides the Facebook form's
  const email = [str(d, 'Email'), str(d, 'Email_FB_Profile')].find((e) => emailKey(e));
  if (!existing.email && email) fill.email = email.toLowerCase();
  Object.assign(fill, phonesToKeep(existing, d));
  return fill;
}
