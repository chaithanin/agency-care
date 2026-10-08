import { api } from './client';

/** Phase 3 · Commission — per-deal entries, their basis, and the approval chain. */

export type CommissionStatus =
  | 'calculated' | 'pending_approval' | 'approved' | 'ready_for_payment' | 'paid'
  | 'rejected' | 'on_hold' | 'cancelled' | 'reversed';

export type BasisType = 'sale_price' | 'net_price' | 'agency_commission' | 'custom';
export type RecipientType = 'agency' | 'seller' | 'closer' | 'agent' | 'referral';

export const BASIS_LABEL: Record<BasisType, string> = {
  sale_price: 'Sale Price',
  net_price: 'Net Price',
  agency_commission: 'Agency Commission',
  custom: 'Custom amount',
};

export const RECIPIENT_LABEL: Record<RecipientType, string> = {
  agency: 'Agency',
  seller: 'Seller',
  closer: 'Closer',
  agent: 'Agent',
  referral: 'Referral',
};

/** What each action does, and who the server will let do it — mirrored for the UI's labels only. */
export const ACTIONS = {
  submit: 'Submit for approval',
  approve: 'Approve',
  reject: 'Reject',
  hold: 'Put on hold',
  release: 'Take off hold',
  ready: 'Move to Pending Payment',
  pay: 'Record payment',
  cancel: 'Cancel',
  reverse: 'Reverse',
} as const;
export type CommissionAction = keyof typeof ACTIONS;

/**
 * What people see for each status (owner, 2026-09-24). Only the words changed — the stored keys stay
 * `calculated` and `ready_for_payment`, so no saved entry, filter or report is touched.
 */
