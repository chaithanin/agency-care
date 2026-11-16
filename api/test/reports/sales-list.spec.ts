/**
 * The sales list on One Report (owner, 2026-10-16): who sold which project, which room, for how
 * much, this period.
 *
 * The rules are tested on real rows. Two things are worth more than the shape of the table:
 *
 *   · it reads the SAME rows, the same won stages and the same value rule as Closed Deals. A sale
 *     that appears on one screen and not the other, or at a different price, is the kind of fault
 *     that is found in a meeting rather than in a log;
 *   · sales money and rental money stay apart. A rental's "value" is the whole contract rent, and
 *     adding that into a sales total would overstate the month by the length of a lease.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import {
  SALES_LIST_BASIS, SalesListBooking, bySeller, salesListRow, salesListTotals, sortSalesList,
} from '../../src/report/sales-list.rules';

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

const SERVICE = SRC('report', 'report.service.ts');
const CONTROLLER = SRC('report', 'report.controller.ts');
const DEALS = SRC('deals', 'deals.service.ts');
const TAB = WEB('pages', 'OneReportTab.tsx');

const names = {
  user: new Map([['u-anna', 'Anna'], ['u-ben', 'Ben']]),
  agency: new Map([['ag-1', 'Baan Dee Property']]),
};

const sale = (over: Partial<SalesListBooking> = {}): SalesListBooking => ({
  id: 'b1',
  bookingNo: 'BK-0001',
  status: 'completed',
  stageChangedAt: '2026-10-14T10:00:00.000Z',
  projectName: 'The Riverside',
  unit: 'A-1204',
  roomType: '2 Bedroom',
  unitCount: 1,
  customerName: 'Khun Somchai',
  saleId: 'u-anna',
  closerId: 'u-ben',
  agencyId: 'ag-1',
  sellingPrice: 5_000_000,
  discount: 200_000,
  ...over,
});

describe('one row per closed deal', () => {
  const row = salesListRow(sale(), names);

  it('says who sold it, which project, which room and for how much', () => {
    expect(row.sellerName).toBe('Anna');
    expect(row.closerName).toBe('Ben');
    expect(row.project).toBe('The Riverside');
    expect(row.unit).toBe('A-1204');
    expect(row.roomType).toBe('2 Bedroom');
    expect(row.value).toBe(4_800_000); // price less discount, the figure Closed Deals shows
    expect(row.agencyName).toBe('Baan Dee Property');
    expect(row.dealType).toBe('sale');
  });

  it('keeps the ids beside the names, so a seller who has left is still findable', () => {
    const gone = salesListRow(sale({ saleId: 'u-gone' }), names);
    expect(gone.sellerName).toBeNull();
    expect(gone.sellerId).toBe('u-gone');
  });

  it('a deal with no seller recorded is not dropped', () => {
    const orphan = salesListRow(sale({ saleId: null }), names);
    expect(orphan.sellerId).toBeNull();
    expect(orphan.sellerName).toBeNull();
    expect(bySeller([orphan])[0].sellerName).toBe('Unassigned');
  });

  it('a rental is worth its whole contract rent, not a sale price', () => {
    const rent = salesListRow(sale({
      dealType: 'rental', sellingPrice: null, rentMonthly: 30_000, rentMonths: 12,
    }), names);
    expect(rent.dealType).toBe('rental');
    expect(rent.value).toBe(360_000);
  });

  it('a rental whose term nobody entered is worth 0, never an invented year', () => {
    const rent = salesListRow(sale({ dealType: 'rental', rentMonthly: 30_000, rentMonths: null }), names);
    expect(rent.value).toBe(0);
  });

  it('missing project, unit or room type come back null rather than blank strings', () => {
    const thin = salesListRow(sale({ projectName: null, unit: null, roomType: null }), names);
    expect(thin.project).toBeNull();
    expect(thin.unit).toBeNull();
    expect(thin.roomType).toBeNull();
  });

  it('a row with no unit count still counts as one unit', () => {
    expect(salesListRow(sale({ unitCount: null }), names).units).toBe(1);
    expect(salesListRow(sale({ unitCount: 3 }), names).units).toBe(3);
  });

  it('newest first — the question starts with today', () => {
    const rows = [
      salesListRow(sale({ id: 'old', stageChangedAt: '2026-10-01T00:00:00.000Z' }), names),
      salesListRow(sale({ id: 'new', stageChangedAt: '2026-10-15T00:00:00.000Z' }), names),
    ];
    expect(sortSalesList(rows).map((r) => r.id)).toEqual(['new', 'old']);
  });
});

describe('the totals keep sales and rent apart', () => {
  const rows = [
    salesListRow(sale({ id: 's1' }), names),
    salesListRow(sale({ id: 's2', saleId: 'u-ben', sellingPrice: 3_000_000, discount: 0, unitCount: 2, projectName: 'Park View' }), names),
    salesListRow(sale({ id: 'r1', dealType: 'rental', rentMonthly: 25_000, rentMonths: 24 }), names),
  ];
  const t = salesListTotals(rows);

  it('a sales total that never includes a lease', () => {
    expect(t.salesValue).toBe(7_800_000); // 4.8M + 3M, the rental excluded
    expect(t.rentalValue).toBe(600_000);
    expect(t.rentalDeals).toBe(1);
  });

  it('counts deals, units, sellers and projects', () => {
    expect(t.deals).toBe(3);
    expect(t.units).toBe(4); // 1 + 2 + 1
    expect(t.sellers).toBe(2); // Anna and Ben
    expect(t.projects).toBe(2); // The Riverside and Park View
  });

  it('an empty period totals zero rather than failing', () => {
    expect(salesListTotals([])).toEqual({
      deals: 0, units: 0, salesValue: 0, rentalValue: 0, rentalDeals: 0, sellers: 0, projects: 0,
    });
  });
});

describe('per seller', () => {
  const rows = [
    salesListRow(sale({ id: 'a1', saleId: 'u-anna' }), names),
    salesListRow(sale({ id: 'a2', saleId: 'u-anna', sellingPrice: 1_000_000, discount: 0 }), names),
    salesListRow(sale({ id: 'b1', saleId: 'u-ben', sellingPrice: 9_000_000, discount: 0 }), names),
    salesListRow(sale({ id: 'b2', saleId: 'u-ben', dealType: 'rental', rentMonthly: 10_000, rentMonths: 12 }), names),
  ];
  const seller = bySeller(rows);

  it('biggest sales value first', () => {
    expect(seller.map((s) => s.sellerName)).toEqual(['Ben', 'Anna']);
    expect(seller[0].salesValue).toBe(9_000_000);
    expect(seller[1].salesValue).toBe(5_800_000);
  });

  it('and a seller’s rent is their own column, not folded into their sales', () => {
    expect(seller[0].rentalValue).toBe(120_000);
    expect(seller[0].deals).toBe(2);
    expect(seller[0].salesValue).toBe(9_000_000);
  });
});

describe('it cannot disagree with Closed Deals', () => {
  it('because it reads the same won stages', () => {
    expect(SERVICE).toContain('dealStage.findMany({ where: { isWon: true }');
    expect(DEALS).toContain('dealStage.findMany({ where: { isWon: true }');
  });

  it('the same rows', () => {
    expect(SERVICE).toContain('this.prisma.booking.findMany');
    expect(SERVICE).toContain('deletedAt: null');
  });

  it('and the same value rule, imported rather than rewritten', () => {
    const rules = SRC('report', 'sales-list.rules.ts');
    expect(rules).toContain("from '../deals/deal-kind'");
    expect(rules).not.toContain('sellingPrice ?? 0) -');
  });

  /**
   * This pinned the literal `{ gte: new Date(from), lt: dayAfter(to) }` until 2026-11-16. That
   * expression is gone and the rule it stood for is now stronger, so the assertion moved to the
   * rule rather than being deleted:
   *
   *   then  half-open on the next UTC midnight — the last day counts
   *   now   half-open on the next BANGKOK midnight — the last day counts, and so does a deal
   *         closed before 07:00, which used to land in the previous day
   */
  it('the closing date covers the whole last day, in the business zone', () => {
    expect(SERVICE).toContain('stageChangedAt: businessRange(from, to)');
    expect(SERVICE).toContain('const businessRange = (from: string, to: string) => ({');
    expect(SERVICE).toContain('lt: businessDayStart(dayAfter(to)),');
    // Paired with the positives above: the old UTC literal must be gone, and `lte` on a timestamp
    // was never acceptable here.
    expect(SERVICE).not.toContain('stageChangedAt: { gte: new Date(from), lt: dayAfter(to) }');
    expect(SERVICE).not.toContain('stageChangedAt: { gte, lte }');
  });

  it('and the page says what the figures are, since the card above counts something else', () => {
    expect(SALES_LIST_BASIS).toContain('CLOSED in this period');
    expect(SALES_LIST_BASIS).toContain('commission posted in the period');
    expect(TAB).toContain('{sales.basis}');
  });
});

