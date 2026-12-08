import { readFileSync } from 'fs';
import { join } from 'path';
import { bangkokToday } from '../../src/common/day-range';
import { inList, staffTaskState, STAFF_TASK_LISTS } from '../../src/management/staff-tasks.rules';
import { StaffTasksController } from '../../src/management/staff-tasks.controller';
import { StaffTasksService } from '../../src/management/staff-tasks.service';
import { MENU } from '../../../web/src/pages/management/mgmt';
import { planGroupOf, planGroups } from '../../../web/src/pages/management/taskPlan';

/**
 * Sellers' tasks by name and period (owner, 2026-12-08: "see also our sellers task we can search they
 * name and see how many total they have ... how many pending and how many completed, as of today or
 * this week or yesterday, or by month, or from this date to this date").
 */
type Row = Record<string, any>;
const DAY = 86_400_000;
const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe('which days a task belongs to', () => {
  const T = '2026-12-08';
  const on = (t: Row, from: string, to = from) => staffTaskState({ status: 'pending', carryCount: 0, ...t } as never, from, to, T);

  it('completed: the Bangkok day it was finished, whenever it was due', () => {
    // 00:30 on the 8th in Bangkok is still the 7th in UTC
    const t = { status: 'done', dueDate: d('2026-11-30'), doneAt: new Date('2026-12-07T17:30:00Z') };
    expect([on(t, '2026-12-07'), on(t, '2026-12-08'), on(t, '2026-11-30')]).toEqual([null, 'completed', null]);
    // an old row closed without the moment
    expect(on({ status: 'done', dueDate: d('2026-11-30'), doneAt: null }, '2026-11-30')).toBe('completed');
    expect(on({ status: 'done', dueDate: null, doneAt: null }, T)).toBeNull();
  });

  it('pending: on the day it is due', () => {
    const t = { dueDate: d('2026-12-10') };
    expect([on(t, T), on(t, '2026-12-10'), on(t, '2026-12-07', '2026-12-13')]).toEqual([null, 'pending', 'pending']);
  });

  it('late: every day since it was first due, though the nightly job moved its date onto today', () => {
    const t = { dueDate: d(T), carryCount: 3 }; // first due on the 5th
    expect(['2026-12-04', '2026-12-05', '2026-12-07', T, '2026-12-09'].map((x) => on(t, x))).toEqual([null, 'overdue', 'overdue', 'overdue', null]);
    // not rolled yet (before tonight's job): still late today
    expect(on({ dueDate: d('2026-12-07') }, T)).toBe('overdue');
  });

  it('no due date: in hand now; cancelled: never', () => {
    expect([on({ dueDate: null }, T), on({ dueDate: null }, '2026-12-07')]).toEqual(['pending', null]);
    expect(on({ status: 'cancelled', dueDate: d(T), carryCount: 2 }, T)).toBeNull();
  });

  it('pending opens the overdue ones too, as its figure counts them', () => {
    expect(STAFF_TASK_LISTS.map((l) => (['completed', 'overdue', 'pending'] as const).filter((s) => inList(s, l))))
      .toEqual([['completed', 'overdue', 'pending'], ['overdue', 'pending'], ['overdue'], ['completed']]);
  });
});

/** Just enough of Prisma's `where` to run the real filter against rows. */
function holds(value: any, c: any): boolean {
  const n = (x: any) => (x instanceof Date ? x.getTime() : x ?? null);
  if (c === null || typeof c !== 'object' || c instanceof Date) return n(value) === n(c);
  return Object.entries(c).every(([op, x]: [string, any]) => {
    switch (op) {
      case 'in': return x.includes(value);
      case 'notIn': return !x.includes(value);
      case 'has': return value.includes(x);
      case 'hasSome': return x.some((e: unknown) => value.includes(e));
      case 'lt': return value != null && n(value) < n(x);
      case 'gte': return value != null && n(value) >= n(x);
      case 'gt': return value != null && n(value) > n(x);
      default: throw new Error(`no rule for ${op}`);
    }
  });
}
const matches = (row: Row, where: Row): boolean => Object.entries(where).every(([k, v]) =>
  k === 'OR' ? v.some((w: Row) => matches(row, w)) : k === 'AND' ? v.every((w: Row) => matches(row, w)) : holds(row[k], v));

