import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { markFirstContact } from '../../online-sale/first-contact';
import { AuditService } from '../../audit/audit.service';
import { buildIndex, phoneKeysOf } from '../zoho/zoho-import.rules';
import type { RequestUser } from '../../common/current-user.decorator';
import type { CreateTaskDto } from '../../task/dto/task.dto';
import { TaskService } from '../../task/task.service';
import { WA_MESSAGE_SOURCE } from '../../task-link/task-link.rules';
import { MetaConnectionService } from './meta-connection.service';
import { appSecretProof } from './meta.rules';
import { WaInbound, canReply, customerFromWa, externalIdOfWa, nextStatus, parseWaWebhook } from './meta-whatsapp.rules';

/**
 * WhatsApp inbox (2026-11-26, Meta Ads Management Center phase 2).
 *
 * IN: a message to an ENABLED business number joins the customer whose phone it is, or the
 * customer this sender already became; a new sender becomes an unassigned Online Lead. Nobody is
 * told — the Online Lead pile and this inbox are where it is seen.
 *
 * OUT: a free-text reply inside WhatsApp's 24-hour window. This is the first thing in the Meta
 * Center that writes to Meta, so it is OFF until META_WA_REPLIES_ENABLED=true is set on the server
 * — which is meant to happen once the owner has chosen the number. Template messages (outside 24
 * hours, billed by Meta) are not built.
 */
@Injectable()
export class MetaWhatsAppService {
  private readonly logger = new Logger(MetaWhatsAppService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly conn: MetaConnectionService,
    @Optional() private readonly tasks?: TaskService,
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
    const customerLeadId = await this.customerFor(m);
    try {
      await this.prisma.waMessage.create({
        data: {
          wamid: m.wamid, phoneNumberId: m.phoneNumberId, waId: m.waId, direction: 'in', type: m.type, text: m.text,
          sentAt: m.sentAt, customerLeadId, raw: m.raw as never,
        },
      });
      return true;
    } catch {
      return false; // the same message arrived twice at once
    }
  }

  /**
   * Who this sender is: the customer they became before (external id), else the ONE customer with
   * their phone, else a new Online Lead. Several customers on one phone → a new lead rather than a
   * guess; the inbox shows it and a person decides.
   */
  private async customerFor(m: WaInbound): Promise<string> {
    const known = await this.prisma.customerLead.findFirst({ where: { externalRecordId: externalIdOfWa(m.waId) }, select: { id: true } });
    if (known) return known.id;
    const earlier = await this.prisma.waMessage.findFirst({ where: { waId: m.waId, customerLeadId: { not: null } }, select: { customerLeadId: true } });
    if (earlier?.customerLeadId) return earlier.customerLeadId;
    const keys = phoneKeysOf([`+${m.waId}`]);
    const rows = await this.prisma.customerLead.findMany({ select: { id: true, phone: true, mobile: true } });
    const idx = buildIndex(rows);
    const hits = new Set<string>();
    for (const k of keys) for (const id of idx.byPhone.get(k) ?? []) hits.add(id);
    if (hits.size === 1) return [...hits][0];
    const created = await this.prisma.customerLead.create({ data: customerFromWa(m, new Date()) as never, select: { id: true } });
    await this.prisma.customerRecord.create({
      data: { customerLeadId: created.id, kind: 'attribution', data: { source: 'meta', platform: 'whatsapp', waId: m.waId, possibleDuplicates: [...hits] } as never },
    });
    return created.id;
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

  /** A free-text reply inside the 24-hour window. Off unless META_WA_REPLIES_ENABLED=true. */
  async reply(userId: string, waId: string, text: unknown) {
    if (!this.repliesEnabled) throw new ForbiddenException('Replies are switched off until the WhatsApp number is chosen (META_WA_REPLIES_ENABLED).');
    if (!/^\d+$/.test(waId)) throw new BadRequestException('Not a WhatsApp id');
    const body = typeof text === 'string' ? text.trim() : '';
    if (!body) throw new BadRequestException('The reply is empty');
    if (body.length > 4096) throw new BadRequestException('A WhatsApp message holds at most 4096 characters');
    const lastIn = await this.prisma.waMessage.findFirst({ where: { waId, direction: 'in' }, orderBy: { sentAt: 'desc' } });
    if (!lastIn) throw new BadRequestException('This person has not written to us');
    if (!canReply(lastIn.sentAt)) throw new BadRequestException('More than 24 hours since their last message — WhatsApp allows only an approved template now.');
    if (!(await this.enabledNumbers()).has(lastIn.phoneNumberId)) throw new BadRequestException('That business number is not enabled');
    const token = await this.conn.systemToken();
    if (!token) throw new ServiceUnavailableException('Meta is not connected');

    const q = new URLSearchParams();
    const proof = appSecretProof(token, process.env.META_APP_SECRET);
    if (proof) q.set('appsecret_proof', proof);
    const res = await fetch(`https://graph.facebook.com/${this.conn.version}/${lastIn.phoneNumberId}/messages${q.toString() ? `?${q}` : ''}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: waId, type: 'text', text: { body, preview_url: false } }),
      signal: AbortSignal.timeout(30_000),
    });
    const out = (await res.json().catch(() => null)) as { messages?: { id?: string }[]; error?: { code?: number; message?: string } } | null;
    const wamid = out?.messages?.[0]?.id;
    if (!res.ok || !wamid) {
      const why = `${out?.error?.code ?? res.status} ${out?.error?.message ?? 'not sent'}`;
      this.logger.warn(`WhatsApp reply not sent: ${why}`);
      throw new BadRequestException(`WhatsApp did not send it: ${why}`);
    }
    await this.prisma.waMessage.create({
      data: {
        wamid, phoneNumberId: lastIn.phoneNumberId, waId, direction: 'out', type: 'text', text: body, sentAt: new Date(),
        status: 'sent', customerLeadId: lastIn.customerLeadId, sentById: userId,
      },
    });
    // a reply is an answer: Online Sale's 1-hour target stops here too (review, 2026-11-27)
    await markFirstContact(this.prisma, lastIn.customerLeadId);
    this.audit.log(userId, 'create', 'wa_message', wamid, { waId, length: body.length });
    return { ok: true, wamid };
  }
}
