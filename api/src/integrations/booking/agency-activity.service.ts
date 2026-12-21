import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { OutboxService } from '../../notification-outbox/outbox.service';
import { DiscountRequestService } from './discount-request.service';
import {
  AGENCY_ACTIVITY_TYPES, SALE_STATUS, STATUS_CHANGED, activityTotals, aggregateActivity, bangkokDate, bangkokMonth,
  bangkokMonthRange, bangkokRange, monthlyCsv, roomCodeOf,
  type ActivityPayload, type AgencyActivityType, type DiscountCountRow, type EventCountRow,
} from './agency-activity.rules';

/** ช่วงวันที่ยาวสุดที่ดูได้ในหน้ากิจกรรม (กัน query ใหญ่เกินไป) */
const MAX_RANGE_DAYS = 92;

/** ชนิดกิจกรรม → event แจ้งเตือน (AC-05) — คำขอส่วนลดแจ้งผ่าน DiscountRequestService.ingest */
const NOTIFY_EVENT: Partial<Record<AgencyActivityType, string>> = {
  'agency.login': 'agency_login',
  'agency.pricelist_downloaded': 'agency_pricelist_downloaded',
  'agency.quotation_issued': 'agency_quotation_issued',
};

const ACTIVITY_LABEL: Record<AgencyActivityType, string> = {
  'agency.login': 'logged in to Booking',
  'agency.pricelist_downloaded': 'downloaded a price list',
  'agency.quotation_issued': 'issued a quotation',
  'agency.quotation_downloaded': 'downloaded a quotation',
  'agency.discount_requested': 'requested a discount',
};

export interface ActivityFilter {
  agencyId?: string;
  q?: string;
}

/** กิจกรรมรายวัน / ค้นหาตามช่วงวัน / รายงานรายเดือนของเอเจนซี่ (AC-04, AC-06, AC-07) */
@Injectable()
export class AgencyActivityService {
  private readonly logger = new Logger(AgencyActivityService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly discounts: DiscountRequestService,
  ) {}

  /** AC-05: แจ้งเตือนกิจกรรมสำคัญ — ปิดไว้เป็นค่าเริ่มต้น (เปิดได้ที่สวิตช์ของบริษัทในหน้า Notification Center) */
  notifyActivity(type: AgencyActivityType, eventId: string, payload: ActivityPayload, agencyName: string | null) {
    const eventKey = NOTIFY_EVENT[type];
    if (!eventKey) return;
    const who = agencyName || payload.agency || 'Unknown agency';
    const detail = [payload.project, roomCodeOf(payload.room), payload.quotationNo, payload.customerName].filter(Boolean).join(' · ');
    this.discounts.recipientUserIds()
      .then((ids) => this.outbox.emit(eventKey, ids, {
        refId: eventId,
        title: `${who} ${ACTIVITY_LABEL[type]}`,
        body: detail || (payload.byUser?.name ? `by ${payload.byUser.name}` : '-'),
        link: '/agency-care/activity',
      }))
      .catch((e) => this.logger.warn(`activity notify failed: ${(e as Error).message}`));
  }

  /** where ร่วม: เลือกเอเจนซี่ (id) หรือค้นจากรหัส/ชื่อ (รวมค่าที่ Booking ส่งมาแต่ยังจับคู่ไม่ได้) */
  private agencyWhere(f: ActivityFilter): Prisma.BookingEventWhereInput {
    if (f.agencyId) return { agencyId: f.agencyId };
    const q = String(f.q ?? '').trim();
    if (!q) return {};
    return {
      OR: [
        { agencyRef: { contains: q, mode: 'insensitive' } },
        { agency: { is: { OR: [{ name: { contains: q, mode: 'insensitive' } }, { code: { contains: q, mode: 'insensitive' } }] } } },
      ],
    };
  }

  private discountWhere(f: ActivityFilter): Prisma.AgencyDiscountRequestWhereInput {
    if (f.agencyId) return { agencyId: f.agencyId };
    const q = String(f.q ?? '').trim();
    if (!q) return {};
    return {
      OR: [
        { agencyRef: { contains: q, mode: 'insensitive' } },
        { agency: { is: { OR: [{ name: { contains: q, mode: 'insensitive' } }, { code: { contains: q, mode: 'insensitive' } }] } } },
      ],
    };
  }

