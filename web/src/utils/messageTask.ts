/**
 * Making a message into a task (owner, 2026-12-07) - what the task starts out saying.
 *
 * The title is the message's first line, short enough to read in a list. The details keep the whole
 * message with who wrote it and when: the person given the task may not be in that chat, so the
 * words have to travel with the work. Both can be changed before it is saved.
 */
export interface MessageTask { id: string; status: string; canOpen: boolean }

/** The message a task is being made from, and where the task is posted. */
export interface TaskMessage {
  /** The message's own route, e.g. /chat/messages/:id/task - it checks who may, and links the two. */
  postTo: string;
  text?: string | null;
  from: string;
  /** Already formatted for people. */
  at: string;
  files?: string[];
  /** The customer the message belongs to; the server takes it from the message, not from here. */
  customerLeadId?: string;
}

export const TITLE_MAX = 120;
/** The details box holds 4,000 characters (AddTaskDialog). */
export const DETAILS_MAX = 4000;

/** Cut to `max` as the form and the server count it, without splitting an emoji, marked with an ellipsis. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…`;
}

export function taskTitleFrom(m: Pick<TaskMessage, 'text' | 'from' | 'files'>): string {
  const line = (m.text ?? '').split(/\r?\n/).map((l) => l.trim()).find(Boolean);
  return cut(line ?? (m.files?.length ? `${m.from}: ${m.files[0]}` : `Message from ${m.from}`), TITLE_MAX);
}

export function taskDetailsFrom(m: Pick<TaskMessage, 'text' | 'from' | 'at' | 'files'>): string {
  const parts = [`Message from ${m.from}, ${m.at}:`, (m.text ?? '').trim()];
  if (m.files?.length) parts.push(`Files in the chat: ${m.files.join(', ')}`);
  return cut(parts.filter(Boolean).join('\n'), DETAILS_MAX);
}
