/**
 * "To me" (owner, 2027-01-02). Pure rules: the service reads, these decide.
 *
 *   "add in the notification "notification to me" so inside the notification we can see place and
 *    check where the other profile mentions me or tag me or make request or waiting for my approval
 *    easely. If there is pending need to show red mark in the notification so user need to know see
 *    red color and click and see what people mentions tag or request or wait for his approve or
 *    comment something under your comment."
 *
 * Owner's choices (2 Jan 2027):
 *  - Both: a "To me" tab inside the bell, and a To me button beside Activities, with the same list
 *    and the same red count;
 *  - red until it's dealt with: approvals and requests stay red until they are decided or answered;
 *    mentions, tags and replies stop being red once they are opened.
 *
 * Two halves, so "dealt with" is never a guess:
 *  - WAITING — approvals and requests, read live from their own records (to-me.service.ts). An item
 *    leaves the moment it is decided or answered; there is nothing to mark.
 *  - NOTES — the bell's own notices that are about a person turning to you (which ones is decided
 *    below), red until opened. They are the same rows as the bell's All tab: opening one here marks
 *    it read there too.
 *
 * No table or column is added: notices carry no sender id, so the sender's name is read back out
 * of the wording each sender writes (the senders are named beside each rule).
 */

export type ToMeKind = 'approval' | 'request' | 'mention' | 'tag' | 'reply';

/** The words on the chip, and the order the kinds are shown in ("For approval": owner, 2027-01-02). */
export const KIND_LABEL: Record<ToMeKind, string> = {
  approval: 'For approval',
  request: 'Request',
  mention: 'Mention',
  tag: 'Tag',
  reply: 'Reply',
};

export interface NoticeLike { type: string; title: string; body: string | null }

/** One line of the list, whichever half it comes from. */
export interface ToMeItem {
  /** `n:<notice id>` for a note, `<source>:<record id>` for a waiting item. */
  id: string;
  kind: ToMeKind;
  /** Where it comes from, in words ("Approval request", "Task", "Content item", "Bell"). */
  from: string;
  title: string;
  body: string | null;
  /** The person who turned to you, when it is known. */
  who: { name: string; userId?: string | null; employeeId?: string | null } | null;
  /** When it came in (ISO). */
  at: string;
  /**
   * The work's own day, YYYY-MM-DD in Bangkok (owner, 2027-01-02: the Today / Tomorrow / This week /
   * This month filter goes by it): a content item's publish day, a task's due date, a leave's first
   * day (to-me.days.ts). Null or absent where the work has no day of its own; the list then goes by
   * the day it came in (`at`).
   */
  day?: string | null;
  link: string | null;
  /** The red mark. */
  pending: boolean;
  /** A note's bell row: opening it marks this read. */
  noticeId?: string;
}

// ── notes: which bell notices are "to me" ─────────────────────────────────────────────────────────

/** Notices are read back this far. Older ones stay in the bell's All tab. */
export const NOTES_DAYS = 30;
/** The most notes one list carries. */
export const NOTES_LIMIT = 60;

const MENTION_ON_TASK = /^📣 (.+) needs your answer on a task$/; // management.service.ts, task_mention
const CHAT = /^(.+?) (needs your answer|tagged you|wrote): /; // record-chat.service.ts tell()
const CONTENT_TAG = /^(.+?) tagged you: /; // marketing-content.service.ts, marketing_content_tagged
const DOCUMENT = /^📄 (.+?) (tagged you on a document|asks you to acknowledge a document)$/; // company-documents.service.ts tell()
const MEETING = /^📅 (.+?) put you on a meeting$/; // meetings.service.ts, meeting_tagged
const FEED_BY = /^(.+?): /; // home.service.ts: feed_comment bodies start "<name>: "
/** A person's reminder on a task (management.service.ts, task_nudge with a reminder). The clock's own "⏰ It is …" is not a person. */
export const TASK_REMINDER_TITLE = '⏰ Reminder on a task';

/**
 * The stored `type`s a "to me" notice can have. Some of these types are also used for notices that
 * are NOT about a person turning to you (a Content Planner approval note is `marketing` too, the
 * clock's time reminder is `task_remind`), so `noticeKind` still decides each row.
 */
