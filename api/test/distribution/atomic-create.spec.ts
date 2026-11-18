import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { DistributionService } from '../../src/distribution/distribution.service';
import { InventoryService } from '../../src/inventory/inventory.service';

/**
 * Recording a distribution is all or nothing (2026-11-18).
 *
 * The service said so in its own comment - "in one DB transaction ... if the stock deduction
 * fails nothing is committed" - and it was not true. The transaction callback took no client and
 * wrote through the outer one, and the ledger opened a transaction of its own, so the three
 * writes were three commits. When a location could not cover the quantity, the deduction threw
 * after the distribution row had been saved: the log gained a line, evidence attached, for stock
 * that never left.
 *
 * Found while reading the service to build marketing material requests on top of it. The log was
 * empty on production that day, so nothing had been left behind yet.
 *
 * The ledger here is the REAL InventoryService over a small in-memory database. Its transaction
 * undoes exactly what a real one would: the writes made THROUGH it. A write sent on the outer
 * client while a transaction is open is not part of that transaction and survives its rollback -
 * which is the whole fault, so a fake that restored everything on a throw could not see it. (The
 * first version of this file did restore everything, and the old service passed it.)
 */

type Row = Record<string, any>;

function world(opts: { onHand?: number; linkFails?: boolean; promised?: { requestNo: string; qty: number }[] } = {}) {
  const t = {
    balances: [{ id: 'b1', itemId: 'i1', locationId: 'loc-main', qty: opts.onHand ?? 300 }] as Row[],
    ledger: [] as Row[],
    distributions: [] as Row[],
    items: [{ id: 'i1', code: 'BRO-A', name: 'Brochure A', unit: 'pcs', stockQty: opts.onHand ?? 300, reorderPoint: 0 }] as Row[],
  };
  const agencies = [{ id: 'ag1', name: 'World Class' }];
  const saved: string[] = [];
  const announced: Row[] = [];
  const outsideTx: string[] = [];
  let inTx = false;
  let seq = 0;
  const where = (row: Row, w: Row) => Object.entries(w).every(([k, v]) => (k === 'itemId_locationId'
    ? row.itemId === (v as Row).itemId && row.locationId === (v as Row).locationId
    : v && typeof v === 'object' && 'in' in (v as Row) ? ((v as Row).in as unknown[]).includes(row[k]) : (row[k] ?? null) === v));
  /** `undo` is the open transaction's own list of how to take back what was written through it. */
  const model = (name: keyof typeof t, undo: (() => void)[] | null) => {
    const rows = () => t[name];
    const writing = (op: string) => { if (inTx && !undo) outsideTx.push(`${name}.${op}`); };
    return {
      findUnique: async ({ where: w }: { where: Row }) => { const r = rows().find((x) => where(x, w)); return r ? { ...r } : null; },
      create: async ({ data }: { data: Row }) => {
        writing('create');
        const { files, ...rest } = data;
        const row = { id: rest.id ?? `${name}-${++seq}`, ...rest, ...(files ? { files: files.create } : {}) };
        rows().push(row);
        undo?.push(() => { rows().splice(rows().indexOf(row), 1); });
        return { ...row };
      },
      update: async ({ where: w, data }: { where: Row; data: Row }) => {
        writing('update');
        if (opts.linkFails && name === 'distributions') throw new Error('the database went away');
        const r = rows().find((x) => where(x, w))!;
        const before = { ...r };
        Object.assign(r, data);
        undo?.push(() => { for (const k of Object.keys(r)) delete r[k]; Object.assign(r, before); });
        return { ...r };
      },
      aggregate: async ({ where: w }: { where: Row }) => ({ _sum: { qty: rows().filter((x) => where(x, w)).reduce((n, x) => n + x.qty, 0) } }),
    };
  };
  const approved = (opts.promised ?? []).map((p, n) => ({ id: `mr${n}`, requestNo: p.requestNo, stage: 'approved', items: [{ itemId: 'i1', name: 'Brochure A', qty: p.qty }] }));
  const client = (undo: (() => void)[] | null): Row => ({
    agency: { findUnique: async ({ where: w }: { where: Row }) => agencies.find((a) => a.id === w.id) ?? null },
    materialRequest: { findMany: async ({ where: w }: { where: Row }) => approved.filter((r) => r.stage === w.stage && (!w.id?.not || r.id !== w.id.not)) },
    stockLocation: { findMany: async () => [{ id: 'loc-main' }] },
    posmItem: model('items', undo),
    stockBalance: model('balances', undo),
    stockTransaction: model('ledger', undo),
    stockDistribution: model('distributions', undo),
    $executeRawUnsafe: async () => 1,
  });
  const prisma = client(null);
  prisma.$transaction = async (fn: (tx: Row) => Promise<unknown>) => {
    const undo: (() => void)[] = [];
    const outer = inTx;
    inTx = true;
    try {
      return await fn(client(undo));
    } catch (e) {
      // only what went through THIS transaction; anything sent on the outer client stays written
      for (const step of undo.reverse()) step();
      throw e;
    } finally {
      inTx = outer;
    }
  };
  const storage = { savePrivate: async (f: Row) => { saved.push(f.originalname); return { path: `distribution-evidence/${f.originalname}` }; } };
  const outbox = { emit: async (key: string, _to: unknown, payload: Row) => { announced.push({ key, ...payload }); return 1; }, managerUserIds: async () => ['u-mgr'] };
  const inventory = new InventoryService(prisma as never, outbox as never);
  const svc = new DistributionService(prisma as never, storage as never, inventory, outbox as never);
  return { svc, t, saved, announced, outsideTx, balance: () => t.balances[0].qty };
}

