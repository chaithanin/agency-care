import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { OutboxService } from '../../notification-outbox/outbox.service';
import { DiscountRequestService } from './discount-request.service';
import {
  AGENCY_ACTIVITY_TYPES, SALE_STATUS, STATUS_CHANGED, activityTotals, aggregateActivity, bangkokDate, bangkokMonth,
  bangkokMonthRange, bangkokRange, bangkokYesterday, changePct, dailySummaryMessage, dailySummaryRefId, discountOf, monthlyCsv, roomCodeOf, valueMetricsByAgency,
  QUOTE_TO_BOOKING_DAYS, ACCOUNT_EVENT_TYPES, suspendedAccountsByAgency,
  type ActivityPayload, type AgencyActivityRow, type AgencyActivityType, type DiscountCountRow, type DiscountValueRow, type EventCountRow,
  type AccountEventRow, type QuoteRow, type SaleRow, type SuspendedAccount, type ValueMetrics,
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

  /** AC-05: แจ้งเตือนกิจกรรมสำคัญ — ปิดไว้เป็นค่าเริ่มต้น (เปิดเองได้ในหน้า Notification Settings) */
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

  /**
   * C-08: บัญชี Booking ที่ถูกระงับอยู่ตอนนี้ ต่อเอเจนซี่ (key เดียวกับแถวรายงาน)
   * อ่านจาก event agency.account_suspended / agency.account_reactivated ทั้งหมด (มีน้อย ไม่จำกัดช่วงเวลา)
   */
  async suspendedAccounts(agencyId?: string): Promise<Map<string, SuspendedAccount[]>> {
    const rows = await this.prisma.bookingEvent.findMany({
      where: { type: { in: [...ACCOUNT_EVENT_TYPES] }, ...(agencyId ? { agencyId } : {}) },
      select: { type: true, agencyId: true, agencyRef: true, occurredAt: true, payload: true },
      orderBy: { occurredAt: 'asc' },
      take: 5000,
    }).catch(() => []);
    return suspendedAccountsByAgency(rows as unknown as AccountEventRow[]);
  }

  /** C-08: บัญชีที่ถูกระงับของเอเจนซี่เดียว (หน้าโปรไฟล์เอเจนซี่) */
  async accountStatus(agencyId: string) {
    const map = await this.suspendedAccounts(agencyId);
    return { agencyId, suspended: [...map.values()].flat() };
  }

  private async withAccounts<T extends AgencyActivityRow>(rows: T[]): Promise<T[]> {
    const suspended = await this.suspendedAccounts();
    return rows.map((r) => (suspended.has(r.key) ? { ...r, suspendedAccounts: suspended.get(r.key) } : r));
  }

  /** AC-04 / AC-06: สรุปกิจกรรมต่อเอเจนซี่ ช่วงวันที่ไทย from..to (ค่าเริ่มต้น = วันนี้) */
  async summary(params: ActivityFilter & { from?: string; to?: string }) {
    const from = params.from || bangkokDate();
    const to = params.to || from;
    const range = bangkokRange(from, to);
    if (!range.ok) throw new BadRequestException(range.error);
    if (range.days > MAX_RANGE_DAYS) throw new BadRequestException(`date range must be at most ${MAX_RANGE_DAYS} days`);
    const { rows, totals } = await this.aggregate(range.start, range.end, params);
    return { from, to, timezone: 'Asia/Bangkok', rows: await this.withAccounts(rows), totals };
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

  /**
   * A-01..A-07: สรุปกิจกรรมของเมื่อวาน (วันที่ไทย) ส่งให้ผู้รับเดียวกับแจ้งเตือนคำขอส่วนลด
   * (role admin / closer / manager / super_admin + แผนก Agency Support) — เปิด/ปิดได้รายคนที่ Notification Settings
   * กันส่งซ้ำด้วย refId ต่อวัน (unique ใน notification outbox) จึงรันซ้ำได้ปลอดภัย
   */
  async sendDailySummary(date: string = bangkokYesterday()): Promise<{ date: string; sent: number; skipped?: 'nothing_to_report' }> {
    const range = bangkokRange(date, date);
    if (!range.ok) throw new BadRequestException(range.error);
    const [{ rows }, pending] = await Promise.all([
      this.aggregate(range.start, range.end, {}),
      this.prisma.agencyDiscountRequest.count({ where: { status: 'pending' } }),
    ]);
    const msg = dailySummaryMessage(date, rows, pending);
    if (!msg) return { date, sent: 0, skipped: 'nothing_to_report' };
    const ids = await this.discounts.recipientUserIds();
    const sent = await this.outbox.emit('agency_daily_summary', ids, { refId: dailySummaryRefId(date), ...msg });
    return { date, sent };
  }

  /** B-01..B-07: ยอดเชิงมูลค่าในช่วง [start, end) ต่อเอเจนซี่ (key เดียวกับ aggregate) + ยอดรวม */
  private async valueMetrics(start: Date, end: Date, f: ActivityFilter) {
    const agencyWhere = this.agencyWhere(f);
    const matchFrom = new Date(start.getTime() - QUOTE_TO_BOOKING_DAYS * 86_400_000);
    const quoteSelect = { agencyId: true, agencyRef: true, project: true, roomCode: true, price: true, occurredAt: true, payload: true } as const;
    const [quotes, sales, discounts] = await Promise.all([
      this.prisma.bookingEvent.findMany({
        where: { AND: [agencyWhere, { type: 'agency.quotation_issued', occurredAt: { gte: matchFrom, lt: end } }] },
        select: quoteSelect,
      }),
      this.prisma.bookingEvent.findMany({
        where: { AND: [agencyWhere, { type: STATUS_CHANGED, toStatus: SALE_STATUS, fromStatus: { not: SALE_STATUS }, occurredAt: { gte: start, lt: end } }] },
        select: { agencyId: true, agencyRef: true, project: true, roomCode: true, occurredAt: true },
      }),
      this.prisma.agencyDiscountRequest.findMany({
        where: { AND: [this.discountWhere(f), { requestedAt: { gte: start, lt: end } }] },
        select: { agencyId: true, agencyRef: true, status: true, requestedDiscount: true, approvedDiscount: true, standardPrice: true },
      }),
    ]);
    const toQuote = (q: (typeof quotes)[number]): QuoteRow => {
      const p = (q.payload ?? {}) as unknown as ActivityPayload;
      return {
        agencyId: q.agencyId, agencyRef: q.agencyRef, quotationNo: p.quotationNo ?? null, project: q.project, roomCode: q.roomCode,
        price: q.price === null ? null : Number(q.price), discount: discountOf(p), occurredAt: q.occurredAt,
      };
    };
    const all = quotes.map(toQuote);
    return valueMetricsByAgency({
      quotesInMonth: all.filter((q) => q.occurredAt >= start),
      quotesForMatch: all,
      sales: sales as SaleRow[],
      discounts: discounts.map((d): DiscountValueRow => ({
        agencyId: d.agencyId, agencyRef: d.agencyRef, status: d.status,
        requestedDiscount: Number(d.requestedDiscount),
        approvedDiscount: d.approvedDiscount === null ? null : Number(d.approvedDiscount),
        standardPrice: d.standardPrice === null ? null : Number(d.standardPrice),
      })),
    });
  }

  /** AC-07 + B-01..B-09: รายงานรายเดือนต่อเอเจนซี่ เรียงตามมูลค่าการจอง เทียบยอดรวมกับเดือนก่อน */
  async monthly(params: ActivityFilter & { month?: string }) {
    const month = params.month || bangkokMonth();
    const range = bangkokMonthRange(month);
    if (!range.ok) throw new BadRequestException(range.error);
    const prevMonth = previousMonth(month);
    const prevRange = bangkokMonthRange(prevMonth);
    const [{ rows, totals }, value, prev, prevValue] = await Promise.all([
      this.aggregate(range.start, range.end, params),
      this.valueMetrics(range.start, range.end, params),
      prevRange.ok ? this.aggregate(prevRange.start, prevRange.end, params) : null,
      prevRange.ok ? this.valueMetrics(prevRange.start, prevRange.end, params) : null,
    ]);
    const empty: ValueMetrics = { quotationValue: 0, requestedDiscount: 0, approvedDiscount: 0, avgDiscountPct: null, bookingsFromQuotes: 0, conversionPct: null, bookingValue: 0 };
    const withValue: AgencyActivityRow[] = rows
      .map((r) => ({ ...r, value: value.byAgency.get(r.key) ?? empty }))
      .sort((a, b) => b.value.bookingValue - a.value.bookingValue || b.value.quotationValue - a.value.quotationValue);
    const change = prev && prevValue
      ? {
        month: prevMonth,
        quotationsIssued: changePct(totals.quotationsIssued, prev.totals.quotationsIssued),
        bookings: changePct(totals.bookings, prev.totals.bookings),
        quotationValue: changePct(value.totals.quotationValue, prevValue.totals.quotationValue),
        approvedDiscount: changePct(value.totals.approvedDiscount, prevValue.totals.approvedDiscount),
        bookingValue: changePct(value.totals.bookingValue, prevValue.totals.bookingValue),
      }
      : null;
    return {
      month, timezone: 'Asia/Bangkok', quoteToBookingDays: QUOTE_TO_BOOKING_DAYS,
      rows: await this.withAccounts(withValue), totals: { ...totals, value: value.totals },
      previous: prev && prevValue ? { month: prevMonth, totals: { ...prev.totals, value: prevValue.totals } } : null,
      change,
    };
  }

  async monthlyCsv(params: ActivityFilter & { month?: string }) {
    const report = await this.monthly(params);
    return { filename: `agency-activity-${report.month}.csv`, body: monthlyCsv(report.month, report.rows) };
  }
}

/** เดือนก่อนหน้าของ YYYY-MM (ไม่ตรวจรูปแบบ — ผู้เรียกตรวจแล้ว) */
function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}
