import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { bangkokToday as bangkokDay, businessInstants } from '../common/day-range';
import { ReadTally } from '../common/partial-read';
import { SellerLinkService } from './seller-link.service';
import { mangoConnected } from '../integrations/mango-re/mango-re.client';
import { type MangoSaleRow } from '../integrations/mango-re/mango-sales.rules';
import { mangoSellerUsers } from '../manager-report/manager-report.rules';
import { dealsOfMangoRooms } from '../work-ledger/room-sales.service';
import { bangkokToday as paymentToday, dealPaymentStatusOf, scheduleStatus, summarise, type DealPaymentStatus } from '../payments/payment.rules';
import {
  MANGO_STAGE_LABEL, NO_SELLER, SOLD_REPORT_BASIS, agencyBucket, bucketsOf, mangoStageOf, monthBuckets, monthOf, monthsOf,
  nationalityBucket, paymentBucket, projectKeyOf, rollUp, sellerBucketKey, soldReportRange, type Bucket, type MangoStage, type SoldPayment,
} from './sold-report.rules';

/** A guard on the rooms read for the room list, not a working limit: a year is a few hundred. */
const ROOM_GUARD = 20_000;
/** Every Mango row is read to match a room by its unit alone, as the Manager Report does. */
const MATCH_GUARD = 50_000;

/** One room sold, as the report's lists show it. Every figure opens the rooms it counts. */
export interface SoldRoom {
  id: string;
  day: string | null;
  month: string | null;
  project: string;
  room: string;
  number: string | null;
  customer: string | null;
  value: number;
  sellerKey: string;
  seller: string;
  agencyKey: string;
  agency: string;
  nationalityKey: string;
  nationality: string;
  payment: SoldPayment;
  paymentLabel: string;
  stage: MangoStage;
  /** Our deal on the room, which a row opens; null when there is none here. */
  dealId: string | null;
}

export interface SoldReport {
  from: string;
  to: string;
  basis: string;
  mango: { connected: boolean; rows: number; syncedAt: string | null };
  /** Rooms sold, their net value, and how many of them have a deal here. */
  totals: { units: number; value: number; withDeal: number };
  months: Bucket[];
  projects: Bucket[];
  sellers: Bucket[];
  agencies: Bucket[];
  nationalities: Bucket[];
  payments: Bucket[];
  stages: Bucket[];
  rooms: SoldRoom[];
  /** The room list stopped at the guard; the figures above are still whole. */
  roomsTruncated: boolean;
  incomplete: boolean;
  missing: string[];
}

const ROOM_SELECT = {
  maincode: true, docno: true, bookNumber: true, contractNumber: true, projectCode: true, projectName: true, unitCode: true,
  room: true, building: true, customerName: true, saleCode: true, saleName: true, bookDate: true, contractDate: true,
  transferDate: true, cancelled: true, netAmount: true,
} as const;
const MATCH_SELECT = {
  maincode: true, docno: true, bookNumber: true, contractNumber: true, projectName: true, unitCode: true, room: true,
  building: true, customerName: true, bookDate: true, contractDate: true, transferDate: true, cancelled: true, netAmount: true,
} as const;

/**
 * #37 - the Sold tab's sales report (management only; the route says so). The figure and its
 * definitions are in sold-report.rules.ts; this reads them.
 *
 * Units, value, months, projects and sellers are aggregated by the database. Agency, nationality
 * and payment need our deal on each room, which is a match no query can do (deal-match.rules), so
 * the period's rooms are read once, matched as the Manager Report matches them, and counted.
 */
@Injectable()
export class SoldReportService {
  private readonly logger = new Logger(SoldReportService.name);

  constructor(private readonly prisma: PrismaService, private readonly sellerLinks: SellerLinkService) {}

