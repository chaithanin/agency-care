import type { Prisma } from '@prisma/client';
import { RESPONDIO_ANSWER_SQL } from '../respondio/respondio-record.rules';
import { ASSIGNEE_JOIN } from '../respondio/respondio-store';
import { kindOfChannel } from '../respondio/respondio-channel.rules';
import { isAutomaticAddress, mayBeMail } from '../respondio/respondio-sync.rules';
import { isCustomerStage, stageKey } from '../respondio/respondio.constants';
import { AUTO_RESOLVE_DAYS, InboxChannel, RESPONDIO_ACCOUNT, clip, isInboxChannel, isMetaFileUrl } from './inbox.rules';

/**
 * respond.io's chats in the Unified Inbox (owner, 2026-12-08: "the chats still do not come into the
 * Unified Inbox"). Customers write to the project Pages, Instagram, LINE, TikTok, WhatsApp and website
 * chat that respond.io holds, and its sync already stores every message. The Inbox keeps one chat for a
 * contact on a channel and reads the messages where they are: nothing is copied, and nothing is ever
 * sent to respond.io. No I/O here.
 *
 * E-mail came in on 2026-12-15 (owner: "more channels: email"), by a rule of its own (mailIsChat): the
 * mailboxes are most of the workspace, and hardly any of their mail is from a customer.
 */

/** The channel of the Inbox a respond.io channel belongs to; one whose kind nobody knows is "Other". */
export function inboxChannelOf(source: string | null | undefined, name: string | null | undefined): InboxChannel {
  const kind = kindOfChannel(source, name);
  return isInboxChannel(kind) ? kind : 'other';
}

/**
 * A message of the chat: on a mailbox (`$2`, the ids of the e-mail channels) every one, elsewhere none
 * that is an e-mail, which a channel whose kind nobody knows can carry. `m` is `respondio_messages`.
 */
export const CHAT_MESSAGE_SQL = `(m."type" IS DISTINCT FROM 'email' OR m."channel_id" = ANY ($2::int[]))`;

/**
 * Of a mailbox, only who mailIsChat can take: joined to a customer or an agency, with a phone, or in a
 * stage that is not respond.io's first. It only saves reading; mailIsChat decides. Mail nobody has sorted
 * (New Lead and no phone) is most of the mailboxes, and is not even looked at.
 */
const MAIL_TO_LOOK_AT_SQL = `(NOT (g."channel_id" = ANY ($2::int[])) OR k."customer_lead_id" IS NOT NULL OR k."agency_id" IS NOT NULL
    OR btrim(COALESCE(c."phone", '')) <> '' OR c."lifecycle" !~* 'new ?lead')`;

/**
 * One row for each contact on each of these channels: the newest message that counts, and what
 * respond.io and Agency Care know about the person. What counts is a message of theirs or an answer by
 * one of our people. A workflow, a broadcast or an AI agent is shown in the chat, but it is not an
 * answer, and somebody who only ever got a broadcast has no chat.
 * `$1`: the channels; `$2`: which of them are mailboxes; `$3`: the contacts, when only some are asked for.
 */
const factsSql = (and: string) => `WITH g AS (
  SELECT m."contact_id", m."channel_id",
    max(m."sent_at") FILTER (WHERE m."traffic" = 'incoming') AS last_in_at, max(m."sent_at") FILTER (WHERE ${RESPONDIO_ANSWER_SQL}) AS last_out_at
    FROM "respondio_messages" m WHERE ${CHAT_MESSAGE_SQL} AND m."channel_id" = ANY ($1::int[]) AND m."sent_at" IS NOT NULL${and}
   GROUP BY m."contact_id", m."channel_id"
)
SELECT g."contact_id", g."channel_id", g.last_in_at, n."sent_at" AS last_at, n."traffic", n."text", n.message,
    c."first_name", c."last_name", c."phone", c."email", c."profile_pic", c."status", c."lifecycle", c."blocked", s.employee_id, a."id" AS agency_id,
    l."id" AS customer_id, l."next_follow_up_at" AS follow_up_at, (cardinality(l."owner_ids") > 0 OR COALESCE(l."owner_name", '') <> '') AS has_seller
  FROM g JOIN "respondio_contacts" c ON c."id" = g."contact_id"
  JOIN LATERAL (
    SELECT m."sent_at", m."traffic", m."text", m."payload"->'message' AS message FROM "respondio_messages" m
     WHERE m."contact_id" = g."contact_id" AND m."sent_at" = GREATEST(g.last_in_at, g.last_out_at) AND m."channel_id" = g."channel_id"
       AND ${CHAT_MESSAGE_SQL} AND (m."traffic" = 'incoming' OR (${RESPONDIO_ANSWER_SQL}))
     ORDER BY m."id" DESC LIMIT 1
  ) n ON true
  LEFT JOIN "respondio_contact_links" k ON k."respondio_contact_id" = c."id"
  LEFT JOIN "customer_leads" l ON l."id" = k."customer_lead_id"
  LEFT JOIN "agencies" a ON a."id" = k."agency_id"
  LEFT JOIN ${ASSIGNEE_JOIN}
 WHERE ${MAIL_TO_LOOK_AT_SQL}`;
