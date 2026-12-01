/**
 * A purchase request (PR Tracking) and the Management task opened for it - pure rules (owner,
 * 2026-11-30).
 *
 * The owner asked, for Approvals and then for PR Tracking: "connect this page to management task:
 * every time someone requests approval it needs to be copied to management task, and if we update
 * there it will also update or show here." Every NEW PR opens ONE task, held by whoever has to act
 * on the PR at its current step; the task follows the step.
 *
 * ── The step mapping ─────────────────────────────────────────────────────────
 *
 *   PR status                     who holds the task           task
 *   draft                         the requester (to submit it)  open (pending / in progress / waiting)
 *   submitted, waiting_approval   the APPROVER named on the PR  open - the lead moves to the approver
 *   approved                      -                             done        (Completed)
 *   purchasing, ordered,
 *   received, completed           -                             done        (stays done)
 *   rejected                      -                             cancelled   (the reason is written on the task)
 *   rejected -> submitted again   the approver                  reopened (pending), led by the approver
 *   cancelled                     -                             cancelled   (with the reason) - unless the
 *                                                               task is already done: the approval it stood
 *                                                               for did happen, so it stays Completed and
 *                                                               its thread says the PR was cancelled later
 *
 * Why the task ends at the approval and not at "completed": the owner's words are about requests for
 * approval. Purchasing, ordering and receiving are not a decision; they are the responsible buyer's
 * work on the PR page, and receiving posts stock. A task that stayed open through them would make
 * "Done" mean four different things, and a click on a task must never post stock.
 *
 *   task               ->  PR
 *   done                   approved    through PrService.changeStatus, by an approver only
 *   cancelled              rejected    through PrService.changeStatus, by an approver only (a reason is required)
 *   anything else          (nothing)
 *
 * Who may decide from the task: whoever may decide on the PR page (prDecisionRefusal - an approver
 * role, and since 2026-12-01 the shared rank rule: never your own PR, a closer only for people below
 * a closer, a manager's PR by another manager) and only while the PR waits for approval.
 *
 * PR Tracking has no tag / CC field, so nobody else is added to the task.
 */
import { type PrPerson, prDecisionRefusal } from './pr-workflow';

/** The `sourceType` the task carries. */
export const PR_TASK_SOURCE = 'purchase_request';

/** The tag the task carries, which is what puts it on the Management board. */
export const PR_TASK_TAG = 'purchase_request';

/** Where the PR opens. Relative, for the web router. */
export const prPath = (id: string) => `/pr/${id}`;

/** "PR PR-2026-00012: Printer toner". */
export function prTaskTitle(pr: { prNumber: string; title: string }): string {
  return `PR ${pr.prNumber}: ${pr.title}`.slice(0, 300);
}

/** The PR's own words, who raised it, the amount, and the way back. */
export function prTaskDescription(
  pr: { id: string; description?: string | null; department?: string | null; budgetTotal?: unknown },
  names: { requester: string },
  appUrl: string,
): string {
  const lines: string[] = [];
  const own = (pr.description ?? '').trim();
  if (own) lines.push(own, '');
  lines.push(`Requested by ${names.requester || 'someone'}.`);
  if (pr.department) lines.push(`Department: ${pr.department}`);
  const budget = Number(pr.budgetTotal ?? NaN);
  if (Number.isFinite(budget) && budget > 0) lines.push(`Budget: ${budget.toLocaleString('en-US', { maximumFractionDigits: 2 })} THB`);
  lines.push(`Open the purchase request: ${appUrl}${prPath(pr.id)}`);
  return lines.join('\n').slice(0, 8000);
}

/** The step a PR is at, as the task sees it. */
export type PrTaskStep =
  | { kind: 'open'; actor: 'requester' | 'approver' }
  | { kind: 'close'; to: 'done' | 'cancelled' };

export function prTaskStep(status: string): PrTaskStep {
  if (status === 'draft') return { kind: 'open', actor: 'requester' };
  if (status === 'submitted' || status === 'waiting_approval') return { kind: 'open', actor: 'approver' };
  if (status === 'rejected' || status === 'cancelled') return { kind: 'close', to: 'cancelled' };
  // approved, purchasing, ordered, received, completed - the approval happened
  return { kind: 'close', to: 'done' };
}