const SUP = { userId: 'u-sup', role: 'sales', position: 'agency_support' };
const ANNA = { userId: 'u-anna', role: 'sales', position: 'sales' };
const dto = (over: Row = {}) => ({ agencyId: 'ag1', itemId: 'i1', locationId: 'loc-main', qty: 100, receivedBy: 'Khun Nok', ...over });
const proof = [{ buffer: Buffer.from('x'), originalname: 'signed-note.pdf', mimetype: 'application/pdf', size: 1 }];

describe('recording a distribution', () => {
  it('writes the row with its evidence, deducts the stock, and ties the two together', async () => {
    const w = world();
    const made = await w.svc.create(SUP, dto(), proof);
    expect(w.balance()).toBe(200);
    expect(w.t.distributions).toHaveLength(1);
    const dist = w.t.distributions[0];
    expect(dist).toMatchObject({ id: made.id, agencyId: 'ag1', itemId: 'i1', locationId: 'loc-main', qty: 100, receivedBy: 'Khun Nok', createdById: 'u-sup' });
    expect(dist.files).toEqual([expect.objectContaining({ fileName: 'signed-note.pdf', path: 'distribution-evidence/signed-note.pdf' })]);
    expect(w.t.ledger).toEqual([expect.objectContaining({ id: dist.transactionId, type: 'distribution', qtyDelta: -100, balanceAfter: 200, refType: 'distribution', refId: dist.id })]);
  });

  it('all three writes go through the one transaction', async () => {
    const w = world();
    await w.svc.create(SUP, dto(), proof);
    expect(w.outsideTx).toEqual([]);
  });

  it('a location that cannot cover it leaves NOTHING behind - no line in the log for stock that never left', async () => {
    const w = world({ onHand: 20 });
    await expect(w.svc.create(SUP, dto(), proof)).rejects.toThrow(/Not enough stock/);
    expect(w.t.distributions).toEqual([]);
    expect(w.t.ledger).toEqual([]);
    expect(w.balance()).toBe(20);
  });

  it('a failure AFTER the deduction takes the deduction back too', async () => {
    // The last of the three writes fails. If the ledger had committed on its own - a transaction
    // inside the transaction - the stock would be gone with nothing in the log to say where.
    const w = world({ linkFails: true });
    await expect(w.svc.create(SUP, dto(), proof)).rejects.toThrow('the database went away');
    expect(w.balance()).toBe(300);
    expect(w.t.ledger).toEqual([]);
    expect(w.t.distributions).toEqual([]);
    expect(w.t.items[0].stockQty).toBe(300);
  });

  it('and is not announced: the notice goes out only after the commit', async () => {
    const refused = world({ onHand: 20 });
    await refused.svc.create(SUP, dto(), proof).catch(() => {});
    expect(refused.announced).toEqual([]);
    // control: the same request against enough stock IS announced
    const ok = world();
    await ok.svc.create(SUP, dto(), proof);
    expect(ok.announced.map((a) => a.key)).toEqual(['stock_distributed']);
  });

  it('exactly enough is enough', async () => {
    const w = world({ onHand: 100 });
    await expect(w.svc.create(SUP, dto(), proof)).resolves.toMatchObject({ id: expect.any(String) });
    expect(w.balance()).toBe(0);
  });

  it('the evidence was already stored when the deduction failed - orphaned, as the service says, not attached to anything', async () => {
    const w = world({ onHand: 20 });
    await w.svc.create(SUP, dto(), proof).catch(() => {});
    expect(w.saved).toEqual(['signed-note.pdf']);
    expect(w.t.distributions).toEqual([]);
  });
});

