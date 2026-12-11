import 'reflect-metadata';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { FX, PG_URL, resetAndSeed, teardown } from './pg-fixture';
import { RequisitionAdminService } from './admin.service';
import { FulfilmentService } from './fulfilment.service';
import { PortalActor, PortalService } from './portal.service';
import { RequisitionRepo } from './requisition.repo';
import { StaffActor, StaffRequisitionService } from './staff.service';
import { InventoryService } from '../inventory/inventory.service';

/**
 * Handing stock over, against a REAL PostgreSQL: prepare, ready, partial and full hand-over, the ledger,
 * and everything that must not happen twice. Skipped unless MATERIALS_PG_URL is set (see pg-fixture.ts);
 * run with `?connection_limit=1` and `--runInBand`.
 */
const d = PG_URL ? describe : describe.skip;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { PrismaService } = PG_URL ? require('../prisma/prisma.service') : ({} as { PrismaService: new () => any });

d('hand-over on PostgreSQL', () => {
  const db = PG_URL ? new PrismaService() : (null as any);
  const repo = new RequisitionRepo(db);
  const notes: { userId: string; body: string }[] = [];
  const notifier = { createInAppFor: async (_k: string, userId: string, _t: string, body: string) => { notes.push({ userId, body }); } };
  const staff = new StaffRequisitionService(repo, notifier as never);
  const portal = new PortalService(repo, staff);
  const admin = new RequisitionAdminService(repo);
  const inventory = new InventoryService(db, { emit: async () => undefined, managerUserIds: async () => [] } as never);
  const fulfil = new FulfilmentService(repo, staff, inventory, { savePrivate: async (f: { originalname: string }, prefix: string) => ({ path: `${prefix}/fx-${Date.now()}-${f.originalname}` }) } as never);
  const rows = <T = Record<string, any>>(sql: string): Promise<T[]> => db.$queryRawUnsafe(sql);
  const exec = (sql: string) => db.$executeRawUnsafe(sql);

  const who = (userId: string, role = 'staff'): StaffActor => ({ userId, name: `Staff ${userId}`, role });
  const L1 = who(FX.staffL1); const L2 = who(FX.staffL2); const WH = who(FX.staffWh, 'manager'); const PLAIN = who(FX.staffPlain);
  let u1: PortalActor; let n = 0;
  const key = () => `k-${Date.now()}-${++n}-abcdefgh`;
  const draft = (items: { materialId: string; qty: number }[]) => ({ projectCode: 'FXONE', fulfilmentMethod: 'PICKUP', items });
  /** A request approved at both levels, with these items. */
  const approved = async (items: { materialId: string; qty: number }[], quantities?: { materialId: string; qty: number }[]) => {
    const r = (await portal.create(u1, draft(items), key())).request;
    await portal.submit(u1, r.id);
    await staff.decide(L1, r.id, 'approve');
    await staff.decide(L2, r.id, 'approve', quantities ? { quantities } : {});
    return r.id;
  };
  const stageOf = async (id: string) => (await rows(`SELECT stage FROM material_requests WHERE id = '${id}'`))[0].stage as string;
  const balance = async (item: string) => (await rows(`SELECT qty FROM stock_balances WHERE item_id = '${item}' AND location_id = '${FX.loc1}'`))[0].qty as number;
  const issuedOf = async (id: string, item: string) => (await rows(`SELECT issued_qty FROM material_request_items WHERE request_id = '${id}' AND item_id = '${item}'`))[0].issued_qty as number;
  const ledgerOf = (id: string) => rows<Record<string, any>>(`SELECT t.item_id, t.type, t.qty_delta, t.ref_type, i.request_id FROM stock_transactions t JOIN material_request_issues i ON i.id = t.ref_id WHERE t.ref_type = 'mr_issue' AND i.request_id = '${id}' ORDER BY t.created_at, t.id`);

  beforeAll(async () => {
    await resetAndSeed(db);
    u1 = await portal.actor(FX.a1u1);
    await admin.addAssignment(FX.staffPlain, { roleKey: 'approver_l1', userId: FX.staffL1, agencyId: FX.ag1 });
    await admin.addAssignment(FX.staffPlain, { roleKey: 'approver_l2', userId: FX.staffL2 });
  });
  afterAll(async () => { await teardown(db); await db.$disconnect(); });
  beforeEach(async () => {
    notes.length = 0;
    await exec(`UPDATE material_requests SET stage = 'cancelled' WHERE flow_version = 2 AND stage IN ('approved','preparing','ready','partially_issued')`);
    await exec(`UPDATE stock_balances SET qty = CASE item_id WHEN '${FX.low}' THEN 15 WHEN '${FX.free}' THEN 100 WHEN '${FX.nov}' THEN 30 WHEN '${FX.paid}' THEN 40 WHEN '${FX.max}' THEN 100 ELSE qty END WHERE item_id LIKE 'fx-%'`);
    await exec(`UPDATE material_settings SET value = 'true' WHERE key IN ('require_payment_before_issue')`);
    await exec(`DELETE FROM material_settings WHERE key = 'separate_duties'`);
    // these specs are about stock and money, not paper: the proof rule has its own spec (evidence.pg.spec.ts)
    await exec(`INSERT INTO material_settings (key, value) VALUES ('require_handover_evidence', 'false') ON CONFLICT (key) DO UPDATE SET value = 'false'`);
  });

  describe('prepare and ready', () => {
    it('move an approved request along, for the people who hand stock over, and nobody else', async () => {
      const id = await approved([{ materialId: FX.free, qty: 5 }]);
      await expect(fulfil.prepare(PLAIN, id)).rejects.toBeInstanceOf(ForbiddenException);
      expect((await fulfil.prepare(WH, id)).stage).toBe('preparing');
      await expect(fulfil.prepare(WH, id)).rejects.toBeInstanceOf(ConflictException); // already
      expect((await fulfil.ready(WH, id)).stage).toBe('ready');
      await expect(fulfil.ready(WH, id)).rejects.toBeInstanceOf(ConflictException);
    });
    it('"ready" may be reached straight from approved', async () => {
      const id = await approved([{ materialId: FX.free, qty: 5 }]);
      expect((await fulfil.ready(WH, id)).stage).toBe('ready');
    });
    it('a request that has not been approved cannot be prepared', async () => {
      const r = (await portal.create(u1, draft([{ materialId: FX.free, qty: 1 }]), key())).request;
      await portal.submit(u1, r.id);
      await expect(fulfil.prepare(WH, r.id)).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('handing over', () => {
    it('all at once: stock leaves through the ledger, the quantities and the log agree, and the agency is told', async () => {
      const id = await approved([{ materialId: FX.free, qty: 10 }]);
      const before = await balance(FX.free);
      const out = await fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 10 }] }, key());
      expect(out.replay).toBe(false);
      expect(out.request).toMatchObject({ stage: 'issued' });
      expect(await balance(FX.free)).toBe(before - 10);
      expect(await issuedOf(id, FX.free)).toBe(10);
      expect(await ledgerOf(id)).toEqual([{ item_id: FX.free, type: 'issue', qty_delta: -10, ref_type: 'mr_issue', request_id: id }]);
      const dist = await rows(`SELECT qty, request_id, issue_id, transaction_id, agency_id, project FROM stock_distributions WHERE request_id = '${id}'`);
      expect(dist).toEqual([expect.objectContaining({ qty: 10, request_id: id, agency_id: FX.ag1, project: 'FX Project One' })]);
      expect(dist[0].transaction_id).toBeTruthy();
      expect(notes.some((x) => x.userId === FX.a1u1 && /handed over/.test(x.body))).toBe(true);
    });

    it('in parts: the request stays open and holds only what is left, until the last part completes it', async () => {
      const id = await approved([{ materialId: FX.free, qty: 10 }, { materialId: FX.max, qty: 4 }]);
      const a = await fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 6 }] }, key());
      expect(a.request).toMatchObject({ stage: 'partially_issued' });
      expect((await repo.freeAt(FX.loc1, [FX.free]))[FX.free]).toBe((await balance(FX.free)) - 4); // 4 still promised
      const b = await fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 4 }, { materialId: FX.max, qty: 1 }] }, key());
      expect(b.request).toMatchObject({ stage: 'partially_issued' });
      const c = await fulfil.issue(WH, id, { lines: [{ materialId: FX.max, qty: 3 }] }, key());
      expect(c.request).toMatchObject({ stage: 'issued' });
      expect(await repo.freeAt(FX.loc1, [FX.free, FX.max])).toEqual({ [FX.free]: await balance(FX.free), [FX.max]: await balance(FX.max) }); // nothing held any more
      expect((await rows(`SELECT count(*)::int AS n FROM material_request_issues WHERE request_id = '${id}'`))[0].n).toBe(3);
    });

    it('then the agency confirms receipt and it is complete', async () => {
      const id = await approved([{ materialId: FX.free, qty: 2 }]);
      await fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 2 }] }, key());
      expect((await portal.receive(u1, id)).stage).toBe('completed');
    });

    it('never more than was approved, not even in two steps', async () => {
      const id = await approved([{ materialId: FX.free, qty: 10 }], [{ materialId: FX.free, qty: 6 }]); // approver lowered it to 6
      await expect(fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 7 }] }, key())).rejects.toThrow(/only 6 left/);
      await fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 4 }] }, key());
      await expect(fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 3 }] }, key())).rejects.toThrow(/only 2 left/);
      expect(await issuedOf(id, FX.free)).toBe(4);
      expect(await balance(FX.free)).toBe(96);
    });

    it('refuses nonsense and changes nothing', async () => {
      const id = await approved([{ materialId: FX.free, qty: 10 }]);
      const before = await balance(FX.free);
      for (const body of [{}, { lines: [] }, { lines: [{ materialId: FX.free, qty: 0 }] }, { lines: [{ materialId: FX.free, qty: -1 }] }, { lines: [{ materialId: FX.free, qty: 1.5 }] }, { lines: [{ materialId: 'fx-nope', qty: 1 }] }, { lines: [{ materialId: FX.free, qty: 1 }, { materialId: FX.free, qty: 1 }] }]) {
        await expect(fulfil.issue(WH, id, body, key())).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(await balance(FX.free)).toBe(before);
      expect(await stageOf(id)).toBe('approved');
      expect((await rows(`SELECT count(*)::int AS n FROM material_request_issues WHERE request_id = '${id}'`))[0].n).toBe(0);
    });

    it('is all or nothing: if the shelf is short for one line, no line goes out', async () => {
      const id = await approved([{ materialId: FX.free, qty: 10 }, { materialId: FX.max, qty: 10 }]);
      await exec(`UPDATE stock_balances SET qty = 3 WHERE item_id = '${FX.max}'`); // counted short since it was approved
      const before = await balance(FX.free);
      await expect(fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 10 }, { materialId: FX.max, qty: 10 }] }, key())).rejects.toThrow(/Not enough stock/);
      expect(await balance(FX.free)).toBe(before);
      expect(await issuedOf(id, FX.free)).toBe(0);
      expect(await issuedOf(id, FX.max)).toBe(0);
      expect(await ledgerOf(id)).toEqual([]);
      expect((await rows(`SELECT count(*)::int AS n FROM material_request_issues WHERE request_id = '${id}'`))[0].n).toBe(0);
      expect((await rows(`SELECT count(*)::int AS n FROM stock_distributions WHERE request_id = '${id}'`))[0].n).toBe(0);
      expect(await stageOf(id)).toBe('approved');
    });

    it('only people who may move stock can hand over', async () => {
      const id = await approved([{ materialId: FX.free, qty: 1 }]);
      await expect(fulfil.issue(PLAIN, id, { lines: [{ materialId: FX.free, qty: 1 }] }, key())).rejects.toBeInstanceOf(ForbiddenException);
      expect(await issuedOf(id, FX.free)).toBe(0);
    });

    it('nothing goes out for a request that is not approved, or is over', async () => {
      const r = (await portal.create(u1, draft([{ materialId: FX.free, qty: 1 }]), key())).request;
      await expect(fulfil.issue(WH, r.id, { lines: [{ materialId: FX.free, qty: 1 }] }, key())).rejects.toBeInstanceOf(ConflictException);
      const id = await approved([{ materialId: FX.free, qty: 1 }]);
      await fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 1 }] }, key());
      await expect(fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 1 }] }, key())).rejects.toBeInstanceOf(ConflictException); // issued: closed to hand-overs
    });
  });

  describe('never twice', () => {
    it('the same key and the same lines is the first hand-over again, not a second', async () => {
      const id = await approved([{ materialId: FX.free, qty: 10 }]);
      const k = key();
      const a = await fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 4 }] }, k);
      const b = await fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 4 }] }, k);
      expect(a.replay).toBe(false);
      expect(b.replay).toBe(true);
      expect(await balance(FX.free)).toBe(96);
      expect(await issuedOf(id, FX.free)).toBe(4);
      expect((await ledgerOf(id))).toHaveLength(1);
    });

    it('still a replay after the request has been handed over completely (the lines are compared as asked)', async () => {
      const id = await approved([{ materialId: FX.free, qty: 3 }]);
      const k = key();
      await fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 3 }] }, k);
      expect((await fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 3 }] }, k)).replay).toBe(true);
      expect(await balance(FX.free)).toBe(97);
    });

    it('the same key with different lines is refused', async () => {
      const id = await approved([{ materialId: FX.free, qty: 10 }]);
      const k = key();
      await fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 4 }] }, k);
      await expect(fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 5 }] }, k)).rejects.toBeInstanceOf(ConflictException);
      expect(await balance(FX.free)).toBe(96);
    });

    it('needs a key', async () => {
      const id = await approved([{ materialId: FX.free, qty: 1 }]);
      await expect(fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 1 }] }, undefined)).rejects.toBeInstanceOf(BadRequestException);
      await expect(fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 1 }] }, 'short')).rejects.toBeInstanceOf(BadRequestException);
    });

    it('ten identical presses at the same moment hand over once', async () => {
      const id = await approved([{ materialId: FX.free, qty: 10 }]);
      const k = key();
      const out = await Promise.allSettled(Array.from({ length: 10 }, () => fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 10 }] }, k)));
      expect(out.filter((o) => o.status === 'rejected')).toEqual([]);
      expect(out.filter((o) => (o as PromiseFulfilledResult<any>).value.replay === false)).toHaveLength(1);
      expect(await balance(FX.free)).toBe(90);
      expect(await issuedOf(id, FX.free)).toBe(10);
      expect(await ledgerOf(id)).toHaveLength(1);
    });

    it('two different hand-overs of the whole thing at once: only one can happen', async () => {
      const id = await approved([{ materialId: FX.free, qty: 10 }]);
      const out = await Promise.allSettled([
        fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 10 }] }, key()),
        fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 10 }] }, key()),
        fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 10 }] }, key()),
      ]);
      expect(out.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
      expect(await balance(FX.free)).toBe(90);
      expect(await issuedOf(id, FX.free)).toBe(10);
    });

    it('two requests that need the last stock at the same time cannot both take it', async () => {
      const a = await approved([{ materialId: FX.low, qty: 8 }]);
      const b = await approved([{ materialId: FX.low, qty: 7 }]); // 15 on hand, both approved (8 + 7)
      await exec(`UPDATE stock_balances SET qty = 10 WHERE item_id = '${FX.low}'`); // a count found 5 fewer than the books
      const out = await Promise.allSettled([
        fulfil.issue(WH, a, { lines: [{ materialId: FX.low, qty: 8 }] }, key()),
        fulfil.issue(WH, b, { lines: [{ materialId: FX.low, qty: 7 }] }, key()),
      ]);
      // each one's hand-over would eat into the other's promise, so the shelf being short is refused rather than shared out
      expect(out.filter((o) => o.status === 'fulfilled').length).toBeLessThanOrEqual(1);
      expect(await balance(FX.low)).toBeGreaterThanOrEqual(0);
      expect(10 - (await balance(FX.low))).toBeLessThanOrEqual(8);
    });

    it('two requests that both fit are both handed over, at the same moment, without a deadlock or a lost update', async () => {
      const a = await approved([{ materialId: FX.low, qty: 6 }, { materialId: FX.free, qty: 5 }]);
      const b = await approved([{ materialId: FX.low, qty: 6 }, { materialId: FX.free, qty: 5 }]);
      const out = await Promise.allSettled([
        fulfil.issue(WH, a, { lines: [{ materialId: FX.low, qty: 6 }, { materialId: FX.free, qty: 5 }] }, key()),
        fulfil.issue(WH, b, { lines: [{ materialId: FX.free, qty: 5 }, { materialId: FX.low, qty: 6 }] }, key()), // the other way round
      ]);
      expect(out.filter((o) => o.status === 'rejected')).toEqual([]);
      expect(await balance(FX.low)).toBe(3);
      expect(await balance(FX.free)).toBe(90);
    });

    it('the database itself refuses an issued quantity above the approved one', async () => {
      const id = await approved([{ materialId: FX.free, qty: 3 }]);
      await expect(exec(`UPDATE material_request_items SET issued_qty = 4 WHERE request_id = '${id}'`)).rejects.toThrow(/issued_le_approved|23514/);
    });
  });

  describe('paying first', () => {
    it('a Paid request is held back until it is fully paid, while the rule is on', async () => {
      const id = await approved([{ materialId: FX.paid, qty: 2 }]);
      await expect(fulfil.issue(WH, id, { lines: [{ materialId: FX.paid, qty: 2 }] }, key())).rejects.toThrow(/has to be paid/);
      expect(await balance(FX.paid)).toBe(40);
      await exec(`UPDATE material_requests SET payment_status = 'PARTIAL' WHERE id = '${id}'`);
      await expect(fulfil.issue(WH, id, { lines: [{ materialId: FX.paid, qty: 2 }] }, key())).rejects.toThrow(/has to be paid/);
      await exec(`UPDATE material_requests SET payment_status = 'PAID' WHERE id = '${id}'`);
      expect((await fulfil.issue(WH, id, { lines: [{ materialId: FX.paid, qty: 2 }] }, key())).request.stage).toBe('issued');
    });
    it('an administrator can switch the rule off, and a Free request is never held', async () => {
      await admin.setSetting(FX.staffPlain, 'require_payment_before_issue', 'false');
      const id = await approved([{ materialId: FX.paid, qty: 1 }]);
      expect((await fulfil.issue(WH, id, { lines: [{ materialId: FX.paid, qty: 1 }] }, key())).request.stage).toBe('issued');
      await admin.setSetting(FX.staffPlain, 'require_payment_before_issue', 'true');
      const free = await approved([{ materialId: FX.free, qty: 1 }]);
      expect((await fulfil.issue(WH, free, { lines: [{ materialId: FX.free, qty: 1 }] }, key())).request.stage).toBe('issued');
    });
  });

  describe('separate duties', () => {
    it('whoever gave the level-2 approval cannot hand the stock over, unless the rule is switched off', async () => {
      const both = who(FX.staffL2, 'manager'); // approves level 2 AND may move stock
      const id = await approved([{ materialId: FX.free, qty: 2 }]);
      await expect(fulfil.prepare(both, id)).rejects.toThrow(/level-2 approval cannot also hand/);
      await expect(fulfil.issue(both, id, { lines: [{ materialId: FX.free, qty: 2 }] }, key())).rejects.toThrow(/level-2 approval cannot also hand/);
      expect(await balance(FX.free)).toBe(100);
      await admin.setSetting(FX.staffPlain, 'separate_duties', 'false');
      expect((await fulfil.issue(both, id, { lines: [{ materialId: FX.free, qty: 2 }] }, key())).request.stage).toBe('issued');
      await exec(`DELETE FROM material_settings WHERE key = 'separate_duties'`);
    });
  });

  describe('cancelling an approved request', () => {
    it('is for management, needs a reason, releases what was held at once, and is not possible once stock has gone out', async () => {
      const id = await approved([{ materialId: FX.free, qty: 10 }]);
      const boss = who(FX.staffPlain, 'manager');
      await expect(fulfil.cancel(WH, id, 'x')).resolves.toBeDefined(); // WH is a manager in this fixture
      expect(await stageOf(id)).toBe('cancelled');
      expect((await repo.freeAt(FX.loc1, [FX.free]))[FX.free]).toBe(100);
      const plain = await approved([{ materialId: FX.free, qty: 1 }]);
      await expect(fulfil.cancel(who(FX.staffL1), plain, 'x')).rejects.toBeInstanceOf(ForbiddenException);
      await expect(fulfil.cancel(boss, plain, '  ')).rejects.toBeInstanceOf(BadRequestException);
      await fulfil.issue(WH, plain, { lines: [{ materialId: FX.free, qty: 1 }] }, key());
      await expect(fulfil.cancel(boss, plain, 'late')).rejects.toBeInstanceOf(ConflictException);
    });
  });
});
