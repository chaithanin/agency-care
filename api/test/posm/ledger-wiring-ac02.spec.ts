/**
 * AC-02 — the media screens post through the stock ledger.
 *
 * `PosmItem.stockQty` is a mirror: `inventory.service.mirrorPosmStock` recomputes it from
 * the item's balances on every ledger post. Two POSM paths used to write that column
 * directly, so what they recorded was erased by the next ledger move on the same item -
 * silently, because a mirror being overwritten looks like nothing at all.
 *
 * These tests pin the wiring, because the rules alone cannot: `issue-plan-ac02.spec.ts`
 * proves WHERE a move lands, and this proves the move is actually handed to the ledger
 * and that the column is no longer written behind its back.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

jest.mock('../../src/common/visit-ownership', () => ({
  assertVisitAccess: jest.fn().mockResolvedValue(undefined),
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { PosmService } = require('../../src/posm/posm.service');

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

const ITEM = { id: 'i1', code: 'LF-01', name: 'A4 leaflet', unit: 'pcs', stockQty: 40, reorderPoint: 0 };

function doubles(opts: { locations?: { id: string; isActive: boolean; isDefault: boolean }[]; balances?: { locationId: string; qty: number }[] } = {}) {
  const posted: { itemId: string; locationId: string; type: string; qty: number; refType?: string }[] = [];
  const itemUpdates: unknown[] = [];
  const created: Record<string, unknown>[] = [];
  const deleted: string[] = [];

  const prisma = {
    posmItem: {
      findUnique: jest.fn().mockResolvedValue({ ...ITEM }),
      update: jest.fn().mockImplementation(async (args: unknown) => { itemUpdates.push(args); return { ...ITEM }; }),
    },
    posmTransaction: {
      create: jest.fn().mockImplementation(async (args: { data: Record<string, unknown> }) => {
        const row = { id: 'tx1', ...args.data, posmItem: { code: ITEM.code, name: ITEM.name, unit: ITEM.unit } };
        created.push(row); return row;
      }),
      delete: jest.fn().mockImplementation(async (args: { where: { id: string } }) => { deleted.push(args.where.id); return {}; }),
    },
    stockLocation: { findMany: jest.fn().mockResolvedValue(opts.locations ?? []) },
    stockBalance: { findMany: jest.fn().mockResolvedValue(opts.balances ?? []) },
    $transaction: jest.fn().mockImplementation(async (fn: (tx: unknown) => unknown) => fn(prisma)),
  };

  // `postTogether` runs every leg in ONE transaction: if any leg throws, none is kept. `refuse`
  // makes the leg at that position throw, to show the earlier legs are not left behind.
  const ledger = {
    actorOf: jest.fn().mockResolvedValue({ userId: 'u1', role: 'sales' }),
    refuse: null as null | { leg: number; error: Error },
    postTogether: jest.fn().mockImplementation(async (_actor: unknown, fn: (tx: unknown, post: (dto: any) => Promise<unknown>) => Promise<unknown>) => {
      const pending: any[] = [];
      let n = 0;
      const out = await fn({}, async (dto: any) => {
        if (ledger.refuse && ledger.refuse.leg === n) throw ledger.refuse.error;
        n++;
        pending.push(dto);
        return { id: 'st1', balanceAfter: 0 };
      });
      posted.push(...pending);
      return out;
    }),
  };

  return { prisma, ledger, posted, itemUpdates, created, deleted };
}

const WH = [{ id: 'wh', isActive: true, isDefault: true }];
const USER = { id: 'u1', role: 'sales' } as never;

describe('AC-02 · handing media out on a visit', () => {
  it('posts an issue to the ledger instead of writing the mirror column', async () => {
    const d = doubles({ locations: WH, balances: [{ locationId: 'wh', qty: 40 }] });
    const svc = new PosmService(d.prisma, d.ledger);

    await svc.giveOut(USER, { visitPlanId: 'p1', posmItemId: 'i1', quantity: 5 });

    expect(d.posted).toEqual([
      expect.objectContaining({ itemId: 'i1', locationId: 'wh', type: 'issue', qty: 5 }),
    ]);
    // the column is the ledger's to maintain
    expect(d.prisma.posmItem.update).not.toHaveBeenCalled();
  });

  it('records the handout against the visit and links the ledger row to it', async () => {
    const d = doubles({ locations: WH, balances: [{ locationId: 'wh', qty: 40 }] });
    const svc = new PosmService(d.prisma, d.ledger);

    await svc.giveOut(USER, { visitPlanId: 'p1', posmItemId: 'i1', quantity: 2 });

    expect(d.created[0]).toMatchObject({ visitPlanId: 'p1', posmItemId: 'i1', quantity: 2 });
    expect(d.posted[0].refType).toBe('posm_handout');
  });

  it('splits across locations when no single one holds enough', async () => {
    const d = doubles({
      locations: [...WH, { id: 'show', isActive: true, isDefault: false }],
      balances: [{ locationId: 'wh', qty: 3 }, { locationId: 'show', qty: 20 }],
    });
    const svc = new PosmService(d.prisma, d.ledger);

    await svc.giveOut(USER, { visitPlanId: 'p1', posmItemId: 'i1', quantity: 10 });

    expect(d.posted.map((p) => [p.locationId, p.qty])).toEqual([['wh', 3], ['show', 7]]);
  });

  it('leaves no handout behind when the ledger refuses the move', async () => {
    const d = doubles({ locations: WH, balances: [{ locationId: 'wh', qty: 40 }] });
    d.ledger.refuse = { leg: 0, error: new Error('balance locked') };
    const svc = new PosmService(d.prisma, d.ledger);

    await expect(svc.giveOut(USER, { visitPlanId: 'p1', posmItemId: 'i1', quantity: 5 }))
      .rejects.toThrow('balance locked');
    expect(d.deleted).toEqual(['tx1']);
  });

  it('refuses a handout larger than the company holds', async () => {
    const d = doubles({ locations: WH, balances: [{ locationId: 'wh', qty: 1 }] });
    const svc = new PosmService(d.prisma, d.ledger);

    await expect(svc.giveOut(USER, { visitPlanId: 'p1', posmItemId: 'i1', quantity: 5 }))
      .rejects.toThrow(/Not enough stock/);
    expect(d.posted).toEqual([]);
    expect(d.created).toEqual([]);
  });

  it('still works the old way where no stock location exists at all', async () => {
    const d = doubles({ locations: [], balances: [] });
    const svc = new PosmService(d.prisma, d.ledger);

    await svc.giveOut(USER, { visitPlanId: 'p1', posmItemId: 'i1', quantity: 5 });

    expect(d.ledger.postTogether).not.toHaveBeenCalled();
    expect(d.prisma.posmItem.update).toHaveBeenCalled();
  });
});

describe('AC-02 · correcting stock from the media list', () => {
  it('a top-up posts a receive at the default location', async () => {
    const d = doubles({ locations: WH, balances: [{ locationId: 'wh', qty: 40 }] });
    const svc = new PosmService(d.prisma, d.ledger);

    await svc.adjustStock(USER, 'i1', 12);

    expect(d.posted).toEqual([expect.objectContaining({ type: 'receive', locationId: 'wh', qty: 12 })]);
    expect(d.prisma.posmItem.update).not.toHaveBeenCalled();
  });

  it('a write-down posts a signed ADJUSTMENT, planned across locations - a correction, not stock leaving', async () => {
    const d = doubles({
      locations: [...WH, { id: 'show', isActive: true, isDefault: false }],
      balances: [{ locationId: 'wh', qty: 2 }, { locationId: 'show', qty: 9 }],
    });
    const svc = new PosmService(d.prisma, d.ledger);

    await svc.adjustStock(USER, 'i1', -6);

    expect(d.posted.map((p) => [p.type, p.locationId, p.qty])).toEqual([['adjustment', 'wh', -2], ['adjustment', 'show', -4]]);
  });

  it('refuses a write-down larger than the company holds', async () => {
    const d = doubles({ locations: WH, balances: [{ locationId: 'wh', qty: 2 }] });
    const svc = new PosmService(d.prisma, d.ledger);

    await expect(svc.adjustStock(USER, 'i1', -9)).rejects.toThrow(/Not enough stock/);
    expect(d.posted).toEqual([]);
  });
});

describe('AC-02 · the bypass is gone from the source', () => {
  const src = SRC('posm', 'posm.service.ts');
  const body = src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ''); // a comment may still describe the old way

  it('posts through the ledger, every leg in one transaction', () => {
    expect(body).toContain('await this.ledger.postTogether(actor,');
    expect(body).not.toContain('this.ledger.post(');
  });

  it('writes the stock column only on the no-location path', () => {
    // Count writes of the STOCK column, not every posmItem.update - editing an item's
    // name or reorder point is a different thing and must stay.
    const stockWrites = body.match(/stockQty: (next|\{ decrement)/g) ?? [];
    expect(stockWrites.length).toBe(2); // one per `viaLedger === false` fallback
    expect(body).toContain('viaLedger');
  });

  it('no longer decrements the column for a handout', () => {
    const handout = body.slice(body.indexOf('giveOut'));
    expect(handout).toContain('planIssue(');
    // the old unconditional decrement is now only reachable with no locations
    const decrements = handout.match(/decrement: dto\.quantity/g) ?? [];
    expect(decrements.length).toBe(1);
  });
});

describe('AC-02 · the entry point is named for what it holds', () => {
  const layout = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'components', 'Layout.tsx'), 'utf8');

  it('no menu entry calls the marketing stock "Units"', () => {
    expect(layout).not.toContain("label: 'Units'");
  });

  it('the marketing-materials entry exists for managers and for the marketing team', () => {
    const entries = layout.match(/to: '\/inventory', label: 'Marketing Materials'/g) ?? [];
    expect(entries.length).toBe(2);
  });

  it('it no longer sits between the property entries', () => {
    const priceList = layout.indexOf("label: 'Price List', icon: <SellRoundedIcon");
    const paymentPlans = layout.indexOf("label: 'Payment Plans'");
    expect(priceList).toBeGreaterThan(-1);
    expect(paymentPlans).toBeGreaterThan(priceList);
    // nothing about the material cupboard between the two property entries
    expect(layout.slice(priceList, paymentPlans)).not.toContain('/inventory');
  });
});

// ─── a split handout is one move (review of 2026-11-18, finding 3) ────────────

describe('a handout split across locations is all or nothing', () => {
  it('a refusal on the second location leaves the first untouched, and no handout behind', async () => {
    // 3 at the warehouse, 20 at the showroom; 10 handed out is 3 + 7. Before, the 3 were
    // committed on their own and stayed deducted when the 7 were refused.
    const d = doubles({
      locations: [...WH, { id: 'show', isActive: true, isDefault: false }],
      balances: [{ locationId: 'wh', qty: 3 }, { locationId: 'show', qty: 20 }],
    });
    d.ledger.refuse = { leg: 1, error: new Error('Only 5 Brochure free - 15 promised to approved material requests (MR-1).') };
    const svc = new PosmService(d.prisma, d.ledger);
    await expect(svc.giveOut(USER, { visitPlanId: 'p1', posmItemId: 'i1', quantity: 10 })).rejects.toThrow(/promised to approved material requests/);
    expect(d.posted).toEqual([]);
    expect(d.deleted).toEqual(['tx1']);
  });

  it('a write-down split across locations is one move too', async () => {
    const d = doubles({
      locations: [...WH, { id: 'show', isActive: true, isDefault: false }],
      balances: [{ locationId: 'wh', qty: 2 }, { locationId: 'show', qty: 9 }],
    });
    d.ledger.refuse = { leg: 1, error: new Error('balance locked') };
    const svc = new PosmService(d.prisma, d.ledger);
    await expect(svc.adjustStock(USER, 'i1', -6)).rejects.toThrow('balance locked');
    expect(d.posted).toEqual([]);
  });
});
