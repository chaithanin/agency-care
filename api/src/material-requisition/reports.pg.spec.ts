import 'reflect-metadata';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Workbook } from 'exceljs';
import { FX, PG_URL, resetAndSeed, teardown } from './pg-fixture';
import { RequisitionAdminService } from './admin.service';
import { PaymentsService } from './payments.service';
import { PortalActor, PortalService } from './portal.service';
import { RequisitionReportService } from './reports.service';
import { RequisitionRepo } from './requisition.repo';
import { StaffActor, StaffRequisitionService } from './staff.service';

/** The reports, against a REAL PostgreSQL. Skipped unless MATERIALS_PG_URL is set (see pg-fixture.ts); `--runInBand`. */
const d = PG_URL ? describe : describe.skip;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { PrismaService } = PG_URL ? require('../prisma/prisma.service') : ({} as { PrismaService: new () => any });

d('reports on PostgreSQL', () => {
  const db = PG_URL ? new PrismaService() : (null as any);
  const repo = new RequisitionRepo(db);
  const staff = new StaffRequisitionService(repo, { createInAppFor: async () => undefined } as never);
  const portal = new PortalService(repo, staff);
  const admin = new RequisitionAdminService(repo);
  const pay = new PaymentsService(repo, staff);
  const reports = new RequisitionReportService(repo, staff);
  const rows = <T = Record<string, any>>(sql: string): Promise<T[]> => db.$queryRawUnsafe(sql);
  const exec = (sql: string) => db.$executeRawUnsafe(sql);

  const who = (userId: string, role = 'staff'): StaffActor => ({ userId, name: `Staff ${userId}`, role });
  const L1 = who(FX.staffL1); const L2 = who(FX.staffL2); const FIN = who(FX.staffFin); const PLAIN = who(FX.staffPlain); const MGR = who(FX.staffWh, 'manager');
  let u1: PortalActor; let n = 0;
  const key = () => `k-${Date.now()}-${++n}-abcdefgh`;
  const today = new Date().toISOString().slice(0, 10);

  const read = async (bytes: Buffer, sheet: string) => {
    const wb = new Workbook();
    await wb.xlsx.load(bytes as never);
    const ws = wb.getWorksheet(sheet)!;
    const out: unknown[][] = [];
    ws.eachRow((r) => out.push((r.values as unknown[]).slice(1)));
    return out;
  };

  beforeAll(async () => {
    await resetAndSeed(db);
    u1 = await portal.actor(FX.a1u1);
    await admin.addAssignment(FX.staffPlain, { roleKey: 'approver_l1', userId: FX.staffL1, agencyId: FX.ag1 });
    await admin.addAssignment(FX.staffPlain, { roleKey: 'approver_l2', userId: FX.staffL2 });
    await admin.addAssignment(FX.staffPlain, { roleKey: 'finance', userId: FX.staffFin });
    // three requests: one waiting at level 1, one approved and part-paid, one free and rejected
    const waiting = (await portal.create(u1, { projectCode: 'FXONE', fulfilmentMethod: 'PICKUP', items: [{ materialId: FX.paid, qty: 1 }] }, key())).request;
    await portal.submit(u1, waiting.id);
    const paid = (await portal.create(u1, { projectCode: 'FXONE', fulfilmentMethod: 'PICKUP', items: [{ materialId: FX.paid, qty: 2 }] }, key())).request;
    await portal.submit(u1, paid.id); await staff.decide(L1, paid.id, 'approve'); await staff.decide(L2, paid.id, 'approve');
    await pay.record(FIN, paid.id, { kind: 'payment', amount: 500, method: 'transfer', reference: '=HYPERLINK("http://evil","x")' }, key());
    const free = (await portal.create(u1, { projectCode: 'FXONE', fulfilmentMethod: 'PICKUP', items: [{ materialId: FX.free, qty: 5 }] }, key())).request;
    await portal.submit(u1, free.id); await staff.decide(L1, free.id, 'reject', { note: 'No' });
  });
  afterAll(async () => { await teardown(db); await db.$disconnect(); });

  it('only management and Finance may read the reports', async () => {
    for (const w of [PLAIN, L1, L2]) {
      await expect(reports.summary(w)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(reports.workbook(w, 'requests')).rejects.toBeInstanceOf(ForbiddenException);
    }
    await expect(reports.summary(FIN)).resolves.toBeTruthy();
    await expect(reports.summary(MGR)).resolves.toBeTruthy();
  });

  it('the summary counts what the tables hold, and the money is the database\'s own sum', async () => {
    const s = await reports.summary(MGR, today, today);
    const byStage = Object.fromEntries((await rows<{ stage: string; n: number }>(`SELECT stage, count(*)::int AS n FROM material_requests WHERE flow_version = 2 GROUP BY stage`)).map((r) => [r.stage, r.n]));
    expect(s.byStage).toEqual(byStage);
    expect(s.total).toBe(Object.values(byStage).reduce((a, b) => a + b, 0));
    const paid = (await rows<{ s: string }>(`SELECT COALESCE(SUM(amount),0)::text AS s FROM material_request_payments`))[0].s;
    expect(s.money?.paid).toBe(paid);
    expect(s.money?.paid).toBe('500.00');
    expect(s.money?.partial).toBe(1);
    expect(s.open.find((o) => o.stage === 'pending_l1')?.count).toBe(1);
    expect(s.topItems.length).toBeGreaterThan(0);
  });

  it('a period with nothing in it is zeros, not an error', async () => {
    const s = await reports.summary(MGR, '2020-01-01', '2020-01-31');
    expect(s.total).toBe(0);
    expect(s.byStage).toEqual({});
  });

  it('refuses a bad or over-long period and an unknown report', async () => {
    await expect(reports.summary(MGR, '2026-13-01', today)).rejects.toBeInstanceOf(BadRequestException);
    await expect(reports.summary(MGR, '2024-01-01', today)).rejects.toBeInstanceOf(BadRequestException);
    await expect(reports.workbook(MGR, 'everything')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('the requests sheet has one row per request and the money as numbers', async () => {
    const { bytes, fileName } = await reports.workbook(MGR, 'requests', today, today);
    expect(fileName).toBe(`requisitions-requests-${today}-to-${today}.xlsx`);
    const sheet = await read(bytes, 'requests');
    expect(sheet[0][0]).toBe('Request no');
    expect(sheet.length - 1).toBe(Number((await rows<{ n: number }>(`SELECT count(*)::int AS n FROM material_requests WHERE flow_version = 2`))[0].n));
    const paidRow = sheet.find((r) => r[8] === 2140);
    expect(paidRow).toBeTruthy();
    expect(paidRow![9]).toBe(500);
    expect(paidRow![10]).toBe('PARTIAL');
  });

  it('text an agency or a payer typed can never run as a formula', async () => {
    await exec(`UPDATE agencies SET name = '=HYPERLINK("http://evil","click")' WHERE id = '${FX.ag1}'`);
    const check = async (kind: string, col: number) => {
      const sheet = await read((await reports.workbook(FIN, kind, today, today)).bytes, kind);
      const cells = sheet.slice(1).map((r) => r[col]);
      for (const c of cells) { expect(typeof c).toBe('string'); }
      return cells as string[];
    };
    for (const c of await check('requests', 1)) expect(c.startsWith("'=")).toBe(true);
    for (const c of await check('lines', 1)) expect(c.startsWith("'=")).toBe(true);
    const refs = await check('payments', 6);
    expect(refs).toEqual(["'=HYPERLINK(\"http://evil\",\"x\")"]);
    // and no cell anywhere is stored as a formula
    const wb = new Workbook(); await wb.xlsx.load((await reports.workbook(FIN, 'payments', today, today)).bytes as never);
    wb.getWorksheet('payments')!.eachRow((r) => r.eachCell((c) => expect(c.formula).toBeUndefined()));
  });

  it('the lines, payments and hand-overs sheets read the same tables', async () => {
    const lines = await read((await reports.workbook(MGR, 'lines', today, today)).bytes, 'lines');
    expect(lines.length - 1).toBe(Number((await rows<{ n: number }>(`SELECT count(*)::int AS n FROM material_request_items i JOIN material_requests r ON r.id = i.request_id WHERE r.flow_version = 2`))[0].n));
    const pays = await read((await reports.workbook(MGR, 'payments', today, today)).bytes, 'payments');
    expect(pays.length).toBe(2);
    expect(pays[1][4]).toBe(500);
    const hand = await read((await reports.workbook(MGR, 'handovers', today, today)).bytes, 'handovers');
    expect(hand.length).toBe(1); // header only: nothing handed over yet
    // hand one over: the sheet names the item, not its id
    const row = (await rows<{ id: string }>(`SELECT id FROM material_requests WHERE request_no = (SELECT request_no FROM material_requests WHERE stage = 'approved' AND flow_version = 2 LIMIT 1)`))[0];
    await exec(`INSERT INTO material_request_issues (id, request_id, location_id, lines, idempotency_key, issued_by_id, issued_by_name) VALUES ('fx-iss-1', '${row.id}', '${FX.loc1}', '[{"materialId":"${FX.paid}","qty":1}]'::jsonb, 'fx-key-12345678', '${FX.staffWh}', 'Staff wh')`);
    const after = await read((await reports.workbook(MGR, 'handovers', today, today)).bytes, 'handovers');
    expect(after[1][3]).toBe('Paid banner x 1');
  });
});
