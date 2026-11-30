/**
 * A help request and the management task opened for it - pure rules (owner, 2026-11-30).
 *
 * The owner asked: "if someone makes a help request, it needs to show also in management task", and
 * chose a LINKED TASK over a second list on the Management page. So every new help request opens one
 * task, and the two keep each other's status. This file decides WHAT each side becomes when the
 * other one moves; help-task-link.service.ts is the only code that writes it.
 *
 * ── The mapping ──────────────────────────────────────────────────────────────
 *
 *   help request            ->  task
 *   pending                     pending        (Not started)
 *   accepted / in_progress      in_progress    (a task already waiting for approval stays there)
 *   waiting                     waiting
 *   completed  ("Done")         done           (Completed)
 *   cancelled                   cancelled
 *   rejected                    cancelled      (the reason is written on the task)
 *
 *   task                    ->  help request
 *   in_progress (started)       accepted       only while the request is still pending
 *   done (approved/completed)   completed      only while the request is still open
 *   anything else               (nothing)
 *
 * The task side moves the request only forward and only from an open state: a request that was
 * rejected or cancelled is a decision the requester was told about, and a task closed later must not
 * quietly reopen it as "Done".
 *
 * ── Why it cannot loop ───────────────────────────────────────────────────────
 *
 * The service writes the OTHER side straight to the database, never through that side's own
 * service, so a sync never triggers a sync. And each function below answers null when the other side
 * is already where it should be, so even a second call is a no-op.
 */

/** The tag the linked task carries, which is also what puts it on the Management board. */
export const HELP_TASK_TAG = 'help_request';

export const OPEN_REQUEST = ['pending', 'accepted', 'in_progress', 'waiting'] as const;

export type TaskStatusName = 'pending' | 'in_progress' | 'waiting' | 'submitted' | 'done' | 'overdue' | 'cancelled';
export type TaskPriorityName = 'medium' | 'high' | 'urgent';

/** What the task should be while the request is in this status. */
export const TASK_STATUS_FOR_REQUEST: Record<string, TaskStatusName> = {
  pending: 'pending',
  accepted: 'in_progress',
  in_progress: 'in_progress',
  waiting: 'waiting',
  completed: 'done',
  cancelled: 'cancelled',
  rejected: 'cancelled',
};

/**
 * A help request's priority in the task's words. The Management screens know three - Normal
 * (medium), Important (high), Urgent - and show anything else as "Normal", so a Low request opens a
 * Normal task rather than one whose label would not match what is stored.
 */
export function taskPriorityFor(priority: string | null | undefined): TaskPriorityName {
  if (priority === 'urgent') return 'urgent';
  if (priority === 'high') return 'high';
  return 'medium';
}

/** "HR-00069 · Need a price approval" - the number first, so the task list can be searched by it. */
export function taskTitleFor(req: { requestNo: string; subject: string }): string {
  return `${req.requestNo} · ${req.subject}`.slice(0, 300);
}

/** The request's own words, then where it came from. */
export function taskDescriptionFor(
  req: { id: string; requestNo: string; description?: string | null },
  appUrl: string,
): string {
  const own = (req.description ?? '').trim();
  const back = `From help request ${req.requestNo}: ${appUrl}/help-requests?id=${req.id}`;
  return (own ? `${own}\n\n${back}` : back).slice(0, 8000);
}

/** The link back, for a page: relative, so the web router opens it. */
export const helpRequestPath = (id: string) => `/help-requests?id=${id}`;

/**
 * The task status the request now calls for, or null when the task is already right (or must not
 * move). A task waiting for a manager's approval is not pulled back to "in progress" by the request
 * being marked On Process - the approval still decides it.
 */
export function taskStatusForRequest(requestStatus: string, taskStatus: string): TaskStatusName | null {
  const target = TASK_STATUS_FOR_REQUEST[requestStatus];
  if (!target || target === taskStatus) return null;
  if (target === 'in_progress' && taskStatus === 'submitted') return null;
  return target;
}

/** The request status the task now calls for, or null when the request stays as it is. */
export function requestStatusForTask(taskStatus: string, requestStatus: string): 'accepted' | 'completed' | null {
  if (taskStatus === 'done' && (OPEN_REQUEST as readonly string[]).includes(requestStatus)) return 'completed';
  if (taskStatus === 'in_progress' && requestStatus === 'pending') return 'accepted';
  return null;
}

/** The one line the task's thread gets when the request moves it, so the task says why it closed. */
export function taskNoteForRequest(requestNo: string, requestStatus: string, actorName: string, reason?: string | null): string {
  const who = actorName || 'Someone';
  switch (requestStatus) {
    case 'completed': return `${who} marked help request ${requestNo} as Done, so this task is completed.`;
    case 'rejected': return `${who} rejected help request ${requestNo}${reason ? `: ${reason}` : ''}. This task is cancelled.`;
    case 'cancelled': return `Help request ${requestNo} was cancelled by ${who}. This task is cancelled.`;
    case 'accepted': return `${who} accepted help request ${requestNo}.`;
    default: return `${who} moved help request ${requestNo} to ${requestStatus.replace(/_/g, ' ')}.`;
  }
}
