import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { AgencyScoreService } from '../../agency/agency-score.service';
import { calcAgencyScore } from '../../agency/agency.service';
import { NotificationService } from '../../notification/notification.service';
import { CatchCron } from '../../common/catch-cron';
import {
  summariseEvents, reprocessPlan, unmatchedNotice, shortNote, foldAgencySales,
  NEEDS_ATTENTION, type BookingQueue,
} from './booking-events.rules';

export const BOOKING_EVENT_UNMATCHED = 'booking_event_unmatched';

/** payload ที่ระบบ Booking (booking.chaithanin.com) ส่งมา — เวอร์ชัน 1 */
export interface BookingEventPayload {
  id: string;
  type: 'booking.status_changed' | 'booking.ping';
  version: number;
  source: string;
  occurredAt: string;
  reason: string; // booking | hold_expired | admin_edit | replay | test
  project: string;
  room: { code: string; building: string; floor: string; type: string; size: string; sizeValue: number };
  fromStatus: string;
  toStatus: string;
  quota: string;
  price: number;
  bookingRef: string;
  agency: string;
  sale: string;
  byUser: { id: string; name: string; isAgency: boolean } | null;
}

export type BookingEventStatus = 'processed' | 'unmatched' | 'ignored' | 'failed';

export interface HandleResult {
  ok: true;
  eventId: string;
  duplicate: boolean;
  status: BookingEventStatus;
  agencyId: string | null;
  note?: string;
}

const SALE_STATUS = 'Booked';

@Injectable()
export class BookingWebhookService {
  private readonly logger = new Logger(BookingWebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly agencyScore: AgencyScoreService,
    private readonly config: ConfigService,
    private readonly notify: NotificationService,
  ) {}

  /** รับ event: เก็บ (idempotent ตาม id) แล้วอัปเดตยอดขายของเอเจนซี่ */
  async handle(payload: BookingEventPayload): Promise<HandleResult> {
    const existing = await this.prisma.bookingEvent.findUnique({ where: { id: payload.id } });
    if (existing) {
      // `received` means the row was written and processing never finished — the first attempt died
      // halfway. Reporting that as a duplicate is how an event used to be orphaned for good:
      // Booking's retry saw "already have it" and stopped, and nothing ever processed the row.
      if (existing.status === 'received') {
        const result = await this.process(existing.id);
        return { ok: true, eventId: payload.id, duplicate: true, ...result };
      }
      return { ok: true, eventId: payload.id, duplicate: true, status: existing.status as BookingEventStatus, agencyId: existing.agencyId };
    }
    const occurredAt = new Date(payload.occurredAt);
    const event = await this.prisma.bookingEvent.create({
      data: {
        id: payload.id,
        type: payload.type,
        reason: payload.reason ?? '',
        occurredAt: isNaN(occurredAt.getTime()) ? new Date() : occurredAt,
        project: payload.project ?? '',
        roomCode: payload.room?.code ?? '',
        fromStatus: payload.fromStatus ?? '',
        toStatus: payload.toStatus ?? '',
        quota: payload.quota || null,
        price: payload.price != null ? new Prisma.Decimal(payload.price) : null,
        agencyRef: payload.agency || null,
        saleName: payload.sale || null,
        bookingRef: payload.bookingRef || null,
        payload: payload as unknown as Prisma.InputJsonValue,
        status: 'received',
      },
    });
    const result = await this.process(event.id);
    return { ok: true, eventId: payload.id, duplicate: false, ...result };
  }