export const NOTE_TYPES = [
  'task_mention', 'record_chat', 'task_comment', 'task_remind', 'marketing',
  'document_tagged', 'meeting_tagged', 'workflow_tagged', 'feed_comment',
] as const;

/**
 * The database side of `noticeKind`: what may be "to me", so a person with hundreds of marketing
 * notes does not push their real tags out of the list. `noticeKind` is still the judge.
 */
export const NOTE_WHERE = {
  OR: [
    { type: { in: ['task_mention', 'record_chat', 'task_comment', 'meeting_tagged', 'workflow_tagged', 'feed_comment'] } },
    { type: 'task_remind', title: TASK_REMINDER_TITLE },
    { type: 'marketing', title: { contains: ' tagged you: ' } },
    { type: 'document_tagged', title: { startsWith: '📄 ' } },
  ],
};

/** Which notices are "to me", and as what. A notice that is not about a person turning to you is null. */
export function noticeKind(n: NoticeLike): ToMeKind | null {
  switch (n.type) {
    case 'task_mention':
      return 'mention';
    case 'record_chat': {
      const m = CHAT.exec(n.title);
      if (!m) return null;
      return m[2] === 'needs your answer' ? 'request' : m[2] === 'tagged you' ? 'mention' : 'reply';
    }
    case 'task_comment':
      return 'reply';
    case 'task_remind':
      return n.title === TASK_REMINDER_TITLE ? 'request' : null;
    case 'marketing':
      return CONTENT_TAG.test(n.title) ? 'tag' : null;
    case 'document_tagged': {
      const m = DOCUMENT.exec(n.title);
      if (!m) return null; // the clock's acknowledge reminders are the same type
      return m[2] === 'tagged you on a document' ? 'tag' : 'request';
    }
    case 'meeting_tagged':
    case 'workflow_tagged':
      return 'tag';
    case 'feed_comment':
      return 'reply';
    default:
      return null;
  }
}

/** "Somebody" and "Someone" are what a sender writes when it has no name: not a person to show. */
const NO_NAME = new Set(['Somebody', 'Someone']);

/** The sender's name, read back out of the notice's wording; null where the sender does not write it. */
export function senderOf(n: NoticeLike): string | null {
  const pick = (m: RegExpExecArray | null) => {
    const name = m?.[1]?.trim();
    return name && !NO_NAME.has(name) ? name : null;
  };
  switch (n.type) {
    case 'task_mention': return pick(MENTION_ON_TASK.exec(n.title));
    case 'record_chat': return pick(CHAT.exec(n.title));
    case 'marketing': return pick(CONTENT_TAG.exec(n.title));
    case 'document_tagged': return pick(DOCUMENT.exec(n.title));
    case 'meeting_tagged': return pick(MEETING.exec(n.title));
    case 'feed_comment': return pick(FEED_BY.exec(n.body ?? ''));
    default: return null;
  }
}

/** A bell notice as a "to me" note, or null when it is not one. Red until it is opened. */
export function noteOf(n: NoticeLike & { id: string; read: boolean; link: string | null; createdAt: Date }): ToMeItem | null {
  const kind = noticeKind(n);
  if (!kind) return null;
  const name = senderOf(n);
  return {
    id: `n:${n.id}`,
    kind,
    from: 'Bell',
    title: n.title,
    body: n.body || null,
    who: name ? { name } : null,
    at: n.createdAt.toISOString(),
    link: n.link,
    pending: !n.read,
    noticeId: n.id,
  };
}

// ── the list ──────────────────────────────────────────────────────────────────────────────────────

/** The red count: everything waiting, and every note not opened yet. */
export function redCount(waiting: ToMeItem[], notes: ToMeItem[]): number {
  return waiting.filter((w) => w.pending).length + notes.filter((n) => n.pending).length;
}

/** Newest first; a waiting item and a note never share an id, so nothing is dropped. */
export function newestFirst(items: ToMeItem[]): ToMeItem[] {
  return [...items].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}
