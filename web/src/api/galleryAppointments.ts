import { api } from './client';
import { meetingTypeColor, meetingTypeLabel } from './appointmentKinds';

// Gallery Appointments — bookings for an Agency or a Direct Customer to meet us at Marina Office, in
// an Online Meeting, or on a Project Visit. The keys match the API (api/src/appointment/gallery.rules.ts)
// and the office-visit form, so an arrival can become a visit without re-typing anything.

export const MEETING_MODES = [
  { key: 'marina_office', label: 'Visit Marina Office', short: 'Marina Office', color: '#0F766E' },
  { key: 'online_meeting', label: 'Online Meeting', short: 'Online Meeting', color: '#0369A1' },
  { key: 'project_visit', label: 'Project Visit', short: 'Project Visit', color: '#B45309' },
] as const;
export type MeetingMode = (typeof MEETING_MODES)[number]['key'];
export const MAX_PROJECTS = 3;

export function meetingModeLabel(m?: string | null): string {
  return MEETING_MODES.find((x) => x.key === m)?.label ?? '';
}
export function meetingModeColor(m?: string | null): string {
  return MEETING_MODES.find((x) => x.key === m)?.color ?? '#2563EB';
}

/**
 * The kind chip for a list that shows BOTH kinds of appointment — My Day and the Dashboard's Today
 * card, since `myDay()` and `today()` stopped filtering on `meetingMode`.
 *
 * `meetingModeLabel(null)` is '' by design (it is asked for a gallery mode and there is none), so a
 * list that calls it for every row prints a coloured chip with no word in it on the old-form rows.
 * These two put the old form's own description there instead.
 */
export function apptKindLabel(a: { meetingMode?: string | null; meetingType?: string | null }): string {
  return a.meetingMode ? meetingModeLabel(a.meetingMode) : meetingTypeLabel(a.meetingType);
}
export function apptKindColor(a: { meetingMode?: string | null; meetingType?: string | null }): string {
  return a.meetingMode ? meetingModeColor(a.meetingMode) : meetingTypeColor(a.meetingType);
}

/** "Agency" or "Direct · Online · Facebook" — who is coming, in one line. */
export function sourceLabel(a: { source?: string | null; directChannel?: string | null }, channel?: string): string {
  if (a.source === 'agency') return 'Agency';
  if (a.source === 'direct') {
    if (a.directChannel === 'call') return 'Direct · Call';
    return channel ? `Direct · Online · ${channel}` : 'Direct · Online';
  }
  return '';
}

export interface Named { id: string; name: string }

export interface GalleryEvent {
  id: string;
  action: 'created' | 'updated' | 'reassigned' | 'postponed' | 'cancelled' | 'no_show' | string;
  changes: Record<string, [unknown, unknown]> | null;
  reason: string | null;
  at: string;
  by: Named;
}

/** What the "Arrived" button says, by meeting type. */
export const ARRIVAL_LABEL: Record<string, string> = {
  marina_office: 'Customer arrived',
  online_meeting: 'Meeting started',
  project_visit: 'Visit started',
};
/**
 * What the Arrived button says for this row. Only ever shown where `canArriveNow` already said yes,
 * which means `meetingMode` is set — but the lists hold old-form rows too, so it is asked safely
 * rather than indexed with a value that can be null.
 */
export function arrivalLabel(a: { meetingMode?: string | null }): string {
  return (a.meetingMode ? ARRIVAL_LABEL[a.meetingMode] : undefined) ?? 'Customer arrived';
}

