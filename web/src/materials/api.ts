import { api } from '../api/client';

/** What the two requisition APIs answer. Mirrors portal.service.ts and staff.service.ts. */

export interface PortalProject { code: string; name: string; canRequest: boolean }
export interface PortalMaterial {
  id: string; code: string; name: string; category: string; description: string | null; unit: string; imageUrl: string | null;
  pricingType: 'FREE' | 'PAID'; unitPrice: string | null; priceIncludesVat: boolean; vatApplicable: boolean; maxPerRequest: number | null;
  availability: 'available' | 'low' | 'out' | null;
}
export interface PortalLine {
  materialId: string; code: string; name: string; unit: string; pricingType: 'FREE' | 'PAID'; requestedQty: number; approvedQty: number | null; issuedQty: number;
  unitPriceExVat: string | null; lineExVat: string | null; lineVat: string | null;
}
export interface PortalMoney { vatRate: string; subtotalExVat: string; vatAmount: string; grandTotal: string; paid: string; balanceDue: string; paymentStatus: string }
export interface PortalRow {
  id: string; requestNo: string; stage: string; stageLabel: string; requestType: 'FREE' | 'PAID'; project: { code: string; name: string } | null; neededBy: string | null;
  grandTotal: string | null; paymentStatus: string | null; actions: string[]; createdAt: string; updatedAt: string;
}
export interface PortalRequest extends Omit<PortalRow, 'grandTotal' | 'paymentStatus'> {
  fulfilmentMethod: 'PICKUP' | 'DELIVERY' | null; deliveryAddress: string | null; purpose: string | null; note: string | null;
  returned: { by: string | null; note: string | null } | null; lines: PortalLine[]; money: PortalMoney | null;
  history: { round: number; level: number; by: string; action: string; note: string | null; at: string }[];
  handovers: { at: string; lines: { materialId?: string; name?: string; qty?: number }[] }[];
  receivedAt: string | null; completedAt: string | null;
}
export interface DraftBody {
  projectCode: string; fulfilmentMethod: 'PICKUP' | 'DELIVERY' | null; deliveryAddress: string | null; neededBy: string | null;
  purpose: string | null; note: string | null; items: { materialId: string; qty: number }[];
}

const P = '/agency-portal/v1';
export const portal = {
  projects: () => api.get<PortalProject[]>(`${P}/projects`).then((r) => r.data),
  materials: (projectCode?: string) => api.get<PortalMaterial[]>(`${P}/materials`, { params: projectCode ? { projectCode } : {} }).then((r) => r.data),
  list: (stage?: string) => api.get<PortalRow[]>(`${P}/requisitions`, { params: stage ? { stage } : {} }).then((r) => r.data),
  get: (id: string) => api.get<PortalRequest>(`${P}/requisitions/${id}`).then((r) => r.data),
  create: (body: DraftBody, key: string) => api.post<PortalRequest>(`${P}/requisitions`, body, { headers: { 'Idempotency-Key': key } }).then((r) => r.data),
  update: (id: string, body: DraftBody) => api.patch<PortalRequest>(`${P}/requisitions/${id}`, body).then((r) => r.data),
  act: (id: string, action: 'submit' | 'cancel' | 'receive') => api.post<PortalRequest>(`${P}/requisitions/${id}/${action}`).then((r) => r.data),
  copy: (id: string) => api.post<PortalRequest>(`${P}/requisitions/${id}/copy`).then((r) => r.data),
};

// ── staff ───────────────────────────────────────────────────────────────────

export interface StaffRow {
  id: string; requestNo: string; stage: string; stageLabel?: string; requestType: 'FREE' | 'PAID'; agency: { name: string; code: string } | null; projectName?: string | null; project?: { code: string; name: string } | null;
  neededBy: string | null; grandTotal?: string | null; paymentStatus?: string | null; level?: number | null; updatedAt: string; createdAt: string;
}
export interface StaffAccess { all: boolean; approver: boolean; finance: boolean; fulfil: boolean; any: boolean }
export interface StaffLine extends PortalLine { unitPriceExVat: string | null }
export interface StaffRequest extends StaffRow {
  fulfilmentMethod: string | null; deliveryAddress: string | null; purpose: string | null; note: string | null;
  returned: { level: number; note: string | null } | null; lines: StaffLine[];
  money: { vatRate: string; subtotalExVat: string; vatAmount: string; grandTotal: string; paymentStatus: string } | null;
  approvers: { level1: { tier: string; count: number }; level2: { tier: string; count: number } };
  history: { round: number; level: number; action: string; byName: string; note: string | null; qtyChanges: unknown; createdAt: string }[];
  evidenceRequired: boolean;
  handovers: { id: string; issuedAt: string; issuedByName: string; lines: { materialId?: string; name?: string; qty?: number }[]; note: string | null; evidence: { distributionId: string; fileId: string; name: string; mime: string; size: number }[] }[];
  payments: { id: string; kind: string; amount: string; method: string | null; reference: string | null; paidAt: string; recordedByName: string; note: string | null }[];
  can: { decide: boolean; decideLevel: number | null; fulfil: boolean; recordPayment: boolean };
}

