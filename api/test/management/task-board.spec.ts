import { BadRequestException } from '@nestjs/common';
import { bangkokToday, dayRangeFilter } from '../../src/common/day-range';
import { ROLES_KEY } from '../../src/auth/guards';
import { ManagementController } from '../../src/management/management.controller';
import { DailyReportController, MgmtSearchController, SalesTasksController, TaskBoardController } from '../../src/management/task-board.controller';
import {
  BOARD_FILTERS, BoardTask, PIPELINE, boardOrder, columnOf, dueWhere, filterWhere, firstDueDay, inDays, inFilter, lastWritten, likeWord, namedPeople, taskReportText, taskWordWhere,
} from '../../src/management/task-board.rules';
import { CALENDAR_ROWS, TaskBoardService } from '../../src/management/task-board.service';
import { TaskExtrasService } from '../../src/management/task-extras.service';
import { Row, matches, table } from './where';

/**
 * The Management board searched, dated, and shown as a list, a calendar and a pipeline (owner,
 * 2026-12-08: "add search box that we can search anything ... search from this date to this date ...
 * view as calendar view ... can view also as pipeline").
 */
const DAY = 86_400_000;
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const TODAY = bangkokToday();
const day = (n: number) => new Date(d(TODAY).getTime() + n * DAY);
const ymd = (n: number) => day(n).toISOString().slice(0, 10);

const base = (t: Partial<BoardTask>): BoardTask => ({ id: 't', status: 'pending', dueDate: null, carryCount: 0, doneAt: null, createdAt: d('2026-12-01'), ...t });

describe('the day of a task', () => {
  it('is the day it was first due, though the nightly job moved its date onto today', () => {
    expect(firstDueDay({ dueDate: d('2026-12-08'), carryCount: 3 })).toBe('2026-12-05');
    expect(firstDueDay({ dueDate: d('2026-12-08'), carryCount: 0 })).toBe('2026-12-08');
    expect(firstDueDay({ dueDate: d('2026-12-08'), carryCount: null })).toBe('2026-12-08');
    expect(firstDueDay({ dueDate: null, carryCount: 3 })).toBeNull();
  });

  it('both ends of the dates count; a task with no date is in no range', () => {
    const on = (x: string | null, from?: string, to?: string) => inDays(x, { from, to });
    expect([on('2026-12-05', '2026-12-05', '2026-12-05'), on('2026-12-05', '2026-12-06'), on('2026-12-05', undefined, '2026-12-04')]).toEqual([true, false, false]);
    expect([on(null), on(null, '2026-12-01'), on(null, undefined, '2026-12-31')]).toEqual([true, false, false]);
  });

  it('the database never leaves out a task the rule wants', () => {
    const tasks = Array.from({ length: 20 }, (_, i) => i - 10).flatMap((n) => [0, 1, 4, 9].map((carryCount) => base({ dueDate: day(n), carryCount })));
    for (const [from, to] of [[ymd(-3), ymd(2)], [ymd(0), ymd(0)], [ymd(-5), undefined], [undefined, ymd(-2)]] as const) {
      const where = dueWhere(dayRangeFilter(from, to)!);
      const wanted = tasks.filter((t) => inDays(firstDueDay(t), { from, to }));
      expect(wanted.length).toBeGreaterThan(0);
      expect(wanted.filter((t) => !matches(t, where))).toEqual([]);
    }
  });
});

describe('the filters', () => {
  const t = {
    fresh: base({ dueDate: day(0) }), late: base({ dueDate: day(0), carryCount: 2 }), next: base({ dueDate: day(1) }),
    done: base({ status: 'done', dueDate: day(-9) }), waiting: base({ status: 'waiting' }), sent: base({ status: 'submitted' }), cancelled: base({ status: 'cancelled', dueDate: day(-1) }),
  };
  const held = (f: (typeof BOARD_FILTERS)[number]) => Object.entries(t).filter(([, x]) => matches(x, filterWhere(f)) && inFilter(x, f, TODAY)).map(([k]) => k);

  it('mean what the numbers on Home and Team mean: today is fresh work, not late work moved onto today', () => {
    expect(held('today')).toEqual(['fresh']);
    expect(held('overdue')).toEqual(['late']);
    expect(held('open')).toEqual(['fresh', 'late', 'next', 'waiting', 'sent']);
    expect(held('waiting')).toEqual(['waiting']);
    expect(held('awaiting')).toEqual(['sent']);
    expect(held('done')).toEqual(['done']);
    expect(held('all')).toEqual(['fresh', 'late', 'next', 'done', 'waiting', 'sent']);
  });
});

