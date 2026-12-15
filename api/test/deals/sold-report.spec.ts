import 'reflect-metadata';
import { Reflector } from '@nestjs/core';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { RolesGuard } from '../../src/auth/guards';
import { DealsController } from '../../src/deals/deals.controller';
import { SoldReportService, paymentStatusByDeal, type SoldReport } from '../../src/deals/sold-report.service';
import {
  NO_DEAL, NO_PROJECT, SOLD_REPORT_BASIS, agencyBucket, mangoStageOf, monthBuckets, monthsOf, nationalityBucket, paymentBucket,
  rollUp, sellerBucketKey, soldReportRange,
} from '../../src/deals/sold-report.rules';

/**
 * #37 - the Sold tab's sales report. What it holds:
 *  - it is the Manager Report's "sold": Mango, by book date read as a Bangkok day, cancellations not
 *    counted, at the net price - and the units, value, months, projects and sellers are aggregated by
 *    the DATABASE, not summed over rows here;
 *  - agency, buyer nationality and payment come from our deal on each room, and a room with no deal
 *    here is said to have none;
 *  - every figure opens the rooms it counts: each bucket's count is the count of the rooms carrying
 *    its key, so the list a click opens can never disagree with the bar that was clicked;
 *  - management only.
 */

const at = (iso: string) => new Date(iso);
const row = (over: Record<string, unknown>) => ({
  maincode: 'MG1', docno: 'D0', bookNumber: null, contractNumber: null, projectCode: null, projectName: 'Sky', unitCode: null,
  room: null, building: null, roomType: null, customerCode: null, customerName: 'A buyer', saleCode: null, saleName: null,
  bookDate: null, contractDate: null, transferDate: null, cancelDate: null, cancelled: false, amount: 0, discount: 0, netAmount: 0,
  syncedAt: at('2026-12-15T01:00:00Z'),
  ...over,
});
// The period asked for: 1 Jan - 15 Dec 2026, Bangkok days.
const MANGO = [
  // 18:00 UTC on 31 Jan is 1 Feb in Bangkok: a February sale
  row({ docno: 'D1', contractNumber: 'C-1', room: '1201', saleName: 'MS ALICE WONG (ALICE)', netAmount: 3_000_000, bookDate: at('2026-01-31T18:00:00Z'), contractDate: at('2026-02-20T03:00:00Z') }),
  row({ docno: 'D2', contractNumber: 'C-2', room: '1202', saleName: 'ALICE WONG', netAmount: 2_000_000, bookDate: at('2026-03-10T03:00:00Z'), contractDate: at('2026-03-20T03:00:00Z'), transferDate: at('2026-06-01T03:00:00Z') }),
  row({ maincode: 'MG2', docno: 'D3', contractNumber: 'C-3', projectName: 'Park', room: '505', saleName: 'BOB', netAmount: 4_000_000, bookDate: at('2026-03-15T03:00:00Z') }),
  // cancelled: not sold
  row({ maincode: 'MG2', docno: 'D4', contractNumber: 'C-4', projectName: 'Park', room: '506', saleName: 'BOB', netAmount: 9_000_000, bookDate: at('2026-03-20T03:00:00Z'), cancelled: true, cancelDate: at('2026-04-01T03:00:00Z') }),
  // 23:00 on 31 Dec 2025 in Bangkok: last year
  row({ docno: 'D5', contractNumber: 'C-5', room: '1505', saleName: 'BOB', netAmount: 7_000_000, bookDate: at('2025-12-31T16:00:00Z') }),
  // 00:30 on 1 Jan 2026 in Bangkok: this year. No project name, no seller.
  row({ maincode: 'MG3', docno: 'D6', projectName: null, projectCode: 'PX', room: '9', netAmount: 1_000_000, bookDate: at('2025-12-31T17:30:00Z') }),
];
// our deals: on C-1 through an agency, on C-2 direct; nothing here for D3 or D6
const DEALS = [
  { id: 'd1', bookingNo: 'C-1', projectName: 'Sky', projectId: null, interestedProjects: [], unit: '1201', customerName: 'A buyer', agencyId: 'a1', agentName: null, closerId: null, leadId: 'l1', dealType: 'sale', sellingPrice: 3_000_000, discount: 0, rentMonthly: null, rentMonths: null },
  { id: 'd2', bookingNo: 'C-2', projectName: 'Sky', projectId: null, interestedProjects: [], unit: '1202', customerName: 'A buyer', agencyId: null, agentName: null, closerId: null, leadId: 'l2', dealType: 'sale', sellingPrice: 2_000_000, discount: 0, rentMonthly: null, rentMonths: null },
];