describe('what was already refused, still is', () => {
  it('somebody who may not move stock - before a file is stored', async () => {
    const w = world();
    await expect(w.svc.create(ANNA, dto(), proof)).rejects.toBeInstanceOf(ForbiddenException);
    expect(w.saved).toEqual([]);
    expect(w.balance()).toBe(300);
  });

  it('no evidence, or evidence of a kind that is not accepted', async () => {
    const w = world();
    await expect(w.svc.create(SUP, dto(), [])).rejects.toBeInstanceOf(BadRequestException);
    await expect(w.svc.create(SUP, dto(), [{ ...proof[0], mimetype: 'application/x-msdownload' }])).rejects.toThrow(/Unsupported evidence type/);
    expect(w.t.distributions).toEqual([]);
  });

  it('an agency or an item that does not exist', async () => {
    const w = world();
    await expect(w.svc.create(SUP, dto({ agencyId: 'nope' }), proof)).rejects.toBeInstanceOf(NotFoundException);
    await expect(w.svc.create(SUP, dto({ itemId: 'nope' }), proof)).rejects.toBeInstanceOf(NotFoundException);
    expect(w.saved).toEqual([]);
  });
});

// ─── stock promised to approved material requests (2026-11-18) ────────────────

describe('a distribution recorded straight into the log keeps what is promised', () => {
  it('refused when it would take stock an approved request was promised, with the requests named', async () => {
    // 300 in stock, 250 promised: 50 free. 100 is refused, and nothing is written.
    const w = world({ promised: [{ requestNo: 'MR-20261118-01', qty: 200 }, { requestNo: 'MR-20261118-02', qty: 50 }] });
    await expect(w.svc.create(SUP, dto(), proof)).rejects.toThrow(
      'Only 50 Brochure A free - 250 promised to approved material requests (MR-20261118-01, MR-20261118-02). Deliver or cancel one of those first, or receive more stock.',
    );
    expect(w.balance()).toBe(300);
    expect(w.t.distributions).toEqual([]);
    expect(w.t.ledger).toEqual([]);
  });

  it('what is free can still be handed out, to the unit', async () => {
    await expect(world({ promised: [{ requestNo: 'MR-1', qty: 250 }] }).svc.create(SUP, dto({ qty: 50 }), proof)).resolves.toMatchObject({ id: expect.any(String) });
    await expect(world({ promised: [{ requestNo: 'MR-1', qty: 250 }] }).svc.create(SUP, dto({ qty: 51 }), proof)).rejects.toThrow(/Only 50 Brochure A free/);
  });
});
