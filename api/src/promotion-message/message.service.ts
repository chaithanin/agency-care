import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationService } from '../notification/notification.service';
import { LineService } from '../notification/line.service';
import {
  ExternalChannel, MessageScope, MsgActor, assertExternalOnly, assertView, assertWrite,
  isExternalChannel, messagePerms,
} from './message.permissions';
import { OutboxService } from '../notification-outbox/outbox.service';
import { recipients } from '../notification-outbox/emit.rules';

@Injectable()
export class MessageService {
  constructor(
    private prisma: PrismaService,
    private notif: NotificationService,
    private line: LineService,
    private outbox: OutboxService,
    // History drawer (owner, 2026-12-01). Optional so a spec can build the service without it.
    @Optional() private audit?: AuditService,
  ) {}

  /**
   * One History row per staff action on a promotion message. The title names it; the body is the
   * message itself and is not copied. A send records the channel and the count, never the
   * recipients (emails / LINE ids). Fire-and-forget.
   */
  private audited(actor: MsgActor, action: 'create' | 'update', id: string, meta: Record<string, unknown>) {
    void this.audit?.log(actor.userId, action, 'promotion_message', id, meta)?.catch(() => {});
  }

  async actorOf(user: { id: string; role?: string; employeeId?: string }): Promise<MsgActor> {
    const emp = user.employeeId
      ? await this.prisma.employee.findUnique({ where: { id: user.employeeId }, select: { position: true } }).catch(() => null)
      : null;
    return { userId: user.id, role: user.role, position: emp?.position };
  }

  /** Messages of one scope for a promotion — refused if the actor can't view that scope. */
  async list(actor: MsgActor, promotionId: string, scope: MessageScope) {
    assertView(actor, scope);
    const rows = await this.prisma.promotionMessage.findMany({
      where: { promotionId, scope },
      orderBy: { createdAt: 'desc' },
      include: { sends: { orderBy: { sentAt: 'desc' } } },
    });
    return {
      messages: rows,
      can: {
        write: messagePerms.canWrite(actor, scope),
        sendExternal: scope === 'external' && messagePerms.canSendExternal(actor),
      },
    };
  }

  async create(actor: MsgActor, promotionId: string, scope: MessageScope, dto: { title?: string; body: string }) {
    assertWrite(actor, scope);
    if (!dto.body?.trim()) throw new BadRequestException('Message body is required');
    const promo = await this.prisma.promotion.findUnique({ where: { id: promotionId }, select: { id: true } });
    if (!promo) throw new NotFoundException('Promotion not found');
    const created = await this.prisma.promotionMessage.create({
      data: { promotionId, scope, title: dto.title?.trim() || null, body: dto.body.trim(), createdById: actor.userId },
    });
    this.audited(actor, 'create', created.id, { after: { title: created.title ?? 'Message', scope, promotionId } });
    return created;
  }

  async update(actor: MsgActor, id: string, dto: { title?: string; body?: string }) {
    const msg = await this.prisma.promotionMessage.findUnique({ where: { id } });
    if (!msg) throw new NotFoundException('Message not found');
    assertWrite(actor, msg.scope as MessageScope);
    const updated = await this.prisma.promotionMessage.update({
      where: { id },
      data: { ...(dto.title !== undefined ? { title: dto.title.trim() || null } : {}), ...(dto.body !== undefined ? { body: dto.body.trim() } : {}) },
    });
    const changes = [
      ...(dto.title !== undefined && (dto.title.trim() || null) !== msg.title ? ['title'] : []),
      ...(dto.body !== undefined && dto.body.trim() !== msg.body ? ['body'] : []),
    ];
    this.audited(actor, 'update', id, {
      title: updated.title ?? msg.title ?? 'Message', changes,
      ...(changes.includes('title') ? { before: { title: msg.title }, after: { title: updated.title } } : {}),
    });
    return updated;
  }