function matches(r: Record<string, any>, where: Record<string, any> = {}): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      const t = r[k] instanceof Date ? r[k].getTime() : NaN;
      return (!v.gte || t >= v.gte.getTime()) && (!v.lt || t < v.lt.getTime());
    }
    return r[k] === v;
  });
}
const sum = (rows: any[]) => ({ _count: { _all: rows.length }, _sum: { netAmount: rows.reduce((n, r) => n + r.netAmount, 0) } });

function db(over: Record<string, any> = {}) {
  const read = (where: any) => MANGO.filter((r) => matches(r, where));
  const mangoSale = {
    aggregate: jest.fn(async (q: any) => {
      const rows = read(q.where);
      return { ...sum(rows), _max: { syncedAt: rows.length ? at('2026-12-15T01:00:00Z') : null } };
    }),
    groupBy: jest.fn(async (q: any) => {
      const groups = new Map<string, any[]>();
      for (const r of read(q.where)) {
        const key = JSON.stringify(q.by.map((b: string) => (r as any)[b]));
        groups.set(key, [...(groups.get(key) ?? []), r]);
      }
      return [...groups.values()].map((rows) => ({ ...Object.fromEntries(q.by.map((b: string) => [b, (rows[0] as any)[b]])), ...sum(rows) }));
    }),
    findMany: jest.fn(async (q: any) => read(q.where).slice(0, q.take)),
  };
  return {
    mangoSale,
    booking: { findMany: jest.fn(async () => DEALS) },
    project: { findMany: jest.fn(async () => []) },
    agency: { findMany: jest.fn(async () => [{ id: 'a1', name: 'Best Homes' }]) },
    user: { findMany: jest.fn(async () => [{ id: 'u-alice', name: 'Alice Wong' }]) },
    customerLead: { findMany: jest.fn(async () => [{ id: 'l1', nationality: 'Chinese' }, { id: 'l2', nationality: null }]) },
    dealPaymentSchedule: {
      findMany: jest.fn(async () => [
        { bookingId: 'd1', amount: 100_000, dueDate: at('2026-02-01T00:00:00Z'), cancelledAt: null, transactions: [{ kind: 'payment', amount: 100_000 }] },
      ]),
    },
    ...over,
  } as any;
}
// Mango spells Alice two ways; both are her account
const sellerLinks = {
  resolver: jest.fn(async () => ({ index: null, links: new Map() })),
  resolve: (name: string | null) => ({ userId: /ALICE/.test(name ?? '') ? 'u-alice' : null }),
} as any;

const OLD = { ...process.env };
beforeAll(() => { process.env.MANGO_USER = 'reader'; process.env.MANGO_PASS = 'x'; });
afterAll(() => { process.env.MANGO_USER = OLD.MANGO_USER; process.env.MANGO_PASS = OLD.MANGO_PASS; });

const report = (prisma = db()) => new SoldReportService(prisma, sellerLinks).report({ from: '2026-01-01', to: '2026-12-15' });
const pick = (bs: { key: string; units: number; value: number }[]) => bs.map((b) => [b.key, b.units, b.value]);

