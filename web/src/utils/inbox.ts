import type { MessageTask } from './messageTask';
import { DETAILS_MAX, TITLE_MAX } from './messageTask';
import { businessNowInput, businessToday, businessYmd, shiftYmd } from './today';

/**
 * Unified Inbox (owner, 2026-12-08): what the page's parts share. No React and no requests here.
 * The server's side is api/src/inbox.
 */

/** WeChat and e-mail (2026-12-15) come only through respond.io, as TikTok, Telegram and website chat do. */
export type Channel = 'whatsapp' | 'facebook' | 'instagram' | 'line' | 'tiktok' | 'telegram' | 'wechat' | 'webchat' | 'other' | 'email';
export type InboxState = 'waiting_us' | 'waiting_customer' | 'unassigned' | 'resolved' | 'blocked';
export type FollowUp = 'overdue' | 'today' | 'tomorrow' | 'all';

/**
 * `connected`: our own connection, the one we answer on. `respondIo`: chats from respond.io are in this tab.
 * `section`: the section of a LINE account's tab (2026-12-10).
 */
export interface ChannelInfo { key: string; channel: Channel; label: string; connected: boolean; repliesOn: boolean; respondIo: boolean; note: string | null; section?: string | null }
/** Messages of this channel reach the page, one way or the other. */
export const arrives = (c: Pick<ChannelInfo, 'connected' | 'respondIo'>) => c.connected || c.respondIo;
/**
 * Channels that have chats and no working tab: their first chat came after the tabs were read. `all` and
 * `whatsapp` are sums, and so is a channel beside its accounts' tabs; an account of a channel that has one
 * tab for all of them (LINE, while the main account is its only one) is in that tab.
 */
export const withoutTab = (channels: ChannelInfo[], counts: Record<string, number>): string[] =>
  Object.keys(counts).filter((key) => {
    if (key === 'all' || key === 'whatsapp' || !(counts[key] > 0)) return false;
    if (channels.some((c) => c.key === key && arrives(c))) return false;
    const [channel] = key.split(':');
    if (key === channel) return !channels.some((c) => c.key.startsWith(`${channel}:`));
    // the channel's one tab: its own count says whether it works
    return channel === 'whatsapp' || !channels.some((c) => c.key === channel);
  }).sort();

/** The sections of the LINE accounts (2026-12-10), as api/src/line-account/line-account.rules.ts has them. */
export const LINE_SECTIONS: [string, string][] = [
  ['sales', 'Sales'], ['after_sales', 'After-sales support'], ['rental', 'Rental'], ['juristic', 'Juristic'], ['accounting', 'Accounting'], ['it', 'IT'],
  ['purchasing', 'Purchasing'], ['hr', 'HR'], ['online', 'Online'], ['other', 'Other'],
];
export const sectionLabel = (key: string | null | undefined) => LINE_SECTIONS.find(([k]) => k === key)?.[1] ?? null;
/** Sections mean something once LINE has a tab for each of our accounts, that is once a second one is connected. */
export const hasLineSections = (channels: ChannelInfo[]) => channels.some((c) => c.channel === 'line' && !!c.section);
/**
 * The departments a manager puts chats in (owner, 2026-12-15): the same words as the LINE sections. A chat
 * nobody put in one counts in its LINE account's section (api/src/inbox/inbox.rules.ts, departmentOf).
 */
export const DEPARTMENTS = LINE_SECTIONS;
export const departmentLabel = sectionLabel;
export interface Person { id: string; name: string; position: string | null; sells: boolean; opensInbox: boolean }
/** `setsDepartment`: this person may put a chat in a department (managers). */
export interface Setup { me: { employeeId: string | null; name: string | null }; space?: InboxSpace; channels: ChannelInfo[]; people: Person[]; labels: string[]; ai: boolean; setsDepartment?: boolean }

/**
 * The two inboxes (owner, 2026-12-10): the Unified Inbox of Online Sale keeps the chats with customers,
 * and the Agency Inbox has the chats with agencies. One page, one set of routes: the ones that list chats
 * are told which inbox, as api/src/inbox/inbox.rules.ts reads it.
 */
export type InboxSpace = 'online' | 'agency';
/** What a request that lists chats adds for its inbox: nothing for the Unified Inbox, which asks as it always did. */
export const spaceParams = (space: InboxSpace): { space?: 'agency' } => (space === 'agency' ? { space } : {});
export const INBOX_PAGE: Record<InboxSpace, { path: string; title: string; history: string }> = {
  online: { path: '/online-sale/inbox', title: 'Unified Inbox — Online Sales', history: 'unified-inbox-history.xlsx' },
  agency: { path: '/agency-inbox', title: 'Agency Inbox', history: 'agency-inbox-history.xlsx' },
};

