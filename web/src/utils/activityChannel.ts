/**
 * How an activity was done (owner, 2026-12-15, #29): a message, a call, or a meeting in person.
 *
 * The browser's copy of api/src/common/activity-channel.ts - the same three keys and words, which a
 * test compares. No React here, so the rules can be read and tested without a page.
 *
 *   a task           `channel`, asked in its report
 *   a General Note   `data.channel`, asked when the note is written (an older note may name it in
 *                    `conversationType`)
 *   a visit plan     its own kind: a call, a text or LINE (a message), a visit (a meeting)
 *   an appointment   a meeting
 *
 * What was recorded without one reads "Not recorded" - nothing is guessed for it.
 */
import { callTextState } from './callOrText';

export const ACTIVITY_CHANNELS = ['message', 'call', 'meet'] as const;
export type ActivityChannel = (typeof ACTIVITY_CHANNELS)[number];

export const CHANNEL_LABEL: Record<ActivityChannel, string> = { message: 'Message', call: 'Call', meet: 'Meet' };
export const CHANNEL_NOT_RECORDED = 'Not recorded';

export function isActivityChannel(v: unknown): v is ActivityChannel {
  return typeof v === 'string' && (ACTIVITY_CHANNELS as readonly string[]).includes(v);
}

/** "Call", "Message", "Meet" - or "Not recorded". */
export function channelText(ch: unknown): string {
  return isActivityChannel(ch) ? CHANNEL_LABEL[ch] : CHANNEL_NOT_RECORDED;
}

/** The older free-text channel of a General Note, when it plainly names one of the three. */
const WORDS: Record<string, ActivityChannel> = {
  call: 'call', phone: 'call', 'phone call': 'call', mobile: 'call', calls: 'call',
  message: 'message', text: 'message', sms: 'message', email: 'message', 'e-mail': 'message', line: 'message',
  whatsapp: 'message', chat: 'message', social: 'message', messenger: 'message', facebook: 'message', wechat: 'message',
  meet: 'meet', meeting: 'meet', visit: 'meet', 'in person': 'meet', online_meeting: 'meet',
};

/** A customer record's channel: its own, else the older `conversationType`. */
export function channelOfRecord(data: Record<string, unknown> | null | undefined): ActivityChannel | null {
  if (isActivityChannel(data?.channel)) return data!.channel as ActivityChannel;
  const w = typeof data?.conversationType === 'string' ? data.conversationType.trim().toLowerCase() : '';
  return w && Object.prototype.hasOwnProperty.call(WORDS, w) ? WORDS[w] : null;
}

/**
 * A visit plan's channel, from its template (else its older action type), as the Home feed names it
 * (api/src/home/feed-describe.rules.ts): a Call / Text plan is the call or the text it recorded or
 * planned; LINE is a message; a visit of either side, bringing a customer and an event are meetings.
 */
export function channelOfPlan(plan: {
  workflowTemplate?: string | null; actionType?: string | null;
  communicationType?: string | null; plannedCommunicationType?: string | null;
} | null | undefined): ActivityChannel | null {
  const kind = (plan?.workflowTemplate || plan?.actionType || '').trim().toLowerCase();
  if (['call_appointment', 'call_followup', 'call'].includes(kind)) {
    const s = callTextState(plan).kind;
    return s === 'call' ? 'call' : s === 'text' ? 'message' : null;
  }
  if (['line_followup', 'line'].includes(kind)) return 'message';
  if (['', 'routine_visit', 'visit_agency', 'visit', 'visit_us', 'bring_customer', 'event'].includes(kind)) return 'meet';
  return null;
}
