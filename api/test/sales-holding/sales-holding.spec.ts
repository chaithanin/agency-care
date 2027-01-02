import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  HOLD_REFUND_LABEL, NO_AGENCY_FOUND, NO_CLOSER_KEY, REMADE_REMARK, RESIGNED_KEY, customerKindLabel, holdClosers, holdMonths, holdStays,
  holdsByProject, outcomeTotals, parseHoldRefund, quotaLabel, quotaSideOf, salesByProject, salesHoldingRange, salesSummary, sqmOf, viewOf,
  type HoldRow, type PeriodHold, type SaleRow,
} from '../../src/sales-holding/sales-holding.rules';
import { SalesHoldingService } from '../../src/sales-holding/sales-holding.service';
import { parseHoldChange } from '../../src/deals/hold-follow-up.rules';

/**
 * Sales & Holding (owner, 2027-01-02): Mango's "Agency and sales report" and the "Holding unit for
 * all project" report as one page. What it must hold:
 *  - the sales are Mango's rooms booked in the period (cancellations left out, at the net price),
 *    grouped by project, with "Make new contract" on a room the same buyer cancelled and bought again,
 *    and the summary splitting new sales from contracts made again;
 *  - the agency comes first from Mango's own report, then our deal, then our customer of that name;
 *  - the holds are the deal board's, with square metres by Thai / foreign quota and the refund kind;
 *  - each hold of the period is Active, Booked or Cancelled, by month and by closer, with the
 *    closers who have left on one "Resigned" line;
 *  - sales only, holding only, or both; management, closers and the support-manager positions only.
 */

const at = (iso: string) => new Date(iso);

describe('the period and the view', () => {
  it('is this month to today when no day is given, and the days asked for otherwise', () => {
    expect(salesHoldingRange(undefined, undefined, '2027-01-02')).toMatchObject({ from: '2027-01-01', to: '2027-01-02' });
    expect(salesHoldingRange('2026-12-01', '2026-12-31', '2027-01-02')).toMatchObject({ from: '2026-12-01', to: '2026-12-31' });
    // a day, as the daily report is
    expect(salesHoldingRange('2026-12-15', '2026-12-15', '2027-01-02')).toMatchObject({ from: '2026-12-15', to: '2026-12-15' });
  });

  it('refuses a backwards range, a non-day and a range of more than three years', () => {
    expect(() => salesHoldingRange('2026-12-31', '2026-12-01')).toThrow(BadRequestException);
    expect(() => salesHoldingRange('yesterday', '2026-12-01')).toThrow(BadRequestException);
    expect(() => salesHoldingRange('2020-01-01', '2026-12-31')).toThrow(BadRequestException);
  });

  it('shows both unless sales only or holding only is asked for', () => {
    expect(viewOf(undefined)).toBe('both');
    expect(viewOf('sales')).toBe('sales');
    expect(viewOf('holding')).toBe('holding');
    expect(() => viewOf('everything')).toThrow(BadRequestException);
  });
});

describe('A. the sales', () => {
  const sale = (over: Partial<SaleRow>): SaleRow => ({
    id: 'x', project: 'Love It', area: 'A', room: '101', customer: 'Buyer', customerKind: null, agency: NO_AGENCY_FOUND, agencyId: null,
    agencyFrom: null, bookDate: '2026-12-05', contractDate: null, price: 1_000_000, seller: 'Seller', remark: null, number: null, dealId: null,
    ...over,
  });

  it('groups the rooms by project, the larger project first, with each project\'s total', () => {
    const projects = salesByProject([
      sale({ id: '1', project: 'Marina', price: 3_000_000.5 }),
      sale({ id: '2', project: 'Love It', room: '210', bookDate: '2026-12-09' }),
      sale({ id: '3', project: 'Love It', room: '105', bookDate: '2026-12-02', price: 2_500_000.25 }),
    ]);
    expect(projects.map((p) => p.project)).toEqual(['Love It', 'Marina']);
    expect(projects[0].rows.map((r) => r.id)).toEqual(['3', '2']); // by book day
    expect(projects[0]).toMatchObject({ units: 2, value: 3_500_000.25 });
  });

  it('splits new sales from contracts made again, as the owner\'s summary does', () => {
    // December 2026, Marina Golden Bay: 2 new sold for 7,131,250.00 and 1 contract made again for 8,400,000.00
    const s = salesSummary(salesByProject([
      sale({ id: '1', project: 'Marina', price: 3_500_000 }),
      sale({ id: '2', project: 'Marina', price: 3_631_250 }),
      sale({ id: '3', project: 'Marina', price: 8_400_000, remark: REMADE_REMARK }),
    ]));
    expect(s.lines[0]).toEqual({ project: 'Marina', newSold: 2, newSoldValue: 7_131_250, remade: 1, remadeValue: 8_400_000 });
    expect(s.total).toMatchObject({ project: 'Total', newSold: 2, remade: 1 });
  });

  it('says the kind of buyer in English whatever words Mango used', () => {
    expect(customerKindLabel('ลูกค้าต่างชาติ')).toBe('Foreign customer');
    expect(customerKindLabel('ลูกค้าไทย')).toBe('Thai customer');
    expect(customerKindLabel('บริษัทไทย')).toBe('Thai company');
    expect(customerKindLabel('')).toBeNull();
  });
});

