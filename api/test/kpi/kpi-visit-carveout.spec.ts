import 'reflect-metadata';
import { KpiService } from '../../src/kpi/kpi.service';
import { NOT_PHYSICAL_TEMPLATES } from '../../src/common/reporting-metrics';

/**
 * #reporting-R2 — KPI visit-oriented metrics carve out Call/Text (call_appointment) while preserving
 * legacy workflowTemplate=NULL. Denominators are intentionally unchanged (R2 §F).
 *
 * Strategy: mock prisma.visitPlan.count to classify the `where` it receives —
 *   - a `where` carrying the physical-visit `OR` branch  → "physical" count
 *   - a `where` with workflowTemplate='call_appointment'  → "call/text" count
 *   - a `where` with status:'done' and neither of the above → "completed activities" count
 *   - a `where` with no status filter                      → "all/planned" denominator
 * so the test proves which predicate each metric uses.
 */

function makeKpiService(prisma: any): KpiService {
  return new KpiService(prisma);
}

const PHYSICAL = 10, CALLTEXT = 3, COMPLETED_ALL = 13, PLANNED_ALL = 20;

// Classify a VisitPlan `where` and return the tagged count.
function countByWhere(where: any): number {
  if (Array.isArray(where?.OR)) return PHYSICAL;                              // physicalVisitWhere()
  if (where?.workflowTemplate === 'call_appointment') return CALLTEXT;        // callTextWhere()
  if (where?.status === 'done') return COMPLETED_ALL;                         // completedActivityWhere()
  return PLANNED_ALL;                                                         // denominator (no status)
}

describe('#reporting-R2 KpiService — Visited carve-out + Call/Text + Completed Activities', () => {
  it('getEmployeeKpi: visitActual=physical, callTextActual=call_appointment, completedActivityActual=all done', async () => {
    const prisma = {
      kpiTarget: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({
          employeeId: 'e1', period: '2026-08', visitTarget: 24, newAgencyTarget: 2,
          employee: { name: 'A', code: 'E1', position: 'sales' },
        }),
      },
      visitPlan: { count: jest.fn(({ where }: any) => Promise.resolve(countByWhere(where))) },
      task: { count: jest.fn().mockResolvedValue(0) },
      salesActivity: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }) },
      agency: { count: jest.fn().mockResolvedValue(0) },
      monthlyPlan: { findUnique: jest.fn().mockResolvedValue(null) },
    } as any;

    const kpi = await makeKpiService(prisma).getEmployeeKpi('e1', '2026-08');

    expect(kpi.visitActual).toBe(PHYSICAL);                 // "Visited" = physical only (Call/Text excluded)
    expect(kpi.callTextActual).toBe(CALLTEXT);              // separate Call/Text metric
    expect(kpi.completedActivityActual).toBe(COMPLETED_ALL); // umbrella
    // Exactly three visitPlan.count calls: physical, call/text, completed-all.
    expect(prisma.visitPlan.count).toHaveBeenCalledTimes(3);
  });

  it('getEmployeeKpi: the physical count where carries BOTH the not-call_appointment and IS NULL branches', async () => {
    const wheres: any[] = [];
    const prisma = {
      kpiTarget: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({ visitTarget: 24, newAgencyTarget: 2, employee: {} }),
      },
      visitPlan: { count: jest.fn(({ where }: any) => { wheres.push(where); return Promise.resolve(countByWhere(where)); }) },
      task: { count: jest.fn().mockResolvedValue(0) },
      salesActivity: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }) },
      agency: { count: jest.fn().mockResolvedValue(0) },
      monthlyPlan: { findUnique: jest.fn().mockResolvedValue(null) },
    } as any;

    await makeKpiService(prisma).getEmployeeKpi('e1', '2026-08');
    const physical = wheres.find((w) => Array.isArray(w.OR));
    expect(physical.OR).toEqual([
      { workflowTemplate: { notIn: NOT_PHYSICAL_TEMPLATES } },
      { workflowTemplate: null },
    ]);
  });

  it('getOrgKpi: completedVisits uses physical carve-out; totalVisits denominator unchanged (no status/OR)', async () => {
    const wheres: any[] = [];
    const prisma = {
      visitPlan: { count: jest.fn(({ where }: any) => { wheres.push(where); return Promise.resolve(countByWhere(where)); }) },
      agency: { count: jest.fn().mockResolvedValue(0) },
      salesActivity: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }) },
    } as any;

    const org = await makeKpiService(prisma).getOrgKpi('2026-08');
    expect(org.completedVisits).toBe(PHYSICAL);   // numerator carved
    expect(org.totalVisits).toBe(PLANNED_ALL);    // denominator untouched (no status, no OR)
    // denominator where must NOT carry status or OR (proves §F: denominator semantics unchanged)
    const denom = wheres.find((w) => !w.OR && w.status === undefined);
    expect(denom).toBeDefined();
  });

  it('getCloserKpi: completed uses physical carve-out; totalAssigned denominator unchanged', async () => {
    const prisma = {
      employee: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'c1', team: { name: 'T', members: [{ id: 's1' }, { id: 's2' }] },
        }),
      },
      visitPlan: { count: jest.fn(({ where }: any) => Promise.resolve(countByWhere(where))) },
      agency: { count: jest.fn().mockResolvedValue(0) },
    } as any;

    const closer = await makeKpiService(prisma).getCloserKpi('c1', '2026-08');
    expect(closer!.completed).toBe(PHYSICAL);        // numerator carved
    expect(closer!.totalAssigned).toBe(PLANNED_ALL); // denominator untouched
  });
});
