import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { businessInstants, dayRangeFilter } from '../../common/day-range';
import { RealtimeGateway } from '../../realtime/realtime.gateway';
import { OutboxService } from '../../notification-outbox/outbox.service';
import { recipients } from '../../notification-outbox/emit.rules';
import { DiscountDecisionOutboxService } from './discount-decision-outbox.service';
import {
  closeFromIssuedQuotation, decisionEventId, validateDecision, type DecisionInput, type DiscountRequestInput,
} from './agency-activity.rules';

export const DISCOUNT_RESOURCE = 'agency-discount-requests';
export const AUDIT_ENTITY = 'agency_discount_request';

/** ผู้ที่ต้องรู้เมื่อมีคำขอส่วนลด / กิจกรรมเอเจนซี่: ผู้อนุมัติ (admin/closer ขึ้นไป) + แผนก Agency Support */
export const AGENCY_SUPPORT_DEPT = 'AGENCY_SUPPORT';
export const APPROVER_ROLES = ['manager', 'super_admin', 'admin', 'closer'] as const;

export interface Actor { id: string; name?: string | null; role?: string }

const fmtBaht = (n: number | null | undefined) => (n == null ? '-' : `฿${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`);

@Injectable()
export class DiscountRequestService {
  private readonly logger = new Logger(DiscountRequestService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly outbox: OutboxService,
    private readonly delivery: DiscountDecisionOutboxService,
  ) {}

  /** ผู้รับแจ้งเตือนกิจกรรมเอเจนซี่ (active เท่านั้น) */
  async recipientUserIds(): Promise<string[]> {
    const rows = await this.prisma.user.findMany({
      where: {
        isActive: true,
        OR: [
          { role: { in: [...APPROVER_ROLES] } },
          { employee: { is: { department: { is: { code: AGENCY_SUPPORT_DEPT } } } } },
        ],
      },
      select: { id: true },
    }).catch(() => []);
    return recipients(rows.map((r) => r.id));
  }

  /**
   * บันทึกคำขอส่วนลดจาก event (เรียกจาก BookingWebhookService) — idempotent ตาม requestId:
   * คำขอเดิมส่งซ้ำ (event id ใหม่) ไม่สร้างแถวใหม่และไม่แจ้งเตือนซ้ำ; ถ้ารอบก่อนจับคู่เอเจนซี่ไม่ได้ เติม agencyId ให้
   */
  async ingest(input: DiscountRequestInput, ctx: { eventId: string; occurredAt: Date; agencyId: string | null; agencyName?: string | null }) {
    const existing = await this.prisma.agencyDiscountRequest.findUnique({ where: { requestId: input.requestId } });
    if (existing) {
      if (!existing.agencyId && ctx.agencyId) {
        await this.prisma.agencyDiscountRequest.update({ where: { id: existing.id }, data: { agencyId: ctx.agencyId } });
        this.realtime.emitChange(DISCOUNT_RESOURCE);
      }
      return { created: false, id: existing.id };
    }
    const row = await this.prisma.agencyDiscountRequest.create({
      data: {
        requestId: input.requestId,
        eventId: ctx.eventId,
        agencyId: ctx.agencyId,
        agencyRef: input.agencyRef,
        agencyUserName: input.agencyUserName,
        quotationNo: input.quotationNo,
        project: input.project,
        roomCode: input.roomCode,
        quota: input.quota,
        standardPrice: input.standardPrice != null ? new Prisma.Decimal(input.standardPrice) : null,
        requestedDiscount: new Prisma.Decimal(input.requestedDiscount),
        customerName: input.customerName,
        requestedAt: ctx.occurredAt,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        action: 'create',
        entity: AUDIT_ENTITY,
        entityId: row.id,
        metadata: { source: 'booking-webhook', eventId: ctx.eventId, requestId: input.requestId, requestedDiscount: input.requestedDiscount } as Prisma.InputJsonValue,
      },
    }).catch(() => {});
    this.realtime.emitChange(DISCOUNT_RESOURCE);

    // AC-01: แจ้งเตือนทันที (in-app + balloon toast) — ไม่ให้ปัญหาแจ้งเตือนทำให้ webhook ล้ม
    const agencyLabel = ctx.agencyName || input.agencyRef || 'Unknown agency';
    const unit = [input.project, input.roomCode].filter(Boolean).join(' · ');
    this.recipientUserIds()
      .then((ids) => this.outbox.emit('agency_discount_requested', ids, {
        refId: input.requestId,
        title: `Discount request · ${agencyLabel}`,
        body: `${input.customerName ?? '-'} · ${unit || '-'}\nRequested ${fmtBaht(input.requestedDiscount)} off ${fmtBaht(input.standardPrice)}`,
        link: `/agency-care/discount-requests?status=pending`,
        live: true,
      }))
      .catch((e) => this.logger.warn(`discount request notify failed: ${(e as Error).message}`));
    return { created: true, id: row.id };
  }

