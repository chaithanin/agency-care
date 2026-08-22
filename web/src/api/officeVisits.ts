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
  leadId?: string;
  purpose: string;
  location: string;
  locationDetail?: string;
  note?: string;
  result?: string;
  nextAction?: string;
  nextVisitDate?: string;
  reportStatus?: string;
  status?: string;
  discussionTopics?: string[];
  customerKind?: string;
  appointmentStatus?: string;
  photos?: OfficeVisitPhoto[];
  visitAt?: string;
}

// CRM 360° Discussion insight — topics customers actually talked about (multi-select)
export const DISCUSSION_TOPICS = ['Price', 'Promotion', 'Payment plan', 'Unit selection', 'Investment', 'Site visit', 'Booking', 'Competitor'];

// CRM 360° visitor flow — new vs existing customer
export const CUSTOMER_KINDS = [
  { key: 'new', label: 'New Customer' },
  { key: 'existing', label: 'Existing / Old Customer' },
] as const;
// CRM 360° appointment status — outcome when an appointment was scheduled (default: showed)
export const APPOINTMENT_STATUSES = [
  { key: 'showed', label: 'Showed up' },
  { key: 'cancelled', label: 'Cancelled' },
  { key: 'no_show', label: 'No-show' },
] as const;

// How the customer arrived / relationship — pick exactly ONE first, then the purposes below unlock.
export const ENTRY_TYPES = [
  { key: 'old_customer', label: 'Old Customer', emoji: '🔁' },              // old/repeat customer visiting the office
  { key: 'agency_appointment', label: 'Agency with Appointment', emoji: '🤝' },
  { key: 'agency_no_appointment', label: 'Agency without Appointment', emoji: '🏢' },
  { key: 'online', label: 'Online', emoji: '💻' },
] as const;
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
  create: (dto: OfficeVisitInput) => api.post<OfficeVisit>('/office-visits', dto).then((r) => r.data),
  update: (id: string, dto: Partial<OfficeVisitInput>) =>
    api.patch<OfficeVisit>(`/office-visits/${id}`, dto).then((r) => r.data),
  complete: (id: string) => api.post<OfficeVisit>(`/office-visits/${id}/complete`).then((r) => r.data),
  remove: (id: string) => api.delete(`/office-visits/${id}`).then((r) => r.data),
  uploadPhoto: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return api
      .post<OfficeVisitPhoto>('/office-visits/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
      .then((r) => r.data);
  },
};
