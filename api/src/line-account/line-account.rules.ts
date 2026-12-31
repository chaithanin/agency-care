import { createHmac, timingSafeEqual } from 'crypto';

/**
 * LINE official accounts in the Unified Inbox (owner, 2026-12-10: "connect the Unified Inbox to the
 * LINE official accounts GTG Agency Support, RentalGlobalTopGrop and Premiereresidence", and "the LINE
 * OAs for agency support, rental and each building's juristic office. Show sections Sales / Rental /
 * Juristic / Accounting / IT / HR / Online for LINE groups"). No I/O here.
 *
 * The main account (LINE_CHANNEL_ACCESS_TOKEN) keeps the Inbox account 'line', so its chats stay where
 * they are. Every account connected on Settings, LINE accounts, is `line:<its id>`.
 */

// After-sales support and Purchasing added 2026-12-27 (owner: the Agency Inbox's department buttons - "sales
// agency, After sales support, rental, Company communication (it, purchasing, hr, all company groups), Juristic,
// online"). Added at the end of their group, never renamed: a stored section keeps its meaning.
export const LINE_SECTIONS = ['sales', 'after_sales', 'rental', 'juristic', 'accounting', 'it', 'purchasing', 'hr', 'online', 'other'] as const;
export type LineSection = (typeof LINE_SECTIONS)[number];
export const isLineSection = (v: unknown): v is LineSection => LINE_SECTIONS.includes(v as LineSection);
export const SECTION_LABEL: Record<LineSection, string> = {
  sales: 'Sales', after_sales: 'After-sales support', rental: 'Rental', juristic: 'Juristic', accounting: 'Accounting', it: 'IT',
  purchasing: 'Purchasing', hr: 'HR', online: 'Online', other: 'Other',
};

/** The Inbox account of the main LINE account, as it has been since 2026-12-08. */
export const MAIN_LINE_ACCOUNT = 'line';
/** The main account is the sales bot; nothing stored says otherwise. */
export const MAIN_LINE_SECTION: LineSection = 'sales';

const PREFIX = 'line:';
/** The Inbox account of a connected LINE account. */
export const lineAccountKey = (id: string) => `${PREFIX}${id}`;
/** The connected account behind an Inbox account; null for the main one and for anything else. */
export const lineAccountIdOf = (accountId: string): string | null => (accountId.startsWith(PREFIX) && accountId.length > PREFIX.length ? accountId.slice(PREFIX.length) : null);
export const isMainLine = (accountId: string) => accountId === MAIN_LINE_ACCOUNT;

/** The section of a LINE chat's account. Null when the account is not one of ours (respond.io) or is gone. */
export function sectionOf(accountId: string, accounts: { id: string; section: string }[]): LineSection | null {
  if (isMainLine(accountId)) return MAIN_LINE_SECTION;
  const id = lineAccountIdOf(accountId);
  const s = id ? accounts.find((a) => a.id === id)?.section : undefined;
  return isLineSection(s) ? s : null;
}

/** The Inbox accounts of one section: the LINE chats a section filter shows. Null for a section that does not exist. */
export function sectionAccounts(section: unknown, accounts: { id: string; section: string }[]): string[] | null {
  if (!isLineSection(section)) return null;
  return [...(section === MAIN_LINE_SECTION ? [MAIN_LINE_ACCOUNT] : []), ...accounts.filter((a) => a.section === section).map((a) => lineAccountKey(a.id))];
}

// ─── the webhook ─────────────────────────────────────────────────────────────────────────────

/**
 * LINE signs the exact bytes it sends with the channel secret: base64 of HMAC-SHA256. Without a secret,
 * a body or a signature nothing is accepted, so an account whose secret is not saved cannot be written to.
 */
export function lineSignatureValid(raw: Buffer | undefined, header: unknown, secret: string | null | undefined): boolean {
  if (!secret || !raw || typeof header !== 'string' || !header) return false;
  const want = Buffer.from(createHmac('sha256', secret).update(raw).digest('base64'), 'utf8');
  const got = Buffer.from(header, 'utf8');
  return want.length === got.length && timingSafeEqual(want, got);
}

export interface LineSource { type?: string; userId?: string; groupId?: string; roomId?: string }

/** Whose chat an event belongs to: one person, a group, or a chat room. Null when LINE named none. */
export type LineChat = { kind: 'user'; id: string } | { kind: 'group' | 'room'; id: string };
export function lineChatOf(source: LineSource | undefined): LineChat | null {
  if (source?.type === 'user' && source.userId) return { kind: 'user', id: source.userId };
  if (source?.type === 'group' && source.groupId) return { kind: 'group', id: source.groupId };
  if (source?.type === 'room' && source.roomId) return { kind: 'room', id: source.roomId };
  return null;
}

/**
 * The main bot answers one person in their own chat, and nobody else. In a group it used to answer
 * every line with 'Type "help"', and "status" put a colleague's task count in front of the group.
 */
export const botMayAnswer = (source: LineSource | undefined): boolean => source?.type === 'user';

/**
 * The message's id in the Inbox. LINE gives the same id to every bot in a group, so each of our
 * accounts keeps its own copy; the main account's ids stay as they were.
 */