  /** ประมวลผล event ที่เก็บไว้แล้ว (เรียกซ้ำได้ เช่น หลังเพิ่มเอเจนซี่ที่ยังจับคู่ไม่ได้) */
  async process(eventId: string): Promise<{ status: BookingEventStatus; agencyId: string | null; note?: string }> {
    const event = await this.prisma.bookingEvent.findUniqueOrThrow({ where: { id: eventId } });
    const payload = event.payload as unknown as BookingEventPayload;
    const isSale = event.toStatus === SALE_STATUS && event.fromStatus !== SALE_STATUS;
    const isReversal = event.fromStatus === SALE_STATUS && event.toStatus !== SALE_STATUS;

    const finish = async (status: BookingEventStatus, agencyId: string | null, note?: string) => {
      await this.prisma.bookingEvent.update({
        where: { id: eventId },
        data: { status, agencyId, note: note ?? null, processedAt: new Date() },
      });
      return { status, agencyId, note };
    };

    if (event.status === 'processed') return { status: 'processed', agencyId: event.agencyId };
    if (!isSale && !isReversal) return finish('ignored', event.agencyId, `status ${event.fromStatus || '-'} → ${event.toStatus || '-'} has no sales impact`);

    let agency = await this.matchAgency([event.agencyRef, payload?.byUser?.isAgency ? payload.byUser.name : null]);
    if (!agency && isReversal) {
      // ยกเลิกการขาย: Booking ล้างชื่อเอเจนซี่แล้ว → ใช้เอเจนซี่จาก event ขายล่าสุดของห้องเดียวกัน
      const lastSale = await this.prisma.bookingEvent.findFirst({
        where: { project: event.project, roomCode: event.roomCode, status: 'processed', toStatus: SALE_STATUS, occurredAt: { lt: event.occurredAt } },
        orderBy: { occurredAt: 'desc' },
        include: { agency: true },
      });
      agency = lastSale?.agency ?? null;
    }
    if (!agency) return finish('unmatched', null, event.agencyRef ? `no agency with code/name "${event.agencyRef}"` : 'event has no agency reference');

    try {
      const delta = isSale ? 1 : -1;
      const total = Math.max(0, (agency.totalUnitsSold ?? 0) + delta);
      const since = new Date(Date.now() - 30 * 86400000);
      const recentSales = await this.prisma.bookingEvent.count({
        where: { agencyId: agency.id, status: 'processed', toStatus: SALE_STATUS, occurredAt: { gte: since }, id: { not: eventId } },
      });
      const projects = new Set(agency.mainProjects ?? []);
      if (isSale && event.project) projects.add(event.project);
      const data: Prisma.AgencyUpdateInput = {
        totalUnitsSold: total,
        lastUnitsSold: isSale ? recentSales + 1 : Math.max(0, recentSales),
        agencyScore: calcAgencyScore(total),
        mainProjects: [...projects],
        ...(isSale ? { sellsOurProjects: true, lastSaleDate: event.occurredAt } : {}),
      };
      const note = isSale ? `+1 unit → ${total}` : `-1 unit → ${total}`;
      // The event is marked processed in the same transaction as the agency's figures. Written
      // afterwards, a failure in between left the row `received` with the unit already counted,
      // so processing it again would count the same sale twice.
      await this.prisma.$transaction([
        this.prisma.agency.update({ where: { id: agency.id }, data }),
        this.prisma.bookingEvent.update({
          where: { id: eventId },
          data: { status: 'processed', agencyId: agency.id, note, processedAt: new Date() },
        }),
        this.prisma.auditLog.create({
          data: {
            action: 'update',
            entity: 'agency',
            entityId: agency.id,
            metadata: {
              source: 'booking-webhook',
              eventId,
              project: event.project,
              room: event.roomCode,
              change: isSale ? 'sale +1' : 'sale reversed -1',
              before: { totalUnitsSold: agency.totalUnitsSold ?? 0, lastSaleDate: agency.lastSaleDate },
              after: { totalUnitsSold: total, lastSaleDate: isSale ? event.occurredAt : agency.lastSaleDate },
            } as Prisma.InputJsonValue,
          },
        }),
      ]);
      // คะแนน 0-100 (ใช้ยอดขายใหม่) — ไม่ให้ล้มถ้าคำนวณไม่ได้
      this.agencyScore.calcScore(agency.id).catch((e) => this.logger.warn(`score recalc failed for ${agency.id}: ${e?.message ?? e}`));
      return { status: 'processed' as BookingEventStatus, agencyId: agency.id, note };
    } catch (e) {
      this.logger.error(`booking event ${eventId} failed: ${(e as Error).message}`);
      return finish('failed', agency.id, (e as Error).message.slice(0, 500));
    }
  }

  /** จับคู่เอเจนซี่จากรหัสหรือชื่อ (ไม่สนตัวพิมพ์ใหญ่/เล็ก) ตามลำดับที่ส่งมา */
  async matchAgency(refs: (string | null | undefined)[]) {
    for (const raw of refs) {
      const ref = String(raw ?? '').trim();
      if (!ref) continue;
      const hit = (await this.matchAgencies([ref])).get(ref.toLowerCase());
      if (hit) {
        return this.prisma.agency.findUnique({ where: { id: hit.id } });
      }
    }
    return null;
  }