export const ALL_CHATS_SQL = factsSql('');
export const CHATS_OF_CONTACTS_SQL = factsSql(` AND m."contact_id" = ANY ($3::int[])`);

/** Contacts read, changed, joined to a customer or written with since then. The stored times are `timestamp`, in UTC. */
export const CONTACTS_SINCE_SQL = `SELECT c."id" FROM (SELECT $1::timestamptz AT TIME ZONE 'UTC' AS at) t, "respondio_contacts" c LEFT JOIN "respondio_contact_links" k ON k."respondio_contact_id" = c."id"
 WHERE c."messages_checked_at" >= t.at OR c."synced_at" >= t.at OR k."linked_at" >= t.at
   OR EXISTS (SELECT 1 FROM "respondio_messages" m WHERE m."contact_id" = c."id" AND m."sent_at" >= t.at)`;

/** Of these chats, the ones somebody gave to a person (or took from one) in Agency Care. That decision stands. */
export const ASSIGNED_HERE_SQL = `SELECT DISTINCT a."entity_id" AS id FROM "audit_logs" a
 WHERE a."entity" = 'inbox_conversation' AND a."entity_id" = ANY ($1::text[]) AND a."metadata"->'changes' @> '["assigned to"]'::jsonb`;

export interface ChatFacts {
  contact_id: number; channel_id: number; last_in_at: Date | null; last_at: Date; traffic: string; text: string | null; message: unknown;
  first_name: string | null; last_name: string | null; phone: string | null; email: string | null; profile_pic: string | null;
  status: string | null; lifecycle: string | null; blocked: boolean; employee_id: string | null; agency_id: string | null;
  customer_id: string | null; follow_up_at: Date | null; has_seller: boolean | null;
}

export const respondIoAccount = (channelId: number) => `${RESPONDIO_ACCOUNT}${channelId}`;
export const respondIoChannelId = (accountId: string) => Number(accountId.slice(RESPONDIO_ACCOUNT.length));

/** Somebody sorted these out of the customers; they must not wait on us. */
const NOISE = new Set(['Spam / accidental', 'Test'].map(stageKey));
const AGENT = stageKey('Agent');
const isDone = (f: ChatFacts) => /^close/i.test(f.status ?? '') || NOISE.has(stageKey(f.lifecycle));

/**
 * Whether a contact's mail becomes a chat (2026-12-15). Suppliers, banks, reports and newsletters write
 * to the same mailboxes, and until now only managers read them (Conversations). So only a person we know:
 * joined to a customer or an agency, an agent by respond.io's stage, or somebody in a customer stage by
 * the rules that make a lead (respondio-sync.rules.ts): mail nobody has sorted (New Lead, no phone) and an
 * automatic address stay in Conversations. A chat that is here already stays, whatever happens to the stage.
 */
export function mailIsChat(f: Pick<ChatFacts, 'customer_id' | 'agency_id' | 'lifecycle' | 'phone' | 'email'>): boolean {
  if (f.customer_id || f.agency_id || stageKey(f.lifecycle) === AGENT) return true;
  return isCustomerStage(f.lifecycle) && !mayBeMail(f) && !isAutomaticAddress(f);
}
/** Too long ago to wait for anybody: the Inbox's own 7 days (staleWhere). */
const isQuiet = (f: ChatFacts, now: Date) => {
  const cut = now.getTime() - AUTO_RESOLVE_DAYS * 86_400_000;
  return f.last_at.getTime() < cut && !(f.follow_up_at && f.follow_up_at.getTime() >= cut);
};

