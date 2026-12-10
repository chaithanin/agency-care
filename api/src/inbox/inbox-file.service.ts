import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { LineService } from '../notification/line.service';
import { MetaWhatsAppService } from '../integrations/meta/meta-whatsapp.service';
import { LineAccountService } from '../line-account/line-account.service';
import { isMainLine } from '../line-account/line-account.rules';
import { InboxIntakeService } from './inbox-intake.service';
import { fileNameOf, hasFile, isMetaFileUrl, isRespondIo, servedMime } from './inbox.rules';
import { isRespondIoFileUrl } from './inbox-respondio.rules';

export interface StoredFile { messageId: string; path: string; mime: string; name: string | null; size: number | null }
interface FileMessage { id: string; channel: string; accountId: string; type: string; sentAt: Date; raw: unknown }

/** Bigger files stay with the channel: the server holds each one in memory while it copies it. */
const MAX_BYTES = 25 * 1024 * 1024;

/**
 * The photos, voice notes and documents of a chat. The channels drop them (Meta after about a month,
 * LINE sooner), so each is copied to private storage when it arrives, or when it is first looked at.
 */
@Injectable()
export class InboxFileService implements OnModuleInit {
  private readonly logger = new Logger(InboxFileService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly line: LineService,
    private readonly whatsapp: MetaWhatsAppService,
    private readonly intake: InboxIntakeService,
    @Optional() private readonly lineAccounts?: LineAccountService,
  ) {}

  onModuleInit() {
    this.intake.onStored((id) => { void this.keep(id).catch((e) => this.logger.warn(`Inbox file not kept: ${(e as Error).message}`)); });
  }

  private async keep(messageId: string) {
    const other = await this.prisma.inboxMessage.findUnique({ where: { id: messageId }, select: { id: true, type: true, sentAt: true, raw: true, conversationId: true } });
    if (other) {
      if (other.type === 'text') return;
      const chat = await this.prisma.inboxConversation.findUnique({ where: { id: other.conversationId }, select: { channel: true, accountId: true } });
      if (chat) await this.of({ ...other, ...chat });
      return;
    }
    const wa = await this.prisma.waMessage.findUnique({ where: { id: messageId }, select: { id: true, type: true, sentAt: true, raw: true, phoneNumberId: true } });
    if (wa) await this.of({ ...wa, channel: 'whatsapp', accountId: wa.phoneNumberId });
  }

  /** The stored file of a message, copied now if it is not here yet. Null when there is none to have. */
  async of(m: FileMessage): Promise<StoredFile | null> {
    const have = await this.prisma.inboxFile.findUnique({ where: { messageId: m.id } });
    if (have) return have;
    if (!isRespondIo(m) && !hasFile(m.channel, m.type)) return null;
    const got = await this.fetch(m);
    if (!got || !got.buffer.length) return null;
    return this.save(m.id, { ...got, name: fileNameOf(m.type, m.raw, got.mime, m.sentAt) });
  }

  /** Keep a file under its message: one we copied, or one a colleague just sent. */
  async save(messageId: string, f: { buffer: Buffer; mime: string; name: string }): Promise<StoredFile> {
    const mime = f.mime.split(';')[0].trim().toLowerCase() || 'application/octet-stream';
    const { path } = await this.storage.savePrivate({ buffer: f.buffer, originalname: f.name, mimetype: mime }, 'inbox');
    const data = { path, mime, name: f.name, size: f.buffer.length };
    return this.prisma.inboxFile.upsert({ where: { messageId }, create: { messageId, ...data }, update: {} });
  }

  async read(f: StoredFile): Promise<{ buffer: Buffer; mime: string; name: string }> {
    const { buffer } = await this.storage.getPrivate(f.path);
    return { buffer, mime: servedMime(f.mime), name: f.name ?? 'file' };
  }

  private async fetch(m: FileMessage): Promise<{ buffer: Buffer; mime: string } | null> {
    const raw = (m.raw ?? {}) as Record<string, any>;
    if (isRespondIo(m)) return isRespondIoFileUrl(raw.url) ? this.get(raw.url) : null;
    if (m.channel === 'whatsapp') {
      const id = raw[m.type]?.id;
      return typeof id === 'string' ? this.whatsapp.download(id) : null;
    }
    if (m.channel === 'line') {
      if (typeof raw.id !== 'string' || !/^\d+$/.test(raw.id)) return null;
      // only the account the message was sent to can fetch its file (2026-12-10)
      const token = isMainLine(m.accountId) ? (this.line.enabled ? this.line.token : null) : await this.lineAccounts?.tokenFor(m.accountId);
      return token ? this.get(`https://api-data.line.me/v2/bot/message/${raw.id}/content`, { Authorization: `Bearer ${token}` }) : null;
    }
    const url = raw.attachments?.[0]?.payload?.url;
    return isMetaFileUrl(url) ? this.get(url) : null;
  }

  private async get(url: string, headers: Record<string, string> = {}): Promise<{ buffer: Buffer; mime: string } | null> {
    // a redirect could lead anywhere, so none is followed
    const res = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(60_000) });
    if (!res.ok || !res.body || Number(res.headers.get('content-length')) > MAX_BYTES) return null;
    const parts: Uint8Array[] = [];
    let size = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BYTES) { await reader.cancel().catch(() => {}); return null; }
      parts.push(value);
    }
    return { buffer: Buffer.concat(parts), mime: res.headers.get('content-type') ?? 'application/octet-stream' };
  }
}
