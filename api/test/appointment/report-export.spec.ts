import 'reflect-metadata';
import { AppointmentController } from '../../src/appointment/appointment.controller';
import { REPORT_ONLY_KEYS } from '../../src/common/report-types';

/**
 * #all-appointments-report (Phase 2) — the management report-export endpoint (reportExport) must:
 *  - reuse the SAME secure filter semantics as the Phase 1 list (ownership AND seller AND search;
 *    seller/search can never replace ownership; a non-admin cannot escape their scope via saleId);
 *  - hold the types of report only (routine_visit, call_appointment, the report-only types) — plain Appointment rows
 *    are never queried;
 *  - key Category on workflowTemplate (routine_visit → Visit Agency, call_appointment → Call/Text);
 *  - require a From/To range of at most 3 months (validated, never silently truncated);
 *  - filter on the scheduled date (planDate), and map the structured report-template fields.
 *
 * Drives the REAL controller with a mocked PrismaService; reportExport uses only db.visitPlan.
 */

function makeDb(plans: any[] = []) {
  return {
    visitPlan: { findMany: jest.fn().mockResolvedValue(plans) },
    appointment: { findMany: jest.fn(), count: jest.fn() }, // must never be called by the guided report
  } as any;
}
const make = (db: any) => new AppointmentController(db, {} as any, {} as any, {} as any);
const run = (ctrl: AppointmentController, userId: string, role: string, q: any = {}) =>
  (ctrl as any).reportExport(userId, role, q.from, q.to, q.search, q.status, q.saleId, q.agencyId, q.category);
const whereOf = (db: any) => db.visitPlan.findMany.mock.calls[0]?.[0]?.where;

const SELF = 'user-self';
const OTHER = 'user-other';
const RANGE = { from: '2026-08-01', to: '2026-08-31' }; // ~1 month, valid
const plan = (o: any = {}) => ({
  id: 'vp-1', planDate: new Date('2026-08-15T00:00:00.000Z'), workflowTemplate: 'routine_visit', status: 'done',
  note: 'planning notes', nextActionType: 'visit_again', nextActionAt: new Date('2026-08-20T00:00:00.000Z'),
  employee: { id: 'emp-1', name: 'Emp', user: { id: SELF, name: 'Sales Self' } },
  agency: { id: 'ag-1', name: 'Agency One', code: 'A1' },
  report: { summary: 'the discussion', conversation: 'the result / next action', problems: 'the issue' }, ...o,
});