  /** Preview the exact text that would be sent — no send happens, external only. */
  async preview(actor: MsgActor, id: string) {
    const msg = await this.prisma.promotionMessage.findUnique({ where: { id } });
    if (!msg) throw new NotFoundException('Message not found');
    assertExternalOnly(msg.scope); // an internal message has nothing to preview for sending
    return { title: msg.title, body: msg.body };
  }

  /**
   * Send an external message. The FIRST thing this does is refuse anything that is
   * not external — an internal message can never reach a channel. Then it checks
   * the actor may send, sends for real on LINE/Email, records Social as a manual
   * copy-to-post, and logs every attempt with its result.
   */
  async send(
    actor: MsgActor,
    id: string,
    dto: { channel: ExternalChannel; target?: string },
  ) {
    const msg = await this.prisma.promotionMessage.findUnique({ where: { id } });
    if (!msg) throw new NotFoundException('Message not found');

    assertExternalOnly(msg.scope); // hard stop — internal has no outward path
    if (!messagePerms.canSendExternal(actor)) throw new BadRequestException('Only a Manager or Admin can send external messages');
    if (!isExternalChannel(dto.channel)) throw new BadRequestException('Unknown channel');

    const text = [msg.title, msg.body].filter(Boolean).join('\n\n');
    let method = 'api';
    let result: 'sent' | 'failed' | 'copied' = 'failed';
    let detail: string | null = null;

    if (dto.channel === 'social') {
      // no social integration exists — record it as a manual copy-to-post, never a fake "sent"
      method = 'manual';
      result = 'copied';
      detail = 'Copied for manual posting';
    } else if (dto.channel === 'email') {
      const recipients = (dto.target ?? '').split(/[,;\s]+/).map((s) => s.trim()).filter((s) => s.includes('@'));
      if (!recipients.length) throw new BadRequestException('Provide at least one email address');
      const outcomes = await Promise.all(recipients.map((to) =>
        this.notif.sendEmail(to, msg.title ?? 'Promotion', `<pre style="font-family:inherit">${escapeHtml(msg.body)}</pre>`).catch(() => false)));
      const ok = outcomes.filter(Boolean).length;
      result = ok > 0 ? 'sent' : 'failed';
      detail = `${ok}/${recipients.length} email(s) sent`;
    } else if (dto.channel === 'line') {
      const ids = (dto.target ?? '').split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
      if (!ids.length) throw new BadRequestException('Provide at least one LINE user id');
      const outcomes = await Promise.all(ids.map((uid) => this.line.pushText(uid, text).catch(() => false)));
      const ok = outcomes.filter(Boolean).length;
      result = ok > 0 ? 'sent' : 'failed';
      detail = `${ok}/${ids.length} LINE message(s) sent`;
    }

    const send = await this.prisma.promotionMessageSend.create({
      data: { messageId: id, channel: dto.channel, method, target: dto.target ?? null, result, detail, sentById: actor.userId },
    });
    this.audited(actor, 'update', id, { title: msg.title ?? 'Message', channel: dto.channel, note: `${result}${detail ? `: ${detail}` : ''}` });

    // module 8 — tell the promotion's author and the managers; a failed send is not announced.
    // The body carries counts only, never the recipients' emails or LINE ids.
    if (result !== 'failed') {
      const promo = await this.prisma.promotion.findUnique({ where: { id: msg.promotionId }, select: { title: true, authorId: true } }).catch(() => null);
      await this.outbox.emit('promo_message_sent', recipients([promo?.authorId, ...(await this.outbox.managerUserIds())], actor.userId), {
        refId: send.id, link: '/promotion-messages',
        title: `External message ${result === 'copied' ? 'copied for posting' : 'sent'}: ${promo?.title ?? 'promotion'}`,
        body: `${msg.title ?? 'Message'} · ${dto.channel.toUpperCase()}${detail ? ` · ${detail}` : ''}`,
      }).catch(() => 0);
    }
    return { result, detail };
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}