describe('order and columns', () => {
  it('the longest delay first, then what is due next, then no date, then the newest finished', () => {
    const tasks = [
      base({ id: 'done-old', status: 'done', doneAt: day(-5) }), base({ id: 'none' }), base({ id: 'next-week', dueDate: day(7) }), base({ id: 'late-1', dueDate: day(0), carryCount: 1 }),
      base({ id: 'done-new', status: 'done', doneAt: day(-1) }), base({ id: 'today', dueDate: day(0) }), base({ id: 'late-9', dueDate: day(-9) }),
    ];
    expect(tasks.sort(boardOrder(TODAY)).map((x) => x.id)).toEqual(['late-9', 'late-1', 'today', 'next-week', 'none', 'done-new', 'done-old']);
  });

  it('the five columns the owner reads, and every status but cancelled stands in one', () => {
    expect(PIPELINE.map((c) => c.label)).toEqual(['Not started', 'In progress', 'Waiting for info', 'Waiting for approval', 'Completed']);
    expect(['pending', 'overdue', 'in_progress', 'waiting', 'submitted', 'done', 'cancelled'].map(columnOf)).toEqual(['pending', 'pending', 'in_progress', 'waiting', 'submitted', 'done', null]);
  });
});

describe('one word of a search', () => {
  const none = { employeeIds: [], userIds: [], taskIds: [] };
  const finds = (word: string, task: Row, hits = none) => matches({ ...base({}), assigneeIds: [], privateOwnerId: null, ...task }, taskWordWhere(word, hits, TODAY));

  it('is looked for in every text of the row', () => {
    for (const field of ['title', 'description', 'customerName', 'projectName', 'unitNo']) expect([field, finds('lagoon', { [field]: 'At the LAGOON office' })]).toEqual([field, true]);
    expect(finds('lagoon', { agency: { name: 'Blue Lagoon' } })).toBe(true);
    expect(finds('lagoon', { title: 'Call the bank' })).toBe(false);
  });

  it('a name finds the tasks of that person, and those they gave', () => {
    const ann = { employeeIds: ['e-ann'], userIds: ['u-ann'], taskIds: [] };
    expect([finds('ann', { assignedToId: 'e-ann' }, ann), finds('ann', { assigneeIds: ['e-x', 'e-ann'] }, ann)]).toEqual([true, true]);
    // the id of whoever made it is a user on one page and an employee on another
    expect([finds('ann', { createdById: 'u-ann' }, ann), finds('ann', { createdById: 'e-ann' }, ann), finds('ann', { createdById: 'u-x' }, ann)]).toEqual([true, true, false]);
  });

  it('a status, an important one and a delay are found by the words on the screen', () => {
    expect([finds('approval', { status: 'submitted' }), finds('completed', { status: 'done' }), finds('urgent', { priority: 'urgent' }), finds('important', { priority: 'high' })]).toEqual([true, true, true, true]);
    expect([finds('delayed', { dueDate: day(-1) }), finds('delayed', { dueDate: day(1) }), finds('delayed', { dueDate: day(-1), status: 'done' })]).toEqual([true, false, false]);
  });

  it('a percent sign or an underscore typed is only itself', () => {
    expect([likeWord('50%'), likeWord('a_b'), likeWord('c\\d')]).toEqual(['%50\\%%', '%a\\_b%', '%c\\\\d%']);
  });
});

describe('what was written on it', () => {
  const said = (kind: 'comment' | 'report', at: Date | null) => ({ kind, text: kind, at, byId: null, byName: null, byPhoto: null });
  it('the newest of the comment and the report handed in', () => {
    expect(lastWritten(said('comment', day(0)), said('report', day(-1)))?.kind).toBe('comment');
    expect(lastWritten(said('comment', day(-2)), said('report', day(-1)))?.kind).toBe('report');
    expect([lastWritten(null, said('report', null))?.kind, lastWritten(said('comment', day(0)), null)?.kind, lastWritten(null, null)]).toEqual(['report', 'comment', null]);
  });
  it('the report as lines, without its empty boxes', () => {
    expect(taskReportText({ discussionSummary: ' Met the owner ', customerFeedback: '', visitResult: 'Interested', photos: ['x'] })).toBe('Summary: Met the owner\nResult: Interested');
    expect([taskReportText(null), taskReportText({}), taskReportText('text')]).toEqual([null, null, null]);
  });
});

// ── The service, over rows ──────────────────────────────────────────────────

