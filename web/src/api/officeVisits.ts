import { api } from './client';

export interface OfficeVisitPhoto { url: string; name?: string; type?: string; size?: number }

export interface OfficeVisit {
  id: string;
  visitNo: string;
  visitAt: string;
  customerName: string;
  customerPhone?: string | null;
  leadId?: string | null;
  agencyId?: string | null;
  saleId?: string | null;
  saleIds?: string[];
  saleNames?: string[];
  createdById: string;
  purpose: string;
  location: string;
  locationDetail?: string | null;
  note?: string | null;
  result?: string | null;
  nextAction?: string | null;
  problemHelp?: string | null;
  nextPlanStatus?: string | null;
  closerId?: string | null;
  /** The closer to show. May be inherited from the deal — `closerSource` says which. */
  closerName?: string | null;
  /** 'visit' = this visit named them · 'deal' = taken from the linked deal · null = none. */
  closerSource?: 'visit' | 'deal' | null;
  agencyStaffId?: string | null;
  agencyStaffName?: string | null;
  agencyStaffPosition?: string | null;
  nextVisitDate?: string | null;
  /** "HH:MM", Bangkok: when the follow-up rings (2026-12-08). Empty on a visit finished before that. */
  nextVisitTime?: string | null;
  status: string;
  discussionTopics?: string[];
  customerKind?: string | null;
  appointmentStatus?: string | null;
  broughtCustomer?: string | null;
  onlineChannel?: string | null;
  newAgencyName?: string | null;   // New Agency Visit — free-text prospective-agency name (not yet in master list)
  heardChannels?: string[];        // New Agency Visit — "how did you hear about us" (multi-select)
  interestedProjects?: string[];
  interestedQuota?: string | null;
  deletedAt?: string | null;
  deleteReason?: string | null;
  deletedByName?: string | null;
  photos: OfficeVisitPhoto[];
  photoCount?: number;
  agencyName?: string | null;
  agencyCode?: string | null;
  // ── Which report this row belongs in, and the deal behind it (owner, 2026-10-29) ──
  // The server decides both; the page never re-derives them. See api/src/office-visit/activity-scope.ts.
  activityScope?: 'agency' | 'customer' | 'unclassified';
  /** Why a visit is still Pending, in words (server: old-customer.rules reportMissing); empty once Completed. */
  pendingFor?: string[];
  dealId?: string | null;
  dealNo?: string | null;
  dealUnit?: string | null;
  /** True when the visit itself names the deal; false when it was resolved from the customer. */
  dealLinkedByVisit?: boolean;
  /** >0 when the customer has that many deals and the visit names none, so no link is shown. */
  dealAmbiguous?: number;
  saleName?: string | null;
  createdByName?: string | null;
  createdAt: string;
  // ── Old Customer report (2026-12-03) — Walk-in Customer + Old Customer only ──
  // The purchased unit is `bookingId`, the visit report is `note`, the follow-up details/date are
  // `nextAction`/`nextVisitDate` - see api/src/office-visit/old-customer.rules.ts.
  bookingId?: string | null;
  purchasedUnit?: PurchasedUnit | null;
  customerPurposes?: string[];
  customerPurposeOther?: string | null;
  /** null = never asked (every visit before this report existed), not "no" */
  followUpRequired?: boolean | null;
  followUpResponsibleId?: string | null;
  followUpResponsibleName?: string | null;
}

/** A unit the customer bought (or reserved), as the Old Customer section offers it. */
export interface PurchasedUnit {
  /**
   * The deal's id - or, for a sale only Mango has, its key (`mango:<company>:<doc no>`). The server
   * stores a Mango sale as the visit's unit text, never as a deal, so send it back exactly as received.
   */
  bookingId: string;
  bookingNo: string;
  leadId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  projectName: string | null;
  /** Only when the deal has no project: the projects it was interested in, not the one bought */
  interestedProjects?: string[];
  unit: string | null;
  building: string | null;
  floor: string | null;
  propertyType: string | null;
  purchaseStatus: 'purchased' | 'reserved' | null;
  purchaseStatusLabel: string | null;
  /** "Project · Unit X · Property type", made by the server so every screen reads the same */
  label: string;
  /** The deal was deleted since - or the Mango sale is no longer in Mango. */
  dealDeleted: boolean;
  /** A deal entered here, or a sale that exists only in Mango (2026-12-10). */
  source?: 'deal' | 'mango';
}

