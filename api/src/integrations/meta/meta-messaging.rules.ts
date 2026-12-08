/**
 * Facebook and Instagram direct messages into the Unified Inbox (2026-12-08). Pure functions.
 *
 * Meta sends a `page` webhook for a message to a Facebook Page and an `instagram` one for a message
 * to an Instagram professional account. Both carry `entry[].messaging[]`. Only Pages and accounts
 * ENABLED on Settings -> Meta are taken in.
 */
import { intakeTarget } from '../../online-sale/online-sale.rules';

export interface DirectMessage {
  channel: 'facebook' | 'instagram';
  accountId: string; // the Page or the Instagram account
  contactId: string; // the person, as that Page or account knows them
  mid: string; direction: 'in' | 'out'; type: string; text: string | null; sentAt: Date; raw: Record<string, unknown>;
}

const FILES_MAX = 30;
const s = (v: unknown) => (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : null);

/**
 * A webhook body → messages. Three photos sent at once are one message at Meta and three here, so that each
 * can be opened, kept and put on a task. Reads, reactions, postbacks and deleted messages are ignored.
 */
export function parseDirectMessages(body: unknown): DirectMessage[] {
  const b = body as { object?: string; entry?: { id?: unknown; messaging?: Record<string, any>[] }[] } | null;
  const channel = b?.object === 'page' ? 'facebook' as const : b?.object === 'instagram' ? 'instagram' as const : null;
  if (!channel || !Array.isArray(b?.entry)) return [];
  const out: DirectMessage[] = [];
  for (const e of b.entry) {
    const accountId = s(e?.id);
    if (!accountId || !/^\d+$/.test(accountId)) continue;
    for (const ev of e.messaging ?? []) {
      const m = ev?.message as Record<string, any> | undefined;
      const mid = s(m?.mid);
      const ts = Number(ev?.timestamp);
      if (!m || !mid || !Number.isFinite(ts) || m.is_deleted) continue;
      // an echo is something WE said, from here or from Meta's own inbox
      const echo = m.is_echo === true;
      const contactId = s(echo ? ev.recipient?.id : ev.sender?.id);
      if (!contactId || !/^\d+$/.test(contactId) || contactId === accountId) continue;
      const files = Array.isArray(m.attachments) ? (m.attachments as Record<string, unknown>[]).filter(Boolean).slice(0, FILES_MAX) : [];
      const same = { channel, accountId, contactId, direction: echo ? 'out' as const : 'in' as const };
      const text = s(m.text);
      if (!files.length) { out.push({ ...same, mid, type: 'text', text, sentAt: new Date(ts), raw: m }); continue; }
      files.forEach((file, i) => {
        const type = s(file.type) ?? 'file';
        // a thousandth of a second apart, so they stay in the order they were sent
        out.push({ ...same, mid: i ? `${mid}#${i}` : mid, type, text: `[${type}]${text && !i ? ` ${text}` : ''}`, sentAt: new Date(ts + i), raw: { ...m, attachments: [file] } });
      });
    }
  }
  return out;
}

export const externalIdOfDm = (channel: string, contactId: string) => `meta:${channel}:${contactId}`;

/** The Online Lead somebody new becomes: unassigned, nobody messaged - the same as a WhatsApp sender. */
export function customerFromDm(m: Pick<DirectMessage, 'channel' | 'contactId' | 'sentAt'>, name: string | null, now: Date) {
  const label = m.channel === 'facebook' ? 'Facebook' : 'Instagram';
  return {
    name: name ?? `${label} contact ${m.contactId.slice(-4)}`,
    leadType: 'online',
    onlineChannel: m.channel,
    source: `${label} message`,
    status: 'active',
    primaryType: 'lead',
    ownerIds: [] as string[],
    ownerName: null,
    dataSource: 'meta_message',
    externalRecordId: externalIdOfDm(m.channel, m.contactId),
    importedAt: now,
    responseDueAt: intakeTarget(m.sentAt, now),
    originalCreatedAt: m.sentAt,
    dataScope: 'operational',
    reportEligible: true,
  };
}
