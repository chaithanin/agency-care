import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AgencyScoreService } from '../../agency/agency-score.service';
import { calcAgencyScore } from '../../agency/agency.service';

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
  ) {}

  /** รับ event: เก็บ (idempotent ตาม id) แล้วอัปเดตยอดขายของเอเจนซี่ */
  async handle(payload: BookingEventPayload): Promise<HandleResult> {
    const existing = await this.prisma.bookingEvent.findUnique({ where: { id: payload.id } });
    if (existing) {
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
      await this.prisma.$transaction([
        this.prisma.agency.update({ where: { id: agency.id }, data }),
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
      const done = await finish('processed', agency.id, isSale ? `+1 unit → ${total}` : `-1 unit → ${total}`);
      // คะแนน 0-100 (ใช้ยอดขายใหม่) — ไม่ให้ล้มถ้าคำนวณไม่ได้
      this.agencyScore.calcScore(agency.id).catch((e) => this.logger.warn(`score recalc failed for ${agency.id}: ${e?.message ?? e}`));
      return done;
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
      const agency = await this.prisma.agency.findFirst({
        where: { OR: [{ code: { equals: ref, mode: 'insensitive' } }, { name: { equals: ref, mode: 'insensitive' } }] },
        orderBy: { status: 'asc' }, // active ก่อน inactive
      });
      if (agency) return agency;
    }
    return null;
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

  async stats() {
    const groups = await this.prisma.bookingEvent.groupBy({ by: ['status'], _count: { _all: true } });
    const counts: Record<string, number> = {};
    for (const g of groups) counts[g.status] = g._count._all;
    const last = await this.prisma.bookingEvent.findFirst({ orderBy: { receivedAt: 'desc' }, select: { receivedAt: true, type: true } });
    return { counts, lastReceivedAt: last?.receivedAt ?? null };
  }

  /** ประมวลผลซ้ำทุก event ที่ยังจับคู่ไม่ได้ (หลังเพิ่ม/แก้ชื่อเอเจนซี่) */
  async reprocessUnmatched(): Promise<{ scanned: number; processed: number }> {
    const rows = await this.prisma.bookingEvent.findMany({ where: { status: { in: ['unmatched', 'failed'] } }, orderBy: { occurredAt: 'asc' }, select: { id: true } });
    let processed = 0;
    for (const r of rows) {
      const res = await this.process(r.id);
      if (res.status === 'processed') processed++;
    }
    return { scanned: rows.length, processed };
  }
}