/** Old Customer - Purpose of Visit. Same keys and order as the server (old-customer.rules.ts). */
export const OLD_CUSTOMER_PURPOSES = [
  { key: 'make_payment', label: 'Make Payment', emoji: '💰' },
  { key: 'sign_contract', label: 'Sign Contract', emoji: '📃' },
  { key: 'construction_progress', label: 'See Construction Progress', emoji: '🏗️' },
  { key: 'documents', label: 'Document / Contract Related', emoji: '📁' },
  { key: 'meet_staff', label: 'Meet Sales / Agency Staff', emoji: '🤝' },
  { key: 'inspection', label: 'Property Inspection', emoji: '🔍' },
  { key: 'ask_property', label: 'Ask About Property / Project', emoji: '❓' },
  { key: 'other', label: 'Other', emoji: '📝' },
] as const;

export const VISIT_REPORT_PLACEHOLDER = "Please describe the customer's visit, discussion, actions taken, payment details, "
  + 'contract updates, construction progress, or follow-up requirements.';

export function oldCustomerPurposeLabel(key: string): string {
  return OLD_CUSTOMER_PURPOSES.find((p) => p.key === key)?.label ?? key;
}

/** Walk-in Customer + Old Customer - the visits that carry the Old Customer report. */
export function isOldCustomerVisit(v: Pick<OfficeVisit, 'purpose' | 'customerKind'>): boolean {
  return (v.purpose ?? '').split(',')[0]?.trim() === 'old_customer' && v.customerKind === 'existing';
}

/** The old-customer purposes in words, with the "Other" text in place of the word Other. */
export function customerPurposesText(v: Pick<OfficeVisit, 'customerPurposes' | 'customerPurposeOther'>): string {
  return (v.customerPurposes ?? [])
    .map((k) => (k === 'other' && v.customerPurposeOther ? `Other: ${v.customerPurposeOther}` : oldCustomerPurposeLabel(k)))
    .join(', ');
}

/** New / Old, in words, for the visit types that ask it. */
export function customerKindLabel(k?: string | null): string {
  return k === 'existing' ? 'Old Customer' : k === 'new' ? 'New Customer' : '';
}

/**
 * The Type cell of the Office Visits report: the visit type, New / Old where it was answered, and an
 * old customer's purposes - so the report says why they came without opening each row.
 */
export function visitTypeText(v: Pick<OfficeVisit, 'purpose' | 'customerKind' | 'customerPurposes' | 'customerPurposeOther'>): string {
  return [purposeLabel(v.purpose), customerKindLabel(v.customerKind), customerPurposesText(v)].filter(Boolean).join(' · ');
}

/** The follow-up an old customer's visit asked for, in words - "No follow-up" is an answer too. */
export function followUpText(v: Pick<OfficeVisit, 'followUpRequired' | 'followUpResponsibleName'>): string {
  if (v.followUpRequired === false) return 'No follow-up';
  if (v.followUpRequired === true) return v.followUpResponsibleName ? `Follow-up by ${v.followUpResponsibleName}` : 'Follow-up needed';
  return '';
}

export interface OfficeVisitInput {
  customerName: string;
  customerPhone?: string;
  agencyId?: string;
  saleId?: string;
  saleIds?: string[];
  leadId?: string;
  purpose: string;
  location: string;
  locationDetail?: string | null;
  note?: string;
  result?: string;
  // null clears it (an old customer's "No follow-up"); undefined leaves whatever is stored alone
  nextAction?: string | null;
  problemHelp?: string;
  nextPlanStatus?: string | null;
  // null clears the choice; undefined leaves whatever is stored alone
  closerId?: string | null;
  agencyStaffId?: string | null;
  nextVisitDate?: string | null;
  nextVisitTime?: string | null;
  // ── Old Customer report — null clears, undefined leaves as stored ──
  bookingId?: string | null;
  customerPurposes?: string[];
  customerPurposeOther?: string | null;
  followUpRequired?: boolean | null;
  followUpResponsibleId?: string | null;
  reportStatus?: string;
  status?: string;
  discussionTopics?: string[];
  customerKind?: string | null; // null clears it when the visit type does not ask
  appointmentStatus?: string;
  broughtCustomer?: string;
  onlineChannel?: string | null;
  newAgencyName?: string;
  heardChannels?: string[];
  interestedProjects?: string[];
  interestedQuota?: string;
  photos?: OfficeVisitPhoto[];
  visitAt?: string;
}

