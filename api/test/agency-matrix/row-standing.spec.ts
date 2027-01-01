import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { AgencyMatrixService } from '../../src/agency-matrix/agency-matrix.service';
import { SELLER_UNKNOWN_NAME, rowStandings } from '../../src/agency-matrix/row-standing.rules';

/**
 * Sales asked why their Agency Matrix shows agencies that are not on their list (owner, 2026-12-27:
 * "show that this agency is not under their list but mention what they should follow"). Those rows
 * come from tasks given to the seller under another seller's agency. Each row now says where it
 * stands - the seller's own, as co-seller, or not on their list and there to follow up a task - with
 * who looks after it and what to follow. The rule is held to the letter, then the grid is driven with
 * fakes, then the page is read for the marks it draws.
 */

const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const read = (...p: string[]) => readFileSync(repo(...p), 'utf8');

const row = (agencyId: string, employeeId: string, o: Record<string, unknown> = {}) => ({
  agencyId, employeeId, role: 'main', isActive: true, assignedAt: new Date('2026-01-01T00:00:00Z'), position: 'sales', ...o,
});
const task = (agencyId: string, taskId: string, o: Record<string, unknown> = {}) => ({
  agencyId, taskId, title: 'Schedule follow-up for the office visit', dueDate: '2026-12-28', customerName: null, done: false, ...o,
});
const names = new Map([['me', 'Thomas'], ['main-2', 'Somchai'], ['co-2', 'Bee'], ['main-1', 'Nok']]);

