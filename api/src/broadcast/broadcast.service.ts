import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Broadcast } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { AudienceOptions, LineContactService } from '../line-contact/line-contact.service';
import { isLineUserId } from '../line-rich-menu/rich-menu.definitions';

/** `recipientType` of an announcement that goes to the LINE audience chosen on the form. */
export const AUDIENCE_RECIPIENTS = 'audience';
/** "Executive": the people who run the company in this system, not a job title. */
const EXECUTIVE_ROLES = ['manager', 'admin', 'super_admin'];
/** The statuses an announcement can be sent from. */
export const SENDABLE = ['draft', 'approved', 'scheduled', 'failed'];

interface Recipient { employeeId: string | null; lineContactId: string | null; lineUserId: string; matchedRoles: string[] }

const audienceOf = (b: { audienceType?: string | null; audienceFilter?: unknown; includeUnclassified?: boolean | null; type?: string }): AudienceOptions => ({
  audienceType: b.audienceType ?? 'all',
  audienceFilter: (b.audienceFilter ?? undefined) as Record<string, unknown> | undefined,
  includeUnclassified: !!b.includeUnclassified,
  broadcastType: b.type,
});

/**
 * Saved before the audience decided anything: it says "all staff" and "customers" at once. Neither
 * is safe to guess, so a person opens it and says which. (None was waiting on production when this
 * was written, 2026-12-07.)
 */
export const unclearAudience = (b: { recipientType: string; audienceType?: string | null }) =>
  b.recipientType === 'all' && !!b.audienceType && b.audienceType !== 'all';
const UNCLEAR_AUDIENCE = 'It is not clear who this announcement is for. Open Edit, check the recipients and save it, then send.';

// Core broadcast sending — shared by BroadcastController (manual send) and
// BroadcastScheduler (automated scheduled/recurring sends).
@Injectable()
export class BroadcastService {
  private readonly logger = new Logger(BroadcastService.name);

  constructor(
    private readonly db: PrismaService,
    private readonly config: ConfigService,
    private readonly gate: NotificationGate,
    private readonly contacts: LineContactService,
  ) {}

  /** Broadcasts are LINE only; the LINE master switch stops them — manual or scheduled (owner, 2026-09-22). */
  lineOn(): Promise<boolean> {
    return this.gate.channelOn('line');
  }

  /** Refuse an audience this person may not write to, when the announcement is saved rather than when it is sent. */
  assertAudience(user: { role: string }, b: { recipientType?: string; audienceType?: string; audienceFilter?: unknown; includeUnclassified?: boolean; type?: string }) {
    if (b.recipientType !== AUDIENCE_RECIPIENTS) return;
    this.contacts.assertMayTarget(user as never, audienceOf(b));
  }

  /** What the send would refuse about its recipients, asked while the person who submits it is still there to fix it. */
  assertReady(user: { role: string }, b: Broadcast) {
    this.assertAudience(user, b);
    if (unclearAudience(b)) throw new BadRequestException(UNCLEAR_AUDIENCE);
    if (b.recipientType !== AUDIENCE_RECIPIENTS && b.recipientType !== 'agency') this.buildEmployeeWhere(b.recipientType, b.recipientIds);
  }

