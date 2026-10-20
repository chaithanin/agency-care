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

/**
 * This is the INTERNAL employee chat, so an agency's own account has no place in it.
 *
 * `agency_user` is an account belonging to a partner agency, outside the company. Listing those
 * people as colleagues to message — or letting one of them open the chat and search the staff
 * directory — is not a feature anybody asked for, and the specification says in its first line
 * that this is separate from agency communication.
 *
 * Expressed as "everyone except" rather than a list of allowed roles on purpose: a role added
 * later is an employee until somebody decides otherwise, and the failure of forgetting to add it
 * here is a colleague who cannot be messaged, not an outsider who can.
 */
export const EXTERNAL_ROLES = ['agency_user'];

export function isInternal(role: string | null | undefined): boolean {
  return !EXTERNAL_ROLES.includes(String(role ?? ''));
}

export interface ContactRow {
  id: string;
  name: string;
  email: string;
  photoUrl?: string | null;
  role?: string | null;
  position?: string | null;
}

/**
 * The contact list, the way a messenger shows one: whoever is connected first, then everybody
 * else, each group by name.
 *
 * Online-first is not decoration — it is the whole reason to look at this list. The person you can
 * reach right now is a different proposition from the person who will read it tomorrow.
 */
export function orderContacts(people: ContactRow[], online: Set<string>) {
  const withStatus = people.map((p) => ({ ...p, online: online.has(p.id) }));
  const byName = (a: ContactRow, b: ContactRow) => (a.name || '').localeCompare(b.name || '');
  return {
    online: withStatus.filter((p) => p.online).sort(byName),
    offline: withStatus.filter((p) => !p.online).sort(byName),
  };
}

export const MAX_BODY = 10_000;
export const MAX_GROUP_MEMBERS = 50;
/** A group needs the creator plus two others; two people is a direct chat, which already exists. */
export const MIN_GROUP_MEMBERS = 3;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
/** How long a sender may take their own message back. */
export const DELETE_WINDOW_MS = 15 * 60 * 1000;
/**
 * How long a sender may correct their own message. The same window as deleting, deliberately: a
 * typo and a regret are the same decision, and two different windows would be two things to
 * remember and one more rule nobody could predict from the screen.
 */
export const EDIT_WINDOW_MS = DELETE_WINDOW_MS;
/**
 * How long a "someone is typing" signal stands before it is forgotten. The sender re-sends it
 * while they keep typing; the receiver clears it on this timer, so a browser that closes mid-word
 * cannot leave somebody typing forever.
 */
export const TYPING_TTL_MS = 6000;
/** The longest a conversation can be muted for in one go. */
export const MAX_MUTE_DAYS = 365;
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

/** Whether a sender may still correct a message. */
export function withinEditWindow(createdAt: Date, now: Date = new Date()): boolean {
  return now.getTime() - createdAt.getTime() <= EDIT_WINDOW_MS;
}

/** The total across the conversation list, for the badge on the navigation entry. */
export function unreadTotal(counts: { _count: { _all: number } }[]): number {
  return counts.reduce((sum, c) => sum + c._count._all, 0);
}

/**
 * Muting a conversation.
 *
 * `null` means "until I say otherwise" and is stored by switching the member's notifications off;
 * a date mutes until then. Both are the member's own choice and neither touches anybody else.
 */
export function planMute(
  input: { mutedUntil?: unknown; notificationEnabled?: unknown },
  now: Date = new Date(),
): { ok: true; data: { mutedUntil: Date | null; notificationEnabled: boolean } } | { ok: false; error: string } {
  if (input.notificationEnabled === true) {
    return { ok: true, data: { mutedUntil: null, notificationEnabled: true } };
  }
  if (input.mutedUntil === null || input.mutedUntil === undefined) {
    return { ok: true, data: { mutedUntil: null, notificationEnabled: false } };
  }
  const until = new Date(String(input.mutedUntil));
  if (Number.isNaN(until.getTime())) return { ok: false, error: 'That is not a date' };
  if (until <= now) return { ok: false, error: 'Choose a time in the future, or mute with no end date' };
  const ceiling = new Date(now.getTime() + MAX_MUTE_DAYS * 24 * 60 * 60 * 1000);
  if (until > ceiling) return { ok: false, error: `A conversation can be muted for at most ${MAX_MUTE_DAYS} days at a time` };
  return { ok: true, data: { mutedUntil: until, notificationEnabled: true } };
}

/**
 * Whether this person may take that member out of the group — and whether the group would be left
 * with nobody who can run it.
 *
 * A group with no admin cannot add anyone, remove anyone or be renamed by anybody, and there is no
 * screen anywhere that can repair it. The last admin leaving is the one way to reach that state,
 * so it is refused with the thing to do about it rather than a bare "no".
 */
export function planMemberRemoval(input: {
  actorId: string;
  actorRole: string;
  targetId: string;
  targetRole: string;
  isGroup: boolean;
  remainingAdmins: number;
  remainingMembers: number;
}): { ok: true; leaving: boolean } | { ok: false; error: string } {
  const leaving = input.actorId === input.targetId;
  if (!input.isGroup) {
    return { ok: false, error: 'A direct conversation has exactly two people and neither can be removed' };
  }
  if (!leaving && input.actorRole !== 'GROUP_ADMIN') {
    return { ok: false, error: 'Only a group admin can remove somebody else' };
  }
  // `remainingAdmins` counts the admins who would be left if this went ahead.
  if (input.targetRole === 'GROUP_ADMIN' && input.remainingAdmins === 0 && input.remainingMembers > 0) {
    return {
      ok: false,
      error: leaving
        ? 'You are the only admin of this group — make somebody else an admin before you leave'
        : 'That is the only admin of this group — make somebody else an admin first',
    };
  }
  return { ok: true, leaving };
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