/** Is the PR waiting for an approver's decision? */
export const awaitsDecision = (status: string): boolean => status === 'submitted' || status === 'waiting_approval';

/** The login who acts at this step: the requester, the named approver, or nobody (no approver named). */
export function actorAt(pr: { status: string; createdById: string; approverId?: string | null }): string | null {
  const step = prTaskStep(pr.status);
  if (step.kind !== 'open') return null;
  return step.actor === 'requester' ? pr.createdById : (pr.approverId ?? null);
}

/** What closing the task asks of the PR. */
export function prDecisionForTaskStatus(taskStatus: string): 'approved' | 'rejected' | null {
  if (taskStatus === 'done') return 'approved';
  if (taskStatus === 'cancelled') return 'rejected';
  return null;
}

/**
 * May this person approve / reject the PR from its task? The PR page's own rule (prDecisionRefusal),
 * while the PR waits for approval - and never the person who raised it. `requester` is the PR's
 * creator with their roles (User.role / activeRole / additionalRoles) - required, so no caller can
 * forget it and let a closer decide a manager's PR.
 */
export function canDecidePrFromTask(
  actor: { id: string; role?: string | null; activeRole?: string | null; additionalRoles?: readonly string[] | null } | null | undefined,
  pr: { status: string; createdById: string },
  requester: PrPerson,
): boolean {
  if (!actor?.id) return false;
  if (!awaitsDecision(pr.status)) return false;
  if (actor.id === pr.createdById) return false;
  return prDecisionRefusal(actor, { ...requester, id: pr.createdById }, 'approved') === null;
}

/** The PR's status in the words the task page uses for a record (pending / approved / rejected ...). */
export function sourceStatusFor(status: string): string {
  if (status === 'draft') return 'draft';
  if (awaitsDecision(status)) return 'pending';
  if (status === 'rejected') return 'rejected';
  if (status === 'cancelled') return 'cancelled';
  return 'approved';
}

/** The people on the task once the lead moves: the new lead first, the old lead off, anybody else kept. */
export function handOver(current: { assignedToId?: string | null; assigneeIds?: string[] | null }, lead: string) {
  const others = (current.assigneeIds ?? []).filter((id) => id !== current.assignedToId && id !== lead);
  return { assignedToId: lead, assigneeIds: [lead, ...others].slice(0, 20) };
}

/** The line the task's thread gets when the PR moved it. */
export function prTaskNote(
  pr: { status: string; prNumber: string; rejectReason?: string | null; cancelReason?: string | null },
  actorName: string,
  ctx: { lead?: string | null; reopened?: boolean; afterDone?: boolean } = {},
): string {
  const who = actorName || 'Someone';
  const why = (s?: string | null) => (s?.trim() ? `: ${s.trim().replace(/[.!?]+$/, '')}.` : '.');
  switch (pr.status) {
    case 'approved': return `${who} approved PR ${pr.prNumber}. This task is completed.`;
    case 'rejected': return `${who} rejected PR ${pr.prNumber}${why(pr.rejectReason)} This task is cancelled.`;
    case 'cancelled':
      return ctx.afterDone
        ? `${who} cancelled PR ${pr.prNumber} after it was approved${why(pr.cancelReason)} This task stays completed.`
        : `${who} cancelled PR ${pr.prNumber}${why(pr.cancelReason)} This task is cancelled.`;
    default: {
      const lead = ctx.lead ? `waiting for ${ctx.lead} to approve it` : 'no approver is named, so any manager can approve it';
      return `${who} ${ctx.reopened ? 'resubmitted' : 'submitted'} PR ${pr.prNumber} - ${lead}.`;
    }
  }
}

/** The reason a cancelled task carries. */
export function prTaskReason(pr: { status: string; rejectReason?: string | null; cancelReason?: string | null }): string | null {
  if (pr.status === 'rejected') return `PR rejected${pr.rejectReason?.trim() ? `: ${pr.rejectReason.trim()}` : ''}`;
  if (pr.status === 'cancelled') return `PR cancelled${pr.cancelReason?.trim() ? `: ${pr.cancelReason.trim()}` : ''}`;
  return null;
}