  async report(q: { from?: string; to?: string }): Promise<SoldReport> {
    const period = soldReportRange(q.from, q.to);
    const months = monthsOf(period.from, period.to);
    const { gte, lt } = businessInstants({ gte: period.gte, lt: period.lt }) as { gte: Date; lt: Date };
    const reads = new ReadTally(this.logger, 'Sold report');
    const empty: SoldReport = {
      from: period.from, to: period.to, basis: SOLD_REPORT_BASIS,
      mango: { connected: false, rows: 0, syncedAt: null },
      totals: { units: 0, value: 0, withDeal: 0 },
      months: monthBuckets([], months), projects: [], sellers: [], agencies: [], nationalities: [], payments: [], stages: [], rooms: [],
      roomsTruncated: false, incomplete: false, missing: [],
    };
    // Without Mango there is no sold figure to report; the page says so rather than show zeros.
    if (!mangoConnected()) return empty;

    const m = this.prisma.mangoSale;
    const sold = { cancelled: false, bookDate: { gte, lt } };
    const sums = { _count: { _all: true }, _sum: { netAmount: true } } as const;
    const [health, total, byDay, byProject, bySeller, spellings, rooms, every, resolver] = await Promise.all([
      reads.of('the Mango table', m.aggregate({ _count: { _all: true }, _max: { syncedAt: true } }), null),
      reads.of('the Mango sales', m.aggregate({ where: sold, ...sums }), null),
      m.groupBy({ by: ['bookDate'], where: sold, ...sums }).catch(reads.emptyOn('the sales by month')),
      m.groupBy({ by: ['projectName', 'projectCode'], where: sold, ...sums }).catch(reads.emptyOn('the sales by project')),
      m.groupBy({ by: ['saleName', 'saleCode'], where: sold, ...sums }).catch(reads.emptyOn('the sales by seller')),
      // every spelling of every seller, so a person is the same person in every period
      m.groupBy({ by: ['saleName', 'saleCode'] }).catch(reads.emptyOn('the Mango seller names')),
      m.findMany({ where: sold, select: ROOM_SELECT, orderBy: [{ bookDate: 'desc' }, { docno: 'asc' }], take: ROOM_GUARD + 1 })
        .catch(reads.emptyOn('the rooms sold')),
      m.findMany({ where: { cancelled: false }, select: MATCH_SELECT, take: MATCH_GUARD }).catch(reads.emptyOn('the Mango rows to match on')),
      reads.of('the seller names of Mango', this.sellerLinks.resolver(), null),
    ]);
    const n = (g: { _count?: { _all?: number } | true; _sum?: { netAmount?: number | null } | null } | null) => ({
      units: typeof g?._count === 'object' ? g._count._all ?? 0 : 0,
      value: Math.round((g?._sum?.netAmount ?? 0) * 100) / 100,
    });

    // who each Mango seller is, as the Manager Report attributes them
    const resolve = (name: string | null) => ({ userId: resolver ? this.sellerLinks.resolve(name, resolver).userId : null, userName: null });
    const userOfKey = mangoSellerUsers(
      spellings.map((s) => ({ saleName: s.saleName, saleCode: s.saleCode, netAmount: 0, projectName: null, projectCode: null }) as unknown as MangoSaleRow),
      resolve,
    );
    const userOf = (r: { saleName: string | null; saleCode: string | null }) => {
      const key = sellerBucketKey(r, null).slice('mango:'.length);
      return userOfKey.get(key) ?? null;
    };
    const userIds = [...new Set([...bySeller, ...rooms].map(userOf).filter(Boolean))] as string[];
    const userName = new Map((userIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }).catch(reads.emptyOn('staff names'))
      : []).map((u) => [u.id, u.name]));
    const sellerLabel = (r: { saleName: string | null; saleCode: string | null }) =>
      userName.get(userOf(r) ?? '') || r.saleName || r.saleCode || NO_SELLER;

    // our deal on each room, and what the deal knows that Mango does not
    const listed = rooms.slice(0, ROOM_GUARD);
    const deals = await dealsOfMangoRooms(this.prisma, every, listed, reads);
    const dealIds = [...new Set([...deals.values()].map((d) => d.id))];
    const leadIds = [...new Set([...deals.values()].map((d) => d.leadId).filter(Boolean))] as string[];
    const [leads, schedules] = await Promise.all([
      leadIds.length
        ? this.prisma.customerLead.findMany({ where: { id: { in: leadIds } }, select: { id: true, nationality: true } }).catch(reads.emptyOn('the buyers\' nationalities'))
        : [],
      dealIds.length
        ? this.prisma.dealPaymentSchedule.findMany({
          where: { bookingId: { in: dealIds } },
          select: { bookingId: true, amount: true, dueDate: true, cancelledAt: true, transactions: { select: { kind: true, amount: true } } },
        }).catch(reads.emptyOn('the payment schedules'))
        : [],
    ]);
    const nationality = new Map(leads.map((l) => [l.id, l.nationality]));
    const payment = paymentStatusByDeal(schedules);

    const roomRows: SoldRoom[] = listed.map((r) => {
      const deal = deals.get(`${r.maincode}|${r.docno}`) ?? null;
      const agency = agencyBucket(deal);
      const nat = nationalityBucket(!!deal, deal?.leadId ? nationality.get(deal.leadId) : null);
      const pay = paymentBucket(!!deal, deal ? payment.get(deal.id) : undefined);
      return {
        id: `${r.maincode}:${r.docno}`,
        day: r.bookDate ? bangkokDay(r.bookDate) : null,
        month: monthOf(r.bookDate),
        project: projectKeyOf(r),
        room: [r.building, r.room].filter(Boolean).join(' · ') || r.unitCode || '—',
        number: r.contractNumber || r.bookNumber || null,
        customer: r.customerName,
        value: r.netAmount,
        sellerKey: sellerBucketKey(r, userOf(r)),
        seller: sellerLabel(r),
        agencyKey: agency.key, agency: agency.label,
        nationalityKey: nat.key, nationality: nat.label,
        payment: pay.key, paymentLabel: pay.label,
        stage: mangoStageOf(r),
        dealId: deal?.id ?? null,
      };
    });

    const totals = n(total);
    return {
      ...empty,
      mango: {
        connected: true,
        rows: typeof health?._count === 'object' ? health._count._all ?? 0 : 0,
        syncedAt: health?._max?.syncedAt ? new Date(health._max.syncedAt).toISOString() : null,
      },
      totals: { units: totals.units, value: totals.value, withDeal: roomRows.filter((r) => r.dealId).length },
      months: monthBuckets(byDay.map((g) => ({ bookDate: g.bookDate, ...n(g) })), months),
      projects: rollUp(byProject.map((g) => ({ key: projectKeyOf(g), label: projectKeyOf(g), ...n(g) }))),
      sellers: rollUp(bySeller.map((g) => ({ key: sellerBucketKey(g, userOf(g)), label: sellerLabel(g), ...n(g) }))),
      agencies: bucketsOf(roomRows, (r) => ({ key: r.agencyKey, label: r.agency })),
      nationalities: bucketsOf(roomRows, (r) => ({ key: r.nationalityKey, label: r.nationality })),
      payments: bucketsOf(roomRows, (r) => ({ key: r.payment, label: r.paymentLabel })),
      stages: bucketsOf(roomRows, (r) => ({ key: r.stage, label: MANGO_STAGE_LABEL[r.stage] })),
      rooms: roomRows,
      roomsTruncated: rooms.length > ROOM_GUARD,
      ...reads.status,
    };
  }
}

/**
 * Each deal's payment word from its schedule rows, as the deal's payment tab says it
 * (payments.service `dealPaymentStatus`, payment.rules `dealPaymentStatusOf`).
 */
export function paymentStatusByDeal(
  rows: readonly { bookingId: string; amount: number; dueDate: Date | null; cancelledAt: Date | null; transactions: { kind: string; amount: number }[] }[],
  today: Date = paymentToday(),
): Map<string, DealPaymentStatus> {
  const byDeal = new Map<string, (typeof rows)[number][]>();
  for (const r of rows) byDeal.set(r.bookingId, [...(byDeal.get(r.bookingId) ?? []), r]);
  const out = new Map<string, DealPaymentStatus>();
  for (const [id, list] of byDeal) {
    out.set(id, dealPaymentStatusOf(list.map((r) => ({ status: scheduleStatus(r, today) })), summarise(list, today)));
  }
  return out;
}
