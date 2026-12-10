import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { LineService } from '../notification/line.service';
import { LineAccountService } from '../line-account/line-account.service';
import { LineSource, isMainLine, joinedText, lineChatOf, lineExternalId } from '../line-account/line-account.rules';
import { ChatMessage, InboxChannel, LINE_ACCOUNT, chatSteps, clip, isLineBotCommand, lineTextOf, staleWhere } from './inbox.rules';

export interface Incoming {
  channel: InboxChannel; accountId: string; contactId: string;
  externalId: string; direction: 'in' | 'out'; type: string; text: string | null; sentAt: Date;
  raw?: unknown; status?: string | null; sentById?: string | null; contact?: Contact;
  /** A LINE group: the member who wrote it, and what LINE called them then. */
  senderId?: string | null; senderName?: string | null;
}
/** Who is on the other side. A field left out keeps what the chat already says. */
export interface Contact {
  name?: string | null; pictureUrl?: string | null; contactType?: string;
  customerLeadId?: string | null; agencyId?: string | null; employeeId?: string | null;
  /** LINE: a group or a chat room rather than one person */
  groupKind?: 'group' | 'room';
}
export interface WhatsAppLine {
  phoneNumberId: string; waId: string; direction: string; text: string | null; sentAt: Date; customerLeadId: string | null; name?: string | null;
}
interface LineMessageEvent { type?: string; timestamp?: number; source?: LineSource; message?: { id?: string; type?: string; text?: string; fileName?: string; title?: string; address?: string } }

/** A message has come in or gone out and is stored. Used to keep its file before the channel drops it. */
type StoredListener = (messageId: string) => void;

/**
 * Where every channel hands its messages to the Unified Inbox. It needs only the database, so the
 * Meta and LINE webhooks can both use it without depending on the Inbox's own pages.
 *
 * A failure here never reaches the webhook's other work: a WhatsApp message is already saved, and the
 * LINE bot still answers.
 */
