import 'reflect-metadata';
import { ReportService } from '../../src/report/report.service';
import { reportsFor } from '../../src/visit/visit-attendees.rules';
import { planVsActualRows } from '../../src/report/seller-dashboard.rules';

/**
 * A visit two people attended (owner, 5 October 2026).
 *
 * The rule was decided then and written down twice — in the `VisitAttendee` model's own doc comment
 * and in visit-attendees.rules.ts, which grew `reportsFor`, `appearsInReportOf` and
 * `countVisitsOnce` for it. Nothing outside that rules file ever called any of them. So the rule
 * existed, the helpers existed, and every per-person figure still credited the plan's own
 * salesperson alone: a manager who spent the day on three colleagues' visits showed as having done
 * nothing, and the visit list already included those visits, so the list and the report disagreed.
 *
 * The rule, in the owner's words: a visit attended by two people stays ONE visit that appears in
 * TWO people's reports. Per-person figures include what you attended; company totals count the plan
 * once, however many people were there. Getting the second half backwards doubles every company
 * total, which is why it is tested here and not only read.
 */

const MANAGER = { id: 'u1', role: 'manager', activeRole: 'manager' } as never;
const agency = { id: 'a1', name: 'Agency 1' };

const SALES = [
  { id: 's1', code: 'S1', name: 'Seller One', userId: 'u-s1' },
  { id: 's2', code: 'S2', name: 'Seller Two', userId: 'u-s2' },
];

/** One physical visit, owned by s1, attended also by s2. */
const sharedVisit = {
  id: 'p1', employeeId: 's1', status: 'done', workflowTemplate: 'routine_visit',
  actionType: 'visit', outcome: null, planDate: new Date('2026-10-14'),
  employee: { id: 's1', name: 'Seller One', code: 'S1' }, agency,
  report: { visitType: 'agency_brings_client', newLeads: 2 },
  attendees: [{ employeeId: 's2', employee: { id: 's2', name: 'Seller Two', code: 'S2' } }],
};

/** A second visit owned by s1 that nobody else attended. */
const soloVisit = {
  ...sharedVisit, id: 'p2', report: { visitType: 'visit_agency', newLeads: 0 }, attendees: [],
};

function db(plans: unknown[]) {
  return {
    employee: { findMany: jest.fn().mockResolvedValue(SALES) },
    visitPlan: { findMany: jest.fn().mockResolvedValue(plans) },
    task: { findMany: jest.fn().mockResolvedValue([]) },
    agencyCommission: { findMany: jest.fn().mockResolvedValue([]) },
    agency: { count: jest.fn().mockResolvedValue(2), findMany: jest.fn().mockResolvedValue([]) },
    dealStage: { findMany: jest.fn().mockResolvedValue([]) },
    officeVisit: { findMany: jest.fn().mockResolvedValue([]) },
    booking: { findMany: jest.fn().mockResolvedValue([]) },
    callHistory: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([]) },
  } as never;
}

const dash = (plans: unknown[]) =>
  new ReportService(db(plans) as never, {} as never).sellerPerformanceDashboard(MANAGER, '2026-10-01', '2026-10-31');

describe('the rule itself', () => {
  it('names the owner first and never twice', () => {
    expect(reportsFor('s1', [{ employeeId: 's2' }])).toEqual(['s1', 's2']);
    expect(reportsFor('s1', [{ employeeId: 's1' }])).toEqual(['s1']);
  });
});

describe('per-person figures include what you attended', () => {
  it('both people are credited with the one visit', async () => {
    const res: any = await dash([sharedVisit]);
    const by = Object.fromEntries(res.sellers.map((s: any) => [s.id, s]));
    expect(by.s1.visits).toBe(1);
    expect(by.s2.visits).toBe(1); // was 0 — s2 attended and showed nothing
  });

  it('and with the open house it was', async () => {
    const res: any = await dash([sharedVisit]);
    const by = Object.fromEntries(res.sellers.map((s: any) => [s.id, s]));
    expect(by.s1.ohCount).toBe(1);
    expect(by.s2.ohCount).toBe(1);
    // the agency appears on both their lists, once each
    expect(by.s1.agenciesBrought).toEqual(['Agency 1']);
    expect(by.s2.agenciesBrought).toEqual(['Agency 1']);
  });

  it('somebody who attended nothing is still untouched', async () => {
    const res: any = await dash([soloVisit]);
    const by = Object.fromEntries(res.sellers.map((s: any) => [s.id, s]));
    expect(by.s1.visits).toBe(1);
    expect(by.s2.visits).toBe(0);
  });
});

describe('company totals count the plan ONCE', () => {
  it('one shared visit is one visit, not two', async () => {
    const res: any = await dash([sharedVisit]);
    // the trap: summing the per-person columns gives 2
    expect(res.sellers.reduce((n: number, s: any) => n + s.visits, 0)).toBe(2);
    expect(res.totals.grandVisits).toBe(1);
    expect(res.totals.grandOh).toBe(1);
  });

  it('two visits, one shared, is two', async () => {
    const res: any = await dash([sharedVisit, soloVisit]);
    expect(res.totals.grandVisits).toBe(2);
    expect(res.sellers.reduce((n: number, s: any) => n + s.visits, 0)).toBe(3);
  });

  it('Call/Text totals count once too', async () => {
    const callText = {
      ...sharedVisit, id: 'p3', workflowTemplate: 'call_appointment', actionType: 'call',
      report: null,
    };
    const res: any = await dash([callText]);
    const by = Object.fromEntries(res.sellers.map((s: any) => [s.id, s]));
    expect(by.s1.callText).toBe(1);
    expect(by.s2.callText).toBe(1);
    expect(res.totals.grandCallText).toBe(1);
    // and a Call/Text is still not a physical visit
    expect(res.totals.grandVisits).toBe(0);
  });
});

describe('a new lead belongs to the person who recorded it', () => {
  it('not to everybody who was in the room', async () => {
    // crediting both would make the company's lead count depend on how many colleagues came along
    const res: any = await dash([sharedVisit]);
    const by = Object.fromEntries(res.sellers.map((s: any) => [s.id, s]));
    expect(by.s1.leads).toBe(2);
    expect(by.s2.leads).toBe(0);
  });
});

describe('plan vs actual', () => {
  const name = (id: string) => ({ s1: 'Seller One', s2: 'Seller Two' } as Record<string, string>)[id];

  it('counts a shared visit for both, planned and done', () => {
    expect(planVsActualRows([{ employeeId: 's1', status: 'done', attendees: [{ employeeId: 's2' }] }], name))
      .toEqual([
        { sellerName: 'Seller One', plan: 1, actual: 1 },
        { sellerName: 'Seller Two', plan: 1, actual: 1 },
      ]);
  });

  it('a plan with no attendees behaves exactly as before', () => {
    expect(planVsActualRows([{ employeeId: 's1', status: 'planned' }], name))
      .toEqual([{ sellerName: 'Seller One', plan: 1, actual: 0 }]);
  });
});

describe('the attendee read is actually asked for', () => {
  it('the dashboard query includes attendees — without it the rule cannot apply', async () => {
    const prisma = db([sharedVisit]) as never as { visitPlan: { findMany: jest.Mock } };
    await new ReportService(prisma as never, {} as never).sellerPerformanceDashboard(MANAGER, '2026-10-01', '2026-10-31');
    const arg = prisma.visitPlan.findMany.mock.calls[0][0];
    expect(arg.include.attendees).toBeTruthy();
  });
});
