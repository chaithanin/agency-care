import 'reflect-metadata';
import { AppointmentController } from '../../src/appointment/appointment.controller';

/**
 * #all-appointments — the Activity Calendar list endpoint (AppointmentController.list).
 *
 * Updated 2026-09-29 for two deliberate changes since these tests were written:
 *  - #ACAL1 (12 Sep): the Activity Calendar is appointments-only. Site-visit and call/text plans live
 *    in Activity Plan, so list() no longer queries VisitPlan at all.
 *  - Gallery Appointments PR 1: a gallery appointment (meetingMode set) is visible to all staff, so
 *    the non-admin ownership scope also lets those through.
 *
 * The plan filter the list used to apply still exists — buildGuidedPlanWhere, shared with the
 * management PDF export — and keeps its own tests in part 2, so no security coverage is lost:
 * ownership is never replaced by search or seller, Category keys only on workflowTemplate, an
 * appointment-only status never reaches the VisitPlan enum, and dates are Bangkok-safe.
 *
 * These drive the REAL controller with a mocked PrismaService.
 */

function makeDb(opts: { appts?: any[]; apptCount?: number } = {}) {
  const appts = opts.appts ?? [];
  return {
    appointment: {
      count: jest.fn().mockResolvedValue(opts.apptCount ?? appts.length),
      findMany: jest.fn().mockResolvedValue(appts),
    },
    visitPlan: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
  } as any;
}
const make = (db: any) => new AppointmentController(db, {} as any, {} as any, {} as any);
/**
 * Positional, so it drifts silently when a parameter is inserted — and it did. `saleIds` was added
 * between `saleId` and `category` on 2026-10-02, so every `category` case in this file had been
 * passing its category into `saleIds` and leaving `category` undefined ever since. Nothing failed,
 * because #ACAL1 had replaced the two flags that read `category` with the constants `true` and
 * `false`: the constant hid the broken helper. Restoring the flags on 2026-10-26 surfaced it.
 */
const list = (ctrl: AppointmentController, userId: string, role: string, q: any = {}) =>
  (ctrl as any).list(
    userId, role, q.limit, q.offset, q.search, q.status, q.from, q.to, q.agencyId,
    q.saleId, q.saleIds, q.category,
  );

const SELF = 'user-self';
const OTHER = 'user-other';
const OWN = { OR: [{ saleId: SELF }, { closerId: SELF }, { createdById: SELF }, { meetingMode: { not: null } }] };
const appt = (o: any = {}) => ({ id: 'ap-1', apptDate: new Date('2026-08-18T00:00:00.000Z'), agency: { id: 'ag-1', name: 'Agency One', code: 'A1' }, sale: { id: SELF, name: 'Sales Self' }, ...o });
const apptWhere = (db: any) => db.appointment.findMany.mock.calls[0]?.[0]?.where;