const TODAY = bangkokToday();
const day = (n: number) => new Date(d(TODAY).getTime() + n * DAY);
const ymd = (n: number) => day(n).toISOString().slice(0, 10);
const noon = (n: number) => new Date(day(n).getTime() + 5 * 3600_000);

const PEOPLE = [{ id: 'e-ann', name: 'Ann' }, { id: 'e-ben', name: 'Ben' }, { id: 'e-cat', name: 'Cat' }];
const task = (id: string, who: string[], t: Row = {}) => ({
  id, assignedToId: who[0], assigneeIds: who, status: 'pending', dueDate: null, carryCount: 0, doneAt: null, privateOwnerId: null, createdById: 'u-x', ...t,
});
const TASKS = [
  task('late', ['e-ann'], { dueDate: day(0), carryCount: 2 }),
  task('today', ['e-ann'], { dueDate: day(0) }),
  task('shared', ['e-ann', 'e-ben'], { dueDate: day(0) }),
  task('done-today', ['e-ben'], { status: 'done', doneAt: noon(0), dueDate: day(-9) }),
  task('done-yesterday', ['e-ann'], { status: 'done', doneAt: noon(-1) }),
  task('next-month', ['e-ann'], { dueDate: day(40) }),
  task('cancelled', ['e-ann'], { status: 'cancelled', dueDate: day(0) }),
  task('private', ['e-ann'], { dueDate: day(0), privateOwnerId: 'e-ann', createdById: 'u-ann' }),
];

function world(level = 'company', tasks: Row[] = TASKS, team: string[] | null = ['e-ben']) {
  const asked: Row[] = [];
  const prisma = {
    employee: {
      findFirst: async () => ({ id: 'e-me', directReports: [] }),
      findMany: async (a: Row) => { asked.push(a.where); return PEOPLE.filter((p) => !a.where.id || a.where.id.in.includes(p.id)); },
    },
    task: { findMany: async (a: Row) => tasks.filter((t) => matches(t, a.where)) },
  };
  const visibility = { levelFor: async () => level, teamEmployeeIds: async () => team, employeeIdFor: async () => 'e-ann' };
  const management = { rowsById: async (ids: string[]) => ids.map((id) => ({ id })) };
  // faces, texts and dates are added to the rows this service found: task-board.spec.ts
  const extras = { add: async (rows: Row[]) => rows };
  return { svc: new StaffTasksService(prisma as never, visibility as never, management as never, extras as never), asked };
}
const ME = { id: 'u-me', role: 'manager' } as never;
const ids = (r: { rows: Row[] }) => r.rows.map((x) => x.id);

