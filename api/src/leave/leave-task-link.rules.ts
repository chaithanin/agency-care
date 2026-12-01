/**
 * A leave request and the Management task opened for it - pure rules (owner, 2026-11-30).
 *
 * The owner asked, for Approvals and then for Leave: "connect this page to management task: every
 * time someone requests approval it needs to be copied to management task, and if we update there
 * it will also update or show here."
 *
 * ── Who decides a leave (owner, 2026-12-01) ──────────────────────────────────
 *
 * One step. Nobody is named on a leave: the top tier decides it - manager, admin, super_admin, by
 * any role they hold - and never the person on leave; a manager's own leave goes to another
 * top-tier person (leave-approval.rules.ts, the one rule). A closer no longer decides leave.
 *
 * The task goes to the first person who CAN decide it under that rule:
 *
 *   lead   1. their direct supervisor (Employee.reportsToId)
 *          2. else the leader of their team (Team.leaderId)
 *          3. else up the line: the supervisor's supervisor, and so on (then the same above the
 *             team leader) - a closer's own manager, typically
 *          4. else the managers - every active manager who may decide it, the requester never
 *             among them; only when there is no such manager, the administrators
 *   assigned by  the requester's login - they can open the task, not decide it
 *
 * Somebody the rule refuses is skipped rather than given the task: they could not close it, so it
 * would sit on their list for ever while telling everyone it was being dealt with. Before this
 * date, a closer supervisor held the task, and a requester with nobody able in their line got no
 * task at all.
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

/** A person who might hold the task: their staff record and their login with its roles. */
export interface LeaveDeciderCandidate {
  employeeId: string;
  name?: string | null;
  isActive?: boolean | null;
  user?: {
    id: string; role?: string | null; activeRole?: string | null; additionalRoles?: readonly string[] | null; isActive?: boolean | null;
  } | null;
}

type MayDecide = (u: NonNullable<LeaveDeciderCandidate['user']>) => boolean;

/** Could this candidate hold the task: active, with an active login, not the requester, and allowed by `mayDecide`. */
function able(requester: { employeeId: string; userId?: string | null }, c: LeaveDeciderCandidate | null | undefined, mayDecide: MayDecide): c is LeaveDeciderCandidate {
  if (!c || c.isActive === false || !c.user || c.user.isActive === false) return false;
  if (c.employeeId === requester.employeeId || (requester.userId && c.user.id === requester.userId)) return false;
  return mayDecide(c.user);
}

/**
 * The first of the requester's line who can actually decide the leave. `line` is [supervisor, team
 * leader, then the people above them]; `mayDecide` is the leave's rule for this requester.
 */
export function pickLeaveDecider(
  requester: { employeeId: string; userId?: string | null },
  line: (LeaveDeciderCandidate | null | undefined)[],
  mayDecide: MayDecide,
): LeaveDeciderCandidate | null {
  return line.find((c): c is LeaveDeciderCandidate => able(requester, c, mayDecide)) ?? null;
}

const holds = (c: LeaveDeciderCandidate, role: string) =>
  [c.user?.role, c.user?.activeRole, ...(c.user?.additionalRoles ?? [])].includes(role);

/**
 * When nobody in the line can decide: the managers who can (manager is the top BUSINESS role), by
 * name; only when there are none, the administrators who can. At most 20 - a task's limit.
 */
export function fallbackLeaveDeciders(
  requester: { employeeId: string; userId?: string | null },
  pool: LeaveDeciderCandidate[],
  mayDecide: MayDecide,
): LeaveDeciderCandidate[] {
  const ok = pool.filter((c) => able(requester, c, mayDecide))
    .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '') || a.employeeId.localeCompare(b.employeeId));
  const managers = ok.filter((c) => holds(c, 'manager'));
  return (managers.length ? managers : ok).slice(0, 20);
}