describe('#all-appointments — list() (appointments only)', () => {
  // ── Authorization ─────────────────────────────────────────────────────────────
  it('AUTH: admin/manager has NO ownership restriction', async () => {
    const db = makeDb(); await list(make(db), SELF, 'manager');
    expect(apptWhere(db).AND).toBeUndefined();
    expect(apptWhere(db).deletedAt).toBeNull();
  });

  it('AUTH: non-admin sees their own appointments, plus gallery appointments (visible to all staff)', async () => {
    const db = makeDb(); await list(make(db), SELF, 'sales');
    expect(apptWhere(db).AND).toEqual([OWN]);
  });

  it('AUTH: search does NOT overwrite ownership — both survive as separate AND clauses (the security fix)', async () => {
    const db = makeDb(); await list(make(db), SELF, 'sales', { search: 'Rival Agency' });
    const and = apptWhere(db).AND;
    expect(and).toHaveLength(2);
    expect(and[0]).toEqual(OWN); // ownership retained
    // 2026-12-10 (owner: "every seller can only see this customer and agency list"): for a
    // non-manager the agency and customer names match only rows whose customer is theirs — old-form
    // rows, which ownership already holds to their own, and gallery slots they are on. Otherwise a
    // search would find another seller's gallery appointment by its customer's name.
    const [byNo, byIdentity] = and[1].OR;
    expect(byNo).toEqual({ apptNo: { contains: 'Rival Agency', mode: 'insensitive' } });
    expect(byIdentity.AND[0].OR).toEqual(expect.arrayContaining([{ meetingMode: null }, { saleId: SELF }]));
    expect(byIdentity.AND[1].OR).toEqual(expect.arrayContaining([{ agency: { name: { contains: 'Rival Agency', mode: 'insensitive' } } }]));
  });

  it('AUTH: a manager\'s search matches every name, as before', async () => {
    const db = makeDb(); await list(make(db), SELF, 'manager', { search: 'Rival Agency' });
    expect(apptWhere(db).AND[0].OR).toEqual(expect.arrayContaining([{ agency: { name: { contains: 'Rival Agency', mode: 'insensitive' } } }]));
  });

  it('AUTH: a non-admin using the Seller filter for ANOTHER user only ever intersects their own scope', async () => {
    const db = makeDb(); await list(make(db), SELF, 'sales', { saleId: OTHER });
    expect(apptWhere(db).AND).toEqual([OWN, { saleId: OTHER }]);
  });

  // ── Plans are not part of this list any more (#ACAL1) ────────────────────────
  // #ACAL1 (12 Sep) narrowed this list to appointments and these tests pinned that. The owner
  // reversed it on 26 Oct: the Activity Calendar was empty on every tab, because the work this
  // company records lives in visit plans and office visits, not in the Appointment table. The
  // assertions now pin the restored behaviour — and the two flags that drive it, which #ACAL1 had
  // replaced with the constants `true` and `false`.
  it.each([
    ['no category', {}],
    ['Visit Agency', { category: 'routine_visit' }],
    ['Call/Text', { category: 'call_appointment' }],
  ])('plans ARE queried — %s', async (_label, q) => {
    const db = makeDb(); await list(make(db), SELF, 'manager', q);
    expect(db.visitPlan.findMany).toHaveBeenCalled();
    expect(db.visitPlan.count).toHaveBeenCalled();
  });

  it('an appointment-only status queries NO plan — no VisitPlan status can match it', async () => {
    // `planStatusValid` is false here, which is the whole reason that flag exists
    const db = makeDb(); await list(make(db), SELF, 'manager', { status: 'no_show' });
    expect(db.visitPlan.findMany).not.toHaveBeenCalled();
  });

  it('a guided Category queries NO appointment — that Category means workflow rows only', async () => {
    const db = makeDb({ appts: [appt()] });
    const res: any = await list(make(db), SELF, 'manager', { category: 'routine_visit' });
    expect(db.appointment.findMany).not.toHaveBeenCalled();
    expect(res.items).toHaveLength(0);
  });

  it('rows are marked as appointments, with no workflow template', async () => {
    const db = makeDb({ appts: [appt()] });
    const res: any = await list(make(db), SELF, 'manager');
    expect(res.items[0]).toMatchObject({ id: 'ap-1', sourceType: 'appointment', workflowTemplate: null });
  });

  // ── Filters ───────────────────────────────────────────────────────────────────
  it('STATUS: applied to appointments as given (Appointment.status is free text)', async () => {
    const db = makeDb(); await list(make(db), SELF, 'manager', { status: 'completed' });
    expect(apptWhere(db).status).toBe('completed');
  });

  it('DATE: from/to become inclusive BKK-day UTC bounds on apptDate', async () => {
    const db = makeDb(); await list(make(db), SELF, 'manager', { from: '2026-08-19', to: '2026-08-19' });
    expect(apptWhere(db).apptDate.gte).toEqual(new Date('2026-08-19T00:00:00.000Z'));
    expect(apptWhere(db).apptDate.lte).toEqual(new Date('2026-08-19T23:59:59.999Z'));
  });

  it('agencyId applies', async () => {
    const db = makeDb(); await list(make(db), SELF, 'manager', { agencyId: 'ag-9' });
    expect(apptWhere(db).agencyId).toBe('ag-9');
  });

  // ── Pagination + accurate total ───────────────────────────────────────────────
  it('PAGINATION: total is the appointment count (accurate beyond the old 500 cap)', async () => {
    const db = makeDb({ apptCount: 560 });
    const res: any = await list(make(db), SELF, 'manager');
    expect(res.total).toBe(560);
  });

  it('PAGINATION: fetched with take = offset+limit (page-bounded, no silent 500 cap)', async () => {
    const db = makeDb(); await list(make(db), SELF, 'manager', { offset: '600', limit: '50' });
    expect(db.appointment.findMany.mock.calls[0][0].take).toBe(650);
  });

  it('PAGINATION: a later page returns the correct slice, newest first', async () => {
    const appts = [
      appt({ id: 'a1', apptDate: new Date('2026-08-20') }),
      appt({ id: 'a2', apptDate: new Date('2026-08-19') }),
      appt({ id: 'a3', apptDate: new Date('2026-08-18') }),
    ];
    const db = makeDb({ appts, apptCount: 3 });
    const res: any = await list(make(db), SELF, 'manager', { offset: '1', limit: '1' });
    expect(res.total).toBe(3);
    expect(res.items.map((r: any) => r.id)).toEqual(['a2']);
  });

  it('limit is capped at 200', async () => {
    const db = makeDb(); await list(make(db), SELF, 'manager', { limit: '9999' });
    expect(db.appointment.findMany.mock.calls[0][0].take).toBe(200);
  });
});

