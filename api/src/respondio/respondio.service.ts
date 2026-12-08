import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { zeroOnError } from '../common/swallow';
import { RespondIoClient } from './respondio.client';
import { RespondIoSyncService } from './respondio-sync.service';
import { SYNC_EVERY_MINUTES, createsLeads, syncDisabled } from './respondio-sync.rules';
import { signingKeys } from './respondio-webhook.rules';
import { LIFECYCLE_MAP } from './respondio.constants';

/** The newest messages a conversation opens with. All of them are stored; `total` says how many. */
const SHOWN = 500;

/** The Conversations page, the customer's Conversations tab and Settings. Reading and joining by hand; the sync is respondio-sync.service.ts. */
@Injectable()
export class RespondIoService {
  private readonly logger = new Logger(RespondIoService.name);

  constructor(private prisma: PrismaService, private client: RespondIoClient, private syncer: RespondIoSyncService) {}

  // ── Status ───────────────────────────────────────────────────────────────
  async status() {
    const last = await this.prisma.respondIoSyncRun.findFirst({ orderBy: { startedAt: 'desc' } }).catch(() => null);
    const count = (what: string, n: Promise<number>) => n.catch(zeroOnError(this.logger, what));
    return {
      configured: this.client.configured(),
      contacts: await count('respond.io status: contacts', this.prisma.respondIoContact.count()),
      matched: await count('respond.io status: matched contacts', this.prisma.respondIoContactLink.count({ where: { customerLeadId: { not: null } } })),
      messages: await count('respond.io status: messages', this.prisma.respondIoMessage.count()),
      unread: await count('respond.io status: contacts still to read', this.prisma.respondIoContact.count({ where: { messagesThrough: null } })),
      // which switches are on, never what is in them
      everyMinutes: SYNC_EVERY_MINUTES, syncDisabled: syncDisabled(), createsLeads: createsLeads(), webhook: signingKeys().length > 0, customerStages: Object.keys(LIFECYCLE_MAP),
      lastSync: last
        ? { at: last.startedAt, finishedAt: last.finishedAt, ok: last.ok, fetched: last.fetched, error: last.error, detail: last.detail }
        : null,
    };
  }

  sync() {
    return this.syncer.manual();
  }

  private async link(contactId: number, customerLeadId: string | null, agencyId: string | null, matchedBy: string) {
    const data = { customerLeadId, agencyId, matchedBy, linkedAt: new Date() };
    await this.prisma.respondIoContactLink.upsert({
      where: { respondIoContactId: contactId },
      create: { respondIoContactId: contactId, ...data },
      update: data,
    });
  }

  // ── Read APIs for the web ─────────────────────────────────────────────────
  async contacts(q: { search?: string; status?: string; source?: string; matched?: string }) {
    const where: any = {};
    if (q.status) where.status = q.status;
    if (q.search?.trim()) {
      const s = q.search.trim();
      where.OR = [
        { firstName: { contains: s, mode: 'insensitive' } },
        { lastName: { contains: s, mode: 'insensitive' } },
        { email: { contains: s, mode: 'insensitive' } },
        { phone: { contains: s } },
      ];
    }
    // by the channel of their messages (respondio_contact_channels holds one contact per channel)
    if (q.source) {
      const [own, seen] = [
        await this.prisma.respondIoChannel.findMany({ where: { source: q.source }, select: { id: true } }),
        await this.prisma.respondIoContactChannel.findMany({ where: { source: q.source }, select: { id: true } }),
      ];
      where.messages = { some: { channelId: { in: [...new Set([...own, ...seen].map((c) => c.id))] } } };
    }
    if (q.matched === 'yes') where.link = { is: { customerLeadId: { not: null } } };
    else if (q.matched === 'no') where.AND = [{ OR: [{ link: null }, { link: { is: { customerLeadId: null } } }] }];
    const rows = await this.prisma.respondIoContact.findMany({ where, orderBy: { syncedAt: 'desc' }, take: 300, include: { link: true } });
    const sources = await this.syncer.sourcesOf(rows.map((r) => r.id));
    return rows.map((r) => ({
      id: r.id,
      name: [r.firstName, r.lastName].filter(Boolean).join(' ') || `Contact ${r.id}`,
      phone: r.phone, email: r.email, lifecycle: r.lifecycle, status: r.status,
      assignee: r.assigneeName, tags: r.tags,
      sources: sources.get(r.id) ?? [],
      matched: !!r.link?.customerLeadId,
      customerLeadId: r.link?.customerLeadId ?? null,
      matchedBy: r.link?.matchedBy ?? null,
    }));
  }