// Interested Quota — same 5 categories as the CRM 360 "Demand — interested project vs quota" chart
export const INTERESTED_QUOTA = ['Thai Quota', 'Thai Company', 'Foreign Quota', 'Sap-Ing-Sith', 'Lease-hold'];

export interface OfficeVisitHistory { at: string; action: string; by: string; changes: string[] }

// Visit-Type sub-choice — shown when Visit Type = Customer: is this a new or an old customer?
export const CUSTOMER_KINDS = [
  { key: 'new', label: 'New Customer' },
  { key: 'existing', label: 'Old Customer' },
] as const;
// Visit-Type sub-choice — shown when Visit Type = Agency (with/without appointment):
// did the agency bring a customer along?
export const BROUGHT_CUSTOMER = [
  { key: 'yes', label: 'Bring Customer' },
  { key: 'no', label: 'Not Bring Customer' },
] as const;

// How the customer arrived / relationship — pick exactly ONE first, then the purposes below unlock.
// Online contact platforms — one shared list (constants/channels.ts). "other" → free-text.
export { ONLINE_CHANNELS, ONLINE_CHANNEL_KEYS, channelLabel, channelOptions } from '../constants/channels';

export const ENTRY_TYPES = [
  { key: 'old_customer', label: 'Walk-in Customer', emoji: '🔁' },          // walk-in customer (matches CRM 360 "Walk-in"); new/old sub-choice below
  { key: 'agency_appointment', label: 'Agency with Appointment', emoji: '🤝' },
  { key: 'agency_no_appointment', label: 'Agency without Appointment', emoji: '🏢' },
  { key: 'new_agency', label: 'New Agency Visit', emoji: '🌱' },                  // prospective agency, not yet in the master list
  { key: 'online', label: 'Online', emoji: '💻' },
  { key: 'direct_call', label: 'Direct Call', emoji: '📞' },                     // Direct Customer → Call (new/old sub-choice below)
] as const;

// New Agency Visit — "How did you hear about us?" (multi-select). Aligned with the Agency
// Acquisition board's source options so the two can reconcile later.
export const HEARD_CHANNELS = [
  'Walk-in / passed by office', 'Road Advertisement', 'Facebook', 'Instagram', 'TikTok',
  'YouTube', 'Google search', 'Company website', 'Referral — agency', 'Referral — customer',
  'GTG staff contact', 'Other',
];
// legacy keys from older records — resolve to a label but not shown as options
const LEGACY_ENTRY: Record<string, string> = {
  walk_in: 'Old Customer', repeat_customer: 'Old Customer',
  agency_brings: 'Agency with Appointment', agency: 'Agency without Appointment',
};
export const ENTRY_KEYS: readonly string[] = [...ENTRY_TYPES.map((e) => e.key), ...Object.keys(LEGACY_ENTRY)];

/**
 * Who is OFFERED the Edit button on an office-visit report: management, an Agency Support Manager
 * or Businessman, or somebody on the visit itself (who recorded it, or one of its sales).
 *
 * One function because two screens now offer that button - the Office Visits page, and the report
 * summary inside CRM 360 (2026-12-03). It only hides a button: `PATCH /office-visits/:id` decides
 * for real (`assertOfficeVisitAccess`), so a wrong answer here is a refused save, never an edit.
 */
export function canEditOfficeVisit(
  user: { id?: string; role?: string; employee?: { position?: string | null } | null } | null | undefined,
  v: Pick<OfficeVisit, 'createdById' | 'saleId' | 'saleIds'>,
): boolean {
  if (!user) return false;
  if (['manager', 'super_admin', 'admin'].includes(user.role ?? '')) return true;
  if (['agency_support_manager', 'businessman'].includes(user.employee?.position ?? '')) return true;
  return v.createdById === user.id || v.saleId === user.id || (v.saleIds?.includes(user.id ?? '') ?? false);
}

