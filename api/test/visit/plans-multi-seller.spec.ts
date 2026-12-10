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

/**
 * `leads` — the team this person is the leader SET ON (Team.leaderId) and its members, read by the
 * shared customer sight (common/customer-sight.ts, owner 2026-12-10). Nobody leads one by default.
 */
function svc(
  employeeForUser: Record<string, unknown> | null = { id: 'e-anna', teamId: 't1' },
  leads: { teamId: string; members: string[] } | null = null,
) {
  const visitPlan = { findMany: jest.fn().mockResolvedValue([]) };
  const db: any = {
    visitPlan,
    employee: {
      findFirst: jest.fn().mockResolvedValue(employeeForUser),
      findUnique: jest.fn().mockResolvedValue(employeeForUser),
      findMany: jest.fn().mockResolvedValue((leads?.members ?? []).map((id) => ({ id, userId: `u-${id}` }))),
    },
    team: { findMany: jest.fn().mockResolvedValue(leads ? [{ id: leads.teamId }] : []) },
  };
  return { svc: new VisitService(db as never, {} as never, {} as never, {} as never), visitPlan };
}
const whereOf = (visitPlan: any) => visitPlan.findMany.mock.calls[0][0].where;

describe('plans list - several sellers', () => {
  it('management may ask for a list of sellers', async () => {
    const { svc: s, visitPlan } = svc();
    await s.listPlans(MGR, { employeeIds: ['e1', 'e2', 'e3'] });
    expect(whereOf(visitPlan).OR).toEqual([
      { employeeId: { in: ['e1', 'e2', 'e3'] } },
      { attendees: { some: { employeeId: { in: ['e1', 'e2', 'e3'] } } } },
    ]);
  });

  it('the single-seller parameter still wins, and still works alone', async () => {
    const { svc: s, visitPlan } = svc();
    await s.listPlans(MGR, { employeeId: 'e9' });
    expect(whereOf(visitPlan).OR).toEqual([
      { employeeId: 'e9' },
      { attendees: { some: { employeeId: { in: ['e9'] } } } },
    ]);
  });

  it('asking for nobody leaves the query unfiltered by person, as before', async () => {
    const { svc: s, visitPlan } = svc();
    await s.listPlans(MGR, { employeeIds: [] });
    expect(whereOf(visitPlan).employeeId).toBeUndefined();
    expect(whereOf(visitPlan).OR).toBeUndefined();
  });

  it('a salesperson still sees only their own, whatever list they send', async () => {
    // The whole point: a list of ids must not be a way to read other people's plans.
    const { svc: s, visitPlan } = svc({ id: 'e-anna', teamId: 't1' });
    await s.listPlans(SALES, { employeeIds: ['e-bob', 'e-zoe'] });
    // Only ever her own id - as the owner of a plan, or as somebody recorded at one.
    expect(JSON.stringify(whereOf(visitPlan).OR)).not.toContain('e-bob');
    expect(whereOf(visitPlan).OR).toEqual([
      { employeeId: 'e-anna' },
      { attendees: { some: { employeeId: { in: ['e-anna'] } } } },
    ]);
  });

  /*
   * These three asserted that a closer was held to their own team; on 5 October the owner made a
   * closer see every seller, like a manager. On 2026-12-10 the owner set the rule again ("every
   * seller can only see this customer and agency list"): a closer is scoped like any seller, and
   * the team opens only to the leader SET ON it (Team.leaderId). They say what it is now.
   */
  it('a closer who leads no team sees their own plans, like a salesperson', async () => {
    const { svc: s, visitPlan } = svc({ id: 'e-cleo', teamId: 't7' });
    await s.listPlans(CLOSER, { employeeIds: ['e1', 'e2'] });
    expect(JSON.stringify(whereOf(visitPlan).OR)).not.toContain('e1');
    expect(whereOf(visitPlan).OR).toEqual([
      { employeeId: 'e-cleo' },
      { attendees: { some: { employeeId: { in: ['e-cleo'] } } } },
    ]);
  });

  it('the leader set on a team sees the whole team by default', async () => {
    const { svc: s, visitPlan } = svc({ id: 'e-cleo', teamId: 't7' }, { teamId: 't7', members: ['e-cleo', 'e1'] });
    await s.listPlans(CLOSER, {});
    expect(whereOf(visitPlan).OR?.[0]).toEqual({ employeeId: { in: ['e-cleo', 'e1'] } });
  });

  it('a team lead may narrow to sellers inside their team, and nobody outside it', async () => {
    const { svc: s, visitPlan } = svc({ id: 'e-cleo', teamId: 't7' }, { teamId: 't7', members: ['e-cleo', 'e1'] });
    await s.listPlans(CLOSER, { employeeIds: ['e1', 'e2'] });
    expect(whereOf(visitPlan).OR).toEqual([
      { employeeId: 'e1' },
      { attendees: { some: { employeeId: { in: ['e1'] } } } },
    ]);
  });

  it('a salesperson is still the only role held to their own plans', async () => {
    // The one scope that did not change, asserted beside the one that did.
    const { svc: s, visitPlan } = svc({ id: 'e-anna', teamId: 't1' });
    await s.listPlans(SALES, { employeeId: 'e-bob', employeeIds: ['e-zoe'] });
    expect(JSON.stringify(whereOf(visitPlan).OR)).not.toContain('e-bob');
    expect(whereOf(visitPlan).OR?.[0]).toEqual({ employeeId: 'e-anna' });
  });

  it('empty strings in the list are ignored rather than matching a blank id', async () => {
    const { svc: s, visitPlan } = svc();
    await s.listPlans(MGR, { employeeIds: ['', 'e1', ''] as string[] });
    expect(whereOf(visitPlan).OR?.[0]).toEqual({ employeeId: 'e1' });
  });
});

describe('plans list - the report mark (2026-12-08)', () => {
  const plan = (over: Record<string, unknown>) => ({
    id: 'p', planDate: new Date('2026-11-02'), status: 'planned', workflowTemplate: 'routine_visit', communicationType: null,
    checkin: null, report: null, ...over,
  });

  it('every row says whether the report is written, missing or not due, by the one rule every report uses', async () => {
    const { svc: s, visitPlan } = svc();
    visitPlan.findMany.mockResolvedValue([
      plan({ id: 'written', status: 'done', report: { id: 'r1', summary: 'Met the owner' } }),
      plan({ id: 'missed' }),
      plan({ id: 'later', planDate: new Date('2999-01-01') }),
      plan({ id: 'moved', status: 'cancelled' }),
    ]);
    const rows: any[] = await s.listPlans(MGR, {});
    expect(rows.map((r) => [r.id, r.reportState])).toEqual([
      ['written', 'written'], ['missed', 'missing'], ['later', 'waiting'], ['moved', 'cancelled'],
    ]);
  });

  it('and what it was planned for, without the letters of the Matrix', async () => {
    const { svc: s, visitPlan } = svc();
    visitPlan.findMany.mockResolvedValue([
      plan({ id: 'chosen', purpose: ['Inform about new project', 'Training'], actionType: 'visit' }),
      plan({ id: 'earlier', purpose: [], actionType: 'Follow up' }),
      plan({ id: 'none', purpose: [], actionType: 'visit' }),
    ]);
    const rows: any[] = await s.listPlans(MGR, {});
    expect(rows.map((r) => [r.id, r.about])).toEqual([['chosen', 'Inform about new project, Training'], ['earlier', 'Follow up'], ['none', null]]);
  });
});