export interface GalleryAppointment {
  id: string;
  apptNo: string;
  status: string;
  arrivedAt: string | null;
  /** The office visit "Arrived" created — its report is completed on My Day. */
  visit: { id: string; visitNo: string; reportDone: boolean; undoable: boolean } | null;
  /**
   * NULL for an appointment from the old U/V/C/B form. The lists that show both kinds (My Day, the
   * Dashboard's Today card) receive those rows, so this is nullable on purpose — widening it is
   * what makes TypeScript point at every place that assumed a gallery row.
   */
  meetingMode: MeetingMode | null;
  /** The old form's own description of the row, used for its chip when meetingMode is null. */
  apptType: string;
  meetingType: string;
  source: 'agency' | 'direct';
  directChannel: 'online' | 'call' | null;
  onlineChannel: string | null;
  agency: { id: string; name: string; code: string | null } | null;
  lead: { id: string; name: string | null } | null;
  customerName: string | null;
  contactPerson: string | null;
  contactPhone: string | null;
  bringsCustomer: 'yes' | 'no' | null;
  customerKind: 'new' | 'existing' | null;
  purposes: string[];
  projects: Named[];
  apptDate: string; // YYYY-MM-DD, Bangkok
  startTime: string; // ISO
  endTime: string; // ISO
  sale: Named | null;
  closer: Named | null;
  coSales: Named[];
  createdBy: Named;
  notes: string | null;
  cancelReason: string | null;
  postponeCount: number;
  originalStartTime: string | null;
  createdAt: string;
  events?: GalleryEvent[];
  /**
   * Set when the slot is shown but its customer is not this person's (owner, 2026-12-10): the
   * server has blanked the customer, agency, contact and notes. Only a manager or the people on the
   * appointment may edit it.
   */
  identityHidden?: boolean;
}

/** What the form sends. Hidden fields are cleared before sending, so the server sees what the person saw. */
export interface GalleryPayload {
  meetingMode: MeetingMode | '';
  source: 'agency' | 'direct' | '';
  agencyId?: string | null;
  directChannel?: 'online' | 'call' | '' | null;
  onlineChannel?: string | null;
  leadId?: string | null;
  customerName?: string | null;
  contactPerson?: string | null;
  contactPhone?: string | null;
  bringsCustomer?: 'yes' | 'no' | '' | null;
  customerKind?: 'new' | 'existing' | '' | null;
  purposes: string[];
  projectIds: string[];
  apptDate?: string;
  startTime?: string;
  endTime?: string | null;
  saleId: string;
  closerId?: string | null;
  coSaleIds: string[];
  notes?: string | null;
}

export interface LeadOption {
  id: string; name: string; phone: string | null; leadType: string | null; onlineChannel: string | null;
  agencyId: string | null; hasSoldDeal: boolean; customerKind: 'new' | 'existing';
}

export const galleryApi = {
  list: (params: Record<string, string | number | undefined>) =>
    api.get<{ total: number; items: GalleryAppointment[] }>('/gallery-appointments', { params }).then((r) => r.data),
  get: (id: string) => api.get<GalleryAppointment>(`/gallery-appointments/${id}`).then((r) => r.data),
  leadOptions: (search: string) =>
    api.get<LeadOption[]>('/gallery-appointments/lead-options', { params: { search } }).then((r) => r.data),
  create: (body: GalleryPayload) => api.post<GalleryAppointment>('/gallery-appointments', body).then((r) => r.data),
  update: (id: string, body: GalleryPayload) => api.patch<GalleryAppointment>(`/gallery-appointments/${id}`, body).then((r) => r.data),
  postpone: (id: string, body: { apptDate: string; startTime: string; endTime?: string | null; reason: string }) =>
    api.post<GalleryAppointment>(`/gallery-appointments/${id}/postpone`, body).then((r) => r.data),
  cancel: (id: string, reason: string) =>
    api.post<GalleryAppointment>(`/gallery-appointments/${id}/cancel`, { reason }).then((r) => r.data),
  noShow: (id: string, reason?: string) =>
    api.post<GalleryAppointment>(`/gallery-appointments/${id}/no-show`, { reason }).then((r) => r.data),
  arrive: (id: string, body: { bringsCustomer?: 'yes' | 'no'; customerName?: string | null; customerKind?: 'new' | 'existing' }) =>
    api.post<GalleryAppointment>(`/gallery-appointments/${id}/arrive`, body).then((r) => r.data),
  undoArrival: (id: string, reason: string) =>
    api.post<GalleryAppointment>(`/gallery-appointments/${id}/undo-arrival`, { reason }).then((r) => r.data),
  today: () => api.get<GalleryToday>('/gallery-appointments/today').then((r) => r.data),
  stats: (from?: string, to?: string) =>
    api.get<GalleryStats>('/gallery-appointments/stats', { params: { from, to } }).then((r) => r.data),
  /** The appointments one period figure counted — the list a figure on the Dashboard opens. */
  statsRecords: (figure: string, from: string, to: string) =>
    api.get<GalleryFigureRecords>('/gallery-appointments/stats/records', { params: { figure, from, to } }).then((r) => r.data),
  myDay: (saleId?: string) =>
    api.get<GalleryAppointment[]>('/gallery-appointments/my-day', { params: saleId ? { saleId } : {} }).then((r) => r.data),
};

