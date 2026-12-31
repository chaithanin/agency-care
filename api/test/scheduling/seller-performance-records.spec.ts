import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { SchedulingService } from '../../src/scheduling/scheduling.service';
import { coverageBucket, sellerPerfWhere, windowDays } from '../../src/scheduling/seller-performance.rules';
import { physicalVisitWhere } from '../../src/common/reporting-metrics';

/**
 * Seller Performance (/seller-performance), owner's feedback of 2026-12-15:
 *   #46 "clicking a user or an activity should open the reports or records behind it";
 *   #47 "it needs a from-to search, clickable figures and a search by agency".
 *
 * What these hold down: a figure and the records behind it are counted with the same `where`; the
 * agency search narrows every figure; the records are refused for somebody outside the reader's sight;
 * and a lone start or end date is no longer silently read as "this month".
 */

const API = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const D = (iso: string) => new Date(iso);

const AUG = { gte: D('2026-08-01T00:00:00Z'), lt: D('2026-09-01T00:00:00Z'), instantGte: D('2026-07-31T17:00:00Z'), instantLt: D('2026-08-31T17:00:00Z') };

describe('the rules each figure counts by', () => {
  it('coverage: two visits or more is covered, one is one visit, none is none - as the donut always counted', () => {
    expect([0, 1, 2, 5].map((n) => coverageBucket(n, 2))).toEqual(['none', 'partial', 'pass', 'pass']);
  });

  it('without an agency: the figures\' own wheres, unchanged', () => {
    const w = sellerPerfWhere(AUG);
    // 2026-12-27 (owner: "Every keyed activity, its topic"): the visits we made, worked and keyed as a visit
    expect(w.visitsDone).toEqual({ ...physicalVisitWhere(), planDate: { gte: AUG.gte, lt: AUG.lt } });
    expect(w.assigned).toEqual({ isActive: true });
    // agency.createdAt is a timestamp: the Bangkok instants, not the date pair
    expect(w.added).toEqual({ createdAt: { gte: AUG.instantGte, lt: AUG.instantLt }, addedById: { not: null } });
  });

  it('with an agency: every figure is that agency\'s', () => {
    const w = sellerPerfWhere(AUG, 'ag1');
    expect(w.visitsDone).toMatchObject({ agencyId: 'ag1' });
    expect(w.assigned).toMatchObject({ agencyId: 'ag1' });
    expect(w.added).toMatchObject({ id: 'ag1' });
  });

  it('the window in days: the last day is the day before `lt`', () => {
    expect(windowDays(AUG)).toEqual({ from: '2026-08-01', to: '2026-08-31' });
    expect(windowDays({ gte: D('2026-08-19T00:00:00Z'), lt: D('2026-08-20T00:00:00Z') })).toEqual({ from: '2026-08-19', to: '2026-08-19' });
  });
});

const SELLERS = [
  { id: 'e1', name: 'Anna', code: 'S1', position: 'sales', inTraining: false, team: { name: 'A' }, user: { photoUrl: null } },
  { id: 'e2', name: 'Bob', code: 'S2', position: 'sales', inTraining: false, team: null, user: null },
];
function make(over: Record<string, unknown> = {}, visibility?: unknown) {
  const db: any = {
    employee: { findMany: jest.fn().mockResolvedValue(SELLERS) },
    visitPlan: {
      groupBy: jest.fn(async ({ by }: any) => (by[0] === 'agencyId'
        ? [{ agencyId: 'ag1', _count: { _all: 3 } }, { agencyId: 'ag2', _count: { _all: 1 } }]
        : [{ employeeId: 'e1', _count: { _all: 4 } }])),
      findMany: jest.fn().mockResolvedValue([]),
    },
    agencyAssignment: {
      groupBy: jest.fn().mockResolvedValue([{ employeeId: 'e1', _count: { _all: 3 } }]),
      findMany: jest.fn(async ({ select }: any) => (select.agency
        ? ['ag1', 'ag2', 'ag3'].map((id) => ({ agency: { id, code: id.toUpperCase(), name: `Agency ${id}`, zone: 'Z', province: null } }))
        : [{ agencyId: 'ag1' }, { agencyId: 'ag2' }, { agencyId: 'ag3' }])),
    },
    agency: {
      groupBy: jest.fn().mockResolvedValue([]),
      findMany: jest.fn().mockResolvedValue([{ id: 'ag9', code: 'AG9', name: 'New One', status: 'active', zone: null, province: null, createdAt: D('2026-08-05T03:00:00Z') }]),
      findUnique: jest.fn().mockResolvedValue({ id: 'ag1', code: 'AG1', name: 'Siam Homes' }),
    },
    monthlyPlan: { findMany: jest.fn().mockResolvedValue([]) },
    conversationLog: { findMany: jest.fn().mockResolvedValue([]) },
    team: { findMany: jest.fn().mockResolvedValue([]) },
    ...over,
  };
  return { s: new SchedulingService(db, {} as never, visibility as never), db };
}
const boss = { id: 'u-boss', role: 'manager' } as never;