/** What respond.io says the chat is. */
export function chatFrom(f: ChatFacts, channel: InboxChannel) {
  return {
    channel, accountId: respondIoAccount(f.channel_id), contactId: String(f.contact_id),
    name: [f.first_name, f.last_name].filter(Boolean).join(' ').trim() || f.phone || f.email || null,
    pictureUrl: /^https:\/\//i.test(f.profile_pic ?? '') ? f.profile_pic : null,
    customerLeadId: f.customer_id, agencyId: f.agency_id,
    contactType: f.customer_id ? 'customer' : f.agency_id || stageKey(f.lifecycle) === AGENT ? 'agency' : 'unknown',
    // a customer's own seller has the chat without being given it
    assigneeId: f.has_seller ? null : f.employee_id,
    lastAt: f.last_at, lastInAt: f.last_in_at, lastText: clip(respondIoText(f.text, f.message)), lastDirection: f.traffic === 'incoming' ? 'in' : 'out',
  };
}

/** A contact's first chat here. One that is closed in respond.io, or a week old, starts out resolved. */
export function newChat(f: ChatFacts, channel: InboxChannel, now: Date): Prisma.InboxConversationCreateManyInput {
  const resolved = isDone(f) || isQuiet(f, now);
  return { ...chatFrom(f, channel), ...(resolved ? { status: 'resolved', resolvedAt: now } : {}), blockedAt: f.blocked ? now : null };
}

export interface KnownChat {
  id: string; channel: string; accountId: string; contactId: string; name: string | null; pictureUrl: string | null; customerLeadId: string | null; agencyId: string | null; contactType: string;
  assigneeId: string | null; status: string; resolvedAt: Date | null; resolvedById: string | null; reopenedAt: Date | null; deletedAt: Date | null;
  lastAt: Date; lastInAt: Date | null; lastText: string | null; lastDirection: string; updatedAt: Date;
}

/**
 * What has to change on a chat that is here already; null when nothing does. respond.io is right about
 * the messages and the person. What our people decided here stands until something new is said:
 * - a chat they resolved or deleted comes back when the contact writes again;
 * - one they reopened stays open although it is closed in respond.io.
 * `assignedHere`: somebody gave it to a person in Agency Care.
 */
export function chatChanges(was: KnownChat, f: ChatFacts, now: Date, assignedHere: boolean): Prisma.InboxConversationUncheckedUpdateManyInput | null {
  const next = chatFrom(f, was.channel as InboxChannel);
  const data: Record<string, unknown> = {};
  const set = (keys: (keyof typeof next & keyof KnownChat)[]) => {
    for (const k of keys) if (next[k]?.valueOf() !== was[k]?.valueOf()) data[k] = next[k];
  };
  if (next.name) set(['name']);
  if (next.pictureUrl) set(['pictureUrl']);
  if (!assignedHere) set(['assigneeId']);
  set(['customerLeadId', 'agencyId', 'contactType', 'lastAt', 'lastInAt', 'lastText', 'lastDirection']);

  const wroteAgain = !!next.lastInAt && next.lastInAt > (was.lastInAt ?? was.lastAt);
  const saidSince = (at: Date | null) => wroteAgain || (next.lastAt > was.lastAt && (!at || next.lastAt > at));
  if (was.status === 'open' && isDone(f) && !(was.reopenedAt && was.reopenedAt >= next.lastAt)) {
    Object.assign(data, { status: 'resolved', resolvedAt: now, resolvedById: null });
  } else if (was.status === 'resolved' && !isDone(f) && !isQuiet(f, now) && (!was.resolvedById || saidSince(was.resolvedAt))) {
    Object.assign(data, { status: 'open', resolvedAt: null, resolvedById: null });
  }
  if (was.deletedAt && saidSince(was.deletedAt)) data.deletedAt = null;
  return Object.keys(data).length ? data : null;
}

// ─── one message ─────────────────────────────────────────────────────────────────────────────

/* eslint-disable @typescript-eslint/no-explicit-any */
const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' ? (v as Record<string, any>) : {});
const words = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const FILE_KINDS = ['image', 'video', 'audio', 'file'];

