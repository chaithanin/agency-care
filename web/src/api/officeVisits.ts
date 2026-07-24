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
  photos?: OfficeVisitPhoto[];
  visitAt?: string;
}

export const PURPOSES = [
  { key: 'walk_in', label: 'Walk-in', emoji: '🚶' },
  { key: 'appointment', label: 'Appointment', emoji: '📅' },
  { key: 'payment', label: 'Payment', emoji: '💰' },
  { key: 'document', label: 'Document', emoji: '📄' },
  { key: 'inspection', label: 'Follow-up', emoji: '🔍' },
  { key: 'other', label: 'Other', emoji: '📌' },
] as const;

export const LOCATIONS = [
  { key: 'office', label: 'Office' },
  { key: 'project', label: 'Project' },
  { key: 'branch', label: 'Branch' },
] as const;

export function purposeLabel(k: string) {
  return PURPOSES.find((p) => p.key === k)?.label ?? k;
}
export function purposeEmoji(k: string) {
  return PURPOSES.find((p) => p.key === k)?.emoji ?? '📌';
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
