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

  // Defect fix (post-acceptance): the same person referenced by Employee id (lead.ownerIds) in one
  // deal and by User id (deal.saleId) in another must collapse into ONE row — not split into two
  // identical-looking "Harry | Lennie" rows.
  it('same person via Employee id (ownerIds) and User id (saleId) → ONE row (no split)', async () => {
    const r = await svc(makeDb({
      deals: [
        { id: 'd1', leadId: 'L1', saleId: 'user-harry', closerId: 'user-lennie', status: 'open', customerName: 'C1' },
        { id: 'd2', leadId: null, saleId: 'user-harry', closerId: 'user-lennie', status: 'reserve', customerName: 'C2' },
      ],
      leads: [{ id: 'L1', ownerIds: ['emp-harry'], closerIds: ['emp-lennie'] }],
      emps: [{ id: 'emp-harry', name: 'Harry', userId: 'user-harry' }, { id: 'emp-lennie', name: 'Lennie', userId: 'user-lennie' }],
      users: [{ id: 'user-harry', name: 'Harry' }, { id: 'user-lennie', name: 'Lennie' }],
    })).report(MGR, {});
    expect(r.salesRows).toHaveLength(1);            // was 2 before the canonical-id fix
    expect(r.salesRows[0].salesName).toBe('Harry');
    expect(r.salesRows[0].closerName).toBe('Lennie');
    expect(r.salesRows[0].open).toBe(1);
    expect(r.salesRows[0].reservation).toBe(1);
    expect(r.salesRows[0].customers).toBe(2);
  });
});

describe('report date filter — inherits the board date-range semantics', () => {
  it("dateField='deal' → where.bookingDate range applied", async () => {
    const db = makeDb({ deals: [] });
    await svc(db).report(MGR, { dateFrom: '2026-08-19', dateTo: '2026-08-21', dateField: 'deal' });
    const where = db.booking.findMany.mock.calls[0][0].where;
    expect(where.bookingDate).toBeDefined();
    expect(where.bookingDate.gte).toEqual(new Date('2026-08-19'));
    expect(where.bookingDate.lte).toEqual(new Date('2026-08-21T23:59:59'));
  });

  it("dateField='created' → filters via linked lead createdAt (OR leadId clause)", async () => {
    const db = makeDb({ deals: [] });
    db.customerLead.findMany = jest.fn().mockResolvedValue([{ id: 'L1' }, { id: 'L2' }]);
    await svc(db).report(MGR, { dateFrom: '2026-08-19', dateTo: '2026-08-21', dateField: 'created' });
    const where = JSON.stringify(db.booking.findMany.mock.calls[0][0].where);
    expect(where).toContain('"leadId":{"in":["L1","L2"]}');
    expect(db.customerLead.findMany).toHaveBeenCalled();
  });

  it('no date range → no date clause added', async () => {
    const db = makeDb({ deals: [] });
    await svc(db).report(MGR, {});
    const where = db.booking.findMany.mock.calls[0][0].where;
    expect(where.bookingDate).toBeUndefined();
  });

  // Manual-acceptance case: Salesperson + date range must intersect (AND), never OR / date-only.
  it('applies BOTH the Salesperson filter AND the date range (intersection)', async () => {
    const db = {
      dealsSetting: { findUnique: jest.fn().mockResolvedValue(null) },
      booking: { findMany: jest.fn().mockResolvedValue([]) },
      customerLead: { findMany: jest.fn().mockResolvedValue([]) },
      employee: { findFirst: jest.fn().mockResolvedValue({ id: 'emp-thomas' }), findMany: jest.fn().mockResolvedValue([]) },
      user: { findMany: jest.fn().mockResolvedValue([]) },
    } as any;
    await svc(db).report(MGR, { owner: 'user-thomas', dateField: 'deal', dateFrom: '2026-08-19', dateTo: '2026-08-21' });
    const where = db.booking.findMany.mock.calls[0][0].where;
    // Salesperson constraint present in the AND set (saleId), and closer-only NOT matched
    expect(Array.isArray(where.AND)).toBe(true);
    expect(JSON.stringify(where.AND)).toContain('"saleId":"user-thomas"');
    expect(JSON.stringify(where.AND)).not.toContain('"closerId":"user-thomas"');
    // Date constraint present alongside (all top-level where props are AND-composed by Prisma)
    expect(where.bookingDate).toBeDefined();
    expect(where.bookingDate.gte).toEqual(new Date('2026-08-19'));
    expect(where.bookingDate.lte).toEqual(new Date('2026-08-21T23:59:59'));
  });
});
