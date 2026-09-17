import { api } from './client';

export interface DistributionRow {
  id: string;
  agencyName: string;
  agencyCode: string;
  project: string | null;
  itemName: string;
  itemCode: string;
  qty: number;
  distributedAt: string;
  deliveredBy: string | null;
  receivedBy: string | null;
  note: string | null;
  files: { id: string; fileName: string; mimeType: string | null }[];
  by: string;
}

export const distribution = {
  list: (params: { agencyId?: string; itemId?: string } = {}) =>
    api.get<DistributionRow[]>('/distributions', { params }).then((r) => r.data),
  create: (form: FormData) =>
    api.post<{ id: string }>('/distributions', form, { headers: { 'Content-Type': 'multipart/form-data' } }).then((r) => r.data),
  fileUrl: (id: string, fileId: string) => `/api/distributions/${id}/files/${fileId}`,
};
