/**
 * The refund workflow (spec section 7), phase 4 — pure rules.
 *
 * ── The sentence that shapes this whole file ─────────────────────────────────
 *
 * Section 7, step 4: "Refund approval must follow company policy and the applicable customer
 * agreement. A MANAGER MEETING MUST NOT BE USED TO DELAY A REFUND THAT IS LEGALLY OR CONTRACTUALLY
 * DUE."
 *
 * The spec asks for a retention conversation before a refund is finalised, which is a reasonable
 * thing to want - and the same mechanism, written carelessly, is how a company sits on money it owes
 * while "waiting for the manager to meet the customer". So the meeting requirement here is
 * deliberately asymmetric:
 *
 *   · the holding is REFUNDABLE (the money is due by its own terms) → the meeting may be recorded,
 *     and `approve` is NEVER gated on it. `meetingBlocks` returns false, always. Rejecting such a
 *     refund is the thing that needs a documented reason and a manager, because it contradicts the
 *     terms the customer was given;
 *   · the holding is NON-REFUNDABLE → nothing is owed by the terms, so the retention conversation
 *     the spec wants IS required before a final decision, and approving anyway is a goodwill
 *     decision only a manager may take.
 *
 * That asymmetry is the whole point, and it is tested from both sides.
 *
 * The refund TERMS are snapshotted when the request is made, because section 3.5 asks for the
 * original payment and refund terms to be preserved: editing the holding later must not change what
 * the customer was promised at the time.
 *
 * No Prisma and no I/O here.
 */

export type RefundStatus =
  | 'not_requested' | 'requested' | 'under_review' | 'approved' | 'rejected' | 'refunded';

/** Section 7 step 4's outcomes, in the spec's own words. */
export const RESOLUTIONS = [
  'customer_keeps_holding',
  'deadline_extended',
  'alternative_offered',
  'refund_approved',
  'refund_rejected',
  'escalated',
] as const;
export type Resolution = (typeof RESOLUTIONS)[number];

export function isResolution(v: unknown): v is Resolution {
  return typeof v === 'string' && (RESOLUTIONS as readonly string[]).includes(v);
}

/** Which resolutions end with money going back. */
export const REFUNDING_RESOLUTIONS: Resolution[] = ['refund_approved'];

/** What may follow what. A status cannot skip review, and a refunded one is final. */
const NEXT: Record<RefundStatus, RefundStatus[]> = {
  not_requested: ['requested'],
  requested: ['under_review', 'approved', 'rejected'],
  under_review: ['approved', 'rejected'],
  approved: ['refunded'],
  rejected: ['requested'], // the customer may ask again; a rejection is not a dead end
  refunded: [],
};

export function canMoveTo(from: string, to: RefundStatus): boolean {
  return (NEXT[from as RefundStatus] ?? []).includes(to);
}

export function transitionError(from: string, to: RefundStatus): string | null {
  if (from === to) return `The refund is already ${to.replace(/_/g, ' ')}`;
  if (canMoveTo(from, to)) return null;
  if (from === 'refunded') return 'This refund has been paid; it cannot be changed';
  return `A refund cannot go from ${from.replace(/_/g, ' ')} to ${to.replace(/_/g, ' ')}`;
}

// ── who may do what ──────────────────────────────────────────────────────────

export const REFUND_APPROVER_ROLES = ['admin', 'super_admin', 'manager'];

export function canDecideRefund(role?: string | null): boolean {
  return !!role && REFUND_APPROVER_ROLES.includes(role);
}

// ── the meeting (step 3), and the line it must not cross ─────────────────────

export interface HoldingTerms {
  /** The holding's own terms: is the money refundable? */
  refundable: boolean;
}

export interface MeetingState {
  metAt?: Date | string | null;
  /** An exception must be authorised AND documented (section 7, step 3). */
  exceptionBy?: string | null;
  exceptionReason?: string | null;
}

/** Has the retention conversation happened, or been excused properly? */
export function meetingSatisfied(m: MeetingState): boolean {
  if (m.metAt) return true;
  return !!(m.exceptionBy && m.exceptionReason?.trim());
}

