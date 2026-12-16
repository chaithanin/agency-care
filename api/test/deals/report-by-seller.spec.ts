import 'reflect-metadata';
import { DealsService } from '../../src/deals/deals.service';
import { KANBAN_STAGE_ORDER } from '../../src/common/kanban-stages';

// The Leads report, one row per seller (owner, 2026-12-15, #32 Pipelines): the per-seller pipeline.
const ON_BOARD = [...KANBAN_STAGE_ORDER, 'holding', 'reserve'].map((key) => ({ key }));
const MGR = { id: 'mgr', role: 'admin', activeRole: 'admin' } as any;

function makeDb({ deals, leads = [], emps = [], users = [] }: { deals: any[]; leads?: any[]; emps?: any[]; users?: any[] }) {
  return {
    dealsSetting: { findUnique: jest.fn().mockResolvedValue(null) }, dealStage: { findMany: jest.fn().mockResolvedValue(ON_BOARD) },
    booking: { findMany: jest.fn().mockResolvedValue(deals) },
    customerLead: { findMany: jest.fn().mockResolvedValue(leads) },
    employee: { findMany: jest.fn().mockResolvedValue(emps) },
    user: { findMany: jest.fn().mockResolvedValue(users) },
  } as any;
}
const svc = (db: any) => new DealsService(db, {} as any, {} as any, {} as any);

describe('the Leads report by seller', () => {
  const data = {
    deals: [
      { id: 'd1', leadId: 'L1', saleId: 'u-a', closerId: 'u-c', status: 'open', customerName: 'C1' },
      { id: 'd2', leadId: 'L2', saleId: null, closerId: null, status: 'open', customerName: 'C2' },
      { id: 'd3', leadId: 'L3', saleId: 'u-b', closerId: null, status: 'reserve', customerName: 'C3' },
      { id: 'd4', leadId: null, saleId: null, closerId: null, status: 'open', customerName: 'C4' },
    ],
    // L1 shared by Anna and Ben; L2 has only Ben as its seller
    leads: [{ id: 'L1', ownerIds: ['e-a', 'e-b'], closerIds: [] }, { id: 'L2', ownerIds: ['e-b'], closerIds: [] }, { id: 'L3', ownerIds: [], closerIds: [] }],
    emps: [{ id: 'e-a', name: 'Anna', userId: 'u-a' }, { id: 'e-b', name: 'Ben', userId: 'u-b' }],
    users: [{ id: 'u-a', name: 'Anna' }, { id: 'u-b', name: 'Ben' }, { id: 'u-c', name: 'Closer' }],
  };

  it('each deal in the row of its own seller, else the customer\'s first seller; no closer column', async () => {
    const r = await svc(makeDb(data)).report(MGR, { by: 'seller' });
    const rows = Object.fromEntries(r.salesRows.map((x) => [x.salesName, x]));
    expect(Object.keys(rows).sort()).toEqual(['Anna', 'Ben', 'Unassigned']);
    expect(rows.Anna).toMatchObject({ saleId: 'u-a', closerId: null, closerName: '—', open: 1, customers: 1 });
    expect(rows.Ben).toMatchObject({ saleId: 'u-b', open: 1, reservation: 1, customers: 2 });
    expect(rows.Unassigned).toMatchObject({ saleId: null, key: '-', open: 1 });
    // still one row per deal: the rows add up to the total
    expect(r.dealCount).toBe(4);
    expect(r.salesRows.reduce((n, x) => n + x.open + x.reservation, 0)).toBe(4);
  });

  it('a seller\'s row opens the deals behind it', async () => {
    const r = await svc(makeDb(data)).report(MGR, { by: 'seller', row: 'u-b', col: 'open' });
    expect(r.list!.deals.map((d) => d.id)).toEqual(['d2']);
  });

  it('without `by`, the rows are teams, as before', async () => {
    const r = await svc(makeDb(data)).report(MGR, {});
    expect(r.salesRows.map((x) => x.salesName).sort()).toEqual(['Anna · Ben', 'Ben', 'Unassigned']);
  });
});
