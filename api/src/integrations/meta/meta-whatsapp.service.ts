import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { markFirstContact } from '../../online-sale/first-contact';
import { AuditService } from '../../audit/audit.service';
import { buildIndex, phoneKeysOf } from '../zoho/zoho-import.rules';
import type { RequestUser } from '../../common/current-user.decorator';
import type { CreateTaskDto } from '../../task/dto/task.dto';
import { TaskService } from '../../task/task.service';
import { WA_MESSAGE_SOURCE } from '../../task-link/task-link.rules';
import { InboxIntakeService } from '../../inbox/inbox-intake.service';
import { OnlineArrival } from '../../online-sale/online-arrival';
import { MetaConnectionService } from './meta-connection.service';
import { customersWithNumbers, keepNumbersFor } from '../../customer-lead/customer-phones.store';
import { appSecretProof } from './meta.rules';
import {
  WaInbound, WaTemplate, canReply, customerFromWa, externalIdOfWa, nextStatus, parseWaWebhook, templateBody, templatesFrom, templateText,
} from './meta-whatsapp.rules';

/** A file bigger than this is not copied here: the server has little memory. WhatsApp still has it. */
const MAX_DOWNLOAD = 25 * 1024 * 1024;

/**
 * WhatsApp inbox (2026-11-26, Meta Ads Management Center phase 2).
 *
 * IN: a message to an ENABLED business number joins the customer whose phone it is, or the
 * customer this sender already became; a new sender becomes an unassigned Online Lead. Nobody is
 * told — the Online Lead pile and this inbox are where it is seen.
 *
 * OUT: a free-text reply inside WhatsApp's 24-hour window. This is the first thing in the Meta
 * Center that writes to Meta, so it is OFF until META_WA_REPLIES_ENABLED=true is set on the server
 * — which is meant to happen once the owner has chosen the number. The Unified Inbox (2026-12-08)
 * adds a file inside the same window, and one of the number's approved templates after it (Meta
 * charges for those). Both are behind the same switch.
 */
@Injectable()
export class MetaWhatsAppService {
  private readonly logger = new Logger(MetaWhatsAppService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly conn: MetaConnectionService,
    @Optional() private readonly tasks?: TaskService,
    @Optional() private readonly inbox?: InboxIntakeService,
    @Optional() private readonly arrival?: OnlineArrival,
  ) {}

  get repliesEnabled() { return process.env.META_WA_REPLIES_ENABLED === 'true'; }

  private async enabledNumbers(): Promise<Set<string>> {
    const rows = await this.prisma.metaAsset.findMany({ where: { kind: 'whatsapp_number', enabled: true, visible: true }, select: { metaId: true } }).catch(() => []);
    return new Set(rows.map((r) => r.metaId));
  }

  /** The webhook body (signature already checked by the controller). */
  async fromWebhook(body: unknown) {
    if (process.env.META_LEADS_DISABLED === 'true') return { messages: 0, statuses: 0 };
    const { messages, statuses } = parseWaWebhook(body);
    const numbers = await this.enabledNumbers();
    let taken = 0;
    for (const m of messages) {
      if (!numbers.has(m.phoneNumberId)) continue;
      if (await this.ingest(m)) taken += 1;
    }
    for (const st of statuses) {
      const row = await this.prisma.waMessage.findUnique({ where: { wamid: st.wamid }, select: { status: true } });
      if (row) await this.prisma.waMessage.update({ where: { wamid: st.wamid }, data: { status: nextStatus(row.status, st.status) } });
    }
    return { messages: taken, statuses: statuses.length };
  }