  /**
   * agency.quotation_issued ที่มี discountRequestId → คำขอนั้นได้รับอนุมัติและถูกใช้ออกใบใน Booking แล้ว
   * ถ้าฝั่งเรายัง pending (ตัดสินในหน้า Booking ซึ่งไม่ส่งผลมาหาเรา) ปิดคำขอตามส่วนลดในใบ ไม่ส่งอะไรกลับ Booking
   */
  async markUsedByQuotation(requestId: string, issued: { eventId: string; quotationNo: string | null; discount: number | null }) {
    const row = await this.prisma.agencyDiscountRequest.findUnique({ where: { requestId } });
    if (!row) return { found: false };
    const plan = closeFromIssuedQuotation({ status: row.status, requestedDiscount: Number(row.requestedDiscount) }, issued);
    if (plan.close) {
      const res = await this.prisma.agencyDiscountRequest.updateMany({
        where: { id: row.id, status: 'pending' },
        data: {
          status: plan.close.status,
          approvedDiscount: plan.close.approvedDiscount != null ? new Prisma.Decimal(plan.close.approvedDiscount) : null,
          decidedByName: 'Booking (Quotation Approvals)',
          decidedAt: new Date(),
          usedQuotationNo: plan.usedQuotationNo,
          deliveryStatus: 'decided_in_booking',
          deliveryError: 'Decided in Booking — no decision was sent from Agency Care',
        },
      });
      if (res.count === 1) {
        await this.prisma.auditLog.create({
          data: {
            action: 'update', entity: AUDIT_ENTITY, entityId: row.id,
            metadata: { source: 'booking-webhook', eventId: issued.eventId, change: 'closed: decided in Booking and used for a quotation', after: plan.close, quotationNo: plan.usedQuotationNo } as Prisma.InputJsonValue,
          },
        }).catch(() => {});
        this.realtime.emitChange(DISCOUNT_RESOURCE);
        return { found: true, closed: true };
      }
    }
    if (plan.usedQuotationNo && row.usedQuotationNo !== plan.usedQuotationNo) {
      await this.prisma.agencyDiscountRequest.update({ where: { id: row.id }, data: { usedQuotationNo: plan.usedQuotationNo } });
      this.realtime.emitChange(DISCOUNT_RESOURCE);
    }
    return { found: true, closed: false };
  }

