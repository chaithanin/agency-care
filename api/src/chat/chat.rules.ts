/**
 * Internal employee chat — the decisions, in one place.
 *
 * The service does the database work; everything here is a rule that can be read and tested without
 * one. Three of these were found wrong or missing when the branch was brought up to date with
 * production, and each is the kind of thing that is invisible on screen until somebody is misled:
 *
 *   · the unread count was declared and never computed (`undefined : undefined`), so the one number
 *     the whole feature exists to show would have read blank for everybody;
 *   · the message notification wrote straight to the notification table, which this system forbids:
 *     every notification has a switch an administrator can turn off (owner, 2026-09-22);
 *   · "search history" only ever searched the conversation already open, which is not the question
 *     somebody asks when they are looking for something they half-remember.
 */

/** The notification key for a new chat message. It must exist in the notification registry. */
export const CHAT_MESSAGE_NOTIFICATION = 'chat_message';

export const MAX_BODY = 10_000;
export const MAX_GROUP_MEMBERS = 50;
/** A group needs the creator plus two others; two people is a direct chat, which already exists. */
export const MIN_GROUP_MEMBERS = 3;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
/** How long a sender may take their own message back. */
export const DELETE_WINDOW_MS = 15 * 60 * 1000;
/** Short strings match everything; searching for them is slower and less useful than not searching. */
export const MIN_SEARCH_CHARS = 2;
export const MAX_SEARCH_CHARS = 120;

export interface MembershipRow {
  conversationId: string;
  lastReadAt: Date | string | null;
}

export interface UnreadWindow {
  conversationId: string;
  after: Date;
}

/**
 * What "unread" means here: a message somebody ELSE sent, after the moment this member last read
 * the conversation, that has not been deleted.
 *
 * A member who has never opened the conversation has read nothing, so the window opens at the
 * beginning of time rather than at "now" — otherwise joining a conversation would silently mark
 * everything already in it as read, which is the opposite of what a new member needs.
 */
export const BEGINNING_OF_TIME = new Date(0);

export function unreadWindows(memberships: MembershipRow[]): UnreadWindow[] {
  return memberships.map((m) => ({
    conversationId: m.conversationId,
    after: m.lastReadAt ? new Date(m.lastReadAt) : BEGINNING_OF_TIME,
  }));
}

/** Counts come back one row per conversation; a conversation with nothing unread is simply absent. */
export function unreadByConversation(
  counts: { conversationId: string; _count: { _all: number } }[],
): Map<string, number> {
  return new Map(counts.map((c) => [c.conversationId, c._count._all]));
}

/**
 * A search term, or nothing.
 *
 * Returning `null` rather than an empty string is deliberate: the caller must decide what "no term"
 * means, and a blank `contains` filter matches every row, which is how a search box turns into a
 * full table scan by accident.
 */
export function searchTerm(raw: unknown): string | null {
  const q = typeof raw === 'string' ? raw.trim() : '';
  if (q.length < MIN_SEARCH_CHARS) return null;
  return q.slice(0, MAX_SEARCH_CHARS);
}

/** The text of a message, or nothing — an attachment with no words is a message too. */
export function messageBody(raw: unknown): string | null {
  const body = typeof raw === 'string' ? raw.trim() : '';
  return body ? body.slice(0, MAX_BODY) : null;
}

/**
 * The members of a new group, including whoever is creating it, with duplicates removed.
 * Returns the reason when the group is not allowed, so the caller does not restate the rules.
 */
export function planGroupMembers(
  creatorId: string,
  memberIds: unknown,
): { ok: true; ids: string[] } | { ok: false; error: string } {
  const raw = Array.isArray(memberIds) ? memberIds : [];
  const ids = [...new Set([creatorId, ...raw.filter((x): x is string => typeof x === 'string' && x.trim() !== '')])];
  if (ids.length < MIN_GROUP_MEMBERS) {
    return { ok: false, error: 'A group needs at least two other people — for one, use a direct message' };
  }
  if (ids.length > MAX_GROUP_MEMBERS) {
    return { ok: false, error: `A group can have at most ${MAX_GROUP_MEMBERS} members` };
  }
  return { ok: true, ids };
}

/** Whether a sender may still take a message back. */
export function withinDeleteWindow(createdAt: Date, now: Date = new Date()): boolean {
  return now.getTime() - createdAt.getTime() <= DELETE_WINDOW_MS;
}

/**
 * Whether this member should be told about a new message.
 *
 * The sender never is — they are looking at it. A member who muted the conversation is not, until
 * the mute runs out. This is the member's own choice and is separate from the administrator's
 * switch, which the notification layer checks: either one off means no notice.
 */
export function shouldNotify(
  member: { userId: string; notificationEnabled: boolean; mutedUntil: Date | null },
  senderId: string,
  now: Date = new Date(),
): boolean {
  if (member.userId === senderId) return false;
  if (!member.notificationEnabled) return false;
  if (member.mutedUntil && member.mutedUntil > now) return false;
  return true;
}

/** What the bell entry says. A file with no words still has to read as something. */
export function notificationBody(body: string | null, fileName?: string): string {
  if (body) return body.slice(0, 140);
  return `File: ${fileName || 'attachment'}`;
}
