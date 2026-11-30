/**
 * A leave request and the Management task opened for it - pure rules (owner, 2026-11-30).
 *
 * The owner asked, for Approvals and then for Leave: "connect this page to management task: every
 * time someone requests approval it needs to be copied to management task, and if we update there
 * it will also update or show here."
 *
 * ── Who decides a leave today ────────────────────────────────────────────────
 *
 * One step. Nobody is named on a leave: any leave approver decides it (canApproveLeave - admin,
 * super_admin, manager, closer, by permanent role), on the Leave page or in the Approval Center.
 * A task needs one person to hold it, so it goes to the requester's line:
 *
 *   lead   1. their direct supervisor (Employee.reportsToId), when that person is a leave approver
 *          2. else the leader of their team (Team.leaderId), when that person is a leave approver
 *          3. else nobody: no task, a warning in the log. The leave is still in the Approval
 *             Center and on the Leave page for every approver, exactly as before.
 *   assigned by  the requester's login - they can open the task, not decide it
 *
 * A supervisor without an approver role is skipped rather than given the task: they could not
 * close it (the role is what the leave routes check), so it would sit on their list for ever.
 *
 * ── The mapping ──────────────────────────────────────────────────────────────
 *
 *   leave              ->  task
 *   pending                (as it is: Not started / In progress / Waiting)
 *   approved               done        (Completed)
 *   rejected               cancelled   (the reason is written on the task)
 *   cancelled              cancelled   (withdrawn by the person on leave)
 *
 *   task               ->  leave
 *   done                   approved   through LeaveService.approve, by a leave approver only
 *   cancelled              rejected   through LeaveService.reject, by a leave approver only
 *   anything else          (nothing - the leave is still pending)
 *
 * The person on leave never decides their own leave from the task, even when they hold an
 * approver role themselves.
 *
 * ── Personal data ────────────────────────────────────────────────────────────
 *
 * The task carries only what an approver already sees in the leave list's columns: who, the
 * type, the dates, the number of days. NOT the reason (it can be medical) and NOT the files (a
 * medical certificate): those stay on the leave, behind the leave's own access rule, and the task
 * links there.
 */

/** The `sourceType` the task carries. */
export const LEAVE_TASK_SOURCE = 'leave_request';

/** The tag the task carries, which is what puts it on the Management board. */
export const LEAVE_TASK_TAG = 'leave_request';

/** The Leave page's own words for each type (web i18n leave.type*). */
const TYPE_LABEL: Record<string, string> = {
  sick: 'Sick Leave', annual: 'Annual Leave', personal: 'Personal Leave', other: 'Other leave',
};

export function leaveTypeLabel(type: string | null | undefined): string {
  const t = (type ?? '').trim();
  return TYPE_LABEL[t] ?? (t ? `${t.charAt(0).toUpperCase()}${t.slice(1).replace(/_/g, ' ')} leave` : 'Leave');
}

/** "3 Dec 2026". A leave's dates are calendar days (@db.Date, midnight UTC), so read in UTC. */
export function leaveDay(d: Date | string): string {
  const x = new Date(d);
  if (isNaN(x.getTime())) return '';
  return x.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** "3 Dec 2026 - 5 Dec 2026 (3 days)", or one date for a one-day leave. */
export function leaveSpan(l: { startDate: Date | string; endDate: Date | string; days?: number | null }): string {
  const from = leaveDay(l.startDate);
  const to = leaveDay(l.endDate);
  const dates = from === to ? from : `${from} - ${to}`;
  const n = l.days ?? 0;
  return n > 0 ? `${dates} (${n} ${n === 1 ? 'day' : 'days'})` : dates;
}

/** Where the leave opens. Relative, for the web router. */
export const leaveRequestPath = (id: string) => `/leave?request=${id}`;

/** "Leave: Anna - Sick Leave, 3 Dec 2026 - 5 Dec 2026 (3 days)". */
export function taskTitleFor(l: { leaveType: string; startDate: Date | string; endDate: Date | string; days?: number | null }, requester: string): string {
  return `Leave: ${requester || 'Staff'} - ${leaveTypeLabel(l.leaveType)}, ${leaveSpan(l)}`.slice(0, 300);
}

/** Who, what, when - and the way back. Never the reason, never the files. */
export function taskDescriptionFor(
  l: { id: string; leaveType: string; startDate: Date | string; endDate: Date | string; days?: number | null },
  requester: string,
  appUrl: string,
): string {
  return [
    `Leave request from ${requester || 'a member of staff'}.`,
    `Type: ${leaveTypeLabel(l.leaveType)}`,
    `Dates: ${leaveSpan(l)}`,
    '',
    'Approve or reject it here or on the Leave page. The reason and any files stay on the leave request.',
    `Open the leave request: ${appUrl}${leaveRequestPath(l.id)}`,
  ].join('\n');
}

/** What closing the task asks of the leave. */
export function decisionForTaskStatus(taskStatus: string): 'approve' | 'reject' | null {
  if (taskStatus === 'done') return 'approve';
  if (taskStatus === 'cancelled') return 'reject';
  return null;
}

/** What a leave's status makes of its task, or null while it is still pending. */
export function taskStatusForLeave(leaveStatus: string): 'done' | 'cancelled' | null {
  if (leaveStatus === 'approved') return 'done';
  if (leaveStatus === 'rejected' || leaveStatus === 'cancelled') return 'cancelled';
  return null;
}

/** The line the task's thread gets when the leave's outcome closes it. */
export function taskNoteForLeave(leaveStatus: string, actorName: string, reason?: string | null): string {
  const who = actorName || 'An approver';
  const why = reason?.trim() ? `: ${reason.trim()}` : '.';
  if (leaveStatus === 'approved') return `${who} approved the leave request. This task is completed.`;
  if (leaveStatus === 'rejected') return `${who} rejected the leave request${why} This task is cancelled.`;
  return `${actorName || 'The requester'} withdrew the leave request. This task is cancelled.`;
}

/** The task's `reason` when it is cancelled because of its leave. */
export function taskReasonForLeave(leaveStatus: string, reason?: string | null): string | null {
  if (leaveStatus === 'rejected') return `Leave request rejected${reason?.trim() ? `: ${reason.trim()}` : ''}`;
  if (leaveStatus === 'cancelled') return 'Leave request withdrawn by the requester';
  return null;
}

/** A person who might hold the task: their staff record and their login. */
export interface LeaveDeciderCandidate {
  employeeId: string;
  isActive?: boolean | null;
  user?: { id: string; role?: string | null; isActive?: boolean | null } | null;
}

/**
 * The first of the requester's line who can actually decide the leave: active, with an active
 * login, a leave approver by `mayApprove`, and not the requester. `line` is [supervisor, team leader].
 */
export function pickLeaveDecider(
  requester: { employeeId: string; userId?: string | null },
  line: (LeaveDeciderCandidate | null | undefined)[],
  mayApprove: (u: { role?: string | null }) => boolean,
): LeaveDeciderCandidate | null {
  for (const c of line) {
    if (!c || c.isActive === false || !c.user || c.user.isActive === false) continue;
    if (c.employeeId === requester.employeeId || (requester.userId && c.user.id === requester.userId)) continue;
    if (!mayApprove(c.user)) continue;
    return c;
  }
  return null;
}
