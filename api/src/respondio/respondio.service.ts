import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RespondIoClient, RespondIoAuthError } from './respondio.client';
import { phoneTail } from './respondio.constants';
import { RESPONDIO_DEFAULTS } from './respondio.constants';
import { ConfigService } from '@nestjs/config';
import { zeroOnError } from '../common/swallow';

const epoch = (v: unknown): Date | null => {
  if (v == null) return null;
  const n = Number(v);
  if (!isFinite(n) || n <= 0) return null;
  return new Date(n < 1e12 ? n * 1000 : n); // respond.io uses epoch seconds
};
const str = (v: unknown): string | null => (v == null ? null : String(v));

/**
 * respond.io ไม่ส่งเวลาของข้อความมาเลย
 *
 * envelope ของ /contact/:id/message/list มีแค่
 *   messageId · channelMessageId · contactId · channelId · traffic · message · sender · replyTo · status
 * ไม่มี timestamp, createdAt หรือ sentAt สักตัว (ตรวจกับ workspace จริงแล้ว)
 * ส่วน status[] ที่ปกติจะมี {value,timestamp} ก็ว่างเปล่า
 *
 * แต่ messageId เป็น snowflake ที่ประกอบจากเวลา — id = epoch_seconds × 1e6 + counter
 * ตรวจกับข้อมูลจริง 1,731 ข้อความแล้ว: ได้ช่วง 2025-05 ถึงเวลาซิงก์ล่าสุดพอดี
 * และ 18 จาก 24 contact ตรงกับ last_message_at ของ channel ภายใน 2 นาที
 * (ที่เหลือคลาดเพราะ last_message_at เป็นรายช่องทาง ส่วนเราเทียบรายคน และข้อความถูก cap ไว้)
 *
 * ถ้าวันหลัง respond.io เพิ่มฟิลด์เวลามาจริง ค่าจากฟิลด์นั้นจะถูกใช้ก่อนเสมอ
 */
const MESSAGE_ID_TIME_DIVISOR = 1_000_000;

export function messageSentAt(m: { timestamp?: unknown; sentAt?: unknown; created_at?: unknown }, messageId: unknown): Date | null {
  const explicit = epoch(m?.timestamp ?? m?.sentAt ?? m?.created_at);
  if (explicit) return explicit;
  try {
    const seconds = Number(BigInt(messageId as never) / BigInt(MESSAGE_ID_TIME_DIVISOR));
    // 2015-01-01 .. now+1d — กันค่าที่ไม่ใช่ snowflake หลุดเข้ามาเป็นปี 1970 หรืออนาคตไกล
    if (seconds > 1_420_070_400 && seconds < Date.now() / 1000 + 86_400) return new Date(seconds * 1000);
  } catch { /* ไม่ใช่ตัวเลข — ปล่อยเป็น null */ }
  return null;
}

/**
 * เนื้อความของข้อความ — respond.io วางไว้คนละที่ตามชนิด
 *   email (1,670 แถว) → m.message.message   (ข้อความล้วน ไม่ใช่ HTML ยาวเฉลี่ย ~2,300 ตัวอักษร)
 *   text  (52 แถว)    → m.message.text
 *   attachment / sticker / card → ไม่มีตัวอักษร ปล่อยเป็น null ให้ UI โชว์ชนิดแทน
 */
function messageBody(m: { message?: unknown; text?: unknown }): string | null {
  const inner = m?.message;
  if (typeof inner === 'string') return inner;
  if (inner && typeof inner === 'object') {
    const o = inner as { text?: unknown; message?: unknown };
    if (o.text != null && String(o.text).trim() !== '') return String(o.text);
    if (o.message != null && String(o.message).trim() !== '') return String(o.message);
  }
  if (m?.text != null && String(m.text).trim() !== '') return String(m.text);
  return null;
}

/** status มาเป็น array ของ {value,timestamp} — String() ตรง ๆ จะได้ "[object Object]" */
function statusOf(v: unknown): string | null {
  if (Array.isArray(v)) {
    const last = v[v.length - 1] as { value?: unknown } | undefined;
    return last?.value == null ? null : String(last.value);
  }
  return str(v);
}

