import { BadRequestException, ForbiddenException, Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { InboxIntakeService } from '../../inbox/inbox-intake.service';
import { markFirstContact } from '../../online-sale/first-contact';
import { OnlineArrival } from '../../online-sale/online-arrival';
import { MetaConnectionService } from './meta-connection.service';
import { appSecretProof } from './meta.rules';
import { canReply } from './meta-whatsapp.rules';
import { DirectMessage, customerFromDm, externalIdOfDm, parseDirectMessages } from './meta-messaging.rules';

/**
 * Facebook and Instagram direct messages (2026-12-08, Unified Inbox).
 *
 * IN: a message to an ENABLED Page or Instagram account joins its chat; somebody new becomes an
 * unassigned Online Lead, as on WhatsApp. Meta sends these only once the token has `pages_messaging`
 * / `instagram_manage_messages` and the app's webhook is subscribed to messages.
 *
 * OUT: a text reply within 24 hours of their last message, which is Meta's limit here too. Like
 * WhatsApp replies it writes to Meta, so it is OFF until META_DM_REPLIES_ENABLED=true on the server.
 */
@Injectable()
export class MetaMessagingService {
  private readonly logger = new Logger(MetaMessagingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly conn: MetaConnectionService,
    @Optional() private readonly inbox?: InboxIntakeService,
    @Optional() private readonly arrival?: OnlineArrival,
  ) {}

  get repliesEnabled() { return process.env.META_DM_REPLIES_ENABLED === 'true'; }

  private async account(channel: 'facebook' | 'instagram', accountId: string) {
    return this.prisma.metaAsset.findFirst({ where: { kind: channel === 'facebook' ? 'page' : 'instagram', metaId: accountId, enabled: true, visible: true } });
  }

  /** The Page's own token; an Instagram account is spoken for by its Page. Never stored. */
  private async tokenFor(channel: 'facebook' | 'instagram', accountId: string): Promise<{ token: string; pageId: string } | null> {
    const asset = await this.account(channel, accountId);
    const pageId = channel === 'facebook' ? accountId : asset?.parentId;
    const sys = asset && pageId ? await this.conn.systemToken() : null;
    if (!sys || !pageId) return null;
    const r = await this.conn.read(sys, `/${pageId}`, { fields: 'access_token' });
    return { token: r.ok && typeof r.body.access_token === 'string' ? r.body.access_token : sys, pageId };
  }

  /** The webhook body (signature already checked by the controller). */
  async fromWebhook(body: unknown) {
    if (process.env.META_LEADS_DISABLED === 'true' || !this.inbox) return { messages: 0 };
    let taken = 0;
    for (const m of parseDirectMessages(body)) {
      if (!(await this.account(m.channel, m.accountId))) continue;
      if (await this.ingest(m)) taken += 1;
    }
    return { messages: taken };
  }

  async ingest(m: DirectMessage): Promise<boolean> {
    const externalId = `${m.channel}:${m.mid}`;
    if (await this.prisma.inboxMessage.findUnique({ where: { externalId }, select: { id: true } })) return false;
    const chat = await this.prisma.inboxConversation.findUnique({
      where: { channel_accountId_contactId: { channel: m.channel, accountId: m.accountId, contactId: m.contactId } }, select: { name: true, customerLeadId: true },
    });
    let contact = {};
    let made: string | null = null;
    if (!chat?.customerLeadId) {
      const name = chat?.name ?? (await this.nameOf(m));
      // only somebody who wrote to us becomes a lead; an answer sent from Meta's own inbox does not make one
      const customer = m.direction === 'in' ? await this.customerFor(m, name) : null;
      if (customer?.created) made = customer.id;
      contact = customer ? { name, customerLeadId: customer.id, contactType: 'customer' } : { name };
    }
    const saved = await this.inbox!.record({ ...m, externalId, contact });
    // an answer is an answer wherever it was typed: the 1-hour target stops here too
    if (saved && m.direction === 'out') await markFirstContact(this.prisma, chat?.customerLeadId, m.sentAt);
    // a new online lead, its first message in its chat: the online-lead rules may give it a seller (2026-12-10)
    if (made) void this.arrival?.arrived([made]);
    return !!saved;
  }

  /** Meta gives a name only to whoever holds the Page's token; without it the chat has no name yet. */
  private async nameOf(m: DirectMessage): Promise<string | null> {
    const t = await this.tokenFor(m.channel, m.accountId);
    if (!t) return null;
    const r = await this.conn.read(t.token, `/${m.contactId}`, { fields: m.channel === 'facebook' ? 'first_name,last_name' : 'name,username' });
    if (!r.ok) return null;
    const v = (k: string) => (typeof r.body[k] === 'string' ? (r.body[k] as string).trim() : '');
    return m.channel === 'facebook' ? `${v('first_name')} ${v('last_name')}`.trim() || null : v('name') || (v('username') ? `@${v('username')}` : null);
  }

  /**
   * One person at a time: somebody new who sends two messages in a second, or whose first message Meta
   * delivers twice, would otherwise become two leads, and the spare one would be chased by the reminders.
   */
  private async customerFor(m: DirectMessage, name: string | null): Promise<{ id: string; created: boolean }> {
    const externalRecordId = externalIdOfDm(m.channel, m.contactId);
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${externalRecordId}))`;
      const known = await tx.customerLead.findFirst({ where: { externalRecordId }, select: { id: true } });
      if (known) return { id: known.id, created: false };
      const created = await tx.customerLead.create({ data: customerFromDm(m, name, new Date()) as never, select: { id: true } });
      await tx.customerRecord.create({
        data: { customerLeadId: created.id, kind: 'attribution', data: { source: 'meta', platform: m.channel, accountId: m.accountId, contactId: m.contactId } as never },
      });
      return { id: created.id, created: true };
    });
  }

  /** Send a text. The caller keeps the message; this returns Meta's id for it. */
  async reply(chat: { channel: 'facebook' | 'instagram'; accountId: string; contactId: string; lastInAt: Date | null }, body: string): Promise<{ externalId: string }> {
    const label = chat.channel === 'facebook' ? 'Facebook' : 'Instagram';
    if (!this.repliesEnabled) throw new ForbiddenException(`${label} replies are switched off on the server (META_DM_REPLIES_ENABLED).`);
    if (body.length > 1000) throw new BadRequestException(`A ${label} message holds at most 1,000 characters`);
    if (!canReply(chat.lastInAt)) throw new BadRequestException(`More than 24 hours since their last message. ${label} allows a reply only within 24 hours.`);
    const t = await this.tokenFor(chat.channel, chat.accountId);
    if (!t) throw new ServiceUnavailableException(`That ${label} account is not connected`);
    const q = new URLSearchParams();
    const proof = appSecretProof(t.token, process.env.META_APP_SECRET);
    if (proof) q.set('appsecret_proof', proof);
    const res = await fetch(`https://graph.facebook.com/${this.conn.version}/${t.pageId}/messages${q.toString() ? `?${q}` : ''}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${t.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipient: { id: chat.contactId }, messaging_type: 'RESPONSE', message: { text: body } }),
      signal: AbortSignal.timeout(30_000),
    });
    const out = (await res.json().catch(() => null)) as { message_id?: string; error?: { code?: number; message?: string } } | null;
    if (!res.ok || !out?.message_id) {
      const why = `${out?.error?.code ?? res.status} ${out?.error?.message ?? 'not sent'}`;
      this.logger.warn(`${label} reply not sent: ${why}`);
      throw new BadRequestException(`${label} did not send it: ${why}`);
    }
    return { externalId: `${chat.channel}:${out.message_id}` };
  }
}
