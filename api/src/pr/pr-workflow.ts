/**
 * Purchase Request workflow rules (Baseline v1.0 · module 2) — pure functions.
 *
 * The existing PR statuses stay; this adds the `rejected` path and the guards the
 * brief requires (reject needs a reason; stock is posted once on receipt). No I/O,
 * so the QA cases run without a database.
 */
export type PrStatus =
  | 'draft' | 'submitted' | 'waiting_approval' | 'approved'
  | 'purchasing' | 'ordered' | 'received' | 'completed' | 'cancelled' | 'rejected';

/** A rejected PR becomes editable again so the creator can fix and resubmit. */
export const EDITABLE_STATUSES: PrStatus[] = ['draft', 'submitted', 'rejected'];

/** Only a manager/admin may approve, reject or cancel. */
export const APPROVAL_STATUSES: PrStatus[] = ['approved', 'rejected', 'cancelled'];

/**
 * The roles that may approve, reject or cancel a PR - the ONE list both the approval check and the
 * Approver picker read, so the picker never offers somebody the approval would then refuse.
 */
export const PR_APPROVER_ROLES = ['manager', 'super_admin', 'admin', 'closer'] as const;

export function isEditable(status: string): boolean {
  return (EDITABLE_STATUSES as string[]).includes(status);
}

export function requiresReason(status: string): boolean {
  // reject and cancel must carry a reason; the brief makes reject mandatory server-side
  return status === 'rejected' || status === 'cancelled';
}

export interface RejectCheck {
  ok: boolean;
  error?: string;
}

/** Reject is refused server-side without a non-empty reason — not just a form rule. */
export function checkReject(reason: string | null | undefined): RejectCheck {
  if (!reason || !reason.trim()) {
    return { ok: false, error: 'A reason is required to reject a purchase request' };
  }
  return { ok: true };
}

/** Stock is posted exactly once, on the transition INTO `received`. */
export function shouldPostStock(from: string, to: string, alreadyReceivedAt: Date | null | undefined): boolean {
  return to === 'received' && from !== 'received' && !alreadyReceivedAt;
}

export interface ReceiptLine {
  itemId: string; // PrItem id
  stockLocationId: string | null;
  qty: number;
}

export interface ReceiptPlan {
  postable: { stockLocationId: string; qty: number; prItemId: string }[];
  /** items with no location or non-positive qty — reported, not silently dropped */
  skipped: { prItemId: string; reason: string }[];
}

/**
 * Decide which PR lines become stock receipts. A line with no location or a
 * non-positive quantity is skipped and surfaced, never received into nowhere.
 */
export function planReceipts(lines: ReceiptLine[]): ReceiptPlan {
  const postable: ReceiptPlan['postable'] = [];
  const skipped: ReceiptPlan['skipped'] = [];
  for (const l of lines) {
    if (!l.stockLocationId) { skipped.push({ prItemId: l.itemId, reason: 'no stock location' }); continue; }
    if (!Number.isFinite(l.qty) || l.qty <= 0) { skipped.push({ prItemId: l.itemId, reason: 'quantity not positive' }); continue; }
    postable.push({ stockLocationId: l.stockLocationId, qty: Math.round(l.qty), prItemId: l.itemId });
  }
  return { postable, skipped };
}
