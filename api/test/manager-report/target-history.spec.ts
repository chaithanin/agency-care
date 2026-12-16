import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ForbiddenException } from '@nestjs/common';
import { ManagerReportService } from '../../src/manager-report/manager-report.service';
import { addMonths, monthsEndingAt, targetFigure, targetRecord } from '../../src/manager-report/manager-report.rules';

/**
 * Manager Report > Targets: each person's history (owner, 2026-12-15, backlog #5: "add or remove anyone,
 * search, and see each person's history and performance"). Add, search and remove were there; this is
 * the history: a person's targets month by month against what they made, six months at a time, with how
 * often each target was met. Each month is counted as the report counts it when that month is shown.
 */

const API = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

type Row = Record<string, any>;

describe('the months of a history', () => {
  it('six months ending with the one asked, oldest first, across a new year', () => {
    expect(monthsEndingAt('2026-12', 6)).toEqual(['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
    expect(monthsEndingAt('2027-02', 3)).toEqual(['2026-12', '2027-01', '2027-02']);
    expect(monthsEndingAt('2026-12', 0)).toEqual(['2026-12']);
  });

  it('stepping a month back and forward', () => {
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-07', 6)).toBe('2027-01');
    expect(addMonths('2026-12', 0)).toBe('2026-12');
  });
});

describe('the record: how often a target was met', () => {
  const month = (finished: boolean, actual: number, target: number | null) => ({ finished, fig: targetFigure(actual, target, '2026-11-30') });

  it('counts the finished months that had the target: met, and the average share made', () => {
    expect(targetRecord([month(true, 4, 4), month(true, 2, 4), month(true, 9, null)])).toEqual({ months: 2, met: 1, average: 75 });
  });

  it('NEGATIVE - a month with no target is not a month missed, and the running month is not judged', () => {
    expect(targetRecord([month(true, 0, null), month(false, 0, 10)])).toEqual({ months: 0, met: 0, average: null });
  });
});

const ANNA = { id: 'anna', name: 'Anna', code: 'S01', position: 'sales', userId: 'u-anna', teamId: 't1', photoUrl: null, team: { name: 'Team A' }, user: null };
const item = (date: string, kinds: string[], people: string[], value: number | null = null) =>
  ({ id: `x:${date}:${kinds[0]}`, source: 'plan', kinds, date, time: null, people, sellerText: null, agencyId: 'ag1', agencyText: null, customer: null, leadId: null, project: null, room: null, size: null, value, written: null, reportState: null, recordId: 'r' });

describe('targetHistory()', () => {
  beforeAll(() => {
    // 15 December 2026, midday in Bangkok: only Date is fixed, the promises run as usual
    jest.useFakeTimers({ now: new Date('2026-12-15T05:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'queueMicrotask', 'clearTimeout', 'clearInterval', 'clearImmediate'] });
  });
  afterAll(() => jest.useRealTimers());

  const make = (opts: { sight?: unknown; changes?: Row[] } = {}) => {
    const reads: Row[] = [];
    const prisma = {
      employee: { findFirst: jest.fn(async () => ANNA) },
      kpiTarget: {
        findMany: jest.fn(async ({ where }: Row) => {
          reads.push(where);
          return [
            { period: '2026-10', visitTarget: 4, callTarget: null, salesTarget: null },
            { period: '2026-11', visitTarget: 4, callTarget: null, salesTarget: 1_000_000 },
            { period: '2026-12', visitTarget: 10, callTarget: 20, salesTarget: null },
          ].filter((t) => where.period.in.includes(t.period));
        }),
      },
      targetListEntry: { findMany: jest.fn(async () => opts.changes ?? []) },
    };
    const items = [
      ...['2026-10-02', '2026-10-09', '2026-10-16', '2026-10-23'].map((d) => item(d, ['visit_agency'], ['anna'])),
      item('2026-11-03', ['visit_agency'], ['anna', 'ben']), // Ben went along: Anna's visit all the same
      item('2026-11-20', ['visit_agency'], ['anna']),
      item('2026-11-25', ['sold'], ['anna'], 1_200_000),
      item('2026-11-26', ['visit_agency'], ['ben']), // Ben's alone: not Anna's
      ...['2026-12-01', '2026-12-05', '2026-12-12'].map((d) => item(d, ['visit_agency'], ['anna'])),
      item('2026-12-10', ['call_agency'], ['anna']),
    ];
    const ledger = { load: jest.fn(async () => ({ items, status: { incomplete: false, missing: [] } })) };
    const svc = new ManagerReportService(prisma as never, {} as never, {} as never, ledger as never, undefined, opts.sight as never);
    return { svc, prisma, ledger, reads };
  };
  const boss = { id: 'boss', role: 'manager' } as never;

  it('six months, newest first, each counted from the person\'s own work against that month\'s targets', async () => {
    const { svc } = make();
    const h = await svc.targetHistory(boss, { employeeId: 'anna' });
    expect(h.person).toMatchObject({ employeeId: 'anna', name: 'Anna', team: 'Team A' });
    expect(h.range).toEqual({ from: '2026-07', to: '2026-12', today: '2026-12-15' });
    expect(h.months.map((m) => m.period)).toEqual(['2026-12', '2026-11', '2026-10', '2026-09', '2026-08', '2026-07']);
    const [dec, nov, oct, sep] = h.months;
    expect(oct.visits).toMatchObject({ actual: 4, target: 4, pct: 100, pace: 'met' });
    expect(nov.visits).toMatchObject({ actual: 2, target: 4, pct: 50, pace: 'behind' });
    expect(nov.sales).toMatchObject({ actual: 1_200_000, target: 1_000_000, pace: 'met', units: 1 });
    expect(sep.visits).toMatchObject({ actual: 0, target: null, pace: 'no_target' });
    // the month still running is judged by today, as the report judges it
    expect(dec).toMatchObject({ current: true, asOf: '2026-12-15', from: '2026-12-01', to: '2026-12-31' });
    expect(dec.visits).toMatchObject({ actual: 3, target: 10 });
    expect(dec.calls).toMatchObject({ actual: 1, target: 20 });
    expect(nov).toMatchObject({ current: false, asOf: '2026-11-30' });
  });

  it('the record over the finished months: visits met 1 of 2 at 75%, sales 1 of 1', async () => {
    const { svc } = make();
    const h = await svc.targetHistory(boss, { employeeId: 'anna' });
    expect(h.record.visits).toEqual({ months: 2, met: 1, average: 75 });
    expect(h.record.sales).toEqual({ months: 1, met: 1, average: 120 });
    expect(h.record.calls).toEqual({ months: 0, met: 0, average: null });
  });

  it('ONE read of the work for the six months, and the targets of those months only', async () => {
    const { svc, ledger, reads } = make();
    await svc.targetHistory(boss, { employeeId: 'anna' });
    expect(ledger.load).toHaveBeenCalledTimes(1);
    expect(ledger.load).toHaveBeenCalledWith({ from: '2026-07-01', to: '2026-12-31' });
    expect(reads[0]).toEqual({ employeeId: 'anna', period: { in: ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'] } });
  });

  it('Earlier and Later step six months; this month is as late as it goes', async () => {
    const { svc, ledger } = make();
    const now = await svc.targetHistory(boss, { employeeId: 'anna' });
    expect(now.earlier).toBe('2026-06');
    expect(now.later).toBeNull();
    const before = await svc.targetHistory(boss, { employeeId: 'anna', to: '2026-06' });
    expect(before.range).toMatchObject({ from: '2026-01', to: '2026-06' });
    expect(before.later).toBe('2026-12');
    expect(before.months.every((m) => !m.current)).toBe(true);
    expect(ledger.load).toHaveBeenLastCalledWith({ from: '2026-01-01', to: '2026-06-30' });
    const older = await svc.targetHistory(boss, { employeeId: 'anna', to: '2026-03' });
    expect(older.later).toBe('2026-09');
  });

  it('each month says whether they were on the target list', async () => {
    const at = (iso: string) => new Date(iso);
    const { svc } = make({ changes: [{ employeeId: 'anna', fromPeriod: '2026-11', onList: false, createdAt: at('2026-11-01T00:00:00Z') }] });
    const h = await svc.targetHistory(boss, { employeeId: 'anna' });
    expect(h.months.map((m) => [m.period, m.onList])).toEqual([
      ['2026-12', false], ['2026-11', false], ['2026-10', true], ['2026-09', true], ['2026-08', true], ['2026-07', true],
    ]);
  });

  it('NEGATIVE - a month to come, a wrong month, or nobody chosen is refused, and nothing is read', async () => {
    const { svc, ledger } = make();
    await expect(svc.targetHistory(boss, { employeeId: 'anna', to: '2027-01' })).rejects.toThrow(/this month at the latest/);
    await expect(svc.targetHistory(boss, { employeeId: 'anna', to: '2026-13' })).rejects.toThrow(/yyyy-mm/);
    await expect(svc.targetHistory(boss, {})).rejects.toThrow(/Choose the person/);
    expect(ledger.load).not.toHaveBeenCalled();
  });

  it('NEGATIVE - a team leader cannot open somebody outside the team, and nothing is read', async () => {
    const leader = { sightFor: async () => ({ all: false, employeeIds: ['ben', 'cara'], userIds: [], teamIds: ['t2'] }) };
    const { svc, ledger, prisma } = make({ sight: leader });
    await expect(svc.targetHistory({ id: 'u-lead', role: 'closer' } as never, { employeeId: 'anna' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(ledger.load).not.toHaveBeenCalled();
    expect(prisma.employee.findFirst).not.toHaveBeenCalled();
  });

  it('a salesperson with no person chosen gets their own', async () => {
    const own = { sightFor: async () => ({ all: false, employeeIds: ['anna'], userIds: ['u-anna'], teamIds: [] }) };
    const { svc } = make({ sight: own });
    const h = await svc.targetHistory({ id: 'u-anna', role: 'sales' } as never, {});
    expect(h.person.employeeId).toBe('anna');
  });
});

describe('routed and shown', () => {
  it('a GET of the Manager Report controller, behind its class guards', () => {
    const ctl = API('manager-report', 'manager-report.controller.ts');
    expect(ctl).toContain("@Get('target-history')");
    expect(ctl).toContain('this.service.targetHistory(user, { employeeId: employeeId?.trim() || undefined, to })');
    expect(ctl).toMatch(/@Roles\('admin', 'super_admin', 'manager', 'closer'\)\s*\nexport class/);
  });

  it('the history reads that route, and every figure opens the report\'s own records of that month', () => {
    const h = WEB('components', 'manager', 'TargetHistory.tsx');
    expect(h).toContain("api.get<TargetHistoryData>('/manager-report/target-history'");
    expect(h).toContain('filter: { from: m.from, to: m.to, kind: x.kind, employeeId }');
    expect(h).toContain('<WorkListDialog open={work} path="/manager-report/work"');
    expect(h).toContain('>Earlier months</Button>');
    expect(h).toContain('disabled={!data.later}');
    // the same cell and the same three targets as the report's own table
    expect(h).toContain("import { TARGETS, TargetCell, type TargetFig } from './SellerTargets';");
  });

  it('opens from each row of Set targets and from each seller of the report', () => {
    const dlg = WEB('components', 'SellerTargetsDialog.tsx');
    expect(dlg).toContain('aria-label={`Target history of ${s.name}`}');
    expect(dlg).toContain('<TargetHistoryDialog employeeId={history.id} name={history.name} until={period}');
    // the list's own controls are unchanged
    expect(dlg).toContain('Take ${s.name} off the target list');
    const table = WEB('components', 'manager', 'SellerTargets.tsx');
    expect(table).toContain('onClick={() => onHistory(s)}');
    const page = WEB('pages', 'ManagerReportPage.tsx');
    expect(page).toContain('onHistory={(s) => setTargetHistory({ employeeId: s.employeeId, name: s.name })}');
    expect(page).toContain('<TargetHistoryDialog employeeId={targetHistory.employeeId}');
  });
});