  /** รวมยอดต่อเอเจนซี่ในช่วง [start, end) */
  private async aggregate(start: Date, end: Date, f: ActivityFilter) {
    const agencyWhere = this.agencyWhere(f);
    const [activity, bookings, discounts] = await Promise.all([
      this.prisma.bookingEvent.groupBy({
        by: ['agencyId', 'agencyRef', 'type'],
        where: { AND: [agencyWhere, { type: { in: [...AGENCY_ACTIVITY_TYPES] }, occurredAt: { gte: start, lt: end } }] },
        _count: { _all: true },
        _min: { occurredAt: true },
        _max: { occurredAt: true },
      }),
      // การจอง = ห้องเปลี่ยนเป็น Booked จากสถานะอื่น (กติกาเดียวกับการนับยอดขาย)
      this.prisma.bookingEvent.groupBy({
        by: ['agencyId', 'agencyRef'],
        where: { AND: [agencyWhere, { type: STATUS_CHANGED, toStatus: SALE_STATUS, fromStatus: { not: SALE_STATUS }, occurredAt: { gte: start, lt: end } }] },
        _count: { _all: true },
        _max: { occurredAt: true },
      }),
      this.prisma.agencyDiscountRequest.groupBy({
        by: ['agencyId', 'agencyRef', 'status'],
        where: { AND: [this.discountWhere(f), { requestedAt: { gte: start, lt: end } }] },
        _count: { _all: true },
      }),
    ]);
    const events: EventCountRow[] = [
      ...activity.map((a) => ({ agencyId: a.agencyId, agencyRef: a.agencyRef, type: a.type, count: a._count._all, first: a._min.occurredAt, last: a._max.occurredAt })),
      ...bookings.map((b) => ({ agencyId: b.agencyId, agencyRef: b.agencyRef, type: STATUS_CHANGED, count: b._count._all, first: null, last: b._max.occurredAt })),
    ];
    const discountRows: DiscountCountRow[] = discounts.map((d) => ({ agencyId: d.agencyId, agencyRef: d.agencyRef, status: d.status, count: d._count._all }));
    const ids = [...new Set([...events, ...discountRows].map((r) => r.agencyId).filter(Boolean) as string[])];
    const agencies = ids.length
      ? await this.prisma.agency.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, name: true } })
      : [];
    const rows = aggregateActivity(events, discountRows, new Map(agencies.map((a) => [a.id, { code: a.code, name: a.name }])));
    return { rows, totals: activityTotals(rows) };
  }

  /** AC-04 / AC-06: สรุปกิจกรรมต่อเอเจนซี่ ช่วงวันที่ไทย from..to (ค่าเริ่มต้น = วันนี้) */
  async summary(params: ActivityFilter & { from?: string; to?: string }) {
    const from = params.from || bangkokDate();
    const to = params.to || from;
    const range = bangkokRange(from, to);
    if (!range.ok) throw new BadRequestException(range.error);
    if (range.days > MAX_RANGE_DAYS) throw new BadRequestException(`date range must be at most ${MAX_RANGE_DAYS} days`);
    const { rows, totals } = await this.aggregate(range.start, range.end, params);
    return { from, to, timezone: 'Asia/Bangkok', rows, totals };
  }

  /** AC-04 / AC-06: timeline ของกิจกรรม (รวมการจอง) ตามช่วงวันที่ / เอเจนซี่ / ชนิด */
  async events(params: ActivityFilter & { from?: string; to?: string; type?: string; limit?: number }) {
    const from = params.from || bangkokDate();
    const to = params.to || from;
    const range = bangkokRange(from, to);
    if (!range.ok) throw new BadRequestException(range.error);
    if (range.days > MAX_RANGE_DAYS) throw new BadRequestException(`date range must be at most ${MAX_RANGE_DAYS} days`);
    const typeWhere: Prisma.BookingEventWhereInput =
      params.type === 'booking'
        ? { type: STATUS_CHANGED, toStatus: SALE_STATUS, fromStatus: { not: SALE_STATUS } }
        : params.type && (AGENCY_ACTIVITY_TYPES as readonly string[]).includes(params.type)
          ? { type: params.type }
          : { OR: [{ type: { in: [...AGENCY_ACTIVITY_TYPES] } }, { type: STATUS_CHANGED, toStatus: SALE_STATUS, fromStatus: { not: SALE_STATUS } }] };
    const take = Math.min(Math.max(Number(params.limit) || 200, 1), 500);
    const rows = await this.prisma.bookingEvent.findMany({
      where: { AND: [this.agencyWhere(params), typeWhere, { occurredAt: { gte: range.start, lt: range.end } }] },
      orderBy: { occurredAt: 'desc' },
      take,
      select: {
        id: true, type: true, occurredAt: true, status: true, project: true, roomCode: true, price: true, agencyRef: true,
        bookingRef: true, payload: true,
        agency: { select: { id: true, code: true, name: true } },
      },
    });
    return {
      from, to, timezone: 'Asia/Bangkok',
      rows: rows.map(({ payload, ...r }) => {
        const p = (payload ?? {}) as unknown as ActivityPayload;
        return {
          ...r,
          kind: r.type === STATUS_CHANGED ? 'booking' : r.type,
          byUser: p.byUser?.name ?? null,
          quotationNo: p.quotationNo ?? null,
          customerName: p.customerName ?? null,
          discount: p.discount ?? p.requestedDiscount ?? null,
          format: p.format ?? null,
          discountRequestId: p.discountRequestId ?? null,
        };
      }),
      truncated: rows.length === take,
    };
  }

  /** AC-07: รายงานรายเดือนต่อเอเจนซี่ */
  async monthly(params: ActivityFilter & { month?: string }) {
    const month = params.month || bangkokMonth();
    const range = bangkokMonthRange(month);
    if (!range.ok) throw new BadRequestException(range.error);
    const { rows, totals } = await this.aggregate(range.start, range.end, params);
    return { month, timezone: 'Asia/Bangkok', rows, totals };
  }

  async monthlyCsv(params: ActivityFilter & { month?: string }) {
    const report = await this.monthly(params);
    return { filename: `agency-activity-${report.month}.csv`, body: monthlyCsv(report.month, report.rows) };
  }
}
