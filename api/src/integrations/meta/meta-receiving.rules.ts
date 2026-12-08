/**
 * Receiving customers' messages from Meta (2026-12-08). Pure functions.
 *
 * Three things must be in place before a message reaches the Unified Inbox: the app's webhook points
 * here with `messages` ticked, the WhatsApp account or Page is linked to the app (`subscribed_apps`),
 * and the number, Page or Instagram account is enabled on Settings -> Meta. An Instagram account has
 * no link of its own: it comes with its Page.
 */

export type ReceiveChannel = 'whatsapp' | 'facebook' | 'instagram';
export const RECEIVE_CHANNELS: readonly ReceiveChannel[] = ['whatsapp', 'facebook', 'instagram'];

/** ready | incomplete (points here, something is not ticked) | elsewhere | off | unknown (could not be read) */
export type WebhookState = 'ready' | 'incomplete' | 'elsewhere' | 'off' | 'unknown';
export interface Webhook { state: WebhookState; host: string | null; missing: string[] }

const OBJECT_OF: Record<ReceiveChannel, string> = { whatsapp: 'whatsapp_business_account', facebook: 'page', instagram: 'instagram' };

/**
 * What a Page sends here. Echoes are the answers typed in Meta's own inbox: without them an answered
 * customer still looks unanswered. Instagram's come with `messages`; WhatsApp accounts have no such list.
 */
export const PAGE_MESSAGE_FIELDS = ['messages', 'message_echoes'] as const;
const NEEDED: Record<ReceiveChannel, readonly string[]> = { whatsapp: ['messages'], facebook: PAGE_MESSAGE_FIELDS, instagram: ['messages'] };

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : null);

/** The address Meta must call. The same on every revision: Meta calls the live site, never a test one. */
export const webhookAddress = () => `${(process.env.APP_URL ?? 'https://agency.chaithanin.com').replace(/\/+$/, '')}/api/meta/webhook`;

const sameAddress = (a: string, b: string) => a.replace(/\/+$/, '').toLowerCase() === b.replace(/\/+$/, '').toLowerCase();
const hostOf = (url: string) => { try { return new URL(url).host; } catch { return 'another address'; } };

/** `/{app}/subscriptions` -> the state of each channel. Meta writes a field as a name or as {name, version}. */
export function webhooksFrom(rows: Record<string, unknown>[], ours: string): Record<ReceiveChannel, Webhook> {
  const one = (channel: ReceiveChannel): Webhook => {
    const row = rows.find((r) => r?.object === OBJECT_OF[channel]);
    const url = str(row?.callback_url);
    if (!row || !url || row.active === false) return { state: 'off', host: null, missing: [] };
    if (!sameAddress(url, ours)) return { state: 'elsewhere', host: hostOf(url), missing: [] };
    const fields = (Array.isArray(row.fields) ? row.fields : []).map((f) => str(f) ?? str((f as { name?: unknown } | null)?.name));
    const missing = NEEDED[channel].filter((f) => !fields.includes(f));
    return { state: missing.length ? 'incomplete' : 'ready', host: null, missing };
  };
  return { whatsapp: one('whatsapp'), facebook: one('facebook'), instagram: one('instagram') };
}

export interface AccountLink {
  linked: boolean;
  /** a Page that sends customers' messages but not the answers typed in Meta's own inbox */
  noEchoes: boolean;
  /** our app is on the WhatsApp account, but the account sends its events to this other address */
  sendsTo: string | null;
  /** what this app already gets from the Page; kept when messages are added or taken away */
  fields: string[];
  /** other apps that get this account's events, such as another chat system */
  others: string[];
}

/** `/{WhatsApp account or Page}/subscribed_apps` -> whether OUR app is on it, and who else is. */
export function linkFrom(kind: 'whatsapp_business' | 'page', rows: Record<string, unknown>[], appId: string, ours: string): AccountLink {
  let linked = false;
  let noEchoes = false;
  let sendsTo: string | null = null;
  let fields: string[] = [];
  const others: string[] = [];
  for (const r of rows) {
    const app = (kind === 'whatsapp_business' ? r?.whatsapp_business_api_data : r) as Record<string, unknown> | null | undefined;
    const id = str(app?.id);
    if (!id) continue;
    if (id !== appId) { others.push(str(app?.name) ?? id); continue; }
    if (kind === 'page') {
      fields = (Array.isArray(r.subscribed_fields) ? r.subscribed_fields : []).filter((f): f is string => typeof f === 'string');
      linked = fields.includes('messages');
      noEchoes = linked && !fields.includes('message_echoes');
    } else {
      // an account can send its events to an address of its own instead of the app's
      const own = str(r.override_callback_uri);
      linked = !own || sameAddress(own, ours);
      sendsTo = own && !linked ? hostOf(own) : null;
    }
  }
  return { linked, noEchoes, sendsTo, fields, others };
}

/** Meta's call takes the whole list, so what the Page already sends (Lead Ads, say) goes back with it. */
export const fieldsWithMessages = (current: readonly string[]) => [...new Set([...current, ...PAGE_MESSAGE_FIELDS])];
export const fieldsWithoutMessages = (current: readonly string[]) => current.filter((f) => !(PAGE_MESSAGE_FIELDS as readonly string[]).includes(f));
