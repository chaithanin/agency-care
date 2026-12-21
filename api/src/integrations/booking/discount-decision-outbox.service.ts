import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { CatchCron } from '../../common/catch-cron';
import {
  AC_EVENT_ID_HEADER, AC_SIGNATURE_HEADER, AC_TIMESTAMP_HEADER, MAX_DELIVERY_ATTEMPTS, buildDecisionBody,
  classifyDelivery, decisionUrl, deliveryBackoffMs, signPayload, type Decision,
} from './agency-activity.rules';

const BATCH = 20;
const REQUEST_TIMEOUT_MS = 10_000;
/** แถวที่กำลังส่งถูก "จอง" ไว้ช่วงหนึ่ง — ถ้าโปรเซสตายกลางทาง sweep รอบถัดไปจะหยิบไปส่งใหม่เอง */
const SENDING_LEASE_MS = 2 * 60_000;

/**
 * ส่งผลอนุมัติส่วนลดกลับระบบ Booking (Agency Care → Booking)
 *
 * POST {BOOKING_BASE_URL}/api/integrations/agency-care/discount-decisions
 *   headers: X-AgencyCare-Event-Id, X-AgencyCare-Timestamp (unix seconds),
 *            X-AgencyCare-Signature = v1=<hex HMAC-SHA256(BOOKING_WEBHOOK_SECRET, "<ts>.<raw body>")>
 *
 * คิวคือคอลัมน์ delivery_* ของ agency_discount_requests (1 คำขอ = ผลอนุมัติเดียว) — การกดอนุมัติไม่รอการส่ง:
 * บันทึกผล → คืนหน้าจอทันที → ส่งแบบ fire-and-forget แล้ว cron ทุก 30 วินาทีเก็บตกพร้อม backoff
 * ส่งไม่ผ่านจนครบ MAX_DELIVERY_ATTEMPTS = dead_letter (ไม่ทิ้ง ไม่ retry ไม่รู้จบ) admin กดส่งซ้ำได้
 * ไม่ได้ตั้ง BOOKING_BASE_URL = ไม่ส่ง และแสดงสถานะ not_configured
 * Booking ตอบ 409 (คำขอถูกตัดสินในหน้า Quotation Approvals ของ Booking ก่อน) = decided_in_booking หยุดส่ง
 */
@Injectable()
export class DiscountDecisionOutboxService {
  private readonly logger = new Logger(DiscountDecisionOutboxService.name);
  private sweeping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  get baseUrl(): string {
    return (this.config.get<string>('BOOKING_BASE_URL') ?? '').trim();
  }

  private get secret(): string {
    return (this.config.get<string>('BOOKING_WEBHOOK_SECRET') ?? '').trim();
  }

  get configured(): boolean {
    return Boolean(this.baseUrl && this.secret);
  }

  @Cron(CronExpression.EVERY_30_SECONDS)
  @CatchCron({ everySeconds: 30 })
  async sweep(): Promise<{ attempted: number; delivered: number }> {
    const summary = { attempted: 0, delivered: 0 };
    if (!this.configured || this.sweeping) return summary;
    this.sweeping = true;
    try {
      const due = await this.prisma.agencyDiscountRequest.findMany({
        where: { deliveryStatus: { in: ['pending', 'failed', 'sending'] }, deliveryNextAt: { lte: new Date() } },
        orderBy: { deliveryNextAt: 'asc' },
        take: BATCH,
        select: { id: true },
      });
      for (const row of due) {
        summary.attempted += 1;
        if ((await this.deliver(row.id)) === 'delivered') summary.delivered += 1;
      }
      if (summary.attempted) this.logger.log(`discount decisions → Booking: ${summary.delivered}/${summary.attempted} delivered`);
    } catch (e) {
      this.logger.warn(`discount decision sweep failed: ${(e as Error).message}`);
    } finally {
      this.sweeping = false;
    }
    return summary;
  }