  /**
   * The same rule as `matchAgency` — code or name, case-insensitive, active before inactive — for
   * many references in one query (the quotation report matches hundreds of rows at once). Keyed by
   * the lower-cased reference. `matchAgency` goes through here, so there is one rule, not two.
   */
  async matchAgencies(refs: (string | null | undefined)[]): Promise<Map<string, { id: string; name: string }>> {
    const keys = [...new Set(refs.map((r) => String(r ?? '').trim()).filter(Boolean))];
    const out = new Map<string, { id: string; name: string }>();
    if (!keys.length) return out;
    const candidates = await this.prisma.agency.findMany({
      where: { OR: [{ code: { in: keys, mode: 'insensitive' } }, { name: { in: keys, mode: 'insensitive' } }] },
      select: { id: true, name: true, code: true, status: true },
      orderBy: { status: 'asc' }, // active ก่อน inactive
    });
    for (const k of keys) {
      const lk = k.toLowerCase();
      const hit = candidates.find((a) => a.code?.toLowerCase() === lk || a.name?.toLowerCase() === lk);
      if (hit) out.set(lk, { id: hit.id, name: hit.name });
    }
    return out;
  }

  /** ทะเบียนเอเจนซี่สำหรับระบบ Booking (ค้นหาจากรหัส/ชื่อ) — เฉพาะฟิลด์ที่จำเป็น */
  async directory(params: { q?: string; limit?: number; includeInactive?: boolean }) {
    const q = String(params.q ?? '').trim();
    const rows = await this.prisma.agency.findMany({
      where: {
        ...(params.includeInactive ? {} : { status: 'active' }),
        ...(q ? { OR: [{ code: { contains: q, mode: 'insensitive' } }, { name: { contains: q, mode: 'insensitive' } }] } : {}),
      },
      orderBy: [{ status: 'asc' }, { name: 'asc' }],
      take: Math.min(Math.max(params.limit ?? 50, 1), 500),
      select: { code: true, name: true, status: true, tier: true, level: true, province: true, zone: true, phone: true, agreementActive: true, agreementExpiry: true, updatedAt: true },
    });
    return rows;
  }

  async list(params: { agencyId?: string; status?: string; limit?: number }) {
    return this.prisma.bookingEvent.findMany({
      where: {
        ...(params.agencyId ? { agencyId: params.agencyId } : {}),
        ...(params.status ? { status: params.status } : {}),
      },
      orderBy: { occurredAt: 'desc' },
      take: Math.min(params.limit ?? 100, 500),
      include: { agency: { select: { id: true, code: true, name: true } } },
    });
  }

  /** Counts by status, plus how many events are still waiting on a person. */
  async summary(): Promise<BookingQueue> {
    const groups = await this.prisma.bookingEvent.groupBy({ by: ['status'], _count: { _all: true } });
    const counts: Record<string, number> = {};
    for (const g of groups) counts[g.status] = g._count._all;
    const last = await this.prisma.bookingEvent.findFirst({ orderBy: { receivedAt: 'desc' }, select: { receivedAt: true } });
    return summariseEvents(counts, {
      lastReceivedAt: last?.receivedAt ?? null,
      configured: !!(this.config.get<string>('BOOKING_WEBHOOK_SECRET') ?? '').trim(),
    });
  }

  /**
   * The events still waiting on a person, newest first.
   *
   * The payload is deliberately left out: what an operator needs is which unit
   * and which agency name Booking sent, so they can correct the register — not
   * the body of the message.
   */
  async listAttention(limit = 100): Promise<{
    id: string; status: string; project: string; roomCode: string; quota: string | null;
    price: string | null; agencyRef: string | null; saleName: string | null;
    bookingRef: string | null; fromStatus: string; toStatus: string;
    note: string; occurredAt: string;
  }[]> {
    const rows = await this.prisma.bookingEvent.findMany({
      where: { status: { in: NEEDS_ATTENTION } },
      orderBy: { occurredAt: 'desc' },
      take: Math.min(Math.max(limit, 1), 500),
      select: {
        id: true, status: true, project: true, roomCode: true, quota: true, price: true,
        agencyRef: true, saleName: true, bookingRef: true, fromStatus: true, toStatus: true,
        note: true, occurredAt: true,
      },
    });
    return rows.map((r) => ({
      ...r,
      price: r.price != null ? String(r.price) : null,
      note: shortNote(r.note),
      occurredAt: r.occurredAt.toISOString(),
    }));
  }

