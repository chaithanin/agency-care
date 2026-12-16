import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { MaterialsInventoryService } from '../../src/inventory/materials-inventory.service';

/**
 * Materials inventory (#34): the service against a fake database. Who may do what, what each role
 * is shown, that damage goes through the ledger, that the seller section stays inside
 * customer-sight, and that a dry-run import writes nothing.
 */
const ACT = {
  admin: { userId: 'u-admin', role: 'admin' },
  closer: { userId: 'u-closer', role: 'closer' },
  sales: { userId: 'u-sales', role: 'sales' },
  support: { userId: 'u-sup', role: 'staff', position: 'agency_support' },
  manager: { userId: 'u-mgr', role: 'manager' },
};

const ITEM = {
  id: 'i1', code: 'STAND', name: 'Standee', category: 'display', description: null, unit: 'pc', reorderPoint: 0, isActive: true,
  itemKind: 'asset', projectId: 'p1', supplierId: 's1', unitCost: 1500,
};

function fake(over: Record<string, any> = {}) {
  const db: Record<string, any> = {
    posmItem: {
      findMany: jest.fn().mockResolvedValue([ITEM]),
      findUnique: jest.fn().mockResolvedValue(ITEM),
      findFirst: jest.fn().mockResolvedValue(ITEM),
      update: jest.fn(async ({ data }: any) => ({ ...ITEM, ...data })),
      create: jest.fn(),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    stockBalance: { findMany: jest.fn().mockResolvedValue([{ itemId: 'i1', locationId: 'l1', qty: 4 }]) },
    stockLocation: {
      findMany: jest.fn().mockResolvedValue([{ id: 'l1', name: 'Head office', isActive: true }]),
      findUnique: jest.fn().mockResolvedValue({ isActive: true }),
    },
    project: { findMany: jest.fn().mockResolvedValue([{ id: 'p1', name: 'The Base' }]), findUnique: jest.fn().mockResolvedValue({ id: 'p1' }) },
    invSupplier: {
      findMany: jest.fn().mockResolvedValue([{ id: 's1', name: 'Print Co', code: null, isActive: true }]),
      findUnique: jest.fn().mockResolvedValue({ isActive: true }),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(async ({ data }: any) => ({ id: 's2', ...data })),
    },
    invAsset: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      groupBy: jest.fn().mockResolvedValue([]),
      create: jest.fn(async ({ data }: any) => ({ ...data, status: data.status ?? 'in_store', locationId: data.locationId ?? null, room: data.room ?? null })),
      update: jest.fn(async ({ data }: any) => ({ id: 'a1', tag: 'STAND-001', ...data })),
    },
    attachment: { groupBy: jest.fn().mockResolvedValue([]) },
    auditLog: { findMany: jest.fn().mockResolvedValue([]) },
    stockTransaction: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([]) },
    employee: { findMany: jest.fn().mockResolvedValue([]) },
    agency: { findMany: jest.fn().mockResolvedValue([]) },
    agencyAssignment: { findMany: jest.fn().mockResolvedValue([]) },
    posmTransaction: { findMany: jest.fn().mockResolvedValue([]) },
    stockDistribution: { findMany: jest.fn().mockResolvedValue([]) },
  };
  for (const [k, v] of Object.entries(over)) db[k] = { ...db[k], ...v };
  const ledger = {
    post: jest.fn().mockResolvedValue({ id: 'tx1', balanceAfter: 1 }),
    actorOf: jest.fn(async (u: any) => ({ userId: u.id, role: u.role, position: u.position })),
  };
  const sight = { sightFor: jest.fn().mockResolvedValue({ all: true }) };
  const audit = { log: jest.fn() };
  const svc = new MaterialsInventoryService(db as never, ledger as never, sight as never, audit as never);
  return { svc, db, ledger, sight, audit };
}

