import 'reflect-metadata';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { FX, PG_URL, resetAndSeed, teardown } from './pg-fixture';
import { RequisitionAdminService } from './admin.service';
import { FulfilmentService } from './fulfilment.service';
import { PaymentsService } from './payments.service';
import { PortalActor, PortalService } from './portal.service';
import { RequisitionRepo } from './requisition.repo';
import { StaffActor, StaffRequisitionService } from './staff.service';
import { InventoryService } from '../inventory/inventory.service';

/**
 * Money, against a REAL PostgreSQL. Skipped unless MATERIALS_PG_URL is set (see pg-fixture.ts); run with
 * `?connection_limit=1` and again with `?connection_limit=10`, `--runInBand`.
 */
const d = PG_URL ? describe : describe.skip;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { PrismaService } = PG_URL ? require('../prisma/prisma.service') : ({} as { PrismaService: new () => any });

d('payments on PostgreSQL', () => {
  const db = PG_URL ? new PrismaService() : (null as any);
  const repo = new RequisitionRepo(db);
  const staff = new StaffRequisitionService(repo, { createInAppFor: async () => undefined } as never);
  const portal = new PortalService(repo, staff);
  const admin = new RequisitionAdminService(repo);
  const inventory = new InventoryService(db, { emit: async () => undefined, managerUserIds: async () => [] } as never);
  const fulfil = new FulfilmentService(repo, staff, inventory, { savePrivate: async (f: { originalname: string }, prefix: string) => ({ path: `${prefix}/fx-${Date.now()}-${f.originalname}` }) } as never);
  const pay = new PaymentsService(repo, staff);
  const rows = <T = Record<string, any>>(sql: string): Promise<T[]> => db.$queryRawUnsafe(sql);
  const exec = (sql: string) => db.$executeRawUnsafe(sql);

  const who = (userId: string, role = 'staff'): StaffActor => ({ userId, name: `Staff ${userId}`, role });
  const L1 = who(FX.staffL1); const L2 = who(FX.staffL2); const FIN = who(FX.staffFin); const WH = who(FX.staffWh, 'manager'); const PLAIN = who(FX.staffPlain);
  let u1: PortalActor; let n = 0;
  const key = () => `k-${Date.now()}-${++n}-abcdefgh`;
  /** A Paid request for `qty` banners: 1000.00 ex VAT + 70.00 VAT = 1070.00 each. */
  const approved = async (qty = 3, items = [{ materialId: FX.paid, qty }]) => {
    const r = (await portal.create(u1, { projectCode: 'FXONE', fulfilmentMethod: 'PICKUP', items }, key())).request;
    await portal.submit(u1, r.id);
    await staff.decide(L1, r.id, 'approve'); await staff.decide(L2, r.id, 'approve');
    return r.id;
  };
  const status = async (id: string) => (await rows(`SELECT payment_status, grand_total::text AS total FROM material_requests WHERE id = '${id}'`))[0] as { payment_status: string; total: string };
  const sum = async (id: string) => (await rows(`SELECT COALESCE(SUM(amount), 0)::text AS s FROM material_request_payments WHERE request_id = '${id}'`))[0].s as string;
  const paymentRows = (id: string) => rows<Record<string, any>>(`SELECT kind, amount::text AS amount, method, reference, recorded_by_id FROM material_request_payments WHERE request_id = '${id}' ORDER BY created_at, id`);

  beforeAll(async () => {
    await resetAndSeed(db);
    u1 = await portal.actor(FX.a1u1);
    await admin.addAssignment(FX.staffPlain, { roleKey: 'approver_l1', userId: FX.staffL1, agencyId: FX.ag1 });
    await admin.addAssignment(FX.staffPlain, { roleKey: 'approver_l2', userId: FX.staffL2 });
    await admin.addAssignment(FX.staffPlain, { roleKey: 'finance', userId: FX.staffFin });
  });
  afterAll(async () => { await teardown(db); await db.$disconnect(); });
  beforeEach(async () => {
    await exec(`UPDATE material_requests SET stage = 'cancelled' WHERE flow_version = 2 AND stage IN ('approved','preparing','ready','partially_issued')`);
    await exec(`UPDATE stock_balances SET qty = CASE item_id WHEN '${FX.paid}' THEN 40 WHEN '${FX.free}' THEN 100 ELSE qty END WHERE item_id LIKE 'fx-%'`);
    await exec(`UPDATE material_settings SET value = 'true' WHERE key = 'require_payment_before_issue'`);
    await exec(`DELETE FROM material_settings WHERE key = 'separate_duties'`);
    // these specs are about stock and money, not paper: the proof rule has its own spec (evidence.pg.spec.ts)
    await exec(`INSERT INTO material_settings (key, value) VALUES ('require_handover_evidence', 'false') ON CONFLICT (key) DO UPDATE SET value = 'false'`);
  });

  it('a Paid request starts unpaid, and the total is what level 2 fixed', async () => {
    const id = await approved(3);
    expect(await status(id)).toEqual({ payment_status: 'UNPAID', total: '3210.00' });
  });

  describe('who may record', () => {
    it('only somebody Finance assigned to the request: not staff in general, not an approver, not an agency', async () => {
      const id = await approved(1);
      for (const who of [PLAIN, L1, L2, WH]) await expect(pay.record(who, id, { kind: 'payment', amount: 100 }, key())).rejects.toBeInstanceOf(ForbiddenException);
      expect(await paymentRows(id)).toEqual([]);
    });
    it('Finance narrowed to another agency cannot record for this one', async () => {
      const other = await admin.addAssignment(FX.staffPlain, { roleKey: 'finance', userId: FX.staffPlain, agencyId: FX.ag2 });
      const id = await approved(1);
      await expect(pay.record(PLAIN, id, { kind: 'payment', amount: 100 }, key())).rejects.toBeInstanceOf(ForbiddenException);
      await admin.closeAssignment(FX.staffPlain, other.id);
    });
    it('whoever gave the level-2 approval cannot record its payment, unless the rule is off', async () => {
      const a = await admin.addAssignment(FX.staffPlain, { roleKey: 'finance', userId: FX.staffL2 });
      const id = await approved(1);
      await expect(pay.record(L2, id, { kind: 'payment', amount: 100 }, key())).rejects.toThrow(/level-2 approval cannot also record/);
      await admin.setSetting(FX.staffPlain, 'separate_duties', 'false');
      await expect(pay.record(L2, id, { kind: 'payment', amount: 100 }, key())).resolves.toBeDefined();
      await exec(`DELETE FROM material_settings WHERE key = 'separate_duties'`);
      await admin.closeAssignment(FX.staffPlain, a.id);
    });
  });

  describe('recording', () => {
    it('in parts: unpaid → partial → paid, derived from the rows', async () => {
      const id = await approved(3); // 3210.00
      const a = await pay.record(FIN, id, { kind: 'payment', amount: '1000', method: 'transfer', reference: 'SLIP-1' }, key());
      expect(a.request.money).toMatchObject({ paymentStatus: 'PARTIAL' });
      expect((await status(id)).payment_status).toBe('PARTIAL');
      const b = await pay.record(FIN, id, { kind: 'payment', amount: '2210.00' }, key());
      expect(b.request.money).toMatchObject({ paymentStatus: 'PAID' });
      expect(await sum(id)).toBe('3210.00');
      expect((await paymentRows(id)).map((r) => [r.kind, r.amount, r.method, r.reference, r.recorded_by_id])).toEqual([
        ['payment', '1000.00', 'transfer', 'SLIP-1', FX.staffFin], ['payment', '2210.00', null, null, FX.staffFin],
      ]);
    });

    it('never more than is owed', async () => {
      const id = await approved(1); // 1070.00
      await expect(pay.record(FIN, id, { kind: 'payment', amount: '1070.01' }, key())).rejects.toThrow(/still to pay/);
      await pay.record(FIN, id, { kind: 'payment', amount: '1000' }, key());
      await expect(pay.record(FIN, id, { kind: 'payment', amount: '70.01' }, key())).rejects.toThrow(/70\.00 is still to pay/);
      expect(await sum(id)).toBe('1000.00');
    });

    it('only once the amount is fixed (after level-2 approval), and never on a free request', async () => {
      const r = (await portal.create(u1, { projectCode: 'FXONE', items: [{ materialId: FX.paid, qty: 1 }] }, key())).request;
      await expect(pay.record(FIN, r.id, { kind: 'payment', amount: 1 }, key())).rejects.toThrow(/once the request has been approved/);
      await portal.submit(u1, r.id);
      await staff.decide(L1, r.id, 'approve');
      await expect(pay.record(FIN, r.id, { kind: 'payment', amount: 1 }, key())).rejects.toThrow(/once the request has been approved/); // pending level 2: the amount may still change
      const free = (await portal.create(u1, { projectCode: 'FXONE', items: [{ materialId: FX.free, qty: 1 }] }, key())).request;
      await portal.submit(u1, free.id); await staff.decide(L1, free.id, 'approve'); await staff.decide(L2, free.id, 'approve');
      await expect(pay.record(FIN, free.id, { kind: 'payment', amount: 1 }, key())).rejects.toThrow(/nothing to pay/);
    });

    it('refuses nonsense', async () => {
      const id = await approved(1);
      for (const body of [{}, { kind: 'gift', amount: 1 }, { kind: 'payment', amount: 0 }, { kind: 'payment', amount: -5 }, { kind: 'payment', amount: '1.234' }, { kind: 'payment', amount: 1, method: 'crypto' }, { kind: 'payment', amount: 1, paidAt: '2099-01-01' }]) {
        await expect(pay.record(FIN, id, body, key())).rejects.toBeInstanceOf(BadRequestException);
      }
      await expect(pay.record(FIN, id, { kind: 'payment', amount: 1 }, undefined)).rejects.toBeInstanceOf(BadRequestException);
      expect(await paymentRows(id)).toEqual([]);
    });
  });

  describe('refunds', () => {
    it('are new rows with a negative sign, never more than was received, and the status follows', async () => {
      const id = await approved(1);
      await pay.record(FIN, id, { kind: 'payment', amount: '1070' }, key());
      await expect(pay.record(FIN, id, { kind: 'refund', amount: '1070.01' }, key())).rejects.toThrow(/1070\.00 has been received/);
      const r = await pay.record(FIN, id, { kind: 'refund', amount: '70', reference: 'RF1' }, key());
      expect(r.request.money).toMatchObject({ paymentStatus: 'PARTIAL' });
      expect((await paymentRows(id)).at(-1)).toMatchObject({ kind: 'refund', amount: '-70.00', reference: 'RF1' });
      expect(await sum(id)).toBe('1000.00');
      await pay.record(FIN, id, { kind: 'refund', amount: '1000' }, key());
      expect((await status(id)).payment_status).toBe('REFUNDED');
    });
    it('can follow a cancellation: the money was taken and the goods never went', async () => {
      const id = await approved(1);
      await pay.record(FIN, id, { kind: 'payment', amount: '1070' }, key());
      await fulfil.cancel(who(FX.staffPlain, 'manager'), id, 'agency withdrew');
      await expect(pay.record(FIN, id, { kind: 'payment', amount: 1 }, key())).rejects.toThrow(/once the request has been approved/);
      await expect(pay.record(FIN, id, { kind: 'refund', amount: '1070' }, key())).resolves.toBeDefined();
      expect((await status(id)).payment_status).toBe('REFUNDED');
    });
  });

  describe('history', () => {
    it('is never changed or deleted, by the database itself', async () => {
      const id = await approved(1);
      await pay.record(FIN, id, { kind: 'payment', amount: '100' }, key());
      await expect(exec(`UPDATE material_request_payments SET amount = 1 WHERE request_id = '${id}'`)).rejects.toThrow(/append-only/);
      await expect(exec(`DELETE FROM material_request_payments WHERE request_id = '${id}'`)).rejects.toThrow(/append-only/);
    });
  });

  describe('never twice', () => {
    it('the same key and the same payment is the first one again', async () => {
      const id = await approved(1);
      const k = key();
      const a = await pay.record(FIN, id, { kind: 'payment', amount: '500', method: 'cash' }, k);
      const b = await pay.record(FIN, id, { kind: 'payment', amount: '500.00', method: 'cash' }, k);
      expect([a.replay, b.replay]).toEqual([false, true]);
      expect(await sum(id)).toBe('500.00');
    });
    it('the same key for a different payment is refused', async () => {
      const id = await approved(1);
      const k = key();
      await pay.record(FIN, id, { kind: 'payment', amount: '500' }, k);
      await expect(pay.record(FIN, id, { kind: 'payment', amount: '501' }, k)).rejects.toBeInstanceOf(ConflictException);
      expect(await sum(id)).toBe('500.00');
    });
    it('ten identical presses at once record one payment', async () => {
      const id = await approved(1);
      const k = key();
      const out = await Promise.allSettled(Array.from({ length: 10 }, () => pay.record(FIN, id, { kind: 'payment', amount: '300' }, k)));
      expect(out.filter((o) => o.status === 'rejected')).toEqual([]);
      expect(await sum(id)).toBe('300.00');
    });
    it('different payments at the same moment can never add up to more than is owed', async () => {
      const id = await approved(1); // 1070.00
      const out = await Promise.allSettled(Array.from({ length: 6 }, () => pay.record(FIN, id, { kind: 'payment', amount: '300' }, key())));
      expect(out.filter((o) => o.status === 'fulfilled')).toHaveLength(3); // 3 × 300 = 900; a fourth would be 1200 > 1070
      expect(await sum(id)).toBe('900.00');
      expect((await status(id)).payment_status).toBe('PARTIAL');
    });
  });

  describe('paying first', () => {
    it('hand-over is blocked until the request is paid, then goes through', async () => {
      const id = await approved(2);
      await expect(fulfil.issue(WH, id, { lines: [{ materialId: FX.paid, qty: 2 }] }, key())).rejects.toThrow(/has to be paid/);
      await pay.record(FIN, id, { kind: 'payment', amount: '1000' }, key());
      await expect(fulfil.issue(WH, id, { lines: [{ materialId: FX.paid, qty: 2 }] }, key())).rejects.toThrow(/has to be paid/);
      await pay.record(FIN, id, { kind: 'payment', amount: '1140' }, key()); // 2140.00 in all
      expect((await fulfil.issue(WH, id, { lines: [{ materialId: FX.paid, qty: 2 }] }, key())).request.stage).toBe('issued');
    });
    it('a refund after payment but before hand-over blocks the hand-over again', async () => {
      const id = await approved(1);
      await pay.record(FIN, id, { kind: 'payment', amount: '1070' }, key());
      await pay.record(FIN, id, { kind: 'refund', amount: '10' }, key());
      await expect(fulfil.issue(WH, id, { lines: [{ materialId: FX.paid, qty: 1 }] }, key())).rejects.toThrow(/has to be paid/);
    });
  });

  describe('what the agency sees', () => {
    it('the amount due, paid and the balance — not who recorded it', async () => {
      const id = await approved(1);
      await pay.record(FIN, id, { kind: 'payment', amount: '400', reference: 'secret-slip' }, key());
      const v = await portal.get(u1, id);
      expect(v.money).toMatchObject({ grandTotal: '1070.00', paid: '400.00', balanceDue: '670.00', paymentStatus: 'PARTIAL' });
      expect(JSON.stringify(v)).not.toMatch(/Staff fx|secret-slip|fx-s-fin/);
    });
  });
});