const EMPLOYEES = [
  { id: 'e-boss', userId: 'u-boss', name: 'Boss', photoUrl: null, isActive: true, directReports: [], user: { photoUrl: null } },
  { id: 'e-other', userId: 'u-other', name: 'Other Manager', photoUrl: null, isActive: true, directReports: [], user: { photoUrl: null } },
  { id: 'e-ann', userId: 'u-ann', name: 'Ann', nickname: 'Annie', position: 'sales', photoUrl: 'ann.jpg', isActive: true, directReports: [], user: { photoUrl: null } },
  { id: 'e-ben', userId: 'u-ben', name: 'Ben', position: 'closer', photoUrl: null, isActive: true, directReports: [], user: { photoUrl: 'ben-login.jpg' } },
];
const USERS = EMPLOYEES.map((e) => ({ id: e.userId, name: e.name, photoUrl: e.user.photoUrl, role: 'x' }));
const task = (id: string, who: string[], t: Row = {}): Row => ({
  id, title: id, description: null, tag: 'followup', sourceType: null, assignedToId: who[0], assigneeIds: who, status: 'pending', dueDate: null, carryCount: 0, doneAt: null,
  createdAt: d('2026-12-01'), createdById: 'u-boss', privateOwnerId: null, priority: 'medium', report: null, submittedAt: null, ...t,
});
const TASKS = () => [
  task('late', ['e-ann'], { title: 'Visit Blue Lagoon', dueDate: day(0), carryCount: 4 }),
  task('today', ['e-ben'], { title: 'Call the Lagoon owner', dueDate: day(0) }),
  task('shared', ['e-ann', 'e-ben'], { title: 'Price list', dueDate: day(3), description: 'for the lagoon project' }),
  task('no-date', ['e-ben'], { title: 'Tidy the showroom' }),
  task('done', ['e-ann'], { status: 'done', dueDate: day(-2), doneAt: day(-1), report: { discussionSummary: 'They want the lagoon view' }, submittedAt: day(-1) }),
  task('cancelled', ['e-ann'], { title: 'Lagoon cancelled', status: 'cancelled', dueDate: day(0) }),
  // Boss and Ann know of it; the other manager does not
  task('private', ['e-ann'], { title: 'Lagoon secret', dueDate: day(0), carryCount: 1, privateOwnerId: 'e-boss' }),
  // not on the board at all: an ordinary task of /tasks
  task('elsewhere', ['e-ann'], { title: 'Lagoon elsewhere', tag: 'a_tag_of_no_board', dueDate: day(0) }),
];
const COMMENTS = [
  { taskId: 'no-date', authorId: 'u-ann', body: 'Ask the lagoon team first', createdAt: day(-1), reminder: false },
  { taskId: 'no-date', authorId: 'u-ben', body: 'Started', createdAt: day(-3), reminder: false },
  { taskId: 'late', authorId: 'u-boss', body: 'Reminder', createdAt: day(0), reminder: true },
  { taskId: 'private', authorId: 'u-boss', body: 'nobody must read pineapple', createdAt: day(0), reminder: false },
];

function world(tasks = TASKS(), more: Record<string, Row[]> = {}) {
  const prisma = {
    employee: table(EMPLOYEES), user: table(USERS), task: table(tasks), taskComment: table(more.taskComment ?? COMMENTS),
    sellerFollowUp: table(more.sellerFollowUp ?? []), visitPlan: table(more.visitPlan ?? []), booking: table(more.booking ?? []), dealStage: table(more.dealStage ?? []),
    // the report is JSON, searched in SQL: every row, whoever may see it, so that the rest must hide it
    $queryRaw: async (_sql: unknown, _keys: unknown, like: string) => tasks
      .filter((t) => t.report && Object.values(t.report).join(' ').toLowerCase().includes(like.slice(1, -1).toLowerCase())).map((t) => ({ id: t.id })),
  };
  const management = {
    rowsById: async (ids: string[]) => ids.map((id) => ({ id, title: tasks.find((t) => t.id === id)!.title })),
    // the task page's own rule, stood in for: Ben's team leader may open what his team leads
    mayOpen: async (who: { id: string }, t: Row) => who.id === 'u-ben' && t.assignedToId === 'e-ann',
  };
  // Ann and Ben are one team, led by Ben; Boss and Other run the company
  const visibility = {
    levelFor: async (u: { role: string }) => (['manager', 'admin', 'super_admin'].includes(u.role) ? 'company' : u.role === 'closer' ? 'team' : 'self'),
    employeeIdFor: async (u: { id: string }) => EMPLOYEES.find((e) => e.userId === u.id)?.id ?? null,
    teamEmployeeIds: async (u: { id: string }) => (u.id === 'u-ben' ? ['e-ann', 'e-ben'] : null),
  };
  const extras = new TaskExtrasService(prisma as never);
  return { prisma, extras, svc: new TaskBoardService(prisma as never, management as never, extras, visibility as never) };
}
const user = (id: string, role: string) => ({ id, role, activeRole: role }) as never;
const BOSS = user('u-boss', 'manager');
const OTHER = user('u-other', 'manager');
const ANN = user('u-ann', 'sales');
const ids = (r: { rows: Row[] }) => r.rows.map((x) => x.id);
const MONTH = { start: ymd(-20), end: ymd(20) };

