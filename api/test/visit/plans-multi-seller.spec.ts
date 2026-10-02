import 'reflect-metadata';
import { VisitService } from '../../src/visit/visit.service';

/**
 * Several sellers at once on the plans list (owner, 2026-10-02 - stage 2).
 *
 * This endpoint decides who may see whose plans, so the point of these tests is not the filter - it
 * is that the filter cannot be used to get round the scoping. A salesperson sees their own plans
 * whatever list of ids they send. A closer is held to their own team. Only management is free.
 *
 * `employeeId` keeps working untouched, because every caller today sends that and nothing else.
 */
const MGR = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as never;
const SALES = { id: 'u-anna', role: 'sales', activeRole: 'sales' } as never;
const CLOSER = { id: 'u-cleo', role: 'closer', activeRole: 'closer' } as never;

function svc(employeeForUser: Record<string, unknown> | null = { id: 'e-anna', teamId: 't1' }) {
  const visitPlan = { findMany: jest.fn().mockResolvedValue([]) };
  const db: any = {
    visitPlan,
    employee: {
      findFirst: jest.fn().mockResolvedValue(employeeForUser),
      findUnique: jest.fn().mockResolvedValue(employeeForUser),
    },
  };
  return { svc: new VisitService(db as never, {} as never, {} as never, {} as never, {} as never), visitPlan };
}
const whereOf = (visitPlan: any) => visitPlan.findMany.mock.calls[0][0].where;

describe('plans list - several sellers', () => {
  it('management may ask for a list of sellers', async () => {
    const { svc: s, visitPlan } = svc();
    await s.listPlans(MGR, { employeeIds: ['e1', 'e2', 'e3'] });
    expect(whereOf(visitPlan).employeeId).toEqual({ in: ['e1', 'e2', 'e3'] });
  });

  it('the single-seller parameter still wins, and still works alone', async () => {
    const { svc: s, visitPlan } = svc();
    await s.listPlans(MGR, { employeeId: 'e9' });
    expect(whereOf(visitPlan).employeeId).toBe('e9');
  });

  it('asking for nobody leaves the query unfiltered by person, as before', async () => {
    const { svc: s, visitPlan } = svc();
    await s.listPlans(MGR, { employeeIds: [] });
    expect(whereOf(visitPlan).employeeId).toBeUndefined();
  });

  it('a salesperson still sees only their own, whatever list they send', async () => {
    // The whole point: a list of ids must not be a way to read other people's plans.
    const { svc: s, visitPlan } = svc({ id: 'e-anna', teamId: 't1' });
    await s.listPlans(SALES, { employeeIds: ['e-bob', 'e-zoe'] });
    expect(whereOf(visitPlan).employeeId).toBe('e-anna');
  });

  it('a closer is held to their own team as well as to the ids they asked for', async () => {
    const { svc: s, visitPlan } = svc({ id: 'e-cleo', teamId: 't7' });
    await s.listPlans(CLOSER, { employeeIds: ['e1', 'e2'] });
    const w = whereOf(visitPlan);
    expect(w.employeeId).toEqual({ in: ['e1', 'e2'] });
    // Both conditions apply, so someone outside the team contributes no rows.
    expect(w.employee).toEqual({ teamId: 't7' });
  });

  it('a closer with no team of their own cannot widen to anyone else', async () => {
    const { svc: s, visitPlan } = svc({ id: 'e-cleo', teamId: null });
    await s.listPlans(CLOSER, { employeeIds: ['e1', 'e2'] });
    expect(whereOf(visitPlan).employeeId).toBe('e-cleo');
    expect(whereOf(visitPlan).employee).toBeUndefined();
  });

  it('a closer with no ids keeps the team view they had before', async () => {
    const { svc: s, visitPlan } = svc({ id: 'e-cleo', teamId: 't7' });
    await s.listPlans(CLOSER, {});
    expect(whereOf(visitPlan).employee).toEqual({ teamId: 't7' });
    expect(whereOf(visitPlan).employeeId).toBeUndefined();
  });

  it('empty strings in the list are ignored rather than matching a blank id', async () => {
    const { svc: s, visitPlan } = svc();
    await s.listPlans(MGR, { employeeIds: ['', 'e1', ''] as string[] });
    expect(whereOf(visitPlan).employeeId).toEqual({ in: ['e1'] });
  });
});
