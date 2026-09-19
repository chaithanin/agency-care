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
  nextVisitDate?: string | null;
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
  saleName?: string | null;
  createdByName?: string | null;
  createdAt: string;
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
  nextAction?: string;
  nextVisitDate?: string;
  reportStatus?: string;
  status?: string;
  discussionTopics?: string[];
  customerKind?: string;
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
// Online contact platforms — same canonical list as Lead Registration. "other" → free-text.
export const ONLINE_CHANNELS: { value: string; label: string }[] = [
  { value: 'facebook', label: 'Facebook' },
  { value: 'instagram', label: 'Instagram' },
  { value: 'google_ads', label: 'Google Ads (Website)' },
  { value: 'direct_call', label: 'Direct Call' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'line', label: 'LINE' },
  { value: 'line_official', label: 'LINE Official' },
  { value: 'tiktok', label: 'Tiktok' },
  { value: 'telegram', label: 'Telegram' },
  { value: 'other', label: 'Other' },
];
export const ONLINE_CHANNEL_KEYS = new Set(ONLINE_CHANNELS.map((c) => c.value));
// Display a stored channel value: canonical key → label; free-text → shown as-is.
export function channelLabel(v?: string | null): string {
  if (!v) return '';
  return ONLINE_CHANNELS.find((c) => c.value === v)?.label ?? v;
}

export const ENTRY_TYPES = [
  { key: 'old_customer', label: 'Walk-in Customer', emoji: '🔁' },          // walk-in customer (matches CRM 360 "Walk-in"); new/old sub-choice below
  { key: 'agency_appointment', label: 'Agency with Appointment', emoji: '🤝' },
  { key: 'agency_no_appointment', label: 'Agency without Appointment', emoji: '🏢' },
  { key: 'new_agency', label: 'New Agency Visit', emoji: '🌱' },                  // prospective agency, not yet in the master list
  { key: 'online', label: 'Online', emoji: '💻' },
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
] as const;

export const LOCATIONS = [
  { key: 'office', label: 'Office' },
  { key: 'project', label: 'Project' },
  { key: 'branch', label: 'Branch' },
] as const;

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
  remove: (id: string, reason: string) => api.delete(`/office-visits/${id}`, { data: { reason } }).then((r) => r.data),
  uploadPhoto: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return api
      .post<OfficeVisitPhoto>('/office-visits/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
      .then((r) => r.data);
  },
};
