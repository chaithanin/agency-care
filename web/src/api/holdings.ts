import { api } from './client';

/**
 * Holding Unit Management (spec 2026-10-14), phase 2 — the page's own view of the API.
 *
 * `effectiveStatus`, `daysRemaining` and `lastDay` are computed on the SERVER and sent with every
 * row. The page does not recompute them: "7 days" has to mean the same thing on the list, in the
 * summary cards and in a reminder, and the only way to guarantee that is for one place to decide.
 */
export interface HoldingExtension {
  id: string;
  fromExpiry: string;
  toExpiry: string;
  reason: string;
  approvedById: string | null;
  createdAt: string;
}

export interface Holding {
  id: string;
  holdingNo: string;
  unitId: string | null;
  project: string;
  building: string | null;
  room: string;
  unitSize: string | null;
  sellingPrice: number | null;
  bookingId: string | null;
  customerLeadId: string | null;
  buyerName: string;
  buyerPhone: string | null;
  buyerEmail: string | null;
  buyerNote: string | null;
  quotationNo: string | null;
  quotationDate: string | null;
  quotationAmount: number | null;
  agencyId: string | null;
  agencyContact: string | null;
  agentName: string | null;
  agentPhone: string | null;
  agentEmail: string | null;
  sellerId: string | null;
  closerId: string | null;
  managerId: string | null;
  startDate: string;
  holdDays: number;
  expiresAt: string;
  durationReason: string | null;
  status: string;
  holdingAmount: number | null;
  paidAt: string | null;
  paymentMethod: string | null;
  paymentRef: string | null;
  refundable: boolean;
  refundTerms: string | null;
  refundStatus: string;
  refundAmount: number | null;
  updatedAt: string;
  extensions: HoldingExtension[];
  /** Decided on the server, so the list, the cards and any reminder agree. */
  effectiveStatus: 'active' | 'closed' | 'extended' | 'cancelled' | 'refund_requested' | 'expired';
  daysRemaining: number | null;
  lastDay: string | null;
}

export interface HoldingSummary {
  onHold: number;
  holdingAmount: number;
  refundableAmount: number;
  nonRefundableAmount: number;
  expiringIn3Days: number;
  expiringIn7Days: number;
  refundRequests: number;
  pendingManagerReview: number;
  refundedAmount: number;
}

export type HoldingQuery = Partial<Record<
  'status' | 'project' | 'building' | 'room' | 'sellerId' | 'closerId' | 'managerId'
  | 'agencyId' | 'refundStatus' | 'refundable' | 'from' | 'to' | 'expiringInDays' | 'search',
  string
>>;

export interface HoldingFollowUp {
  id: string;
  kind: 'closing' | 'recurring';
  no: number | null;
  dueDay: string;
  sellerId: string | null;
  method: string | null;
  /** Writing this is what completes the follow-up (spec section 4). */
  result: string | null;
  customerFeedback: string | null;
  probability: number | null;
  nextAction: string | null;
  nextActionDue: string | null;
  note: string | null;
  completedAt: string | null;
}

export const CONTACT_METHODS = ['phone', 'line', 'email', 'in_person', 'other'];

export const holdings = {
  list: (q: HoldingQuery = {}) =>
    api.get<Holding[]>('/holdings', { params: q }).then((r) => r.data ?? []),
  summary: (project?: string) =>
    api.get<HoldingSummary>('/holdings/summary', { params: project ? { project } : {} }).then((r) => r.data),
  get: (id: string) => api.get<Holding>(`/holdings/${id}`).then((r) => r.data),
  create: (body: Record<string, unknown>) => api.post<Holding>('/holdings', body).then((r) => r.data),
  extend: (id: string, body: { newLastDay: string; reason: string }) =>
    api.patch<Holding>(`/holdings/${id}/extend`, body).then((r) => r.data),
  decide: (id: string, body: { decision: string; note?: string }) =>
    api.patch<Holding>(`/holdings/${id}/decision`, body).then((r) => r.data),
  followUps: (id: string) =>
    api.get<HoldingFollowUp[]>(`/holdings/${id}/follow-ups`).then((r) => r.data ?? []),
  recordFollowUp: (followUpId: string, body: {
    result: string; method?: string; customerFeedback?: string; probability?: number;
    nextAction?: string; nextActionDue?: string; note?: string;
  }) => api.patch<HoldingFollowUp>(`/holdings/follow-ups/${followUpId}`, body).then((r) => r.data),
};