describe('B. the holds', () => {
  it('puts a hold\'s square metres under Thai or foreign quota, and neither for the others', () => {
    expect(quotaSideOf('Foreign Quota')).toBe('fq');
    expect(quotaSideOf('Thai Quota')).toBe('th');
    expect(quotaSideOf('Thai Company')).toBe('th');
    expect(quotaSideOf('Lease-hold')).toBeNull();
    expect(quotaSideOf(null)).toBeNull();
    expect(quotaLabel('Foreign Quota')).toBe('Foreign');
    expect(quotaLabel('Thai Quota')).toBe('Thai');
  });

  it('reads a room\'s size however the unit list wrote it', () => {
    expect(sqmOf('35.5')).toBe(35.5);
    expect(sqmOf('35.5 sqm')).toBe(35.5);
    expect(sqmOf('26,5 ตร.ม.')).toBe(26.5);
    expect(sqmOf('1,250 sqm')).toBe(1250);
    expect(sqmOf('')).toBeNull();
    expect(sqmOf(null)).toBeNull();
  });

  it('totals each project\'s square metres by quota and what was paid', () => {
    const hold = (over: Partial<HoldRow>): HoldRow => ({
      dealId: 'd', bookingNo: null, project: 'LIWB', building: 'A', unit: '101', quota: 'Thai', quotaSide: 'th', sqm: 30, from: '2026-12-20', until: null,
      expired: false, customer: 'C', agency: 'Ag', seller: 'S', closer: 'Lennie', paid: 50_000, refund: null, remark: null, side: 'holding', ...over,
    });
    const [p] = holdsByProject([hold({}), hold({ dealId: 'e', quotaSide: 'fq', quota: 'Foreign', sqm: 47, paid: 20_000 }), hold({ dealId: 'f', quotaSide: null, sqm: 10 })]);
    expect(p).toMatchObject({ project: 'LIWB', thSqm: 30, fqSqm: 47, otherSqm: 10, paid: 120_000 });
  });

  it('takes only the three refund kinds, or clearing it', () => {
    expect(parseHoldRefund('refundable')).toBe('refundable');
    expect(parseHoldRefund('block_unit')).toBe('block_unit');
    expect(parseHoldRefund(null)).toBeNull();
    expect(parseHoldRefund('')).toBeNull();
    expect(() => parseHoldRefund('maybe')).toThrow(BadRequestException);
    expect(HOLD_REFUND_LABEL.non_refundable).toBe('Non refundable');
    // the hold window saves it with the reason and the deadline
    expect(parseHoldChange({ holdRefund: 'non_refundable' })).toEqual({ holdRefund: 'non_refundable' });
    expect(() => parseHoldChange({ holdRefund: 'x' })).toThrow(BadRequestException);
  });
});

