import 'reflect-metadata';
import { KpiService } from '../../src/kpi/kpi.service';
import { BLANK } from '../../src/work-ledger/work-ledger.rules';
import { SchedulingService } from '../../src/scheduling/scheduling.service';

/**
 * A target somebody saved stays until somebody saves another (owner, 2026-12-07).
 *
 * Opening the KPI page used to copy the Monthly Plan's visit and new-agency targets over the KPI row
 * every time, so a visit target set in the Manager Report was gone after the next look at the KPI
 * page. These run both services over one small in-memory store, because the rule is about the order
 * things are saved and read in, not about any one call.
 */

const EMP = 'e1';
const PERIOD = '2026-12';

type Row = Record<string, any>;

/** What the seller did in the month, as the work ledger gives it (work-ledger.rules.ts). */
const SIX_VISITS = Array.from({ length: 6 }, (_, i) => ({ ...BLANK, id: `plan:${i}`, recordId: `${i}`, source: 'plan' as const, kinds: ['visit_agency' as const], date: '2026-12-02', people: [EMP] }));

/** Prisma skips a key whose value is undefined; so does this. */
const put = (row: Row, data: Row) => { for (const [k, v] of Object.entries(data)) if (v !== undefined) row[k] = v; return row; };

function setup(start: { plan?: Row; kpi?: Row } = {}) {
  const plans = new Map<string, Row>();
  const kpis = new Map<string, Row>();
  const planKey = (w: Row) => `${w.employeeId}|${w.year}|${w.month}`;
  const kpiKey = (w: Row) => `${w.employeeId}|${w.period}`;
  if (start.plan) plans.set(`${EMP}|2026|12`, { employeeId: EMP, year: 2026, month: 12, ...start.plan });
  if (start.kpi) kpis.set(`${EMP}|${PERIOD}`, { employeeId: EMP, period: PERIOD, ...start.kpi });

  const prisma: any = {
    employee: { findUnique: async () => ({ id: EMP }) },
    task: { count: async () => 0 },
    agency: { count: async () => 1 },
    monthlyPlan: {
      findUnique: async ({ where, select }: any) => {
        const r = plans.get(planKey(where.employeeId_year_month));
        if (!r) return null;
        return select ? Object.fromEntries(Object.keys(select).map((k) => [k, r[k]])) : { ...r };
      },
      upsert: async ({ where, create, update }: any) => {
        const k = planKey(where.employeeId_year_month);
        plans.set(k, plans.has(k) ? put(plans.get(k)!, update) : put({}, create));
        return { ...plans.get(k)! };
      },
    },
    kpiTarget: {
      findUnique: async ({ where }: any) => { const r = kpis.get(kpiKey(where.employeeId_period)); return r ? { ...r } : null; },
      upsert: async ({ where, create, update }: any) => {
        const k = kpiKey(where.employeeId_period);
        kpis.set(k, kpis.has(k) ? put(kpis.get(k)!, update) : put({ visitTarget: null, newAgencyTarget: null, salesTarget: null, callTarget: null }, create));
        return { ...kpis.get(k)! };
      },
      updateMany: async ({ where, data }: any) => {
        const r = kpis.get(kpiKey(where));
        if (r) put(r, data);
        return { count: r ? 1 : 0 };
      },
    },
    $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
  };
  const scheduling: SchedulingService = Object.assign(Object.create(SchedulingService.prototype), { prisma });
  return {
    kpi: new KpiService(prisma, { load: async () => ({ items: SIX_VISITS, people: [{ id: EMP }] }) } as never),
    /** Scheduling > Monthly Targets, the figures as the page sends them. */
    savePlan: (visit: number, newAgency: number) => scheduling.upsertTarget(EMP, 2026, 12, visit, newAgency),
    row: () => kpis.get(`${EMP}|${PERIOD}`),
    plan: () => plans.get(`${EMP}|2026|12`),
  };
}

