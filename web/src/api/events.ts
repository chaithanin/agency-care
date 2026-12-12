import { api } from './client';

export type Lang = 'th' | 'en';
export interface PublicEvent {
  id: string; slug: string; code: string; nameTh: string; nameEn: string; descriptionTh?: string | null; descriptionEn?: string | null;
  venue?: string | null; bannerUrl?: string | null; mapUrl?: string | null; startsAt: string; endsAt: string; status: string; seatsLeft: number;
  registrationDeadline?: string | null; requireApproval: boolean; waitlistEnabled: boolean; maxCompanions: number;
  customFields?: { key: string; labelTh?: string; labelEn?: string; required?: boolean }[];
  categories?: { id: string; code: string; nameTh: string; nameEn: string }[];
}
export interface RegisterResult { registrationId: string; status: 'pending' | 'confirmed' | 'waitlisted'; accessKey: string }
export interface Ticket { attendeeId: string; name: string; isPrimary: boolean; ticketId: string | null; status: string; qrDataUrl: string | null; checkedIn: boolean; expiresAt?: string | null }
export interface MyTickets { registrationId: string; status: string; event: { nameTh: string; nameEn: string; startsAt: string; venue?: string | null }; tickets: Ticket[] }
export interface AdminEvent extends PublicEvent { capacity: number; seatsUsed: number; settings?: Record<string, unknown> }
export type CheckinResult = 'SUCCESS' | 'ALREADY_CHECKED_IN' | 'INVALID_TICKET' | 'WRONG_EVENT' | 'CANCELLED' | 'REVOKED' | 'PENDING_APPROVAL' | 'EXPIRED' | string;
export interface ScanOutcome { result: CheckinResult; color?: string; attendee?: { id?: string; name?: string; category?: string; company?: string }; firstCheckedInAt?: string; firstDevice?: string }

export const pub = {
  list: () => api.get<PublicEvent[]>('/public/events').then((r) => r.data),
  get: (slug: string) => api.get<PublicEvent>(`/public/events/${encodeURIComponent(slug)}`).then((r) => r.data),
  register: (slug: string, body: Record<string, unknown>) => api.post<RegisterResult>(`/public/events/${encodeURIComponent(slug)}/register`, body).then((r) => r.data),
  mine: (id: string, k: string) => api.get<MyTickets>(`/public/registrations/${encodeURIComponent(id)}`, { params: { k } }).then((r) => r.data),
  rsvp: (invId: string, response: 'yes' | 'no' | 'maybe') => api.post(`/public/invitations/${encodeURIComponent(invId)}/rsvp`, { response }).then((r) => r.data),
};

export const ev = {
  enabled: () => api.get('/events').then(() => true, () => false),
  list: () => api.get<AdminEvent[]>('/events').then((r) => r.data),
  get: (id: string) => api.get<AdminEvent>(`/events/${id}`).then((r) => r.data),
  create: (b: Record<string, unknown>) => api.post<AdminEvent>('/events', b).then((r) => r.data),
  update: (id: string, b: Record<string, unknown>) => api.patch<AdminEvent>(`/events/${id}`, b).then((r) => r.data),
  setStatus: (id: string, status: string) => api.post(`/events/${id}/status`, { status }).then((r) => r.data),
  dashboard: (id: string) => api.get(`/events/${id}/dashboard`).then((r) => r.data),
  metricsDetail: (id: string, kind: string, owner?: string | null) => api.get<DrillRow[]>(`/events/${id}/metrics/detail`, { params: { kind, ...(owner === 'none' ? { owner: 'none' } : owner ? { ownerId: owner } : {}) } }).then((r) => r.data),
  metrics: (id: string) => api.get(`/events/${id}/metrics`).then((r) => r.data),
  registrations: (id: string, status?: string) => api.get(`/events/${id}/registrations`, { params: { status } }).then((r) => r.data),
  approve: (rid: string) => api.post(`/events/registrations/${rid}/approve`).then((r) => r.data),
  cancel: (rid: string) => api.post(`/events/registrations/${rid}/cancel`).then((r) => r.data),
  invitations: (id: string) => api.get(`/events/${id}/invitations`).then((r) => r.data),
  invite: (id: string, b: Record<string, unknown>) => api.post(`/events/${id}/invitations`, b).then((r) => r.data),
  inviteBulk: (id: string, rows: Record<string, unknown>[], send: boolean) => api.post(`/events/${id}/invitations/bulk`, { rows, send }).then((r) => r.data),
  rsvp: (iid: string, response: string) => api.post(`/events/invitations/${iid}/rsvp`, { response }).then((r) => r.data),
  devices: (id: string) => api.get(`/events/${id}/devices`).then((r) => r.data),
  addDevice: (id: string, name: string) => api.post(`/events/${id}/devices`, { name }).then((r) => r.data),
  scan: (id: string, token: string, deviceId?: string) => api.post<ScanOutcome>(`/events/${id}/checkin/scan`, { token, deviceId }).then((r) => r.data),
  manual: (id: string, attendeeId: string, deviceId?: string) => api.post<ScanOutcome>(`/events/${id}/checkin/manual`, { attendeeId, deviceId }).then((r) => r.data),
  sync: (id: string, scans: { token: string; scannedAt: string }[], deviceId?: string) => api.post(`/events/${id}/checkin/sync`, { scans, deviceId }).then((r) => r.data),
  stats: (id: string) => api.get<{ expected: number; checkedIn: number; duplicateAttempts: number }>(`/events/${id}/checkin/stats`).then((r) => r.data),
  walkin: (id: string, b: Record<string, unknown>) => api.post(`/events/${id}/walkins`, b).then((r) => r.data),
  salesReport: (id: string) => api.get(`/events/${id}/reports/sales`).then((r) => r.data),
  /** CSV/XLSX download through the authenticated client (the file is built server-side, audited). */
  download: async (path: string, filename: string) => {
    const r = await api.get(path, { responseType: 'blob' });
    const url = URL.createObjectURL(r.data as Blob);
    const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  },
};

/** The server's typed errors are {error, message}; fall back to a generic text. */
export function evErr(e: unknown): { code: string; message: string } {
  const d = (e as { response?: { data?: { error?: string; message?: string } } })?.response?.data;
  return { code: d?.error ?? 'ERROR', message: d?.message ?? 'Something went wrong' };
}

// English unless a page passes the guest's language (the public pages do); the staff pages are English.
export const fmtDate = (s: string, lang: Lang = 'en') =>
  new Date(s).toLocaleString(lang === 'th' ? 'th-TH' : 'en-GB', { timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short' });

export type DrillRow = { name: string; phone: string | null; email: string | null; company: string | null; owner: string; status: string; at: string; note: string };