describe('how each hold ended', () => {
  const HOLD = new Set(['holding_reservation', 'holding', 'reserve']);
  const WON = new Set(['completed']);
  const h = (oldStage: string | null, newStage: string, iso: string) => ({ oldStage, newStage, changedAt: at(iso) });

  it('is Booked when the deal moved on to a won stage, Cancelled any other way, Active while still on hold', () => {
    const created = at('2026-11-01T03:00:00Z');
    expect(holdStays({ status: 'completed', createdAt: created }, [h('open', 'holding_reservation', '2026-12-02T03:00:00Z'), h('holding_reservation', 'completed', '2026-12-10T03:00:00Z')], HOLD, WON))
      .toEqual([{ enteredAt: at('2026-12-02T03:00:00Z'), leftAt: at('2026-12-10T03:00:00Z'), outcome: 'booked', to: 'completed' }]);
    expect(holdStays({ status: 'missed', createdAt: created }, [h('open', 'holding_reservation', '2026-12-02T03:00:00Z'), h('holding_reservation', 'missed', '2026-12-03T03:00:00Z')], HOLD, WON)[0].outcome)
      .toBe('cancelled');
    expect(holdStays({ status: 'holding_reservation', createdAt: created }, [h('open', 'holding_reservation', '2026-12-02T03:00:00Z')], HOLD, WON))
      .toEqual([{ enteredAt: at('2026-12-02T03:00:00Z'), leftAt: null, outcome: 'active', to: null }]);
  });

  it('counts Holding to Reservation as the same hold, and a hold begun again as a new one', () => {
    const stays = holdStays({ status: 'cancelled', createdAt: at('2026-11-01T00:00:00Z') }, [
      h('open', 'holding', '2026-11-05T00:00:00Z'),
      h('holding', 'holding_reservation', '2026-11-06T00:00:00Z'),
      h('holding_reservation', 'second_follow_up', '2026-11-20T00:00:00Z'),
      h('second_follow_up', 'holding_reservation', '2026-12-01T00:00:00Z'),
      h('holding_reservation', 'cancelled', '2026-12-04T00:00:00Z'),
    ], HOLD, WON);
    expect(stays.map((s) => [s.enteredAt.toISOString().slice(0, 10), s.outcome])).toEqual([['2026-11-05', 'cancelled'], ['2026-12-01', 'cancelled']]);
  });

  it('starts the hold of a deal created on hold on the day it was created', () => {
    const created = at('2026-12-03T02:00:00Z');
    expect(holdStays({ status: 'completed', createdAt: created }, [h('holding_reservation', 'completed', '2026-12-09T00:00:00Z')], HOLD, WON))
      .toEqual([{ enteredAt: created, leftAt: at('2026-12-09T00:00:00Z'), outcome: 'booked', to: 'completed' }]);
    // no history at all: on hold now is one Active hold, anything else none
    expect(holdStays({ status: 'holding_reservation', createdAt: created }, [], HOLD, WON)).toEqual([{ enteredAt: created, leftAt: null, outcome: 'active', to: null }]);
    expect(holdStays({ status: 'open', createdAt: created }, [], HOLD, WON)).toEqual([]);
  });

  it('settles a stay the history leaves open by where the deal is now', () => {
    expect(holdStays({ status: 'completed', createdAt: at('2026-11-01T00:00:00Z') }, [h('open', 'holding_reservation', '2026-12-02T00:00:00Z')], HOLD, WON)[0])
      .toMatchObject({ outcome: 'booked', leftAt: null });
  });

  const held = (over: Partial<PeriodHold>): PeriodHold => ({
    dealId: 'd', bookingNo: null, project: 'LIWB', unit: '101', customer: 'C', closerKey: 'u1', closer: 'Lennie', day: '2026-12-02', month: '2026-12',
    leftDay: null, outcome: 'active', stage: null, ...over,
  });

  it('counts the period month by month, a month with none as zeros', () => {
    const months = holdMonths([held({}), held({ outcome: 'booked' }), held({ month: '2026-10', outcome: 'cancelled' })], ['2026-10', '2026-11', '2026-12']);
    expect(months).toEqual([
      { month: '2026-10', active: 0, booked: 0, cancelled: 1, total: 1 },
      { month: '2026-11', active: 0, booked: 0, cancelled: 0, total: 0 },
      { month: '2026-12', active: 1, booked: 1, cancelled: 0, total: 2 },
    ]);
    expect(outcomeTotals([held({}), held({ outcome: 'booked' })])).toEqual({ active: 1, booked: 1, cancelled: 0, total: 2 });
  });

  it('puts the closers who have left on one Resigned line naming them, last', () => {
    const lines = holdClosers([
      held({ closerKey: RESIGNED_KEY, closer: 'Marina', outcome: 'cancelled' }),
      held({ closerKey: RESIGNED_KEY, closer: 'Bow', outcome: 'booked' }),
      held({ closerKey: 'u1', closer: 'Lennie' }),
      held({ closerKey: 'u2', closer: 'Taisa' }),
      held({ closerKey: 'u2', closer: 'Taisa', outcome: 'booked' }),
      held({ closerKey: NO_CLOSER_KEY, closer: 'No closer on the deal' }),
    ]);
    expect(lines.map((l) => l.label)).toEqual(['Taisa', 'Lennie', 'No closer on the deal', 'Resigned']);
    expect(lines[3]).toMatchObject({ names: ['Marina', 'Bow'], booked: 1, cancelled: 1, total: 2 });
  });
});

