import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { respondIoHidden } from '../common/feature-flags';
import { sourceText } from '../respondio/respondio-channel.rules';
import { InboxIntakeService } from './inbox-intake.service';
import { FROM_RESPONDIO, InboxChannel, isRespondIo } from './inbox.rules';
import {
  ALL_CHATS_SQL, ASSIGNED_HERE_SQL, CHATS_OF_CONTACTS_SQL, CONTACTS_SINCE_SQL, ChatFacts, KnownChat, chatChanges, inboxChannelOf, lineFrom, mailIsChat, newChat, otherFileHost, respondIoAccount,
  respondIoChannelId, respondIoIds, senderIdOf,
} from './inbox-respondio.rules';

/** One of respond.io's channels: a project's Page, a LINE account, a WhatsApp number, a mailbox. */
export interface RespondIoAccount { channel: InboxChannel; name: string | null; label: string }

const KNOWN = {
  id: true, channel: true, accountId: true, contactId: true, name: true, pictureUrl: true, customerLeadId: true, agencyId: true, contactType: true, assigneeId: true,
  status: true, resolvedAt: true, resolvedById: true, reopenedAt: true, deletedAt: true, lastAt: true, lastInAt: true, lastText: true, lastDirection: true, updatedAt: true,
} as const;
/** While the page is open it looks this often for what was read from respond.io since (the page asks every 30 seconds)... */
const LOOK_MS = 25_000;
/** ...starting a little before the last look, for what was being written then; */
const OVERLAP_MS = 60_000;
/** and this often at everything, for what leaves no time on the contact: a customer who got a seller, a long history half read. */
const ALL_MS = 15 * 60_000;
const ACCOUNTS_MS = 60_000;
const BATCH = 500;

/**
 * Brings respond.io's chats into the Unified Inbox (inbox-respondio.rules.ts says how), and reads their
 * messages for it. It only ever reads respond.io's tables; they are written by its sync.
 *
 * It looks when somebody has the Inbox open, and never by itself: a canary runs the scheduled jobs on the
 * production database, and chats it wrote would show in the version people still use, which cannot read them.
 */
@Injectable()
export class InboxRespondIoService {
  private readonly logger = new Logger(InboxRespondIoService.name);
  private lookedAt = 0;
  private allAt = 0;
  private looking: Promise<void> | null = null;
  private readonly otherHosts = new Set<string>();
  private kept: { at: number; map: Map<number, RespondIoAccount> } | null = null;

  constructor(private readonly prisma: PrismaService, private readonly intake: InboxIntakeService) {}

  /** Every channel, by its id: e-mail too since 2026-12-15. The page asks for them several times over, so they are kept for a minute. */
  async accounts(): Promise<Map<number, RespondIoAccount>> {
    if (!this.kept || Date.now() - this.kept.at > ACCOUNTS_MS) this.kept = { at: Date.now(), map: await this.readAccounts() };
    return this.kept.map;
  }

  /** One that was removed from the workspace keeps its name with the contact. */
  private async readAccounts(): Promise<Map<number, RespondIoAccount>> {
    const select = { id: true, name: true, source: true } as const;
    const [now, removed] = await Promise.all([this.prisma.respondIoChannel.findMany({ select }), this.prisma.respondIoContactChannel.findMany({ select })]);
    const out = new Map<number, RespondIoAccount>();
    for (const c of [...removed, ...now]) {
      out.set(c.id, { channel: inboxChannelOf(c.source, c.name), name: c.name?.trim() || null, label: `${sourceText(c.source, c.name) ?? `Channel ${c.id}`} (respond.io)` });
    }
    return out;
  }

  /** Chats for what the sync has stored: all of it, or these contacts. Returns how many are new or different. */
  async follow(contactIds?: number[]): Promise<number> {
    if (respondIoHidden()) return 0;
    const changed = await this.bring(new Date(), contactIds);
    if (changed) this.intake.changed();
    return changed;
  }

  /**
   * When the page or its list is read. A run of the sync takes minutes and reads the newest conversations
   * first, so what it has read so far is shown without waiting for its end. Whoever opens the page during
   * a look waits for the same one. A problem is logged and the page still opens; the next look is at everything.
   */
  async catchUp(now = new Date()): Promise<void> {
    if (!this.looking && !respondIoHidden() && now.getTime() - this.lookedAt >= LOOK_MS) this.looking = this.look(now).finally(() => { this.looking = null; });
    await this.looking;
  }

  private async look(now: Date): Promise<void> {
    const since = new Date(this.lookedAt - OVERLAP_MS);
    this.lookedAt = now.getTime();
    try {
      if (now.getTime() - this.allAt >= ALL_MS) {
        await this.follow();
        this.allAt = now.getTime();
        return;
      }
      const ids = await this.prisma.$queryRawUnsafe<{ id: number }[]>(CONTACTS_SINCE_SQL, since);
      if (ids.length) await this.follow(ids.map((r) => r.id));
    } catch (e) {
      this.allAt = 0;
      this.logger.warn(`respond.io chats not brought into the Inbox: ${(e as Error).message}`);
    }
  }

