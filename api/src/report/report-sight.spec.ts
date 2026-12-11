import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { ReportService } from './report.service';
import { KpiService } from '../kpi/kpi.service';
import { KpiController } from '../kpi/kpi.controller';
import { assertPersonInSight, onIt } from './report-sight';
import { NOT_YOUR_AGENCY, type Sight } from '../common/customer-sight';
import { NOT_ALLOWED_MESSAGE, NOT_YOUR_TEAM_MESSAGE } from '../common/work-visibility';

/**
 * Reports and KPI under the owner's rule of 2026-12-10: "every seller can only see this customer and
 * agency list, only if we add him to deals he can see and join activities". Managers see everything;
 * a team leader (Team.leaderId) their team; everybody else — the closer role included — themselves.
 */

const MANAGER = { id: 'u-boss', role: 'manager', activeRole: 'manager' } as never;
const SELLER = { id: 'u-me', role: 'sales', activeRole: 'sales', employeeId: 'e-me' } as never;
/** A closer who leads no team: no longer "the team", let alone everybody. */
const CLOSER = { id: 'u-me', role: 'closer', activeRole: 'closer', employeeId: 'e-me' } as never;

const mine: Sight = { all: false, employeeIds: ['e-me'], userIds: ['u-me'], teamIds: [], dealLeadIds: [], dealAgencyIds: [] };
const leader: Sight = { all: false, employeeIds: ['e-me', 'e-mate'], userIds: ['u-me', 'u-mate'], teamIds: ['t1'], dealLeadIds: [], dealAgencyIds: [] };

/** A database the shared sight can read: one employee (e-me), leading `led` teams, on no deal. */
function db(over: Record<string, unknown> = {}, led: { id: string }[] = []) {
  const prisma: any = {
    employee: {
      findUnique: jest.fn(async () => ({ id: 'e-me', teamId: null, position: 'sales' })),
      findFirst: jest.fn(async () => ({ id: 'e-me' })),
      findMany: jest.fn(async () => (led.length ? [{ id: 'e-mate', userId: 'u-mate' }] : [])),
    },
    team: { findMany: jest.fn(async () => led) },
    booking: { findMany: jest.fn(async () => []) },
    customerLead: { findMany: jest.fn(async () => []) },
    agency: { findMany: jest.fn(async () => []), findFirst: jest.fn(async () => null), count: jest.fn(async () => 0) },
    visitPlan: { findMany: jest.fn(async () => []), count: jest.fn(async () => 0) },
    officeVisit: { findMany: jest.fn(async () => []) },
    user: { findMany: jest.fn(async () => []) },
    dealStage: { findMany: jest.fn(async () => [{ key: 'won' }]) },
    workCalendar: { findMany: jest.fn(async () => []) },
    posmTransaction: { findMany: jest.fn(async () => []) },
    task: { findMany: jest.fn(async () => []), count: jest.fn(async () => 0) },
    agencyCommission: { findMany: jest.fn(async () => []) },
    callHistory: { findMany: jest.fn(async () => []) },
    visitReport: { aggregate: jest.fn(async () => ({ _sum: { newLeads: 0 } })) },
    appointment: { findMany: jest.fn(async () => []) },
    conversationLog: { findMany: jest.fn(async () => []) },
    agencyActivityMark: { findMany: jest.fn(async () => []) },
    agencyDeposit: { findMany: jest.fn(async () => []) },
    ...over,
  };
  return prisma;
}
const report = (prisma: any) => new ReportService(prisma, {} as never);

