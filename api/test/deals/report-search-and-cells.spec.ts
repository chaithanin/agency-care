import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { DealsService } from '../../src/deals/deals.service';
import { KANBAN_STAGE_ORDER } from '../../src/common/kanban-stages';
import { reportCellList, LIST_LIMIT } from '../../src/deals/report-cell.rules';

/**
 * B2 (owner, 2026-12-09, 64.jpg) - Lead Status Quantitative Report: a date range and a keyword search
 * of its own, the reservation and closed counts at a glance, and every number opens the deals behind it.
 */
const ON_BOARD = [...KANBAN_STAGE_ORDER, 'holding', 'reserve'].map((key) => ({ key }));
const MGR = { id: 'mgr', role: 'admin', activeRole: 'admin' } as any;
const at = (d: string) => new Date(`${d}T03:00:00Z`);

function makeDb(deals: any[]) {
  return {
    dealsSetting: { findUnique: jest.fn().mockResolvedValue(null) },
    dealStage: { findMany: jest.fn().mockResolvedValue(ON_BOARD) },
    booking: { findMany: jest.fn().mockResolvedValue(deals) },
    customerLead: { findMany: jest.fn().mockResolvedValue([]) },
    employee: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'u-ann', name: 'Ann' }, { id: 'u-bo', name: 'Bo' }]) },
    $queryRawUnsafe: jest.fn().mockResolvedValue([]),
  } as any;
}
const svc = (db: any) => new DealsService(db, {} as any, {} as any, {} as any);

const DEALS = [
  { id: 'd1', leadId: 'L1', saleId: 'u-ann', closerId: null, status: 'open', customerName: 'Harry', bookingNo: 'BK-1', stageChangedAt: at('2026-12-01') },
  { id: 'd2', leadId: 'L2', saleId: 'u-ann', closerId: null, status: 'holding_reservation', subStatus: 'reservation', customerName: 'Mia', stageChangedAt: at('2026-12-05') },
  { id: 'd3', leadId: 'L2', saleId: 'u-ann', closerId: null, status: 'completed', customerName: 'Mia', stageChangedAt: at('2026-12-07') },
  { id: 'd4', leadId: 'L3', saleId: 'u-bo', closerId: null, status: 'holding_reservation', subStatus: 'reservation', customerName: 'Zed', stageChangedAt: at('2026-12-03') },
];

describe('B2 - the deals behind a number', () => {
  it('a row and a column: the deals counted there, newest stage move first', async () => {
    const r = await svc(makeDb(DEALS)).report(MGR, {});
    const ann = r.salesRows.find((x) => x.salesName === 'Ann')!;
    expect(ann.key).toBeTruthy();
    const one = await svc(makeDb(DEALS)).report(MGR, { row: ann.key, col: 'reservation' });
    expect(one.list).toMatchObject({ total: 1, customers: 1 });
    expect(one.list!.deals.map((d) => d.id)).toEqual(['d2']);
    expect(one.list!.deals[0]).toMatchObject({ customerName: 'Mia', column: 'reservation', salesName: 'Ann' });
  });

  it('the Total line (row "") spans every row; "customers" lists every deal of the row', async () => {
    const all = await svc(makeDb(DEALS)).report(MGR, { row: '', col: 'reservation' });
    expect(all.list!.deals.map((d) => d.id)).toEqual(['d2', 'd4']);
    expect(all.list!.total).toBe(all.totals.reservation);
    const ann = (await svc(makeDb(DEALS)).report(MGR, {})).salesRows.find((x) => x.salesName === 'Ann')!;
    const every = await svc(makeDb(DEALS)).report(MGR, { row: ann.key, col: 'customers' });
    // three deals, two customers (Mia has two) - the same count as the row's "No. of Customer"
    expect(every.list).toMatchObject({ total: 3, customers: ann.customers });
    expect(every.list!.deals.map((d) => d.id)).toEqual(['d3', 'd2', 'd1']);
  });

  it('no list unless asked; an unknown column lists nothing', async () => {
    expect((await svc(makeDb(DEALS)).report(MGR, {})).list).toBeUndefined();
    expect((await svc(makeDb(DEALS)).report(MGR, { row: '', col: 'bogus' })).list).toMatchObject({ total: 0, deals: [] });
  });

  it('the list is cut at LIST_LIMIT and says how many there were', () => {
    const cells = Array.from({ length: LIST_LIMIT + 3 }, (_, i) => ({ deal: { id: `d${i}`, leadId: `L${i}`, stageChangedAt: at('2026-12-01') }, col: 'open' as const }));
    const l = reportCellList([{ key: 'k', salesName: 'Ann', closerName: '—', cells }], '', 'open');
    expect(l.total).toBe(LIST_LIMIT + 3);
    expect(l.deals).toHaveLength(LIST_LIMIT);
  });
});

describe('B2 - the keyword search is the board\'s own', () => {
  it('q adds the board\'s search terms to the report\'s where', async () => {
    const db = makeDb(DEALS);
    await svc(db).report(MGR, { q: 'harry' });
    const where = JSON.stringify(db.booking.findMany.mock.calls[0][0].where);
    expect(where.toLowerCase()).toContain('harry');
    const none = makeDb(DEALS);
    await svc(none).report(MGR, {});
    expect(JSON.stringify(none.booking.findMany.mock.calls[0][0].where).toLowerCase()).not.toContain('harry');
  });

  it('the route passes q, row and col through', () => {
    const ctl = readFileSync(join(__dirname, '../../src/deals/deals.controller.ts'), 'utf8');
    expect(ctl).toContain("@Query('q') q?: string,");
    expect(ctl).toContain('return this.service.report(user, { period, owner, closer, dateField, dateFrom, dateTo, pipeline, q, row, col });');
  });
});

describe('B2 - the report dialog', () => {
  const page = readFileSync(join(__dirname, '../../../web/src/pages/DealsPage.tsx'), 'utf8');
  it('has its own search, "Show deals by" and From / To, starting from the board\'s', () => {
    // kept with the report's step of the history (2026-12-26), still starting from the board's
    expect(page).toContain("const [dateField, setDateField] = usePageState('dealReport.dateField', boardDateField ?? '');");
    expect(page).toContain('label="Search" placeholder="Customer, phone, project, agency, seller"');
    expect(page).toContain('if (q) p.q = q;');
  });
  it('shows the counts at a glance and every number opens its deals', () => {
    for (const label of ["label: 'Holding'", "label: 'Reservation'", "label: 'Closed deals'"]) expect(page).toContain(label);
    expect(page).toContain('{REPORT_COLS.map((c) => numCell(r[c.key] as number, r.key, c.key, firstName(r.salesName)))}');
    expect(page).toContain("{REPORT_COLS.map((c) => numCell(data.totals[c.key] || 0, '', c.key, 'Everyone', true))}");
    expect(page).toContain('<ReportCellList params={params} cell={cell}');
    expect(page).toContain('onOpenDeal={setOpenDealId} />}');
  });
});
