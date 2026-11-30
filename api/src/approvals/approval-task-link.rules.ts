/**
 * A general approval request and the Management task opened for it - pure rules (owner, 2026-11-30).
 *
 * The owner asked: "connect this page to management task: every time someone requests approval it
 * needs to be copied to management task, and if we update there it will also update or show here."
 * Only the general requests made with "New Approval Request" - not leave, expense, PR, document or
 * agency approvals, which have their own pages and their own approvers.
 *
 * ── Who is on the task ───────────────────────────────────────────────────────
 *
 *   lead           the APPROVER (their staff record) - the one person who decides
 *   others         the people TAGGED on the request ("if our staff tag management it should show
 *                  also in management task") - it is on their Management / My tasks, they do not decide
 *   assigned by    the requester (createdById, a login) - they can open the task, not act on it
 *
 * ── The mapping ──────────────────────────────────────────────────────────────
 *
 *   request            ->  task
 *   pending                (as it is: Not started / In progress / Waiting - the approver's own business)
 *   approved               done        (Completed)
 *   rejected               cancelled   (the note is written on the task)
 *
 *   task               ->  request
 *   done                   approved    through the module's own decide(), by the approver only
 *   cancelled              rejected    through the module's own decide(), by the approver only
 *   anything else          (nothing - the request is still waiting)
 *
 * A task closed by anybody else is refused, not ignored: a task marked done while its request is
 * still pending would say the opposite of the request.
 *
 * ── Why it cannot loop ───────────────────────────────────────────────────────
 *
 * Deciding from the task calls the request's decide(), which writes the request and then closes the
 * task straight in the database (LinkedTaskService.closeForRecord) - never back through the task
 * side - and that close is a no-op when the task is already there.
 */

/** The `sourceType` the task carries. */
export const APPROVAL_TASK_SOURCE = 'approval_request';

/** The tag the task carries, which is what puts it on the Management board. */
export const APPROVAL_TASK_TAG = 'approval_request';

/** "Approval: Budget for the fair". */
export function taskTitleFor(r: { title: string }): string {
  return `Approval: ${r.title}`.slice(0, 300);
}

/** Where the request opens. Relative, for the web router. */
export const approvalRequestPath = (id: string) => `/approvals?request=${id}`;

/**
 * The request's own words, who asked, who else is on it, and the way back. Files are NOT copied:
 * they are uploaded to the request after it is made, and the task page shows the request's own.
 */
export function taskDescriptionFor(
  r: { id: string; detail?: string | null; category?: string | null },
  names: { requester: string; tagged?: string[] },
  appUrl: string,
): string {
  const lines: string[] = [];
  const own = (r.detail ?? '').trim();
  if (own) lines.push(own, '');
  lines.push(`Requested by ${names.requester || 'someone'}.`);
  if (r.category) lines.push(`Category: ${r.category.replace(/_/g, ' ')}`);
  if (names.tagged?.length) lines.push(`Tagged: ${names.tagged.join(', ')}`);
  lines.push(`Open the request: ${appUrl}${approvalRequestPath(r.id)}`);
  return lines.join('\n').slice(0, 8000);
}

/** What closing the task asks of the request. */
export function decisionForTaskStatus(taskStatus: string): 'approve' | 'reject' | null {
  if (taskStatus === 'done') return 'approve';
  if (taskStatus === 'cancelled') return 'reject';
  return null;
}

/** What a decided request makes of its task, or null while it is still pending. */
export function taskStatusForDecision(requestStatus: string): 'done' | 'cancelled' | null {
  if (requestStatus === 'approved') return 'done';
  if (requestStatus === 'rejected') return 'cancelled';
  return null;
}

/** The line the task's thread gets when the request's decision closes it. */
export function taskNoteForDecision(requestStatus: string, actorName: string, note?: string | null): string {
  const who = actorName || 'The approver';
  const why = note?.trim() ? `: ${note.trim()}` : '.';
  return requestStatus === 'approved'
    ? `${who} approved the request${why} This task is completed.`
    : `${who} rejected the request${why} This task is cancelled.`;
}