// ── Dashboard ───────────────────────────────────────────────────────────────────

/** The chip on the Dashboard. "Late" is a label only — it never changes the appointment. */
export type DisplayStatus = 'upcoming' | 'late' | 'postponed' | 'arrived' | 'no_show' | 'cancelled';
export const DISPLAY_STATUS: Record<DisplayStatus, { label: string; color: string; bg: string }> = {
  upcoming: { label: 'Upcoming', color: '#2563EB', bg: '#EFF6FF' },
  postponed: { label: 'Postponed', color: '#B45309', bg: '#FFFBEB' },
  late: { label: 'Late', color: '#DC2626', bg: '#FEF2F2' },
  arrived: { label: 'Arrived', color: '#15803D', bg: '#F0FDF4' },
  no_show: { label: 'No-show', color: '#6B7280', bg: '#F3F4F6' },
  cancelled: { label: 'Cancelled', color: '#475569', bg: '#F1F5F9' },
};

export interface GalleryToday {
  date: string;
  figures: { booked: number; arrived: number; toCome: number; late: number; noShow: number; cancelled: number; movedAway: number };
  items: (GalleryAppointment & { display: DisplayStatus })[];
}

export interface Rate { count: number; of: number; pct: number | null }
export interface GalleryStats {
  from: string; to: string;
  booked: number; cancelled: number; arrived: number; noShow: number;
  showUp: Rate; postponeRate: Rate; cancelRate: Rate;
  bySource: { agency: number; online: number; call: number };
  byMode: Record<string, number>;
  bySale: { saleId: string; name: string; booked: number; arrived: number }[];
  funnel: { booked: number; arrived: number; arrivedWithLead: number; deal: number; sold: number };
  latestReasons: { action: string; reason: string | null; at: string; apptNo: string | null; by: string }[];
}

/**
 * The visit report of an appointment in a figure list (api gallery-stats.rules.ts `figureReport`).
 * Its words are only there for someone who may open the visit itself (`mayRead`).
 */
export interface FigureReport {
  visitId: string; visitNo: string;
  /** completed on My Day */
  done: boolean;
  mayRead: boolean;
  topics: string | null; result: string | null; nextPlan: string | null;
  /** yyyy-mm-dd */
  nextDate: string | null;
  photoCount: number;
}

/** The appointments behind one period figure; `total` can pass `items.length` past the newest 500. */
export interface GalleryFigureRecords {
  from: string; to: string; figure: string; total: number;
  /** `report` is null when there is no visit (not arrived) or the customer is not one of yours */
  items: (GalleryAppointment & { display: DisplayStatus; report: FigureReport | null })[];
}

/** Arrival can be recorded on the appointment's own day, while it is still open. */
/**
 * Whether the Arrived button may be offered at all.
 *
 * `meetingMode` is part of the gate, not just the status and the date: arriving posts to
 * /gallery-appointments/:id/arrive, which refuses an appointment from the old U/V/C/B form with
 * "This is an appointment from the old form. Open it from the Appointments page." Those rows reach
 * these lists now — the Dashboard's Today card since #315, My Day since this change — so a gate on
 * status alone would offer a button whose only possible outcome is that error.
 */
export function canArriveNow(a: Pick<GalleryAppointment, 'status' | 'apptDate' | 'meetingMode'>): boolean {
  return !!a.meetingMode && ['pending', 'confirmed'].includes(a.status) && a.apptDate === bkkDate();
}

/** HH:mm, Bangkok wall clock. */
export function bkkTime(iso?: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false });
}
/** YYYY-MM-DD, Bangkok. */
export function bkkDate(d: Date | string = new Date()): string {
  return new Date(d).toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
}
