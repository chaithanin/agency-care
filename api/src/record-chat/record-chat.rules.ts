import type { Prisma } from '@prisma/client';

/**
 * The chat on a record (owner, 2026-12-08: "a communication channel on the activities, and it will show to
 * the staff on his task also", "every time someone comments ... ring", "can tag few people"). Pure.
 *
 * Every line is a `TaskComment`: tasks have had a thread with tags and reminders since 2026-12-05, and a
 * second table would have split one subject over two threads. The other stores do not fit: a
 * ChatConversation is read by its members, not by whoever may open the record, and ConversationLog and
 * ActivityConversation are notes of what was said to the agency, not staff talking to each other.
 *
 *   written on        stored as                                 shown on
 *   an activity       recordType/recordId                       the activity, its follow-ups, their tasks
 *   a task of it      the same pair, and taskId                  the same
 *   any other task    taskId only, as before                     that task
 *   a PRIVATE task    taskId only, whatever it is linked to      that task
 *
 * The pair is the FIRST record of a chain of follow-ups, so the whole story of one agency's follow-ups is
 * one conversation. A task's older lines have no pair and stay on the task: the people who wrote them
 * wrote to the people on that task.
 *
 * An onboarding (owner, 2026-12-10: "communicate with the seller right here ... every message becomes a
 * task for them") is addressed by its agency id, like everywhere else. A line from anybody but its
 * seller opens a question task for the seller (agency-onboarding/onboarding-work.rules.ts); the task is
 * made from that line, so its page shows this same conversation.
 */
// A Marketing Content Planner item (owner, 2026-12-30: "easy to communicate on the design planner ...
// with notifications alerts"): the item's people talk and tag each other on it, like on a task.
export const RECORD_TYPES = ['visit_plan', 'office_visit', 'task', 'agency_onboarding', 'marketing_content'] as const;
export type RecordType = (typeof RECORD_TYPES)[number];

export const isRecordType = (v: unknown): v is RecordType => (RECORD_TYPES as readonly unknown[]).includes(v);

/** Which conversation a record belongs to. `task` only for a task that belongs to nothing else. */
export interface Conversation { type: RecordType; id: string }

/** The lines of a conversation; for a task also the ones that are on that task alone. */
export function linesOf(root: Conversation, taskId?: string | null): Prisma.TaskCommentWhereInput {
  const own = [...new Set([taskId, root.type === 'task' ? root.id : null])].filter((v): v is string => !!v);
  const shared = root.type === 'task' ? [] : [{ recordType: root.type, recordId: root.id }];
  return { OR: [...shared, ...own.map((id) => ({ taskId: id }))] };
}

/** Whether a line read from the database is one `linesOf` would have asked for. */
export function inConversation(
  line: { taskId: string | null; recordType: string | null; recordId: string | null }, root: Conversation, taskId?: string | null,
): boolean {
  if (line.taskId && (line.taskId === taskId || (root.type === 'task' && line.taskId === root.id))) return true;
  return root.type !== 'task' && line.recordType === root.type && line.recordId === root.id;
}

/** Where a new line is kept. */
export const keptAs = (root: Conversation, on: { type: RecordType; id: string }) => ({
  taskId: on.type === 'task' ? on.id : null,
  ...(root.type === 'task' ? {} : { recordType: root.type, recordId: root.id }),
});

export const MAX_LENGTH = 4000;
export const MAX_TAGS = 20;
/** The newest lines a page shows. */
export const PAGE = 300;

export function textProblem(body: string): string | null {
  if (!body) return 'Write something first';
  return body.length > MAX_LENGTH ? `That is too long for one message (${MAX_LENGTH} characters at most)` : null;
}

/** The ids sent as tagged, each once. Whether they are people who may be tagged is asked of the database. */
export const tagsOf = (sent: unknown): string[] => (Array.isArray(sent) ? [...new Set(sent.filter((v): v is string => typeof v === 'string' && !!v))] : []);

/**
 * Who is told about a new line: the people tagged, who are told so; then the owners of the record and
 * everybody who wrote there before. Each once, and never the writer.
 */
export function audienceOf(line: { authorId: string; tagged: string[]; owners: Array<string | null | undefined>; writers: string[] }): { tagged: string[]; others: string[] } {
  const tagged = [...new Set(line.tagged)].filter((id) => id && id !== line.authorId);
  const others = [...new Set([...line.owners, ...line.writers])].filter((id): id is string => !!id && id !== line.authorId && !tagged.includes(id));
  return { tagged, others };
}

/** The page of a record. An office visit has none: its chat has a page of its own. */
export const recordPage = (type: RecordType, id: string): string | null =>
  (type === 'visit_plan' ? `/visits/${id}` : type === 'task' ? `/management/tasks/${id}`
    : type === 'agency_onboarding' ? `/onboarding?agency=${encodeURIComponent(id)}`
      : type === 'marketing_content' ? `/marketing/content?item=${encodeURIComponent(id)}` : null);

export const chatPage = (type: RecordType, id: string) => `/record-chat/${type}/${id}`;

export const preview = (text: string, max = 140) => (text.length > max ? `${text.slice(0, max)}…` : text);