  /**
   * The units Booking says this agency sold, room by room, net of reversals — beside the running
   * total the webhook keeps on the agency, so the page can show both and a difference is visible.
   */
  async agencySales(agencyId: string) {
    const [events, agency] = await Promise.all([
      this.prisma.bookingEvent.findMany({
        where: { agencyId, status: 'processed', OR: [{ toStatus: SALE_STATUS }, { fromStatus: SALE_STATUS }] },
        select: {
          id: true, project: true, roomCode: true, fromStatus: true, toStatus: true, occurredAt: true,
          quota: true, price: true, saleName: true, bookingRef: true,
        },
      }),
      this.prisma.agency.findUnique({ where: { id: agencyId }, select: { totalUnitsSold: true, lastSaleDate: true } }),
    ]);
    const units = foldAgencySales(events, SALE_STATUS);
    const byProject: Record<string, number> = {};
    for (const u of units) byProject[u.project] = (byProject[u.project] ?? 0) + 1;
    return {
      units,
      byProject,
      totalUnitsSold: agency?.totalUnitsSold ?? null,
      lastSaleDate: agency?.lastSaleDate ?? null,
    };
  }

  /** ประมวลผลซ้ำทุก event ที่ยังจับคู่ไม่ได้ (หลังเพิ่ม/แก้ชื่อเอเจนซี่) */
  async reprocessUnmatched(ids?: string[], userId?: string): Promise<{ scanned: number; processed: number; skipped: number }> {
    const rows = await this.prisma.bookingEvent.findMany({
      where: ids?.length ? { id: { in: ids } } : { status: { in: NEEDS_ATTENTION } },
      orderBy: { occurredAt: 'asc' },
      select: { id: true, status: true },
    });
    const { reprocess, skipped } = reprocessPlan(rows);
    let processed = 0;
    for (const id of reprocess) {
      const res = await this.process(id);
      if (res.status === 'processed') processed++;
    }
    // History (owner, 2026-12-01): who pressed Reprocess and what it did. Each matched event also
    // writes its own `agency` row above (source booking-webhook). Fire-and-forget.
    if (userId) try {
      void this.prisma.auditLog.create({
        data: {
          userId, action: 'update', entity: 'booking_event',
          metadata: { via: 'reprocess_unmatched', scanned: reprocess.length, processed, skipped: skipped.length, chosen: ids?.length ?? 0 } as Prisma.InputJsonValue,
        },
      }).catch(() => undefined);
    } catch { /* never fail the reprocess because of its History row */ }
    return { scanned: reprocess.length, processed, skipped: skipped.length };
  }

  /**
   * Tells the people who can act, once a day.
   *
   * An unmatched event is a unit sold that no agency has been credited for, and
   * the fix is outside this queue: correct the agency's code or name so the
   * register matches what Booking sends. Until somebody does, nothing here
   * changes on its own, so the reminder repeats rather than firing once.
   */
  @Cron('40 8 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async announceUnmatched(): Promise<number> {
    const q = await this.summary();
    const notice = unmatchedNotice(q);
    /**
     * Logged either way, including the quiet day.
     *
     * This method used to report only to the bell: it computed the summary, told the admins in-app,
     * and left no trace on the server. So "is any unit sold with nobody credited for it?" could
     * only be answered by signing in as an admin and looking — and `BookingWebhookService` wrote
     * nothing at all for thirty days, which is indistinguishable from a clean queue.
     *
     * This is the one queue in the product where the consequence is money: an unmatched event is a
     * unit sold that no agency's figures or score include. A number that nobody can read is the
     * reason that goes unnoticed. The nothing-to-report branch logs too, so the absence of a line
     * means the JOB did not run rather than the queue being empty — see automation/cron-health.
     */
    this.logger.log(
      notice
        ? `announceUnmatched: ${q.unmatched} matched no agency, ${q.failed} failed, ${q.received} unfinished`
        : 'announceUnmatched: nothing needs attention',
    );
    if (!notice) return 0;
    const admins = await this.prisma.user.findMany({
      where: { role: { in: ['admin', 'super_admin'] as never }, isActive: true },
      select: { id: true },
    });
    for (const a of admins) {
      await this.notify
        .createInAppFor(BOOKING_EVENT_UNMATCHED, a.id, notice.title, notice.body, 'booking_event', '/booking-events')
        .catch(() => {});
    }
    this.logger.log(`announceUnmatched: ${admins.length} admin(s) told`);
    return admins.length;
  }
}
