import { BadRequestException } from '@nestjs/common';
import { bangkokToday } from '../../src/common/day-range';
import { MgmtSearchService } from '../../src/management/mgmt-search.service';
import { StaffTasksService } from '../../src/management/staff-tasks.service';
import { STAFF_TASK_LISTS } from '../../src/management/staff-tasks.rules';
import { TaskBoardService } from '../../src/management/task-board.service';
import { TaskExtrasService } from '../../src/management/task-extras.service';
import { Row, table } from './where';

/**
 * The chips above the task lists (owner, 2026-12-29: "we need to have option to search by agency
 * related things or for customer follow up or sales follow up with customer. So we can view it by
 * category filter also"; asked which categories, "Both"): `topic` and `kind` on every list the server
 * cuts - the board, its copy for the sales team, the search on Home, Sellers' tasks - and the count
 * beside each chip. Which topic a task is: task-topic.spec.ts.
 */
const DAY = 86_400_000;
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const TODAY = bangkokToday();
const day = (n: number) => new Date(d(TODAY).getTime() + n * DAY);
const ymd = (n: number) => day(n).toISOString().slice(0, 10);

const EMPLOYEES = [
  { id: 'e-boss', userId: 'u-boss', name: 'Boss', photoUrl: null, isActive: true, position: 'manager', directReports: [], user: { photoUrl: null } },
  { id: 'e-ann', userId: 'u-ann', name: 'Ann', photoUrl: null, isActive: true, position: 'sales', directReports: [], user: { photoUrl: null } },
  { id: 'e-ben', userId: 'u-ben', name: 'Ben', photoUrl: null, isActive: true, position: 'sales', directReports: [], user: { photoUrl: null } },
];
const USERS = EMPLOYEES.map((e) => ({ id: e.userId, name: e.name, photoUrl: null, role: 'x' }));
const task = (id: string, who: string[], t: Row = {}): Row => ({
  id, title: id, description: null, tag: 'general', sourceType: null, assignedToId: who[0], assigneeIds: who, status: 'pending', dueDate: day(1), carryCount: 0,
  doneAt: null, createdAt: d('2026-12-01'), createdById: 'u-boss', privateOwnerId: null, priority: 'medium', report: null, submittedAt: null, ...t,
});
/** On the board: the Management tags. Kinds and topics in the comments. */
const TASKS = () => [
  task('agency-call', ['e-ann'], { tag: 'follow_up_agency', agencyId: 'a1' }), // task, agency
  task('agency-visit', ['e-ann'], { tag: 'followup', visitPlanId: 'p-visit' }), // visit, agency
  task('lead', ['e-ben'], { tag: 'follow_up_customer', customerLeadId: 'l1' }), // customer, customer
  task('show-room', ['e-ben'], { tag: 'schedule_visit', customerName: 'Mr Lee', dueDate: day(-2), carryCount: 0 }), // visit, customer
  task('quote', ['e-ann', 'e-ben'], { tag: 'prepare_quotation', dealId: 'b-open' }), // customer, sales
  task('sold', ['e-ann'], { tag: 'followup', dealId: 'b-won', status: 'done', doneAt: day(0) }), // sold, sales
  task('inside', ['e-ben'], { tag: 'general' }), // task, internal
  task('help', ['e-ann'], { tag: 'help_request', helpRequestId: 'h1', dueDate: null }), // task, internal
];
const MORE = {
  visitPlan: [{ id: 'p-visit', workflowTemplate: 'routine_visit', actionType: null, customerType: null }],
  booking: [{ id: 'b-won', status: 'completed' }, { id: 'b-open', status: 'negotiation' }],
  dealStage: [{ key: 'completed', isWon: true }, { key: 'negotiation', isWon: false }],
};

