/**
 * The quick buttons on a task's row in the lists (owner, 2026-12-10, on Management › All tasks: "quick
 * status change (started / done) and a quick comment on each row").
 *
 * Pure rules. A button is offered only where the call behind it is one the server already accepts, and
 * it goes through that same call: nothing here moves a task by itself.
 *
 *   start    POST /management/tasks/:id/start     ManagementService.start - anybody who may act on it
 *   done     PATCH /tasks/:id {status: 'done'}     TaskService.update - canChangeTask + allowedStatuses
 *   report   opens /management/tasks/:id#report    a Management-assigned task is finished by handing in
 *                                                  its report and having it approved; Done must not skip that
 *   approve  POST /management/tasks/:id/approve   a manager, on a task waiting for approval
 *   attach   POST /attachments/task/:id            the task's Files, by the attachments' own rule (`mayAttach`)
 *
 * Owner, 2026-12-15: the cards on every Management page carry them, not only All tasks' list - Home,
 * My task plan, Sellers' tasks, the search and the pipeline ask the same rules (TaskBoardService.quickFor).
 *
 * What is NOT offered, and why:
 *   - Done on a task opened for a request (approval, PR, expense, leave, agency request): closing it
 *     DECIDES the request, and a decision is made on the request or the task page, with its reason.
 *   - Done on a task opened for any other record: that record's own rule decides who may close it, and
 *     a record with no rule refuses (LinkedTaskService.beforeTaskStatus), so the list leaves it to the
 *     task page. Only a task with no record, or one that only says where it came from
 *     (PLAIN_SOURCES: a chat message, a follow-up, a meeting reminder), is closed from the list.
 *   - Done on a Management-assigned task that was not started: start it first, then hand in the report.
 *   - Anything to somebody who may only read the task. Acting is for the people on it and management,
 *     the same test ManagementService.assertTaskAccess makes for 'act' (`workersOf` below).
 */
import { isAttachManager, onTaskForFiles } from '../attachments/attachments.rules';
import { allowedStatuses, managedIn, type EditableTask } from '../task/task-edit.rules';
import { PLAIN_SOURCES } from '../task-link/task-link.rules';

export type QuickMove = 'start' | 'done' | 'report' | 'approve';

/**
 * The people who may act on a task: everybody on it, or its lead when the list of people is empty.
 * ManagementService.assertTaskAccess asks this for 'act', so the buttons and the 403 cannot disagree.
 */
export function workersOf(task: { assignedToId?: string | null; assigneeIds?: string[] | null }): string[] {
  return ((task.assigneeIds?.length ? task.assigneeIds : [task.assignedToId]) ?? []).filter((v): v is string => !!v);
}

export interface QuickViewer {
  /** manager, super_admin or admin, as ManagementService.isManager reads it */
  manager: boolean;
  employeeId: string | null;
  /** The login, for the creator's own files (Task.createdById is a USER id there). */
  userId?: string | null;
  /** A management role for files, by either role - attachments.controller.ts `actorOf` (closers count). */
  filesManager?: boolean;
}

/** Whether either of a person's roles counts as management for files, as attachments.controller.ts `actorOf` reads them. */
export const filesManagerOf = (user: { role?: string | null; activeRole?: string | null }) =>
  isAttachManager(user.role) || isAttachManager(user.activeRole ?? user.role);

/**
 * Attach: the same answer POST /attachments/task/:id gives (AttachmentsService.assertRecordAccess) -
 * a management role, closers included, or somebody on the task, or whoever created it. A task kept
 * private from the person looking is in no list, so its files are not offered either.
 */
export function mayAttach(
  task: { assignedToId?: string | null; assigneeIds?: string[] | null; createdById?: string | null },
  viewer: QuickViewer,
): boolean {
  return !!viewer.filesManager || onTaskForFiles({ userId: viewer.userId, employeeId: viewer.employeeId }, task);
}

export type QuickTask = EditableTask & { status: string };

const NOT_STARTED = ['pending', 'overdue', 'waiting'];
/** A request's own decision closes these; the list never does. */
const DECIDED_ON_THE_RECORD = ['approval_request', 'purchase_request', 'expense_claim', 'leave_request', 'agency_request'];

export function quickMoves(task: QuickTask, viewer: QuickViewer): QuickMove[] {
  const acts = viewer.manager || (!!viewer.employeeId && workersOf(task).includes(viewer.employeeId));
  if (!acts) return [];
  const owner = managedIn(task);
  if (task.status === 'submitted') {
    // Approve on the list is the same Approve as on the task page, for the tasks a manager approves.
    // A request's task is decided on the request, by its approver.
    return viewer.manager && (owner === 'management' || owner === null) ? ['approve'] : [];
  }
  const moves: QuickMove[] = [];
  if (NOT_STARTED.includes(task.status)) moves.push('start');
  if (owner === 'management') {
    if (task.status === 'in_progress' || task.status === 'waiting') moves.push('report');
    // Management may close it straight away: that is the approval (allowedStatuses, manager)
    if (viewer.manager && allowedStatuses(task, { manager: true }).includes('done')) moves.push('done');
  } else if (!DECIDED_ON_THE_RECORD.includes(owner ?? '') && closesHere(task) && allowedStatuses(task).includes('done')) {
    moves.push('done');
  }
  return moves;
}

/** No record behind it, or one that only says where the task came from: nothing else has to agree to Done. */
function closesHere(task: QuickTask): boolean {
  return !task.sourceType || !task.sourceId || PLAIN_SOURCES.includes(task.sourceType);
}
