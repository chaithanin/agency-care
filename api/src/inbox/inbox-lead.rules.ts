import type { Prisma } from '@prisma/client';
import { isMainLine } from '../line-account/line-account.rules';
import { respondIoChannelId } from './inbox-respondio.rules';
import { CHANNEL_LABEL, ONLINE_SPACE, isInboxChannel, isRespondIo, shownWhere, waitingOn } from './inbox.rules';

/**
 * Chat from a deal (owner, 2026-12-09, request 52, on the deal window of the Online Pipeline: "A button
 * that opens a small chat window with the customer on their channel (Facebook, WhatsApp, ...)"). The deal
 * window lists the customer's chats and opens one in the Inbox's own chat, which answers as the Inbox
 * does. No I/O here.
 *
 * A chat is the customer's when the Inbox has linked it to them (`customerLeadId`), and only then:
 * WhatsApp when the message comes in, Facebook and Instagram when their first message made or found the
 * customer, LINE through the customer's LINE contact, respond.io through its contact link (by phone,
 * e-mail or by hand). Nothing is guessed here from a name or a number. A chat nobody has linked yet is
 * found in the Inbox, where the window's "Open Inbox" searches for the customer's number.
 */

/** A customer has one or two chats; this only stops a runaway list. */
export const LEAD_CHATS_MAX = 20;

export const NO_SUCH_CUSTOMER = 'Customer not found';

/**
 * The customer's chats the window offers: linked to them, not deleted, of the Unified Inbox (never an
 * agency's chat), and respond.io's only while respond.io is shown. A blocked chat is offered too, marked
 * as blocked, as the Inbox lists it under Blocked.
 */
export function leadChatsWhere(leadId: string): Prisma.InboxConversationWhereInput {
  return { customerLeadId: leadId, deletedAt: null, ...shownWhere(), AND: [ONLINE_SPACE] };
}

/** Newest first, as the Inbox lists them. */
export const LEAD_CHATS_ORDER: Prisma.InboxConversationOrderByWithRelationInput[] = [{ lastAt: 'desc' }, { id: 'desc' }];

/** The names of our own accounts, read once for a list. */
export interface AccountNames {
  /** respond.io's channels, by id (InboxRespondIoService.accounts) */
  respondIo: Map<number, { name: string | null }>;
  /** our WhatsApp numbers, Facebook Pages and Instagram accounts (meta_assets) */
  meta: { kind: string; metaId: string; name: string; label: string | null }[];
  /** the LINE accounts other than the main one (Settings, LINE accounts) */
  line: { accountId: string; name: string }[];
}

const META_KIND: Record<string, string> = { whatsapp: 'whatsapp_number', facebook: 'page', instagram: 'instagram' };

/** Which of our numbers, Pages or accounts the customer wrote to, in words. Null when nothing says. */
export function accountOf(chat: { channel: string; accountId: string }, names: AccountNames): string | null {
  if (isRespondIo(chat)) return names.respondIo.get(respondIoChannelId(chat.accountId))?.name ?? null;
  if (chat.channel === 'line') return isMainLine(chat.accountId) ? 'Main LINE account' : names.line.find((a) => a.accountId === chat.accountId)?.name ?? null;
  const kind = META_KIND[chat.channel];
  const a = kind ? names.meta.find((m) => m.kind === kind && m.metaId === chat.accountId) : undefined;
  return a ? a.label?.trim() || a.name : null;
}

export interface LeadChatRow {
  id: string; channel: string; accountId: string; status: string; blockedAt: Date | null;
  lastAt: Date; lastInAt: Date | null; lastText: string | null; lastDirection: string;
}

/**
 * One chat as the window's picker shows it. The Inbox keeps no record of who has read what, so there is
 * no unread count to give: `waiting` says whose turn it is, as the Inbox's list does ("Waiting on us").
 */
export function leadChat(c: LeadChatRow, names: AccountNames) {
  return {
    id: c.id, channel: c.channel, channelLabel: isInboxChannel(c.channel) ? CHANNEL_LABEL[c.channel] : c.channel,
    account: accountOf(c, names), respondIo: isRespondIo(c),
    status: c.status, waiting: c.blockedAt ? null : waitingOn(c), blocked: !!c.blockedAt,
    lastAt: c.lastAt, lastInAt: c.lastInAt, lastText: c.lastText, lastDirection: c.lastDirection,
  };
}
export type LeadChat = ReturnType<typeof leadChat>;