// Purpose of Visit in the Office
export const PURPOSES = [
  { key: 'buy_condo', label: 'Buy condo', emoji: '🏢' },
  { key: 'payment_condo', label: 'Payment for condo', emoji: '💰' },
  { key: 'buy_villa', label: 'Buy villa', emoji: '🏡' },
  { key: 'payment_villa', label: 'Payment for villa', emoji: '💰' },
  { key: 'video_call', label: 'Video call with Customer', emoji: '📹' },
  { key: 'orientation', label: 'Project Orientation', emoji: '📚' },
  { key: 'request_materials', label: 'Request for Marketing Materials', emoji: '📦' },
  { key: 'request_advertising', label: 'Request for Advertising Support', emoji: '📣' },
  { key: 'sign_agreement', label: 'Sign agency agreement', emoji: '✍️' },
  { key: 'sign_vip', label: 'Sign VIP Offer', emoji: '⭐' },
  { key: 'sign_reservation', label: 'Sign Reservation', emoji: '📝' },
  { key: 'sign_contract', label: 'Sign Contract', emoji: '📃' },
  { key: 'sign_transfer', label: 'Sign documents for Transfer Ownership', emoji: '🔑' },
  { key: 'sign_other', label: 'Sign other Documents', emoji: '🖊️' },
  { key: 'collect_docs', label: 'Collect Signed Documents', emoji: '📥' },
  { key: 'meet_management', label: 'Meet Management', emoji: '🤝' },
  { key: 'collect_cheque', label: 'Collect Cheque', emoji: '💵' },
  { key: 'submit_commission_docs', label: 'Submit Documents for Commission', emoji: '💼' },
  { key: 'make_media_project', label: 'Make Photo/Video for Project', emoji: '📸' },
  { key: 'collect_receipt', label: 'Collect Receipt', emoji: '📄' },
  // owner, 2027-01-02: "Walk-In customers comes just to see Units but now they have no intensions to Buy"
  { key: 'walk_in_viewing', label: 'Walk-in: just viewing units, not buying yet', emoji: '🚶' },
] as const;

/**
 * Where a visit was, picked with one tap (owner, 2026-12-30: "Show the location of meeting example
 * marina office or loveit showroom or agency office location. Or projects location. Pin" and "Its
 * need to be easy not complicated and fast adding"). The same list the server accepts
 * (api/src/office-visit/visit-place.rules.ts); Marina Office is the default. Branch is no longer
 * offered; the visits that have it keep it.
 */
export const LOCATIONS = [
  { key: 'office', label: 'Marina Office' },
  { key: 'showroom', label: 'Love It Showroom' },
  { key: 'agency', label: 'Agency office' },
  { key: 'project', label: 'Project' },
  { key: 'branch', label: 'Branch' },
] as const;
/** The places a form offers: every one but the retired Branch. */
export const PICKABLE_LOCATIONS = LOCATIONS.filter((l) => l.key !== 'branch');

// purpose อาจเก็บหลายหัวข้อคั่นด้วย comma (entry type + purposes) → แสดงรวมกัน
const ALL_PURPOSES: readonly { key: string; label: string; emoji: string }[] = [...ENTRY_TYPES, ...PURPOSES];
export function purposeLabel(k: string) {
  const parts = (k ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!parts.length) return k ?? '';
  return parts.map((x) => ALL_PURPOSES.find((p) => p.key === x)?.label ?? LEGACY_ENTRY[x] ?? x).join(' · ');
}
export function purposeEmoji(k: string) {
  const first = (k ?? '').split(',')[0]?.trim();
  return ALL_PURPOSES.find((p) => p.key === first)?.emoji ?? '📌';
}