// ── the service, over a database made of plain lists ──────────────────────────────────────────

type Rows = Record<string, unknown[]>;
function fakeDb(rows: Rows) {
  const match = (row: any, where: any): boolean => {
    if (!where) return true;
    return Object.entries(where).every(([k, cond]: [string, any]) => {
      if (k === 'AND') return (cond as any[]).every((w) => match(row, w));
      if (k === 'OR') return (cond as any[]).some((w) => match(row, w));
      const v = row[k];
      if (cond === null) return v == null;
      if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
        if ('in' in cond && !(cond.in as unknown[]).includes(v)) return false;
        if ('not' in cond && v === cond.not) return false;
        if ('gte' in cond && !(v >= cond.gte)) return false;
        if ('lt' in cond && !(v < cond.lt)) return false;
        if ('lte' in cond && !(v <= cond.lte)) return false;
        if ('contains' in cond) return String(v ?? '').toLowerCase().includes(String(cond.contains).toLowerCase());
        return true;
      }
      return v === cond;
    });
  };
  return new Proxy({}, {
    get: (_t, model: string) => ({
      findMany: async (args: any = {}) => {
        const list = (rows[model] ?? []).filter((r) => match(r, args.where));
        if (args.orderBy?.changedAt === 'asc') list.sort((a: any, b: any) => a.changedAt - b.changedAt);
        if (args.orderBy?.changedAt === 'desc') list.sort((a: any, b: any) => b.changedAt - a.changedAt);
        if (args.orderBy?.createdAt === 'desc') list.sort((a: any, b: any) => b.createdAt - a.createdAt);
        return list;
      },
      findFirst: async (args: any = {}) => (rows[model] ?? []).find((r) => match(r, args.where)) ?? null,
    }),
  });
}

const mango = (over: Record<string, unknown>) => ({
  maincode: 'MG1', docno: 'D0', bookNumber: null, contractNumber: null, projectCode: null, projectName: 'Love It', unitCode: null, room: '101',
  building: 'A', roomType: null, customerCode: null, customerName: 'A buyer', saleCode: null, saleName: 'Ann (Annie)', bookDate: null,
  contractDate: null, transferDate: null, cancelDate: null, cancelled: false, amount: 0, discount: 0, netAmount: 0, syncedAt: at('2027-01-02T06:00:00Z'),
  ...over,
});
const manager = { id: 'm1', role: 'manager', activeRole: 'manager' } as any;

