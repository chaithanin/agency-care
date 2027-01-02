/**
 * Rules shared by the home feed and the "open an item" dialog.
 *
 * Two things live here because both were wrong in a way only a test can hold down:
 *  1. every id prefix the feed emits must have a detail loader, or clicking the row 404s
 *  2. an office visit's `purpose` is a comma-joined list of entry type + purposes, and the
 *     feed used to carry its own stale label table (walk_in/appointment/payment/...) which
 *     matched none of the keys the app actually stores, so titles showed the raw key.
 */

/** Every prefix `feed()` puts in a post id. A new feed kind must be added here AND given a loader. */
export const FEED_DETAIL_PREFIXES = ['au', 'task', 'ann', 'ov', 'ci', 'vr', 'bk', 'dep', 'cr'] as const;

/**
 * The customer-record kinds that are something a person did, and so belong in the activity feed.
 * Everything else in `customer_records` is data the record holds (contact, address, file) or an
 * import's bookkeeping (zoho_owner, zoho_interest, zoho_place, zoho_link, attribution, meta_lead, whatsapp),
 * which showed as "System" cards that nobody did and that could not be opened (owner, 2026-12-05).
 */
export const FEED_RECORD_KINDS = ['conversation', 'deal', 'task', 'case', 'expense', 'quotation', 'sales_order', 'contract', 'activity'] as const;

const RECORD_LABEL: Record<string, string> = {
  conversation: 'General Note', deal: 'Deal', task: 'Task', case: 'Case', expense: 'Expense',
  quotation: 'Quotation', sales_order: 'Sales Order', contract: 'Contract', activity: 'Activity',
  zoho_owner: 'Zoho owner', zoho_interest: 'Zoho interest', zoho_place: 'Zoho location', zoho_link: 'Zoho link', attribution: 'Lead source',
};

/** What a customer record is called on screen. */
export function customerRecordLabel(kind: string): string {
  return RECORD_LABEL[kind] ?? capitaliseWords(kind.replace(/_/g, ' '));
}

/** The Customer 360 tab that lists a record of this kind (`?tab=` takes the tab's label). */
export function customerRecordTab(kind: string): string {
  const tab: Record<string, string> = {
    conversation: 'General Note', deal: 'Deal', task: 'Task', quotation: 'Quotation',
    sales_order: 'Sales Order', contract: 'Contract', activity: 'Activity',
    zoho_owner: 'Zoho', zoho_interest: 'Zoho', zoho_place: 'Zoho', zoho_link: 'Zoho', attribution: 'Zoho', whatsapp: 'WhatsApp',
  };
  return tab[kind] ?? 'Home';
}

/**
 * The readable fields of a record's `data`, for the detail dialog: plain text and numbers only,
 * with their keys turned into words. Ids, nested objects and empty values are left out.
 */
export function customerRecordFacts(data: Record<string, unknown> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(data ?? {})) {
    if (v == null || v === '' || typeof v === 'object') continue;
    if (/(^id$|Id$|_id$|Ids$)/.test(k)) continue;
    const text = typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v);
    if (text.length > 600) continue;
    out[capitaliseWords(k.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase())] = text;
    if (Object.keys(out).length >= 12) break;
  }
  return out;
}

function capitaliseWords(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** At most this many photos travel with one feed row — the feed is a summary, not an album. */
export const FEED_PHOTO_LIMIT = 6;

/**
 * The photo urls on a feed item, from the two shapes the database holds:
 * an office visit keeps `[{ url, name, ... }]` as JSON, a check-in has `VisitPhoto` rows.
 * Both are public storage urls, so the browser can load them directly.
 */
export function photoUrls(value: unknown, limit = FEED_PHOTO_LIMIT): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const url = typeof item === 'string' ? item : (item as { url?: unknown } | null)?.url;
    if (typeof url !== 'string') continue;
    const trimmed = url.trim();
    // a blank entry is a half-finished upload, and the same photo twice is noise
    if (!trimmed || out.includes(trimmed)) continue;
    out.push(trimmed);
    if (out.length >= limit) break;
  }
  return out;
}

/** How the customer arrived (ENTRY_TYPES in web/src/api/officeVisits.ts). */
const ENTRY_LABELS: Record<string, string> = {
  old_customer: 'Walk-in Customer',
  agency_appointment: 'Agency with Appointment',
  agency_no_appointment: 'Agency without Appointment',
  new_agency: 'New Agency Visit',
  online: 'Online',
  direct_call: 'Direct Call',
  // legacy keys from older records
  walk_in: 'Old Customer',
  repeat_customer: 'Old Customer',
  agency_brings: 'Agency with Appointment',
  agency: 'Agency without Appointment',
};

/** What they came to do (PURPOSES in web/src/api/officeVisits.ts). */
const PURPOSE_LABELS: Record<string, string> = {
  buy_condo: 'Buy condo',
  payment_condo: 'Payment for condo',
  buy_villa: 'Buy villa',
  payment_villa: 'Payment for villa',
  video_call: 'Video call with Customer',
  orientation: 'Project Orientation',
  request_materials: 'Request for Marketing Materials',
  request_advertising: 'Request for Advertising Support',
  sign_agreement: 'Sign agency agreement',
  sign_vip: 'Sign VIP Offer',
  sign_reservation: 'Sign Reservation',
  sign_contract: 'Sign Contract',
  sign_transfer: 'Sign documents for Transfer Ownership',
  sign_other: 'Sign other Documents',
  collect_docs: 'Collect Signed Documents',
  meet_management: 'Meet Management',
  collect_cheque: 'Collect Cheque',
  submit_commission_docs: 'Submit Documents for Commission',
  make_media_project: 'Make Photo/Video for Project',
  collect_receipt: 'Collect Receipt',
  walk_in_viewing: 'Walk-in: just viewing units, not buying yet',
};

export const OFFICE_VISIT_LABELS: Record<string, string> = { ...ENTRY_LABELS, ...PURPOSE_LABELS };

/**
 * `agency_no_appointment,buy_condo` → `Agency without Appointment · Buy condo`.
 * An unknown key is returned as it stands rather than hidden — a missing label is a
 * data question, and swallowing it is how the stale table went unnoticed.
 */
export function officeVisitPurposeLabel(purpose?: string | null): string {
  const parts = String(purpose ?? '').split(',').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return '';
  return parts.map((p) => OFFICE_VISIT_LABELS[p] ?? p).join(' · ');
}

/** Human wording for a GPS check-in, which matters more than the raw enum on a detail card. */
export function checkinGpsLabel(gpsStatus?: string | null, withinRadius?: boolean | null): string {
  const map: Record<string, string> = {
    ok: 'Inside the agency radius',
    outside: 'Outside the agency radius',
    no_gps: 'No coordinates recorded',
    mock: 'Mock location detected',
  };
  const label = gpsStatus ? map[gpsStatus] ?? gpsStatus : null;
  if (label) return label;
  if (withinRadius === true) return 'Inside the agency radius';
  if (withinRadius === false) return 'Outside the agency radius';
  return '—';
}