function world(tasks = TASKS()) {
  const prisma = {
    employee: table(EMPLOYEES), user: table(USERS), task: table(tasks), taskComment: table([]), sellerFollowUp: table([]),
    visitPlan: table(MORE.visitPlan), booking: table(MORE.booking), dealStage: table(MORE.dealStage),
    $queryRaw: async () => [],
  };
  const management = {
    rowsById: async (ids: string[]) => ids.map((id) => ({ id, title: tasks.find((t) => t.id === id)!.title })),
    mayOpen: async () => false,
  };
  const visibility = {
    levelFor: async () => 'company', employeeIdFor: async (u: { id: string }) => EMPLOYEES.find((e) => e.userId === u.id)?.id ?? null, teamEmployeeIds: async () => null,
  };
  const extras = new TaskExtrasService(prisma as never);
  return { prisma, extras, visibility, svc: new TaskBoardService(prisma as never, management as never, extras, visibility as never), management };
}
const BOSS = { id: 'u-boss', role: 'manager', activeRole: 'manager' } as never;
const ids = (r: { rows: Row[] }) => r.rows.map((x) => x.id).sort();
const MONTH = { start: ymd(-20), end: ymd(20) };

describe('GET /management/board?topic=&kind=', () => {
  it('a topic keeps the tasks about it, from the whole search, not the page', async () => {
    const { svc } = world();
    expect(ids(await svc.list(BOSS, { topic: 'agency' }))).toEqual(['agency-call', 'agency-visit']);
    expect(ids(await svc.list(BOSS, { topic: 'customer' }))).toEqual(['lead', 'show-room']);
    expect(ids(await svc.list(BOSS, { topic: 'sales' }))).toEqual(['quote', 'sold']);
    expect(ids(await svc.list(BOSS, { topic: 'internal' }))).toEqual(['help', 'inside']);
    expect((await svc.list(BOSS, { topic: 'others' })).total).toBe(0);
    // the total is of the picks; a page of one still says so
    expect(await svc.list(BOSS, { topic: 'agency', pageSize: '1' })).toMatchObject({ total: 2, page: 0 });
  });

  it('a kind keeps the tasks of that kind; both together keep what is both', async () => {
    const { svc } = world();
    expect(ids(await svc.list(BOSS, { kind: 'visit' }))).toEqual(['agency-visit', 'show-room']);
    expect(ids(await svc.list(BOSS, { kind: 'sold' }))).toEqual(['sold']);
    expect(ids(await svc.list(BOSS, { topic: 'customer', kind: 'visit' }))).toEqual(['show-room']);
    expect(ids(await svc.list(BOSS, { topic: 'agency', kind: 'customer' }))).toEqual([]);
  });

  it('with the words, the dates, the filter and the people, never instead of them', async () => {
    const { svc } = world();
    expect(ids(await svc.list(BOSS, { topic: 'agency', q: 'visit' }))).toEqual(['agency-visit']);
    expect(ids(await svc.list(BOSS, { topic: 'customer', filter: 'overdue' }))).toEqual(['show-room']);
    expect(ids(await svc.list(BOSS, { topic: 'sales', filter: 'done' }))).toEqual(['sold']);
    expect(ids(await svc.list(BOSS, { topic: 'internal', from: ymd(0), to: ymd(5) }))).toEqual(['inside']);
    expect(ids(await svc.list(BOSS, { topic: 'sales', people: 'e-ben' }))).toEqual(['quote']);
  });

  it('All, or nothing picked, is every task; an unknown pick is refused', async () => {
    const { svc } = world();
    expect((await svc.list(BOSS, {})).total).toBe(8);
    expect((await svc.list(BOSS, { topic: 'all', kind: 'all' })).total).toBe(8);
    expect((await svc.list(BOSS, { topic: '', kind: '' })).total).toBe(8);
    await expect(svc.list(BOSS, { topic: 'agencies' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.calendar(BOSS, { ...MONTH, kind: 'meeting' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.pipeline(BOSS, { topic: 'x' })).rejects.toThrow('Unknown topic');
  });

  it('each chip is counted over the search, with the other row picked and not its own', async () => {
    const { svc } = world();
    const none = (await svc.list(BOSS, {})).chips;
    expect(none.topic).toEqual({ all: 8, agency: 2, customer: 2, sales: 2, internal: 2, others: 0 });
    // a deal not sold is a Customer on the calendar, whatever its type: the quotation is one
    expect(none.kind).toEqual({ all: 8, customer: 2, task: 3, call: 0, visit: 2, old_customer: 0, sold: 1, others: 0 });
    const agency = (await svc.list(BOSS, { topic: 'agency' })).chips;
    expect(agency.topic).toEqual(none.topic);
    expect([agency.kind.all, agency.kind.task, agency.kind.visit]).toEqual([2, 1, 1]);
    // the people picked narrow the counts as they narrow the list
    expect((await svc.list(BOSS, { people: 'e-ben' })).chips.topic).toEqual({ all: 4, agency: 0, customer: 2, sales: 1, internal: 1, others: 0 });
  });

  it('the faces beside the list are of the tasks the chips keep', async () => {
    const r = await world().svc.list(BOSS, { topic: 'agency' });
    expect(r.people.map((p) => [p.id, p.total])).toEqual([['e-ann', 2]]);
  });

  it('every row says its topic beside its kind', async () => {
    const rows = new Map((await world().svc.list(BOSS, { pageSize: '100' })).rows.map((r) => [r.id, r as Row]));
    expect(Object.fromEntries([...rows].map(([id, r]) => [id, `${r.topic.label} / ${r.category.label}`]))).toEqual({
      'agency-call': 'Agency / Task', 'agency-visit': 'Agency / Visit', lead: 'Customer follow-up / Customer', 'show-room': 'Customer follow-up / Visit',
      quote: 'Sales follow-up / Customer', sold: 'Sales follow-up / Sold', inside: 'Internal / Task', help: 'Internal / Task',
    });
  });

  it('the calendar and the pipeline keep to the chips, and count them as they show', async () => {
    const { svc } = world();
    const cal = await svc.calendar(BOSS, { ...MONTH, topic: 'internal' });
    // the help request has no day: it is counted as undated, not placed, and not on a chip of the month
    expect([ids(cal), cal.total, cal.undated, cal.chips.topic.internal, cal.chips.topic.all]).toEqual([['inside'], 1, 1, 1, 7]);
    const pipe = await svc.pipeline(BOSS, { kind: 'visit' });
    expect(pipe.total).toBe(2);
    expect(pipe.columns.flatMap((c) => c.rows.map((r) => r.id)).sort()).toEqual(['agency-visit', 'show-room']);
    expect(pipe.chips.kind.visit).toBe(2);
  });

  it("the sales team's copy takes the same picks", async () => {
    const { svc } = world([...TASKS(), task('elsewhere', ['e-ann'], { tag: 'visit', agencyId: 'a2' })]);
    expect(ids(await svc.list(BOSS, { topic: 'agency' }, 'sales'))).toEqual(['agency-call', 'agency-visit', 'elsewhere']);
    expect(ids(await svc.list(BOSS, { topic: 'agency' }, 'board'))).toEqual(['agency-call', 'agency-visit']);
    expect((await svc.list(BOSS, { kind: 'visit' }, 'sales')).chips.kind.visit).toBe(3);
  });
});

describe('the search on Home keeps its tasks to the chips', () => {
  it('found: the picks narrow, the total and the chips are of the search', async () => {
    const { svc } = world();
    const found = await svc.found(BOSS, { q: 'e', topic: 'customer' }, [], 6);
    expect([found.total, found.rows.map((r) => r.id).sort()]).toEqual([2, ['lead', 'show-room']]);
    expect(found.chips.topic.customer).toBe(2);
    await expect(svc.found(BOSS, { from: ymd(0), kind: 'nope' }, [], 6)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('GET /management/search hands them to the board, with the words and the dates', async () => {
    const asked: unknown[] = [];
    const board = { found: async (...a: unknown[]) => { asked.push(a[1]); return { total: 0, rows: [], chips: null }; } };
    const prisma = {
      employee: table([]), user: table([]), companyDocument: table([]), attachment: table([]), meeting: table([]), agency: table([]),
    };
    const visibility = { levelFor: async () => 'company', teamEmployeeIds: async () => null };
    const svc = new MgmtSearchService(prisma as never, board as never, visibility as never);
    await svc.search(BOSS, { q: 'lee', topic: 'customer', kind: 'visit' });
    expect(asked[0]).toEqual({ q: 'lee', topic: 'customer', kind: 'visit' });
  });
});

describe("Sellers' tasks keep their figures and lists to the chips", () => {
  const staff = () => {
    const { prisma } = world();
    const visibility = { levelFor: async () => 'company', teamEmployeeIds: async () => null, employeeIdFor: async () => 'e-boss' };
    const management = { rowsById: async (list: string[]) => list.map((id) => ({ id })) };
    const extras = { add: async (rows: Row[]) => rows };
    return new StaffTasksService(prisma as never, visibility as never, management as never, extras as never);
  };
  const q = { from: ymd(-5), to: ymd(5) };

  it('each figure counts only the tasks of the topic and kind picked', async () => {
    const svc = staff();
    const every = await svc.summary(BOSS, q);
    const agency = await svc.summary(BOSS, { ...q, topic: 'agency' });
    // an open task with no date is pending on this page (staff-tasks.rules.ts): the help request too
    expect(every.all.total).toBe(8);
    expect([agency.all.total, agency.people.find((p) => p.name === 'Ann')!.total, agency.people.find((p) => p.name === 'Ben')!.total]).toEqual([2, 2, 0]);
    expect((await svc.summary(BOSS, { ...q, topic: 'customer', kind: 'visit' })).all.total).toBe(1);
    expect(every.chips.topic).toEqual({ all: 8, agency: 2, customer: 2, sales: 2, internal: 2, others: 0 });
    expect(agency.chips.kind).toMatchObject({ all: 2, task: 1, visit: 1 });
  });

  it('every number opens a list of exactly that many tasks, chips picked or not', async () => {
    const svc = staff();
    for (const picks of [{}, { topic: 'agency' }, { topic: 'sales' }, { kind: 'visit' }, { topic: 'customer', kind: 'visit' }]) {
      const s = await svc.summary(BOSS, { ...q, ...picks });
      for (const list of STAFF_TASK_LISTS) {
        const found = await svc.list(BOSS, { ...q, ...picks, list });
        expect([JSON.stringify(picks), list, found.total]).toEqual([JSON.stringify(picks), list, s.all[list]]);
      }
    }
    const list = await svc.list(BOSS, { ...q, list: 'total', topic: 'sales' });
    expect([list.rows.map((r) => r.id).sort(), list.chips?.topic.sales, list.chips?.topic.all]).toEqual([['quote', 'sold'], 2, 8]);
  });

  it('refuses a pick that is not one', async () => {
    const svc = staff();
    await expect(svc.summary(BOSS, { ...q, topic: 'agencies' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.list(BOSS, { ...q, kind: 'x' })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('the lists that are all loaded get the topic on each row', () => {
  it("My task plan, Home's urgent tasks, Sellers' tasks: the rows say it, the page filters", async () => {
    const { extras, prisma } = world();
    const rows = await extras.add([{ id: 'lead' }, { id: 'agency-visit' }, { id: 'gone' }]);
    expect(rows.map((r) => [r.id, r.topic.key, r.category.key])).toEqual([['lead', 'customer', 'customer'], ['agency-visit', 'agency', 'visit'], ['gone', 'others', 'others']]);
    // the activity and the deals are read once for all the rows, and only when one has them
    expect(prisma.visitPlan.asked).toEqual([{ id: { in: ['p-visit'] } }]);
    expect(prisma.booking.asked).toEqual([]);
  });
});
