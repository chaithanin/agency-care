import { VisitService } from '../../src/visit/visit.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { RequestUser } from '../../src/common/current-user.decorator';

/**
 * The "Pending Reports" figure and the list behind it are ONE computation (2026-11-10).
 *
 * The owner asked for dashboards where clicking a figure shows its data. This figure could not
 * honestly be wired before: `complianceKpi` looped over every salesperson summing
 * `pendingReports(id).length` and threw the rows away, so any list would have had to be a second
 * query. Two computations over the same idea is how a card reading 3 opens a list of 7, and the
 * reader cannot tell which of them is lying because both look official.
 *
 * Now the count IS `(await pendingReportsVisible(user)).length`. This test is that sentence,
 * asserted: the same service, the same stubbed database, both numbers read in one go.
 *
 * It also pins the scope fix. `complianceKpi` used to narrow `todayPlan` and `completed` by role
 * while counting `pendingReports` and `noPlanToday` across the whole company — one row of cards,
 * two different scopes, nothing on screen saying so. Both halves now use the same staff list.
 */

const AGENCY = { name: 'Blue Horizon' };

/** A checked-in plan with nothing filled in — four missing fields, so it is pending. */
const emptyPlan = (id: string, employeeId: string) => ({
  id,
  employeeId,
  planDate: new Date('2026-11-09T00:00:00.000Z'),
  status: 'done',
  outcome: null,
  nextActionType: null,
  workflowTemplate: 'site_visit',
  report: { summary: '', conversation: '' },
  checkin: { latitude: 1, longitude: 1, photos: [] },
  workPhotos: [],
  agency: AGENCY,
});

/** A plan with everything filled in — never pending, so the counts are not trivially "all rows". */
const fullPlan = (id: string, employeeId: string) => ({
  ...emptyPlan(id, employeeId),
  outcome: 'met',
  nextActionType: 'follow_up',
  report: { summary: 'Talked through the new units', conversation: 'Interested in B tower' },
});

function serviceWith(plans: ReturnType<typeof emptyPlan>[], staff: { id: string; name: string }[]) {
  const prisma = {
    visitPlan: {
      findMany: jest.fn(({ where }: { where: { employeeId?: string } }) =>
        Promise.resolve(where?.employeeId ? plans.filter((p) => p.employeeId === where.employeeId) : plans)),
      count: jest.fn().mockResolvedValue(1),
      // Everybody has a plan today unless a test says otherwise, so noPlanToday stays out of the
      // way of the pending-report assertions.
      groupBy: jest.fn().mockResolvedValue(staff.map((s) => ({ employeeId: s.id, _count: { _all: 1 } }))),
    },
    employee: { findMany: jest.fn().mockResolvedValue(staff) },
    conversationLog: { groupBy: jest.fn().mockResolvedValue([]) },
  } as unknown as PrismaService;

  return new VisitService(
    prisma,
    { get: (_k: string, d: unknown) => d } as never,
    null as never,
    null as never,
  );
}

/** A manager: `isSelfScoped` is false, so the staff list is every active field visitor. */
const MANAGER = { id: 'u-mgr', role: 'manager', employeeId: 'e-mgr' } as unknown as RequestUser;
const STAFF = [{ id: 'e1', name: 'Nicky' }, { id: 'e2', name: 'Palm' }];