describe('GET /management/board', () => {
  it('managers get the whole board, anybody else the tasks they are on, a person with no staff record none', async () => {
    const { svc } = world();
    expect(ids(await svc.list(BOSS, {}))).toEqual(['late', 'private', 'today', 'shared', 'no-date', 'done']);
    expect(ids(await svc.list(ANN, {}))).toEqual(['late', 'private', 'shared', 'done']);
    expect(await svc.list(user('u-nobody', 'sales'), {})).toMatchObject({ total: 0, rows: [] });
    // asking for a colleague's tasks gives a salesperson no more than the ones they share
    expect(ids(await svc.list(ANN, { employeeId: 'e-ben' }))).toEqual(['shared']);
    expect(ids(await svc.list(ANN, { people: 'e-ben' }))).toEqual(['shared']);
  });

  it('every word, in any order, anywhere on the row: titles, text, comments, reports, names', async () => {
    const { svc } = world();
    expect(ids(await svc.list(OTHER, { q: 'lagoon' }))).toEqual(['late', 'today', 'shared', 'no-date', 'done']);
    // `no-date` is Ben's and has the word in a comment only
    expect(ids(await svc.list(OTHER, { q: '  LAGOON   ben ' }))).toEqual(['today', 'shared', 'no-date']);
    expect(ids(await svc.list(OTHER, { q: 'ben lagoon' }))).toEqual(['today', 'shared', 'no-date']);
    // a nickname is on nobody's title
    expect(ids(await svc.list(OTHER, { q: 'annie price' }))).toEqual(['shared']);
    expect((await svc.list(OTHER, { q: 'lagoon zebra' })).total).toBe(0);
  });

  it('dates go by the day first due, both ends included', async () => {
    const { svc } = world();
    const days = (from?: string, to?: string) => svc.list(OTHER, { from, to }).then(ids);
    expect(await days(ymd(-4), ymd(-4))).toEqual(['late']);
    expect(await days(ymd(0), ymd(0))).toEqual(['today']);
    expect(await days(ymd(-4), ymd(3))).toEqual(['late', 'today', 'shared', 'done']);
    expect(await days(undefined, ymd(-3))).toEqual(['late']);
    expect(await days(ymd(1))).toEqual(['shared']);
    await expect(svc.list(OTHER, { from: ymd(1), to: ymd(0) })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.list(OTHER, { from: '2026-02-31' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.list(OTHER, { filter: 'everything' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('the total is of the search, not of the page; a page past the end is the last one', async () => {
    const { svc } = world();
    const one = await svc.list(OTHER, { pageSize: '2' });
    expect([one.total, one.page, ids(one)]).toEqual([5, 0, ['late', 'today']]);
    const last = await svc.list(OTHER, { pageSize: '2', page: '99' });
    expect([last.total, last.page, ids(last)]).toEqual([5, 2, ['done']]);
  });

  it('the faces carry everybody of the search, so a second one can be added', async () => {
    const { svc } = world();
    const r = await svc.list(OTHER, { people: 'e-ann' });
    expect(ids(r)).toEqual(['late', 'shared', 'done']);
    expect(r.people).toEqual([
      { id: 'e-ann', name: 'Ann', photoUrl: 'ann.jpg', total: 3, late: 1 },
      { id: 'e-ben', name: 'Ben', photoUrl: 'ben-login.jpg', total: 3, late: 0 },
    ]);
    expect((await svc.list(OTHER, { people: 'e-ann,e-ben' })).total).toBe(5);
  });
});

describe('a private task is in no view of somebody it is kept from', () => {
  it('not in the list, the calendar, the pipeline, the search, or any count', async () => {
    const { svc } = world();
    for (const [who, sees] of [[OTHER, false], [BOSS, true], [ANN, true]] as const) {
      const list = await svc.list(who, {});
      const calendar = await svc.calendar(who, MONTH);
      const pipeline = await svc.pipeline(who, {});
      const found = await svc.found(who, { q: 'secret' }, [], 6);
      expect([list, calendar].map((r) => ids(r).includes('private'))).toEqual([sees, sees]);
      expect(pipeline.columns.flatMap((c) => ids(c)).includes('private')).toBe(sees);
      expect([found.total, ids(found)]).toEqual(sees ? [1, ['private']] : [0, []]);
      const ann = [list, calendar, pipeline].map((r) => r.people.find((p) => p.id === 'e-ann')!.late);
      expect(ann).toEqual(sees ? [2, 2, 2] : [1, 1, 1]);
    }
  });

  it('nor by a word of a comment on it, its person, or the word "private"', async () => {
    const { svc } = world();
    for (const q of ['pineapple', 'private', 'secret']) {
      expect([q, (await svc.list(OTHER, { q })).total]).toEqual([q, 0]);
      expect([q, (await svc.list(BOSS, { q })).total]).toEqual([q, 1]);
    }
    expect(ids(await svc.list(OTHER, { q: 'ann' }))).not.toContain('private');
    expect(ids(await svc.list(OTHER, { employeeId: 'e-ann', filter: 'overdue' }))).toEqual(['late']);
  });

  it('nor in the figures on the Team cards', async () => {
    const { svc } = world();
    const ann = async (who: never) => (await svc.teamDays(who, { from: ymd(-30), to: ymd(30) })).find((p) => p.employeeId === 'e-ann');
    expect(await ann(OTHER)).toEqual({ employeeId: 'e-ann', total: 3, late: 1 });
    expect(await ann(BOSS)).toEqual({ employeeId: 'e-ann', total: 4, late: 2 });
    await expect(svc.teamDays(BOSS, {})).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('GET /management/board/calendar', () => {
  it('each task on the day first due; the ones with no date are counted, not placed', async () => {
    const r = await world().svc.calendar(OTHER, MONTH);
    expect(r).toMatchObject({ total: 4, undated: 1, today: TODAY });
    expect(Object.fromEntries(r.rows.map((x) => [x.id, x.firstDue]))).toEqual({ late: ymd(-4), today: ymd(0), shared: ymd(3), done: ymd(-2) });
  });

  it('keeps to its month, and to the dates above it', async () => {
    const { svc } = world();
    expect(ids(await svc.calendar(OTHER, { start: ymd(1), end: ymd(30) }))).toEqual(['shared']);
    expect(ids(await svc.calendar(OTHER, { ...MONTH, from: ymd(-4), to: ymd(-3) }))).toEqual(['late']);
    await expect(svc.calendar(OTHER, {})).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.calendar(OTHER, { start: ymd(0), end: ymd(90) })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('its total counts every task, also past the most it sends', async () => {
    const many = Array.from({ length: CALENDAR_ROWS + 5 }, (_, i) => task(`t${i}`, ['e-ann'], { dueDate: day(1) }));
    const r = await world(many).svc.calendar(OTHER, MONTH);
    expect([r.total, r.rows.length, r.people[0].total]).toEqual([CALENDAR_ROWS + 5, CALENDAR_ROWS, CALENDAR_ROWS + 5]);
  });
});

describe('GET /management/board/pipeline', () => {
  it('a column for each status, with its own total and how many are late', async () => {
    const r = await world().svc.pipeline(OTHER, { each: '1' });
    expect(r.columns.map((c) => [c.key, c.total, c.late, ids(c)])).toEqual([
      ['pending', 4, 1, ['late']], ['in_progress', 0, 0, []], ['waiting', 0, 0, []], ['submitted', 0, 0, []], ['done', 1, 0, ['done']],
    ]);
    expect(r.total).toBe(5);
  });
});

describe('what each row is given', () => {
  it('faces, the text, the last thing written, when it was made', async () => {
    const rows = new Map((await world().svc.list(OTHER, {})).rows.map((r) => [r.id, r]));
    expect(rows.get('shared')).toMatchObject({
      description: 'for the lagoon project', createdAt: d('2026-12-01'), firstDue: ymd(3),
      people: [{ id: 'e-ann', name: 'Ann', photoUrl: 'ann.jpg' }, { id: 'e-ben', name: 'Ben', photoUrl: 'ben-login.jpg' }],
      assignedBy: 'Boss', assignedById: 'u-boss', lastWritten: null,
    });
    expect(rows.get('no-date')!.lastWritten).toMatchObject({ kind: 'comment', text: 'Ask the lagoon team first', byName: 'Ann', byPhoto: 'ann.jpg' });
    expect(rows.get('done')!.lastWritten).toMatchObject({ kind: 'report', text: 'Summary: They want the lagoon view', byName: 'Ann' });
    // the Remind button writes a comment; it is not about the work
    expect(rows.get('late')!.lastWritten).toBeNull();
  });

  it('only for the rows it is handed, and the name already on a row stays', async () => {
    const { extras, prisma } = world();
    expect(await extras.add([])).toEqual([]);
    expect(prisma.task.asked).toEqual([]);
    const out = await extras.add([{ id: 'today', assignedBy: 'The office' }]);
    expect(out).toHaveLength(1);
    expect(out[0].assignedBy).toBe('The office');
    expect(prisma.task.asked).toEqual([{ id: { in: ['today'] } }]);
  });

  it('one task keeps its whole description; the row\'s is the start of it', async () => {
    const whole = 'x'.repeat(5000);
    const tasks = [task('long', ['e-ann'], { description: whole })];
    const { extras } = world(tasks);
    // the Update box's buttons (TaskQuickUpdate) ride on the same read; a stand-in that adds nothing
    const board = { quickFor: async <R>(_u: unknown, rows: R[]) => rows };
    const c = new ManagementController({ get: async () => ({ id: 'long', description: whole }) } as never, extras, board as never);
    expect((await c.get(BOSS, 'long') as Row).description).toBe(whole);
    expect((await extras.add([{ id: 'long' }]))[0].description!.length).toBeLessThan(2000);
  });
});

describe('who may ask', () => {
  it('the board: everybody, for their own; the search and the Team figures: the roles with those pages', () => {
    const roles = (c: { prototype: object }, m: string) => Reflect.getMetadata(ROLES_KEY, (c.prototype as Row)[m]);
    expect(['list', 'calendar', 'pipeline'].map((m) => roles(TaskBoardController, m))).toEqual([undefined, undefined, undefined]);
    const HOME = roles(ManagementController, 'dashboard');
    expect(HOME).toEqual(['admin', 'manager', 'super_admin', 'closer']);
    expect([roles(TaskBoardController, 'teamDays'), roles(MgmtSearchController, 'search')]).toEqual([HOME, HOME]);
  });

  it("the sales team's tasks: everybody, for whom they may see; the daily report: management only", () => {
    const roles = (c: { prototype: object }, m: string) => Reflect.getMetadata(ROLES_KEY, (c.prototype as Row)[m]);
    expect(['list', 'calendar', 'pipeline'].map((m) => roles(SalesTasksController, m))).toEqual([undefined, undefined, undefined]);
    expect(roles(DailyReportController, 'report')).toEqual(['admin', 'manager', 'super_admin']);
  });
});

// ── 2026-12-10: a person picked or searched, quick buttons, the person's own words, the calendar's kinds ──

describe('a search that names a person is that person (71.jpg)', () => {
  const staff = [
    { employeeId: 'e-1', name: 'Iurii Petrov', nickname: null, code: 'S012' },
    { employeeId: 'e-2', name: 'Callum Reid', nickname: 'Cal', code: null },
    { employeeId: 'e-3', name: 'Iurii Sokolov', nickname: null, code: null },
    { employeeId: null, name: 'System Admin', nickname: null, code: null },
  ];
  it('every word a whole word of one name, nickname or staff code', () => {
    expect(namedPeople(staff, ['iurii'])).toEqual(['e-1', 'e-3']);
    expect([namedPeople(staff, ['IURII', 'petrov']), namedPeople(staff, ['s012']), namedPeople(staff, ['cal'])]).toEqual([['e-1'], ['e-1'], ['e-2']]);
  });
  it('a part of a name, a word that is not one, or a login with no staff record names nobody', () => {
    expect([namedPeople(staff, ['call']), namedPeople(staff, ['iur']), namedPeople(staff, ['iurii', 'lagoon']), namedPeople(staff, ['system']), namedPeople(staff, [])])
      .toEqual([[], [], [], [], []]);
  });

  const ABOUT_ANN = () => [...TASKS(), task('about-ann', ['e-ben'], { title: 'Call Ann about the price' })];
  it('the name alone: only the tasks they are on, not those they gave or that mention them', async () => {
    const { svc } = world(ABOUT_ANN());
    expect(ids(await svc.list(OTHER, { q: 'ann' }))).toEqual(['late', 'shared', 'done']);
    expect(ids(await svc.list(OTHER, { q: 'Annie' }))).toEqual(['late', 'shared', 'done']);
    // Boss gave every one of them and is on none
    expect((await svc.list(OTHER, { q: 'boss' })).total).toBe(0);
  });
  it('a name with other words is the search word by word, as before', async () => {
    const { svc } = world(ABOUT_ANN());
    expect(ids(await svc.list(OTHER, { q: 'ann price' }))).toEqual(['shared', 'about-ann']);
  });
  it('the people picked or named come back, so each card can show them first', async () => {
    const { svc } = world();
    expect((await svc.list(OTHER, { people: 'e-ben' })).focus).toEqual(['e-ben']);
    expect((await svc.list(OTHER, { q: 'annie', people: 'e-ben' })).focus).toEqual(['e-ben', 'e-ann']);
    expect((await svc.calendar(OTHER, { ...MONTH, q: 'ben' })).focus).toEqual(['e-ben']);
    expect((await svc.pipeline(OTHER, { q: 'lagoon' })).focus).toEqual([]);
  });
});

describe('the quick buttons and the chat on each row', () => {
  const MORE = () => [
    ...TASKS(),
    task('assigned', ['e-ann'], { tag: 'verify_payment', status: 'in_progress', dueDate: day(1) }),
    task('to-approve', ['e-ann'], { tag: 'verify_payment', status: 'submitted', dueDate: day(2) }),
  ];
  const quick = async (who: never, kind: 'board' | 'sales' = 'board') =>
    Object.fromEntries((await world(MORE()).svc.list(who, {}, kind)).rows.map((r) => [r.id, (r as Row).quick]));

  it('what the server takes from this person on this task, and nothing more', async () => {
    expect(await quick(ANN)).toMatchObject({ late: ['start', 'done'], assigned: ['report'], 'to-approve': [], done: [] });
    expect(await quick(OTHER)).toMatchObject({ late: ['start', 'done'], today: ['start', 'done'], assigned: ['report', 'done'], 'to-approve': ['approve'] });
  });

  it("a team leader writes on their team's tasks as the task page lets them, and acts only on their own", async () => {
    const BEN = user('u-ben', 'closer');
    const rows = new Map((await world(MORE()).svc.list(BEN, {}, 'sales')).rows.map((r) => [r.id, r as Row]));
    expect([rows.get('late')!.quick, rows.get('late')!.canComment]).toEqual([[], true]);
    expect([rows.get('today')!.quick, rows.get('today')!.canComment]).toEqual([['start', 'done'], true]);
  });

  // owner, 2026-12-15 (28): Attach on each card, where the task's files would take the file
  it('Attach where the files take this person: management and closers, the people on it, whoever made it', async () => {
    const attach = async (who: never, kind: 'board' | 'sales' = 'board') =>
      Object.fromEntries((await world(MORE()).svc.list(who, {}, kind)).rows.map((r) => [r.id, (r as Row).canAttach]));
    expect(Object.values(await attach(OTHER)).every((x) => x === true)).toBe(true);
    expect(Object.values(await attach(user('u-ben', 'closer'), 'sales')).every((x) => x === true)).toBe(true);
    expect(await attach(ANN)).toMatchObject({ late: true, shared: true, done: true, assigned: true });
  });

  it("the cards of Home, My task plan and Sellers' tasks get the same buttons, and are not added to", async () => {
    const tasks = [...MORE(), task('made-by-ann', ['e-ben'], { createdById: 'u-ann', status: 'pending' })];
    const { svc } = world(tasks);
    const rows = [{ id: 'today', title: 'x' }, { id: 'late', title: 'y' }, { id: 'made-by-ann', title: 'z' }, { id: 'gone', title: 'kept' }];
    const ann = await svc.quickFor(ANN, rows);
    expect(ann.map((r) => r.id)).toEqual(['today', 'late', 'made-by-ann', 'gone']);
    expect(ann.map((r) => [(r as Row).quick, (r as Row).canComment, (r as Row).canAttach])).toEqual([
      [[], false, false], // Ben's: Ann reads it and no more
      [['start', 'done'], true, true],
      [[], false, true], // she made it: her files may go on it, as on its page
      [undefined, undefined, undefined], // not a task it can read: left as it came
    ]);
    const ben = new Map((await svc.quickFor(user('u-ben', 'closer'), rows)).map((r) => [r.id, r as Row]));
    // his team's task: comment and files, as the task page lets him; the moves stay the worker's
    expect([ben.get('late')!.quick, ben.get('late')!.canComment, ben.get('late')!.canAttach]).toEqual([[], true, true]);
    expect(await svc.quickFor(ANN, [])).toEqual([]);
  });

  it('a search on Home carries them too', async () => {
    const found = await world(MORE()).svc.found(ANN, { q: 'lagoon' }, [], 6);
    expect(found.rows.map((r) => [r.id, (r as Row).quick, (r as Row).canAttach])).toEqual([['late', ['start', 'done'], true], ['private', ['start', 'done'], true], ['shared', ['start', 'done'], true], ['done', [], true]]);
  });
});

describe("the sales team's tasks (a copy of All tasks for Sales)", () => {
  const BEN = user('u-ben', 'closer');
  it('every task of the sales team, whichever page made it: managers all, a team leader the team, a seller their own', async () => {
    const { svc } = world();
    expect(ids(await svc.list(BOSS, {}, 'sales'))).toEqual(['late', 'private', 'elsewhere', 'today', 'shared', 'no-date', 'done']);
    expect(ids(await svc.list(OTHER, {}, 'sales'))).toEqual(['late', 'elsewhere', 'today', 'shared', 'no-date', 'done']);
    expect(ids(await svc.list(BEN, {}, 'sales'))).toEqual(['late', 'elsewhere', 'today', 'shared', 'no-date', 'done']);
    expect(ids(await svc.list(ANN, {}, 'sales'))).toEqual(['late', 'private', 'elsewhere', 'shared', 'done']);
    expect((await svc.list(user('u-nobody', 'sales'), {}, 'sales')).total).toBe(0);
  });

  it('the faces are of the people in view only, and the level is said', async () => {
    const r = await world().svc.list(ANN, {}, 'sales');
    expect([r.people.map((p) => p.id), r.level]).toEqual([['e-ann'], 'self']);
    expect((await world().svc.list(ANN, { people: 'e-ben' }, 'sales')).total).toBe(1);
  });

  it('the calendar and the pipeline are the same search', async () => {
    const { svc } = world();
    expect(ids(await svc.calendar(ANN, MONTH, 'sales'))).toEqual(['late', 'private', 'elsewhere', 'shared', 'done']);
    expect((await svc.pipeline(ANN, {}, 'sales')).total).toBe(5);
  });
});

describe("each row: the people's own last word, and what kind of work it is", () => {
  const more = {
    taskComment: [
      ...COMMENTS,
      // written on the activity, not on the task: the task's chat shows it all the same
      { taskId: null, recordType: 'visit_plan', recordId: 'p1', authorId: 'u-ann', body: 'Customer wants a 2-bed', createdAt: day(0), reminder: false },
      { taskId: 'from-activity', recordType: 'visit_plan', recordId: 'p1', authorId: 'u-boss', body: 'Good, send the price', createdAt: day(-1), reminder: false },
    ],
    visitPlan: [{ id: 'p1', workflowTemplate: 'call_appointment', actionType: null, customerType: null }, { id: 'p2', workflowTemplate: 'old_customer' }],
    booking: [{ id: 'b-won', status: 'completed' }, { id: 'b-open', status: 'negotiation' }],
    dealStage: [{ key: 'completed', isWon: true }, { key: 'negotiation', isWon: false }],
  };
  const TASKS2 = () => [
    ...TASKS(),
    task('from-activity', ['e-ann'], { visitPlanId: 'p1', dueDate: day(1) }),
    task('old', ['e-ann'], { visitPlanId: 'p2', tag: 'visit', dueDate: day(1) }),
    task('won', ['e-ann'], { dealId: 'b-won', tag: 'followup', dueDate: day(1) }),
    task('open-deal', ['e-ann'], { dealId: 'b-open', tag: 'followup', dueDate: day(1) }),
    task('party', ['e-ann'], { tag: 'event', dueDate: day(1) }),
  ];
  const rowsOf = async () => new Map((await world(TASKS2(), more).svc.list(BOSS, { pageSize: '100' }, 'sales')).rows.map((r) => [r.id, r as Row]));

  it("a manager's question after the seller's update does not hide the update", async () => {
    const rows = await rowsOf();
    // Ben's task: Ann asked last; what Ben himself wrote is kept beside it
    expect(rows.get('no-date')!.lastWritten).toMatchObject({ text: 'Ask the lagoon team first', byName: 'Ann' });
    expect(rows.get('no-date')!.theirLast).toMatchObject({ text: 'Started', byName: 'Ben' });
    // the newest was theirs: said once
    expect(rows.get('done')!.theirLast).toBeNull();
  });

  it("a line written on the task's activity is on the task", async () => {
    const rows = await rowsOf();
    expect(rows.get('from-activity')!.lastWritten).toMatchObject({ text: 'Customer wants a 2-bed', byName: 'Ann' });
    expect(rows.get('from-activity')!.theirLast).toBeNull();
  });

  it('the kind, from what the task records', async () => {
    const rows = await rowsOf();
    const kinds = Object.fromEntries(['from-activity', 'old', 'won', 'open-deal', 'party', 'late'].map((id) => [id, rows.get(id)!.category.label]));
    expect(kinds).toEqual({ 'from-activity': 'Call', old: 'Old customer', won: 'Sold', 'open-deal': 'Customer', party: 'Others', late: 'Task' });
  });
});