describe('the service', () => {
  const env = { ...process.env };
  beforeEach(() => { process.env.MANGO_USER = 'u'; process.env.MANGO_PASS = 'p'; });
  afterAll(() => { process.env = env; });

  const db = fakeDb({
    mangoSale: [
      // December: a new sale, a contract made again, and the cancelled one it replaced
      mango({ docno: 'S1', bookDate: at('2026-12-04T17:30:00Z'), netAmount: 3_000_000, customerName: 'Mr. Tom Lee', room: '210' }),
      mango({ maincode: 'MG2', docno: 'S2', projectName: 'Marina Golden Bay', room: '1804-1805', building: 'C', customerCode: 'C9', customerName: 'Ms.Irina Fursova', bookDate: at('2026-12-20T03:00:00Z'), netAmount: 8_400_000 }),
      mango({ maincode: 'MG2', docno: 'S0', projectName: 'Marina Golden Bay', room: '1804-1805', building: 'C', customerCode: 'C9', customerName: 'Ms.Irina Fursova', bookDate: at('2026-06-01T03:00:00Z'), cancelled: true, netAmount: 8_000_000 }),
      // November, and a December cancellation: neither is December's sale
      mango({ docno: 'S3', bookDate: at('2026-11-20T03:00:00Z'), netAmount: 1 }),
      mango({ docno: 'S4', bookDate: at('2026-12-21T03:00:00Z'), cancelled: true, netAmount: 2 }),
    ],
    agencySaleImport: [{ id: 'i1', project: 'Love It', fileName: 'rpt.xls', rowCount: 1, uploadedByName: 'Joy', createdAt: at('2027-01-02T01:00:00Z') }],
    agencySale: [{
      id: 'r1', importId: 'i1', project: 'Love It', building: 'A', unit: '210', agentCode: 'AG1', agentName: 'Sea Realty', customerName: 'Mr. Tom Lee',
      customerType: 'ลูกค้าต่างชาติ', contractDate: at('2026-12-10T00:00:00Z'), saleStaff: 'Ann', price: 3_000_000, bookDate: at('2026-12-05T00:00:00Z'),
    }],
    agency: [{ id: 'ag1', code: 'X', name: 'Other Agency' }],
    booking: [
      {
        id: 'h1', bookingNo: 'BK-1', status: 'holding_reservation', subStatus: 'holding', deletedAt: null, dataScope: 'live', projectName: 'LIWB', unit: 'A-101',
        customerName: 'Holder', agencyId: null, agentName: null, saleId: 'u1', closerId: 'u2', createdAt: at('2026-12-01T00:00:00Z'), stageChangedAt: null,
        quotaCategory: 'Foreign Quota', bookingFee: 50_000, expireDate: at('2027-01-10T00:00:00Z'), holdNote: 'Waiting for the transfer', holdRefund: 'refundable',
        unitIds: ['un1'], unitId: null, building: 'A', projectId: null, interestedProjects: [], sellingPrice: 0, discount: 0, unitCount: 1,
      },
      {
        id: 'h2', bookingNo: 'BK-2', status: 'completed', deletedAt: null, dataScope: 'live', projectName: 'LIWB', unit: 'B-5', customerName: 'Buyer two',
        closerId: 'u3', createdAt: at('2026-11-01T00:00:00Z'), unitIds: [], unitId: null, projectId: null, interestedProjects: [],
      },
    ],
    leadStatusHistory: [
      { bookingId: 'h1', oldStage: 'open', newStage: 'holding_reservation', changedAt: at('2026-12-05T03:00:00Z') },
      { bookingId: 'h2', oldStage: 'open', newStage: 'holding_reservation', changedAt: at('2026-12-06T03:00:00Z') },
      { bookingId: 'h2', oldStage: 'holding_reservation', newStage: 'completed', changedAt: at('2026-12-12T03:00:00Z') },
    ],
    dealStage: [{ key: 'completed', label: 'Closed Deals', isWon: true }, { key: 'holding_reservation', label: 'Holding / Reservation', isWon: false }],
    unit: [{ id: 'un1', building: 'A', room: '101', size: '47.5 sqm', project: 'LIWB', roomType: '1BR', status: 'holding', priceTC: null, priceFQ: null, priceTQ: null }],
    user: [{ id: 'u1', name: 'Ann', isActive: true }, { id: 'u2', name: 'Lennie', isActive: true }, { id: 'u3', name: 'Marina', isActive: false }],
  });
  const svc = new SalesHoldingService(db as never);

  it('lists December\'s rooms sold by project, with Mango\'s agency and buyer kind and the contract made again', async () => {
    const r = await svc.report(manager, { from: '2026-12-01', to: '2026-12-31', view: 'sales' });
    expect(r.holding).toBeNull();
    const sales = r.sales!;
    expect(sales.total).toEqual({ units: 2, value: 11_400_000 });
    const rows = sales.projects.flatMap((p) => p.rows);
    const tom = rows.find((x) => x.id === 'MG1:S1')!;
    expect(tom).toMatchObject({ agency: 'Sea Realty', agencyFrom: 'mango_report', customerKind: 'Foreign customer', contractDate: '2026-12-10', bookDate: '2026-12-05', remark: null, seller: 'Ann (Annie)' });
    const irina = rows.find((x) => x.id === 'MG2:S2')!;
    expect(irina).toMatchObject({ remark: REMADE_REMARK, agency: NO_AGENCY_FOUND, agencyFrom: null, area: 'C', room: '1804-1805' });
    expect(sales.summary.total).toMatchObject({ newSold: 1, newSoldValue: 3_000_000, remade: 1, remadeValue: 8_400_000 });
    expect(sales.reportCopies).toEqual([expect.objectContaining({ project: 'Love It', fileName: 'rpt.xls', by: 'Joy' })]);
  });

  it('says Mango is not connected instead of showing no sales', async () => {
    delete process.env.MANGO_USER;
    const r = await svc.report(manager, { from: '2026-12-01', to: '2026-12-31', view: 'sales' });
    expect(r.sales).toMatchObject({ mango: { connected: false }, projects: [], total: { units: 0, value: 0 } });
  });

  it('lists the rooms on hold now, and the period\'s holds by outcome, month and closer', async () => {
    const r = await svc.report(manager, { from: '2026-12-01', to: '2026-12-31', view: 'holding' });
    expect(r.sales).toBeNull();
    const h = r.holding!;
    expect(h.projects).toHaveLength(1);
    expect(h.projects[0].rows[0]).toMatchObject({
      dealId: 'h1', quota: 'Foreign', quotaSide: 'fq', sqm: 47.5, from: '2026-12-05', until: '2027-01-10', paid: 50_000, refund: 'refundable',
      remark: 'Refundable · Waiting for the transfer', closer: 'Lennie', seller: 'Ann', building: 'A',
    });
    expect(h.total).toMatchObject({ units: 1, fqSqm: 47.5, thSqm: 0, paid: 50_000 });
    expect(h.totals).toEqual({ active: 1, booked: 1, cancelled: 0, total: 2 });
    expect(h.months).toEqual([{ month: '2026-12', active: 1, booked: 1, cancelled: 0, total: 2 }]);
    // Marina has left: her hold is on the Resigned line
    expect(h.closers.map((c) => [c.label, c.total])).toEqual([['Lennie', 1], ['Resigned', 1]]);
    expect(h.closers[1].names).toEqual(['Marina']);
    expect(h.holds.find((x) => x.dealId === 'h2')).toMatchObject({ outcome: 'booked', stage: 'Closed Deals', leftDay: '2026-12-12' });
  });

  it('is for management, closers and the support-manager positions only', async () => {
    await expect(svc.report({ id: 's1', role: 'sales', activeRole: 'sales' } as any, {})).rejects.toThrow(ForbiddenException);
    await expect(svc.report({ id: 'c1', role: 'closer', activeRole: 'closer' } as any, { view: 'holding' })).resolves.toBeTruthy();
    const withPosition = new SalesHoldingService(fakeDb({ employee: [{ userId: 'p1', position: 'agency_support_manager' }] }) as never);
    await expect(withPosition.report({ id: 'p1', role: 'sales', activeRole: 'sales' } as any, { view: 'holding' })).resolves.toBeTruthy();
  });
});

describe('the wiring', () => {
  const read = (p: string) => fs.readFileSync(path.join(__dirname, '../../src', p), 'utf8');

  it('adds the one approved column, at start-up and in the schema, and nothing else', () => {
    expect(read('prisma/prisma.service.ts')).toContain('ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "hold_refund" TEXT');
    expect(fs.readFileSync(path.join(__dirname, '../../prisma/schema.prisma'), 'utf8')).toMatch(/holdRefund\s+String\?\s+@map\("hold_refund"\)/);
  });

  it('is registered, behind the internal-only guard', () => {
    expect(read('app.module.ts')).toContain('SalesHoldingModule');
    const ctl = read('sales-holding/sales-holding.controller.ts');
    expect(ctl).toContain("@Controller('sales-holding')");
    expect(ctl).toContain('@UseGuards(InternalOnlyGuard)');
  });
});
