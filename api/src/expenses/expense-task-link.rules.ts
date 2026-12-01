/**
 * An expense claim and the Management task opened for it - pure rules (owner, 2026-11-30).
 *
 * The owner asked, for Approvals and then for Expenses: "connect this page to management task: every
 * time someone requests approval it needs to be copied to management task, and if we update there it
 * will also update or show here." The generic half is task-link/; this file is what an expense claim
 * makes of it.
 *
 * ── When a task is opened ────────────────────────────────────────────────────
 *
 *   saved as a draft        no task - a draft tells nobody (FR25, assumption 1), and neither does this
 *   submitted (new, or      ONE task, opened by ExpensesService.create / submit, the two writers of
 *     a draft sent on)      `pending`. Nothing older is backfilled; an open old claim gets one from
 *                           the "Create task" button (the claimant, or someone who may decide it).
 *
 * ── Who is on the task (the claim has ONE approval step) ─────────────────────
 *
 *   A named approver        that approver's staff record, alone. They are who decides
 *     who may decide it     (expenses.rules.ts claimDecisionError); an admin may step in, as on the
 *                           page - never on their own claim (owner, 2026-12-01).
 *   "Any manager", or a     the managers the claim was SENT to (the same pool notifySubmitted tells,
 *     named approver who    minus whoever sent it and minus the claimant: a manager's claim goes to
 *     may not decide it     ANOTHER manager). The lead is the claimant's direct boss
 *                           (Employee.reportsTo) when that person may decide THIS claim under the
 *                           rank rule, otherwise the first of those managers by name. Any of them
 *                           may decide.
 *   assigned by             whoever sent it for approval - they can open the task, not decide it
 *                           (unless the expense rule itself lets them, as on the Expenses page).
 *
 * The approver can be changed while the claim is pending (ExpensesService.update). The task follows:
 * its people are worked out again and the lead moves - the same task, not a second one.
 *
 * ── The mapping ──────────────────────────────────────────────────────────────
 *
 *   claim              ->  task
 *   pending                (as it is: Not started / In progress / Waiting - the approver's business)
 *   approved               done        (Completed)
 *   rejected               cancelled   (with the reason)
 *   deleted by its owner   cancelled   (an owner withdraws a claim by deleting it - there is no
 *                                       other withdraw; a decided claim cannot be deleted at all)
 *
 *   task               ->  claim
 *   done                   approved    through ExpensesService.decide(), whoever the expense rule allows
 *   cancelled              rejected    through ExpensesService.decide() - a reason is required, as on
 *                                      the Expenses page
 *   anything else          (nothing - the claim is still waiting)
 *
 * ── Why it cannot loop ───────────────────────────────────────────────────────
 *
 * Deciding from the task calls decide(), which writes the claim and its history row, tells the
 * claimant, and then closes the task straight in the database (LinkedTaskService.closeForRecord) -
 * never back through the task side - and that close is a no-op when the task is already there.
 */
import { RankedPerson } from '../common/approver-rank';
import { effectiveRole, RoleHolder } from '../common/role-access';
import { ClaimParties, claimDecisionError, eligibleApprover } from './expenses.rules';
import { PoolPerson, claimApprovers } from './expense-parties';

/** The `sourceType` the task carries. */
export const EXPENSE_TASK_SOURCE = 'expense_claim';

/** The tag the task carries, which is what puts it on the Management board. */
export const EXPENSE_TASK_TAG = 'expense_claim';

/** Where the claim opens. Relative, for the web router. */
export const expenseClaimPath = (id: string) => `/expenses?expense=${id}`;

/** ฿ only for baht; any other currency is printed as its code, never as the wrong symbol. */
export function expenseMoney(amount: unknown, currency?: string | null): string {
  const n = Number(amount).toLocaleString();
  const c = (currency ?? 'THB').toUpperCase();
  return c === 'THB' ? `฿${n}` : `${n} ${c}`;
}

interface ClaimText {
  id: string; amount: unknown; currency?: string | null; category?: string | null;
  purpose?: string | null; description?: string | null;
}

