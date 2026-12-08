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

/** A task made from a message: an employee-chat message, or a customer's WhatsApp message. */
export const CHAT_MESSAGE_SOURCE = 'chat_message';
export const WA_MESSAGE_SOURCE = 'wa_message';

/** A task made from a message in the chat of an activity, an office visit or a task (record-chat/). */
export const RECORD_MESSAGE_SOURCE = 'record_message';

/**
 * Tasks made in the Unified Inbox (2026-12-08): from one Facebook, Instagram or LINE message, from a
 * whole chat or several of its messages, and "Remind me". One WhatsApp message keeps WA_MESSAGE_SOURCE,
 * so the customer's page and the WhatsApp Inbox show the same task on it. inbox_task_links says which
 * messages each came from.
 */
export const INBOX_MESSAGE_SOURCE = 'inbox_message';
export const INBOX_CHAT_SOURCE = 'inbox_chat';
export const INBOX_REMINDER_SOURCE = 'inbox_reminder';
/** Sources whose task may have come from the Inbox. Only inbox_task_links says it did. */
export const INBOX_SOURCES: readonly string[] = [WA_MESSAGE_SOURCE, INBOX_MESSAGE_SOURCE, INBOX_CHAT_SOURCE, INBOX_REMINDER_SOURCE];

/** One person's task of a request about an agency (task/agency-team-request.rules.ts). */
export const AGENCY_TEAM_REQUEST_SOURCE = 'agency_team_request';

/**
 * Sources that only say where a task came from (owner, 2026-12-07: "make a message into a task").
 * Nothing is decided by closing such a task, so it closes like any other: there is no record whose
 * approver has to be asked. The three meeting reminders belong here too. They carry the pair only so
 * each person gets one. They close by themselves when the thing is done; a missed one goes through its
 * Management page like any Management task, and until now that ended in a refusal even for the manager
 * approving it: an unknown source is refused (see LinkedTaskService.beforeTaskStatus).
 */
export const PLAIN_SOURCES: readonly string[] = [
  CHAT_MESSAGE_SOURCE, WA_MESSAGE_SOURCE, 'meeting_agenda', 'meeting_attend', 'week_plan', AGENCY_TEAM_REQUEST_SOURCE,
  INBOX_MESSAGE_SOURCE, INBOX_CHAT_SOURCE, INBOX_REMINDER_SOURCE,
  RECORD_MESSAGE_SOURCE,
  // the task of a follow-up (seller-follow-up/): its activity's report closes it, and so may the seller
  'seller_follow_up',
];

/** A chat task names its conversation as well, so the way back needs no lookup of the message. */
export const chatSourceId = (conversationId: string, messageId: string) => `${conversationId}:${messageId}`;

/** The conversation and message a task was made from, or null when it was not made from a chat. */
export function chatMessageOf(task: TaskSourceFields): { conversationId: string; messageId: string } | null {
  if (task.sourceType !== CHAT_MESSAGE_SOURCE || !task.sourceId) return null;
  const [conversationId, messageId] = task.sourceId.split(':');
  return conversationId && messageId ? { conversationId, messageId } : null;
}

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
