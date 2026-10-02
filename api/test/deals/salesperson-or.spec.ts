import 'reflect-metadata';
import { DealsService } from '../../src/deals/deals.service';
import { KANBAN_STAGE_ORDER } from '../../src/common/kanban-stages';

// report() counts only deals in an ACTIVE board stage (it asks dealStage). Every stage is active here,
// including the old holding/reserve keys, so the deals in these tests are all on the board.
const ON_BOARD = [...KANBAN_STAGE_ORDER, 'holding', 'reserve'].map((key) => ({ key }));

/**
 * Item 3 — Salesperson filter rule (`salespersonOr`).
 * "Salesperson" = primary Sales (Booking.saleId) OR co-sales (CustomerLead.ownerIds).
 * A person who is ONLY a Closer (Booking.closerId / lead.closerIds) MUST NOT match.
 * `ownerOr` (sale OR closer) is left unchanged for the board — this proves they differ.
 */
const MGR = { id: 'mgr', role: 'admin', activeRole: 'admin' } as any;

function makeDb(opts: { emp?: any; salesLeads?: any[]; deals?: any[] } = {}) {
  return {
    dealsSetting: { findUnique: jest.fn().mockResolvedValue(null) }, dealStage: { findMany: jest.fn().mockResolvedValue(ON_BOARD) },
    employee: {
      findFirst: jest.fn().mockResolvedValue(opts.emp ?? null),
      findMany: jest.fn().mockResolvedValue([]),
    },
    customerLead: { findMany: jest.fn().mockResolvedValue(opts.salesLeads ?? []) },
    booking: { findMany: jest.fn().mockResolvedValue(opts.deals ?? []) },
    user: { findMany: jest.fn().mockResolvedValue([]) },
  } as any;
}
const svc = (db: any) => new DealsService(db, {} as any, {} as any, {} as any);
const flat = (v: unknown) => JSON.stringify(v);

describe('salespersonOr — Item 3 salesperson filter semantics', () => {
  it('CASE A: primary salesperson → OR includes { saleId }', async () => {
    const or = await (svc(makeDb({ emp: { id: 'emp-1' } })) as any).salespersonOr('user-A');
    expect(or).toContainEqual({ saleId: 'user-A' });
  });

  it('CASE B: co-salesperson via ownerIds → OR includes { leadId: { in } } and queries ownerIds only', async () => {
    const db = makeDb({ emp: { id: 'emp-1' }, salesLeads: [{ id: 'lead-1' }, { id: 'lead-2' }] });
    const or = await (svc(db) as any).salespersonOr('user-B');
    expect(or).toContainEqual({ leadId: { in: ['lead-1', 'lead-2'] } });
    const where = db.customerLead.findMany.mock.calls[0][0].where;
    expect(where).toHaveProperty('ownerIds');       // sales membership = ownerIds
    expect(where).not.toHaveProperty('closerIds');  // NOT closerIds
  });

  it('CASE C: closer-only person → OR is just { saleId } (no closerId, no leadId)', async () => {
    // A closer-only person is in no lead.ownerIds, so the ownerIds lookup returns [].
    const or = await (svc(makeDb({ emp: { id: 'emp-closer' }, salesLeads: [] })) as any).salespersonOr('user-C');
    expect(or).toEqual([{ saleId: 'user-C' }]);
    expect(flat(or)).not.toContain('closerId');
  });

  it('CASE D: unrelated person → OR is just { saleId }', async () => {
    const or = await (svc(makeDb({ emp: null, salesLeads: [] })) as any).salespersonOr('user-D');
    expect(or).toEqual([{ saleId: 'user-D' }]);
    expect(flat(or)).not.toContain('closerId');
  });

  it('contrast: ownerOr includes closerId, salespersonOr does NOT (they are different rules)', async () => {
    const db = makeDb({ emp: { id: 'emp-1' }, salesLeads: [] });
    const owner = await (svc(db) as any).ownerOr('user-Z');
    const sales = await (svc(db) as any).salespersonOr('user-Z');
    expect(flat(owner)).toContain('closerId');
    expect(flat(sales)).not.toContain('closerId');
  });

  it('report() applies salespersonOr for the owner filter — where has saleId, never closerId', async () => {
    const db = makeDb({ emp: { id: 'emp-1' }, salesLeads: [{ id: 'lead-1' }], deals: [] });
    await svc(db).report(MGR, { owner: 'user-X' });
    const where = flat(db.booking.findMany.mock.calls[0][0].where);
    expect(where).toContain('"saleId":"user-X"');
    expect(where).not.toContain('"closerId":"user-X"');
  });
});