describe('GET /management/staff-tasks', () => {
  it('counts each person; a shared task is one for each of them and one in the total', async () => {
    const s = await world().svc.summary(ME, {});
    expect(s).toMatchObject({ from: TODAY, to: TODAY, all: { total: 4, pending: 3, overdue: 1, completed: 1 } });
    expect(s.people.map((p) => [p.name, p.total, p.pending, p.overdue, p.completed])).toEqual([
      ['Ann', 3, 3, 1, 0], ['Ben', 2, 1, 0, 1], ['Cat', 0, 0, 0, 0],
    ]);
  });

  it('yesterday: what was finished then, and what was already late', async () => {
    const s = await world().svc.summary(ME, { from: ymd(-1), to: ymd(-1) });
    expect(s.all).toEqual({ total: 2, pending: 1, overdue: 1, completed: 1 });
  });

  it('every number opens a list of exactly that many tasks', async () => {
    const { svc } = world();
    for (const [from, to] of [[0, 0], [-1, -1], [-3, 3], [-30, 60]]) {
      const q = { from: ymd(from), to: ymd(to) };
      const s = await svc.summary(ME, q);
      for (const list of STAFF_TASK_LISTS) {
        expect((await svc.list(ME, { ...q, list })).total).toBe(s.all[list]);
        for (const p of s.people) expect((await svc.list(ME, { ...q, list, employeeId: p.employeeId })).total).toBe(p[list]);
      }
    }
  });

  it('late first, then due, then finished; a task kept private from me is not there', async () => {
    const { svc } = world();
    expect(ids(await svc.list(ME, {}))).toEqual(['late', 'shared', 'today', 'done-today']);
    expect(ids(await svc.list(ME, { employeeId: 'e-ann', list: 'overdue' }))).toEqual(['late']);
  });

  it('a team leader gets their own team, whoever they ask for; with no team, nobody', async () => {
    const { svc } = world('team');
    expect((await svc.summary(ME, {})).people.map((p) => p.name)).toEqual(['Ben']);
    expect(await svc.list(ME, { employeeId: 'e-ann' })).toEqual({ total: 0, rows: [] });
    expect((await world('team', TASKS, null).svc.summary(ME, {})).people).toEqual([]);
    expect(Reflect.getMetadata('roles', StaffTasksController)).toEqual(['admin', 'manager', 'super_admin', 'closer']);
  });

  it('refuses days that are not days, a range the wrong way round or over a year, and an unknown list', async () => {
    const { svc } = world();
    for (const q of [{ from: '2026-02-30' }, { from: 'today' }, { from: '2026-12-08', to: '2026-12-01' }, { from: '2025-01-01', to: '2026-12-01' }]) {
      await expect(svc.summary(ME, q)).rejects.toThrow();
    }
    await expect(svc.list(ME, { list: 'all' })).rejects.toThrow('total, pending');
  });

  // the database narrows first and the rule decides: the narrowing must never lose a task the rule wants
  it('the database filter keeps every task the rule counts', async () => {
    const tasks: Row[] = [];
    for (const status of ['pending', 'in_progress', 'overdue', 'done', 'cancelled']) {
      for (const due of [null, -40, -3, -1, 0, 1, 5]) {
        for (const carryCount of [0, 2, 10]) {
          for (const done of [null, -3, 0]) {
            tasks.push(task(`${status}/${due}/${carryCount}/${done}`, ['e-ann'], {
              status, carryCount, dueDate: due === null ? null : day(due), doneAt: done === null ? null : noon(done),
            }));
          }
        }
      }
    }
    const { svc } = world('company', tasks);
    for (const [a, b] of [[0, 0], [-1, -1], [-4, -2], [1, 6], [-60, 60]]) {
      const wanted = tasks.filter((t) => staffTaskState(t as never, ymd(a), ymd(b), TODAY));
      expect(wanted.length).toBeGreaterThan(0);
      expect((await svc.summary(ME, { from: ymd(a), to: ymd(b) })).all.total).toBe(wanted.length);
    }
  });
});

describe('My task plan', () => {
  it('is the first box of Management, and open to everybody', () => {
    expect(MENU[0]).toMatchObject({ label: 'My task plan', to: '/management/my-tasks', everyone: true });
    expect(MENU[1].to).toBe('/management');
  });

  it('puts each task under the day it has to be done', () => {
    const T = '2026-12-08'; // a Tuesday: the week ends on Sunday the 13th
    const at = (dueDate: string | null, overdueDays = 0) => planGroupOf({ dueDate, overdueDays }, T);
    expect(at(T, 2)).toBe('overdue'); // rolled onto today, and still late
    expect(['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-13', '2026-12-14', null].map((x) => at(x)))
      .toEqual(['today', 'tomorrow', 'week', 'week', 'later', 'none']);
    expect(at('2026-12-09T00:00:00.000Z')).toBe('tomorrow');
    // on a Sunday the week is over tomorrow
    expect([planGroupOf({ dueDate: '2026-12-14', overdueDays: 0 }, '2026-12-13'), planGroupOf({ dueDate: '2026-12-15', overdueDays: 0 }, '2026-12-13')]).toEqual(['tomorrow', 'later']);
  });

  it('shows only the groups that have tasks, and loses none', () => {
    const tasks = [{ id: 1, dueDate: null, overdueDays: 0 }, { id: 2, dueDate: '2026-12-08', overdueDays: 1 }, { id: 3, dueDate: '2026-12-08', overdueDays: 0 }];
    expect(planGroups(tasks, '2026-12-08').map((g) => [g.label, g.tasks.map((t) => t.id)])).toEqual([['Overdue', [2]], ['Today', [3]], ['No due date', [1]]]);
  });
});

describe('the pages', () => {
  const web = (...p: string[]) => readFileSync(join(__dirname, '../../../web/src', ...p), 'utf8');
  it('All tasks has the view, and the two forms ask who can see a task', () => {
    expect(web('pages', 'management', 'ManagementTasks.tsx')).toContain('<StaffTasks');
    for (const f of [['components', 'AddTaskDialog.tsx'], ['pages', 'management', 'AssignTaskWizard.tsx']]) expect(web(...f)).toContain('<TaskVisibilityField');
    expect(web('components', 'task', 'TaskVisibility.tsx')).toContain("'/tasks/visibility'");
  });
});
