/**
 * Purchase Request workflow rules (Baseline v1.0 · module 2) — pure functions.
 *
 * The existing PR statuses stay; this adds the `rejected` path and the guards the
 * brief requires (reject needs a reason; stock is posted once on receipt). No I/O,
 * so the QA cases run without a database.
 */
import { approverRankError, type RankedPerson } from '../common/approver-rank';

export type PrStatus =
  | 'draft' | 'submitted' | 'waiting_approval' | 'approved'
  | 'purchasing' | 'ordered' | 'received' | 'completed' | 'cancelled' | 'rejected';

/** A rejected PR becomes editable again so the creator can fix and resubmit. */
export const EDITABLE_STATUSES: PrStatus[] = ['draft', 'submitted', 'rejected'];

/** Only an approver may approve, reject or cancel (prDecisionRefusal below says who over whom). */
export const APPROVAL_STATUSES: PrStatus[] = ['approved', 'rejected', 'cancelled'];

/**
 * The roles that may approve, reject or cancel a PR - the ONE list both the approval check and the
 * Approver picker read, so the picker never offers somebody the approval would then refuse.
 */
export const PR_APPROVER_ROLES = ['manager', 'super_admin', 'admin', 'closer'] as const;

/**
 * May this person approve, reject or cancel a PR? Yes if ANY role they hold is an approver role:
 * their role, the role they are using, or one they can switch to (owner, 2026-11-19: "approve
 * without switching"). The Approver picker lists exactly these people (role OR additionalRoles), so
 * whoever is picked can act on the PR as they are - before, a manager-by-additional-role who was
 * using "sales" was refused until they switched.
 */
export function canApprovePr(user: { role?: string | null; activeRole?: string | null; additionalRoles?: readonly string[] | null } | null | undefined): boolean {
  if (!user) return false;
  const held = [user.role, user.activeRole, ...(user.additionalRoles ?? [])].filter(Boolean) as string[];
  return held.some((r) => (PR_APPROVER_ROLES as readonly string[]).includes(r));
}

/** The two decisions on a PR: the shared rank rule (common/approver-rank.ts) guards both. */
export const DECISION_STATUSES: PrStatus[] = ['approved', 'rejected'];

/** A login and every role it holds - the approver side, or the person who raised the PR. */
export type PrPerson = RankedPerson;

/** The refusal when someone holds no approver role at all. */
export const NOT_A_PR_APPROVER = 'Managers or Admin only';

/**
 * Why this person may NOT move this PR to approved / rejected / cancelled - or null when they may
 * (owner, 2026-12-01). THE one check every door asks: the PR page, the Approval Center, the
 * Management task, the Approver picker, and who is told / leads the task when a PR is submitted.
 *
 *   - an approver role at all (canApprovePr - manager, super_admin, admin or closer, any role held);
 *   - approve / reject: the shared rule on top (approverRankError) - never your own PR, a closer only
 *     for people below a closer, a manager's (or admin's) PR by a DIFFERENT top-tier person;
 *   - cancel: the person who raised it may still withdraw their own PR, as before (cancelling is not
 *     approving it); anybody else cancels it over the requester's head, so the same rank applies.
 *
 * `requester` is the PR's createdBy - a LOGIN (User.id) with that user's roles.
 */
export function prDecisionRefusal(actor: PrPerson | null | undefined, requester: PrPerson, next: string): string | null {
  if (!(APPROVAL_STATUSES as string[]).includes(next)) return null;
  if (!actor) return NOT_A_PR_APPROVER;
  const own = !!actor.id && actor.id === requester.id;
  // withdrawing your own PR: as before, for whoever holds an approver role
  if (own && next === 'cancelled') return canApprovePr(actor) ? null : NOT_A_PR_APPROVER;
  // deciding your own PR: the shared rule's words, whatever roles you hold
  if (own) return approverRankError(actor, requester);
  if (!canApprovePr(actor)) return NOT_A_PR_APPROVER;
  return approverRankError(actor, requester);
}

/** May this person be named as the approver of a PR raised by `requester`? (The picker's rule.) */
export function mayBeNamedApprover(candidate: PrPerson, requester: PrPerson): boolean {
  return prDecisionRefusal(candidate, requester, 'approved') === null;
}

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
