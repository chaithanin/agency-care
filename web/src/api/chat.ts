import { api } from './client';
import { createReadMarker } from '../utils/chatDock';
import type { MessageTask, TaskMessage } from '../utils/messageTask';
import { formatDateTime } from '../utils/format';

/**
 * Employee chat calls shared by the /chat page and the floating chat dock.
 *
 * One module, so the two can never disagree about how a conversation is loaded or - the one that
 * matters for the unread badge - how it is marked read. The read marker is a single instance for
 * the whole tab: whichever of the two marks a message read first, the other does not post it again.
 */

export type ChatPerson = { id: string; name: string; email?: string; photoUrl?: string | null; role?: string | null };
export type ChatAttachment = { id: string; originalName: string; mimeType: string; sizeBytes: number };
export type ChatMessage = {
  id: string; body?: string | null; senderId: string; sender: ChatPerson;
  createdAt: string; updatedAt?: string | null; deletedAt?: string | null; attachments?: ChatAttachment[];
  /** The task made from this message, if there is one. */
  task?: MessageTask | null;
};
export type ChatConversation = {
  id: string; type: string; title?: string | null; members: ChatPerson[];
  lastMessageAt?: string | null; unreadCount?: number;
};

/** The API returns at most this many conversations, most recent first. */
export const CONVERSATION_PAGE = 100;

/** Your conversations, most recent first. Anything that is not a list is treated as none. */
export async function fetchConversations<T = ChatConversation>(): Promise<T[]> {
  const { data } = await api.get('/chat/conversations');
  return Array.isArray(data) ? (data as T[]) : [];
}

/** The newest messages of one conversation, oldest first (the order they are drawn in). */
export async function fetchMessages<T = ChatMessage>(conversationId: string, opts: { search?: string; limit?: number } = {}): Promise<T[]> {
  const search = opts.search?.trim();
  const { data } = await api.get(`/chat/conversations/${conversationId}/messages`, {
    params: { limit: opts.limit ?? 50, ...(search ? { search } : {}) },
  });
  return Array.isArray(data?.messages) ? (data.messages as T[]) : [];
}

const readMarker = createReadMarker((conversationId, lastReadMessageId) =>
  api.post(`/chat/conversations/${conversationId}/read`, { lastReadMessageId }));

/**
 * Mark a conversation read up to its last loaded message - the same endpoint and body the /chat
 * page always used, posted at most once per message for the whole tab.
 */
export function markConversationRead(conversationId: string, lastMessageId?: string, lastCreatedAt?: string | null) {
  return readMarker.mark(conversationId, lastMessageId, lastCreatedAt);
}

/** Forget the read cursors (used on sign-out). */
export function resetReadMarks() { readMarker.reset(); }

/** Send text only. Files go through the full chat page. Multipart, exactly like the page sends. */
export async function sendTextMessage(conversationId: string, body: string): Promise<void> {
  const text = body.trim();
  if (!text) return;
  const form = new FormData();
  form.append('body', text);
  form.append('clientRequestId', crypto.randomUUID());
  await api.post(`/chat/conversations/${conversationId}/messages`, form, { headers: { 'Content-Type': 'multipart/form-data' } });
}

/** What "Make a task" needs to know about a chat message - the same from the page and the dock. */
export function taskMessageOf(m: Pick<ChatMessage, 'id' | 'body' | 'sender' | 'createdAt' | 'attachments'>): TaskMessage {
  return {
    postTo: `/chat/messages/${m.id}/task`, text: m.body, from: m.sender?.name ?? 'a colleague',
    at: formatDateTime(m.createdAt), files: m.attachments?.map((a) => a.originalName),
  };
}

/** "I am typing" - a signal for the others, never stored. Failures do not matter. */
export function sendTypingPing(conversationId: string): void {
  api.post(`/chat/conversations/${conversationId}/typing`).catch(() => {});
}

/** Who of the people you chat with is connected right now. */
export async function fetchPresence(): Promise<string[]> {
  const { data } = await api.get('/chat/presence');
  return Array.isArray(data?.online) ? data.online : [];
}
