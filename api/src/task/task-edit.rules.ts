/**
 * Who may change a task on the Tasks page, and to which status (owner, 2026-11-30: "Please fix this
 * to be able to edit the task data; pending tasks currently do not have the option to update task
 * status and information").
 *
 * Pure rules. `TaskService.update` enforces them on PATCH /tasks/:id and `TaskService.list` hands
 * each row the answers (`canEdit`, `allowedStatuses`, `managedIn`), so the page draws only the
 * controls the server will accept - one copy of the rule, not a second one in the browser.
 *
 * ── Who ─────────────────────────────────────────────────────────────────────
 *
 *   management (manager / super_admin / admin, by EITHER role)   any task
 *   a person on the task (lead or one of `assigneeIds`)          that task
 *   whoever created it                                           that task
 *   a closer (team leader)                                       tasks led by someone in their team
 *   anybody else                                                 403
 *
 * `assignedToId` and `assigneeIds` are EMPLOYEE ids. `createdById` is NOT one kind of id: the Tasks
 * page writes the creator's employee id (TaskService.create), while Management assign, the deal
 * follow-up sync, the approval follow-up and the help-request link write a USER id. So the creator
 * test accepts either of the caller's two ids. Comparing to one of them only is the wrong-id-type bug
 * this codebase keeps meeting: Management's own creator check compares to the user id, so a task
 * created on the Tasks page never recognises the person who created it.
 *
 * ── Which status ────────────────────────────────────────────────────────────
 *
 *   pending / overdue   ->  in_progress, done, cancelled
 *   in_progress         ->  pending, done, cancelled
 *   waiting             ->  in_progress, done, cancelled
 *   done                ->  pending, in_progress          (reopen)
 *   cancelled           ->  pending                       (reopen)
 *   submitted           ->  nothing here: a manager approves or sends it back on its Management page
 *
 * Three kinds of task belong to another module, and the Tasks page must not go round it:
 *
 *   Management-assigned (tag is a Management category)  -> no status change here at all. Their
 *     flow is start -> report -> submit -> approve, and "done" means a manager approved the report.
 *     The page links to /management/tasks/:id, where ManagementService runs the same flow every
 *     other screen uses. Linking rather than calling ManagementService from here keeps ONE place
 *     that decides what Start, Submit and Approve do.
 *   Help request (tag help_request)  -> forward only: start it, finish it. The request follows
 *     through HelpTaskLinkService (hooked into PATCH /tasks/:id). Cancelling or reopening is not
 *     offered, because the link only moves a request forward - a task cancelled or reopened here
 *     would leave its request saying something else. That is done on the help request, which then
 *     moves the task.
 *   Approval request (source approval_request)  -> closing it DECIDES the request: Done approves,
 *     Cancelled rejects - through the request's own service, and only its approver may
 *     (LinkedTaskService.beforeTaskStatus, hooked into PATCH /tasks/:id, refuses anybody else with a
 *     403). So the list offers Done / Cancelled only to the approver (`mayDecide`). A decided request
 *     is not reopened from here: its task stays as the decision left it.
 *   Purchase request (source purchase_request)  -> the same as an approval request: Done approves
 *     the PR, Cancelled rejects it, through PrService.changeStatus - an approver who did not raise it
 *     (pr/pr-task-link.rules.ts).
 *   Expense claim (source expense_claim)  -> the same, through ExpensesService.decide(), for whoever
 *     the expense rule lets decide that claim.
 *   Leave request (source leave_request)  -> the same as an approval request: Done approves the
 *     leave, Cancelled rejects it, through LeaveService - a leave approver only, never the person on
 *     leave (leave-task-link.rules.ts).
 *   Agency request (source advertising_request / material_request, tag agency_request)  -> like an
 *     approval request, but by STAGES: Done does the current stage's action through the request's
 *     own service (which may move it on and hand the task to the next stage's people), Cancelled
 *     rejects it - only for the people the module lets act (agency-request-task/agency-request-task.rules.ts).
 *   A workflow step  -> not reopened: finishing a step spawns the next one, so reopening and
 *     finishing it again would spawn that next step twice.
 */
import { ADMIN_ROLES, can, RoleHolder } from '../common/role-access';
import { TASK_CATEGORIES } from '../management/task-categories';
import { HELP_TASK_TAG } from '../help-request/help-task-link.rules';
import { APPROVAL_TASK_SOURCE, APPROVAL_TASK_TAG } from '../approvals/approval-task-link.rules';
import { PR_TASK_SOURCE, PR_TASK_TAG } from '../pr/pr-task-link.rules';
import { AGENCY_REQUEST_SOURCES, AGENCY_REQUEST_TASK_TAG } from '../agency-request-task/agency-request-task.rules';
import { EXPENSE_TASK_SOURCE, EXPENSE_TASK_TAG } from '../expenses/expense-task-link.rules';
import { LEAVE_TASK_SOURCE, LEAVE_TASK_TAG } from '../leave/leave-task-link.rules';

