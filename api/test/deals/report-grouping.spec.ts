import 'reflect-metadata';
import { DealsService } from '../../src/deals/deals.service';

/**
 * Item 3 — Lead Status Quantitative Report grouping.
 * One report row per (Sales team × Closer team). Multiple Salespersons/Closers render in ONE row
 * (· -joined), sourced from CustomerLead.ownerIds / closerIds (Employee ids) with fallback to the
 * deal's primary saleId / closerId (User ids). A deal belongs to exactly one row — never double-counted.
 */
const MGR = { id: 'mgr', role: 'admin', activeRole: 'admin' } as any;

function makeDb({ deals, leads = [], emps = [], users = [] }: { deals: any[]; leads?: any[]; emps?: any[]; users?: any[] }) {
  return {
    dealsSetting: { findUnique: jest.fn().mockResolvedValue(null) },
    booking: { findMany: jest.fn().mockResolvedValue(deals) },
    customerLead: { findMany: jest.fn().mockResolvedValue(leads) },
    employee: { findMany: jest.fn().mockResolvedValue(emps) },
    user: { findMany: jest.fn().mockResolvedValue(users) },
  } as any;
}
const svc = (db: any) => new DealsService(db, {} as any, {} as any, {} as any);

describe('report grouping — multi-assignee, one row per team, no double count', () => {
  it('single Sales + single Closer (no lead team) → one row, primary User names', async () => {
    const r = await svc(makeDb({
      deals: [{ id: 'd1', leadId: null, saleId: 'u-sale', closerId: 'u-clo', status: 'open', customerName: 'C1' }],
      users: [{ id: 'u-sale', name: 'Sale One' }, { id: 'u-clo', name: 'Closer One' }],
    })).report(MGR, {});
    expect(r.salesRows).toHaveLength(1);
    expect(r.salesRows[0].salesName).toBe('Sale One');
    expect(r.salesRows[0].closerName).toBe('Closer One');
    expect(r.salesRows[0].open).toBe(1);
    expect(r.salesRows[0].customers).toBe(1);
    expect(r.dealCount).toBe(1);
  });

  it('multiple Salespersons via ownerIds → one row, · -joined names', async () => {
    const r = await svc(makeDb({
      deals: [{ id: 'd1', leadId: 'L1', saleId: 'u-sale', closerId: null, status: 'open', customerName: 'C1' }],
      leads: [{ id: 'L1', ownerIds: ['e-a', 'e-b'], closerIds: [] }],
      emps: [{ id: 'e-a', name: 'Alice' }, { id: 'e-b', name: 'Bob' }],
      users: [{ id: 'u-sale', name: 'Sale One' }],
    })).report(MGR, {});
    expect(r.salesRows).toHaveLength(1);
    expect(r.salesRows[0].salesName).toBe('Alice · Bob');
  });

  it('multiple Closers via closerIds → one row, · -joined closer names', async () => {
    const r = await svc(makeDb({
      deals: [{ id: 'd1', leadId: 'L1', saleId: null, closerId: 'u-clo', status: 'reserve', customerName: 'C1' }],
      leads: [{ id: 'L1', ownerIds: [], closerIds: ['e-c', 'e-d'] }],
      emps: [{ id: 'e-c', name: 'Chris' }, { id: 'e-d', name: 'David' }],
    })).report(MGR, {});
    expect(r.salesRows[0].closerName).toBe('Chris · David');
    expect(r.salesRows[0].reservation).toBe(1);
  });

  it('two deals for the SAME team → one row; counts aggregate; no double count', async () => {
    const r = await svc(makeDb({
      deals: [
        { id: 'd1', leadId: 'L1', saleId: 'u1', closerId: 'u2', status: 'open', customerName: 'C1' },
        { id: 'd2', leadId: 'L2', saleId: 'u1', closerId: 'u2', status: 'holding', customerName: 'C2' },
      ],
      leads: [{ id: 'L1', ownerIds: ['e-a'], closerIds: ['e-x'] }, { id: 'L2', ownerIds: ['e-a'], closerIds: ['e-x'] }],
      emps: [{ id: 'e-a', name: 'Alice' }, { id: 'e-x', name: 'Xavier' }],
      users: [{ id: 'u1', name: 'U1' }, { id: 'u2', name: 'U2' }],
    })).report(MGR, {});
    expect(r.salesRows).toHaveLength(1);
    expect(r.salesRows[0].customers).toBe(2);
    expect(r.salesRows[0].open).toBe(1);
    expect(r.salesRows[0].holding).toBe(1);
    expect(r.dealCount).toBe(2);
    expect(r.totals.customers).toBe(2);
  });

  it('a deal with 3 owners is counted ONCE (one bucket), not once per owner', async () => {
    const r = await svc(makeDb({
      deals: [{ id: 'd1', leadId: 'L1', saleId: 'u1', closerId: null, status: 'open', customerName: 'C1' }],
      leads: [{ id: 'L1', ownerIds: ['e-a', 'e-b', 'e-c'], closerIds: [] }],
      emps: [{ id: 'e-a', name: 'A' }, { id: 'e-b', name: 'B' }, { id: 'e-c', name: 'C' }],
      users: [{ id: 'u1', name: 'U1' }],
    })).report(MGR, {});
    expect(r.salesRows).toHaveLength(1);
    expect(r.totals.open).toBe(1);
    expect(r.totals.customers).toBe(1);
    expect(r.salesRows[0].salesName).toBe('A · B · C');
  });

  it('different teams → separate rows', async () => {
    const r = await svc(makeDb({
      deals: [
        { id: 'd1', leadId: 'L1', saleId: 'u1', closerId: null, status: 'open', customerName: 'C1' },
        { id: 'd2', leadId: 'L2', saleId: 'u2', closerId: null, status: 'open', customerName: 'C2' },
      ],
      leads: [{ id: 'L1', ownerIds: ['e-a'], closerIds: [] }, { id: 'L2', ownerIds: ['e-b'], closerIds: [] }],
      emps: [{ id: 'e-a', name: 'Alice' }, { id: 'e-b', name: 'Bob' }],
      users: [{ id: 'u1', name: 'U1' }, { id: 'u2', name: 'U2' }],
    })).report(MGR, {});
    expect(r.salesRows).toHaveLength(2);
    expect(r.totals.open).toBe(2);
  });
});