describe('where each Matrix row stands — rowStandings', () => {
  it('an agency on the seller\'s list is their own; one they hold as co-seller says co, with the main seller', () => {
    const out = rowStandings({
      viewerId: 'me', agencyIds: ['ag-1', 'ag-co'], listed: new Set(['ag-1', 'ag-co']), names, tasks: [],
      sellerRows: [row('ag-1', 'me'), row('ag-co', 'main-1'), row('ag-co', 'me', { role: 'co', assignedAt: new Date('2026-03-01') })],
    });
    expect(out.get('ag-1')).toEqual({ standing: 'own', sellers: [{ employeeId: 'me', name: 'Thomas', seat: 'main' }] });
    expect(out.get('ag-co')).toEqual({
      standing: 'co',
      sellers: [{ employeeId: 'main-1', name: 'Nok', seat: 'main' }, { employeeId: 'me', name: 'Thomas', seat: 'co' }],
    });
  });

  it('an agency on the grid only through a task is not on the list: who looks after it, and what to follow, soonest first, each task once', () => {
    const out = rowStandings({
      viewerId: 'me', agencyIds: ['ag-2'], listed: new Set(['ag-1']), names,
      sellerRows: [row('ag-2', 'main-2'), row('ag-2', 'co-2', { role: 'co' })],
      tasks: [
        task('ag-2', 't-late', { dueDate: '2026-12-30', title: 'Call back' }),
        task('ag-2', 't-soon', { customerName: ' Mr Lee ' as never, done: true }),
        task('ag-2', 't-soon'),
        task('ag-9', 't-other'),
      ],
    });
    expect(out.get('ag-2')).toEqual({
      standing: 'follow',
      sellers: [{ employeeId: 'main-2', name: 'Somchai', seat: 'main' }, { employeeId: 'co-2', name: 'Bee', seat: 'co' }],
      follow: [
        { taskId: 't-soon', title: 'Schedule follow-up for the office visit', dueDate: '2026-12-28', customerName: ' Mr Lee ', done: true },
        { taskId: 't-late', title: 'Call back', dueDate: '2026-12-30', customerName: null, done: false },
      ],
    });
  });

  it('a support manager is never named as the seller; a lone co-seller is the main seller; a missing name still reads', () => {
    const out = rowStandings({
      viewerId: 'me', agencyIds: ['ag-3', 'ag-4'], listed: new Set(), tasks: [], names: new Map(),
      sellerRows: [
        row('ag-3', 'asm-1', { position: 'agency_support_manager' }),
        row('ag-4', 'x-1', { role: 'co' }),
      ],
    });
    expect(out.get('ag-3')).toEqual({ standing: 'follow', sellers: [], follow: [] });
    expect(out.get('ag-4')!.sellers).toEqual([{ employeeId: 'x-1', name: SELLER_UNKNOWN_NAME, seat: 'main' }]);
  });

  it('an onboarding the seller runs or took part in, at an agency that is not theirs, is a reason to follow it; on their own row it adds nothing', () => {
    const out = rowStandings({
      viewerId: 'me', agencyIds: ['ag-1', 'ag-5'], listed: new Set(['ag-1']), names, tasks: [],
      sellerRows: [row('ag-1', 'me'), row('ag-5', 'main-2')], onboarding: new Set(['ag-1', 'ag-5']),
    });
    expect(out.get('ag-5')).toEqual({ standing: 'follow', sellers: [{ employeeId: 'main-2', name: 'Somchai', seat: 'main' }], follow: [], onboarding: true });
    expect(out.get('ag-1')).toEqual({ standing: 'own', sellers: [{ employeeId: 'me', name: 'Thomas', seat: 'main' }] });
  });

  it('several co-sellers (owner, 2026-12-28): every one is named, in order, and the 2nd or 3rd co-seller\'s row says co too', () => {
    const at = (d: string) => ({ role: 'co', assignedAt: new Date(d) });
    const sellerRows = [
      row('ag-many', 'main-1'),
      row('ag-many', 'co-2', at('2026-02-01')),
      row('ag-many', 'me', at('2026-04-01')),
      row('ag-many', 'co-3', at('2026-03-01')),
    ];
    const out = rowStandings({ viewerId: 'me', agencyIds: ['ag-many'], listed: new Set(['ag-many']), names, tasks: [], sellerRows });
    expect(out.get('ag-many')).toEqual({
      standing: 'co',
      sellers: [
        { employeeId: 'main-1', name: 'Nok', seat: 'main' },
        { employeeId: 'co-2', name: 'Bee', seat: 'co' },
        { employeeId: 'co-3', name: SELLER_UNKNOWN_NAME, seat: 'co' },
        { employeeId: 'me', name: 'Thomas', seat: 'co' },
      ],
    });
    // The main seller of the same agency: their own.
    expect(rowStandings({ viewerId: 'main-1', agencyIds: ['ag-many'], listed: new Set(['ag-many']), names, tasks: [], sellerRows }).get('ag-many')!.standing).toBe('own');
    // Not on the list: all of them are still named as the ones who look after it.
    const follow = rowStandings({ viewerId: 'x', agencyIds: ['ag-many'], listed: new Set(), names, tasks: [], sellerRows }).get('ag-many')!;
    expect(follow.standing).toBe('follow');
    expect(follow.sellers!.map((x) => x.employeeId)).toEqual(['main-1', 'co-2', 'co-3', 'me']);
  });

  it('NEGATIVE - a person with two rows on one agency is named once, as main seller, and their row is their own', () => {
    const out = rowStandings({
      viewerId: 'me', agencyIds: ['ag-dup'], listed: new Set(['ag-dup']), names, tasks: [],
      sellerRows: [row('ag-dup', 'me'), row('ag-dup', 'me', { role: 'co', assignedAt: new Date('2026-05-01') }), row('ag-dup', 'co-2', { role: 'co' })],
    });
    expect(out.get('ag-dup')).toEqual({
      standing: 'own',
      sellers: [{ employeeId: 'me', name: 'Thomas', seat: 'main' }, { employeeId: 'co-2', name: 'Bee', seat: 'co' }],
    });
  });

  it('NEGATIVE - when the sellers could not be read, no row claims that nobody looks after it', () => {
    const out = rowStandings({ viewerId: 'me', agencyIds: ['ag-1', 'ag-2'], listed: new Set(['ag-1']), sellerRows: null, names, tasks: [task('ag-2', 't1')] });
    expect(out.get('ag-1')).toEqual({ standing: 'own' });
    expect(out.get('ag-2')).toEqual({ standing: 'follow', follow: [expect.objectContaining({ taskId: 't1' })] });
    expect('sellers' in out.get('ag-2')!).toBe(false);
  });
});

// ── the grid, driven with fakes ───────────────────────────────────────────────────────────────