describe('the endpoint and the section', () => {
  it('is on /reports with the same roles as the dashboard it sits on', () => {
    const i = CONTROLLER.indexOf("@Get('sales-list')");
    expect(i).toBeGreaterThan(-1);
    expect(CONTROLLER.slice(Math.max(0, i - 200), i)).toContain("@Roles('admin', 'closer')");
  });

  it('an empty or impossible date falls back to this month', () => {
    const i = CONTROLLER.indexOf("@Get('sales-list')");
    const body = CONTROLLER.slice(i, i + 700);
    // The round-trip day check now comes from `common/day-range` instead of being written out
    // here — it was the third hand-written copy in this one file. The rule is unchanged and the
    // helper's own tests pin it; what this asserts is that the route still goes through it and
    // still falls back to the month rather than handing Prisma an Invalid Date.
    expect(body).toContain('dayStringOr(');
    expect(body).toContain('firstOfMonth');
    expect(CONTROLLER).toMatch(/import \{[^}]*dayStringOr[^}]*\} from '\.\.\/common\/day-range'/);
  });

  it('the section is inside the export box, so it is in the PDF', () => {
    const open = TAB.indexOf('id="onereport-report"');
    const section = TAB.indexOf('Sales — deals closed in');
    expect(open).toBeGreaterThan(-1);
    expect(section).toBeGreaterThan(open);
  });

  it('it loads separately, so one failure does not blank the other', () => {
    expect(TAB).toContain("api.get<SalesListData>('/reports/sales-list'");
    expect(TAB).toContain('setSalesError');
  });

  it('and shows the ten columns the owner asked for', () => {
    for (const h of ['Closed', 'Seller', 'Closer', 'Project', 'Unit', 'Room type', 'Customer', 'Agency', 'Type', 'Value']) {
      expect(TAB).toContain(`'${h}'`);
    }
  });
});
