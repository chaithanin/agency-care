import { CHANNEL_NAME, INBOX_PAGE, listTime, type Channel } from './inbox';

/**
 * Chat from a deal (owner, 2026-12-09, request 52: "a button that opens a small chat window with the
 * customer on their channel"). What the deal window's chat works out by itself. No React and no requests
 * here. The server's side is api/src/inbox/inbox-lead.rules.ts.
 */

/** One of the customer's chats, as GET /online-sale/inbox/lead/:leadId/conversations gives it. */
export interface LeadChat {
  id: string; channel: Channel; channelLabel: string; account: string | null; respondIo: boolean;
  status: 'open' | 'resolved'; waiting: 'us' | 'customer' | null; blocked: boolean;
  lastAt: string; lastInAt: string | null; lastText: string | null; lastDirection: string;
}
export interface LeadChats { customer: { id: string; name: string; phone: string | null }; chats: LeadChat[] }

export const leadChatsUrl = (leadId: string) => `/online-sale/inbox/lead/${encodeURIComponent(leadId)}/conversations`;

/** The chat the window opens first: the newest one that can still be written to, else the newest. */
export function firstChat(chats: Pick<LeadChat, 'id' | 'blocked'>[]): string | null {
  return (chats.find((c) => !c.blocked) ?? chats[0])?.id ?? null;
}

/** The channels on the button, each once, newest chat first; at most three fit beside the word. */
export function buttonChannels(chats: Pick<LeadChat, 'channel'>[], max = 3): Channel[] {
  return [...new Set(chats.map((c) => c.channel))].slice(0, max);
}

/** "WhatsApp, Sales line (respond.io)": the channel and which of our accounts they wrote to. */
export function chatName(c: Pick<LeadChat, 'channel' | 'account' | 'respondIo'>): string {
  return [CHANNEL_NAME[c.channel] ?? c.channel, c.account].filter(Boolean).join(', ') + (c.respondIo ? ' (respond.io)' : '');
}

/** What the picker says under the name: whose turn it is, and when the last message was. */
export function chatLine(c: Pick<LeadChat, 'blocked' | 'status' | 'waiting' | 'lastAt'>, now = new Date()): string {
  const state = c.blocked ? 'Blocked' : c.status === 'resolved' ? 'Resolved' : c.waiting === 'us' ? 'Waiting on us' : 'Waiting on customer';
  return `${state} · ${listTime(c.lastAt, now)}`;
}

/** The open chat in the Unified Inbox. */
export const inboxChatLink = (chatId: string) => `${INBOX_PAGE.online.path}?${new URLSearchParams({ chat: chatId })}`;

/** The Unified Inbox, searching for the customer: by their number, else by name. */
export function inboxSearchLink(customer: { name: string; phone: string | null }): string {
  const search = (customer.phone ?? '').trim() || customer.name.trim();
  return search ? `${INBOX_PAGE.online.path}?${new URLSearchParams({ search })}` : INBOX_PAGE.online.path;
}