export type TaskStatusName = 'pending' | 'in_progress' | 'waiting' | 'submitted' | 'done' | 'overdue' | 'cancelled';

/** The tags of work assigned through Management -> Assign, which closes only by approval. */
export const MANAGEMENT_FLOW_TAGS: readonly string[] = TASK_CATEGORIES.map((c) => c.key);

export interface EditableTask {
  status: string;
  /** manual | auto | ai - an auto/ai task is never run through the Management flow (see managedIn). */
  type?: string | null;
  tag?: string | null;
  assignedToId?: string | null;
  assigneeIds?: string[] | null;
  createdById?: string | null;
  workflowInstanceId?: string | null;
  helpRequestId?: string | null;
  /** The record a task was opened for (task-link): 'approval_request' + its id. */
  sourceType?: string | null;
  sourceId?: string | null;
  assignedTo?: { teamId?: string | null } | null;
}

/** The caller's two ids and their team. `employeeId` is null for an account with no employee record. */
export interface TaskActor { userId: string; employeeId: string | null; teamId: string | null }

/**
 * The Management categories whose work really is "start -> report -> submit -> approve": everything
 * but "General task". A General task has no customer to report on (an announcement, a meeting
 * reminder, a chore), so the person responsible closes it themselves (owner, 2026-12-12: sales could
 * not mark an overdue task Complete / Done).
 */
export const REPORT_FLOW_TAGS: readonly string[] = MANAGEMENT_FLOW_TAGS.filter((k) => k !== 'general');

/**
 * Which module owns this task's status, or null when the Tasks page does.
 *
 * A task is run on its Management page only when it was ASSIGNED there for a report-flow category
 * (REPORT_FLOW_TAGS) - never when the system made it. Every auto-created task (a meeting reminder or
 * invitation, a follow-up, an onboarding step ...) carries `type: auto` and the 'general' tag, and
 * used to be locked to "start, submit, approve" for that reason alone, so each person on a meeting
 * could never close their own task (owner, 2026-12-12).
 */
export function managedIn(task: Pick<EditableTask, 'tag' | 'helpRequestId' | 'sourceType'> & { type?: string | null }):'management' | 'help_request' | 'approval_request' | 'purchase_request' | 'expense_claim' | 'leave_request' | 'agency_request' | null {
  if (task.tag && REPORT_FLOW_TAGS.includes(task.tag) && task.type !== 'auto' && task.type !== 'ai') return 'management';
  if (task.tag === HELP_TASK_TAG || task.helpRequestId) return 'help_request';
  if (task.sourceType === APPROVAL_TASK_SOURCE || task.tag === APPROVAL_TASK_TAG) return 'approval_request';
  if (task.sourceType === PR_TASK_SOURCE || task.tag === PR_TASK_TAG) return 'purchase_request';
  // an expense claim's task: closing it decides the claim, like an approval request (expenses/expense-task-link.rules.ts)
  if (task.sourceType === EXPENSE_TASK_SOURCE || task.tag === EXPENSE_TASK_TAG) return 'expense_claim';
  if (task.sourceType === LEAVE_TASK_SOURCE || task.tag === LEAVE_TASK_TAG) return 'leave_request';
  if (AGENCY_REQUEST_SOURCES.includes(task.sourceType ?? '') || task.tag === AGENCY_REQUEST_TASK_TAG) return 'agency_request';
  return null;
}

/** May this person edit this task and change its status? See the table at the top. */
export function canChangeTask(user: RoleHolder, me: TaskActor, task: EditableTask): boolean {
  if (can(user, ADMIN_ROLES)) return true;
  const people = [task.assignedToId, ...(task.assigneeIds ?? [])].filter(Boolean) as string[];
  if (me.employeeId && people.includes(me.employeeId)) return true;
  if (task.createdById && (task.createdById === me.userId || (!!me.employeeId && task.createdById === me.employeeId))) return true;
  if (can(user, ['closer']) && me.teamId && task.assignedTo?.teamId === me.teamId) return true;
  return false;
}

/**
 * May this person open the task's page? Management, anybody on it, and whoever made it - by either
 * id, for the reason above (`createdById` is an employee id or a user id, depending on the screen).
 * ManagementService.assertTaskAccess asks this; it also lets in people named with @ on the task.
 */
export function mayOpenTask(
  user: { id: string; role?: string | null; activeRole?: string | null },
  employeeId: string | null,
  task: Pick<EditableTask, 'assignedToId' | 'assigneeIds' | 'createdById'>,
): boolean {
  if ((ADMIN_ROLES as readonly string[]).includes(user.role ?? user.activeRole ?? '')) return true;
  const people = (task.assigneeIds?.length ? task.assigneeIds : [task.assignedToId]).filter(Boolean) as string[];
  if (employeeId && people.includes(employeeId)) return true;
  return !!task.createdById && (task.createdById === user.id || task.createdById === employeeId);
}

