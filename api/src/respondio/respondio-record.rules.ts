/**
 * What respond.io sends, as the rows Agency Care keeps. The API (contact list, message list) and the
 * webhooks send the same objects, so both are read here. No I/O.
 */

/** respond.io gives a time in seconds or in milliseconds, depending on the event. */
export const epoch = (v: unknown): Date | null => {
  if (v == null) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date(n < 1e12 ? n * 1000 : n);
};
const str = (v: unknown): string | null => (v == null || v === '' ? null : String(v));

/**
 * The message list has no time at all: no timestamp, createdAt or sentAt (checked on the real
 * workspace), and `status[]`, which would have one, is usually empty. The message id is made from the
 * time: epoch seconds x 1e6 plus a counter. Checked on 1,731 real messages. A time that IS sent (the
 * webhooks do) always wins.
 */
const MESSAGE_ID_TIME_DIVISOR = 1_000_000;

export function messageSentAt(m: { timestamp?: unknown; sentAt?: unknown; created_at?: unknown }, messageId: unknown): Date | null {
  const explicit = epoch(m?.timestamp ?? m?.sentAt ?? m?.created_at);
  if (explicit) return explicit;
  try {
    const seconds = Number(BigInt(messageId as never) / BigInt(MESSAGE_ID_TIME_DIVISOR));
    // 2015 to tomorrow: an id that is not made from a time must not become a date in 1970
    if (seconds > 1_420_070_400 && seconds < Date.now() / 1000 + 86_400) return new Date(seconds * 1000);
  } catch { /* not a number */ }
  return null;
}

/** An e-mail's text is in message.message, a chat's in message.text; a photo or sticker has none. */
function messageBody(m: { message?: unknown; text?: unknown }): string | null {
  const inner = m?.message;
  const filled = (v: unknown) => (v != null && String(v).trim() !== '' ? String(v) : null);
  if (typeof inner === 'string') return inner;
  if (inner && typeof inner === 'object') {
    const o = inner as { text?: unknown; message?: unknown };
    const found = filled(o.text) ?? filled(o.message);
    if (found) return found;
  }
  return filled(m?.text);
}

/** `status` is a list of {value, timestamp}; the last one is how it stands. */
function statusOf(v: unknown): string | null {
  if (!Array.isArray(v)) return str(v);
  return str((v[v.length - 1] as { value?: unknown } | undefined)?.value);
}

export interface MessageRow {
  id: string; contact_id: number; channel_id: number | null; traffic: string | null; type: string | null; subject: string | null;
  text: string | null; payload: unknown; status: string | null; sent_at: string | null;
}

/** One message, or null when it has no usable id. The whole envelope is kept (`sender` says who answered). */
export function readMessage(m: any, contactId: number): MessageRow | null {
  const mid = m?.messageId ?? m?.id;
  if (!/^\d{1,18}$/.test(String(mid ?? ''))) return null;
  const channel = Number(m.channelId);
  return {
    id: String(mid), contact_id: contactId, channel_id: Number.isInteger(channel) && channel > 0 ? channel : null,
    traffic: str(m.traffic), type: str(m.message?.type ?? m.type), subject: str(m.message?.subject), text: messageBody(m),
    payload: m, status: statusOf(m.status), sent_at: messageSentAt(m, mid)?.toISOString() ?? null,
  };
}

export interface ContactRow {
  id: number; first_name: string | null; last_name: string | null; phone: string | null; email: string | null; language: string | null;
  country_code: string | null; profile_pic: string | null; lifecycle: string | null; status: string | null;
  assignee_id: number | null; assignee_name: string | null; tags: string[]; custom_fields: unknown; blocked: boolean; remote_created_at: string | null;
}

/** `lifecycle` is a name in the list and can be an object in an event. */
const lifecycleName = (v: unknown): string | null => str(v && typeof v === 'object' ? (v as { name?: unknown }).name : v);

/**
 * One contact. A webhook sends fewer fields than the contact list: what it does not mention stays as
 * it was (`before`), so an event can never blank the lifecycle or the tags.
 */
export function readContact(c: any, before?: ContactRow | null): ContactRow | null {
  const id = Number(c?.id);
  if (!Number.isInteger(id) || id <= 0) return null;
  const has = (k: string) => Object.prototype.hasOwnProperty.call(c, k) && c[k] !== undefined;
  const take = <K extends keyof ContactRow>(key: K, from: string, value: () => ContactRow[K], blank: ContactRow[K]): ContactRow[K] =>
    (has(from) ? value() : before ? before[key] : blank);
  const who = c.assignee && typeof c.assignee === 'object' ? c.assignee : null;
  const custom = c.custom_fields ?? c.customFields;
  return {
    id,
    first_name: take('first_name', 'firstName', () => str(c.firstName), null),
    last_name: take('last_name', 'lastName', () => str(c.lastName), null),
    phone: take('phone', 'phone', () => str(c.phone), null),
    email: take('email', 'email', () => str(c.email), null),
    language: take('language', 'language', () => str(c.language), null),
    country_code: take('country_code', 'countryCode', () => str(c.countryCode), null),
    profile_pic: take('profile_pic', 'profilePic', () => str(c.profilePic), null),
    lifecycle: take('lifecycle', 'lifecycle', () => lifecycleName(c.lifecycle), null),
    status: take('status', 'status', () => str(c.status), null),
    assignee_id: take('assignee_id', 'assignee', () => (Number.isInteger(Number(who?.id)) && who?.id != null ? Number(who.id) : null), null),
    assignee_name: take('assignee_name', 'assignee', () => str([who?.firstName, who?.lastName].filter(Boolean).join(' ') || who?.name), null),
    tags: take('tags', 'tags', () => (Array.isArray(c.tags) ? c.tags.map(String) : []), []),
    custom_fields: custom !== undefined ? custom : before?.custom_fields ?? null,
    blocked: take('blocked', 'isBlocked', () => c.isBlocked === true, false),
    remote_created_at: epoch(c.created_at ?? c.createdAt)?.toISOString() ?? before?.remote_created_at ?? null,
  };
}

export const contactName = (c: { first_name?: string | null; last_name?: string | null; phone?: string | null; email?: string | null }, id: number): string =>
  [c.first_name, c.last_name].filter(Boolean).join(' ').trim() || c.phone || c.email || `Contact ${id}`;

/**
 * An answer: sent by one of our people, in respond.io ("user") or on the phone or Page itself ("echo").
 * Not a workflow, a broadcast or an AI agent, which answer before anybody has read the message, and
 * not one that failed. `m` is `respondio_messages`.
 */
export const ANSWER_SENDERS = ['user', 'echo'] as const;
export const RESPONDIO_ANSWER_SQL = `m."traffic" = 'outgoing' AND COALESCE(m."status", '') <> 'failed' AND lower(COALESCE(m."payload"->'sender'->>'source', '')) IN (${ANSWER_SENDERS.map((s) => `'${s}'`).join(', ')})`;