  /** One inbound message. Unique wamid: a retried webhook is a no-op. */
  async ingest(m: WaInbound): Promise<boolean> {
    if (await this.prisma.waMessage.findUnique({ where: { wamid: m.wamid }, select: { id: true } })) return false;
    const { id: customerLeadId, created } = await this.customerFor(m);
    // the sender's WhatsApp number, when it is not the customer's Telephone or Mobile (a seller changed
    // it, or the chat joined the customer another way): one of their further numbers (#11, 2026-12-15).
    // A new lead has it as its Telephone already. Idempotent, and never stops the message.
    if (!created) {
      await keepNumbersFor(this.prisma, customerLeadId, [{ number: `+${m.waId}`, kind: 'whatsapp' }], 'whatsapp', {
        onError: (e) => this.logger.warn(`WhatsApp: number not kept on ${customerLeadId}: ${(e as Error)?.message ?? e}`),
      });
    }
    let saved: { id: string };
    try {
      saved = await this.prisma.waMessage.create({
        data: {
          wamid: m.wamid, phoneNumberId: m.phoneNumberId, waId: m.waId, direction: 'in', type: m.type, text: m.text,
          sentAt: m.sentAt, customerLeadId, raw: m.raw as never,
        },
      });
    } catch {
      return false; // the same message arrived twice at once
    }
    await this.inbox?.whatsapp({ ...m, direction: 'in', customerLeadId, name: m.profileName }, saved.id);
    // a new online lead, its first message saved: the online-lead rules may give it a seller (2026-12-10)
    if (created) void this.arrival?.arrived([customerLeadId]);
    return true;
  }

  /**
   * Who this sender is: the customer they became before (external id), else the ONE customer with
   * their phone, else a new Online Lead. Several customers on one phone → a new lead rather than a
   * guess; the inbox shows it and a person decides. "Their phone" is the customer's Telephone, Mobile
   * or one of their further numbers (`customer_phones`, #11).
   */
  private async customerFor(m: WaInbound): Promise<{ id: string; created: boolean }> {
    const known = await this.prisma.customerLead.findFirst({ where: { externalRecordId: externalIdOfWa(m.waId) }, select: { id: true } });
    if (known) return { id: known.id, created: false };
    const earlier = await this.prisma.waMessage.findFirst({ where: { waId: m.waId, customerLeadId: { not: null } }, select: { customerLeadId: true } });
    if (earlier?.customerLeadId) return { id: earlier.customerLeadId, created: false };
    const keys = phoneKeysOf([`+${m.waId}`]);
    const rows = await this.prisma.customerLead.findMany({ select: { id: true, phone: true, mobile: true } });
    const stored = await customersWithNumbers(this.prisma, keys, { take: 10 }, (e) => this.logger.warn(`WhatsApp: further numbers not read: ${(e as Error)?.message ?? e}`));
    const idx = buildIndex(rows, stored);
    const hits = new Set<string>();
    for (const k of keys) for (const id of idx.byPhone.get(k) ?? []) hits.add(id);
    if (hits.size === 1) return { id: [...hits][0], created: false };
    const created = await this.prisma.customerLead.create({ data: customerFromWa(m, new Date()) as never, select: { id: true } });
    await this.prisma.customerRecord.create({
      data: { customerLeadId: created.id, kind: 'attribution', data: { source: 'meta', platform: 'whatsapp', waId: m.waId, possibleDuplicates: [...hits] } as never },
    });
    return { id: created.id, created: true };
  }