describe('reading the KPI page never changes a target', () => {
  it('keeps a visit target set over the plan, however often the page is opened', async () => {
    const s = setup({ plan: { visitTarget: 20, newAgencyTarget: 2 } });
    await s.kpi.getEmployeeKpi(EMP, PERIOD);
    await s.kpi.setTarget(EMP, PERIOD, { visitTarget: 30 });

    await s.kpi.getEmployeeKpi(EMP, PERIOD);
    const again = await s.kpi.getEmployeeKpi(EMP, PERIOD);

    expect(again.visitTarget).toBe(30);
    expect(again.visitRate).toBe(20); // 6 of 30, not 6 of the plan's 20
    expect(s.row()!.visitTarget).toBe(30);
  });

  it('keeps a new-agency target the same way', async () => {
    const s = setup({ plan: { visitTarget: 20, newAgencyTarget: 2 }, kpi: { visitTarget: 20, newAgencyTarget: 5 } });
    expect((await s.kpi.getEmployeeKpi(EMP, PERIOD)).newAgencyTarget).toBe(5);
  });

  it('leaves a cleared target cleared', async () => {
    const s = setup({ plan: { visitTarget: 20, newAgencyTarget: 2 }, kpi: { visitTarget: 20, newAgencyTarget: 2 } });
    await s.kpi.setTarget(EMP, PERIOD, { visitTarget: null });
    expect((await s.kpi.getEmployeeKpi(EMP, PERIOD)).visitTarget).toBeNull();
  });

  it('still refreshes what was done', async () => {
    const s = setup({ kpi: { visitTarget: 30, newAgencyTarget: 2, visitActual: 1 } });
    await s.kpi.getEmployeeKpi(EMP, PERIOD);
    expect(s.row()).toMatchObject({ visitTarget: 30, visitActual: 6, newAgencyActual: 1 });
  });
});

describe('a new KPI row starts from the Monthly Plan', () => {
  it('when the page is opened first', async () => {
    const s = setup({ plan: { visitTarget: 20, newAgencyTarget: 3 } });
    expect(await s.kpi.getEmployeeKpi(EMP, PERIOD)).toMatchObject({ visitTarget: 20, newAgencyTarget: 3 });
  });

  it('with the usual 24 and 2 when nobody made a plan', async () => {
    expect(await setup().kpi.getEmployeeKpi(EMP, PERIOD)).toMatchObject({ visitTarget: 24, newAgencyTarget: 2 });
  });

  it('when a call target is set first: the plan\'s visit target is not lost', async () => {
    const s = setup({ plan: { visitTarget: 20, newAgencyTarget: 3 } });
    await s.kpi.setTarget(EMP, PERIOD, { callTarget: 40 });
    expect(await s.kpi.getEmployeeKpi(EMP, PERIOD)).toMatchObject({ callTarget: 40, visitTarget: 20, newAgencyTarget: 3 });
  });

  it('but a visit target in that first save wins over the plan', async () => {
    const s = setup({ plan: { visitTarget: 20, newAgencyTarget: 3 } });
    await s.kpi.setTarget(EMP, PERIOD, { visitTarget: 30 });
    expect(s.row()).toMatchObject({ visitTarget: 30, newAgencyTarget: 3 });
  });
});

describe('saving the Monthly Plan is a setting too', () => {
  it('reaches the KPI row, so the last target saved is the one that stands', async () => {
    const s = setup({ plan: { visitTarget: 20, newAgencyTarget: 2 }, kpi: { visitTarget: 30, newAgencyTarget: 2 } });
    await s.savePlan(25, 2);
    expect(s.plan()).toMatchObject({ visitTarget: 25, newAgencyTarget: 2 });
    expect((await s.kpi.getEmployeeKpi(EMP, PERIOD)).visitTarget).toBe(25);
  });

  it('carries only the figure that was edited', async () => {
    const s = setup({ plan: { visitTarget: 20, newAgencyTarget: 2 }, kpi: { visitTarget: 30, newAgencyTarget: 2 } });
    await s.savePlan(20, 4); // the new-agency cell was edited; the page sends the old visit figure along
    expect(s.row()).toMatchObject({ visitTarget: 30, newAgencyTarget: 4 });
  });

  it('a first plan made from the new-agency cell does not put 0 over a visit target', async () => {
    const s = setup({ kpi: { visitTarget: 30, newAgencyTarget: 2 } });
    await s.savePlan(0, 4);
    expect(s.row()).toMatchObject({ visitTarget: 30, newAgencyTarget: 4 });
  });

  it('leaves the sales and call targets alone, and makes no KPI row of its own', async () => {
    const s = setup({ kpi: { visitTarget: 30, newAgencyTarget: 2, salesTarget: 5_000_000, callTarget: 40 } });
    await s.savePlan(25, 2);
    expect(s.row()).toMatchObject({ visitTarget: 25, salesTarget: 5_000_000, callTarget: 40 });

    const empty = setup();
    await empty.savePlan(25, 2);
    expect(empty.row()).toBeUndefined();
  });

  it('writes a one-digit month the way KPI rows are keyed', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      monthlyPlan: { findUnique: async () => null, upsert: async () => ({}) },
      kpiTarget: { updateMany },
      $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
    };
    await Object.assign(Object.create(SchedulingService.prototype), { prisma }).upsertTarget(EMP, 2027, 3, 18, 2);
    expect(updateMany).toHaveBeenCalledWith({ where: { employeeId: EMP, period: '2027-03' }, data: { visitTarget: 18 } });
  });
});
