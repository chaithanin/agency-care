import { api } from './client';

export interface RioStatus {
  configured: boolean;
  contacts: number;
  matched: number;
  lastSync: { at: string; finishedAt: string | null; ok: boolean; fetched: number; error: string | null } | null;
}
export interface RioContact {
  id: number; name: string; phone: string | null; email: string | null;
  lifecycle: string | null; status: string | null; assignee: string | null;
  tags: string[]; sources: string[]; matched: boolean; customerLeadId: string | null; matchedBy: string | null;
}
export interface RioMessage { id: number; traffic: string | null; type: string | null; subject: string | null; text: string | null; status: string | null; sentAt: string | null }
export interface RioContactDetail {
  id: number; name: string; phone: string | null; email: string | null; language: string | null; countryCode: string | null;
  lifecycle: string | null; status: string | null; assignee: string | null; tags: string[]; remoteCreated: string | null;
  channels: { id: number; name: string | null; source: string | null; lastMessageAt: string | null }[];
  link: { customerLeadId: string | null; agencyId: string | null; matchedBy: string; lead: { id: string; name: string; phone: string | null; primaryType: string } | null } | null;
}
export interface RioSyncRun { id: string; resource: string; startedAt: string; finishedAt: string | null; ok: boolean; fetched: number; error: string | null }

export const respondio = {
  status: () => api.get<RioStatus>('/respondio/status').then((r) => r.data),
  contacts: (params: Record<string, string>) => api.get<RioContact[]>('/respondio/contacts', { params }).then((r) => r.data),
  contact: (id: number) => api.get<RioContactDetail>(`/respondio/contacts/${id}`).then((r) => r.data),
  messages: (id: number) => api.get<RioMessage[]>(`/respondio/contacts/${id}/messages`).then((r) => r.data),
  sync: () => api.post('/respondio/sync').then((r) => r.data),
  syncRuns: () => api.get<RioSyncRun[]>('/respondio/sync-runs').then((r) => r.data),
  link: (id: number, body: { customerLeadId?: string; agencyId?: string }) => api.post(`/respondio/contacts/${id}/link`, body).then((r) => r.data),
  unlink: (id: number) => api.delete(`/respondio/contacts/${id}/link`).then((r) => r.data),
  leadConversations: (leadId: string) =>
    api.get<{ contacts: { id: number; name: string; status: string | null; sources: string[] }[]; messages: { id: number; contactId: number; traffic: string | null; type: string | null; text: string | null; sentAt: string | null }[] }>(`/respondio/leads/${leadId}/conversations`).then((r) => r.data),
};
