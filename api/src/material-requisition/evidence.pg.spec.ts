import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { FX, PG_URL, resetAndSeed, teardown } from './pg-fixture';
import { RequisitionAdminService } from './admin.service';
import { FulfilmentService } from './fulfilment.service';
import { PortalActor, PortalService } from './portal.service';
import { RequisitionRepo } from './requisition.repo';
import { StaffActor, StaffRequisitionService } from './staff.service';
import { InventoryService } from '../inventory/inventory.service';

/**
 * Proof of hand-over, against a REAL PostgreSQL. Skipped unless MATERIALS_PG_URL is set (see pg-fixture.ts); run with
 * `?connection_limit=1` and again with `?connection_limit=10`, `--runInBand`.
 */
const d = PG_URL ? describe : describe.skip;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { PrismaService } = PG_URL ? require('../prisma/prisma.service') : ({} as { PrismaService: new () => any });

d('proof of hand-over on PostgreSQL', () => {
  const db = PG_URL ? new PrismaService() : (null as any);
  const repo = new RequisitionRepo(db);
  const staff = new StaffRequisitionService(repo, { createInAppFor: async () => undefined } as never);
  const portal = new PortalService(repo, staff);
  const admin = new RequisitionAdminService(repo);
  const inventory = new InventoryService(db, { emit: async () => undefined, managerUserIds: async () => [] } as never);
  const stored: { path: string; name: string }[] = [];
  const storage = { savePrivate: async (f: { originalname: string }, prefix: string) => { const path = `${prefix}/fx-${stored.length}-${f.originalname}`; stored.push({ path, name: f.originalname }); return { path }; } };
  const fulfil = new FulfilmentService(repo, staff, inventory, storage as never);
  const rows = <T = Record<string, any>>(sql: string): Promise<T[]> => db.$queryRawUnsafe(sql);
  const exec = (sql: string) => db.$executeRawUnsafe(sql);

  const who = (userId: string, role = 'staff'): StaffActor => ({ userId, name: `Staff ${userId}`, role });
  const L1 = who(FX.staffL1); const L2 = who(FX.staffL2); const WH = who(FX.staffWh, 'manager');
  let u1: PortalActor; let n = 0;
  const key = () => `k-${Date.now()}-${++n}-abcdefgh`;
  const file = (name = 'note.jpg', mimetype = 'image/jpeg', size = 1234) => ({ buffer: Buffer.from('x'), originalname: name, mimetype, size });
  /** A Free request for `qty` leaflets, approved by both levels. */
  const approved = async (qty = 4) => {
    const r = (await portal.create(u1, { projectCode: 'FXONE', fulfilmentMethod: 'PICKUP', items: [{ materialId: FX.free, qty }] }, key())).request;
    await portal.submit(u1, r.id);
    await staff.decide(L1, r.id, 'approve'); await staff.decide(L2, r.id, 'approve');
    return r.id;
  };
  const issued = async (id: string) => (await rows<{ q: number }>(`SELECT issued_qty AS q FROM material_request_items WHERE request_id = '${id}'`))[0].q;
  const fileRows = (id: string) => rows<Record<string, any>>(`SELECT f.path, f.file_name, f.uploaded_by_id, d.id AS dist FROM stock_distribution_files f JOIN stock_distributions d ON d.id = f.distribution_id WHERE d.request_id = '${id}' ORDER BY f.created_at, f.id`);

  beforeAll(async () => {
    await resetAndSeed(db);
    u1 = await portal.actor(FX.a1u1);
    await admin.addAssignment(FX.staffPlain, { roleKey: 'approver_l1', userId: FX.staffL1, agencyId: FX.ag1 });
    await admin.addAssignment(FX.staffPlain, { roleKey: 'approver_l2', userId: FX.staffL2 });
  });
  afterAll(async () => { await teardown(db); await db.$disconnect(); });
  beforeEach(async () => {
    stored.length = 0;
    await exec(`UPDATE material_requests SET stage = 'cancelled' WHERE flow_version = 2 AND stage IN ('approved','preparing','ready','partially_issued')`);
    await exec(`UPDATE stock_balances SET qty = CASE item_id WHEN '${FX.free}' THEN 100 ELSE qty END WHERE item_id LIKE 'fx-%'`);
    await exec(`DELETE FROM material_settings WHERE key IN ('require_handover_evidence', 'separate_duties')`); // the defaults: proof required
  });

  it('by default a hand-over with no file is refused, and nothing moves', async () => {
    const id = await approved();
    await expect(fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 2 }] }, key())).rejects.toBeInstanceOf(BadRequestException);
    expect(await issued(id)).toBe(0);
    expect(await rows(`SELECT id FROM material_request_issues WHERE request_id = '${id}'`)).toEqual([]);
    expect(await rows(`SELECT id FROM stock_distributions WHERE request_id = '${id}'`)).toEqual([]);
  });

  it('with a file it goes through and the file is kept against the log row, by the one who handed over', async () => {
    const id = await approved();
    const out = await fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 2 }] }, key(), [file('signed.jpg')]);
    expect(out.replay).toBe(false);
    expect(await issued(id)).toBe(2);
    const f = await fileRows(id);
    expect(f).toHaveLength(1);
    expect(f[0].file_name).toBe('signed.jpg');
    expect(f[0].path).toMatch(/^distribution-evidence\//); // the Distribution log's own private bucket
    expect(f[0].uploaded_by_id).toBe(FX.staffWh);
  });

  it('every log row of one hand-over carries the proof, and the request lists each file once', async () => {
    const id = (await (async () => {
      const r = (await portal.create(u1, { projectCode: 'FXONE', fulfilmentMethod: 'PICKUP', items: [{ materialId: FX.free, qty: 3 }, { materialId: FX.max, qty: 2 }] }, key())).request;
      await portal.submit(u1, r.id); await staff.decide(L1, r.id, 'approve'); await staff.decide(L2, r.id, 'approve');
      return r.id;
    })());
    await fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 3 }, { materialId: FX.max, qty: 2 }] }, key(), [file('a.jpg'), file('b.pdf', 'application/pdf')]);
    expect(await fileRows(id)).toHaveLength(4); // 2 log rows × 2 files
    const view = await staff.get(WH, id);
    expect(view.handovers).toHaveLength(1);
    expect(view.evidenceRequired).toBe(true);
    expect(view.handovers[0].evidence.map((e: { name: string }) => e.name).sort()).toEqual(['a.jpg', 'b.pdf']);
  });

  it('the same key again returns the first hand-over and stores nothing more', async () => {
    const id = await approved();
    const k = key();
    await fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 2 }] }, k, [file('one.jpg')]);
    const before = stored.length;
    const again = await fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 2 }] }, k, [file('one.jpg')]);
    expect(again.replay).toBe(true);
    expect(stored.length).toBe(before);
    expect(await fileRows(id)).toHaveLength(1);
    expect(await issued(id)).toBe(2);
  });

  it('a form body (lines as JSON text) works the same as JSON', async () => {
    const id = await approved();
    await fulfil.issue(WH, id, { lines: JSON.stringify([{ materialId: FX.free, qty: 1 }]), note: 'form' }, key(), [file()]);
    expect(await issued(id)).toBe(1);
    await expect(fulfil.issue(WH, id, { lines: '{not json' }, key(), [file()])).rejects.toBeInstanceOf(BadRequestException);
  });

  it('only photos and PDFs, a bounded number, none empty or huge', async () => {
    const id = await approved();
    const body = { lines: [{ materialId: FX.free, qty: 1 }] };
    await expect(fulfil.issue(WH, id, body, key(), [file('x.exe', 'application/x-msdownload')])).rejects.toBeInstanceOf(BadRequestException);
    await expect(fulfil.issue(WH, id, body, key(), [file('x.jpg', 'image/jpeg', 0)])).rejects.toBeInstanceOf(BadRequestException);
    await expect(fulfil.issue(WH, id, body, key(), [file('x.jpg', 'image/jpeg', 21 * 1024 * 1024)])).rejects.toBeInstanceOf(BadRequestException);
    await expect(fulfil.issue(WH, id, body, key(), Array.from({ length: 11 }, (_, i) => file(`f${i}.jpg`)))).rejects.toBeInstanceOf(BadRequestException);
    expect(stored).toEqual([]); // refused before anything was stored
    expect(await issued(id)).toBe(0);
  });

  it('an administrator can switch the rule off; files given anyway are still kept', async () => {
    await exec(`INSERT INTO material_settings (key, value) VALUES ('require_handover_evidence', 'false') ON CONFLICT (key) DO UPDATE SET value = 'false'`);
    const id = await approved();
    await fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 1 }] }, key());
    expect(await issued(id)).toBe(1);
    expect(await fileRows(id)).toEqual([]);
    expect((await staff.get(WH, id)).evidenceRequired).toBe(false);
    await fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 1 }] }, key(), [file('late.jpg')]);
    expect(await fileRows(id)).toHaveLength(1);
  });

  it('a refused hand-over (more than approved) leaves no file against any row', async () => {
    const id = await approved(2);
    await expect(fulfil.issue(WH, id, { lines: [{ materialId: FX.free, qty: 3 }] }, key(), [file()])).rejects.toBeInstanceOf(BadRequestException);
    expect(await fileRows(id)).toEqual([]);
    expect(await issued(id)).toBe(0);
  });

  it('the setting can be changed through the administrators\' own call', async () => {
    await admin.setSetting(FX.staffWh, 'require_handover_evidence', 'false');
    expect((await rows(`SELECT value FROM material_settings WHERE key = 'require_handover_evidence'`))[0].value).toBe('false');
    await expect(admin.setSetting(FX.staffWh, 'require_handover_evidence', 'maybe')).rejects.toBeInstanceOf(BadRequestException);
  });
});