describe('the person check every "view somebody else" parameter goes through', () => {
  it('a manager may look at anybody', () => {
    expect(() => assertPersonInSight({ all: true }, 'e-anybody')).not.toThrow();
  });
  it('a seller at themselves only, and is told so', () => {
    expect(() => assertPersonInSight(mine, 'e-me')).not.toThrow();
    expect(() => assertPersonInSight(mine, 'e-other')).toThrow(NOT_ALLOWED_MESSAGE);
    expect(() => assertPersonInSight(mine, undefined)).toThrow(ForbiddenException);
  });
  it('a team leader at their team, and not past it', () => {
    expect(() => assertPersonInSight(leader, 'e-mate')).not.toThrow();
    expect(() => assertPersonInSight(leader, 'e-other')).toThrow(NOT_YOUR_TEAM_MESSAGE);
  });
  it('a deal or visit is "on it" by any of its User-id columns', () => {
    const p = { employeeIds: ['e-me'], userIds: ['u-me'] };
    expect(onIt(p, { saleId: 'u-me' })).toBe(true);
    expect(onIt(p, { closerId: 'u-me' })).toBe(true);
    expect(onIt(p, { createdById: 'u-me' })).toBe(true);
    expect(onIt(p, { saleId: 'u-x', saleIds: ['u-x', 'u-me'] })).toBe(true);
    expect(onIt(p, { saleId: 'u-x', closerId: 'u-y' })).toBe(false);
  });
});

describe('reports: an employee parameter no longer overrides the rule', () => {
  it('activity-detail refuses somebody else for a seller (it used to answer with their whole log)', async () => {
    await expect(report(db()).activityDetail(SELLER, '2026-12-01', '2026-12-10', 'e-other')).rejects.toThrow(NOT_ALLOWED_MESSAGE);
  });

  it('activity-detail without a parameter reads the seller own rows, from every source', async () => {
    const prisma = db();
    await report(prisma).activityDetail(SELLER, '2026-12-01', '2026-12-10');
    expect(prisma.visitPlan.findMany.mock.calls[0][0].where.employeeId).toEqual({ in: ['e-me'] });
    expect(JSON.stringify(prisma.appointment.findMany.mock.calls[0][0].where.OR)).toContain('"saleId":{"in":["u-me"]}');
    expect(JSON.stringify(prisma.officeVisit.findMany.mock.calls[0][0].where.OR)).toContain('"saleIds":{"hasSome":["u-me"]}');
    expect(JSON.stringify(prisma.booking.findMany.mock.calls.at(-1)[0].where.AND)).toContain('"closerId":{"in":["u-me"]}');
  });

  it('daily-tracker/detail refuses somebody else, opens oneself', async () => {
    await expect(report(db()).dailyTrackerDetail(SELLER, 'e-other', '2026-12-01')).rejects.toThrow(ForbiddenException);
    await expect(report(db()).dailyTrackerDetail(SELLER, 'e-me', '2026-12-01')).resolves.toMatchObject({ count: 0 });
  });

  it('a closer who leads no team is refused a colleague as well', async () => {
    await expect(report(db()).dailyTrackerDetail(CLOSER, 'e-other', '2026-12-01')).rejects.toThrow(NOT_ALLOWED_MESSAGE);
  });

  it('a team leader opens a member of the team they lead', async () => {
    await expect(report(db({}, [{ id: 't1' }])).dailyTrackerDetail(CLOSER, 'e-mate', '2026-12-01')).resolves.toBeTruthy();
  });

  it('a manager opens anybody and the sight asks the database nothing', async () => {
    const prisma = db();
    await report(prisma).dailyTrackerDetail(MANAGER, 'e-other', '2026-12-01');
    expect(prisma.team.findMany).not.toHaveBeenCalled();
  });
});