describe('Pending Reports — the figure and its rows', () => {
  it('CONTROL — the fixture really does contain pending AND complete plans', async () => {
    // Without this the equality below could hold at 0 = 0 and prove nothing at all.
    const svc = serviceWith([emptyPlan('p1', 'e1'), fullPlan('p2', 'e1')], STAFF);
    const rows = await svc.pendingReportsVisible(MANAGER);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.map((r) => r.planId)).not.toContain('p2');
  });

  it('the card number equals the number of rows behind it', async () => {
    const plans = [emptyPlan('p1', 'e1'), fullPlan('p2', 'e1'), emptyPlan('p3', 'e2')];
    const svc = serviceWith(plans, STAFF);
    const [kpi, rows] = await Promise.all([
      svc.complianceKpi(MANAGER),
      svc.pendingReportsVisible(MANAGER),
    ]);
    expect(kpi.pendingReports).toBe(rows.length);
    expect(kpi.pendingReports).toBe(2); // p1 and p3, not p2
  });

  it('and it still equals it when nothing is pending', async () => {
    const svc = serviceWith([fullPlan('p2', 'e1')], STAFF);
    const [kpi, rows] = await Promise.all([
      svc.complianceKpi(MANAGER),
      svc.pendingReportsVisible(MANAGER),
    ]);
    expect(kpi.pendingReports).toBe(0);
    expect(rows).toEqual([]);
  });

  it('every row names the person who owes it, so the list can be acted on', async () => {
    const svc = serviceWith([emptyPlan('p1', 'e1'), emptyPlan('p3', 'e2')], STAFF);
    const rows = await svc.pendingReportsVisible(MANAGER);
    expect(rows.map((r) => r.employeeName).sort()).toEqual(['Nicky', 'Palm']);
    for (const r of rows) expect(r.missing.length).toBeGreaterThan(0);
  });

  it('oldest first — the report that has waited longest is the one to chase', async () => {
    const older = { ...emptyPlan('old', 'e1'), planDate: new Date('2026-11-01T00:00:00.000Z') };
    const svc = serviceWith([emptyPlan('new', 'e1'), older], STAFF);
    const rows = await svc.pendingReportsVisible(MANAGER);
    expect(rows.map((r) => r.planId)).toEqual(['old', 'new']);
  });

  describe('No Plan Today — the same treatment', () => {
    it('the card number equals the number of people behind it', async () => {
      // e1 has a plan today, e2 has none. The figure and the list are one call.
      const svc = serviceWith([emptyPlan('p1', 'e1')], STAFF);
      (svc as unknown as { prisma: { visitPlan: { groupBy: jest.Mock } } }).prisma.visitPlan.groupBy =
        jest.fn().mockResolvedValue([{ employeeId: 'e1', _count: { _all: 1 } }]);
      const [kpi, rows] = await Promise.all([svc.complianceKpi(MANAGER), svc.noPlanTodayVisible(MANAGER)]);
      expect(rows.map((r) => r.employeeName)).toEqual(['Palm']);
      expect(kpi.noPlanToday).toBe(rows.length);
    });

    it('CONTROL — nobody is listed when everybody has a plan', async () => {
      // Without this the equality above could hold because the list is always everyone.
      const svc = serviceWith([], STAFF);
      (svc as unknown as { prisma: { visitPlan: { groupBy: jest.Mock } } }).prisma.visitPlan.groupBy =
        jest.fn().mockResolvedValue([{ employeeId: 'e1', _count: { _all: 1 } }, { employeeId: 'e2', _count: { _all: 2 } }]);
      expect(await svc.noPlanTodayVisible(MANAGER)).toEqual([]);
    });

    it('asks the database ONCE, not once per salesperson', async () => {
      // The old loop issued a `count` per person on every dashboard load. Same answer, N queries.
      const svc = serviceWith([], STAFF);
      const groupBy = jest.fn().mockResolvedValue([]);
      (svc as unknown as { prisma: { visitPlan: { groupBy: jest.Mock; count: jest.Mock } } }).prisma.visitPlan.groupBy = groupBy;
      const count = (svc as unknown as { prisma: { visitPlan: { count: jest.Mock } } }).prisma.visitPlan.count;
      await svc.noPlanTodayVisible(MANAGER);
      expect(groupBy).toHaveBeenCalledTimes(1);
      expect(count).not.toHaveBeenCalled();
    });
  });

  describe('Plans w/o Report — the same treatment again', () => {
    it('the card number equals the number of rows behind it', async () => {
      // p1 is checked in and empty, p2 is checked in and finished. One is unfinished.
      const svc = serviceWith([emptyPlan('p1', 'e1'), fullPlan('p2', 'e1')], STAFF);
      const [kpi, rows] = await Promise.all([
        svc.complianceKpi(MANAGER),
        svc.plansWithoutReportVisible(MANAGER),
      ]);
      expect(kpi.plansWithoutReport).toBe(rows.length);
      expect(rows.map((r) => r.planId)).toEqual(['p1']);
    });

    it('CONTROL — a finished report is NOT listed, so the rule is doing work', async () => {
      const svc = serviceWith([fullPlan('p2', 'e1')], STAFF);
      expect(await svc.plansWithoutReportVisible(MANAGER)).toEqual([]);
    });

    it('and completed is the rest of the visits, so the three numbers reconcile', async () => {
      const svc = serviceWith([emptyPlan('p1', 'e1'), fullPlan('p2', 'e1'), fullPlan('p3', 'e2')], STAFF);
      const kpi = await svc.complianceKpi(MANAGER);
      expect(kpi.completed + kpi.plansWithoutReport).toBe(3); // every checked-in plan, counted once
    });

    it('each row says what is still missing, so the list can be acted on', async () => {
      const svc = serviceWith([emptyPlan('p1', 'e1')], STAFF);
      const [row] = await svc.plansWithoutReportVisible(MANAGER);
      expect(row.missing).toEqual(expect.arrayContaining(['Meeting Summary', 'Next Action']));
      expect(row.employeeName).toBeDefined();
    });
  });

  it('CONTROL — both figures on that card now come from the same staff list', async () => {
    // The scope fix: `noPlanToday` is counted over exactly the people `pendingReports` is counted
    // over. Before, one was role-scoped and the other was the whole company.
    const svc = serviceWith([emptyPlan('p1', 'e1')], STAFF);
    const employees = (svc as unknown as { prisma: { employee: { findMany: jest.Mock } } }).prisma.employee.findMany;
    await svc.complianceKpi(MANAGER);
    expect(employees).toHaveBeenCalled();
    const wheres = employees.mock.calls.map((c) => JSON.stringify(c[0]?.where));
    expect(new Set(wheres).size).toBe(1); // one query shape, not two different populations
  });
});
