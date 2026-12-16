import { api } from './client';

/** Phase 2 · Financial — customer payments on a deal (not agency deposits, which live in /deposits). */

export type ScheduleStatus =
  | 'paid' | 'partial' | 'overdue' | 'pending' | 'upcoming' | 'future' | 'cancelled' | 'refunded';

export interface PaymentTransaction {
  id: string;
  kind: 'payment' | 'reversal' | string;
  amount: number;
  paidAt: string;
  method?: string | null;
  referenceNo?: string | null;
  receiptPath?: string | null;
  remark?: string | null;
  reason?: string | null;
  reversalOfId?: string | null;
  createdByName?: string | null;
  createdAt: string;
}

export interface ScheduleRow {
  id: string;
  seq: number;
  label: string;
  kind: string;
  dueDate?: string | null;
  amount: number;
  paid: number;
  outstanding: number;
  status: ScheduleStatus;
  note?: string | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  transactions: PaymentTransaction[];
}

export interface DealPayments {
  deal: {
    id: string;
    bookingNo: string;
    dealName?: string | null;
    customerName?: string | null;
    projectId?: string | null;
    projectName?: string | null;
    contractValue: number;
    contractDate?: string | null;
    bookingDate?: string | null;
  };
  plan: { id: string; name: string; takenAt: string } | null;
  summary: {
    total: number;
    paid: number;
    outstanding: number;
    overdue: number;
    paidPct: number;
    status: ScheduleStatus | 'none';
  };
  schedule: ScheduleRow[];
}

export interface PlanMasterItem {
  id?: string;
  seq: number;
  label: string;
  kind: string;
  amountType: 'fixed' | 'percent' | 'remaining';
  amount?: number | null;
  percent?: number | null;
  dueBasis?: 'anchor' | 'fixed_date';
  dueOffsetDays?: number;
  dueOffsetMonths?: number;
  dueDate?: string | null;
  repeat?: number;
  repeatEveryMonths?: number;
  note?: string | null;
}

export interface PlanMaster {
  id: string;
  projectId: string;
  projectName?: string | null;
  name: string;
  description?: string | null;
  isActive: boolean;
  items: PlanMasterItem[];
}

export interface OutstandingDeal {
  dealId: string;
  bookingNo: string;
  dealName?: string | null;
  customerName?: string | null;
  projectName?: string | null;
  /** The deal's seller (a user id) and their name, for the Seller filter. */
  sellerId?: string | null;
  sellerName?: string | null;
  stage: string;
  total: number;
  paid: number;
  outstanding: number;
  overdue: number;
  paidPct: number;
  status: ScheduleStatus | 'none';
  nextDue: { label: string; dueDate?: string | null; amount: number } | null;
}

export const paymentsApi = {
  outstanding: (params: { q?: string; status?: string; projectId?: string } = {}) =>
    api.get<OutstandingDeal[]>('/deal-payments', { params }).then((r) => r.data),

  deal: (dealId: string) => api.get<DealPayments>(`/deal-payments/deal/${dealId}`).then((r) => r.data),

  planOptions: (dealId: string) =>
    api
      .get<{ contractValue: number; suggestedAnchorDate: string | null; hasPlan: boolean; plans: (PlanMaster & { sameProject: boolean })[] }>(
        `/deal-payments/deal/${dealId}/plan-options`,
      )
      .then((r) => r.data),

  attachPlan: (dealId: string, body: { planId: string; anchorDate?: string | null; contractValue?: number }) =>
    api.post(`/deal-payments/deal/${dealId}/plan`, body).then((r) => r.data),

  addRow: (dealId: string, body: { label: string; amount: number; kind?: string; dueDate?: string | null; note?: string }) =>
    api.post<DealPayments>(`/deal-payments/deal/${dealId}/rows`, body).then((r) => r.data),

  cancelRow: (rowId: string, reason: string) =>
    api.patch<DealPayments>(`/deal-payments/rows/${rowId}/cancel`, { reason }).then((r) => r.data),

  /** Multipart, because the receipt goes straight to the private bucket. */
  record: (dealId: string, body: Record<string, string | number | undefined | null>, receipt?: File | null) => {
    const form = new FormData();
    Object.entries(body).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') form.append(k, String(v));
    });
    if (receipt) form.append('receipt', receipt);
    return api.post<DealPayments>(`/deal-payments/deal/${dealId}/record`, form).then((r) => r.data);
  },

  reverse: (txId: string, body: { reason: string; amount?: number; paidAt?: string }) =>
    api.post<DealPayments>(`/deal-payments/transactions/${txId}/reverse`, body).then((r) => r.data),

  receiptUrl: (dealId: string, path: string) =>
    `${api.defaults.baseURL ?? '/api'}/deal-payments/deal/${dealId}/receipt?path=${encodeURIComponent(path)}`,

  /** Receipts are auth-gated, so they are fetched with the token and opened as a blob. */
  receipt: (dealId: string, path: string) =>
    api
      .get(`/deal-payments/deal/${dealId}/receipt`, { params: { path }, responseType: 'blob' })
      .then((r) => URL.createObjectURL(r.data as Blob)),

  plans: (params: { projectId?: string; includeInactive?: boolean } = {}) =>
    api.get<PlanMaster[]>('/payment-plans', { params }).then((r) => r.data),

  plan: (id: string) => api.get<PlanMaster>(`/payment-plans/${id}`).then((r) => r.data),

  createPlan: (body: { projectId: string; name: string; description?: string; items: PlanMasterItem[] }) =>
    api.post<PlanMaster>('/payment-plans', body).then((r) => r.data),

  updatePlan: (id: string, body: Partial<{ name: string; description: string; isActive: boolean; items: PlanMasterItem[] }>) =>
    api.patch<PlanMaster>(`/payment-plans/${id}`, body).then((r) => r.data),

  deactivatePlan: (id: string) => api.patch(`/payment-plans/${id}/deactivate`).then((r) => r.data),
};