export const officeVisitsApi = {
  list: (params?: Record<string, string>) =>
    api.get<OfficeVisit[]>('/office-visits', { params }).then((r) => r.data),
  get: (id: string) => api.get<OfficeVisit>(`/office-visits/${id}`).then((r) => r.data),
  history: (id: string) => api.get<OfficeVisitHistory[]>(`/office-visits/${id}/history`).then((r) => r.data),
  create: (dto: OfficeVisitInput) => api.post<OfficeVisit>('/office-visits', dto).then((r) => r.data),
  update: (id: string, dto: Partial<OfficeVisitInput>) =>
    api.patch<OfficeVisit>(`/office-visits/${id}`, dto).then((r) => r.data),
  complete: (id: string) => api.post<OfficeVisit>(`/office-visits/${id}/complete`).then((r) => r.data),
  /** Old Customer: units the customer bought, searched by customer name, phone, project or unit. */
  /** `leadId`, `name` and `phone` are the visit's customer: their units are listed for whoever records the visit. */
  purchasedUnits: (q: string, leadId?: string, name?: string, phone?: string) =>
    api.get<PurchasedUnit[]>('/office-visits/purchased-units', {
      params: { q: q || undefined, leadId: leadId || undefined, name: name?.trim() || undefined, phone: phone?.trim() || undefined },
    }).then((r) => r.data),
  remove: (id: string, reason: string) => api.delete(`/office-visits/${id}`, { data: { reason } }).then((r) => r.data),
  uploadPhoto: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return api
      .post<OfficeVisitPhoto>('/office-visits/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
      .then((r) => r.data);
  },
};

/**
 * Where the next plan has got to. Four words or nothing - the server refuses anything else, and a
 * status that can be free text stops being a status the first time somebody types a sentence.
 */
export const NEXT_PLAN_STATUSES = [
  { key: 'planned', label: 'Planned' },
  { key: 'in_progress', label: 'In progress' },
  { key: 'done', label: 'Done' },
  { key: 'cancelled', label: 'Cancelled' },
] as const;

export function nextPlanStatusLabel(k?: string | null): string {
  if (!k) return '-';
  return NEXT_PLAN_STATUSES.find((s) => s.key === k)?.label ?? k;
}

/**
 * The two reports the owner asked to separate (2026-10-29), plus the rows that fit neither.
 *
 * The SERVER decides which group a row is in (`activityScope`, from the entry token — see
 * api/src/office-visit/activity-scope.ts). This list only names the groups for the filter, so the
 * page cannot drift into a second opinion about what counts as an agency activity.
 */
export const ACTIVITY_SCOPES = [
  { key: 'all', label: 'All activities', hint: 'Agency and customer together, as before' },
  { key: 'agency', label: 'Agency activities', hint: 'Agency with or without appointment, and new agencies' },
  { key: 'customer', label: 'Customer activities', hint: 'Walk-in customers, calls and online contacts' },
  { key: 'unclassified', label: 'Not classified', hint: 'Rows whose visit type was never recorded' },
] as const;

export type ActivityScopeFilter = typeof ACTIVITY_SCOPES[number]['key'];

export const scopeLabel = (k: ActivityScopeFilter): string =>
  ACTIVITY_SCOPES.find((s) => s.key === k)?.label ?? 'All activities';

/**
 * The Closer cell, in words. An inherited name is marked as inherited everywhere it is written —
 * "Anna" and "Anna (deal closer)" are different claims, and the report must not blur them.
 */
export function closerText(v: Pick<OfficeVisit, 'closerName' | 'closerSource'>): string {
  if (!v.closerName) return '-';
  return v.closerSource === 'deal' ? `${v.closerName} (deal closer)` : v.closerName;
}

/** The Deal cell, in words. Says why there is no link rather than printing a bare dash. */
export function dealText(v: Pick<OfficeVisit, 'dealNo' | 'dealUnit' | 'dealAmbiguous'>): string {
  if (v.dealNo) return v.dealUnit ? `${v.dealNo} · ${v.dealUnit}` : v.dealNo;
  if (v.dealAmbiguous && v.dealAmbiguous > 1) return `${v.dealAmbiguous} deals — not linked`;
  return '-';
}

/**
 * A visit's status in words. Pending says WHAT it still needs (owner, 2026-12-10: "Lennie already
 * made the report but it still shows as pending"): e.g. "Pending: follow-up time" when the report
 * is written but its follow-up has no time yet.
 */
export function visitStatusText(v: Pick<OfficeVisit, 'status' | 'pendingFor'>): string {
  if (v.status === 'completed') return '✓ Completed';
  const need = v.pendingFor ?? [];
  return need.length ? `● Pending: ${need.join(', ')}` : '● Pending';
}