  private async bring(now: Date, contactIds?: number[]): Promise<number> {
    const accounts = await this.readAccounts(); // now: a run may just have met a new channel
    this.kept = { at: Date.now(), map: accounts };
    if (!accounts.size || contactIds?.length === 0) return 0;
    const channelIds = [...accounts.keys()];
    const mailboxes = channelIds.filter((id) => accounts.get(id)!.channel === 'email');
    const facts = contactIds
      ? await this.prisma.$queryRawUnsafe<ChatFacts[]>(CHATS_OF_CONTACTS_SQL, channelIds, mailboxes, contactIds)
      : await this.prisma.$queryRawUnsafe<ChatFacts[]>(ALL_CHATS_SQL, channelIds, mailboxes);
    if (!facts.length) return 0;
    this.noteFileHosts(facts.map((f) => f.message));
    const known = new Map<string, KnownChat>((await this.prisma.inboxConversation.findMany({
      where: { ...FROM_RESPONDIO, ...(contactIds ? { contactId: { in: contactIds.map(String) } } : {}) }, select: KNOWN,
    })).map((c) => [`${c.accountId}/${c.contactId}`, c]));
    const pairs = facts.map((f) => ({ f, was: known.get(`${respondIoAccount(f.channel_id)}/${f.contact_id}`) }));

    // mail becomes a chat only for a person we know (mailIsChat); once it is one, it is kept up to date like any other
    const fresh = pairs.filter((p) => !p.was).map(({ f }) => ({ f, channel: accounts.get(f.channel_id)!.channel }))
      .filter(({ f, channel }) => channel !== 'email' || mailIsChat(f)).map(({ f, channel }) => newChat(f, channel, now));
    let changed = 0;
    for (let i = 0; i < fresh.length; i += BATCH) {
      changed += (await this.prisma.inboxConversation.createMany({ data: fresh.slice(i, i + BATCH), skipDuplicates: true })).count;
    }

    const different = pairs.filter((p): p is { f: ChatFacts; was: KnownChat } => !!p.was && !!chatChanges(p.was, p.f, now, false));
    const ids = different.map((p) => p.was.id);
    const givenHere = new Set(ids.length ? (await this.prisma.$queryRawUnsafe<{ id: string }[]>(ASSIGNED_HERE_SQL, ids)).map((r) => r.id) : []);
    for (const { f, was } of different) {
      const data = chatChanges(was, f, now, givenHere.has(was.id));
      // somebody changed the chat since it was read here: theirs stands, and the next look decides again
      if (data) changed += (await this.prisma.inboxConversation.updateMany({ where: { id: was.id, updatedAt: was.updatedAt }, data })).count;
    }
    return changed;
  }

  /** A file on a host we do not know is shown as "[image]" and not fetched. Said once for each host, so the list can be completed. */
  private noteFileHosts(messages: unknown[]) {
    for (const m of messages) {
      const host = otherFileHost(m);
      if (!host || this.otherHosts.has(host)) continue;
      this.otherHosts.add(host);
      this.logger.warn(`respond.io files are also kept on ${host}, which the Inbox does not read`);
    }
  }

  // ─── for the page ──────────────────────────────────────────────────────────────────────────

  /** The newest messages of a chat, newest first; `ids` asks for some of them only. A mailbox's chat is its mail. */
  async lines(chat: { channel: string; accountId: string; contactId: string }, take: number, ids?: string[]) {
    if (!isRespondIo(chat)) return [];
    const rows = await this.prisma.respondIoMessage.findMany({
      where: {
        contactId: Number(chat.contactId), channelId: respondIoChannelId(chat.accountId), sentAt: { not: null }, traffic: { in: ['incoming', 'outgoing'] },
        ...(chat.channel === 'email' ? {} : { OR: [{ type: null }, { type: { not: 'email' } }] }), ...(ids ? { id: { in: respondIoIds(ids) } } : {}),
      },
      orderBy: [{ sentAt: 'desc' }, { id: 'desc' }], take, select: { id: true, traffic: true, text: true, status: true, sentAt: true, payload: true },
    });
    this.noteFileHosts(rows.map((r) => (r.payload as { message?: unknown } | null)?.message));
    const senders = [...new Set(rows.map(senderIdOf).filter((x): x is number => x !== null))];
    const users = new Map((senders.length ? await this.prisma.respondIoUser.findMany({ where: { id: { in: senders } }, select: { id: true, firstName: true, lastName: true } }) : [])
      .map((u) => [u.id, [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || null]));
    return rows.map((r) => lineFrom(r, (id) => users.get(id) ?? null));
  }

  /** The number or address respond.io has for the person of each of these chats, by contact id. */
  async contacts(chats: { accountId: string; contactId: string }[]): Promise<Map<string, { phone: string | null; email: string | null }>> {
    const ids = [...new Set(chats.filter(isRespondIo).map((c) => Number(c.contactId)))];
    const rows = ids.length ? await this.prisma.respondIoContact.findMany({ where: { id: { in: ids } }, select: { id: true, phone: true, email: true } }) : [];
    return new Map(rows.map((r) => [String(r.id), { phone: r.phone, email: r.email }]));
  }

  /** The contacts with this number or address, as the chats name them. */
  async contactsWith(search: string, digits: string | null): Promise<string[]> {
    if (respondIoHidden()) return [];
    const rows = await this.prisma.respondIoContact.findMany({
      where: { OR: [{ email: { contains: search, mode: 'insensitive' } }, ...(digits ? [{ phone: { contains: digits } }] : [])] }, select: { id: true }, orderBy: { id: 'desc' }, take: 1000,
    });
    return rows.map((r) => String(r.id));
  }

  /** When respond.io was last read, and how many contacts it has not read yet. Null when it is hidden or was never read. */
  async reading(): Promise<{ readAt: Date; unread: number } | null> {
    if (respondIoHidden()) return null;
    const run = await this.prisma.respondIoSyncRun.findFirst({ where: { resource: 'all', ok: true, finishedAt: { not: null } }, orderBy: { startedAt: 'desc' }, select: { finishedAt: true, detail: true } });
    return run ? { readAt: run.finishedAt!, unread: Number((run.detail as { unread?: unknown } | null)?.unread) || 0 } : null;
  }
}