  /** Conversations, newest first: one per sender, with whether a reply is still allowed. */
  async conversations() {
    const rows = await this.prisma.waMessage.findMany({ orderBy: { sentAt: 'desc' }, take: 2000 });
    const by = new Map<string, typeof rows>();
    for (const r of rows) by.set(r.waId, [...(by.get(r.waId) ?? []), r]);
    const ids = [...new Set(rows.map((r) => r.customerLeadId).filter((x): x is string => !!x))];
    const customers = ids.length ? await this.prisma.customerLead.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, ownerIds: true } }) : [];
    const cust = new Map(customers.map((c) => [c.id, c]));
    return {
      repliesEnabled: this.repliesEnabled,
      conversations: [...by.entries()].map(([waId, msgs]) => {
        const lastIn = msgs.find((x) => x.direction === 'in');
        const c = msgs.find((x) => x.customerLeadId)?.customerLeadId ?? null;
        return {
          waId, phoneNumberId: msgs[0].phoneNumberId,
          customer: c ? { id: c, name: cust.get(c)?.name ?? null, assigned: !!cust.get(c)?.ownerIds.length } : null,
          lastAt: msgs[0].sentAt, lastText: msgs[0].text, lastDirection: msgs[0].direction,
          canReply: canReply(lastIn?.sentAt ?? null), messages: msgs.length,
        };
      }),
    };
  }

  /** Make a customer's message into a task; it is about the customer the message belongs to. */
  async makeTask(user: RequestUser, messageId: string, dto: CreateTaskDto) {
    if (!this.tasks) throw new BadRequestException('Tasks are not available');
    const m = await this.prisma.waMessage.findUnique({ where: { id: messageId }, select: { id: true, customerLeadId: true } });
    if (!m) throw new NotFoundException('Message not found');
    return this.tasks.createFromMessage(user, dto, { sourceType: WA_MESSAGE_SOURCE, sourceId: m.id, customerLeadId: m.customerLeadId });
  }

  async thread(waId: string, viewer?: { id: string }) {
    if (!/^\d+$/.test(waId)) throw new BadRequestException('Not a WhatsApp id');
    const msgs = await this.prisma.waMessage.findMany({ where: { waId }, orderBy: { sentAt: 'asc' }, take: 500 });
    const lastIn = [...msgs].reverse().find((x) => x.direction === 'in');
    const made = viewer ? await this.tasks?.tasksOfMessages(viewer, WA_MESSAGE_SOURCE, msgs.map((x) => x.id)) : undefined;
    return {
      waId, repliesEnabled: this.repliesEnabled, canReply: canReply(lastIn?.sentAt ?? null),
      messages: msgs.map((x) => ({ id: x.id, direction: x.direction, type: x.type, text: x.text, sentAt: x.sentAt, status: x.status, task: made?.get(x.id) ?? null })),
    };
  }

  /**
   * A free-text reply inside the 24-hour window. Off unless META_WA_REPLIES_ENABLED=true. The Unified
   * Inbox names the number the chat is on; without one, it is the number they last wrote to.
   */
  async reply(userId: string, waId: string, text: unknown, phoneNumberId?: string) {
    this.assertRepliesOn();
    const body = typeof text === 'string' ? text.trim() : '';
    const to = await this.recipient(waId, phoneNumberId, () => {
      if (!body) throw new BadRequestException('The reply is empty');
      if (body.length > 4096) throw new BadRequestException('A WhatsApp message holds at most 4096 characters');
    });
    this.assertWindow(to.lastIn.sentAt);
    const token = await this.sendingToken(to.phoneNumberId);
    const wamid = await this.post(token, to.phoneNumberId, { to: waId, type: 'text', text: { body, preview_url: false } });
    await this.keep(userId, { wamid, waId, ...to, type: 'text', text: body });
    return { ok: true, wamid };
  }

  private assertRepliesOn() {
    if (!this.repliesEnabled) throw new ForbiddenException('Replies are switched off until the WhatsApp number is chosen (META_WA_REPLIES_ENABLED).');
  }

  private assertWindow(lastIn: Date) {
    if (!canReply(lastIn)) throw new BadRequestException('More than 24 hours since their last message — WhatsApp allows only an approved template now.');
  }

  /** The person a message goes to: somebody who has written to us, and the number they wrote to. */
  private async recipient(waId: string, phoneNumberId?: string, check?: () => void) {
    if (!/^\d+$/.test(waId)) throw new BadRequestException('Not a WhatsApp id');
    check?.();
    const lastIn = await this.prisma.waMessage.findFirst({ where: { waId, direction: 'in', ...(phoneNumberId ? { phoneNumberId } : {}) }, orderBy: { sentAt: 'desc' } });
    if (!lastIn) throw new BadRequestException('This person has not written to us');
    return { lastIn, phoneNumberId: lastIn.phoneNumberId, customerLeadId: lastIn.customerLeadId };
  }

  private async sendingToken(phoneNumberId: string): Promise<string> {
    if (!(await this.enabledNumbers()).has(phoneNumberId)) throw new BadRequestException('That business number is not enabled');
    const token = await this.conn.systemToken();
    if (!token) throw new ServiceUnavailableException('Meta is not connected');
    return token;
  }

  private url(token: string, path: string): string {
    const q = new URLSearchParams();
    const proof = appSecretProof(token, process.env.META_APP_SECRET);
    if (proof) q.set('appsecret_proof', proof);
    return `https://graph.facebook.com/${this.conn.version}/${path}${q.toString() ? `?${q}` : ''}`;
  }

  /** One message to WhatsApp. Returns its id, or says in WhatsApp's own words why it was not sent. */
  private async post(token: string, phoneNumberId: string, message: Record<string, unknown>): Promise<string> {
    const res = await fetch(this.url(token, `${phoneNumberId}/messages`), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', ...message }),
      signal: AbortSignal.timeout(30_000),
    });
    const out = (await res.json().catch(() => null)) as { messages?: { id?: string }[]; error?: { code?: number; message?: string } } | null;
    const wamid = out?.messages?.[0]?.id;
    if (!res.ok || !wamid) this.refuse(out?.error?.code ?? res.status, out?.error?.message);
    return wamid as string;
  }

  private refuse(code: number, message?: string): never {
    const why = `${code} ${message ?? 'not sent'}`;
    this.logger.warn(`WhatsApp reply not sent: ${why}`);
    throw new BadRequestException(`WhatsApp did not send it: ${why}`);
  }

  /**
   * What was sent, kept with the customer's other messages. It has gone out, so a problem keeping it is
   * logged and never reported as "not sent": the person would send it, and pay for a template, twice.
   */
  private async keep(userId: string, m: { wamid: string; waId: string; phoneNumberId: string; customerLeadId: string | null; type: string; text: string; raw?: unknown }) {
    const sentAt = new Date();
    const lost = (e: unknown) => { this.logger.error(`Sent on WhatsApp (${m.wamid}) but not kept: ${(e as Error).message}`); return null; };
    const write = () => this.prisma.waMessage.create({
      data: {
        wamid: m.wamid, phoneNumberId: m.phoneNumberId, waId: m.waId, direction: 'out', type: m.type, text: m.text, sentAt,
        status: 'sent', customerLeadId: m.customerLeadId, sentById: userId, ...(m.raw ? { raw: m.raw as never } : {}),
      },
    });
    const row = await write().catch(() => write()).catch(lost);
    // a reply is an answer: Online Sale's 1-hour target stops here too (review, 2026-11-27)
    await markFirstContact(this.prisma, m.customerLeadId).catch(lost);
    this.audit.log(userId, 'create', 'wa_message', m.wamid, { waId: m.waId, length: m.text.length });
    await this.inbox?.whatsapp({ phoneNumberId: m.phoneNumberId, waId: m.waId, direction: 'out', text: m.text, sentAt, customerLeadId: m.customerLeadId });
    return row;
  }

  /** A photo, a document or a voice note inside the 24-hour window: handed to WhatsApp first, then sent. */
  async sendFile(userId: string, waId: string, phoneNumberId: string, file: { kind: 'image' | 'audio' | 'document'; buffer: Buffer; mime: string; name: string }, caption: string) {
    this.assertRepliesOn();
    const to = await this.recipient(waId, phoneNumberId);
    this.assertWindow(to.lastIn.sentAt);
    const token = await this.sendingToken(to.phoneNumberId);
    const form = new FormData();
    form.set('messaging_product', 'whatsapp');
    form.set('type', file.mime);
    form.set('file', new Blob([new Uint8Array(file.buffer)], { type: file.mime }), file.name);
    const up = await fetch(this.url(token, `${to.phoneNumberId}/media`), { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form, signal: AbortSignal.timeout(60_000) });
    const media = (await up.json().catch(() => null)) as { id?: string; error?: { code?: number; message?: string } } | null;
    if (!up.ok || !media?.id) this.refuse(media?.error?.code ?? up.status, media?.error?.message);
    const part = { id: media!.id, ...(caption && file.kind !== 'audio' ? { caption } : {}), ...(file.kind === 'document' ? { filename: file.name } : {}) };
    const wamid = await this.post(token, to.phoneNumberId, { to: waId, type: file.kind, [file.kind]: part });
    const text = `[${file.kind}]${file.kind === 'document' ? ` ${file.name}` : ''}${part.caption ? ` ${part.caption}` : ''}`;
    return this.keep(userId, { wamid, waId, ...to, type: file.kind, text, raw: { [file.kind]: part } });
  }

  /** The number's approved templates that need only words filled in, from Meta. */
  async templates(phoneNumberId: string): Promise<WaTemplate[]> {
    const number = await this.prisma.metaAsset.findFirst({ where: { kind: 'whatsapp_number', metaId: phoneNumberId, enabled: true, visible: true }, select: { parentId: true } });
    if (!number?.parentId) throw new BadRequestException('That business number is not enabled');
    const token = await this.conn.systemToken();
    if (!token) throw new ServiceUnavailableException('Meta is not connected');
    const r = await this.conn.readAll(token, `/${number.parentId}/message_templates`, { fields: 'name,language,status,category,components', limit: '100' });
    if (!r.ok) throw new BadRequestException(`Meta did not list the templates: ${r.error.message}`);
    return templatesFrom(r.rows);
  }

  /** An approved template, the only thing WhatsApp takes after 24 hours. Meta charges for it. */
  async sendTemplate(userId: string, waId: string, phoneNumberId: string, choice: { name?: unknown; language?: unknown; values?: unknown }) {
    this.assertRepliesOn();
    const to = await this.recipient(waId, phoneNumberId);
    const token = await this.sendingToken(to.phoneNumberId);
    const template = (await this.templates(to.phoneNumberId)).find((t) => t.name === choice.name && t.language === choice.language);
    if (!template) throw new BadRequestException('That template is not approved for this number');
    const values = Array.isArray(choice.values) ? choice.values.map((v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')) : [];
    if (values.length !== template.fields.length || values.some((v) => !v)) throw new BadRequestException('Fill in every blank of the template');
    const wamid = await this.post(token, to.phoneNumberId, { to: waId, type: 'template', template: templateBody(template, values) });
    return this.keep(userId, { wamid, waId, ...to, type: 'template', text: templateText(template, values), raw: { template: { name: template.name, language: template.language } } });
  }

  /** The bytes of a file they sent. Meta keeps it about a month and gives its address only to us. */
  async download(mediaId: string): Promise<{ buffer: Buffer; mime: string } | null> {
    if (!/^\d+$/.test(mediaId)) return null;
    const token = await this.conn.systemToken();
    if (!token) return null;
    const r = await this.conn.read(token, `/${mediaId}`);
    if (!r.ok || Number(r.body.file_size) > MAX_DOWNLOAD) return null;
    const address = typeof r.body.url === 'string' ? r.body.url : null;
    if (!address || !/^https:\/\/([a-z0-9-]+\.)*(fbsbx|facebook|fbcdn)\.(com|net)\//.test(address)) return null;
    const res = await fetch(address, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60_000) });
    if (!res.ok) return null;
    return { buffer: Buffer.from(await res.arrayBuffer()), mime: (typeof r.body.mime_type === 'string' ? r.body.mime_type : res.headers.get('content-type')) ?? 'application/octet-stream' };
  }
}