@Injectable()
export class RespondIoService {
  private readonly logger = new Logger(RespondIoService.name);
  private readonly messagesPerContact: number;

  constructor(private prisma: PrismaService, private client: RespondIoClient, config: ConfigService) {
    this.messagesPerContact = Number(config.get('RESPONDIO_MESSAGES_PER_CONTACT')) || RESPONDIO_DEFAULTS.messagesPerContact;
  }

  // ── Status ───────────────────────────────────────────────────────────────
  async status() {
    const last = await this.prisma.respondIoSyncRun.findFirst({ orderBy: { startedAt: 'desc' } }).catch(() => null);
    const [contacts, matched] = await Promise.all([
      this.prisma.respondIoContact.count().catch(zeroOnError(this.logger, 'respond.io status: contacts')),
      this.prisma.respondIoContactLink.count({ where: { customerLeadId: { not: null } } }).catch(zeroOnError(this.logger, 'respond.io status: matched contacts')),
    ]);
    return {
      configured: this.client.configured(),
      contacts,
      matched,
      lastSync: last
        ? { at: last.startedAt, finishedAt: last.finishedAt, ok: last.ok, fetched: last.fetched, error: last.error }
        : null,
    };
  }

  // ── Sync (manual) ────────────────────────────────────────────────────────
  async sync() {
    if (!this.client.configured()) throw new BadRequestException('respond.io is not configured (missing RESPONDIO_API_TOKEN)');
    const run = await this.prisma.respondIoSyncRun.create({ data: { resource: 'all' } });
    let fetched = 0;
    try {
      await this.syncWorkspace();
      fetched = await this.syncContacts();
      await this.prisma.respondIoSyncRun.update({ where: { id: run.id }, data: { finishedAt: new Date(), ok: true, fetched } });
      this.logger.log(`respond.io sync ok — ${fetched} contacts`);
      return { ok: true, fetched };
    } catch (e) {
      const msg = e instanceof RespondIoAuthError ? `auth: ${e.message}` : (e as Error).message;
      await this.prisma.respondIoSyncRun.update({ where: { id: run.id }, data: { finishedAt: new Date(), ok: false, fetched, error: msg.slice(0, 500) } }).catch(() => {});
      this.logger.warn(`respond.io sync failed: ${msg}`);
      throw new BadRequestException(`respond.io sync failed: ${msg}`);
    }
  }

  private async syncWorkspace() {
    const [channels, users, fields] = await Promise.all([
      this.client.listChannels().catch(() => []),
      this.client.listUsers().catch(() => []),
      this.client.listCustomFields().catch(() => []),
    ]);
    for (const c of channels) {
      if (c?.id == null) continue;
      const data = { name: str(c.name), source: str(c.source), meta: c as any, syncedAt: new Date() };
      await this.prisma.respondIoChannel.upsert({ where: { id: Number(c.id) }, create: { id: Number(c.id), ...data }, update: data }).catch(() => {});
    }
    for (const u of users) {
      if (u?.id == null) continue;
      const data = { firstName: str(u.firstName), lastName: str(u.lastName), email: str(u.email), syncedAt: new Date() };
      await this.prisma.respondIoUser.upsert({ where: { id: Number(u.id) }, create: { id: Number(u.id), ...data }, update: data }).catch(() => {});
    }
    for (const fld of fields) {
      if (fld?.id == null) continue;
      const data = { name: str(fld.name), type: str(fld.type), meta: fld as any, syncedAt: new Date() };
      await this.prisma.respondIoCustomField.upsert({ where: { id: Number(fld.id) }, create: { id: Number(fld.id), ...data }, update: data }).catch(() => {});
    }
  }

  private assignee(a: any): { id: number | null; name: string | null } {
    if (!a || typeof a !== 'object') return { id: null, name: null };
    const id = a.id != null ? Number(a.id) : null;
    const name = [a.firstName, a.lastName].filter(Boolean).join(' ') || a.name || null;
    return { id, name };
  }