describe('the figure is the Manager Report\'s: Mango, by book date as a Bangkok day, net, cancellations apart', () => {
  let r: SoldReport;
  let prisma: any;
  beforeAll(async () => { prisma = db(); r = await report(prisma); });

  it('says which source it is', () => {
    expect(r.basis).toBe(SOLD_REPORT_BASIS);
    expect(SOLD_REPORT_BASIS).toMatch(/^Source: Mango\. Sold = rooms booked in Mango in the period, by book date \(a Bangkok day\), cancellations not counted, at the net price/);
    expect(SOLD_REPORT_BASIS).toContain('the same figure as the Manager Report and CRM 360');
  });

  it('asks the database for the period as Bangkok instants', () => {
    const where = prisma.mangoSale.aggregate.mock.calls.map((c: any[]) => c[0].where).find((w: any) => w?.bookDate);
    expect(where).toEqual({ cancelled: false, bookDate: { gte: at('2025-12-31T17:00:00.000Z'), lt: at('2026-12-15T17:00:00.000Z') } });
  });

  it('counts four rooms sold - the cancelled one and last year\'s left out, the one sold at 00:30 on New Year\'s Day in', () => {
    expect(r.totals).toEqual({ units: 4, value: 10_000_000, withDeal: 2 });
    expect(r.rooms.map((x) => x.id).sort()).toEqual(['MG1:D1', 'MG1:D2', 'MG2:D3', 'MG3:D6']);
  });

  it('units, value, months, projects and sellers are the database\'s own sums', () => {
    const by = prisma.mangoSale.groupBy.mock.calls.map((c: any[]) => c[0].by.join('+'));
    expect(by).toEqual(expect.arrayContaining(['bookDate', 'projectName+projectCode', 'saleName+saleCode']));
    expect(prisma.mangoSale.aggregate.mock.calls.some((c: any[]) => c[0]._sum?.netAmount)).toBe(true);
  });

  it('by month: every month of the period, a February sale booked on 31 January UTC in February', () => {
    expect(r.months.map((m) => m.key)).toEqual(monthsOf('2026-01-01', '2026-12-15'));
    expect(r.months).toHaveLength(12);
    expect(pick(r.months.filter((m) => m.units))).toEqual([['2026-01', 1, 1_000_000], ['2026-02', 1, 3_000_000], ['2026-03', 2, 6_000_000]]);
  });

  it('by project, biggest first; a row with no project name goes under its code', () => {
    expect(pick(r.projects)).toEqual([['Sky', 2, 5_000_000], ['Park', 1, 4_000_000], ['PX', 1, 1_000_000]]);
  });

  it('by seller: two spellings of one of our people are one bar, under their name', () => {
    expect(r.sellers.map((s) => [s.label, s.units, s.value])).toEqual([
      ['Alice Wong', 2, 5_000_000], ['BOB', 1, 4_000_000], ['No seller on the record', 1, 1_000_000],
    ]);
    expect(r.sellers[0].key).toBe('user:u-alice');
  });

  it('by agency, from our deal on the room; a room with no deal here is said to have none', () => {
    expect(r.agencies.map((a) => [a.label, a.units])).toEqual([[NO_DEAL, 2], ['Best Homes', 1], ['Direct - no agency on the deal', 1]]);
  });

  it('by buyer nationality, from the customer on that deal', () => {
    expect(r.nationalities.map((a) => [a.label, a.units])).toEqual([[NO_DEAL, 2], ['Chinese', 1], ['Not recorded on the customer', 1]]);
  });

  it('by payment status, the deal\'s payment tab word, and where the paperwork is in Mango', () => {
    expect(r.payments.map((a) => [a.key, a.units])).toEqual([['no_deal', 2], ['paid', 1], ['none', 1]]);
    expect(r.stages.map((a) => [a.key, a.units])).toEqual([['booked', 2], ['contract', 1], ['transferred', 1]]);
  });

  it('every figure opens the rooms it counts: each bucket is exactly the rooms with its key', () => {
    const keyed: [keyof SoldReport, (x: SoldReport['rooms'][number]) => string][] = [
      ['months', (x) => x.month ?? ''], ['projects', (x) => x.project], ['sellers', (x) => x.sellerKey], ['agencies', (x) => x.agencyKey],
      ['nationalities', (x) => x.nationalityKey], ['payments', (x) => x.payment], ['stages', (x) => x.stage],
    ];
    for (const [name, keyOf] of keyed) {
      for (const b of r[name] as { key: string; units: number; value: number }[]) {
        const rooms = r.rooms.filter((x) => keyOf(x) === b.key);
        expect([name, b.key, rooms.length, rooms.reduce((n, x) => n + x.value, 0)]).toEqual([name, b.key, b.units, b.value]);
      }
    }
    expect(r.rooms.length).toBe(r.totals.units);
  });

  it('a room with a deal opens that deal; one without has nothing to open', () => {
    expect(r.rooms.find((x) => x.id === 'MG1:D1')).toMatchObject({ dealId: 'd1', day: '2026-02-01', month: '2026-02', room: '1201', number: 'C-1' });
    expect(r.rooms.find((x) => x.id === 'MG2:D3')!.dealId).toBeNull();
  });

  it('says when Mango was last read and how many rows it holds', () => {
    expect(r.mango).toEqual({ connected: true, rows: MANGO.length, syncedAt: '2026-12-15T01:00:00.000Z' });
    expect(r.incomplete).toBe(false);
  });
});