describe('reports: lists hold the rows in sight', () => {
  it('daily-tracker lists the seller alone, not every field seller', async () => {
    const prisma = db();
    await report(prisma).dailyTracker(SELLER, 2026, 12, 1);
    const where = prisma.visitPlan.findMany.mock.calls[0][0].where;
    expect(JSON.stringify(where)).toContain('"employeeId":{"in":["e-me"]}');
    // the scope sits beside the physical-visit carve-out, never in place of it
    expect(JSON.stringify(where)).toContain('call_appointment');
    const allSales = prisma.employee.findMany.mock.calls.at(-1)[0];
    expect(allSales.where.id).toEqual({ in: ['e-me'] });
  });

  it('daily-tracker for a manager is unchanged', async () => {
    const prisma = db();
    await report(prisma).dailyTracker(MANAGER, 2026, 12, 1);
    expect(JSON.stringify(prisma.visitPlan.findMany.mock.calls[0][0].where)).not.toContain('employeeId');
    expect(prisma.employee.findMany.mock.calls.at(-1)[0].where.id).toBeUndefined();
  });

  it('agency-activity reads the seller own agencies, and refuses another seller', async () => {
    const prisma = db();
    await report(prisma).agencyActivity(SELLER, '2026-01-01', '2026-12-10');
    expect(prisma.agency.findMany.mock.calls[0][0].where.AND[1])
      .toEqual({ OR: [{ assignments: { some: { isActive: true, employeeId: { in: ['e-me'] } } } }] });
    await expect(report(db()).agencyActivity(SELLER, '2026-01-01', '2026-12-10', 'e-other')).rejects.toThrow(ForbiddenException);
  });

  it('agency-contribution drops the rows of agencies out of sight', async () => {
    const prisma = db({
      officeVisit: { findMany: jest.fn(async () => [
        { agencyId: 'a-mine', broughtCustomer: 'yes', visitAt: new Date('2026-12-02T03:00:00Z') },
        { agencyId: 'a-other', broughtCustomer: 'yes', visitAt: new Date('2026-12-02T03:00:00Z') },
      ]) },
    });
    prisma.agency.findMany = jest.fn(async () => [{ id: 'a-mine' }]);
    const res = await report(prisma).agencyContribution(SELLER, '2026-12-01', '2026-12-10');
    expect(res.rows.map((r: { agencyId: string }) => r.agencyId)).toEqual(['a-mine']);
  });

  it('the customers behind the strip are the seller own, their customers and the visits they are on', async () => {
    const visit = (id: string, extra: Record<string, unknown>) => ({
      id, visitAt: new Date('2026-12-02T03:00:00Z'), leadId: null, customerName: `Customer ${id}`, customerPhone: `08${id}`,
      customerKind: 'new', agencyId: null, broughtCustomer: null, saleId: 'u-x', saleIds: [], closerId: null, createdById: 'u-x',
      purpose: 'walk_in', status: 'completed', ...extra,
    });
    const prisma = db({
      officeVisit: { findMany: jest.fn(async () => [
        visit('1', { saleId: 'u-me' }),
        visit('2', { saleIds: ['u-x', 'u-me'] }),
        visit('3', { leadId: 'L-mine' }),
        visit('4', { leadId: 'L-other' }),
        visit('5', {}),
      ]) },
      customerLead: { findMany: jest.fn(async () => [{ id: 'L-mine' }]) },
    });
    const res: any = await report(prisma).periodSnapshotRows('2026-12-01', '2026-12-10', 'customers', SELLER);
    expect(res.customers.map((c: { customer: string }) => c.customer).sort()).toEqual(['Customer 1', 'Customer 2', 'Customer 3']);
  });

  it('a manager still sees every customer behind the strip', async () => {
    const prisma = db({
      officeVisit: { findMany: jest.fn(async () => [
        { id: '1', visitAt: new Date(), customerName: 'A', customerPhone: '1', saleId: 'u-x' },
        { id: '2', visitAt: new Date(), customerName: 'B', customerPhone: '2', saleId: 'u-y' },
      ]) },
    });
    const res: any = await report(prisma).periodSnapshotRows('2026-12-01', '2026-12-10', 'customers', MANAGER);
    expect(res.customers).toHaveLength(2);
  });

  it('the deals on hold and the sales list keep the deals a seller is on, or that are about their customer', async () => {
    const rows = [
      { id: 'd1', saleId: 'u-me' },
      { id: 'd2', closerId: 'u-me' },
      { id: 'd3', createdById: 'u-me' },
      { id: 'd4', saleId: 'u-x', leadId: 'L-mine' },
      { id: 'd5', saleId: 'u-x', leadId: 'L-other' },
      { id: 'd6', saleId: 'u-x' },
    ];
    const prisma = db({ customerLead: { findMany: jest.fn(async () => [{ id: 'L-mine' }]) } });
    const kept = await (report(prisma) as any).dealsInSight(mine, rows);
    expect(kept.map((d: { id: string }) => d.id)).toEqual(['d1', 'd2', 'd3', 'd4']);
    expect(await (report(prisma) as any).dealsInSight({ all: true }, rows)).toHaveLength(6);
  });

  it('sales-list for a closer who leads no team: their own deals, not the company', async () => {
    const won = [
      { id: 'd1', saleId: 'u-me', stageChangedAt: new Date('2026-12-02'), status: 'won' },
      { id: 'd2', saleId: 'u-x', closerId: 'u-y', stageChangedAt: new Date('2026-12-03'), status: 'won' },
    ];
    const prisma = db();
    prisma.booking.findMany = jest.fn(async (args: { select?: unknown }) => (args.select ? [] : won));
    const res = await report(prisma).salesList(CLOSER, '2026-12-01', '2026-12-10');
    expect(res.rows.map((r: { id: string }) => r.id)).toEqual(['d1']);
    const all = await report(prisma).salesList(MANAGER, '2026-12-01', '2026-12-10');
    expect(all.rows).toHaveLength(2);
  });

  it('seller-performance-dashboard for a closer who leads no team reads only them', async () => {
    const prisma = db();
    await report(prisma).sellerPerformanceDashboard(CLOSER, '2026-12-01', '2026-12-10');
    const sellers = prisma.employee.findMany.mock.calls.find((c: any[]) => c[0]?.where?.position === 'sales')[0];
    expect(sellers.where.id).toEqual({ in: ['e-me'] });
    expect(JSON.stringify(prisma.visitPlan.findMany.mock.calls[0][0].where)).toContain('"employeeId":{"in":["e-me"]}');
    expect(prisma.callHistory.findMany.mock.calls[0][0].where.employeeId).toEqual({ in: ['e-me'] });
  });

  it('weekly-activity: staff and closers are no longer read as everybody', async () => {
    const prisma = db();
    const STAFF = { id: 'u-me', role: 'staff', activeRole: 'staff', employeeId: 'e-me' } as never;
    await report(prisma).weeklyActivity(STAFF, '2026-12-01', '2026-12-07');
    expect(prisma.visitPlan.findMany.mock.calls[0][0].where.employeeId).toEqual({ in: ['e-me'] });
  });
});

