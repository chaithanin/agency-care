import { BadRequestException, Body, Controller, Get, HttpCode, Logger, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import { createHmac, timingSafeEqual } from 'crypto';
import { Public, Roles } from '../../auth/guards';
import { BookingWebhookService, type BookingEventPayload } from './booking-webhook.service';
import { BookingQuotationsService } from './booking-quotations.service';
import { bangkokToday, businessInstants, dayRangeFilter } from '../../common/day-range';

const MAX_SKEW_SECONDS = 300;

/**
 * รับ webhook จากระบบ Booking (booking.chaithanin.com)
 *
 * POST /api/integrations/booking/events
 *   headers: X-Booking-Event-Id, X-Booking-Timestamp (unix seconds), X-Booking-Signature = v1=<hex HMAC-SHA256(secret, "<ts>.<raw body>")>
 *   secret  = env BOOKING_WEBHOOK_SECRET (ค่าเดียวกับ AGENCY_CARE_WEBHOOK_SECRET ฝั่ง Booking)
 *   ตอบ 200 เสมอเมื่อรับได้ (รวม event ซ้ำ) เพื่อให้ฝั่งส่งหยุด retry
 */
@Controller('integrations/booking')
export class BookingWebhookController {
  private readonly logger = new Logger(BookingWebhookController.name);

  constructor(
    private readonly config: ConfigService,
    private readonly service: BookingWebhookService,
    private readonly quotationsService: BookingQuotationsService,
  ) {}

  @Public()
  @SkipThrottle()
  @Post('events')
  @HttpCode(200)
  async receive(@Req() req: Request, @Res() res: Response) {
    const secret = (this.config.get<string>('BOOKING_WEBHOOK_SECRET') ?? '').trim();
    if (!secret) return res.status(503).json({ ok: false, message: 'BOOKING_WEBHOOK_SECRET is not configured' });

    const signature = String(req.headers['x-booking-signature'] ?? '');
    const timestamp = String(req.headers['x-booking-timestamp'] ?? '');
    const rawBody: Buffer = (req as unknown as { rawBody?: Buffer }).rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));

    const skew = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
    if (!timestamp || !Number.isFinite(skew) || skew > MAX_SKEW_SECONDS) {
      return res.status(401).json({ ok: false, message: 'Missing or stale X-Booking-Timestamp' });
    }
    const expected = `v1=${createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex')}`;
    const valid = signature.length === expected.length && timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
    if (!valid) {
      this.logger.warn(`booking webhook signature mismatch from ${req.ip}`);
      return res.status(401).json({ ok: false, message: 'Invalid signature' });
    }

    const payload = req.body as BookingEventPayload;
    if (!payload || typeof payload.id !== 'string' || !payload.id || typeof payload.type !== 'string') {
      return res.status(400).json({ ok: false, message: 'Invalid event payload' });
    }
    if (payload.type === 'booking.ping') return res.json({ ok: true, eventId: payload.id, pong: true });
    if (payload.type !== 'booking.status_changed') return res.json({ ok: true, eventId: payload.id, status: 'ignored', note: `unknown event type ${payload.type}` });

    try {
      const result = await this.service.handle(payload);
      return res.json(result);
    } catch (e) {
      // ตอบ 500 ให้ฝั่ง Booking retry ตาม backoff
      this.logger.error(`booking event ${payload.id} failed: ${(e as Error).message}`);
      return res.status(500).json({ ok: false, eventId: payload.id, message: 'Processing failed' });
    }
  }

  /**
   * GET /api/integrations/booking/agencies?q=&limit=&all=1 — รายชื่อเอเจนซี่ให้ระบบ Booking ใช้ทำช่องค้นหา/เลือกตอนจองและออกใบเสนอราคา
   * ยืนยันตัวตนด้วย Authorization: Bearer <BOOKING_WEBHOOK_SECRET> (secret เดียวกับ webhook) — ส่งเฉพาะข้อมูลทะเบียน ไม่มีข้อมูลส่วนตัว
   */
  @Public()
  @SkipThrottle()
  @Get('agencies')
  async agencies(@Req() req: Request, @Res() res: Response, @Query('q') q?: string, @Query('limit') limit?: string, @Query('all') all?: string) {
    const secret = (this.config.get<string>('BOOKING_WEBHOOK_SECRET') ?? '').trim();
    if (!secret) return res.status(503).json({ ok: false, message: 'BOOKING_WEBHOOK_SECRET is not configured' });
    const auth = String(req.headers.authorization ?? '');
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const valid = token.length === secret.length && timingSafeEqual(Buffer.from(token), Buffer.from(secret));
    if (!valid) return res.status(401).json({ ok: false, message: 'Invalid token' });
    const data = await this.service.directory({ q, limit: limit ? Number(limit) : undefined, includeInactive: all === '1' });
    return res.json({ ok: true, count: data.length, data });
  }

  /**
   * Quotations issued in Booking in a period (owner, 2026-11-26). Read-only, from Booking's
   * integration API; they carry customers' names, so managers and closers only.
   */
  @Roles('admin', 'closer', 'manager')
  @Get('quotations')
  async quotations(@Query('from') from?: string, @Query('to') to?: string, @Query('agencyId') agencyId?: string) {
    const today = bangkokToday();
    const range = businessInstants(dayRangeFilter(from || today.slice(0, 8) + '01', to || today, 'The quotation date range'));
    const res = await this.quotationsService.list(range!.gte!, range!.lt!);
    // `?agencyId=` - one agency's quotations, for its Booking tab (owner, 2026-11-26). Filtered after
    // matching, so it is exactly the rows the period report credits to that agency.
    return agencyId ? { ...res, rows: res.rows.filter((r) => r.agencyId === agencyId) } : res;
  }

  /** Units Booking reported this agency sold, net of reversals (the agency's Booking tab). */
  @Roles('admin', 'closer', 'manager')
  @Get('agency-sales')
  agencySales(@Query('agencyId') agencyId?: string) {
    if (!agencyId) throw new BadRequestException('agencyId is required');
    return this.service.agencySales(agencyId);
  }

  @Roles('admin', 'closer')
  @Get('status')
  status() {
    return this.service.summary();
  }

  @Roles('admin', 'closer')
  @Get('events')
  list(@Query('agencyId') agencyId?: string, @Query('status') status?: string, @Query('limit') limit?: string) {
    return this.service.list({ agencyId, status, limit: limit ? Number(limit) : undefined });
  }

  /** The events still waiting on a person — a sale credited to no agency. */
  @Roles('admin', 'closer')
  @Get('events/attention')
  attention(@Query('limit') limit?: string) {
    return this.service.listAttention(limit ? Number(limit) : undefined);
  }

  /** ประมวลผลซ้ำ event เดียว (เช่น หลังแก้รหัส/ชื่อเอเจนซี่ให้ตรงกับ Booking) */
  @Roles('admin')
  @Post('events/:id/reprocess')
  reprocess(@Param('id') id: string) {
    return this.service.process(id);
  }

  /** ประมวลผลซ้ำทุก event ที่ยังจับคู่ไม่ได้ (หรือเฉพาะ ids ที่ส่งมา) */
  @Roles('admin')
  @Post('reprocess-unmatched')
  @HttpCode(200)
  reprocessUnmatched(@Body() body: { ids?: string[] }) {
    return this.service.reprocessUnmatched(Array.isArray(body?.ids) ? body.ids : undefined);
  }
}