describe('what the report says when it cannot answer', () => {
  it('Mango not connected: no figures, said as such, nothing read', async () => {
    const prisma = db();
    delete process.env.MANGO_USER;
    try {
      const r = await report(prisma);
      expect(r.mango.connected).toBe(false);
      expect(r.totals.units).toBe(0);
      expect(r.rooms).toEqual([]);
      expect(prisma.mangoSale.aggregate).not.toHaveBeenCalled();
    } finally { process.env.MANGO_USER = 'reader'; }
  });

  it('a side read that fails is named, and the Mango figures still stand', async () => {
    const prisma = db({ dealPaymentSchedule: { findMany: jest.fn(async () => { throw new Error('down'); }) } });
    const r = await report(prisma);
    expect(r.totals.units).toBe(4);
    expect(r.incomplete).toBe(true);
    expect(r.missing).toEqual(['the payment schedules']);
  });

  it('a period that runs backwards, or a date that is not one, is refused - never an empty report', async () => {
    const svc = new SoldReportService(db(), sellerLinks);
    await expect(svc.report({ from: '2026-12-01', to: '2026-01-01' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.report({ from: '2026-02-30' })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('the rules', () => {
  it('the period: this year to today when none is given', () => {
    expect(soldReportRange(undefined, undefined, '2026-12-15')).toMatchObject({ from: '2026-01-01', to: '2026-12-15' });
    expect(soldReportRange('2026-06-01', undefined, '2026-12-15')).toMatchObject({ from: '2026-06-01', to: '2026-12-15' });
    expect(soldReportRange(undefined, '2025-03-31', '2026-12-15')).toMatchObject({ from: '2025-01-01', to: '2025-03-31' });
  });

  it('months across a year end, each once', () => {
    expect(monthsOf('2025-11-20', '2026-02-03')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
    expect(monthBuckets([{ bookDate: at('2026-02-28T17:00:00Z'), units: 2, value: 5 }], ['2026-02', '2026-03'])).toEqual([
      { key: '2026-02', label: '2026-02', units: 0, value: 0 }, { key: '2026-03', label: '2026-03', units: 2, value: 5 },
    ]);
  });

  it('roll-up joins groups on one key, keeps the longest label, biggest first', () => {
    expect(rollUp([
      { key: 'k', label: 'ALICE', units: 1, value: 1 }, { key: 'j', label: 'BOB', units: 1, value: 5 }, { key: 'k', label: 'MS ALICE (A)', units: 2, value: 6 },
    ])).toEqual([{ key: 'k', label: 'MS ALICE (A)', units: 3, value: 7 }, { key: 'j', label: 'BOB', units: 1, value: 5 }]);
  });

  it('the buckets for what only our deal knows', () => {
    expect(sellerBucketKey({ saleName: 'BOB' }, 'u-1')).toBe('user:u-1');
    expect(sellerBucketKey({ saleName: null, saleCode: null }, null)).toBe('mango:No seller on the record');
    expect(agencyBucket(null)).toEqual({ key: 'no_deal', label: NO_DEAL });
    expect(agencyBucket({ agencyId: null, agency: null }).key).toBe('direct');
    expect(agencyBucket({ agencyId: 'a', agency: 'X' })).toEqual({ key: 'agency:a', label: 'X' });
    expect(nationalityBucket(true, ' thai ')).toEqual({ key: 'nat:thai', label: 'thai' });
    expect(nationalityBucket(true, 'Thai').key).toBe(nationalityBucket(true, 'THAI').key);
    expect(nationalityBucket(true, '').key).toBe('not_recorded');
    expect(paymentBucket(false, 'paid').key).toBe('no_deal');
    expect(paymentBucket(true, undefined).key).toBe('none');
    expect(mangoStageOf({ contractDate: at('2026-01-01'), transferDate: null })).toBe('contract');
    expect(NO_PROJECT).toBe('(no project on the record)');
  });

  it('payment: the deal tab\'s word from its rows', () => {
    const today = at('2026-12-15T00:00:00Z');
    const rows = [
      { bookingId: 'paid', amount: 10, dueDate: at('2026-01-01'), cancelledAt: null, transactions: [{ kind: 'payment', amount: 10 }] },
      { bookingId: 'late', amount: 10, dueDate: at('2026-01-01'), cancelledAt: null, transactions: [] },
      { bookingId: 'part', amount: 10, dueDate: at('2027-06-01'), cancelledAt: null, transactions: [{ kind: 'payment', amount: 4 }] },
      { bookingId: 'later', amount: 10, dueDate: at('2027-06-01'), cancelledAt: null, transactions: [] },
    ];
    expect(Object.fromEntries(paymentStatusByDeal(rows, today))).toEqual({ paid: 'paid', late: 'overdue', part: 'partial', later: 'pending' });
  });
});

describe('who can read it', () => {
  const guard = new RolesGuard(new Reflector());
  const allowed = (role: string) => {
    const ctx = {
      getHandler: () => DealsController.prototype.soldReportOf,
      getClass: () => DealsController,
      switchToHttp: () => ({ getRequest: () => ({ user: { id: 'u', role, activeRole: role }, method: 'GET', originalUrl: '/api/deals/sold-report', url: '/api/deals/sold-report' }) }),
    } as any;
    try { return guard.canActivate(ctx); } catch (e) { if (e instanceof ForbiddenException) return false; throw e; }
  };

  it('management only, though the Sold tab is open to the sales team', () => {
    for (const role of ['manager', 'admin', 'super_admin']) expect([role, allowed(role)]).toEqual([role, true]);
    for (const role of ['sales', 'closer', 'staff', 'read_only', 'hr', 'marketing', 'agency_user']) expect([role, allowed(role)]).toEqual([role, false]);
  });

  it('is routed ahead of /deals/:id, so "sold-report" is never read as a deal id', () => {
    const order = Object.getOwnPropertyNames(DealsController.prototype);
    expect(order.indexOf('soldReportOf')).toBeGreaterThan(-1);
    expect(order.indexOf('detail')).toBeGreaterThan(-1);
    expect(order.indexOf('soldReportOf')).toBeLessThan(order.indexOf('detail'));
  });
});