const S = '/marketing-requisitions';
export const staff = {
  access: () => api.get<StaffAccess>(`${S}/access`).then((r) => r.data),
  inbox: () => api.get<StaffRow[]>(`${S}/inbox`).then((r) => r.data),
  list: (stage?: string) => api.get<StaffRow[]>(S, { params: stage ? { stage } : {} }).then((r) => r.data),
  get: (id: string) => api.get<StaffRequest>(`${S}/${id}`).then((r) => r.data),
  approve: (id: string, body: { note?: string; quantities?: { materialId: string; qty: number }[] }) => api.post(`${S}/${id}/approve`, body).then((r) => r.data),
  reject: (id: string, note: string) => api.post(`${S}/${id}/reject`, { note }).then((r) => r.data),
  sendBack: (id: string, note: string) => api.post(`${S}/${id}/return`, { note }).then((r) => r.data),
  prepare: (id: string) => api.post(`${S}/${id}/prepare`).then((r) => r.data),
  ready: (id: string) => api.post(`${S}/${id}/ready`).then((r) => r.data),
  /** Sent as a form so the proof (photos / PDF) travels with the hand-over in one call; `lines` goes as JSON text. */
  issue: (id: string, lines: { materialId: string; qty: number }[], key: string, note: string | undefined, files: File[]) => {
    const f = new FormData();
    f.append('lines', JSON.stringify(lines));
    if (note) f.append('note', note);
    files.forEach((x) => f.append('files', x));
    return api.post(`${S}/${id}/issue`, f, { headers: { 'Idempotency-Key': key } }).then((r) => r.data);
  },
  /** Proof files are private: fetched with the user's own sign-in, then saved from memory. */
  downloadEvidence: async (e: { distributionId: string; fileId: string; name: string }) => {
    const res = await api.get<Blob>(`/distributions/${e.distributionId}/files/${e.fileId}`, { responseType: 'blob' });
    const url = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = url; a.download = e.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
  pay: (id: string, body: Record<string, unknown>, key: string) => api.post(`${S}/${id}/payments`, body, { headers: { 'Idempotency-Key': key } }).then((r) => r.data),
  cancel: (id: string, note: string) => api.post(`${S}/${id}/cancel`, { note }).then((r) => r.data),
};

export interface Assignment { id: string; roleKey: string; userId: string; userName: string; agencyId: string | null; agencyName: string | null; projectId: string | null; projectName: string | null; isActive: boolean }
export interface AdminItem { id: string; code: string; name: string; category: string; isActive: boolean; agencyVisible: boolean; pricingType: 'FREE' | 'PAID'; unitPrice: string | null; priceIncludesVat: boolean; vatApplicable: boolean; maxPerRequest: number | null; lowStockThreshold: number | null }
export interface AdminWarehouse { id: string; name: string; isActive: boolean; projectId: string | null; projectName: string | null }

const A = '/marketing-requisitions-admin';
export const admin = {
  assignments: () => api.get<Assignment[]>(`${A}/assignments`).then((r) => r.data),
  addAssignment: (body: { roleKey: string; userId: string; agencyId?: string; projectId?: string }) => api.post(`${A}/assignments`, body).then((r) => r.data),
  closeAssignment: (id: string) => api.delete(`${A}/assignments/${id}`).then((r) => r.data),
  settings: () => api.get<{ settings: { key: string; value: string }[]; editable: Record<string, string> }>(`${A}/settings`).then((r) => r.data),
  setSetting: (key: string, value: string) => api.put(`${A}/settings/${key}`, { value }).then((r) => r.data),
  items: () => api.get<AdminItem[]>(`${A}/items`).then((r) => r.data),
  setItem: (id: string, body: Partial<Pick<AdminItem, 'agencyVisible' | 'pricingType' | 'unitPrice' | 'priceIncludesVat' | 'vatApplicable' | 'maxPerRequest' | 'lowStockThreshold'>>) => api.put(`${A}/items/${id}`, body).then((r) => r.data),
  warehouses: () => api.get<AdminWarehouse[]>(`${A}/warehouses`).then((r) => r.data),
  linkWarehouse: (id: string, projectId: string | null) => api.put(`${A}/warehouses/${id}/project`, { projectId }).then((r) => r.data),
};

export interface ReportSummary {
  from: string; to: string; total: number; byStage: Record<string, number>;
  money: { billed: string; paid: string; unpaid: number; partial: number; settled: number } | null;
  open: { stage: string; count: number; oldestDays: number }[];
  topItems: { itemId: string; code: string | null; name: string; requested: number; approved: number; issued: number }[];
  topAgencies: { agency: string; n: number }[];
}
export type ReportKind = 'requests' | 'lines' | 'payments' | 'handovers';
const R = '/marketing-requisitions-reports';
export const reports = {
  summary: (from: string, to: string) => api.get<ReportSummary>(`${R}/summary`, { params: { from, to } }).then((r) => r.data),
  download: async (kind: ReportKind, from: string, to: string) => {
    const res = await api.get<Blob>(`${R}/export.xlsx`, { params: { kind, from, to }, responseType: 'blob' });
    const url = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = url; a.download = `requisitions-${kind}-${from}-to-${to}.xlsx`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
};
