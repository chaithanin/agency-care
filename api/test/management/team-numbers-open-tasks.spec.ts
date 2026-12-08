import { readFileSync } from 'fs';
import { join } from 'path';
import { MGMT_TASKS, ManagementService } from '../../src/management/management.service';
import { seenTaskWhere } from '../../src/task/task-private.rules';

/**
 * The numbers on a Team card open the tasks behind them (owner, 2026-12-01: "when we click on the
 * number it needs to open the task so we can see the data ... open the task and update it or add
 * comments").
 *
 * The card counts a person's tasks as lead OR co-assignee (peopleOn), by EMPLOYEE id. The old
 * "See all tasks" searched the list by name, which matched only `assignedTo.name` - the lead - so a
 * co-assignee's tasks were counted on the card and missing from the list it opened.
 */

type Row = Record<string, any>;

function make(myEmp: Row | null = { id: 'e-me' }) {
  const queries: Row[] = [];
  const prisma = {
    task: { findMany: async (a: Row) => { queries.push(a); return []; } },
    employee: { findFirst: async () => myEmp },
    user: { findMany: async () => [] },
  };
  return { svc: new ManagementService(prisma as never, {} as never, {} as never), queries };
}

const MANAGER = { id: 'u-boss', name: 'Nina', role: 'manager', activeRole: 'manager' } as never;
const SALES = { id: 'u-bob', name: 'Bob', role: 'sales', activeRole: 'sales' } as never;
// after the board rule comes who may see a private task (task-private.spec.ts)
const seen = (userId: string, employeeId: string) => seenTaskWhere({ userId, employeeId, reportIds: [] });
const onTask = (id: string) => ({ OR: [{ assignedToId: id }, { assigneeIds: { has: id } }] });
// `overdue` joined on 2026-12-01: a task in that (older) status is open work
const OPEN = ['pending', 'in_progress', 'waiting', 'submitted', 'overdue'];

describe('GET /management/tasks?employeeId= - one person\'s tasks', () => {
  it('matches the person as lead OR one of the people on the task', async () => {
    const { svc, queries } = make();
    await svc.list(MANAGER, 'all', '', 'e-anna');
    expect(queries[0].where.AND).toEqual([MGMT_TASKS, seen('u-boss', 'e-me'), onTask('e-anna')]);
  });

  it('no employeeId = no narrowing (the list as before)', async () => {
    const { svc, queries } = make();
    await svc.list(MANAGER, 'all', '');
    expect(queries[0].where.AND).toEqual([MGMT_TASKS, seen('u-boss', 'e-me')]);
  });

  it('only narrows: somebody who is not a manager still sees no more than their own tasks', async () => {
    const { svc, queries } = make({ id: 'e-bob' });
    await svc.list(SALES, 'all', '', 'e-anna');
    expect(queries[0].where.AND).toEqual([MGMT_TASKS, seen('u-bob', 'e-bob'), onTask('e-bob'), onTask('e-anna')]);
  });

  it('a search still works next to it - its OR does not replace the person\'s OR', async () => {
    const { svc, queries } = make();
    await svc.list(MANAGER, 'all', 'harmonia', 'e-anna');
    const w = queries[0].where;
    expect(w.AND).toEqual([MGMT_TASKS, seen('u-boss', 'e-me'), onTask('e-anna')]);
    expect(w.OR.some((c: Row) => c.title)).toBe(true);
  });
});

describe('the four card numbers have a filter each, counted as the card counts them', () => {
  it('waiting = status waiting', async () => {
    const { svc, queries } = make();
    await svc.list(MANAGER, 'waiting', '', 'e-anna');
    expect(queries[0].where.status).toBe('waiting');
  });

  it('open (Total in hand) = every open status, done and cancelled left out', async () => {
    const { svc, queries } = make();
    await svc.list(MANAGER, 'open', '', 'e-anna');
    expect(queries[0].where.status).toEqual({ in: OPEN });
  });

  it('today = open tasks due today and not already late; overdue = the one definition (overdue-one-definition.spec.ts)', async () => {
    const { svc, queries } = make();
    await svc.list(MANAGER, 'today', '', 'e-anna');
    await svc.list(MANAGER, 'overdue', '', 'e-anna');
    expect(queries[0].where.status).toEqual({ in: OPEN.filter((s) => s !== 'overdue') });
    expect(queries[0].where.dueDate).toBeInstanceOf(Date);
    expect(queries[0].where.carryCount).toBe(0);
    // overdue sits in AND, next to the person's OR, with its own OR (carryCount / dueDate / status)
    const overdue = queries[1].where.AND[3];
    expect(overdue.status).toEqual({ notIn: ['done', 'cancelled'] });
    expect(overdue.OR).toContainEqual({ carryCount: { gt: 0 } });
    expect(overdue.OR.find((c: Row) => c.dueDate).dueDate.lt).toBeInstanceOf(Date);
  });
});

describe('the web side', () => {
  const web = (p: string) => readFileSync(join(__dirname, '../../../web/src/pages/management', p), 'utf8');

  it('each number on a Team card opens its own filter for that person', () => {
    const s = web('TeamPage.tsx');
    for (const f of ["'today'", "'overdue'", "'waiting'", "'open'"]) expect(s).toContain(f);
    expect(s).toMatch(/onClick=\{\(\) => nav\(tasksOf\(m, f\)\)\}/);
    // See all tasks no longer searches by name (that found only the tasks they lead)
    expect(s).not.toMatch(/search=\$\{encodeURIComponent\(m\.name\)\}/);
  });

  it('the link carries the EMPLOYEE id, and the list sends it as employeeId', () => {
    expect(web('mgmt.ts')).toMatch(/employee: m\.employeeId/);
    const list = web('ManagementTasks.tsx');
    expect(list).toMatch(/employeeId: employee/);
    expect(list).toContain("k: 'waiting'");
    expect(list).toContain("k: 'open'");
  });

  it('the dashboard\'s Team today rows open the person\'s tasks too', () => {
    expect(web('ManagementDashboard.tsx')).toMatch(/nav\(tasksOf\(m, 'open'\)\)/);
  });
});