export interface ChatItem {
  id: string; channel: Channel; accountId: string; account: string | null; name: string; contact: string | null; pictureUrl: string | null; contactType: string;
  customer: { id: string; name: string; stage: string } | null; agency: { id: string; name: string | null } | null;
  assignee: { id: string | null; name: string; via: 'chat' | 'customer' } | null;
  status: 'open' | 'resolved'; waiting: 'us' | 'customer' | null; blocked: boolean; followUpOn: string | null; labels: string[];
  lastAt: string; lastInAt: string | null; lastText: string | null; lastDirection: string;
  /** LINE: the section of the account it came to; a group or chat room; our account has left it */
  section: string | null; group: 'group' | 'room' | null; left: boolean;
  /** The department it counts in, and whether a manager chose it (else it is its LINE account's section) */
  department: string | null; departmentChosen: boolean;
  tasks: { id: string; title: string; status: string; canOpen: boolean }[]; taskCount: number;
}
export interface ChatPage {
  page: number; pageSize: number; total: number; items: ChatItem[]; respondIo: { readAt: string; unread: number } | null;
  /** `departments`: the Agency Inbox's buttons (2026-12-27), `all` being the inbox's own chats */
  counts: { channels: Record<string, number>; states: Record<InboxState, number>; followUps: Record<FollowUp, number>; departments?: Record<string, number> };
}

/**
 * The Agency Inbox's department buttons (owner, 2026-12-27: "sales agency, After sales support, rental,
 * Company communication (it, purchasing, hr, all company groups), Juristic, online ... This will be the
 * center of our customers service"). A button shows every chat of it the person may see, customers' and
 * agencies' alike (api/src/inbox/inbox.rules.ts, inboxViewWhere); All is the Agency Inbox as before.
 * Company communication opens its own row: its departments, and every staff group chat.
 */
export const DEPARTMENT_BUTTONS: { key: string; label: string }[] = [
  { key: 'sales', label: 'Sales agency' }, { key: 'after_sales', label: 'After-sales support' }, { key: 'rental', label: 'Rental' },
  { key: 'company', label: 'Company communication' }, { key: 'juristic', label: 'Juristic' }, { key: 'online', label: 'Online' },
];
export const COMPANY_BUTTONS: { key: string; label: string }[] = [
  { key: 'company', label: 'All of Company communication' }, { key: 'it', label: 'IT' }, { key: 'purchasing', label: 'Purchasing' }, { key: 'hr', label: 'HR' },
  { key: 'accounting', label: 'Accounting' }, { key: 'other', label: 'Other' }, { key: 'staff_groups', label: 'All company groups' },
];
export const inCompany = (key: string | null | undefined) => COMPANY_BUTTONS.some((b) => b.key === key);
/** One of our accounts and its department, as Account departments shows it (managers). */
export interface InboxAccount { channel: Channel; accountId: string; label: string; chats: number; department: string | null }
export interface ChatMessage {
  id: string; direction: 'in' | 'out' | 'note'; type: string; text: string | null; sentAt: string; status: string | null; by: string | null;
  file: { kind: 'image' | 'audio' | 'video' | 'file'; name: string } | null; task: MessageTask | null;
}
export interface ChatTask {
  id: string; title: string; status: string; priority: string; dueDate: string | null; dueTime: string | null; createdAt: string; people: string[]; canOpen: boolean; messages: number;
}
export interface OpenChat {
  chat: ChatItem & { accountLabel: string; phone: string | null; email: string | null; interest: string | null };
  reply: { can: boolean; why: 'blocked' | 'respondio' | 'left' | 'off' | 'not_connected' | 'window' | null; until: string | null; files: boolean; templates: boolean; max: number };
  more: boolean; messages: ChatMessage[]; tasks: ChatTask[];
}
export interface Stage { id: string; name: string }
export interface Pipeline { id: string; name: string; stages: Stage[] }

export const CHANNEL_NAME: Record<Channel, string> = {
  whatsapp: 'WhatsApp', facebook: 'Facebook', instagram: 'Instagram', line: 'LINE', tiktok: 'TikTok', telegram: 'Telegram', wechat: 'WeChat', webchat: 'Website chat', other: 'Other channel', email: 'Email',
};