  /**
   * ส่ง 1 รายการ (เรียกได้ทั้งจาก sweep และหลังกดอนุมัติ) — ไม่ throw
   * จองแถวก่อนส่ง (updateMany แบบมีเงื่อนไข) กันส่งซ้อนกันระหว่าง sweep กับการส่งทันที
   */
  async deliver(id: string): Promise<string> {
    try {
      if (!this.configured) return 'not_configured';
      const now = new Date();
      const claimed = await this.prisma.agencyDiscountRequest.updateMany({
        where: { id, deliveryStatus: { in: ['pending', 'failed', 'sending'] }, deliveryNextAt: { lte: now } },
        data: { deliveryStatus: 'sending', deliveryNextAt: new Date(now.getTime() + SENDING_LEASE_MS) },
      });
      if (claimed.count !== 1) return 'skipped';
      const r = await this.prisma.agencyDiscountRequest.findUniqueOrThrow({ where: { id } });
      if (!r.decisionEventId || !r.decidedAt || r.status === 'pending') {
        await this.prisma.agencyDiscountRequest.update({ where: { id }, data: { deliveryStatus: 'none', deliveryNextAt: null } });
        return 'none';
      }
      const body = JSON.stringify(buildDecisionBody({
        decisionEventId: r.decisionEventId,
        requestId: r.requestId,
        status: r.status as Decision,
        approvedDiscount: r.approvedDiscount != null ? Number(r.approvedDiscount) : null,
        reason: r.decisionReason,
        decidedById: r.decidedById ?? '',
        decidedByName: r.decidedByName ?? '',
        decidedAt: r.decidedAt,
      }));
      const { timestamp, signature } = signPayload(this.secret, body);

      let httpStatus: number | null = null;
      let responseCode: string | null = null;
      let error: string | undefined;
      try {
        const res = await fetch(decisionUrl(this.baseUrl), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            [AC_EVENT_ID_HEADER]: r.decisionEventId,
            [AC_TIMESTAMP_HEADER]: timestamp,
            [AC_SIGNATURE_HEADER]: signature,
          },
          body,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        httpStatus = res.status;
        // 409 แยกตาม code: REQUEST_NOT_PENDING (ตัดสินใน Booking แล้ว) vs EVENT_ID_REUSED
        if (httpStatus >= 400 && httpStatus < 500 && typeof res.json === 'function') {
          const data = (await res.json().catch(() => null)) as { code?: unknown } | null;
          responseCode = typeof data?.code === 'string' ? data.code : null;
        }
      } catch (e) {
        error = (e as Error).message;
      }

      const outcome = classifyDelivery(httpStatus, responseCode, error);
      const attempts = r.deliveryAttempts + 1;
      if (outcome.status === 'delivered') {
        await this.prisma.agencyDiscountRequest.update({
          where: { id },
          data: { deliveryStatus: 'delivered', deliveryAttempts: attempts, deliveredAt: new Date(), deliveryNextAt: null, deliveryError: outcome.note ?? null },
        });
        return 'delivered';
      }
      const exhausted = outcome.status === 'retry' && attempts >= MAX_DELIVERY_ATTEMPTS;
      const status = outcome.status === 'retry' ? (exhausted ? 'dead_letter' : 'failed') : outcome.status;
      await this.prisma.agencyDiscountRequest.update({
        where: { id },
        data: {
          deliveryStatus: status,
          deliveryAttempts: attempts,
          deliveryError: outcome.note,
          deliveryNextAt: status === 'failed' ? new Date(Date.now() + deliveryBackoffMs(attempts)) : null,
        },
      });
      if (status !== 'failed') this.logger.warn(`discount decision ${r.decisionEventId} → ${status}: ${outcome.note}`);
      return status;
    } catch (e) {
      this.logger.warn(`discount decision delivery ${id} failed: ${(e as Error).message}`);
      return 'error';
    }
  }
}