  // ส่ง broadcast จริงผ่าน LINE multicast.
  // keepActive=true → recurring: ไม่ปิดเป็น 'sent' ถาวร แต่คง 'scheduled' ให้ยิงรอบถัดไปได้
  // dueSince = lastRunAt ที่ scheduler เห็นตอนตัดสินว่าถึงรอบ — กันสองเครื่องยิงรอบเดียวกัน
  async sendBroadcast(id: string, userId: string | null, opts: { keepActive?: boolean; dueSince?: Date | null } = {}) {
    if (!(await this.lineOn())) {
      throw new BadRequestException('LINE is switched off for everyone on the Notification Center page — the broadcast was not sent.');
    }
    const broadcast = await this.db.broadcast.findUniqueOrThrow({ where: { id } });
    // Who it goes to is settled, and may be refused, before anything is marked as sending.
    const { recipients, matchedTotal, totalLinked } = await this.recipientsOf(broadcast, userId);

    // One sender per run: two servers (or two clicks) that both found it due cannot both send it. And
    // only as it was read above: an edit saved since then would leave the record saying other words.
    const claimed = await this.db.broadcast.updateMany({
      where: { id, status: { in: SENDABLE }, updatedAt: broadcast.updatedAt, ...(opts.dueSince !== undefined ? { lastRunAt: opts.dueSince } : {}) },
      data: { status: 'sending' },
    });
    if (!claimed.count) throw new ConflictException('This announcement is already being sent, or changed a moment ago. Reload the page to see it.');

    const token = this.config.get<string>('LINE_CHANNEL_ACCESS_TOKEN', '');
    const messages = this.buildLineMessages(broadcast);

    // LINE checks the whole request, so one hand-typed id would lose the message for everybody in it.
    const good = recipients.filter((r) => isLineUserId(r.lineUserId));
    const bad = recipients.filter((r) => !isLineUserId(r.lineUserId));
    let sentCount = 0;
    let failedCount = bad.length;
    if (bad.length) await this.record(id, bad, 'Not a LINE user id');
    const batchSize = 500; // LINE multicast limit per call

    for (let i = 0; i < good.length; i += batchSize) {
      const batch = good.slice(i, i + batchSize);
      let error: string | null = null;
      try {
        if (token) { // no token = dev mode — simulate
          const res = await fetch('https://api.line.me/v2/bot/message/multicast', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ to: batch.map((r) => r.lineUserId.trim()), messages }),
          });
          if (!res.ok) error = `LINE ${res.status}: ${(await res.text()).slice(0, 300)}`;
        }
      } catch (err) {
        error = String(err).slice(0, 300);
      }
      if (error) {
        this.logger.error(`LINE multicast failed: ${error}`);
        failedCount += batch.length;
      } else {
        sentCount += batch.length;
      }
      await this.record(id, batch, error);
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
        // recurring: สะสมยอด; one-time: ตั้งค่า. LINE does not report who received or read a
        // multicast, so nothing is written to deliveredCount / readCount.
        sentCount: opts.keepActive ? broadcast.sentCount + sentCount : sentCount,
        failedCount: opts.keepActive ? broadcast.failedCount + failedCount : failedCount,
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

  /**
   * Who this announcement goes to (2026-12-07).
   *
   * `recipientType: 'audience'` means the LINE audience chosen on the form, resolved by the same
   * code that counted and previewed it there. Until now the sender read only `recipientType`, and
   * the New Announcement steps always saved that as 'all': an announcement for customers or
   * agencies would have gone to every member of staff with LINE, and to no customer.
   *
   * Every other value keeps its meaning: groups of staff, or agencies linked by code. 'all' is all
   * STAFF and stays so - an announcement saved before this must never start reaching customers.
   *
   * Diagnostics so "0 sent" tells the user WHY (wrong audience vs. nobody linked):
   *   matchedTotal = people in this audience regardless of LINE
   *   totalLinked  = everyone in the system who has linked LINE (proves links persisted)
   */
  private async recipientsOf(b: Broadcast, userId: string | null): Promise<{ recipients: Recipient[]; matchedTotal: number; totalLinked: number }> {
    if (b.recipientType === AUDIENCE_RECIPIENTS) {
      await this.assertSender(b, userId);
      const found = await this.contacts.findAudience(audienceOf(b));
      return {
        recipients: found.contacts.map((c) => ({ employeeId: c.employeeId, lineContactId: c.lineContactId, lineUserId: c.lineUserId, matchedRoles: c.matchedRoles })),
        matchedTotal: found.total, totalLinked: found.total,
      };
    }
    if (unclearAudience(b)) throw new BadRequestException(UNCLEAR_AUDIENCE);

    if (b.recipientType === 'agency') {
      const where = b.recipientIds?.length ? { id: { in: b.recipientIds } } : {};
      const [rows, matchedTotal, totalLinked] = await Promise.all([
        this.db.agency.findMany({ where: { lineUserId: { not: null }, ...where }, select: { lineUserId: true } }),
        this.db.agency.count({ where }),
        this.db.agency.count({ where: { lineUserId: { not: null } } }),
      ]);
      return { recipients: rows.map((a) => ({ employeeId: null, lineContactId: null, lineUserId: a.lineUserId!, matchedRoles: ['agency'] })), matchedTotal, totalLinked };
    }
    const where = this.buildEmployeeWhere(b.recipientType, b.recipientIds, b.recipientFilter as any);
    const [rows, matchedTotal, totalLinked] = await Promise.all([
      this.db.employee.findMany({ where: { ...where, lineUserId: { not: null } }, select: { id: true, lineUserId: true } }),
      this.db.employee.count({ where }),
      this.db.employee.count({ where: { lineUserId: { not: null } } }),
    ]);
    return { recipients: rows.map((e) => ({ employeeId: e.id, lineContactId: null, lineUserId: e.lineUserId!, matchedRoles: [] })), matchedTotal, totalLinked };
  }

  /**
   * The audience rules, for whoever is behind this send: the person pressing Send (or who scheduled
   * it), or the person whose approval it still carries. An approval counts only while the
   * announcement is approved - one sent back to draft has lost it.
   */
  private async assertSender(b: Broadcast, userId: string | null) {
    const approver = ['approved', 'scheduled'].includes(b.status) ? b.approvedById : null;
    const ids = [...new Set([userId, approver].filter((x): x is string => !!x))];
    const people = ids.length ? await this.db.user.findMany({ where: { id: { in: ids }, isActive: true }, select: { role: true } }) : [];
    let refusal: unknown = new ForbiddenException('Nobody with permission is behind this announcement.');
    for (const p of people) {
      try { this.contacts.assertMayTarget(p, audienceOf(b)); return; } catch (e) { refusal = e; }
    }
    throw refusal;
  }

  /** One row per person we can name. An agency linked by code has no contact or staff record to point at. */
  private async record(broadcastId: string, people: Recipient[], error: string | null) {
    const rows = people.filter((p) => p.employeeId || p.lineContactId);
    if (!rows.length) return;
    try {
      // a second try that worked: the row of the first one says failed, and one row per person is kept
      if (!error) {
        await this.db.broadcastRecipient.updateMany({
          where: { broadcastId, status: 'failed', lineUserId: { in: rows.map((p) => p.lineUserId) } }, data: { status: 'sent', sentAt: new Date(), error: null },
        });
      }
      await this.db.broadcastRecipient.createMany({
        data: rows.map((p) => ({
          broadcastId, employeeId: p.employeeId, lineContactId: p.lineContactId, lineUserId: p.lineUserId, matchedRoles: p.matchedRoles,
          status: error ? 'failed' : 'sent', sentAt: error ? null : new Date(), error,
        })),
        skipDuplicates: true,
      });
    } catch (e) { this.logger.error(`Recipient rows not saved: ${String(e)}`); } // it was sent; the counts still say so
  }

  /**
   * The staff a group means. A group this does not know is refused: it used to fall through to no
   * condition at all, so "Executive", and "Select Individuals" with nobody selected, meant everybody.
   */
  buildEmployeeWhere(
    recipientType: string,
    recipientIds: string[],
    filter?: { zone?: string; teamId?: string } | null,
  ) {
    if (recipientType === 'individual') {
      if (!recipientIds?.length) throw new BadRequestException('Choose at least one person to send this to.');
      return { id: { in: recipientIds } };
    }
    const where: any = { isActive: true };
    if (recipientType === 'sale') where.position = 'sales';
    else if (recipientType === 'closer') where.position = 'closer';
    else if (recipientType === 'admin') where.user = { is: { role: 'admin' } };
    else if (recipientType === 'executive') where.user = { is: { role: { in: EXECUTIVE_ROLES } } };
    else if (recipientType !== 'all') throw new BadRequestException(`Unknown recipient group "${recipientType}"`);
    if (filter?.zone) where.zone = filter.zone;
    if (filter?.teamId) where.teamId = filter.teamId;
    return where;
  }

  /** The message, and the picture after it. The picture used to REPLACE the message, so its words never arrived. */
  buildLineMessages(broadcast: { title: string; content: string; imageUrl?: string | null; priority: string }) {
    const priorityEmoji: Record<string, string> = { low: '🔵', normal: '📢', high: '🔴', critical: '🚨' };
    const emoji = priorityEmoji[broadcast.priority] ?? '📢';
    const text = `${emoji} ${broadcast.title}\n\n${broadcast.content}`;
    return [
      { type: 'text', text: text.slice(0, 4999) },
      ...(broadcast.imageUrl ? [{ type: 'image', originalContentUrl: broadcast.imageUrl, previewImageUrl: broadcast.imageUrl }] : []),
    ];
  }
}