export const STATES: { key: InboxState; label: string }[] = [
  { key: 'waiting_us', label: 'Waiting on us' }, { key: 'waiting_customer', label: 'Waiting on customer' }, { key: 'unassigned', label: 'Unassigned' },
  { key: 'resolved', label: 'Resolved' }, { key: 'blocked', label: 'Blocked' },
];
export const FOLLOW_UPS: { key: FollowUp; label: string }[] = [
  { key: 'overdue', label: 'Follow-up overdue' }, { key: 'today', label: 'Follow up today' }, { key: 'tomorrow', label: 'Follow up tomorrow' }, { key: 'all', label: 'All follow-ups' },
];
export const CONTACTS: [string, string][] = [['customer', 'Customers'], ['agency', 'Agencies'], ['staff', 'Our staff'], ['unknown', 'Not known yet']];
export const STAGES: [string, string][] = [['lead', 'Lead'], ['prospect', 'Prospect'], ['customer', 'Customer'], ['closed', 'Closed']];
export const stageLabel = (key: string) => STAGES.find(([k]) => k === key)?.[1] ?? key;

/** What the list shows about whose turn it is. */
export function stateOf(c: Pick<ChatItem, 'blocked' | 'status' | 'waiting'>): { label: string; color: 'default' | 'warning' | 'info' | 'success' | 'error' } {
  if (c.blocked) return { label: 'Blocked', color: 'error' };
  if (c.status === 'resolved') return { label: 'Resolved', color: 'success' };
  return c.waiting === 'us' ? { label: 'Waiting on us', color: 'warning' } : { label: 'Waiting on customer', color: 'info' };
}

/** Why the Reply box is closed, in words. Null while it is open. */
export function replyNotice(r: OpenChat['reply'], channel: Channel): string | null {
  const name = CHANNEL_NAME[channel];
  switch (r.why) {
    case 'blocked': return 'This contact is blocked. Unblock them from the menu to write to them.';
    case 'respondio': return 'This chat is in respond.io. Answer the customer there; the answer then shows here. Notes, tasks and follow-ups work as in every chat.';
    case 'left': return 'Our LINE account is no longer in this group, so nothing can be sent there. Add the account to the group again to write to it. You can still add a note.';
    case 'not_connected': return `This ${name} account is not connected, so nothing can be sent from here. You can still add a note.`;
    case 'off': return `Replies on ${name} are switched off on the server. You can still add a note.`;
    case 'window': return `More than 24 hours since their last message. ${channel === 'whatsapp' ? 'WhatsApp now takes only an approved template.' : `${name} does not allow a reply until they write again.`}`;
    default: return null;
  }
}

/** 14:05 today, "Yesterday", then the date: what fits beside a name in the list. All in Bangkok. */
export function listTime(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const day = businessYmd(d);
  const today = businessYmd(now);
  if (day === today) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });
  if (day === shiftYmd(today, -1)) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }), timeZone: 'Asia/Bangkok' });
}

/** Date and time in Bangkok, whatever the computer is set to: what we agree with a customer is Thai time. */
export const bangkokTime = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });

/** A yyyy-mm-dd in words: no time, so no time zone can move it. */
export function dayLabel(ymd: string, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }): string {
  return new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-GB', { ...opts, timeZone: 'UTC' });
}

export type TimelineRow =
  | { kind: 'day'; key: string; ymd: string }
  | { kind: 'message'; key: string; at: string; message: ChatMessage }
  | { kind: 'task'; key: string; at: string; task: ChatTask };

/** The chat in order, with a line for each day and for each task where it was made. */
export function timeline(messages: ChatMessage[], tasks: ChatTask[]): TimelineRow[] {
  const rows: Exclude<TimelineRow, { kind: 'day' }>[] = [
    ...messages.map((m) => ({ kind: 'message' as const, key: m.id, at: m.sentAt, message: m })),
    ...tasks.map((t) => ({ kind: 'task' as const, key: `task:${t.id}`, at: t.createdAt, task: t })),
  ];
  rows.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  const out: TimelineRow[] = [];
  let last = '';
  for (const r of rows) {
    const ymd = businessYmd(r.at);
    if (ymd !== last) { out.push({ kind: 'day', key: `day:${ymd}`, ymd }); last = ymd; }
    out.push(r);
  }
  return out;
}