  private async syncContacts(): Promise<number> {
    let n = 0;
    for await (const c of this.client.iterateContacts()) {
      if (c?.id == null) continue;
      const id = Number(c.id);
      const asg = this.assignee(c.assignee);
      const data = {
        firstName: str(c.firstName), lastName: str(c.lastName), phone: str(c.phone), email: str(c.email),
        language: str(c.language), countryCode: str(c.countryCode), profilePic: str(c.profilePic),
        lifecycle: str(c.lifecycle), status: str(c.status), assigneeId: asg.id, assigneeName: asg.name,
        tags: Array.isArray(c.tags) ? c.tags.map(String) : [],
        customFields: (c.custom_fields ?? c.customFields ?? null) as any,
        remoteCreated: epoch(c.created_at ?? c.createdAt),
        syncedAt: new Date(),
      };
      await this.prisma.respondIoContact.upsert({ where: { id }, create: { id, ...data }, update: data }).catch(() => {});
      await this.syncContactChannels(id).catch(() => {});
      await this.syncContactMessages(id).catch(() => {});
      await this.matchContact(id, data.phone, data.email).catch(() => {});
      n++;
    }
    return n;
  }

  private async syncContactChannels(contactId: number) {
    const channels = await this.client.listContactChannels(`id:${contactId}`).catch(() => []);
    for (const ch of channels) {
      if (ch?.id == null) continue;
      const data = {
        contactId, name: str(ch.name), source: str(ch.source), meta: ch as any,
        lastMessageAt: epoch(ch.lastMessageTime ?? ch.last_message_at),
        lastIncomingMessageAt: epoch(ch.lastIncomingMessageTime ?? ch.last_incoming_message_at),
        syncedAt: new Date(),
      };
      await this.prisma.respondIoContactChannel.upsert({ where: { id: Number(ch.id) }, create: { id: Number(ch.id), ...data }, update: data }).catch(() => {});
    }
  }

  private async syncContactMessages(contactId: number) {
    const msgs = await this.client.listContactMessages(`id:${contactId}`, this.messagesPerContact).catch(() => []);
    for (const m of msgs) {
      const mid = m?.messageId ?? m?.id;
      if (mid == null) continue;
      const data = {
        contactId,
        channelId: m.channelId != null ? Number(m.channelId) : null,
        traffic: str(m.traffic),
        // type กับเนื้อความอยู่ "ข้างใน" m.message ไม่ใช่ชั้นบนสุดของ envelope
        // ของเดิมอ่าน m.type (ไม่มีจริง → null ทั้ง 1,731 แถว) และอ่านเนื้อความจาก
        // m.message.text ซึ่งมีเฉพาะข้อความแชท 52 แถว ส่วนอีเมล 1,670 แถวเก็บตัวจดหมาย
        // ไว้ที่ m.message.message → หน้าเว็บเลยขึ้น "[message]" ว่าง ๆ แทบทุกบรรทัด
        type: str(m.message?.type ?? m.type),
        subject: str(m.message?.subject),
        text: str(messageBody(m)),
        // เก็บ envelope ทั้งก้อน (เดิมเก็บแต่ m.message ซึ่งเป็นเนื้อข้อความชั้นใน
        // ทำให้ sender/status/channelMessageId หายไปทั้งหมด)
        payload: m as any,
        status: statusOf(m.status),
        sentAt: messageSentAt(m, mid),
        syncedAt: new Date(),
      };
      // respond.io message ids exceed INT4 — keep them as BigInt all the way to the column.
      const key = BigInt(mid);
      await this.prisma.respondIoMessage.upsert({ where: { id: key }, create: { id: key, ...data }, update: data })
        .catch((e) => this.logger.warn(`message ${mid} upsert failed: ${(e as Error).message.slice(0, 120)}`));
    }
  }