describe('the page\'s figures, narrowed to one agency', () => {
  it('every count carries the agency, and the answer says which agency and which days', async () => {
    const { s, db } = make();
    const out: any = await s.sellerPerformance('e1', undefined, undefined, '2026-08-01', '2026-08-31', [], 'ag1');
    expect(db.visitPlan.groupBy.mock.calls[0][0].where).toMatchObject({ ...physicalVisitWhere(), agencyId: 'ag1' });
    expect(db.agencyAssignment.groupBy.mock.calls[0][0].where).toEqual({ isActive: true, agencyId: 'ag1' });
    expect(db.agency.groupBy.mock.calls[0][0].where).toMatchObject({ id: 'ag1' });
    // first the agency's sellers, to count the agencies a person is MAIN seller of (2026-12-22), then their own
    expect(db.agencyAssignment.findMany.mock.calls[0][0].where).toEqual({ isActive: true, agencyId: 'ag1' });
    expect(db.agencyAssignment.findMany.mock.calls[1][0].where).toEqual({ isActive: true, agencyId: 'ag1', employeeId: 'e1' });
    expect(db.visitPlan.findMany.mock.calls[0][0].where).toMatchObject({ employeeId: 'e1', agencyId: 'ag1' }); // the week strip
    expect(out.agency).toEqual({ id: 'ag1', code: 'AG1', name: 'Siam Homes' });
    expect(out.range).toEqual({ from: '2026-08-01', to: '2026-08-31' });
  });

  it('CONTROL - no agency: the wheres are what they were, and no agency is looked up', async () => {
    const { s, db } = make();
    const out: any = await s.sellerPerformance('e1', 2026, 8);
    expect(db.visitPlan.groupBy.mock.calls[0][0].where).toEqual({ ...physicalVisitWhere(), planDate: { gte: AUG.gte, lt: AUG.lt } });
    expect(db.agencyAssignment.groupBy.mock.calls[0][0].where).toEqual({ isActive: true });
    expect(db.agency.findUnique).not.toHaveBeenCalled();
    expect(out.agency).toBeNull();
    expect(out.range).toEqual({ from: '2026-08-01', to: '2026-08-31' });
    // the donut is counted the way it always was: 3 visits covered, 1 visit one, the third none
    expect(out.pipeline).toEqual({ pass: 1, partial: 1, none: 1, total: 3 });
  });
});