const BASE: Record<string, TaskStatusName[]> = {
  pending: ['in_progress', 'done', 'cancelled'],
  overdue: ['in_progress', 'done', 'cancelled'],
  in_progress: ['pending', 'done', 'cancelled'],
  waiting: ['in_progress', 'done', 'cancelled'],
  done: ['pending', 'in_progress'],
  cancelled: ['pending'],
  submitted: [],
};

/**
 * The statuses this task may be moved to from the Tasks page (never includes its own).
 *
 * `mayDecide`: whether this person may decide the record an approval task was opened for (its
 * approver). The list passes the answer per person; the server's own check (statusChangeRefusal)
 * asks only whether the move exists at all, and LinkedTaskService decides who may make it.
 */
export function allowedStatuses(task: EditableTask, opts: { mayDecide?: boolean; manager?: boolean } = {}): TaskStatusName[] {
  const owner = managedIn(task);
  if (owner === 'management') {
    // The person on it hands in a report and waits for approval (Management page). Management itself
    // may close or cancel it straight away - e.g. an overdue task nobody will report on. That is the
    // approval, given by someone who may give it.
    return opts.manager && ['pending', 'overdue', 'in_progress', 'waiting'].includes(task.status) ? ['done', 'cancelled'] : [];
  }
  let next = BASE[task.status] ?? [];
  if (owner === 'approval_request' || owner === 'purchase_request' || owner === 'expense_claim' || owner === 'leave_request' || owner === 'agency_request') {
    // decided (done / cancelled): stays as the decision left it; open: start it, or decide it
    if (task.status === 'done' || task.status === 'cancelled') return [];
    next = next.filter((s) => s === 'in_progress' || ((s === 'done' || s === 'cancelled') && opts.mayDecide));
  }
  if (owner === 'help_request') {
    // forward only - see the header
    next = next.filter((s) => s === 'in_progress' || s === 'done');
    if (task.status === 'done' || task.status === 'cancelled') next = [];
  }
  if (task.workflowInstanceId && (task.status === 'done' || task.status === 'cancelled')) next = [];
  return next;
}

/** Why this status change is refused, or null when it may go ahead. */
export function statusChangeRefusal(task: EditableTask, to: string, reason?: string | null, opts: { manager?: boolean } = {}): string | null {
  if (to === task.status) return null;
  const owner = managedIn(task);
  if (owner === 'management') {
    if (opts.manager && allowedStatuses(task, { manager: true }).includes(to as TaskStatusName)) {
      return to === 'cancelled' && !(reason ?? '').trim() ? 'Please give a reason for cancelling.' : null;
    }
    return 'This task is run on its Management page: start, submit and approve it there.';
  }
  if (task.status === 'submitted') {
    return 'This task is waiting for a manager to approve it on its Management page.';
  }
  if (!allowedStatuses(task, { mayDecide: true }).includes(to as TaskStatusName)) {
    if (owner === 'help_request') return 'Cancel or reopen this on its help request; the task follows the request.';
    if (owner === 'approval_request') return 'This approval request was already decided; its task follows the decision.';
    if (owner === 'purchase_request') return 'This purchase request was already decided; its task follows the PR.';
    if (owner === 'expense_claim') return 'This expense claim was already decided; its task follows the decision.';
    if (owner === 'leave_request') return 'This leave request was already decided or withdrawn; its task follows the leave.';
    if (owner === 'agency_request') return 'This agency request is finished; its task follows the request.';
    if (task.workflowInstanceId) return 'A finished workflow step cannot be reopened; the next step has already started.';
    return `A ${task.status.replace(/_/g, ' ')} task cannot be moved to ${to.replace(/_/g, ' ')}.`;
  }
  if (to === 'cancelled' && !(reason ?? '').trim()) return 'Please give a reason for cancelling.';
  return null;
}

/**
 * Which information fields are owned by another module. A Management-assigned task's due date and
 * people are changed by a manager (ManagementService.reassign enforces the same), and no task may be
 * moved into or out of the Management or help-request flow by changing its tag here.
 */
export function fieldRefusal(
  user: RoleHolder,
  task: EditableTask,
  change: { dueDate?: boolean; people?: boolean; tag?: string | null },
): string | null {
  if (managedIn(task) === 'management' && (change.dueDate || change.people) && !can(user, ADMIN_ROLES)) {
    return 'Only Management can change the due date or the people on a Management task.';
  }
  if (change.tag !== undefined && (change.tag ?? '') !== (task.tag ?? '')) {
    const flowTags = [...REPORT_FLOW_TAGS, HELP_TASK_TAG, APPROVAL_TASK_TAG, PR_TASK_TAG, EXPENSE_TASK_TAG, LEAVE_TASK_TAG, AGENCY_REQUEST_TASK_TAG];
    if (flowTags.includes(task.tag ?? '') || flowTags.includes(change.tag ?? '')) {
      return 'The type of a Management, help-request or approval task cannot be changed here.';
    }
  }
  return null;
}
