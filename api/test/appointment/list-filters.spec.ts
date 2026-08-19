import 'reflect-metadata';
import { AppointmentController } from '../../src/appointment/appointment.controller';

/**
 * #all-appointments (Phase 1) — the "All Appointments" list endpoint (AppointmentController.list) must:
 *  - actually apply the Seller (saleId) and Category filters (previously silently dropped);
 *  - key Category on VisitPlan.workflowTemplate (routine_visit → Visit Agency, call_appointment →
 *    Call/Text), never actionType/meetingType, and suppress plain Appointment rows for a guided Category;
 *  - compose ownership AND seller AND search as SEPARATE AND clauses so search/seller can never replace
 *    the non-admin ownership scope (security);
 *  - reconcile Appointment.status (free String) vs VisitPlan.status (VisitStatus enum) — an
 *    Appointment-only status must not throw / silently drop all plan rows;
 *  - use Bangkok-safe inclusive date bounds;
 *  - paginate with an accurate total (count-based), no silent 500/model cap.
 *
 * These drive the REAL controller with a mocked PrismaService; only `db` is used by list().
 */

function makeDb(opts: { appts?: any[]; plans?: any[]; apptCount?: number; planCount?: number } = {}) {
  const appts = opts.appts ?? [];
  const plans = opts.plans ?? [];
  return {
    appointment: {
      count: jest.fn().mockResolvedValue(opts.apptCount ?? appts.length),
      findMany: jest.fn().mockResolvedValue(appts),
    },
    visitPlan: {
      count: jest.fn().mockResolvedValue(opts.planCount ?? plans.length),
      findMany: jest.fn().mockResolvedValue(plans),
    },
  } as any;
}
const make = (db: any) => new AppointmentController(db, {} as any, {} as any, {} as any);
const list = (ctrl: AppointmentController, userId: string, role: string, q: any = {}) =>
  (ctrl as any).list(userId, role, q.limit, q.offset, q.search, q.status, q.from, q.to, q.agencyId, q.saleId, q.category);

const SELF = 'user-self';
const OTHER = 'user-other';
const plan = (o: any = {}) => ({
  id: 'vp-1', planDate: new Date('2026-08-19T00:00:00.000Z'), actionType: 'visit', workflowTemplate: 'routine_visit',
  status: 'pending', note: null, requestDetails: null,
  agency: { id: 'ag-1', name: 'Agency One', code: 'A1' },
  employee: { id: 'emp-1', name: 'Emp', user: { id: SELF, name: 'Sales Self' } }, ...o,
});
const appt = (o: any = {}) => ({ id: 'ap-1', apptDate: new Date('2026-08-18T00:00:00.000Z'), agency: { id: 'ag-1', name: 'Agency One', code: 'A1' }, sale: { id: SELF, name: 'Sales Self' }, ...o });

// helper to read the where a query was called with (undefined if the query was suppressed/not called)
const apptWhere = (db: any) => db.appointment.findMany.mock.calls[0]?.[0]?.where;
const planWhere = (db: any) => db.visitPlan.findMany.mock.calls[0]?.[0]?.where;

