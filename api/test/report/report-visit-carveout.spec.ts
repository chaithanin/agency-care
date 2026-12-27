import 'reflect-metadata';
import { ReportService } from '../../src/report/report.service';
import { workedWhere } from '../../src/common/activity-progress';
import { keyedAsWhere } from '../../src/common/activity-label';

/**
 * #reporting-R2 — report.service visit-oriented metrics carve out Call/Text while preserving legacy
 * (workflowTemplate=NULL) and leaving the 9 legacy canonPlanKey columns + Task-based streams untouched.
 */

function makeReportService(prisma: any): ReportService {
  return new ReportService(prisma, {} as never);
}
const MANAGER = { id: 'u1', role: 'manager', activeRole: 'manager' } as any; // roleFilter → {} (no prisma call)

const emp = { id: 's1', code: 'S1', name: 'Seller 1' };
const agency = { id: 'a1', name: 'Agency 1' };

// Fixture plans for one seller: a physical visit (routine), a Call/Text (call_appointment), a legacy
// null visit, and a cancelled Call/Text.
function plans(dateISO = '2026-08-14') {
  const base = (workflowTemplate: string | null, status: string, actionType: string, outcome: string | null = null) => ({
    id: `${workflowTemplate}-${status}`, employeeId: 's1', status, workflowTemplate, actionType, outcome,
    planDate: new Date(dateISO),
    employee: emp, agency,
    report: null as any,
    checkin: null as any,
  });
  return [
    base('routine_visit', 'done', 'visit'),        // physical + Visit Agency
    base('call_appointment', 'done', 'call'),      // Call/Text (NOT visited)
    base(null, 'done', 'visit'),                   // legacy → still visited
    base('call_appointment', 'cancelled', 'call'), // cancelled → nothing
  ];
}

describe('#reporting-R2 report.service — Weekly Activity', () => {
  it('visitedSuccessfully excludes Call/Text but keeps legacy null; callText & visitAgency are separate; legacy "call" column unchanged; completed unchanged', async () => {
    const prisma = {
      visitPlan: { findMany: jest.fn().mockResolvedValue(plans()) },
      employee: { findMany: jest.fn().mockResolvedValue([]) },
      officeVisit: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      task: { findMany: jest.fn().mockResolvedValue([]) },
      salesActivity: { findMany: jest.fn().mockResolvedValue([]), aggregate: jest.fn().mockResolvedValue({ _sum: {} }) },
    } as any;

    const res: any = await makeReportService(prisma).weeklyActivity(MANAGER, '2026-08-01', '2026-08-31');

    // Physical "Visited Successfully" = routine_visit + legacy null = 2 (Call/Text excluded).
    expect(res.kpi.visitedSuccessfully).toBe(2);
    // Separate template lenses.
    expect(res.kpi.callText).toBe(1);
    expect(res.kpi.visitAgency).toBe(1);            // strict routine_visit only
    // Generic "Completed" is UNCHANGED = every done plan (routine + call_appointment + null) = 3.
    expect(res.kpi.completed).toBe(3);
    expect(res.kpi.completedActivities).toBe(3);
    // M — the legacy 9-column canonPlanKey structure is untouched: it still buckets by actionType for
    // EVERY plan regardless of status/template (unchanged pre-existing behavior). Both actionType='call'
    // plans (the done Call/Text AND the cancelled one) land in the legacy "call" column, exactly as before.
    const row = res.rows.find((r: any) => r.id === 's1');
    expect(row.call).toBe(2);                       // both actionType='call' plans (unchanged legacy bucketing)
    expect(row.visit_agency).toBe(2);               // both actionType='visit' plans (unchanged legacy bucketing)
    // Cancelled still counted as cancelled (unchanged).
    expect(row.cancelled).toBe(1);
  });
});

describe('#reporting-R2 report.service — Sales Dashboard', () => {
  it('Total Visits (s.visits) excludes Call/Text but keeps legacy; callText separate; Task-based calls unchanged', async () => {
    const prisma = {
      employee: { findMany: jest.fn().mockResolvedValue([emp]) },
      visitPlan: { findMany: jest.fn().mockResolvedValue(plans()) },
      task: { findMany: jest.fn().mockResolvedValue([{ assignedToId: 's1', tag: 'call' }]) },
      agencyCommission: { findMany: jest.fn().mockResolvedValue([]) },
      agency: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
      // the blocks the page always asked for and never received (2026-10-26) — empty here, because
      // this test is about the Call/Text carve-out and nothing else
      dealStage: { findMany: jest.fn().mockResolvedValue([]) },
      officeVisit: { findMany: jest.fn().mockResolvedValue([]) },
      booking: { findMany: jest.fn().mockResolvedValue([]) },
      callHistory: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findMany: jest.fn().mockResolvedValue([]) },
    } as any;

    const res: any = await makeReportService(prisma).sellerPerformanceDashboard(MANAGER, '2026-08-01', '2026-08-31');
    const s = res.sellers.find((x: any) => x.id === 's1');
    expect(s.visits).toBe(2);       // physical: routine + legacy null (Call/Text excluded)
    expect(s.callText).toBe(1);     // separate Call/Text count
    expect(s.calls).toBe(1);        // G — Task.tag='call' stream UNCHANGED (1 task)
    expect(res.totals.grandVisits).toBe(2);
    expect(res.totals.grandCallText).toBe(1);
  });
});

describe('#reporting-R2 report.service — Daily Visit Tracker', () => {
  it('query carves Call/Text at the DB level (where carries the physical OR incl. the NULL branch)', async () => {
    let capturedWhere: any = null;
    const prisma = {
      workCalendar: { findMany: jest.fn().mockResolvedValue([]) },
      visitPlan: { findMany: jest.fn(({ where }: any) => { capturedWhere = where; return Promise.resolve([]); }) },
      employee: { findMany: jest.fn().mockResolvedValue([]) },
    } as any;

    await makeReportService(prisma).dailyTracker(MANAGER, 2026, 8, 1);
    // 2026-12-27 (owner: "Every keyed activity, its topic"): made AND keyed as a visit - the Seller
    // Report's rule, NULL branches included (test/common/keyed-topic-one-count.spec.ts proves it row by row)
    expect(capturedWhere.AND).toEqual([workedWhere(), keyedAsWhere(['visit'])]);
    // A completed Call/Text can never satisfy a physical Visit target because it is filtered out here.
  });
});