  // Match a respond.io contact to a CustomerLead — phone (last 9 digits) then email. NEVER writes to
  // CustomerLead. Existing links (manual or prior auto) are left alone. Unmatched → no row (manual later).
  private async matchContact(contactId: number, phone: string | null, email: string | null) {
    const existing = await this.prisma.respondIoContactLink.findUnique({ where: { respondIoContactId: contactId } }).catch(() => null);
    if (existing) return;

    const tail = phoneTail(phone);
    if (tail) {
      const rows = await this.prisma.$queryRawUnsafe<{ id: string }[]>(
        `SELECT id FROM customer_leads
         WHERE right(regexp_replace(coalesce(phone,''), '\\D', '', 'g'), 9) = $1
            OR right(regexp_replace(coalesce(mobile,''), '\\D', '', 'g'), 9) = $1
         LIMIT 1`,
        tail,
      ).catch(() => [] as { id: string }[]);
      if (rows[0]) {
        await this.link(contactId, rows[0].id, null, 'phone');
        return;
      }
    }
    if (email && email.includes('@')) {
      const lead = await this.prisma.customerLead.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true } }).catch(() => null);
      if (lead) { await this.link(contactId, lead.id, null, 'email'); return; }
    }
    // no match → leave unlinked (a person confirms in the UI)
  }

  private async link(contactId: number, customerLeadId: string | null, agencyId: string | null, matchedBy: string) {
    const data = { customerLeadId, agencyId, matchedBy, linkedAt: new Date() };
    await this.prisma.respondIoContactLink.upsert({
      where: { respondIoContactId: contactId },
      create: { respondIoContactId: contactId, ...data },
      update: data,
    }).catch(() => {});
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
    if (q.source) where.channels = { some: { source: q.source } };
    const rows = await this.prisma.respondIoContact.findMany({
      where, orderBy: { syncedAt: 'desc' }, take: 300,
      include: { link: true, channels: { select: { source: true } } },
    });
    let list = rows;
    if (q.matched === 'yes') list = rows.filter((r) => r.link?.customerLeadId);
    else if (q.matched === 'no') list = rows.filter((r) => !r.link?.customerLeadId);
    return list.map((r) => ({
      id: r.id,
      name: [r.firstName, r.lastName].filter(Boolean).join(' ') || `Contact ${r.id}`,
      phone: r.phone, email: r.email, lifecycle: r.lifecycle, status: r.status,
      assignee: r.assigneeName, tags: r.tags,
      sources: [...new Set(r.channels.map((c) => c.source).filter(Boolean))],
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
    const msgs = await this.prisma.respondIoMessage.findMany({ where: { contactId: id }, orderBy: { sentAt: 'asc' }, take: 500 });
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

  async unlink(id: number) {
    await this.prisma.respondIoContactLink.delete({ where: { respondIoContactId: id } }).catch(() => {});
    return { ok: true };
  }

  async syncRuns() {
    const runs = await this.prisma.respondIoSyncRun.findMany({ orderBy: { startedAt: 'desc' }, take: 30 });
    return runs.map((r) => ({ id: r.id, resource: r.resource, startedAt: r.startedAt, finishedAt: r.finishedAt, ok: r.ok, fetched: r.fetched, error: r.error }));
  }

  // Conversation history for one Lead — the contacts linked to it + their messages.
  async leadConversations(leadId: string) {
    const links = await this.prisma.respondIoContactLink.findMany({ where: { customerLeadId: leadId }, select: { respondIoContactId: true } });
    const ids = links.map((l) => l.respondIoContactId);
    if (!ids.length) return { contacts: [], messages: [] };
    const [contacts, messages] = await Promise.all([
      this.prisma.respondIoContact.findMany({ where: { id: { in: ids } }, include: { channels: { select: { source: true } } } }),
      this.prisma.respondIoMessage.findMany({ where: { contactId: { in: ids } }, orderBy: { sentAt: 'asc' }, take: 500 }),
    ]);
    return {
      contacts: contacts.map((c) => ({
        id: c.id, name: [c.firstName, c.lastName].filter(Boolean).join(' ') || `Contact ${c.id}`,
        status: c.status, sources: [...new Set(c.channels.map((ch) => ch.source).filter(Boolean))],
      })),
      messages: messages.map((m) => ({ id: Number(m.id), contactId: m.contactId, traffic: m.traffic, type: m.type, subject: m.subject, text: m.text, sentAt: m.sentAt })),
    };
  }
}
