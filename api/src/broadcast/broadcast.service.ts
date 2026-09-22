import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationGate } from '../notification-gate/notification-gate.service';

// Core broadcast sending — shared by BroadcastController (manual send) and
// BroadcastScheduler (automated scheduled/recurring sends).
@Injectable()
export class BroadcastService {
  private readonly logger = new Logger(BroadcastService.name);

  constructor(
    private readonly db: PrismaService,
    private readonly config: ConfigService,
    private readonly gate: NotificationGate,
  ) {}

  /** Broadcasts are LINE only; the LINE master switch stops them — manual or scheduled (owner, 2026-09-22). */
  lineOn(): Promise<boolean> {
    return this.gate.channelOn('line');
  }

  // ส่ง broadcast จริงผ่าน LINE multicast.
  // keepActive=true → recurring: ไม่ปิดเป็น 'sent' ถาวร แต่คง 'scheduled' ให้ยิงรอบถัดไปได้
  async sendBroadcast(id: string, userId: string | null, opts: { keepActive?: boolean } = {}) {
    if (!(await this.lineOn())) {
      throw new BadRequestException('LINE is switched off for everyone on the Notification Center page — the broadcast was not sent.');
    }
    const broadcast = await this.db.broadcast.findUniqueOrThrow({ where: { id } });

    await this.db.broadcast.update({ where: { id }, data: { status: 'sending' } });

    // recipients: agency vs employee. agency มี lineUserId ต่างหาก (ผูกผ่าน bot); ไม่มี BroadcastRecipient FK จึงไม่บันทึกรายตัว
    const isAgency = broadcast.recipientType === 'agency';
    const empWhere = this.buildEmployeeWhere(broadcast.recipientType, broadcast.recipientIds, broadcast.recipientFilter as any);
    const agencyWhere = broadcast.recipientIds?.length ? { id: { in: broadcast.recipientIds } } : {};
    const recipients: { id: string; lineUserId: string }[] = isAgency
      ? (await this.db.agency.findMany({
          where: { lineUserId: { not: null }, ...agencyWhere },
          select: { id: true, lineUserId: true },
        })).map((a) => ({ id: a.id, lineUserId: a.lineUserId! }))
      : (await this.db.employee.findMany({
          where: { ...empWhere, lineUserId: { not: null } },
          select: { id: true, lineUserId: true },
        })).map((e) => ({ id: e.id, lineUserId: e.lineUserId! }));

    // Diagnostics so "0 sent" tells the user WHY (wrong audience vs. nobody linked):
    //   matchedTotal = people in this audience regardless of LINE
    //   totalLinked  = everyone in the system who has linked LINE (proves links persisted)
    const matchedTotal = isAgency
      ? await this.db.agency.count({ where: agencyWhere })
      : await this.db.employee.count({ where: empWhere });
    const totalLinked = isAgency
      ? await this.db.agency.count({ where: { lineUserId: { not: null } } })
      : await this.db.employee.count({ where: { lineUserId: { not: null } } });

    const token = this.config.get<string>('LINE_CHANNEL_ACCESS_TOKEN', '');
    const message = this.buildLineMessage(broadcast);

    let sentCount = 0;
    let failedCount = 0;
    const batchSize = 500; // LINE multicast limit per call

    for (let i = 0; i < recipients.length; i += batchSize) {
      const batch = recipients.slice(i, i + batchSize);
      const lineUserIds = batch.map((e) => e.lineUserId);
      try {
        if (token) {
          const res = await fetch('https://api.line.me/v2/bot/message/multicast', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ to: lineUserIds, messages: [message] }),
          });
          if (!res.ok) {
            const err = await res.text();
            this.logger.error(`LINE multicast failed: ${err}`);
            failedCount += batch.length;
          } else {
            sentCount += batch.length;
          }
        } else {
          sentCount += batch.length; // dev mode — simulate
        }

        // per-recipient tracking รองรับเฉพาะ employee (FK employees); agency ข้าม
        if (!isAgency) {
          await this.db.broadcastRecipient.createMany({
            data: batch.map((e) => ({ broadcastId: id, employeeId: e.id, lineUserId: e.lineUserId, status: 'sent', sentAt: new Date() })),
            skipDuplicates: true,
          });
        }
      } catch (err) {
        this.logger.error(`Send batch error: ${String(err)}`);
        failedCount += batch.length;
      }
    }

    const now = new Date();
    // recurring → คง 'scheduled' ให้รอบถัดไปทำงาน; one-time → 'sent'/'failed'
    const finalStatus = opts.keepActive
      ? 'scheduled'
      : sentCount > 0 ? 'sent' : 'failed';
    const updated = await this.db.broadcast.update({
      where: { id },
      data: {
        status: finalStatus,
        sentAt: now,
        lastRunAt: now,
        // recurring: สะสมยอด; one-time: ตั้งค่า
        sentCount: opts.keepActive ? broadcast.sentCount + sentCount : sentCount,
        failedCount: opts.keepActive ? broadcast.failedCount + failedCount : failedCount,
        deliveredCount: opts.keepActive ? broadcast.deliveredCount + sentCount : sentCount,
      },
    });

    await this.db.broadcastLog.create({
      data: {
        broadcastId: id,
        action: opts.keepActive ? 'auto_sent_recurring' : 'sent',
        userId,
        detail: `Sent ${sentCount}, failed ${failedCount}${opts.keepActive ? ' (automatic)' : ''}`,
      },
    });

    return { ok: true, sentCount, failedCount, status: updated.status, matchedTotal, withLine: recipients.length, totalLinked };
  }

  buildEmployeeWhere(
    recipientType: string,
    recipientIds: string[],
    filter?: { zone?: string; teamId?: string },
  ) {
    if (recipientType === 'individual' && recipientIds.length > 0) {
      return { id: { in: recipientIds } };
    }
    const where: any = {};
    if (recipientType === 'sale') where.position = 'sales';
    else if (recipientType === 'closer') where.position = 'closer';
    else if (recipientType === 'admin') where.user = { is: { role: 'admin' } };
    if (filter?.zone) where.zone = filter.zone;
    if (filter?.teamId) where.teamId = filter.teamId;
    return where;
  }

  buildLineMessage(broadcast: { title: string; content: string; imageUrl?: string | null; priority: string; type: string; buttons?: any }) {
    const priorityEmoji: Record<string, string> = { low: '🔵', normal: '📢', high: '🔴', critical: '🚨' };
    const emoji = priorityEmoji[broadcast.priority] ?? '📢';
    if (broadcast.imageUrl) {
      return { type: 'image', originalContentUrl: broadcast.imageUrl, previewImageUrl: broadcast.imageUrl };
    }
    const text = `${emoji} ${broadcast.title}\n\n${broadcast.content}`;
    return { type: 'text', text: text.slice(0, 4999) };
  }
}
