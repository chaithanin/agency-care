/**
 * How an activity was done (owner, 2026-12-15, #29: "every activity should show its channel -
 * message, call, meet - and the channel is required when reporting"). Pure rules, no Prisma.
 *
 * Three words, the owner's own: a message (LINE, WhatsApp, SMS, e-mail, a chat), a call, or a meeting
 * in person. Each kind of activity keeps it where it already lives:
 *
 *   a task            `Task.channel`, asked in its report (management.service.ts `saveReport`/`submit`)
 *   a General Note    `data.channel` of the customer record, asked when the note is written; an older
 *                     note's `conversationType` (Call, SMS, ...) still says it
 *   a visit report    the plan's own kind: a call is a call, a text or LINE a message, a visit a meeting
 *   an office visit   a meeting, always
 *
 * Nothing is guessed for what was recorded without it: an old task or note shows "Not recorded".
 * The web keeps the same three words in web/src/utils/activityChannel.ts; a test compares the two.
 */
export const ACTIVITY_CHANNELS = ['message', 'call', 'meet'] as const;
export type ActivityChannel = (typeof ACTIVITY_CHANNELS)[number];

export const CHANNEL_LABEL: Record<ActivityChannel, string> = { message: 'Message', call: 'Call', meet: 'Meet' };
export const CHANNEL_NOT_RECORDED = 'Not recorded';
export const CHANNEL_REQUIRED = 'Choose the channel: message, call or meet';

export function isActivityChannel(v: unknown): v is ActivityChannel {
  return typeof v === 'string' && (ACTIVITY_CHANNELS as readonly string[]).includes(v);
}

/**
 * A channel sent by a client. `undefined`: not sent, leave it as it is. `null`: cleared (an empty
 * string or null). Anything else must be one of the three, or the reason it is refused is returned.
 */
export function readChannel(v: unknown): { channel?: ActivityChannel | null; error?: string } {
  if (v === undefined) return {};
  if (v === null || v === '') return { channel: null };
  const k = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return isActivityChannel(k) ? { channel: k } : { error: CHANNEL_REQUIRED };
}

/** The words for a channel; "Not recorded" for none. */
export function channelText(ch: string | null | undefined): string {
  return isActivityChannel(ch) ? CHANNEL_LABEL[ch] : CHANNEL_NOT_RECORDED;
}

/**
 * The channel an older free-text "Channel" names (the General Note's `conversationType`: Call, Email,
 * Social, SMS, Other). Only the words that plainly say one of the three; "Other" says none of them.
 */
const WORDS: Record<string, ActivityChannel> = {
  call: 'call', phone: 'call', 'phone call': 'call', mobile: 'call', calls: 'call',
  message: 'message', text: 'message', sms: 'message', email: 'message', 'e-mail': 'message', line: 'message',
  whatsapp: 'message', chat: 'message', social: 'message', messenger: 'message', facebook: 'message', wechat: 'message',
  meet: 'meet', meeting: 'meet', visit: 'meet', 'in person': 'meet', online_meeting: 'meet',
};
export function channelFromWords(raw: unknown): ActivityChannel | null {
  const w = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return w && Object.prototype.hasOwnProperty.call(WORDS, w) ? WORDS[w] : null;
}

/** A customer record's channel: its own, else the older `conversationType` (a General Note). */
export function channelOfRecord(data: Record<string, unknown> | null | undefined): ActivityChannel | null {
  const own = data?.channel;
  if (isActivityChannel(own)) return own;
  return channelFromWords(data?.conversationType);
}

/**
 * The channel of a visit plan's report, from the kind the feed already names it by
 * (home/feed-describe.rules.ts `feedKindOf`): a call, a text or LINE, or a visit of either side. A
 * Call / Text plan that never recorded which one, a plan and "Other" say nothing.
 */
const BY_KIND: Record<string, ActivityChannel> = {
  call: 'call', text: 'message', line: 'message',
  visit: 'meet', visit_us: 'meet', bring_customer: 'meet', event: 'meet', checkin: 'meet', office_visit: 'meet', appointment: 'meet',
};
export function channelOfKind(kind: string | null | undefined): ActivityChannel | null {
  return kind && Object.prototype.hasOwnProperty.call(BY_KIND, kind) ? BY_KIND[kind] : null;
}
