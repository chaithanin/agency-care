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
export const FEED_DETAIL_PREFIXES = ['au', 'task', 'ann', 'ov', 'ci', 'vr', 'bk', 'dep'] as const;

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