const SELLER = { id: 'u-me', role: 'sales', activeRole: 'sales', employeeId: 'me', name: 'Thomas' } as any;
const DAY = '2026-12-28';
const D = new Date(`${DAY}T00:00:00.000Z`);
const AG = (id: string, name: string) => ({ id, code: id.toUpperCase(), name, phone: null, officeType: 'physical_office' });

function db(opts: { tasks?: any[]; namesDown?: boolean } = {}) {
  const sellerRows = [
    { agencyId: 'ag-1', employeeId: 'me', role: 'main', isActive: true, assignedAt: new Date('2026-01-01'), employee: { position: 'sales' } },
    { agencyId: 'ag-b', employeeId: 'main-2', role: 'main', isActive: true, assignedAt: new Date('2026-01-01'), employee: { position: 'sales' } },
    { agencyId: 'ag-a', employeeId: 'main-2', role: 'main', isActive: true, assignedAt: new Date('2026-01-01'), employee: { position: 'sales' } },
  ];
  return {
    employee: {
      findUnique: jest.fn().mockResolvedValue({ id: 'me', name: 'Thomas', code: 'T1', userId: 'u-me' }),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: opts.namesDown
        ? jest.fn().mockRejectedValue(new Error('down'))
        : jest.fn().mockResolvedValue([{ id: 'me', name: 'Thomas' }, { id: 'main-2', name: 'Somchai' }]),
    },
    agency: { findMany: jest.fn().mockResolvedValue([]) },
    agencyAssignment: {
      findMany: jest.fn(({ where }: any) => Promise.resolve(where?.agencyId
        ? sellerRows.filter((r) => where.agencyId.in.includes(r.agencyId))
        : [{ agency: AG('ag-1', 'Asian Capital') }])),
      count: jest.fn().mockResolvedValue(1),
      findFirst: jest.fn().mockResolvedValue({ employeeId: 'me' }),
    },
    agencyActivityMark: { findMany: jest.fn().mockResolvedValue([]) },
    visitPlan: { findMany: jest.fn().mockResolvedValue([]) },
    appointment: { findMany: jest.fn().mockResolvedValue([]) },
    task: { findMany: jest.fn().mockResolvedValue(opts.tasks ?? []) },
    taskAssignee: { findMany: jest.fn().mockResolvedValue([]) },
  } as any;
}

function make(prisma: any, onboarding?: any) {
  const visibility = { levelFor: jest.fn(async () => 'self'), teamEmployeeIds: jest.fn(async () => null) } as any;
  const svc = new AgencyMatrixService(prisma, {} as any, { emitChange: jest.fn() } as any, visibility, undefined, onboarding);
  jest.spyOn(svc as any, 'workingDays').mockResolvedValue([DAY]);
  return svc;
}

const tk = (id: string, agency: ReturnType<typeof AG>, o: Record<string, unknown> = {}) => ({
  id, agencyId: agency.id, dueDate: D, tag: 'follow_up_agency', title: 'Schedule Follow-Up for the Office Visit', status: 'todo',
  customerName: 'Mr Lee', createdAt: new Date('2026-12-20T03:00:00Z'), agency, ...o,
});

