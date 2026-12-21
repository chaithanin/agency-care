import 'reflect-metadata';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { FX, PG_URL, resetAndSeed, teardown } from './pg-fixture';
import { RequisitionAdminService } from './admin.service';
import { PortalActor, PortalService } from './portal.service';
import { RequisitionRepo } from './requisition.repo';
import { StaffActor, StaffRequisitionService } from './staff.service';
import { InventoryService } from '../inventory/inventory.service';

/**
 * Two-level approval, reservation and administration against a REAL PostgreSQL. Skipped unless
 * MATERIALS_PG_URL points at a throwaway database holding the current schema (see pg-fixture.ts).
 * Run with `?connection_limit=1` (production's pool) and `--runInBand`.
 */
const d = PG_URL ? describe : describe.skip;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { PrismaService } = PG_URL ? require('../prisma/prisma.service') : ({} as { PrismaService: new () => any });

d('approvals on PostgreSQL', () => {
  const db = PG_URL ? new PrismaService() : (null as any);
  const repo = new RequisitionRepo(db);
  // the real NotificationService needs the whole app; this one writes the same row the real one does, and honours the same key
  const keys: string[] = [];
  const notifier = { createInAppFor: async (key: string, userId: string, title: string, body: string, type: string, link?: string) => {
    keys.push(key);
    await db.inAppNotification.create({ data: { userId, title, body, type, link } });
  } };
  const staff = new StaffRequisitionService(repo, notifier as never);
  const portal = new PortalService(repo, staff);
  const admin = new RequisitionAdminService(repo);
  const inventory = new InventoryService(db, { emit: async () => undefined, managerUserIds: async () => [] } as never);
  const rows = <T = Record<string, any>>(sql: string): Promise<T[]> => db.$queryRawUnsafe(sql);
  const exec = (sql: string) => db.$executeRawUnsafe(sql);

  const who = (userId: string, role = 'staff'): StaffActor => ({ userId, name: `Staff ${userId}`, role });
  const L1 = who(FX.staffL1); const L1b = who(FX.staffL1b); const L2 = who(FX.staffL2); const L2b = who(FX.staffL2b); const PLAIN = who(FX.staffPlain);
  let u1: PortalActor;
  let n = 0;
  const draft = (over: Record<string, unknown> = {}) => ({ projectCode: 'FXONE', fulfilmentMethod: 'PICKUP', neededBy: '2026-12-31', items: [{ materialId: FX.free, qty: 10 }], ...over });
  const key = () => `k-${Date.now()}-${++n}-abcdefgh`;
  const sent = async (over: Record<string, unknown> = {}) => { const r = (await portal.create(u1, draft(over), key())).request; await portal.submit(u1, r.id); return r.id; };
  const stageOf = async (id: string) => (await rows(`SELECT stage FROM material_requests WHERE id = '${id}'`))[0].stage as string;
  const approvalsOf = (id: string) => rows<Record<string, any>>(`SELECT round, level, action, by_user_id, note, qty_changes FROM material_request_approvals WHERE request_id = '${id}' ORDER BY created_at, id`);

  beforeAll(async () => {
    await resetAndSeed(db);
    u1 = await portal.actor(FX.a1u1);
    await admin.addAssignment(FX.staffPlain, { roleKey: 'approver_l1', userId: FX.staffL1, agencyId: FX.ag1 });
    await admin.addAssignment(FX.staffPlain, { roleKey: 'approver_l1', userId: FX.staffL1b, agencyId: FX.ag1 });
    await admin.addAssignment(FX.staffPlain, { roleKey: 'approver_l2', userId: FX.staffL2 });
    await admin.addAssignment(FX.staffPlain, { roleKey: 'approver_l2', userId: FX.staffL2b });
  });
  afterAll(async () => { await teardown(db); await db.$disconnect(); });
  beforeEach(async () => {
    await exec(`DELETE FROM in_app_notifications WHERE user_id LIKE 'fx-%'`);
    // each test starts with nothing promised and the stock the fixture gave it
    await exec(`UPDATE material_requests SET stage = 'cancelled' WHERE flow_version = 2 AND stage IN ('approved','preparing','ready','partially_issued')`);
    await exec(`UPDATE stock_balances SET qty = CASE item_id WHEN '${FX.low}' THEN 15 WHEN '${FX.free}' THEN 100 WHEN '${FX.nov}' THEN 30 WHEN '${FX.paid}' THEN 40 ELSE qty END WHERE item_id LIKE 'fx-%'`);
  });

  describe('who is asked', () => {
    it('a sent request is in the inbox of its level-1 approvers, and nobody else\'s', async () => {
      const id = await sent();
      expect((await staff.inbox(L1)).map((r) => r.id)).toContain(id);
      expect((await staff.inbox(L1b)).map((r) => r.id)).toContain(id);
      expect((await staff.inbox(L2)).map((r) => r.id)).not.toContain(id); // not their level yet
      expect((await staff.inbox(PLAIN)).map((r) => r.id)).not.toContain(id);
      expect((await staff.inbox(L1)).find((r) => r.id === id)).toMatchObject({ level: 1, agency: { code: FX.code1 }, stage: 'pending_l1' });
    });

    it('the level-1 approvers were told, and a draft that was never sent told nobody', async () => {
      const id = await sent();
      await new Promise((r) => setTimeout(r, 50));
      const tell = await rows<{ user_id: string }>(`SELECT user_id FROM in_app_notifications WHERE type = 'material_requisition' AND link LIKE '%${id}'`);
      expect(tell.map((t) => t.user_id).sort()).toEqual([FX.staffL1, FX.staffL1b].sort());
      expect(new Set(keys)).toEqual(new Set(['material_request_updates'])); // the switch the page already has
    });

    it('without explicit level-1 approvers it falls back to the support managers assigned to the agency, then to all of them', async () => {
      await exec(`INSERT INTO employees (id, code, name, position, user_id, updated_at) VALUES ('fx-e1','FXE1','Mgr One','agency_support_manager'::"EmployeePosition",'${FX.staffPlain}', now())`);
      const id = await sent({ projectCode: 'FXONE' });
      await exec(`UPDATE material_role_assignments SET is_active = false WHERE role_key = 'approver_l1'`);
      expect((await staff.inbox(PLAIN)).map((r) => r.id)).toContain(id); // every support manager (a cover)
      expect((await staff.inbox(L1)).map((r) => r.id)).not.toContain(id);
      await exec(`INSERT INTO agency_assignments (id, agency_id, employee_id) VALUES ('fx-aa1','${FX.ag1}','fx-e1')`);
      expect((await staff.get(PLAIN, id)).approvers.level1).toEqual({ tier: 'agency-assigned', count: 1 });
      await exec(`UPDATE material_role_assignments SET is_active = true WHERE role_key = 'approver_l1'`);
      expect((await staff.get(L1, id)).approvers.level1.tier).toBe('explicit');
      await exec(`DELETE FROM agency_assignments WHERE id = 'fx-aa1'`);
      await exec(`DELETE FROM employees WHERE id = 'fx-e1'`);
    });

    it('being an administrator does not make anybody an approver', async () => {
      const id = await sent();
      const boss = who(FX.staffPlain, 'super_admin');
      await expect(staff.decide(boss, id, 'approve')).rejects.toBeInstanceOf(ForbiddenException);
      // but a manager may look at everything
      expect((await staff.get(boss, id)).id).toBe(id);
    });

    it('a stranger cannot even tell the request exists', async () => {
      const id = await sent();
      await expect(staff.get(PLAIN, id)).rejects.toBeInstanceOf(NotFoundException);
      await expect(staff.get(PLAIN, 'fx-nope')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('level 1', () => {
    it('approving moves it to level 2 and writes the decision, in the same transaction', async () => {
      const id = await sent();
      const out = await staff.decide(L1, id, 'approve', { note: 'ok' });
      expect(out).toMatchObject({ stage: 'pending_l2', can: { decide: false } });
      expect(await stageOf(id)).toBe('pending_l2');
      expect(await approvalsOf(id)).toEqual([expect.objectContaining({ round: 1, level: 1, action: 'approve', by_user_id: FX.staffL1, note: 'ok' })]);
      expect((await staff.inbox(L2)).map((r) => r.id)).toContain(id);
      expect((await staff.inbox(L1)).map((r) => r.id)).not.toContain(id);
    });

    it('a level-1 approver cannot decide at level 2, and a level-2 approver cannot decide at level 1', async () => {
      const id = await sent();
      await expect(staff.decide(L2, id, 'approve')).rejects.toBeInstanceOf(ForbiddenException);
      await staff.decide(L1, id, 'approve');
      await expect(staff.decide(L1, id, 'approve')).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('two approvers pressing at the same moment: one decision, not two', async () => {
      const id = await sent();
      const out = await Promise.allSettled([staff.decide(L1, id, 'approve'), staff.decide(L1b, id, 'approve'), staff.decide(L1, id, 'reject', { note: 'no' })]);
      expect(out.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
      expect(await approvalsOf(id)).toHaveLength(1);
    });

    it('nobody approves a request that is theirs', async () => {
      const id = await sent();
      await exec(`UPDATE material_requests SET requester_user_id = '${FX.staffL1}' WHERE id = '${id}'`);
      await expect(staff.decide(L1, id, 'approve')).rejects.toThrow(/you made/);
      expect(await stageOf(id)).toBe('pending_l1');
    });

    it('cannot change quantities at level 1', async () => {
      const id = await sent();
      await expect(staff.decide(L1, id, 'approve', { quantities: [{ materialId: FX.free, qty: 1 }] })).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('rejecting and sending back', () => {
    it('needs a reason, at either level', async () => {
      const id = await sent();
      await expect(staff.decide(L1, id, 'reject', {})).rejects.toBeInstanceOf(BadRequestException);
      await expect(staff.decide(L1, id, 'return', { note: '   ' })).rejects.toBeInstanceOf(BadRequestException);
      expect(await stageOf(id)).toBe('pending_l1');
      expect(await approvalsOf(id)).toEqual([]);
    });

    it('a rejection ends it and tells the agency', async () => {
      const id = await sent();
      await staff.decide(L1, id, 'reject', { note: 'not this quarter' });
      expect(await stageOf(id)).toBe('rejected');
      await expect(staff.decide(L1, id, 'approve')).rejects.toBeInstanceOf(ConflictException);
      const tell = await rows<{ body: string }>(`SELECT body FROM in_app_notifications WHERE user_id = '${FX.a1u1}'`);
      expect(tell[0].body).toMatch(/not approved/);
      expect((await portal.get(u1, id)).history.at(-1)).toMatchObject({ action: 'reject', note: 'not this quarter' });
    });

    it('sending back gives it to the agency to change, and it starts again at level 1 as round 2', async () => {
      const id = await sent();
      await staff.decide(L1, id, 'approve');
      await staff.decide(L2, id, 'return', { note: 'add the event date' });
      expect(await stageOf(id)).toBe('revision_requested');
      expect(await portal.get(u1, id)).toMatchObject({ stage: 'revision_requested', returned: { by: 'Marketing', note: 'add the event date' } });
      await portal.update(u1, id, draft({ purpose: 'with date' }));
      await portal.submit(u1, id);
      expect(await stageOf(id)).toBe('pending_l1');
      // round 2: level 1 must approve again; the old round stays in the record
      await staff.decide(L1, id, 'approve');
      await staff.decide(L2, id, 'approve');
      const a = await approvalsOf(id);
      expect(a.map((x) => [x.round, x.level, x.action])).toEqual([[1, 1, 'approve'], [1, 2, 'return'], [2, 1, 'approve'], [2, 2, 'approve']]);
      expect(await stageOf(id)).toBe('approved');
    });
  });

  describe('level 2 reserves the stock', () => {
    const freeNow = async () => (await repo.freeAt(FX.loc1, [FX.free, FX.low, FX.paid]));

    it('approves in full by default, sets the quantities, the warehouse, and holds the stock', async () => {
      const before = await freeNow();
      const id = await sent();
      await staff.decide(L1, id, 'approve');
      const out = await staff.decide(L2, id, 'approve');
      expect(out).toMatchObject({ stage: 'approved', locationId: FX.loc1 });
      expect(out.lines[0]).toMatchObject({ requestedQty: 10, approvedQty: 10, issuedQty: 0 });
      expect((await freeNow())[FX.free]).toBe(before[FX.free] - 10);
    });

    it('an approver may lower a quantity (recorded as a change), never raise it, and not to nothing', async () => {
      const id = await sent({ items: [{ materialId: FX.free, qty: 10 }, { materialId: FX.max, qty: 6 }] });
      await staff.decide(L1, id, 'approve');
      await expect(staff.decide(L2, id, 'approve', { quantities: [{ materialId: FX.free, qty: 11 }] })).rejects.toThrow(/lower a quantity but not raise/);
      await expect(staff.decide(L2, id, 'approve', { quantities: [{ materialId: FX.free, qty: 0 }, { materialId: FX.max, qty: 0 }] })).rejects.toThrow(/reject the request instead/);
      await expect(staff.decide(L2, id, 'approve', { quantities: [{ materialId: 'fx-not-here', qty: 1 }] })).rejects.toBeInstanceOf(BadRequestException);
      await expect(staff.decide(L2, id, 'approve', { quantities: [{ materialId: FX.free, qty: 1.5 }] })).rejects.toBeInstanceOf(BadRequestException);
      expect(await stageOf(id)).toBe('pending_l2'); // none of those refusals changed anything
      const out = await staff.decide(L2, id, 'approve', { quantities: [{ materialId: FX.free, qty: 4 }] });
      expect(out.lines.map((l) => [l.materialId, l.approvedQty])).toEqual(expect.arrayContaining([[FX.free, 4], [FX.max, 6]]));
      expect((await approvalsOf(id)).at(-1)!.qty_changes).toEqual([{ materialId: FX.free, from: 10, to: 4 }]);
    });

    it('re-prices a Paid request from the frozen unit price when the quantity is lowered', async () => {
      const id = await sent({ items: [{ materialId: FX.paid, qty: 3 }] }); // 1000.00 ex VAT each, VAT 7%
      await staff.decide(L1, id, 'approve');
      await exec(`UPDATE posm_items SET unit_price = 9999.00 WHERE id = '${FX.paid}'`); // the catalogue moves on; the request must not
      const out = await staff.decide(L2, id, 'approve', { quantities: [{ materialId: FX.paid, qty: 2 }] });
      expect(out.money).toMatchObject({ subtotalExVat: '2000.00', vatAmount: '140.00', grandTotal: '2140.00' });
      await exec(`UPDATE posm_items SET unit_price = 1070.00 WHERE id = '${FX.paid}'`);
    });

    it('refuses what is not free, naming it, and changes nothing', async () => {
      const id = await sent({ items: [{ materialId: FX.low, qty: 16 }] }); // 15 on hand
      await staff.decide(L1, id, 'approve');
      await expect(staff.decide(L2, id, 'approve')).rejects.toThrow(/Not enough free stock.*Low item.*asked 16, 15 free/);
      expect(await stageOf(id)).toBe('pending_l2');
      expect((await approvalsOf(id)).map((a) => a.level)).toEqual([1]);
      expect((await rows(`SELECT approved_qty FROM material_request_items WHERE request_id = '${id}'`))[0].approved_qty).toBeNull();
    });

    it('two requests competing for the last stock: one is approved, the other told there is not enough', async () => {
      const a = await sent({ items: [{ materialId: FX.low, qty: 10 }] });
      const b = await sent({ items: [{ materialId: FX.low, qty: 10 }] }); // 15 on hand: only one of them fits
      await staff.decide(L1, a, 'approve'); await staff.decide(L1, b, 'approve');
      const out = await Promise.allSettled([staff.decide(L2, a, 'approve'), staff.decide(L2b, b, 'approve')]);
      expect(out.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
      expect(out.filter((o) => o.status === 'rejected').map((o) => String((o as PromiseRejectedResult).reason))).toEqual([expect.stringMatching(/Not enough free stock/)]);
      const held = (await rows<{ held: string }>(`SELECT COALESCE(SUM(i.approved_qty), 0)::text AS held FROM material_request_items i JOIN material_requests r ON r.id = i.request_id WHERE i.item_id = '${FX.low}' AND r.stage = 'approved'`))[0].held;
      expect(Number(held)).toBeLessThanOrEqual(15);
    });

    it('a project with no stock room cannot be approved at level 2', async () => {
      const id = await sent();
      await exec(`UPDATE stock_locations SET project_id = NULL WHERE id = '${FX.loc1}'`);
      await staff.decide(L1, id, 'approve');
      await expect(staff.decide(L2, id, 'approve')).rejects.toThrow(/no stock room/);
      await exec(`UPDATE stock_locations SET project_id = '${FX.pr1}' WHERE id = '${FX.loc1}'`);
    });

    it('one person cannot approve both levels of one round, even when they are on both lists', async () => {
      await admin.addAssignment(FX.staffPlain, { roleKey: 'approver_l2', userId: FX.staffL1 });
      const id = await sent();
      await staff.decide(L1, id, 'approve');
      await expect(staff.decide(L1, id, 'approve')).rejects.toThrow(/someone other than the level 1 approver/);
      expect(await stageOf(id)).toBe('pending_l2');
      await staff.decide(L2, id, 'approve'); // somebody else may
      await exec(`UPDATE material_role_assignments SET is_active = false WHERE role_key = 'approver_l2' AND user_id = '${FX.staffL1}'`);
    });

    it('with nobody given level-2 approval the request waits, and says why — it is not guessed', async () => {
      await exec(`UPDATE material_role_assignments SET is_active = false WHERE role_key = 'approver_l2'`);
      const id = await sent();
      await staff.decide(L1, id, 'approve');
      await expect(staff.decide(L2, id, 'approve')).rejects.toThrow(/Nobody has been given level 2/);
      expect((await staff.get(L1, id)).approvers.level2).toEqual({ tier: 'none', count: 0 });
      await exec(`UPDATE material_role_assignments SET is_active = true WHERE role_key = 'approver_l2'`);
    });
  });

  describe('the old spenders respect what is promised', () => {
    it('stock held by an approved requisition cannot be taken out through the Inventory page, but the rest can', async () => {
      const id = await sent({ items: [{ materialId: FX.low, qty: 10 }] }); // 15 on hand → 5 free once approved
      await staff.decide(L1, id, 'approve'); await staff.decide(L2, id, 'approve');
      const mgr = { userId: FX.staffPlain, role: 'manager' };
      await expect(inventory.post(mgr, { itemId: FX.low, locationId: FX.loc1, type: 'issue', qty: 6 })).rejects.toThrow(/Only 5 free at this location.*promised to approved marketing requisitions/);
      await expect(inventory.post(mgr, { itemId: FX.low, locationId: FX.loc1, type: 'distribution', qty: 6 })).rejects.toBeInstanceOf(BadRequestException);
      await expect(inventory.post(mgr, { itemId: FX.low, locationId: FX.loc1, type: 'issue', qty: 5 })).resolves.toMatchObject({ balanceAfter: 10 });
      // receiving more, or a correction, is never blocked
      await expect(inventory.post(mgr, { itemId: FX.low, locationId: FX.loc1, type: 'receive', qty: 5 })).resolves.toBeDefined();
    });

    it('a request that is cancelled gives its stock back at once, because the hold is derived from the stage', async () => {
      const ok = await sent({ items: [{ materialId: FX.nov, qty: 25 }] });
      await staff.decide(L1, ok, 'approve'); await staff.decide(L2, ok, 'approve');
      expect((await repo.freeAt(FX.loc1, [FX.nov]))[FX.nov]).toBeLessThan(30);
      await portal.cancel(u1, ok);
      expect((await repo.freeAt(FX.loc1, [FX.nov]))[FX.nov]).toBe(30 - Number((await rows<{ n: string }>(`SELECT COALESCE(SUM(approved_qty - issued_qty), 0)::text AS n FROM material_request_items i JOIN material_requests r ON r.id = i.request_id WHERE i.item_id = '${FX.nov}' AND r.stage IN ('approved','preparing','ready','partially_issued')`))[0].n));
    });
  });

  describe('administration', () => {
    it('an agency login can never be made an approver; a duplicate is refused; closing keeps the history', async () => {
      await expect(admin.addAssignment(FX.staffPlain, { roleKey: 'approver_l1', userId: FX.a1u1 })).rejects.toThrow(/agency account/);
      await expect(admin.addAssignment(FX.staffPlain, { roleKey: 'approver_l1', userId: FX.staffL1, agencyId: FX.ag1 })).rejects.toBeInstanceOf(ConflictException);
      await expect(admin.addAssignment(FX.staffPlain, { roleKey: 'finance', userId: 'fx-nobody' })).rejects.toBeInstanceOf(BadRequestException);
      const a = await admin.addAssignment(FX.staffPlain, { roleKey: 'finance', userId: FX.staffFin });
      await admin.closeAssignment(FX.staffPlain, a.id);
      await expect(admin.closeAssignment(FX.staffPlain, a.id)).rejects.toBeInstanceOf(NotFoundException);
      expect((await admin.listAssignments()).map((x) => x.id)).not.toContain(a.id);
      expect((await admin.listAssignments(true)).find((x) => x.id === a.id)).toMatchObject({ isActive: false });
    });

    it('settings are checked, and a request already priced keeps the rate it was saved with', async () => {
      await expect(admin.setSetting(FX.staffPlain, 'vat_rate_default', '150')).rejects.toBeInstanceOf(BadRequestException);
      await expect(admin.setSetting(FX.staffPlain, 'nonsense', '1')).rejects.toBeInstanceOf(BadRequestException);
      const r = (await portal.create(u1, draft({ items: [{ materialId: FX.paid, qty: 1 }] }), key())).request;
      await admin.setSetting(FX.staffPlain, 'vat_rate_default', '10');
      expect((await portal.get(u1, r.id)).money).toMatchObject({ vatRate: '7.00' });
      expect((await portal.create(u1, draft({ items: [{ materialId: FX.paid, qty: 1 }] }), key())).request.money).toMatchObject({ vatRate: '10.00' });
      await admin.setSetting(FX.staffPlain, 'vat_rate_default', '7.00');
    });

    it('an item that agencies can see must be priced if it is paid', async () => {
      await expect(admin.setItem(FX.staffPlain, FX.noprice, { agencyVisible: true })).rejects.toThrow(/needs a price/);
      await expect(admin.setItem(FX.staffPlain, FX.free, { pricingType: 'PAID' })).rejects.toThrow(/needs a price/);
      await expect(admin.setItem(FX.staffPlain, FX.free, { unitPrice: '12.345' })).rejects.toBeInstanceOf(BadRequestException);
      await expect(admin.setItem(FX.staffPlain, 'fx-nope', { agencyVisible: true })).rejects.toBeInstanceOf(NotFoundException);
      await admin.setItem(FX.staffPlain, FX.hidden, { agencyVisible: true });
      expect((await portal.catalogue(u1)).map((i) => i.name)).toContain('Hidden item');
      await admin.setItem(FX.staffPlain, FX.hidden, { agencyVisible: false });
    });

    it('one warehouse per project; it cannot be unlinked while requisitions hold stock in it', async () => {
      await expect(admin.linkWarehouse(FX.staffPlain, FX.loc2, FX.pr1)).rejects.toThrow(/one warehouse per project/);
      await expect(admin.linkWarehouse(FX.staffPlain, 'fx-nope', FX.pr1)).rejects.toBeInstanceOf(NotFoundException);
      await expect(admin.linkWarehouse(FX.staffPlain, FX.loc2, 'fx-nope')).rejects.toBeInstanceOf(BadRequestException);
      const id = await sent({ items: [{ materialId: FX.free, qty: 1 }] });
      await staff.decide(L1, id, 'approve'); await staff.decide(L2, id, 'approve');
      await expect(admin.linkWarehouse(FX.staffPlain, FX.loc1, null)).rejects.toThrow(/holding stock/);
      await admin.linkWarehouse(FX.staffPlain, FX.loc2, FX.pr3);
      await admin.linkWarehouse(FX.staffPlain, FX.loc2, null);
    });
  });
});