export const COMMISSION_STATUS_LABEL: Record<string, string> = {
  calculated: 'Draft',
  pending_approval: 'Pending Approval',
  approved: 'Approved',
  ready_for_payment: 'Pending Payment',
  paid: 'Paid',
  rejected: 'Rejected',
  on_hold: 'On Hold',
  reversed: 'Reversed',
  cancelled: 'Cancelled',
};
export function commissionStatusLabel(status?: string | null): string {
  if (!status) return '—';
  return COMMISSION_STATUS_LABEL[status] ?? status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
/** History rows name the action taken; show it the way the buttons do. */
export function commissionActionLabel(action?: string | null): string {
  if (!action) return '—';
  return (ACTIONS as Record<string, string>)[action] ?? commissionStatusLabel(action);
}

/** Actions the server refuses without a written reason. */
export const REASON_REQUIRED: CommissionAction[] = ['reject', 'hold', 'cancel', 'reverse'];

export interface PromotionLine {
  source: string;
  label: string;
  amount: number;
  reducesBasis: boolean | null;
  included: boolean;
  reason: string;
  promotionId?: string | null;
  promotionType?: string | null;
  /** Promotions do not stack (A6) — true opts this one out of best-of and always adds it. */
  stackable?: boolean | null;
  /** The better offer of the same kind that beat this line, or null. */
  displacedBy?: { label: string; amount: number } | null;
}

export interface CommissionEntry {
  id: string;
  bookingId: string;
  recipientType: RecipientType | string;
  recipientId?: string | null;
  recipientName: string;
  basisType: BasisType | string;
  basisAmount: number;
  ratePct?: number | null;
  fixedAmount?: number | null;
  amount: number;
  status: CommissionStatus | string;
  note?: string | null;
  parentId?: string | null;
  adjustmentOfId?: string | null;
  isAdjustment: boolean;
  /** commission | cash_bonus — a Cash Bonus is paid to the agency on top of its commission (PR 3) */
  lineKind?: 'commission' | 'cash_bonus' | string;
  /** What THIS person may do to this entry — decided by the server (PR 3) */
  actions?: CommissionAction[];
  canEdit?: boolean;
  canAdjust?: boolean;
  calculatedAt: string;
  approvedAt?: string | null;
  paidAt?: string | null;
  paymentRef?: string | null;
}

export interface CommissionTotals {
  total: number;
  approved: number;
  pending: number;
  onHold: number;
  paid: number;
  byStatus: Record<string, number>;
}

export interface DealCommissions {
  deal: {
    id: string;
    bookingNo: string;
    dealName?: string | null;
    customerName?: string | null;
    projectName?: string | null;
    stage: string;
    soldAt?: string | null;
    commissionPct?: number | null;
  };
  basis: {
    salePrice: number;
    discount: number;
    promotionValue: number | null;
    promotionValueAssumed: boolean;
    promotionItems: PromotionLine[];
    promotionUndecided: PromotionLine[];
    promotionStale: boolean;
    netPrice: number;
  };
  entries: CommissionEntry[];
  totals: CommissionTotals;
  permissions?: { canAdd: boolean };
  /** The deal's Cash Bonus against the bonus lines — a locked line does not follow the deal on its own */
  cashBonus?: { onDeal: number; onLines: number; mismatch: boolean };
}

export interface CommissionSuggestion {
  recipientType: RecipientType;
  recipientId: string;
  recipientName: string;
  basisType: BasisType;
  ratePct: number | null;
  lineKind?: 'commission' | 'cash_bonus';
  fixedAmount?: number | null;
}

export interface PromotionContext {
  deal: { id: string; bookingNo: string; customerName?: string | null; sellingPrice: number; discount: number; promotion?: string | null };
  saved: { promotionValue: number | null; items: PromotionLine[]; isStale: boolean; neverReviewed: boolean };
  preview: { items: PromotionLine[]; total: number; undecided: PromotionLine[]; displaced: PromotionLine[] };
  netPriceIfSaved: number;
}

export interface CommissionEvent {
  id: string;
  action: string;
  fromStatus?: string | null;
  toStatus?: string | null;
  oldAmount?: number | null;
  newAmount?: number | null;
  reason?: string | null;
  actorName?: string | null;
  createdAt: string;
}

/** When an agency's commission falls due: a week after the deal's contract date (owner, 2026-10-05). */
export type CommissionDueState = 'not_due' | 'due' | 'overdue' | 'paid' | 'no_contract_date' | 'not_applicable';

export interface CommissionListRow extends CommissionEntry {
  bookingNo: string;
  dealName?: string | null;
  customerName?: string | null;
  projectName?: string | null;
  agencyId?: string | null;
  agencyName?: string | null;
  agencyType?: string | null;
  /** The deal's contract date, which the due date is worked out from. */
  contractDate?: string | null;
  dueDate?: string | null;
  dueState?: CommissionDueState;
  daysOverdue?: number | null;
}

/** PR 4 — one row of a breakdown on the Commission page */
export interface CommissionBucket { key: string; label: string; amount: number; count: number }
export interface CommissionSummary {
  outstanding: number;
  cashBonus: number;
  byProject: CommissionBucket[];
  byAgency: CommissionBucket[];
  byAgencyType: CommissionBucket[];
  byMonth: CommissionBucket[];
}
export interface CommissionListParams {
  q?: string; status?: string; recipientType?: string; from?: string; to?: string;
  project?: string; agencyId?: string; agencyType?: string; lineKind?: string;
}

export const commissionApi = {
  list: (params: CommissionListParams = {}) =>
    api.get<{
      rows: CommissionListRow[];
      totals: CommissionTotals;
      summary: CommissionSummary;
      options: { projects: string[]; agencies: { id: string; name: string }[] };
    }>('/deal-commissions', { params }).then((r) => r.data),

  deal: (dealId: string) => api.get<DealCommissions>(`/deal-commissions/deal/${dealId}`).then((r) => r.data),

  suggestions: (dealId: string) =>
    api
      .get<CommissionSuggestion[]>(
        `/deal-commissions/deal/${dealId}/suggestions`,
      )
      .then((r) => r.data),

  promotionContext: (dealId: string) =>
    api.get<PromotionContext>(`/deal-commissions/deal/${dealId}/promotion-value`).then((r) => r.data),

  savePromotionValue: (dealId: string, items: Partial<PromotionLine>[], reason?: string) =>
    api
      .post<{ promotionValue: number; undecided: number; recalculated: number }>(
        `/deal-commissions/deal/${dealId}/promotion-value`, { items, reason },
      )
      .then((r) => r.data),

  addEntries: (dealId: string, entries: Partial<CommissionEntry>[]) =>
    api.post<DealCommissions>(`/deal-commissions/deal/${dealId}/entries`, { entries }).then((r) => r.data),

  updateEntry: (entryId: string, body: Partial<CommissionEntry> & { reason?: string }) =>
    api.patch<DealCommissions>(`/deal-commissions/entries/${entryId}`, body).then((r) => r.data),

  act: (entryId: string, action: CommissionAction, body: { reason?: string; paidAt?: string; paymentRef?: string } = {}) =>
    api.post<DealCommissions>(`/deal-commissions/entries/${entryId}/${action}`, body).then((r) => r.data),

  adjust: (entryId: string, body: { newAmount?: number; amount?: number; reason: string }) =>
    api.post<DealCommissions>(`/deal-commissions/entries/${entryId}/adjust`, body).then((r) => r.data),

  history: (entryId: string) =>
    api.get<CommissionEvent[]>(`/deal-commissions/entries/${entryId}/history`).then((r) => r.data),

  recalculate: (dealId: string, reason?: string) =>
    api.post<DealCommissions & { changed: number }>(`/deal-commissions/deal/${dealId}/recalculate`, { reason }).then((r) => r.data),
};