describe('the seller\'s grid', () => {
  it('lists their own agencies first, then the ones not on their list by name, each marked, with who looks after it and the task to follow', async () => {
    const tasks = [tk('t-b', AG('ag-b', 'Royce Real Estate')), tk('t-a', AG('ag-a', 'IBG Property')), tk('t-own', AG('ag-1', 'Asian Capital'))];
    const res: any = await make(db({ tasks })).getMatrix(SELLER, { start: DAY, days: 1 });
    expect(res.agencies.map((a: any) => [a.id, a.standing])).toEqual([['ag-1', 'own'], ['ag-a', 'follow'], ['ag-b', 'follow']]);
    const ibg = res.agencies.find((a: any) => a.id === 'ag-a');
    expect(ibg.sellers).toEqual([{ employeeId: 'main-2', name: 'Somchai', seat: 'main' }]);
    expect(ibg.follow).toEqual([{ taskId: 't-a', title: 'Schedule Follow-Up for the Office Visit', dueDate: DAY, customerName: 'Mr Lee', done: false }]);
    // the seller's own row carries no follow list: its task is just a cell, as before
    expect(res.agencies[0].follow).toBeUndefined();
    // the task cells are unchanged
    expect(res.marks.map((m: any) => m.id).sort()).toEqual(['tk:t-a', 'tk:t-b', 'tk:t-own']);
  });

  it('an agency there only through the seller\'s onboarding is sorted in with the others and marked as their onboarding', async () => {
    const onboarding = {
      onMatrix: jest.fn(async () => ({ agencies: [AG('ag-c', 'Alan Bolton')], rows: [{ agencyId: 'ag-c', employeeId: 'me', phase: 2 }], cells: [] })),
    };
    const res: any = await make(db({ tasks: [tk('t-b', AG('ag-b', 'Royce Real Estate'))] }), onboarding).getMatrix(SELLER, { start: DAY, days: 1 });
    expect(res.agencies.map((a: any) => [a.id, a.standing, a.onboarding])).toEqual([
      ['ag-1', 'own', undefined], ['ag-c', 'follow', true], ['ag-b', 'follow', undefined],
    ]);
    expect(res.agencies[1].sellers).toEqual([]);
    expect(res.onboarding.rows).toHaveLength(1);
  });

  it('a failing read of who looks after them still opens the grid, the rows still marked as not on the list', async () => {
    const res: any = await make(db({ tasks: [tk('t-a', AG('ag-a', 'IBG Property'))], namesDown: true })).getMatrix(SELLER, { start: DAY, days: 1 });
    expect(res.agencies.map((a: any) => [a.id, a.standing, a.sellers])).toEqual([['ag-1', 'own', undefined], ['ag-a', 'follow', undefined]]);
  });

  it('with no tasks, every row is the seller\'s own and nothing else is read into it', async () => {
    const res: any = await make(db()).getMatrix(SELLER, { start: DAY, days: 1 });
    expect(res.agencies).toEqual([expect.objectContaining({ id: 'ag-1', standing: 'own' })]);
  });
});

// ── the page ───────────────────────────────────────────────────────────────────────────────

describe('the Matrix page marks the rows that are not on the seller\'s list', () => {
  const page = read('web', 'src', 'pages', 'AgencyMatrixPage.tsx');
  const comp = read('web', 'src', 'components', 'MatrixRowStanding.tsx');

  it('on the phone and on the desktop: the heading over them, the chip on each, who looks after it and what to follow', () => {
    expect(page.match(/<RowStandingChip row=\{ag\} \/>/g)).toHaveLength(2);
    expect(page).toContain('<FollowLines row={ag} onChanged={load} />');
    expect(page).toContain('<FollowLines row={ag} compact onChanged={load} />');
    expect(page.match(/followStartsAt\(ri\) && /g)).toHaveLength(2);
    expect(page).toContain('<FollowHeading count={shownFollow} />');
    expect(comp).toContain("export const NOT_ON_LIST = 'Not on your list';");
    expect(comp).toContain("'Looked after by'");
    expect(comp).toContain("'No seller looks after this agency'");
    expect(comp).toContain('nav(`/management/tasks/${t.taskId}`);');
    expect(comp).toContain("export const ONBOARDING_LINE = 'Your onboarding of this agency';");
  });

  it('the office counts are the seller\'s own agencies; the others are counted apart', () => {
    expect(page).toContain('if (!isFollowRow(a)) c[officeKey(a.officeType)] += 1;');
    expect(page.match(/\{followCount > 0 && \(/g)).toHaveLength(2);
  });

  it('each task to follow up has the Update box beside it, and the Matrix reloads after it (quick-task-update)', () => {
    expect(comp).toContain("import TaskQuickUpdate from './task/TaskQuickUpdate';");
    expect(comp).toContain("<TaskQuickUpdate taskId={t.taskId} title={t.title} variant={compact ? 'icon' : 'button'} onChanged={onChanged} />");
  });

  it('the search finds the rows by these words too', () => {
    expect(page).toContain('...standingSearchText(ag),');
  });

  it('staff are drawn with their faces', () => {
    expect(comp).toContain('<StaffNames dense={compact}');
    expect(comp).toContain('<StaffName inline variant="caption" size={18} name={main.name} employeeId={main.employeeId} />');
  });
});
