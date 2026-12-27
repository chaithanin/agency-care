import 'reflect-metadata';
import { KPI_FIGURES, KpiService } from '../../src/kpi/kpi.service';
import { workedWhere } from '../../src/common/activity-progress';
import { keyedAsWhere } from '../../src/common/activity-label';
import { BLANK, WORK_KINDS, type WorkItem, type WorkKind } from '../../src/work-ledger/work-ledger.rules';

/**
 * The KPI figures (2026-12-08: "this data is not correct, not synced, need to map the correct
 * information"). Calls, orientations, customers and holds were counted from finished tasks by their
 * tag, and sales from a table nothing writes, so they read 0 beside a seller's real work. Each figure
 * now counts the work ledger's items, and the list behind a figure is the items it counted.
 *
 * #reporting-R2 still holds: a visit is not a Call / Text, and a legacy plan without a template is a visit.
 */

const item = (id: string, kind: WorkKind, over: Partial<WorkItem> = {}): WorkItem =>
  ({ ...BLANK, id, recordId: id, source: 'plan', kinds: [kind], date: '2026-08-03', people: ['e1'], ...over });

const ITEMS: WorkItem[] = [
  item('v1', 'visit_agency', { reportState: 'written', written: 'Met the owner', agencyId: 'a1' }),
  item('v2', 'visit_agency', { reportState: 'missing', date: '2026-08-09' }),
  item('v3', 'visit_agency', { people: ['e2'] }),
  item('c1', 'call_agency'), item('c2', 'call_agency'), item('c3', 'call_agency'),
  item('t1', 'text_agency'),
  item('o1', 'orientation'), item('n1', 'have_customer'), item('u1', 'agency_visits_us'), item('old1', 'old_customer'),
  item('h1', 'holding', { source: 'booking', value: 3_000_000 }),
  item('s1', 'sold', { source: 'mango', value: 5_000_000, project: 'Sky', room: 'A · 101', size: 32 }),
  item('s2', 'sold', { source: 'mango', value: 2_500_000, people: [], sellerText: 'Somebody else' }),
];

function setup(visitPlan: any = {}) {
  const load = jest.fn().mockResolvedValue({ items: ITEMS, people: [{ id: 'e1' }, { id: 'e2' }] });
  const describe = jest.fn(async (rows: WorkItem[]) => rows.map((r) => ({ ...r, what: r.kinds, agency: r.agencyId ? 'Siam Homes' : null, agencyCode: null, sellers: [] })));
  const prisma: any = {
    kpiTarget: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn(async ({ create }: any) => ({ ...create, employee: { name: 'A' } })) },
    monthlyPlan: { findUnique: jest.fn().mockResolvedValue(null) },
    task: { count: jest.fn().mockResolvedValue(4), findMany: jest.fn().mockResolvedValue([]) },
    agency: { count: jest.fn().mockResolvedValue(1) },
    visitPlan,
  };
  return { kpi: new KpiService(prisma, { load, describe } as never), prisma, load };
}

describe('a seller\'s KPI is the work the ledger has for them', () => {
  it('each figure counts its own kind, and only this seller\'s', async () => {
    const { kpi, load } = setup();
    const r = await kpi.getEmployeeKpi('e1', '2026-08');
    expect(r).toMatchObject({
      visitActual: 2, callCount: 3, textCount: 1, callOrTextCount: 0, visitUsCount: 1, orientationCount: 1, customerCount: 1, oldCustomerCount: 1,
      holdingCount: 1, soldCount: 1, salesActual: 5_000_000, newAgencyActual: 1, followupActual: 4,
    });
    // every activity, without the rooms held and sold; and the visit whose report is missing
    expect(r).toMatchObject({ completedActivityActual: 10, reportsMissing: 1 });
    expect(load).toHaveBeenCalledWith({ from: '2026-08-01', to: '2026-08-31' });
  });

  it('the list behind a figure is what the figure counted', async () => {
    const { kpi } = setup();
    const r: any = await kpi.getEmployeeKpi('e1', '2026-08');
    const figure: Record<keyof typeof KPI_FIGURES, number> = {
      visit: r.visitActual, call: r.callCount, text: r.textCount, call_or_text: r.callOrTextCount, visit_us: r.visitUsCount, orientation: r.orientationCount,
      customer: r.customerCount, old_customer: r.oldCustomerCount, followup_hold: r.holdingCount, sales: r.soldCount,
    };
    for (const [type, n] of Object.entries(figure)) expect([type, (await kpi.getActivities('e1', '2026-08', type)).length]).toEqual([type, n]);
    expect((await kpi.getActivities('e1', '2026-08', 'visit')).map((x: any) => [x.date, x.reportState])).toEqual([['2026-08-09', 'missing'], ['2026-08-03', 'written']]);
    expect((await kpi.getActivities('e1', '2026-08', 'sales'))[0]).toMatchObject({ project: 'Sky', room: 'A · 101', size: 32, value: 5_000_000 });
  });

  it('every kind a figure names is one the ledger knows', () => {
    for (const kinds of Object.values(KPI_FIGURES)) for (const k of kinds) expect(WORK_KINDS).toContain(k);
  });

  it('the team reads the month once, not once for each seller', async () => {
    const { kpi, prisma, load } = setup();
    prisma.employee = { findMany: async () => [{ id: 'e1' }, { id: 'e2' }] };
    const rows: any[] = await kpi.getTeamKpi('2026-08');
    expect(rows.map((r) => r.visitActual)).toEqual([2, 1]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('NEGATIVE - not a month is refused', async () => {
    await expect(setup().kpi.getEmployeeKpi('e1', '2026-13')).rejects.toThrow(/not a month/);
  });
});

describe('visits made of visits planned, for a team and for everyone', () => {
  const PLANNED = 20, MADE = 10;
  // 2026-12-27 (owner: "Every keyed activity, its topic"): both sides are the plans keyed as a visit -
  // the Seller Report's rule (test/common/keyed-topic-one-count.spec.ts proves it row by row)
  const KEYED_VISIT = keyedAsWhere(['visit']);
  const count = () => jest.fn(async ({ where }: any) => (where.AND ? MADE : PLANNED));

  it('both sides leave out calls and reports without a visit, and the cancelled ones; a legacy plan stays', async () => {
    const visitPlan = { count: count() };
    const org = await setup(visitPlan).kpi.getOrgKpi('2026-08');
    expect(org).toMatchObject({ totalVisits: PLANNED, completedVisits: MADE, completionRate: 50, soldUnits: 2, totalSales: 7_500_000 });
    const wheres = visitPlan.count.mock.calls.map((c: any) => c[0].where);
    expect(wheres.find((w: any) => w.AND).AND).toEqual([workedWhere(), KEYED_VISIT]);
    const planned = wheres.find((w: any) => !w.AND);
    expect(planned.OR).toEqual(KEYED_VISIT.OR);
    expect(planned.status).toEqual({ notIn: ['cancelled', 'rescheduled', 'postponed'] });
  });

  it('the closer\'s team reads the same two', async () => {
    const visitPlan = { count: count() };
    const { kpi, prisma } = setup(visitPlan);
    prisma.employee = { findUnique: async () => ({ id: 'c1', team: { name: 'T', members: [{ id: 's1' }, { id: 's2' }] } }) };
    expect(await kpi.getCloserKpi('c1', '2026-08')).toMatchObject({ totalAssigned: PLANNED, completed: MADE, completionRate: 50 });
    for (const [{ where }] of visitPlan.count.mock.calls as any) expect(where.employeeId).toEqual({ in: ['s1', 's2'] });
  });
});
