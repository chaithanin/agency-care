/**
 * A Management task opened FOR another record and kept in step with it - the generic part (owner,
 * 2026-11-30). Pure: no Prisma, no Nest.
 *
 * A task carries the record it belongs to as a pair, `sourceType` + `sourceId`, unique together.
 * The first kind is the general approval request ("New Approval Request" in the Approval Center);
 * agency requests are meant to be next. Each kind brings:
 *
 *   - a type string, e.g. 'approval_request', and a task tag that puts the task on the Management
 *     board (management.service.ts MGMT_TAGS);
 *   - a create call from that record's own service, through LinkedTaskService.create;
 *   - a TaskSourceHandler registered with LinkedTaskService, which the task side consults before and
 *     after every status write, and which tells the task page what to show about the record.
 *
 * Help requests (#461) predate this and keep their own `help_request_id` column and link service.
 */

export type LinkedTaskStatus = 'pending' | 'in_progress' | 'waiting' | 'submitted' | 'done' | 'overdue' | 'cancelled';

/** The two statuses that close a task. Moving a linked task to either is the record's decision. */
export const CLOSING: readonly string[] = ['done', 'cancelled'];

export const isClosing = (status: string | null | undefined): boolean => CLOSING.includes(status ?? '');

export interface TaskSourceFields {
  sourceType?: string | null;
  sourceId?: string | null;
}

/** The record a task belongs to, or null for an ordinary task. */
export function sourceOf(task: TaskSourceFields): { type: string; id: string } | null {
  return task.sourceType && task.sourceId ? { type: task.sourceType, id: task.sourceId } : null;
}

/**
 * The fields that close (or reopen) a task when its record moved it. `doneAt` follows `done`; the
 * reason is written for a cancellation, so the task page says why it closed.
 */
export function closeTaskData(
  next: 'done' | 'cancelled',
  current: { status: string; startedAt?: Date | null },
  reason?: string | null,
): Record<string, unknown> {
  const now = new Date();
  const data: Record<string, unknown> = { status: next };
  if (next === 'done') data.doneAt = now;
  else if (current.status === 'done') data.doneAt = null;
  if (next === 'cancelled' && reason) data.reason = reason.slice(0, 1000);
  return data;
}

/**
 * Employee ids for a list of logins, in the order the logins were given, one per login, active
 * staff only. Logins with no employee record are dropped: a task can only be held by staff
 * (`Task.assignedToId` is an EMPLOYEE id, while most records name people by USER id).
 */
export function orderedEmployeeIds(userIds: string[], emps: { id: string; userId: string | null }[]): string[] {
  const out: string[] = [];
  for (const uid of userIds) {
    const e = emps.find((x) => x.userId === uid);
    if (e && !out.includes(e.id)) out.push(e.id);
  }
  return out;
}