describe('who may do what', () => {
  it('a seller reads the catalogue, without costs or suppliers', async () => {
    const { svc } = fake();
    const c = await svc.catalogue(ACT.sales);
    expect(c.can).toEqual({ editCatalogue: false, keepAssets: false, seeCosts: false });
    expect(c.items[0]).toMatchObject({ onHand: 4, unitCost: null, stockValue: null, supplierId: null, supplier: null });
    expect(c.suppliers).toEqual([]);
  });

  it('the catalogue keepers see the cost and the stock value', async () => {
    const { svc } = fake();
    const c = await svc.catalogue(ACT.closer);
    expect(c.items[0]).toMatchObject({ unitCost: 1500, stockValue: 6000, supplier: 'Print Co', project: 'The Base' });
  });

  it.each([
    ['sales', 'suppliers', (s: MaterialsInventoryService) => s.suppliers(ACT.sales)],
    ['sales', 'reports', (s: MaterialsInventoryService) => s.report(ACT.sales, {})],
    ['sales', 'export', (s: MaterialsInventoryService) => s.exportFile(ACT.sales, 'items', 'xlsx')],
    ['support', 'item fields', (s: MaterialsInventoryService) => s.updateItemDetails(ACT.support, 'i1', { unitCost: 1 })],
    ['support', 'suppliers (write)', (s: MaterialsInventoryService) => s.createSupplier(ACT.support, { name: 'X' })],
    ['closer', 'assets', (s: MaterialsInventoryService) => s.createAsset(ACT.closer, { itemId: 'i1' })],
    ['closer', 'damage write-off', (s: MaterialsInventoryService) => s.writeOff(ACT.closer, 'i1', { locationId: 'l1', qty: 1, reason: 'x' })],
    ['closer', 'asset import', (s: MaterialsInventoryService) => s.importFile(ACT.closer, 'assets', Buffer.from('Asset tag\n'), true)],
    ['support', 'item import', (s: MaterialsInventoryService) => s.importFile(ACT.support, 'items', Buffer.from('Code\n'), true)],
  ])('%s cannot touch %s', async (_who, _what, run) => {
    const { svc } = fake();
    await expect(run(svc)).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('item fields', () => {
  it('an item with live assets cannot become a consumable', async () => {
    const { svc, db } = fake({ invAsset: { count: jest.fn().mockResolvedValue(2) } });
    await expect(svc.updateItemDetails(ACT.admin, 'i1', { itemKind: 'consumable' })).rejects.toThrow(/2 assets are registered/);
    expect(db.posmItem.update).not.toHaveBeenCalled();
  });

  it('a change is written to the item\'s history with names, not ids', async () => {
    const { svc, audit } = fake();
    await svc.updateItemDetails(ACT.admin, 'i1', { unitCost: '1750' });
    expect(audit.log).toHaveBeenCalledWith('u-admin', 'update', 'posm_item', 'i1', expect.objectContaining({ changes: ['unitCost'] }));
  });
});

describe('damage', () => {
  it('a write-off is an adjustment through the ledger, marked as damage', async () => {
    const { svc, ledger } = fake();
    const r = await svc.writeOff(ACT.support, 'i1', { locationId: 'l1', qty: 3, reason: 'Water' });
    expect(ledger.post).toHaveBeenCalledWith(ACT.support, {
      itemId: 'i1', locationId: 'l1', type: 'adjustment', qty: -3, refType: 'inv_damage', note: 'Damaged: Water',
    });
    expect(r).toEqual({ transactionId: 'tx1', balanceAfter: 1 });
  });

  it('a disposed asset is kept as a record and cannot be changed', async () => {
    const { svc, db } = fake({ invAsset: { findUnique: jest.fn().mockResolvedValue({ id: 'a1', tag: 'STAND-001', status: 'disposed' }) } });
    await expect(svc.damageAsset(ACT.support, 'a1', { reason: 'x' })).rejects.toBeInstanceOf(BadRequestException);
    expect(db.invAsset.update).not.toHaveBeenCalled();
  });
});

describe('registering assets', () => {
  it('numbers the tag from the item code and takes the item\'s project when none is given', async () => {
    const { svc, db } = fake({ invAsset: { findMany: jest.fn().mockResolvedValue([{ tag: 'STAND-004' }]) } });
    await svc.createAsset(ACT.support, { itemId: 'i1', room: 'Gallery' });
    expect(db.invAsset.create.mock.calls[0][0].data).toMatchObject({ itemId: 'i1', tag: 'STAND-005', projectId: 'p1', room: 'Gallery', createdById: 'u-sup' });
  });

  it('a consumable is not registered as an asset', async () => {
    const { svc, db } = fake({ posmItem: { findUnique: jest.fn().mockResolvedValue({ ...ITEM, itemKind: 'consumable' }) } });
    await expect(svc.createAsset(ACT.support, { itemId: 'i1' })).rejects.toThrow(/consumable/);
    expect(db.invAsset.create).not.toHaveBeenCalled();
  });
});

describe('import', () => {
  it('a dry run reads and plans, and writes nothing', async () => {
    const { svc, db } = fake();
    const r = await svc.importFile(ACT.admin, 'items', Buffer.from('Code,Name,Unit cost\nNEW1,Leaflet,2\nSTAND,,1600\n'), true);
    expect(r).toMatchObject({ dryRun: true, create: 1, update: 1 });
    expect(db.posmItem.create).not.toHaveBeenCalled();
    expect(db.posmItem.update).not.toHaveBeenCalled();
  });

  it('a new item starts with no stock: stock comes in through the ledger', async () => {
    const { svc, db } = fake({ posmItem: { create: jest.fn(async ({ data }: any) => ({ id: 'n1', ...data })) } });
    await svc.importFile(ACT.admin, 'items', Buffer.from('Code,Name\nNEW1,Leaflet\n'), false);
    expect(db.posmItem.create.mock.calls[0][0].data).toMatchObject({ code: 'NEW1', name: 'Leaflet', stockQty: 0 });
  });
});

describe('reports', () => {
  it('sums the period\'s moves in the database and counts damage write-offs apart', async () => {
    const groupBy = jest.fn().mockResolvedValue([
      { itemId: 'i1', locationId: 'l1', type: 'receive', refType: null, _sum: { qtyDelta: 10 } },
      { itemId: 'i1', locationId: 'l1', type: 'adjustment', refType: 'inv_damage', _sum: { qtyDelta: -2 } },
    ]);
    const { svc } = fake({ stockTransaction: { groupBy, findMany: jest.fn().mockResolvedValue([]) } });
    const r = await svc.report(ACT.support, { from: '2026-12-01', to: '2026-12-15' });
    expect(groupBy.mock.calls[0][0]).toMatchObject({ by: ['itemId', 'locationId', 'type', 'refType'], _sum: { qtyDelta: true } });
    expect(r.range).toEqual({ from: '2026-12-01', to: '2026-12-15' });
    expect(r.totals).toMatchObject({ received: 10, writtenOff: 2, writtenOffValue: 3000, onHand: 4, stockValue: 6000 });
  });

  it('refuses a backwards range', async () => {
    const { svc } = fake();
    await expect(svc.report(ACT.admin, { from: '2026-12-15', to: '2026-12-01' })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('the materials in the seller report stay inside customer-sight', () => {
  it('a seller asking for another seller is refused', async () => {
    const { svc, sight } = fake();
    sight.sightFor.mockResolvedValue({ all: false, employeeIds: ['e1'], userIds: ['u1'], teamIds: [], dealLeadIds: [], dealAgencyIds: [] });
    await expect(svc.sellerMaterials({ id: 'u1', role: 'sales', employeeId: 'e1' }, { employeeId: 'e2' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a seller sees only themselves, only the agencies in sight, and no "rest"', async () => {
    const { svc, sight, db } = fake({
      employee: { findMany: jest.fn().mockResolvedValue([{ id: 'e1', name: 'Anna', teamId: null, team: null }]) },
      agency: { findMany: jest.fn().mockResolvedValue([{ id: 'ag1' }]) },
      agencyAssignment: { findMany: jest.fn().mockResolvedValue([{ agencyId: 'ag1', employeeId: 'e1' }, { agencyId: 'ag2', employeeId: 'e1' }]) },
    });
    sight.sightFor.mockResolvedValue({ all: false, employeeIds: ['e1'], userIds: ['u1'], teamIds: [], dealLeadIds: [], dealAgencyIds: [] });
    const r = await svc.sellerMaterials({ id: 'u1', role: 'sales', employeeId: 'e1' }, {});
    expect(db.employee.findMany.mock.calls[0][0].where.AND).toContainEqual({ id: { in: ['e1'] } });
    expect(db.agencyAssignment.findMany.mock.calls[0][0].where).toMatchObject({ employeeId: { in: ['e1'] } });
    expect(db.posmTransaction.findMany.mock.calls[0][0].where.visitPlan).toEqual({ employeeId: { in: ['e1'] }, agencyId: { in: ['ag1'] } });
    // ag2 is assigned to her but outside her sight: its deliveries are not read
    expect(db.stockDistribution.findMany.mock.calls[0][0].where.agencyId).toEqual({ in: ['ag1'] });
    expect(r.rest).toBeNull();
    expect(r.costsShown).toBe(false);
  });

  it('management sees everybody, with the work no seller in view is behind', async () => {
    const { svc, db } = fake();
    const r = await svc.sellerMaterials({ id: 'u-admin', role: 'admin' }, {});
    expect(db.agency.findMany).not.toHaveBeenCalled();
    expect(db.stockDistribution.findMany.mock.calls[0][0].where.agencyId).toBeUndefined();
    expect(r.rest).not.toBeNull();
    expect(r.costsShown).toBe(true);
  });
});