describe('KPI', () => {
  const kpi = (prisma: any) => new KpiService(prisma, { load: async () => ({ items: [], people: [] }), describe: async () => [] } as never);

  it('an employee KPI and its records: self, a team leader’s team, or a manager', async () => {
    await expect(kpi(db()).assertMayView(SELLER, 'e-me')).resolves.toBeUndefined();
    await expect(kpi(db()).assertMayView(SELLER, 'e-other')).rejects.toThrow(ForbiddenException);
    await expect(kpi(db()).assertMayView(CLOSER, 'e-other')).rejects.toThrow(ForbiddenException);
    await expect(kpi(db({}, [{ id: 't1' }])).assertMayView(CLOSER, 'e-mate')).resolves.toBeUndefined();
    await expect(kpi(db()).assertMayView(MANAGER, 'e-other')).resolves.toBeUndefined();
  });

  it('the drill-down route refuses before reading anything', async () => {
    const prisma = db();
    const svc = kpi(prisma);
    const spy = jest.spyOn(svc, 'getActivities');
    await expect(new KpiController(svc).getActivities(SELLER, 'e-other', '2026-12', 'visit')).rejects.toThrow(ForbiddenException);
    expect(spy).not.toHaveBeenCalled();
  });

  it('an agency KPI only for an agency in sight', async () => {
    await expect(kpi(db()).assertAgency(SELLER, 'a-other')).rejects.toThrow(NOT_YOUR_AGENCY);
    const prisma = db();
    prisma.agency.findFirst = jest.fn(async () => ({ id: 'a-mine' }));
    await expect(kpi(prisma).assertAgency(SELLER, 'a-mine')).resolves.toBeUndefined();
  });

  it('the team summary lists only the people in sight', async () => {
    const prisma = db();
    const svc = kpi(prisma);
    await new KpiController(svc).getTeam(SELLER, '2026-12');
    expect(prisma.employee.findMany.mock.calls.at(-1)[0].where.id).toEqual({ in: ['e-me'] });
    await new KpiController(svc).getTeam(MANAGER, '2026-12');
    expect(prisma.employee.findMany.mock.calls.at(-1)[0].where.id).toBeUndefined();
  });
});
