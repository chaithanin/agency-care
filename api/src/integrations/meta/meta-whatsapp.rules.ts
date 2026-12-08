/**
 * WhatsApp into Agency Care (2026-11-26, Meta Ads Management Center phase 2). Pure functions.
 *
 * Meta sends a `whatsapp_business_account` webhook for every message a customer sends to our
 * number, and for every status change of a message we sent. Only numbers ENABLED on Settings ->
 * Meta are taken in (owner: the number is chosen later; it is built against Meta's test number).
 */
import { intakeTarget } from '../../online-sale/online-sale.rules';

export interface WaInbound {
  wamid: string; phoneNumberId: string; waId: string; profileName: string | null;
  type: string; text: string | null; sentAt: Date; raw: Record<string, unknown>;
}
export interface WaStatus { wamid: string; status: string; at: Date }

const s = (v: unknown) => (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : null);

/** What a message says, in words, for any type — a photo is "[image] its caption", never blank. */
export function textOf(m: Record<string, unknown>): string | null {
  const type = s(m.type) ?? 'unknown';
  const body = (k: string, f: string) => s((m[k] as Record<string, unknown> | undefined)?.[f]);
  if (type === 'text') return body('text', 'body');
  if (type === 'button') return body('button', 'text');
  if (type === 'interactive') {
    const i = m.interactive as Record<string, Record<string, unknown>> | undefined;
    return s(i?.button_reply?.title) ?? s(i?.list_reply?.title);
  }
  const caption = body(type, 'caption');
  if (type === 'location') return '[location]';
  return `[${type}]${caption ? ` ${caption}` : ''}`;
}

/** A webhook body → inbound messages and statuses. Anything else is ignored. */
export function parseWaWebhook(body: unknown): { messages: WaInbound[]; statuses: WaStatus[] } {
  const out = { messages: [] as WaInbound[], statuses: [] as WaStatus[] };
  const b = body as { object?: string; entry?: { changes?: { field?: string; value?: Record<string, unknown> }[] }[] } | null;
  if (b?.object !== 'whatsapp_business_account' || !Array.isArray(b.entry)) return out;
  for (const e of b.entry) {
    for (const c of e?.changes ?? []) {
      if (c?.field !== 'messages' || !c.value) continue;
      const phoneNumberId = s((c.value.metadata as Record<string, unknown> | undefined)?.phone_number_id);
      if (!phoneNumberId) continue;
      const contacts = (c.value.contacts as { wa_id?: string; profile?: { name?: string } }[] | undefined) ?? [];
      for (const m of (c.value.messages as Record<string, unknown>[] | undefined) ?? []) {
        const wamid = s(m.id);
        const waId = s(m.from);
        const ts = Number(m.timestamp);
        if (!wamid || !waId || !/^\d+$/.test(waId) || !Number.isFinite(ts)) continue;
        out.messages.push({
          wamid, phoneNumberId, waId,
          profileName: s(contacts.find((x) => x.wa_id === waId)?.profile?.name),
          type: s(m.type) ?? 'unknown', text: textOf(m), sentAt: new Date(ts * 1000), raw: m,
        });
      }
      for (const st of (c.value.statuses as Record<string, unknown>[] | undefined) ?? []) {
        const wamid = s(st.id);
        const ts = Number(st.timestamp);
        if (wamid && s(st.status) && Number.isFinite(ts)) out.statuses.push({ wamid, status: s(st.status)!, at: new Date(ts * 1000) });
      }
    }
  }
  return out;
}

/** WhatsApp's own rule: a free-text reply is allowed only within 24 hours of the customer's last message. */
export const REPLY_WINDOW_MS = 24 * 3_600_000;
export function canReply(lastInbound: Date | null | undefined, now = Date.now()): boolean {
  return !!lastInbound && now - lastInbound.getTime() < REPLY_WINDOW_MS;
}

/** A status only moves forward: a late "delivered" must not overwrite "read". */
const RANK: Record<string, number> = { sent: 1, delivered: 2, read: 3, failed: 4 };
export function nextStatus(current: string | null | undefined, incoming: string): string {
  return (RANK[incoming] ?? 0) >= (RANK[current ?? ''] ?? 0) ? incoming : (current as string);
}

// ─── templates (Unified Inbox, 2026-12-08) ───────────────────────────────────────────────────

/** An approved message with blanks. `fields` names each blank: its number, or its own name. */
export interface WaTemplate { name: string; language: string; category: string; body: string; footer: string | null; fields: string[]; named: boolean }

const BLANK = /\{\{\s*([a-z0-9_]+)\s*\}\}/gi;

/**
 * The templates a person can fill in here: approved, with a body, and no blanks anywhere else. One
 * with a picture or a document at the top, or a link to complete, is left out: it needs more than words.
 */
export function templatesFrom(rows: Record<string, unknown>[]): WaTemplate[] {
  const out: WaTemplate[] = [];
  for (const r of rows) {
    const parts = Array.isArray(r.components) ? (r.components as Record<string, any>[]) : [];
    const part = (t: string) => parts.find((c) => String(c?.type).toUpperCase() === t);
    const body = s(part('BODY')?.text);
    const name = s(r.name);
    const language = s(r.language);
    const header = part('HEADER');
    const open = (v: unknown) => typeof v === 'string' && new RegExp(BLANK.source, 'i').test(v);
    if (r.status !== 'APPROVED' || !body || !name || !language) continue;
    if (header && (String(header.format).toUpperCase() !== 'TEXT' || open(header.text))) continue;
    if ((part('BUTTONS')?.buttons as Record<string, unknown>[] | undefined)?.some((b) => open(b.url) || String(b.type).toUpperCase() === 'COPY_CODE' || String(b.type).toUpperCase() === 'OTP')) continue;
    const fields = [...new Set([...body.matchAll(BLANK)].map((m) => m[1]))];
    const named = fields.some((f) => !/^\d+$/.test(f));
    out.push({ name, language, category: s(r.category) ?? '', body, footer: s(part('FOOTER')?.text), fields: named ? fields : fields.sort((a, b) => Number(a) - Number(b)), named });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.language.localeCompare(b.language));
}

export function templateText(t: WaTemplate, values: string[]): string {
  return t.body.replace(BLANK, (all, f: string) => values[t.fields.indexOf(f)] ?? all);
}

export function templateBody(t: WaTemplate, values: string[]) {
  return {
    name: t.name, language: { code: t.language },
    ...(t.fields.length ? { components: [{ type: 'body', parameters: t.fields.map((f, i) => ({ type: 'text', ...(t.named ? { parameter_name: f } : {}), text: values[i] })) }] } : {}),
  };
}

export const externalIdOfWa = (waId: string) => `meta:wa:${waId}`;

/** The Online Lead a new WhatsApp sender becomes: unassigned, no follow-up date, nobody messaged. */
export function customerFromWa(m: Pick<WaInbound, 'waId' | 'profileName' | 'sentAt'>, now: Date) {
  return {
    name: m.profileName ?? `+${m.waId}`,
    phone: `+${m.waId}`,
    leadType: 'online',
    onlineChannel: 'whatsapp',
    source: 'WhatsApp',
    status: 'active',
    primaryType: 'lead',
    ownerIds: [] as string[],
    ownerName: null,
    dataSource: 'meta_whatsapp',
    externalRecordId: externalIdOfWa(m.waId),
    importedAt: now,
    // Online Sale (2026-11-27): answer within 1 hour of the first message
    responseDueAt: intakeTarget(m.sentAt ? new Date(m.sentAt) : null, now),
    originalCreatedAt: m.sentAt,
    dataScope: 'operational',
    reportEligible: true,
  };
}