export const lineExternalId = (accountId: string, messageId: string) => (isMainLine(accountId) ? `line:${messageId}` : `${accountId}:${messageId}`);

/** What a group chat says when the account has just joined and nobody has written yet. */
export const joinedText = (kind: 'group' | 'room') => (kind === 'group' ? 'Our account joined this group' : 'Our account joined this chat room');

// ─── names, kept for a while ─────────────────────────────────────────────────────────────────

const DAY = 86_400_000;
/** A name LINE gave is asked for again after a week; one it would not give, after a day. */
export const PROFILE_FRESH_DAYS = 7;
export function profileIsFresh(row: { displayName: string | null; fetchedAt: Date } | null | undefined, now: Date): boolean {
  if (!row) return false;
  return now.getTime() - row.fetchedAt.getTime() < (row.displayName ? PROFILE_FRESH_DAYS : 1) * DAY;
}

/** Where LINE says who a person is: their own profile, or their membership of the group or room the message came from. */
export function profilePath(chat: { kind: 'user' | 'group' | 'room'; id: string }, userId: string): string {
  const u = encodeURIComponent(userId);
  if (chat.kind === 'group') return `/v2/bot/group/${encodeURIComponent(chat.id)}/member/${u}`;
  if (chat.kind === 'room') return `/v2/bot/room/${encodeURIComponent(chat.id)}/member/${u}`;
  return `/v2/bot/profile/${u}`;
}

// ─── the settings page ───────────────────────────────────────────────────────────────────────

export interface LineAccountInput {
  name?: string; section?: LineSection; building?: string | null; channelId?: string | null;
  secret?: string; token?: string; enabled?: boolean;
}

const words = (v: unknown, max: number, what: string): string | { error: string } => {
  if (typeof v !== 'string') return { error: `${what} must be text` };
  const t = v.replace(/\s+/g, ' ').trim();
  if (t.length > max) return { error: `${what} holds at most ${max} characters` };
  return t;
};

/**
 * What an administrator typed, checked. A secret or a token left empty on a change keeps the saved one;
 * a new account needs both, since without them LINE's messages cannot be read or answered.
 */
export function cleanLineAccount(body: Record<string, unknown> | null | undefined, isNew: boolean): LineAccountInput | { error: string } {
  const b = body ?? {};
  const out: LineAccountInput = {};
  if (b.name !== undefined || isNew) {
    const name = words(b.name ?? '', 80, 'The name');
    if (typeof name !== 'string') return name;
    if (!name) return { error: 'Give the account a name' };
    out.name = name;
  }
  if (b.section !== undefined || isNew) {
    if (!isLineSection(b.section)) return { error: `Choose a section: ${LINE_SECTIONS.map((s) => SECTION_LABEL[s]).join(', ')}` };
    out.section = b.section;
  }
  if (b.building !== undefined) {
    const building = b.building === null ? '' : words(b.building, 80, 'The building or project');
    if (typeof building !== 'string') return building;
    out.building = building || null;
  }
  if (b.channelId !== undefined) {
    const id = b.channelId === null ? '' : typeof b.channelId === 'string' || typeof b.channelId === 'number' ? String(b.channelId).trim() : null;
    if (id === null || (id && !/^\d{6,20}$/.test(id))) return { error: 'The Channel ID is the number on the channel’s Basic settings tab' };
    out.channelId = id || null;
  }
  for (const [key, what, min, max] of [['secret', 'The channel secret', 16, 128], ['token', 'The channel access token', 20, 2048]] as const) {
    const v = b[key];
    if (v === undefined || v === null || v === '') {
      if (isNew) return { error: `${what} is needed` };
      continue;
    }
    if (typeof v !== 'string') return { error: `${what} must be text` };
    const t = v.trim();
    if (/\s/.test(t) || t.length < min || t.length > max) return { error: `${what} does not look right. Copy it again from LINE Developers` };
    out[key] = t;
  }
  if (b.enabled !== undefined) {
    if (typeof b.enabled !== 'boolean') return { error: 'Enabled is yes or no' };
    out.enabled = b.enabled;
  } else if (isNew) out.enabled = true;
  return out;
}

/** The address LINE Developers is given as this account's Webhook URL. */
export const webhookAddressOf = (id: string, base = process.env.APP_URL ?? 'https://agency.chaithanin.com') =>
  `${base.replace(/\/+$/, '')}/api/line/webhook/oa/${encodeURIComponent(id)}`;
export const mainWebhookAddress = (base = process.env.APP_URL ?? 'https://agency.chaithanin.com') => `${base.replace(/\/+$/, '')}/api/line/webhook`;

/** LINE's answer to a refused call, in words for the page. */
export function lineRefusal(status: number, body: string): string {
  const said = (() => { try { return (JSON.parse(body) as { message?: string }).message ?? ''; } catch { return ''; } })() || body.slice(0, 160);
  if (status === 401) return 'LINE refused the channel access token. Issue a new long-lived token in LINE Developers, Messaging API tab';
  if (status === 429) return `LINE says too many messages (HTTP 429): the account's monthly message quota is likely used up. ${said}`.trim();
  return `LINE answered HTTP ${status}${said ? `: ${said}` : ''}`;
}
