import 'reflect-metadata';
import { AgencyMatrixService } from '../../src/agency-matrix/agency-matrix.service';

/**
 * #visit-agency-fix — getMatrix() must attach the backing Visit Agency VisitPlan id to the RETAINED
 * `plan` mark even after the workflow completes (VisitPlan status 'done' re-keys plan → visit), so
 * the frontend P cell opens /visits/:id instead of the legacy dialog. The fix is status-INDEPENDENT,
 * scoped to the canonical visit-family (actionType NOT in call/visit_us/bring_customer/other), and
 * NEVER attaches Call/Text (call_appointment) or other families — legacy marks stay null.
 *
 * getMatrix is driven with a MANAGER user + explicit employeeId so it skips RBAC/default-seller
 * branches; employee.userId=null skips the appointment branch; workingDays() is stubbed. The
 * visitPlan mock reproduces the real query's `status != cancelled` exclusion.
 */

const AGENCY = 'ag-1';
const EMP = 'emp-1';
const MANAGER = { id: 'u1', role: 'manager', activeRole: 'manager' } as any;
const DATE = new Date('2026-08-17T00:00:00.000Z');
const DSTR = '2026-08-17';
const OLDER = new Date('2026-08-10T00:00:00.000Z');

function make(prisma: any): AgencyMatrixService {
  const svc = new AgencyMatrixService(prisma, {} as any, { emitChange: jest.fn() } as any);
  jest.spyOn(svc as any, 'workingDays').mockResolvedValue([DSTR]);
  return svc;
}

// prisma mock: one agency assignment, given marks + vps. visitPlan.findMany mirrors the real
// `where.status: { not: 'cancelled' }` filter so cancelled plans are excluded exactly as in prod.
function prismaFor(marks: any[], vps: any[]) {
  return {
    employee: { findUnique: jest.fn().mockResolvedValue({ id: EMP, name: 'E', code: 'E1', userId: null }) },
    agencyAssignment: {
      findMany: jest.fn().mockResolvedValue([{ agency: { id: AGENCY, code: 'A1', name: 'Agency 1' } }]),
      count: jest.fn().mockResolvedValue(1),
    },
    agencyActivityMark: { findMany: jest.fn().mockResolvedValue(marks) },
    visitPlan: {
      findMany: jest.fn(({ where }: any) => Promise.resolve(
        vps.filter((p) => !(where?.status?.not === 'cancelled' && p.status === 'cancelled')),
      )),
    },
    appointment: { findMany: jest.fn().mockResolvedValue([]) },
  } as any;
}

const planMark = (status = 'done') => ({
  id: 'mk-1', agencyId: AGENCY, employeeId: EMP, date: DATE, activityType: 'plan', status,
  note: null, reason: null, purpose: null, customerName: null, tags: [], recordedAt: DATE,
  latitude: null, longitude: null, substituteForId: null, preCheck: null, photoUrl: null, createdAt: DATE,
});
const vp = (o: Partial<Record<string, unknown>> = {}) => ({
  id: 'vp-1', agencyId: AGENCY, planDate: DATE, actionType: 'visit', status: 'pending',
  note: null, createdAt: DATE, workflowTemplate: 'routine_visit', ...o,
});

async function planCell(svc: AgencyMatrixService) {
  const res: any = await svc.getMatrix(MANAGER, { employeeId: EMP, start: DSTR, days: 1 });
  return res.marks.find((m: any) => m.agencyId === AGENCY && m.date === DSTR && m.activityType === 'plan');
}

describe('#visit-agency-fix — Matrix P cell → Visit Agency workflow association', () => {
  it('TEST 1 — completed Visit Agency: the retained P mark receives the done VisitPlan id (the bug)', async () => {
    const svc = make(prismaFor([planMark('done')], [vp({ status: 'done' })]));
    expect((await planCell(svc)).visitPlanId).toBe('vp-1');
  });

  it('TEST 2 — pending Visit Agency: P mark stays navigable (existing exact-key path)', async () => {
    const svc = make(prismaFor([planMark('planned')], [vp({ status: 'pending' })]));
    expect((await planCell(svc)).visitPlanId).toBe('vp-1');
  });

  it('TEST 3 — legacy P mark with no VisitPlan: visitPlanId stays null (keeps legacy dialog)', async () => {
    const svc = make(prismaFor([planMark('done')], []));
    expect((await planCell(svc)).visitPlanId).toBeNull();
  });

  it('TEST 4 — cancelled Visit Agency plan is excluded (query filter): P mark stays null', async () => {
    const svc = make(prismaFor([planMark('done')], [vp({ status: 'cancelled' })]));
    expect((await planCell(svc)).visitPlanId).toBeNull();
  });

  it('TEST 5 — Call/Text (call_appointment) is NOT attached to the plan mark', async () => {
    const svc = make(prismaFor([planMark('done')], [vp({ actionType: 'call', workflowTemplate: 'call_appointment', status: 'pending' })]));
    expect((await planCell(svc)).visitPlanId).toBeNull();
  });

  it('a planned visit that became an Orientation report still opens from its P cell; a real visit that day comes first', async () => {
    const orientation = vp({ id: 'vp-o', actionType: 'other', workflowTemplate: 'orientation', status: 'done', createdAt: OLDER });
    expect((await planCell(make(prismaFor([planMark('done')], [orientation])))).visitPlanId).toBe('vp-o');
    expect((await planCell(make(prismaFor([planMark('done')], [orientation, vp({ status: 'done' })])))).visitPlanId).toBe('vp-1');
  });

  it('TEST 6 — Visit Agency + Call/Text coexist: the plan mark resolves to the Visit Agency plan only', async () => {
    const svc = make(prismaFor([planMark('done')], [
      vp({ id: 'vp-visit', actionType: 'visit', workflowTemplate: 'routine_visit', status: 'done' }),
      vp({ id: 'vp-call', actionType: 'call', workflowTemplate: 'call_appointment', status: 'pending' }),
    ]));
    expect((await planCell(svc)).visitPlanId).toBe('vp-visit');
  });

  it('TEST 7 — duplicate visit-family plans: deterministic oldest (createdAt ASC) wins', async () => {
    const svc = make(prismaFor([planMark('done')], [
      vp({ id: 'vp-new', actionType: 'visit', status: 'done', createdAt: DATE }),
      vp({ id: 'vp-old', actionType: 'visit', status: 'done', createdAt: OLDER }),
    ]));
    expect((await planCell(svc)).visitPlanId).toBe('vp-old');
  });

  it('TEST 8 — non-visit families (visit_us/bring_customer/other) never attach to the plan mark', async () => {
    for (const actionType of ['visit_us', 'bring_customer', 'other']) {
      const svc = make(prismaFor([planMark('done')], [vp({ actionType, workflowTemplate: null, status: 'done' })]));
      expect((await planCell(svc)).visitPlanId).toBeNull();
    }
  });
});