/**
 * A message in words, for any type (the types of respond.io's own SDK: text, attachment, quick_reply,
 * whatsapp_template, custom_payload). An e-mail is its subject, then its text.
 */
export function respondIoText(text: string | null, message: unknown): string {
  const m = obj(message);
  if (m.type === 'email') return [words(m.subject), words(text)].filter(Boolean).join('\n\n') || '[email]';
  if (words(text)) return text!;
  if (m.type === 'attachment') return `[${fileTypeOf(m)}]`;
  if (m.type === 'quick_reply') return [words(m.title), ...(Array.isArray(m.replies) ? m.replies.map(words) : [])].filter(Boolean).join('\n') || '[message]';
  if (m.type === 'whatsapp_template') {
    const parts = Array.isArray(m.template?.components) ? m.template.components : [];
    return words(parts.find((p: any) => words(p?.type).toLowerCase() === 'body')?.text) || `[template] ${words(m.template?.name)}`.trim();
  }
  return /^[a-z_]+$/.test(words(m.type)) && m.type !== 'text' && m.type !== 'custom_payload' ? `[${m.type}]` : '[message]';
}

const fileTypeOf = (m: Record<string, any>): string => (FILE_KINDS.includes(m.attachment?.type) ? m.attachment.type : 'file');

/**
 * The Amazon S3 bucket respond.io keeps customers' files in. Its messages link there (seen in production on
 * 10 Dec 2026). Only this one bucket, by its exact name: any other bucket on Amazon could hold anything.
 */
const RESPONDIO_BUCKET = 'production--bucket.s3-accelerate.amazonaws.com';

/** respond.io gives a file as a link. Only its own file hosts and Meta's are ever fetched: never an address somebody could choose. */
export function isRespondIoFileUrl(url: unknown): url is string {
  if (isMetaFileUrl(url)) return true;
  if (typeof url !== 'string') return false;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.port || u.username || u.password) return false;
    return u.hostname === RESPONDIO_BUCKET || /(^|\.)(respond\.io|chatapi\.net)$/.test(u.hostname);
  } catch { return false; }
}

/** The host of a file that is not fetched, and no more of its address: to learn where such files are kept. */
export function otherFileHost(message: unknown): string | null {
  const url = obj(obj(message).attachment).url;
  if (!url || isRespondIoFileUrl(url)) return null;
  try { return new URL(String(url)).hostname || null; } catch { return null; }
}

const ID = 'rio:';
/** A message of respond.io's, as the Inbox names it: in its tasks, its files and its addresses. */
export const inboxIdOf = (id: bigint) => `${ID}${id}`;
export const respondIoIds = (ids: string[]): bigint[] => ids.filter((id) => id.startsWith(ID) && /^\d{1,18}$/.test(id.slice(ID.length))).map((id) => BigInt(id.slice(ID.length)));

/** Who is named on an outgoing message that none of our people wrote. */
const SENDERS: Record<string, string> = { workflow: 'Automatic reply', broadcast: 'Broadcast', ai_agent: 'AI agent', api: 'Another system' };

export interface RespondIoMessageRow { id: bigint; traffic: string | null; text: string | null; status: string | null; sentAt: Date | null; payload: unknown }

export const senderIdOf = (row: Pick<RespondIoMessageRow, 'payload'>): number | null => {
  const id = Number(obj(obj(row.payload).sender).userId);
  return Number.isInteger(id) && id > 0 ? id : null;
};

/** A line of the chat. `userName` names one of respond.io's users. */
export function lineFrom(row: RespondIoMessageRow, userName: (id: number) => string | null) {
  const payload = obj(row.payload);
  const m = obj(payload.message);
  const out = row.traffic !== 'incoming';
  const sender = senderIdOf(row);
  const isFile = m.type === 'attachment';
  return {
    id: inboxIdOf(row.id), direction: out ? 'out' : 'in', type: isFile ? fileTypeOf(m) : 'text', text: respondIoText(row.text, m), sentAt: row.sentAt!,
    status: out ? row.status : null, sentById: null, by: out ? SENDERS[words(obj(payload.sender).source).toLowerCase()] ?? (sender ? userName(sender) : null) : null,
    raw: isFile ? { url: m.attachment?.url ?? null, fileName: m.attachment?.fileName ?? null } : null,
  };
}