describe('#all-appointments — AppointmentController.list filters', () => {
  // ── Authorization ─────────────────────────────────────────────────────────────
  it('AUTH: admin/manager has NO ownership restriction on either source', async () => {
    const db = makeDb(); await list(make(db), SELF, 'manager');
    expect(apptWhere(db).AND).toBeUndefined();
    expect(planWhere(db).AND).toBeUndefined();
  });

  it('AUTH: non-admin is scoped by ownership on both sources', async () => {
    const db = makeDb(); await list(make(db), SELF, 'sales');
    expect(apptWhere(db).AND).toEqual([{ OR: [{ saleId: SELF }, { closerId: SELF }, { createdById: SELF }] }]);
    expect(planWhere(db).AND).toEqual([{ employee: { userId: SELF } }]);
  });

  it('AUTH: search does NOT overwrite ownership — both survive as separate AND clauses (the security fix)', async () => {
    const db = makeDb(); await list(make(db), SELF, 'sales', { search: 'Rival Agency' });
    const and = apptWhere(db).AND;
    expect(and).toHaveLength(2);
    expect(and[0]).toEqual({ OR: [{ saleId: SELF }, { closerId: SELF }, { createdById: SELF }] }); // ownership retained
    expect(and[1].OR).toEqual(expect.arrayContaining([{ agency: { name: { contains: 'Rival Agency', mode: 'insensitive' } } }]));
  });

  it('AUTH: a non-admin using the Seller filter for ANOTHER user only ever intersects their own scope', async () => {
    const db = makeDb(); await list(make(db), SELF, 'sales', { saleId: OTHER });
    // appointments: ownership OR AND {saleId: OTHER} → empty intersection
    expect(apptWhere(db).AND).toEqual([
      { OR: [{ saleId: SELF }, { closerId: SELF }, { createdById: SELF }] },
      { saleId: OTHER },
    ]);
    // plans: employee.userId must equal SELF AND OTHER → empty intersection
    expect(planWhere(db).AND).toEqual([{ employee: { userId: SELF } }, { employee: { userId: OTHER } }]);
  });

  // ── Category (workflow family) ────────────────────────────────────────────────
  it('CATEGORY Visit Agency → plans filtered to routine_visit; Appointment rows suppressed', async () => {
    const db = makeDb(); await list(make(db), SELF, 'manager', { category: 'routine_visit' });
    expect(planWhere(db).workflowTemplate).toBe('routine_visit');
    expect(db.appointment.findMany).not.toHaveBeenCalled();
    expect(db.appointment.count).not.toHaveBeenCalled();
  });

  it('CATEGORY Call/Text → plans filtered to call_appointment; Appointment rows suppressed', async () => {
    const db = makeDb(); await list(make(db), SELF, 'manager', { category: 'call_appointment' });
    expect(planWhere(db).workflowTemplate).toBe('call_appointment');
    expect(db.appointment.findMany).not.toHaveBeenCalled();
  });

  it('CATEGORY All → both sources queried; no workflowTemplate restriction', async () => {
    const db = makeDb(); await list(make(db), SELF, 'manager', { category: '' });
    expect(db.appointment.findMany).toHaveBeenCalled();
    expect(planWhere(db).workflowTemplate).toBeUndefined();
  });

  it('CATEGORY keys ONLY on workflowTemplate — never actionType (stale actionType cannot change family)', async () => {
    const db = makeDb(); await list(make(db), SELF, 'manager', { category: 'routine_visit' });
    expect(planWhere(db).workflowTemplate).toBe('routine_visit');
    expect(planWhere(db).actionType).toBeUndefined();
  });

  it('CATEGORY: a completed Call/Text plan with a stale actionType is returned as call_appointment (workflowTemplate authoritative)', async () => {
    const db = makeDb({ plans: [plan({ id: 'vp-ct', actionType: 'visit', workflowTemplate: 'call_appointment', status: 'done' })] });
    const res: any = await list(make(db), SELF, 'manager', { category: 'call_appointment' });
    expect(res.items[0].workflowTemplate).toBe('call_appointment');
    expect(res.items[0].sourceType).toBe('site_visit');
  });

  // ── Status reconciliation ─────────────────────────────────────────────────────
  it('STATUS: a valid VisitStatus (done) is applied to both appointment and plan queries', async () => {
    const db = makeDb(); await list(make(db), SELF, 'manager', { status: 'done' });
    expect(apptWhere(db).status).toBe('done');
    expect(planWhere(db).status).toBe('done');
  });

  it('STATUS: an Appointment-only status (completed) filters appointments but NEVER touches/drops the plan query', async () => {
    const db = makeDb(); await list(make(db), SELF, 'manager', { status: 'completed' });
    expect(apptWhere(db).status).toBe('completed');
    expect(db.visitPlan.findMany).not.toHaveBeenCalled(); // no enum throw / silent all-plans drop
    expect(db.visitPlan.count).not.toHaveBeenCalled();
  });

  it('STATUS: no_show (appointment-only) likewise suppresses the plan side cleanly', async () => {
    const db = makeDb(); await list(make(db), SELF, 'manager', { status: 'no_show' });
    expect(db.visitPlan.findMany).not.toHaveBeenCalled();
  });

  // ── Date (BKK-safe inclusive bounds) ─────────────────────────────────────────
  it('DATE: from/to become inclusive BKK-day UTC bounds on apptDate and planDate', async () => {
    const db = makeDb(); await list(make(db), SELF, 'manager', { from: '2026-08-19', to: '2026-08-19' });
    expect(apptWhere(db).apptDate.gte).toEqual(new Date('2026-08-19T00:00:00.000Z'));
    expect(apptWhere(db).apptDate.lte).toEqual(new Date('2026-08-19T23:59:59.999Z'));
    expect(planWhere(db).planDate.gte).toEqual(new Date('2026-08-19T00:00:00.000Z'));
    expect(planWhere(db).planDate.lte).toEqual(new Date('2026-08-19T23:59:59.999Z'));
  });

  // ── Agency + combinations ─────────────────────────────────────────────────────
  it('agencyId applies to both sources; category + date + agency combine on the plan query', async () => {
    const db = makeDb(); await list(make(db), SELF, 'manager', { category: 'routine_visit', agencyId: 'ag-9', from: '2026-08-01', to: '2026-08-31' });
    const pw = planWhere(db);
    expect(pw.agencyId).toBe('ag-9');
    expect(pw.workflowTemplate).toBe('routine_visit');
    expect(pw.planDate.gte).toEqual(new Date('2026-08-01T00:00:00.000Z'));
  });

  // ── Pagination + accurate total ───────────────────────────────────────────────
  it('PAGINATION: total is the sum of source counts (accurate beyond the old 500/model cap)', async () => {
    const db = makeDb({ apptCount: 300, planCount: 260 });
    const res: any = await list(make(db), SELF, 'manager');
    expect(res.total).toBe(560);
  });

  it('PAGINATION: each source is fetched with take = offset+limit (page-bounded, no silent 500 cap)', async () => {
    const db = makeDb(); await list(make(db), SELF, 'manager', { offset: '600', limit: '50' });
    expect(db.appointment.findMany.mock.calls[0][0].take).toBe(650); // reaches rows beyond 500
    expect(db.visitPlan.findMany.mock.calls[0][0].take).toBe(650);
  });

  it('PAGINATION: a later page returns the correct merged slice', async () => {
    const appts = [
      appt({ id: 'a1', apptDate: new Date('2026-08-20') }),
      appt({ id: 'a2', apptDate: new Date('2026-08-19') }),
      appt({ id: 'a3', apptDate: new Date('2026-08-18') }),
    ];
    const db = makeDb({ appts, apptCount: 3 });
    const res: any = await list(make(db), SELF, 'manager', { offset: '1', limit: '1' });
    expect(res.total).toBe(3);
    expect(res.items).toHaveLength(1);
    expect(res.items[0].id).toBe('a2'); // rank 1 in newest-first order
  });

  it('MERGE: appointment + plan rows are unioned newest-first; plan rows carry workflowTemplate, appts get null', async () => {
    const db = makeDb({
      appts: [appt({ id: 'a-new', apptDate: new Date('2026-08-25') })],
      plans: [plan({ id: 'p-old', planDate: new Date('2026-08-10'), workflowTemplate: 'call_appointment' })],
    });
    const res: any = await list(make(db), SELF, 'manager');
    expect(res.items.map((r: any) => r.id)).toEqual(['a-new', 'p-old']); // desc by date
    expect(res.items[0].workflowTemplate).toBeNull();           // appointment row
    expect(res.items[1].workflowTemplate).toBe('call_appointment'); // plan row
  });

  it('limit is capped at 200', async () => {
    const db = makeDb(); await list(make(db), SELF, 'manager', { limit: '9999' });
    expect(db.appointment.findMany.mock.calls[0][0].take).toBe(200);
  });
});