@Injectable()
export class InboxIntakeService {
  private readonly logger = new Logger(InboxIntakeService.name);
  private readonly listeners: StoredListener[] = [];
  private caughtUpAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly realtime?: RealtimeGateway,
    @Optional() private readonly line?: LineService,
    @Optional() private readonly lineAccounts?: LineAccountService,
  ) {}

  onStored(fn: StoredListener) { this.listeners.push(fn); }
  private stored(messageId: string) { for (const fn of this.listeners) { try { fn(messageId); } catch { /* keeping a file is best effort */ } } }

  /** Only that something changed, and in which chat. Never what was said: every open page hears it. */
  changed(conversationId?: string) { this.realtime?.emitChange('inbox', conversationId ? { conversationId } : undefined); }

  /** The chat of this contact on this account, made when it is their first message. */
  private async chatOf(key: { channel: InboxChannel; accountId: string; contactId: string }, first: { direction: string; text: string | null; sentAt: Date }, contact: Contact = {}) {
    const where = { channel_accountId_contactId: key };
    const found = await this.prisma.inboxConversation.findUnique({ where });
    if (found) return found;
    const customer = { contactType: contact.contactType ?? (contact.customerLeadId ? 'customer' : 'unknown') };
    try {
      return await this.prisma.inboxConversation.create({
        data: {
          ...key, ...contact, ...customer, lastAt: first.sentAt, lastText: clip(first.text), lastDirection: first.direction,
          lastInAt: first.direction === 'in' ? first.sentAt : null,
        },
      });
    } catch (e) {
      // two first messages at once: the other one made it
      const again = await this.prisma.inboxConversation.findUnique({ where });
      if (again) return again;
      throw e;
    }
  }

  /** What the chat says about the person, brought up to date. Returns only what really changed. */
  private static newer(chat: Record<string, unknown>, contact: Contact = {}) {
    return Object.fromEntries(Object.entries(contact).filter(([k, v]) => v !== undefined && v !== null && chat[k] !== v));
  }

  /** What a message does to its chat. `live`: it has just reached us, so nobody has seen it yet. */
  private async follow(chat: { id: string }, m: ChatMessage, live: boolean, contact?: Contact) {
    const who = InboxIntakeService.newer(chat as Record<string, unknown>, contact);
    if (Object.keys(who).length) await this.prisma.inboxConversation.update({ where: { id: chat.id }, data: who });
    for (const s of chatSteps(m, live)) await this.prisma.inboxConversation.updateMany({ where: { AND: [{ id: chat.id }, s.where] }, data: s.data });
  }

  /** A Facebook, Instagram or LINE message. False when it was already here (a webhook sent twice). */
  async record(m: Incoming): Promise<{ conversationId: string; messageId: string } | false> {
    if (await this.prisma.inboxMessage.findUnique({ where: { externalId: m.externalId }, select: { id: true } })) return false;
    const chat = await this.chatOf({ channel: m.channel, accountId: m.accountId, contactId: m.contactId }, m, m.contact);
    let row: { id: string };
    try {
      row = await this.prisma.inboxMessage.create({
        data: {
          conversationId: chat.id, externalId: m.externalId, direction: m.direction, type: m.type, text: m.text, sentAt: m.sentAt,
          status: m.status ?? null, sentById: m.sentById ?? null, raw: (m.raw ?? undefined) as never,
          ...(m.senderId || m.senderName ? { senderId: m.senderId ?? null, senderName: m.senderName ?? null } : {}),
        },
        select: { id: true },
      });
    } catch (e) {
      if ((e as { code?: string })?.code === 'P2002') return false;
      throw e;
    }
    await this.follow(chat, m, true, m.contact);
    this.stored(row.id);
    this.changed(chat.id);
    return { conversationId: chat.id, messageId: row.id };
  }

  /** A WhatsApp message, in or out. It is kept in wa_messages; only its chat is brought up to date here. */
  async whatsapp(m: WhatsAppLine, messageId?: string): Promise<void> {
    try {
      const contact: Contact = { customerLeadId: m.customerLeadId, name: m.name, ...(m.customerLeadId ? { contactType: 'customer' } : {}) };
      const line = { direction: m.direction === 'out' ? 'out' as const : 'in' as const, text: m.text, sentAt: m.sentAt };
      const chat = await this.chatOf({ channel: 'whatsapp', accountId: m.phoneNumberId, contactId: m.waId }, line, contact);
      await this.follow(chat, line, true, contact);
      // our answer can be the first this page hears of somebody: the 24 hours still run from THEIR last message
      if (line.direction === 'out' && !chat.lastInAt) {
        const theirs = await this.prisma.waMessage.findFirst({ where: { phoneNumberId: m.phoneNumberId, waId: m.waId, direction: 'in' }, orderBy: { sentAt: 'desc' }, select: { sentAt: true } });
        if (theirs) await this.prisma.inboxConversation.updateMany({ where: { id: chat.id, lastInAt: null }, data: { lastInAt: theirs.sentAt } });
      }
      if (messageId) this.stored(messageId);
      this.changed(chat.id);
    } catch (e) {
      this.logger.warn(`WhatsApp chat not updated: ${(e as Error).message}`);
    }
  }

  /**
   * A message somebody wrote to our main LINE account, in their own chat with it. Commands to the bot
   * and link codes are not conversation and are not kept, and neither is anything said in a group or
   * chat room the main account is in (owner, 2026-12-10).
   * `answeredByUs` says a colleague wrote to this person in the last day, so the bot does not talk over them.
   */
  async lineMessage(event: LineMessageEvent): Promise<{ answeredByUs: boolean }> {
    const none = { answeredByUs: false };
    const lineUserId = event.source?.userId;
    const msg = event.message;
    if (event.source?.type !== 'user' || !lineUserId || !msg?.id) return none;
    if (msg.type === 'text' && isLineBotCommand(msg.text ?? '')) return none;
    try {
      await this.record({
        channel: 'line', accountId: LINE_ACCOUNT, contactId: lineUserId, externalId: `line:${msg.id}`, direction: 'in',
        type: msg.type ?? 'text', text: lineTextOf(msg), sentAt: new Date(event.timestamp ?? Date.now()), raw: msg, contact: await this.lineContact(lineUserId),
      });
      // asked for a message LINE delivers a second time too: the bot would otherwise answer that one
      const chat = await this.prisma.inboxConversation.findUnique({ where: { channel_accountId_contactId: { channel: 'line', accountId: LINE_ACCOUNT, contactId: lineUserId } }, select: { id: true } });
      const ours = chat && await this.prisma.inboxMessage.findFirst({
        where: { conversationId: chat.id, direction: 'out', sentAt: { gte: new Date(Date.now() - 86_400_000) } }, select: { id: true },
      });
      return { answeredByUs: !!ours };
    } catch (e) {
      this.logger.warn(`LINE message not kept: ${(e as Error).message}`);
      return none;
    }
  }

  /**
   * What LINE tells a connected account (2026-12-10): what people write to it, and what is said in a
   * group or chat room it is in. Nothing here answers, and nothing of a connected account goes near the
   * main bot, its binding or LINE Contacts.
   *
   * Never the main account: its people come through lineMessage, and its groups and chat rooms are not
   * kept in the Inbox at all (owner, 2026-12-10: "do NOT store messages from groups or chat rooms of the
   * MAIN staff bot").
   */
  async lineEvent(accountId: string, event: LineMessageEvent): Promise<void> {
    if (isMainLine(accountId)) return;
    const chat = lineChatOf(event.source);
    if (!chat) return;
    const at = new Date(event.timestamp ?? Date.now());
    try {
      if (chat.kind !== 'user') {
        if (event.type === 'join') await this.joined(accountId, chat, at);
        else if (event.type === 'leave') await this.left(accountId, chat, at);
        else if (event.type === 'message') await this.groupMessage(accountId, chat, event, at);
        return;
      }
      if (event.type !== 'message' || !event.message?.id) return;
      const msg = event.message;
      await this.record({
        channel: 'line', accountId, contactId: chat.id, externalId: lineExternalId(accountId, msg.id!), direction: 'in',
        type: msg.type ?? 'text', text: lineTextOf(msg), sentAt: at, raw: msg, contact: await this.lineContact(chat.id, accountId),
      });
    } catch (e) {
      this.logger.warn(`LINE ${event.type ?? 'event'} not kept: ${(e as Error).message}`);
    }
  }

  /** A line in a group: the group's chat, with the member who wrote it by the name LINE gives them. */
  private async groupMessage(accountId: string, chat: { kind: 'group' | 'room'; id: string }, event: LineMessageEvent, at: Date) {
    const msg = event.message;
    if (!msg?.id) return;
    const sender = event.source?.userId ?? null;
    const [group, who] = await Promise.all([
      chat.kind === 'group' ? this.lineAccounts?.name(accountId, chat, null) : null,
      sender ? this.lineAccounts?.name(accountId, chat, sender) : null,
    ]);
    await this.record({
      channel: 'line', accountId, contactId: chat.id, externalId: lineExternalId(accountId, msg.id), direction: 'in',
      type: msg.type ?? 'text', text: lineTextOf(msg), sentAt: at, raw: msg, senderId: sender, senderName: who?.displayName ?? null,
      contact: { groupKind: chat.kind, name: group?.displayName ?? undefined, pictureUrl: group?.pictureUrl ?? undefined },
    });
  }

  /**
   * The account was added to a group: its chat is there from now on, so a colleague can find it before
   * anybody writes. Nothing waits on us yet, so it starts out resolved; the first message opens it.
   */
  private async joined(accountId: string, chat: { kind: 'group' | 'room'; id: string }, at: Date) {
    const group = chat.kind === 'group' ? await this.lineAccounts?.name(accountId, chat, null) : null;
    const key = { channel: 'line', accountId, contactId: chat.id };
    const found = await this.prisma.inboxConversation.findUnique({ where: { channel_accountId_contactId: key }, select: { id: true } });
    let id = found?.id;
    if (found) {
      await this.prisma.inboxConversation.update({
        where: { id: found.id },
        data: { leftAt: null, groupKind: chat.kind, ...(group?.displayName ? { name: group.displayName } : {}), ...(group?.pictureUrl ? { pictureUrl: group.pictureUrl } : {}) },
      });
    } else {
      try {
        id = (await this.prisma.inboxConversation.create({
          data: {
            ...key, groupKind: chat.kind, name: group?.displayName ?? null, pictureUrl: group?.pictureUrl ?? null,
            status: 'resolved', resolvedAt: at, lastAt: at, lastText: joinedText(chat.kind), lastDirection: 'in',
          },
          select: { id: true },
        })).id;
      } catch (e) {
        if ((e as { code?: string })?.code !== 'P2002') throw e; // a first message made it at the same moment
      }
    }
    this.changed(id);
  }

  /** The account left the group, or was removed: the chat stays, and says that nothing can be sent there. */
  private async left(accountId: string, chat: { kind: 'group' | 'room'; id: string }, at: Date) {
    const found = await this.prisma.inboxConversation.findUnique({ where: { channel_accountId_contactId: { channel: 'line', accountId, contactId: chat.id } }, select: { id: true } });
    if (!found) return;
    await this.prisma.inboxConversation.update({ where: { id: found.id }, data: { leftAt: at } });
    this.changed(found.id);
  }

  /**
   * Who a LINE id is: one of our people, an agency, or whatever LINE Contacts says about them. The ids
   * there are the main account's; an id of another account matches only when LINE gave both accounts the
   * same id (one provider), and then it is the same person. Their LINE name is asked of the account they
   * wrote to.
   */
  async lineContact(lineUserId: string, accountId: string = LINE_ACCOUNT): Promise<Contact> {
    const [staff, agency, known] = await Promise.all([
      this.prisma.employee.findFirst({ where: { lineUserId }, select: { id: true, name: true } }),
      this.prisma.agency.findFirst({ where: { lineUserId }, select: { id: true, name: true } }),
      this.prisma.lineContact.findUnique({ where: { lineUserId }, select: { displayName: true, pictureUrl: true, roles: { select: { contactType: true, customerLeadId: true, agencyId: true, employeeId: true } } } }),
    ]);
    // the bot answers after this, and its token to answer with does not last: a slow LINE is not waited for
    const profile = known?.displayName ? null : await Promise.race([
      (isMainLine(accountId) ? this.line?.getProfile(lineUserId) : this.lineAccounts?.name(accountId, { kind: 'user', id: lineUserId }, lineUserId))?.catch(() => null),
      new Promise<null>((done) => { setTimeout(() => done(null), 3000).unref(); }),
    ]);
    const pictureUrl = known?.pictureUrl ?? profile?.pictureUrl ?? null;
    const called = known?.displayName ?? profile?.displayName ?? null;
    if (staff) return { name: staff.name, pictureUrl, contactType: 'staff', employeeId: staff.id };
    if (agency) return { name: called ? `${called} (${agency.name})` : agency.name, pictureUrl, contactType: 'agency', agencyId: agency.id };
    const role = (type: string) => known?.roles.find((r) => r.contactType === type);
    const customer = role('customer');
    if (customer?.customerLeadId) return { name: called, pictureUrl, contactType: 'customer', customerLeadId: customer.customerLeadId };
    const ofAgency = role('agency');
    if (ofAgency) return { name: called, pictureUrl, contactType: 'agency', agencyId: ofAgency.agencyId };
    const ofStaff = role('sales');
    if (ofStaff) return { name: called, pictureUrl, contactType: 'staff', employeeId: ofStaff.employeeId };
    return { name: called, pictureUrl, ...(customer ? { contactType: 'customer' } : {}) };
  }

  /**
   * WhatsApp messages that are saved but have no chat here: everything from before the Inbox, and what
   * an older version of the server took in. Read when the list is opened, at most once a minute, the
   * newest chats first. A chat nobody has written in for a week, and is not to be followed up, starts out resolved.
   */
  async catchUpWhatsApp(now = new Date(), force = false): Promise<number> {
    if (!force && now.getTime() - this.caughtUpAt < 60_000) return 0;
    this.caughtUpAt = now.getTime();
    const [groups, chats] = await Promise.all([
      this.prisma.waMessage.groupBy({ by: ['phoneNumberId', 'waId'], _max: { sentAt: true } }),
      this.prisma.inboxConversation.findMany({ where: { channel: 'whatsapp' }, select: { accountId: true, contactId: true, lastAt: true } }),
    ]);
    const known = new Map(chats.map((c) => [`${c.accountId}:${c.contactId}`, c.lastAt.getTime()]));
    const behind = groups
      .filter((g) => g._max.sentAt && (known.get(`${g.phoneNumberId}:${g.waId}`) ?? -1) < g._max.sentAt.getTime())
      .sort((a, b) => b._max.sentAt!.getTime() - a._max.sentAt!.getTime())
      .slice(0, 200);
    const made: string[] = [];
    for (const g of behind) {
      const where = { phoneNumberId: g.phoneNumberId, waId: g.waId };
      const [last, lastIn, withCustomer] = await Promise.all([
        this.prisma.waMessage.findFirst({ where, orderBy: { sentAt: 'desc' } }),
        this.prisma.waMessage.findFirst({ where: { ...where, direction: 'in' }, orderBy: { sentAt: 'desc' }, select: { sentAt: true } }),
        this.prisma.waMessage.findFirst({ where: { ...where, customerLeadId: { not: null } }, orderBy: { sentAt: 'desc' }, select: { customerLeadId: true } }),
      ]);
      if (!last) continue;
      const contact: Contact = withCustomer?.customerLeadId ? { customerLeadId: withCustomer.customerLeadId, contactType: 'customer' } : {};
      const line = { direction: last.direction === 'out' ? 'out' as const : 'in' as const, text: last.text, sentAt: last.sentAt };
      const isNew = !known.has(`${g.phoneNumberId}:${g.waId}`);
      const chat = await this.chatOf({ channel: 'whatsapp', accountId: g.phoneNumberId, contactId: g.waId }, line, contact);
      await this.follow(chat, line, false, contact);
      if (lastIn) await this.prisma.inboxConversation.updateMany({ where: { id: chat.id, OR: [{ lastInAt: null }, { lastInAt: { lt: lastIn.sentAt } }] }, data: { lastInAt: lastIn.sentAt } });
      if (isNew) made.push(chat.id);
    }
    if (made.length) await this.prisma.inboxConversation.updateMany({ where: { AND: [{ id: { in: made } }, staleWhere(now)] }, data: { status: 'resolved', resolvedAt: now } });
    await this.letGoOfDeletedCustomers();
    return behind.length;
  }

  /**
   * A customer can be deleted while their chat stays. The chat then has no customer, and must say so:
   * with the old id left on it, it would count neither as unassigned nor as anybody's.
   */
  private async letGoOfDeletedCustomers(): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE "inbox_conversations" c
         SET "customer_lead_id" = NULL, "contact_type" = CASE WHEN c."contact_type" = 'customer' THEN 'unknown' ELSE c."contact_type" END, "updated_at" = now()
       WHERE c."customer_lead_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "customer_leads" l WHERE l."id" = c."customer_lead_id")`;
  }
}