  async list(params: { status?: string; agencyId?: string; q?: string; from?: string; to?: string; limit?: number; offset?: number }) {
    const where: Prisma.AgencyDiscountRequestWhereInput = {};
    if (params.status) where.status = params.status;
    if (params.agencyId) where.agencyId = params.agencyId;
    // Bangkok days; an end left empty is open, as on every other list with From and To
    const requested = businessInstants(dayRangeFilter(params.from, params.to, 'The dates requested'));
    if (requested) where.requestedAt = requested;
    const q = String(params.q ?? '').trim();
    if (q) {
      where.OR = [
        { agencyRef: { contains: q, mode: 'insensitive' } },
        { customerName: { contains: q, mode: 'insensitive' } },
        { project: { contains: q, mode: 'insensitive' } },
        { roomCode: { contains: q, mode: 'insensitive' } },
        { quotationNo: { contains: q, mode: 'insensitive' } },
        { agency: { is: { OR: [{ name: { contains: q, mode: 'insensitive' } }, { code: { contains: q, mode: 'insensitive' } }] } } },
      ];
    }
    const take = Math.min(Math.max(Number(params.limit) || 50, 1), 200);
    const skip = Math.max(Number(params.offset) || 0, 0);
    const [rows, total, counts] = await Promise.all([
      this.prisma.agencyDiscountRequest.findMany({
        where,
        orderBy: [{ requestedAt: 'desc' }],
        take, skip,
        include: { agency: { select: { id: true, code: true, name: true } } },
      }),
      this.prisma.agencyDiscountRequest.count({ where }),
      this.prisma.agencyDiscountRequest.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);
    const byStatus: Record<string, number> = {};
    for (const c of counts) byStatus[c.status] = c._count._all;
    return { rows, total, byStatus, deliveryConfigured: this.delivery.configured };
  }

  async get(id: string) {
    const row = await this.prisma.agencyDiscountRequest.findUnique({
      where: { id },
      include: { agency: { select: { id: true, code: true, name: true } } },
    });
    if (!row) throw new NotFoundException('Discount request not found');
    const audit = await this.prisma.auditLog.findMany({
      where: { entity: AUDIT_ENTITY, entityId: id },
      orderBy: { createdAt: 'asc' },
      select: { id: true, action: true, createdAt: true, metadata: true, user: { select: { id: true, name: true } } },
    });
    return { ...row, audit, deliveryConfigured: this.delivery.configured };
  }

  /**
   * AC-03: อนุมัติ / ไม่อนุมัติ / ปรับตัวเลข
   * อัปเดตแบบมีเงื่อนไข status = pending → สองคนกดพร้อมกัน คนหลังได้ 409 ไม่ทับผลกัน
   * แล้วส่งผลกลับ Booking ผ่านคิว (ไม่รอผลการส่ง)
   */
  async decide(id: string, input: DecisionInput, actor: Actor) {
    const row = await this.prisma.agencyDiscountRequest.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Discount request not found');
    const beforeStatus = row.status;
    const check = validateDecision(
      { status: row.status, requestedDiscount: Number(row.requestedDiscount), standardPrice: row.standardPrice != null ? Number(row.standardPrice) : null },
      input,
    );
    if (!check.ok) throw check.conflict ? new ConflictException(check.error) : new BadRequestException(check.error);
    const d = check.value;
    const decidedAt = new Date();
    const configured = this.delivery.configured;
    const actorName = (actor.name ?? '').trim() || actor.id;

    const updated = await this.prisma.$transaction(async (tx) => {
      const res = await tx.agencyDiscountRequest.updateMany({
        where: { id, status: 'pending' },
        data: {
          status: d.status,
          approvedDiscount: d.approvedDiscount != null ? new Prisma.Decimal(d.approvedDiscount) : null,
          decisionReason: d.reason,
          decidedById: actor.id,
          decidedByName: actorName,
          decidedAt,
          decisionEventId: decisionEventId(row.requestId),
          deliveryStatus: configured ? 'pending' : 'not_configured',
          deliveryNextAt: configured ? decidedAt : null,
          deliveryAttempts: 0,
          deliveryError: configured ? null : 'BOOKING_BASE_URL is not configured — decision not sent to Booking',
        },
      });
      if (res.count !== 1) throw new ConflictException('This request was decided by someone else — reload to see the result');
      await tx.auditLog.create({
        data: {
          userId: actor.id,
          action: d.status === 'rejected' ? 'update' : 'approve',
          entity: AUDIT_ENTITY,
          entityId: id,
          metadata: {
            decision: d.status,
            requestId: row.requestId,
            before: { status: beforeStatus },
            after: { status: d.status, approvedDiscount: d.approvedDiscount, reason: d.reason },
            requestedDiscount: Number(row.requestedDiscount),
            standardPrice: row.standardPrice != null ? Number(row.standardPrice) : null,
          } as Prisma.InputJsonValue,
        },
      });
      return tx.agencyDiscountRequest.findUniqueOrThrow({ where: { id }, include: { agency: { select: { id: true, code: true, name: true } } } });
    });

    this.realtime.emitChange(DISCOUNT_RESOURCE);
    // ส่งทันทีแบบไม่รอ — ถ้าไม่ผ่าน cron จะ retry ต่อ
    if (configured) void this.delivery.deliver(id).then(() => this.realtime.emitChange(DISCOUNT_RESOURCE));
    return updated;
  }

  /** admin: ส่งผลอนุมัติซ้ำ (หลังแก้ค่า config, dead_letter หรือ conflict) */
  async redeliver(id: string, actor: Actor) {
    const row = await this.prisma.agencyDiscountRequest.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Discount request not found');
    if (row.status === 'pending' || !row.decisionEventId) throw new BadRequestException('This request has no decision to send yet');
    if (row.deliveryStatus === 'delivered') throw new ConflictException('Already delivered to Booking');
    if (!this.delivery.configured) throw new BadRequestException('BOOKING_BASE_URL / BOOKING_WEBHOOK_SECRET is not configured');
    await this.prisma.agencyDiscountRequest.update({
      where: { id },
      data: { deliveryStatus: 'pending', deliveryNextAt: new Date(), deliveryAttempts: 0, deliveryError: null },
    });
    await this.prisma.auditLog.create({
      data: { userId: actor.id, action: 'update', entity: AUDIT_ENTITY, entityId: id, metadata: { change: 'redeliver decision to Booking', previous: row.deliveryStatus } as Prisma.InputJsonValue },
    }).catch(() => {});
    const result = await this.delivery.deliver(id);
    this.realtime.emitChange(DISCOUNT_RESOURCE);
    return { ok: true, result };
  }
}
