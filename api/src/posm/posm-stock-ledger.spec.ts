import 'reflect-metadata';
import { PosmService } from './posm.service';

/**
 * S7 — creating or editing a media item wrote `stockQty` straight into the row. That column is a
 * mirror of the ledger: the next ledger move recomputed it from the balances and the stock the
 * person typed in vanished, with no ledger row to say it was ever there.
 */
const LOC = { id: 'loc-main', isActive: true, isDefault: true };

function setup(opts: { locations?: unknown[]; balances?: { locationId: string; qty: number }[]; existing?: Record<string, unknown> | null } = {}) {
  const calls: { create: unknown[]; update: unknown[]; posts: unknown[]; adjust: unknown[] } = { create: [], update: [], posts: [], adjust: [] };
  const tx = {
    posmItem: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => { calls.create.push(data); return { id: 'item-1', ...data }; }),
      findUniqueOrThrow: jest.fn(async () => ({ id: 'item-1', code: 'C1', name: 'N', stockQty: 7 })),
    },
  };
  const prisma = {
    posmItem: {
      findUnique: jest.fn(async ({ where }: { where: { code?: string; id?: string } }) => (where.code ? null : opts.existing ?? null)),
      findUniqueOrThrow: jest.fn(async () => ({ id: 'item-1', code: 'C1', name: 'N', stockQty: 0 })),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => { calls.create.push(data); return { id: 'item-1', ...data }; }),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => { calls.update.push(data); return { id: 'item-1', ...data }; }),
    },
    stockLocation: { findMany: jest.fn(async () => opts.locations ?? []) },
    stockBalance: { findMany: jest.fn(async () => opts.balances ?? []) },
  };
  const ledger = {
    actorOf: jest.fn(async (u: { id: string }) => ({ userId: u.id })),
    postTogether: jest.fn(async (_actor: unknown, fn: (tx: unknown, post: (d: unknown) => Promise<unknown>) => Promise<unknown>) =>
      fn(tx, async (d) => { calls.posts.push(d); return { id: 't1', balanceAfter: 0 }; })),
  };
  const svc = new PosmService(prisma as never, ledger as never);
  return { svc, prisma, ledger, tx, calls };
}

describe('createItem — opening stock', () => {
  it('posts the opening stock as a receipt at the default location, and writes the item at zero', async () => {
    const { svc, calls, prisma } = setup({ locations: [LOC] });
    await svc.createItem({ code: 'C1', name: 'N', stockQty: 40 }, 'u1');
    expect(calls.create).toEqual([{ code: 'C1', name: 'N', stockQty: 0 }]);
    expect(calls.posts).toEqual([expect.objectContaining({
      itemId: 'item-1', locationId: 'loc-main', type: 'receive', qty: 40, refType: 'posm_opening', refId: 'item-1',
    })]);
    expect(prisma.posmItem.create).not.toHaveBeenCalled(); // never outside the ledger transaction
  });

  it('uses the first active location when none is marked default', async () => {
    const { svc, calls } = setup({ locations: [{ id: 'a', isActive: true }, { id: 'b', isActive: true }] });
    await svc.createItem({ code: 'C1', name: 'N', stockQty: 3 }, 'u1');
    expect(calls.posts[0]).toEqual(expect.objectContaining({ locationId: 'a' }));
  });

  it('writes nothing to the ledger when there is no opening stock', async () => {
    const { svc, calls, ledger } = setup({ locations: [LOC] });
    await svc.createItem({ code: 'C1', name: 'N' }, 'u1');
    await svc.createItem({ code: 'C2', name: 'N', stockQty: 0 }, 'u1');
    expect(ledger.postTogether).not.toHaveBeenCalled();
    expect(calls.posts).toEqual([]);
  });

  it('keeps the direct write where no stock location exists (nothing to post against)', async () => {
    const { svc, calls, ledger } = setup({ locations: [] });
    await svc.createItem({ code: 'C1', name: 'N', stockQty: 9 }, 'u1');
    expect(ledger.postTogether).not.toHaveBeenCalled();
    expect(calls.create).toEqual([{ code: 'C1', name: 'N', stockQty: 9 }]);
  });
});

describe('updateItem — a stock figure in the edit', () => {
  const existing = { id: 'item-1', code: 'C1', name: 'N', unit: 'pcs', stockQty: 10 };

  it('turns it into a ledger correction and never writes the mirror column', async () => {
    const { svc, calls } = setup({ locations: [LOC], balances: [{ locationId: 'loc-main', qty: 10 }], existing });
    await svc.updateItem('item-1', { stockQty: 25, reorderPoint: 4 }, 'u1');
    expect(calls.posts).toEqual([expect.objectContaining({ type: 'receive', qty: 15, locationId: 'loc-main' })]);
    expect(calls.update).toEqual([{ reorderPoint: 4 }]); // stockQty is not in the row update
  });

  it('a lower figure is posted as an adjustment taken from the locations that hold the stock', async () => {
    const { svc, calls } = setup({ locations: [LOC], balances: [{ locationId: 'loc-main', qty: 10 }], existing });
    await svc.updateItem('item-1', { stockQty: 6 }, 'u1');
    expect(calls.posts).toEqual([expect.objectContaining({ type: 'adjustment', qty: -4 })]);
    expect(calls.update).toEqual([]);
  });

  it('an unchanged figure posts nothing', async () => {
    const { svc, calls } = setup({ locations: [LOC], balances: [{ locationId: 'loc-main', qty: 10 }], existing });
    await svc.updateItem('item-1', { stockQty: 10, name: 'Renamed' }, 'u1');
    expect(calls.posts).toEqual([]);
    expect(calls.update).toEqual([{ name: 'Renamed' }]);
  });

  it('a count of zero is a valid correction: everything held is taken out through the ledger', async () => {
    const { svc, calls } = setup({ locations: [LOC], balances: [{ locationId: 'loc-main', qty: 2 }], existing: { ...existing, stockQty: 2 } });
    await expect(svc.updateItem('item-1', { stockQty: 0, name: 'x' }, 'u1')).resolves.toBeDefined();
    expect(calls.posts).toEqual([expect.objectContaining({ type: 'adjustment', qty: -2 })]);
  });

  it('edits without a stock figure never touch the ledger', async () => {
    const { svc, calls, ledger } = setup({ locations: [LOC], existing });
    await svc.updateItem('item-1', { name: 'Renamed' }, 'u1');
    expect(ledger.postTogether).not.toHaveBeenCalled();
    expect(calls.update).toEqual([{ name: 'Renamed' }]);
  });

  it('keeps the direct write where no stock location exists', async () => {
    const { svc, calls, ledger } = setup({ locations: [], existing });
    await svc.updateItem('item-1', { stockQty: 25 }, 'u1');
    expect(ledger.postTogether).not.toHaveBeenCalled();
    expect(calls.update).toEqual([{ stockQty: 25 }]);
  });
});
