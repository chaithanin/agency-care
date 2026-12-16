import { api } from './client';
import type { MaterialListRow } from '../utils/agencyRequests';

/** Marketing Material Requests - what `/material-requests` answers and takes. */

export interface MaterialOptionItem {
  id: string; code: string; name: string; unit: string; category?: string; stockQty: number;
  /** Promised to approved requests that have not been delivered. */
  promisedQty?: number;
  /** What can still be asked for: in stock less promised. */
  freeQty?: number;
}
export interface FreeStockLine { itemId: string; name: string; unit: string | null; asked: number; inStock: number; promised: number; free: number; short: boolean }
export interface MaterialOptionLocation { id: string; name: string; type: string; isDefault: boolean }
export interface MaterialOptions {
  items: MaterialOptionItem[];
  locations: MaterialOptionLocation[];
  can: { seeAll: boolean; approve: boolean; deliver: boolean };
}

export interface MaterialItem { itemId: string; code: string | null; name: string; unit: string | null; qty: number }
export interface MaterialTrail { action: string; byId: string; byName: string | null; at: string; note: string | null }

export interface MaterialRequest extends MaterialListRow {
  agencyId: string;
  agency?: { id: string; name: string; code?: string | null; phone?: string | null } | null;
  neededBy?: string | null;
  deliverTo?: string | null;
  note?: string | null;
  items: MaterialItem[];
  approvals?: MaterialTrail[] | null;
  rejectReason?: string | null;
  createdById?: string | null;
  createdByName?: string | null;
  deliveredAt?: string | null;
  deliveredByName?: string | null;
  receivedBy?: string | null;
  location?: { id: string; name: string } | null;
  fileCount: number;
  /** Files attached since the approval - the ones that count as delivery proof. */
  proofCount?: number;
  /** While the request is still asking: what each line could be given today. Null once approved. */
  availability?: FreeStockLine[] | null;
  can: { edit: boolean; submit: boolean; approve: boolean; reject: boolean; deliver: boolean; cancel: boolean };
  /** Its Management task (owner, 2026-11-30), and whether this person may open one for an older request. */
  linkedTask?: { id: string; title: string; status: string } | null;
  canCreateTask?: boolean;
}

export interface StockCheck {
  locationId: string;
  lines: { itemId: string; name: string; unit: string | null; needed: number; onHand: number }[];
  short: { itemId: string }[];
  ok: boolean;
}

export interface MaterialRequestBody {
  agencyId: string;
  purpose?: string;
  neededBy?: string | null;
  deliverTo?: string;
  note?: string;
  items: { itemId: string; qty: number }[];
}

export const materialRequestsApi = {
  options: () => api.get<MaterialOptions>('/material-requests/options').then((r) => r.data),
  /** `from`/`to`: the day the request was made, either end open (#40). */
  list: (days: { from?: string; to?: string } = {}) => api.get<MaterialListRow[]>('/material-requests', { params: days }).then((r) => r.data ?? []),
  get: (id: string) => api.get<MaterialRequest>(`/material-requests/${id}`).then((r) => r.data),
  create: (body: MaterialRequestBody) => api.post<{ id: string }>('/material-requests', body).then((r) => r.data),
  update: (id: string, body: Partial<MaterialRequestBody>) => api.patch<MaterialRequest>(`/material-requests/${id}`, body).then((r) => r.data),
  submit: (id: string) => api.post(`/material-requests/${id}/submit`, {}),
  approve: (id: string, note?: string) => api.post(`/material-requests/${id}/approve`, { note }),
  reject: (id: string, reason: string) => api.post(`/material-requests/${id}/reject`, { reason }),
  cancel: (id: string, reason?: string) => api.post(`/material-requests/${id}/cancel`, { reason }),
  stock: (id: string, locationId: string) =>
    api.get<StockCheck>(`/material-requests/${id}/stock`, { params: { locationId } }).then((r) => r.data),
  deliver: (id: string, body: { locationId: string; receivedBy?: string; note?: string }) =>
    api.post(`/material-requests/${id}/deliver`, body),
};