describe('#all-appointments-report — reportExport', () => {
  // ── Date range validation ─────────────────────────────────────────────────────
  it('requires a From and To date', async () => {
    await expect(run(make(makeDb()), SELF, 'manager', {})).rejects.toThrow(/From and To/);
    await expect(run(make(makeDb()), SELF, 'manager', { from: '2026-08-01' })).rejects.toThrow(/From and To/);
  });

  it('rejects a range exceeding 3 months (no silent truncation)', async () => {
    await expect(run(make(makeDb()), SELF, 'manager', { from: '2026-01-01', to: '2026-06-01' })).rejects.toThrow(/3 months/);
    await expect(run(make(makeDb()), SELF, 'manager', { from: '2026-08-01', to: '2026-11-02' })).rejects.toThrow(/3 months/);
  });

  it('rejects a To before From', async () => {
    await expect(run(make(makeDb()), SELF, 'manager', { from: '2026-08-31', to: '2026-08-01' })).rejects.toThrow(/before/);
  });

  it('accepts a valid ≤3-month range and filters planDate with BKK-safe bounds', async () => {
    const db = makeDb(); await run(make(db), SELF, 'manager', RANGE);
    expect(whereOf(db).planDate.gte).toEqual(new Date('2026-08-01T00:00:00.000Z'));
    expect(whereOf(db).planDate.lte).toEqual(new Date('2026-08-31T23:59:59.999Z'));
  });

  // ── Guided-only / Category ────────────────────────────────────────────────────
  // Moved 2026-12-08: "All" holds the eight types of report - the two guided templates and the five
  // report-only types. The four templates nobody can file under stay out, as before.
  const ALL = ['routine_visit', 'call_appointment', ...REPORT_ONLY_KEYS];
  it('All → the two guided templates and the report-only types; never queries appointments', async () => {
    const db = makeDb(); await run(make(db), SELF, 'manager', RANGE);
    expect(whereOf(db).workflowTemplate).toEqual({ in: ALL });
    expect(db.appointment.findMany).not.toHaveBeenCalled();
  });

  it('Category Visit Agency → workflowTemplate = routine_visit', async () => {
    const db = makeDb(); await run(make(db), SELF, 'manager', { ...RANGE, category: 'routine_visit' });
    expect(whereOf(db).workflowTemplate).toBe('routine_visit');
  });

  it('Category Call/Text → workflowTemplate = call_appointment', async () => {
    const db = makeDb(); await run(make(db), SELF, 'manager', { ...RANGE, category: 'call_appointment' });
    expect(whereOf(db).workflowTemplate).toBe('call_appointment');
  });

  it('Category Old Customer → that report-only type', async () => {
    const db = makeDb(); await run(make(db), SELF, 'manager', { ...RANGE, category: 'old_customer' });
    expect(whereOf(db).workflowTemplate).toBe('old_customer');
  });

  it('an unknown/legacy Category value falls back to All (never actionType/meetingType)', async () => {
    const db = makeDb(); await run(make(db), SELF, 'manager', { ...RANGE, category: 'call_followup' });
    expect(whereOf(db).workflowTemplate).toEqual({ in: ALL });
  });

  // ── Security ──────────────────────────────────────────────────────────────────
  it('admin/manager has no ownership restriction', async () => {
    const db = makeDb(); await run(make(db), SELF, 'manager', RANGE);
    expect(whereOf(db).AND).toBeUndefined();
  });

  it('non-admin is scoped by ownership (employee.userId)', async () => {
    const db = makeDb(); await run(make(db), SELF, 'sales', RANGE);
    expect(whereOf(db).AND).toEqual([{ employee: { userId: SELF } }]);
  });

  it('search composes as a separate AND clause and never replaces ownership', async () => {
    const db = makeDb(); await run(make(db), SELF, 'sales', { ...RANGE, search: 'Rival' });
    // since 2026-12-08 the search reads names and the seller's report, as the page does
    expect(whereOf(db).AND).toEqual([{ employee: { userId: SELF } }, { OR: expect.any(Array) }]);
    expect(whereOf(db).AND[1].OR).toContainEqual({ agency: { name: { contains: 'rival', mode: 'insensitive' } } });
  });

  it('a non-admin using the Seller filter for ANOTHER user only intersects their own scope (cannot escape ownership)', async () => {
    const db = makeDb(); await run(make(db), SELF, 'sales', { ...RANGE, saleId: OTHER });
    expect(whereOf(db).AND).toEqual([{ employee: { userId: SELF } }, { employee: { userId: OTHER } }]);
  });

  // ── Status ────────────────────────────────────────────────────────────────────
  it('a valid VisitStatus is applied to the plan query', async () => {
    const db = makeDb(); await run(make(db), SELF, 'manager', { ...RANGE, status: 'done' });
    expect(whereOf(db).status).toBe('done');
  });

  it('an Appointment-only status (completed) yields zero rows without querying', async () => {
    const db = makeDb([plan()]);
    const res: any = await run(make(db), SELF, 'manager', { ...RANGE, status: 'completed' });
    expect(res.rows).toEqual([]);
    expect(db.visitPlan.findMany).not.toHaveBeenCalled();
  });

  // ── Report-field mapping (the 11 columns) ─────────────────────────────────────
  it('maps every report column from the correct source field', async () => {
    const db = makeDb([plan()]);
    const res: any = await run(make(db), SELF, 'manager', RANGE);
    expect(res.rows).toHaveLength(1);
    const r = res.rows[0];
    expect(r.id).toBe(plan().id);                               // Activity Plan exports the rows it shows
    expect(plan().id).toBeTruthy();
    expect(r.date).toEqual(new Date('2026-08-15T00:00:00.000Z')); // planDate (scheduled), not createdAt
    expect(r.salesperson).toBe('Sales Self');
    expect(r.agency).toEqual({ name: 'Agency One', code: 'A1' });
    expect(r.workflowTemplate).toBe('routine_visit');           // → Category
    expect(r.planNote).toBe('planning notes');                  // VisitPlan.note
    expect(r.discussion).toBe('the discussion');                // VisitReport.summary
    expect(r.resultNextAction).toBe('the result / next action'); // VisitReport.conversation (free text)
    expect(r.issue).toBe('the issue');                          // VisitReport.problems
    expect(r.nextAction).toBe('visit_again');                   // structured VisitPlan.nextActionType
    expect(r.due).toEqual(new Date('2026-08-20T00:00:00.000Z')); // VisitPlan.nextActionAt
    expect(r.status).toBe('done');                              // VisitPlan.status
  });

  it('missing report / next-action fields map to null (safe empty) without crashing', async () => {
    const db = makeDb([plan({ report: null, note: null, nextActionType: null, nextActionAt: null })]);
    const res: any = await run(make(db), SELF, 'manager', RANGE);
    const r = res.rows[0];
    expect(r.discussion).toBeNull();
    expect(r.resultNextAction).toBeNull();
    expect(r.issue).toBeNull();
    expect(r.planNote).toBeNull();
    expect(r.nextAction).toBeNull();
    expect(r.due).toBeNull();
  });

  it('includes VisitReport + employee + agency and orders newest-first', async () => {
    const db = makeDb(); await run(make(db), SELF, 'manager', RANGE);
    const args = db.visitPlan.findMany.mock.calls[0][0];
    expect(args.include.report.select).toMatchObject({ summary: true, conversation: true, problems: true });
    expect(args.orderBy).toEqual([{ planDate: 'desc' }, { id: 'desc' }]);
  });
});