describe('the records behind a figure', () => {
  it('visits: the visits that seller made (keyed as a visit), in the window and agency of the figure', async () => {
    const plan = (id: string) => ({ id, planDate: D('2026-08-05T00:00:00Z'), planTime: '10:00', status: 'done', agency: { id: 'ag1', code: 'AG1', name: 'Siam' }, employee: { id: 'e1', name: 'Anna' }, report: null });
    const { s, db } = make();
    db.visitPlan.findMany.mockResolvedValue([plan('p1'), plan('p2')]);
    const out: any = await s.sellerPerformanceRecords(boss, { employeeId: 'e1', figure: 'visits', from: '2026-08-01', to: '2026-08-31', agencyId: 'ag1' });
    expect(db.visitPlan.findMany.mock.calls[0][0].where).toEqual({ ...physicalVisitWhere(), planDate: { gte: AUG.gte, lt: AUG.lt }, agencyId: 'ag1', employeeId: 'e1' });
    expect(out.rows.map((r: any) => [r.id, r.agency, r.seller])).toEqual([['p1', 'AG1 Siam', 'Anna'], ['p2', 'AG1 Siam', 'Anna']]);
    expect(out.range).toEqual({ from: '2026-08-01', to: '2026-08-31' });
  });

  it('new agencies: the ones the seller added, by the instants of the window', async () => {
    const { s, db } = make();
    const out: any = await s.sellerPerformanceRecords(boss, { employeeId: 'e1', figure: 'new_agencies', year: 2026, month: 8 });
    expect(db.agency.findMany.mock.calls[0][0].where).toEqual({ createdAt: { gte: AUG.instantGte, lt: AUG.instantLt }, addedById: 'e1' });
    expect(out.rows).toEqual([expect.objectContaining({ agencyId: 'ag9', name: 'New One', addedAt: '2026-08-05T03:00:00.000Z' })]);
  });

  it('coverage: each assigned agency with its visits and slice; a slice keeps its own agencies', async () => {
    const { s } = make();
    const all: any = await s.sellerPerformanceRecords(boss, { employeeId: 'e1', figure: 'coverage', year: 2026, month: 8 });
    expect(all.rows.map((r: any) => [r.agencyId, r.visits, r.bucket])).toEqual([['ag1', 3, 'pass'], ['ag2', 1, 'partial'], ['ag3', 0, 'none']]);
    const none: any = await s.sellerPerformanceRecords(boss, { employeeId: 'e1', figure: 'coverage', bucket: 'none', year: 2026, month: 8 });
    expect(none.rows.map((r: any) => r.agencyId)).toEqual(['ag3']);
  });

  it('NEGATIVE - nobody, an unknown figure or slice is refused before anything is read', async () => {
    const { s, db } = make();
    await expect(s.sellerPerformanceRecords(boss, { figure: 'visits' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(s.sellerPerformanceRecords(boss, { employeeId: 'e1', figure: 'everything' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(s.sellerPerformanceRecords(boss, { employeeId: 'e1', figure: 'coverage', bucket: 'half' })).rejects.toBeInstanceOf(BadRequestException);
    expect(db.visitPlan.findMany).not.toHaveBeenCalled();
  });

  it('NEGATIVE - a reader who sees only their own work cannot open a colleague\'s records', async () => {
    const own = { employeeIdFor: async () => 'e2' };
    const { s, db } = make({}, own);
    await expect(s.sellerPerformanceRecords({ id: 'u-bob', role: 'closer' } as never, { employeeId: 'e1', figure: 'visits' }))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(db.visitPlan.findMany).not.toHaveBeenCalled();
    // CONTROL - their own open
    await expect(s.sellerPerformanceRecords({ id: 'u-bob', role: 'closer' } as never, { employeeId: 'e2', figure: 'visits' })).resolves.toMatchObject({ rows: [] });
  });

  it('a team leader opens a member\'s records', async () => {
    const lead = { employeeIdFor: async () => 'e2' };
    const { s } = make({
      team: { findMany: jest.fn().mockResolvedValue([{ id: 't1' }]) },
      employee: { findMany: jest.fn(async ({ where }: any) => (where?.teamId ? [{ id: 'e1', userId: 'u-anna' }, { id: 'e2', userId: 'u-bob' }] : SELLERS)) },
    }, lead);
    await expect(s.sellerPerformanceRecords({ id: 'u-bob', role: 'closer' } as never, { employeeId: 'e1', figure: 'visits' })).resolves.toMatchObject({ figure: 'visits' });
  });
});

describe('routed and shown', () => {
  it('the records route is a GET beside the page\'s own, for the same roles', () => {
    const ctl = API('scheduling', 'scheduling.controller.ts');
    expect(ctl).toMatch(/@Roles\('admin', 'closer'\)\s*\n\s*@Get\('seller-performance\/records'\)/);
    expect(ctl).toContain('this.service.sellerPerformance(employeeId, toInt(y), toInt(m), from, to, ids, agencyId)');
  });

  it('the page fills a lone date, so a start or an end alone is no longer read as the whole month', () => {
    const page = WEB('pages', 'SellerPerformancePage.tsx');
    expect(page).toContain('if (startDate && !endDate) params.to = startDate > today ? startDate : today;');
    expect(page).toContain("if (endDate && !startDate) params.from = `${endDate.slice(0, 7)}-01`;");
    // and says which days it counted
    expect(page).toContain('Counted {data.range.from === data.range.to');
  });

  it('the page searches by agency, and every figure opens its records', () => {
    const page = WEB('pages', 'SellerPerformancePage.tsx');
    expect(page).toContain("api.get<{ items: AgencyOption[] }>('/agencies/picker'");
    expect(page).toContain('if (agency) params.agencyId = agency.id;');
    expect(page).toContain("openRecords(sel.id, sel.name, 'visits', 'Visits done', kpis.visitsDone)");
    expect(page).toContain("openRecords(sel.id, sel.name, 'new_agencies'");
    expect(page).toContain("openRecords(sel.id, sel.name, 'coverage', l, v, slice)");
    expect(page).toContain("openRecords(r.employeeId, r.name, 'visits', 'Visits done', r.visitsDone)");
    // the name in the leaderboard shows that seller's figures
    expect(page).toContain('onClick={() => { setSelId(r.employeeId);');
    const dlg = WEB('components', 'SellerPerformanceRecords.tsx');
    expect(dlg).toContain("'/scheduling/seller-performance/records'");
    // the agencies figure is the Dashboard's own list of it, not a second one
    expect(dlg).toContain("api.get<AgencyRow[]>('/dashboard/seller-agencies'");
    expect(dlg).toContain('<ActivityPlanTable rows={answer.rows}');
  });
});