  async contactDetail(id: number) {
    const c = await this.prisma.respondIoContact.findUnique({
      where: { id }, include: { channels: true, link: true },
    });
    if (!c) throw new NotFoundException('Contact not found');
    const lead = c.link?.customerLeadId
      ? await this.prisma.customerLead.findUnique({ where: { id: c.link.customerLeadId }, select: { id: true, name: true, phone: true, primaryType: true } }).catch(() => null)
      : null;
    return {
      id: c.id, name: [c.firstName, c.lastName].filter(Boolean).join(' ') || `Contact ${c.id}`,
      phone: c.phone, email: c.email, language: c.language, countryCode: c.countryCode,
      lifecycle: c.lifecycle, status: c.status, assignee: c.assigneeName, tags: c.tags,
      remoteCreated: c.remoteCreated,
      channels: c.channels.map((ch) => ({ id: ch.id, name: ch.name, source: ch.source, lastMessageAt: ch.lastMessageAt })),
      link: c.link ? { customerLeadId: c.link.customerLeadId, agencyId: c.link.agencyId, matchedBy: c.link.matchedBy, lead } : null,
    };
  }

  async contactMessages(id: number) {
    // the newest, shown oldest first: with every message stored, the first 500 would be the oldest
    const msgs = (await this.prisma.respondIoMessage.findMany({ where: { contactId: id }, orderBy: { sentAt: 'desc' }, take: SHOWN })).reverse();
    // Number() is safe: respond.io ids (~1.8e15) sit well under Number.MAX_SAFE_INTEGER (9.0e15),
    // and BigInt cannot be JSON-serialized.
    return msgs.map((m) => ({ id: Number(m.id), traffic: m.traffic, type: m.type, subject: m.subject, text: m.text, status: m.status, sentAt: m.sentAt }));
  }

  async manualLink(id: number, dto: { customerLeadId?: string; agencyId?: string }) {
    const c = await this.prisma.respondIoContact.findUnique({ where: { id }, select: { id: true } });
    if (!c) throw new NotFoundException('Contact not found');
    if (!dto.customerLeadId && !dto.agencyId) throw new BadRequestException('Provide a customerLeadId or agencyId');
    await this.link(id, dto.customerLeadId ?? null, dto.agencyId ?? null, 'manual');
    return { ok: true };
  }

  /** The row stays, without a customer: it is what stops the next sync joining them again. */
  async unlink(id: number) {
    const c = await this.prisma.respondIoContact.findUnique({ where: { id }, select: { id: true } });
    if (!c) throw new NotFoundException('Contact not found');
    await this.link(id, null, null, 'unlinked');
    return { ok: true };
  }

  async syncRuns() {
    const runs = await this.prisma.respondIoSyncRun.findMany({ orderBy: { startedAt: 'desc' }, take: 30 });
    return runs.map((r) => ({ id: r.id, resource: r.resource, startedAt: r.startedAt, finishedAt: r.finishedAt, ok: r.ok, fetched: r.fetched, error: r.error, detail: r.detail }));
  }

  // Conversation history for one Lead — the contacts linked to it + their messages.
  async leadConversations(leadId: string) {
    const links = await this.prisma.respondIoContactLink.findMany({ where: { customerLeadId: leadId }, select: { respondIoContactId: true } });
    const ids = links.map((l) => l.respondIoContactId);
    if (!ids.length) return { contacts: [], messages: [], total: 0 };
    const contacts = await this.prisma.respondIoContact.findMany({ where: { id: { in: ids } } });
    const newest = await this.prisma.respondIoMessage.findMany({ where: { contactId: { in: ids } }, orderBy: { sentAt: 'desc' }, take: SHOWN });
    const total = newest.length < SHOWN ? newest.length : await this.prisma.respondIoMessage.count({ where: { contactId: { in: ids } } });
    const sources = await this.syncer.sourcesOf(ids);
    return {
      contacts: contacts.map((c) => ({
        id: c.id, name: [c.firstName, c.lastName].filter(Boolean).join(' ') || `Contact ${c.id}`,
        status: c.status, sources: sources.get(c.id) ?? [],
      })),
      messages: newest.reverse().map((m) => ({ id: Number(m.id), contactId: m.contactId, traffic: m.traffic, type: m.type, subject: m.subject, text: m.text, sentAt: m.sentAt })),
      total,
    };
  }
}
