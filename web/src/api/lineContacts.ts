import { api } from './client';

export interface LineContactRow {
  id: string; lineUserId: string; displayName: string | null; pictureUrl: string | null;
  phone: string | null; email: string | null; status: string; tags: string[];
  followedAt: string; lastInteractionAt: string | null;
  types: string[];          // every role, not just one
  company: string | null;   // agency name from an `agency` role
  unclassified: boolean;
}
export interface LineContactRole {
  id: string; contactType: string;
  customerLeadId: string | null; agencyId: string | null; employeeId: string | null;
  position: string | null; assignedSellerId: string | null;
  classifiedById: string | null; classifiedAt: string | null;
  agencyName: string | null; customerLeadName: string | null; employeeName: string | null; assignedSellerName: string | null;
}
export interface LineContactDetail extends Omit<LineContactRow, 'types' | 'company'> {
  language: string | null; nationality: string | null; projectInterest: string[];
  unfollowedAt: string | null;
  roles: LineContactRole[];
}
export interface AudienceResult {
  contacts: { id: string; lineUserId: string; displayName: string | null; pictureUrl: string | null; matchedRoles: string[] }[];
  total: number;
  byType: Record<string, number>;
  excluded: { blocked: number; inactive: number; unclassified: number };
}
export interface LineCounters {
  all: number; sales: number; customer: number; agency: number; unclassified: number; overlapNote: string;
}
export interface AudienceQuery {
  audienceType: string;
  audienceFilter?: Record<string, unknown>;
  includeUnclassified?: boolean;
  broadcastType?: string;
}

export const lineContacts = {
  counters: () => api.get<LineCounters>('/line-contacts/counters').then((r) => r.data),
  list: (params: Record<string, string>) => api.get<LineContactRow[]>('/line-contacts', { params }).then((r) => r.data),
  detail: (id: string) => api.get<LineContactDetail>(`/line-contacts/${id}`).then((r) => r.data),
  possibleLeads: (id: string) =>
    api.get<{ id: string; name: string; phone: string | null; matchedBy: string }[]>(`/line-contacts/${id}/possible-leads`).then((r) => r.data),
  addRole: (id: string, body: Record<string, unknown>) => api.post<LineContactDetail>(`/line-contacts/${id}/roles`, body).then((r) => r.data),
  removeRole: (id: string, roleId: string) => api.delete<LineContactDetail>(`/line-contacts/${id}/roles/${roleId}`).then((r) => r.data),
  addTag: (ids: string[], tag: string) => api.post('/line-contacts/tags', { ids, tag }).then((r) => r.data),
  audienceCount: (q: AudienceQuery) => api.post<Omit<AudienceResult, 'contacts'>>('/line-contacts/audience/count', q).then((r) => r.data),
  audiencePreview: (q: AudienceQuery) => api.post<AudienceResult>('/line-contacts/audience/preview', q).then((r) => r.data),
};

export const TYPE_COLORS: Record<string, 'primary' | 'success' | 'warning' | 'info' | 'default'> = {
  sales: 'info', customer: 'success', agency: 'primary', partner: 'warning', other: 'default',
};