/**
 * Does the meeting requirement block this decision?
 *
 * NEVER for approving a refund that is due by the holding's own terms. That is the spec's own
 * instruction and the reason this function exists rather than a plain `meetingSatisfied` check at
 * each call site: one place to be sure of, and one place to test.
 */
export function meetingBlocks(
  terms: HoldingTerms,
  meeting: MeetingState,
  decision: 'approve' | 'reject',
): boolean {
  if (terms.refundable && decision === 'approve') return false;
  return !meetingSatisfied(meeting);
}

/** The message to show when it does block, naming what would unblock it. */
export function meetingRequiredError(decision: 'approve' | 'reject'): string {
  return decision === 'reject'
    ? 'Meet or contact the customer first, and record what was discussed — or record an authorised exception'
    : 'This holding is non-refundable, so meet or contact the customer before approving a refund as a goodwill decision — or record an authorised exception';
}

/**
 * Rejecting a refund on a REFUNDABLE holding contradicts the terms the customer was given, so it
 * needs a manager and a reason written down. Returns the error, or null.
 */
export function rejectionError(
  terms: HoldingTerms,
  input: { byRole?: string | null; reason?: string | null },
): string | null {
  if (!canDecideRefund(input.byRole)) return 'Only a manager may decide a refund';
  if (!input.reason?.trim()) return 'A rejection needs a reason';
  if (terms.refundable && (input.reason?.trim().length ?? 0) < 20) {
    // the terms say the money is refundable; refusing it anyway has to be explained properly
    return 'This holding is refundable, so a rejection needs a full written reason';
  }
  return null;
}

// ── the amount ───────────────────────────────────────────────────────────────

/**
 * How much may be refunded.
 *
 * Never more than was paid: a refund larger than the holding amount is a payment, not a refund, and
 * would go out of this screen unnoticed. Zero is refused as well - "approved for nothing" is a
 * rejection wearing the wrong label.
 */
export function refundAmountError(requested: number | null | undefined, holdingAmount: number | null | undefined): string | null {
  if (requested === null || requested === undefined) return 'How much is being refunded?';
  if (!Number.isFinite(requested) || requested <= 0) return 'The refund amount must be greater than zero';
  const paid = holdingAmount ?? 0;
  if (paid <= 0) return 'No holding payment is recorded, so there is nothing to refund';
  if (requested > paid) return `The refund cannot exceed the ${paid.toLocaleString()} that was paid`;
  return null;
}

// ── completion (step 5) ──────────────────────────────────────────────────────

export interface CompletionInput {
  paidAt?: string | null;
  method?: string | null;
  reference?: string | null;
  proofUrl?: string | null;
}

/**
 * What must be recorded before a refund counts as paid.
 *
 * All four, because "refunded" is the state somebody later audits: a date with no reference, or a
 * reference with no proof, is a claim rather than a record. The proof may be an attachment added to
 * the holding, so a url or an attachment id both satisfy it.
 */
export function completionError(input: CompletionInput): string | null {
  if (!input.paidAt) return 'When was the refund paid?';
  if (!input.method?.trim()) return 'How was the refund paid?';
  if (!input.reference?.trim()) return 'The transaction reference is needed';
  if (!input.proofUrl?.trim()) return 'Attach the proof of payment';
  return null;
}

/** The five notification keys this phase emits, now that it emits them. */
export const REFUND_NOTIFICATION_KEYS = [
  'holding_refund_requested',
  'holding_manager_meeting',
  'holding_refund_decision',
  'holding_refund_paid',
  'holding_refund_overdue_review',
] as const;

/**
 * A refund request waiting too long for a manager.
 *
 * The spec asks for "refund decision pending" to be notified; left as a reminder with no limit it
 * becomes wallpaper. Three days is blunt on purpose, and it is the money's clock, not the
 * manager's convenience.
 */
export const REVIEW_SLA_DAYS = 3;

export function reviewOverdueDays(requestedAt: Date | null | undefined, now: Date): number | null {
  if (!requestedAt) return null;
  const days = Math.floor((now.getTime() - new Date(requestedAt).getTime()) / 86400000);
  return days >= REVIEW_SLA_DAYS ? days : null;
}