/** "Expense: ฿1,250 fuel - Anna". */
export function taskTitleFor(e: ClaimText, claimant: string): string {
  return `Expense: ${expenseMoney(e.amount, e.currency)} ${e.category ?? 'other'}${claimant ? ` - ${claimant}` : ''}`.slice(0, 300);
}

/**
 * What the claim says, who it is for, and the way back. The receipt and files are NOT copied: they
 * stay on the claim, and the task page shows the claim's own file box where it lives.
 */
export function taskDescriptionFor(e: ClaimText, names: { claimant: string; approver?: string | null }, appUrl: string): string {
  const lines: string[] = [];
  const purpose = (e.purpose ?? '').trim();
  const detail = (e.description ?? '').trim();
  if (purpose) lines.push(`Purpose: ${purpose}`);
  if (detail) lines.push(detail);
  if (lines.length) lines.push('');
  lines.push(`Expense claim of ${names.claimant || 'a staff member'}: ${expenseMoney(e.amount, e.currency)}, ${e.category ?? 'other'}.`);
  lines.push(names.approver ? `Approver: ${names.approver}` : 'Approver: any manager');
  lines.push(`Open the claim (receipt and files are there): ${appUrl}${expenseClaimPath(e.id)}`);
  return lines.join('\n').slice(0, 8000);
}

/**
 * The logins who decide this claim at its step, lead first. The named approver alone while they may
 * decide it; otherwise the top-tier people the rank rule lets decide it (owner, 2026-12-01), the
 * claimant's boss first when they may decide it too. Whoever sent it is left out, as
 * notifySubmitted leaves them out - and so is the claimant: nobody holds the task of their own claim.
 */
export function deciderLogins(
  e: { approverId?: string | null },
  opts: {
    pool: PoolPerson[];
    parties: ClaimParties;
    boss?: (RankedPerson & { id: string }) | null;
    senderId?: string | null;
  },
): string[] {
  const { requester, named } = opts.parties;
  const listed = claimApprovers(e, opts);
  if (e.approverId && named && eligibleApprover(named, requester)) return listed;
  const boss = opts.boss && opts.boss.id !== opts.senderId && eligibleApprover(opts.boss, requester) ? opts.boss.id : null;
  return boss ? [boss, ...listed.filter((id) => id !== boss)] : listed;
}

/**
 * May this person decide this claim now - the expense module's OWN rule (claimDecisionError: the
 * role, the status, the shared rank rule and the named-approver lock), read with the more
 * privileged of the person's two roles, as the Approval Center reads it. No second rule.
 */
export function mayDecideClaim(
  viewer: RoleHolder & { id: string; additionalRoles?: readonly string[] | null },
  e: { status: string; approverId?: string | null },
  parties: ClaimParties,
): boolean {
  return e.status === 'pending' && claimDecisionError({
    role: effectiveRole(viewer),
    decider: { id: viewer.id, role: viewer.role, activeRole: viewer.activeRole, additionalRoles: viewer.additionalRoles },
    claim: e, action: 'approve', parties,
  }) === null;
}

/** What closing the task asks of the claim. */
export function decisionForTaskStatus(taskStatus: string): 'approve' | 'reject' | null {
  if (taskStatus === 'done') return 'approve';
  if (taskStatus === 'cancelled') return 'reject';
  return null;
}

/** What a decided claim makes of its task, or null while it is still open. */
export function taskStatusForDecision(claimStatus: string): 'done' | 'cancelled' | null {
  if (claimStatus === 'approved') return 'done';
  if (claimStatus === 'rejected') return 'cancelled';
  return null;
}

/** The line the task's thread gets when the claim's decision closes it. */
export function taskNoteForDecision(claimStatus: string, actorName: string, note?: string | null): string {
  const who = actorName || 'The approver';
  const why = note?.trim() ? `: ${note.trim()}` : '.';
  return claimStatus === 'approved'
    ? `${who} approved the expense claim${why} This task is completed.`
    : `${who} rejected the expense claim${why} This task is cancelled.`;
}