const cut = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…`);

/** What a task made from several messages, or the whole chat, starts out saying. */
export function taskFromChat(chat: Pick<ChatItem, 'name' | 'channel' | 'lastText'>, picked: { from: string; at: string; text: string }[]): { title: string; details: string } {
  if (!picked.length) {
    return { title: cut(`Follow up: ${chat.name}`, TITLE_MAX), details: cut([`From the ${CHANNEL_NAME[chat.channel]} chat with ${chat.name}.`, chat.lastText ? `Last message: ${chat.lastText}` : ''].filter(Boolean).join('\n'), DETAILS_MAX) };
  }
  // a photo says only "[image]": the first words somebody really wrote make the better title
  const words = picked.map((p) => p.text.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? '').find((l) => l && !/^\[[a-z]+\]$/.test(l));
  return {
    title: cut(words ?? `${chat.name}: ${picked.length} messages`, TITLE_MAX),
    details: cut(picked.map((p) => `${p.from}, ${p.at}:\n${p.text}`).join('\n\n'), DETAILS_MAX),
  };
}

/** The weeks a month's page shows, Monday first: whole weeks, so the grid has no holes. */
export function monthWeeks(month: string): string[][] {
  const first = `${month}-01`;
  const weekday = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  const weeks: string[][] = [];
  for (let day = shiftYmd(first, -weekday); ;) {
    const week = Array.from({ length: 7 }, (_, i) => shiftYmd(day, i));
    weeks.push(week);
    day = shiftYmd(day, 7);
    if (day.slice(0, 7) > month) return weeks;
  }
}

export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

/** When a reminder can ring; the server refuses the rest (RINGS in api/src/inbox/inbox.rules.ts). */
export const RINGS = { from: '07:00', to: '21:55' };
export const ringsAt = (time: string) => time >= RINGS.from && time <= RINGS.to;

/** The quick choices of "Remind me", in Thai time. Only times still to come, and at which it rings. */
export function reminderChoices(now = new Date()): { label: string; date: string; time: string }[] {
  const today = businessToday(now);
  const [soonDate, soonTime] = businessNowInput(new Date(now.getTime() + 3_600_000)).split('T');
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const monday = shiftYmd(today, ((8 - weekday) % 7) || 7);
  return [
    ...(ringsAt(soonTime) ? [{ label: 'In 1 hour', date: soonDate, time: soonTime }] : []),
    ...(businessNowInput(now).slice(11) < '16:30' ? [{ label: 'Today 17:00', date: today, time: '17:00' }] : []),
    { label: 'Tomorrow 09:00', date: shiftYmd(today, 1), time: '09:00' },
    ...(monday > shiftYmd(today, 1) ? [{ label: 'Monday 09:00', date: monday, time: '09:00' }] : []),
  ];
}

/** The words of a message, without the "[image]" the server writes for a file that is shown anyway. */
export function wordsOf(m: Pick<ChatMessage, 'text' | 'type' | 'file'>): string {
  if (!m.file) return m.text ?? `[${m.type}]`;
  const words = (m.text ?? '').replace(/^\[[a-z_]+\]\s*/, '').trim();
  return words.startsWith(m.file.name) ? words.slice(m.file.name.length).trim() : words;
}

/** How fresh the chats from respond.io are. Null when there are none to speak of. */
export function respondIoNote(r: ChatPage['respondIo']): string | null {
  if (!r) return null;
  const history = r.unread ? ` Older chats are still coming in: ${r.unread.toLocaleString('en-US')} contacts to go.` : '';
  return `Chats from respond.io arrive every 15 minutes. Last read: ${listTime(r.readAt)}.${history}`;
}

/** The message ids that hold these words, oldest first. */
export function findIn(messages: ChatMessage[], words: string): string[] {
  const s = words.trim().toLowerCase();
  return s ? messages.filter((m) => (m.text ?? '').toLowerCase().includes(s) || (m.file?.name ?? '').toLowerCase().includes(s)).map((m) => m.id) : [];
}

/** The first message of that day, or of the next day that has one. */
export function firstOnOrAfter(messages: ChatMessage[], ymd: string): string | null {
  return messages.find((m) => businessYmd(m.sentAt) >= ymd)?.id ?? null;
}

/** Recordings WhatsApp plays. A browser that can make neither cannot send a voice note. */
export const VOICE_TYPES = ['audio/ogg;codecs=opus', 'audio/mp4;codecs=mp4a.40.2'];

/** A template with its blanks filled in. An empty blank stays visible. */
export function fillTemplate(body: string, fields: string[], values: string[]): string {
  return body.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (all, f: string) => values[fields.indexOf(f)]?.trim() || all);
}