// ── Part 2: the plan filter still used by the management PDF export ─────────────
describe('#all-appointments — buildGuidedPlanWhere (shared with the report export)', () => {
  const build = (userId: string, isAdmin: boolean, o: any = {}) =>
    (make(makeDb()) as any).buildGuidedPlanWhere(userId, isAdmin, o) as { where: any; planStatusValid: boolean };

  it('AUTH: admin has no ownership clause; a non-admin is scoped to their own plans', () => {
    expect(build(SELF, true).where.AND).toBeUndefined();
    expect(build(SELF, false).where.AND).toEqual([{ employee: { userId: SELF } }]);
  });

  it('AUTH: a Seller filter for another user only intersects the ownership scope', () => {
    expect(build(SELF, false, { saleId: OTHER }).where.AND).toEqual([{ employee: { userId: SELF } }, { employee: { userId: OTHER } }]);
  });

  it('AUTH: search is its own AND clause and never replaces ownership', () => {
    const and = build(SELF, false, { search: 'Rival' }).where.AND;
    expect(and).toEqual([{ employee: { userId: SELF } }, { agency: { name: { contains: 'Rival', mode: 'insensitive' } } }]);
  });

  it('CATEGORY keys ONLY on workflowTemplate — never actionType', () => {
    const w = build(SELF, true, { workflowTemplate: 'routine_visit' }).where;
    expect(w.workflowTemplate).toBe('routine_visit');
    expect(w.actionType).toBeUndefined();
    expect(build(SELF, true, { workflowTemplate: { in: ['routine_visit', 'call_appointment'] } }).where.workflowTemplate)
      .toEqual({ in: ['routine_visit', 'call_appointment'] });
  });

  it('STATUS: a valid VisitStatus is applied; an appointment-only status is not (no enum error)', () => {
    const ok = build(SELF, true, { status: 'done' });
    expect(ok.where.status).toBe('done');
    expect(ok.planStatusValid).toBe(true);
    const appointmentOnly = build(SELF, true, { status: 'no_show' });
    expect(appointmentOnly.where.status).toBeUndefined();
    expect(appointmentOnly.planStatusValid).toBe(false);
  });

  it('DATE + agency combine on the plan query', () => {
    const w = build(SELF, true, {
      agencyId: 'ag-9', fromBound: new Date('2026-08-01T00:00:00.000Z'), toBound: new Date('2026-08-31T23:59:59.999Z'),
    }).where;
    expect(w.agencyId).toBe('ag-9');
    expect(w.planDate).toEqual({ gte: new Date('2026-08-01T00:00:00.000Z'), lte: new Date('2026-08-31T23:59:59.999Z') });
  });
});
