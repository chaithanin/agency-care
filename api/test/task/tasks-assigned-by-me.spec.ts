import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { bangkokToday } from '../../src/common/day-range';
import { ManagementService } from '../../src/management/management.service';
import { AGENCY_TEAM_REQUEST_SOURCE } from '../../src/task/agency-team-request.rules';
import { AssignedByMeService } from '../../src/task/assigned-by-me.service';
import {
  CREATED_BY_ONLY_ME, MAX_PEOPLE, assignedByMeWhere, assignerIds, countAssigned, isAssignedByMe, matchesAssignedStatus,
  orderAssigned, readAssignedStatus, readCreatedBy, readPeople, theirLastUpdate,
} from '../../src/task/task-assigned-by-me.rules';
import { managedIn } from '../../src/task/task-edit.rules';
import { TaskService } from '../../src/task/task.service';

/**
 * "Assigned by me" on My Day & Tasks, and the four tiles that follow what is on screen (owner,
 * 2027-01-01: "another category - the tasks I added for other people. I can choose all or one by one,
 * I can see which people I assigned, and what status each one is at, so I can control from here
 * whether they follow it or not. The data is in the wrong place").
 *
 * What was wrong: GET /tasks/summary counted by role - a salesperson their tasks as lead only, a closer
 * their team, and EVERYBODY ELSE every task in the company - while the list under the tiles used the
 * task sight (task-sight.ts). So a manager saw 1358 pending above a list of one person, and HR,
 * Marketing and Support saw the company's totals above their own handful.
 *
 * What this proves:
 *   the rule      every task I made for somebody else, by either of my ids; not the system's or the
 *                 AI's; not one only I am on; a shared task once per person in the chips, once in total
 *   the tiles     the same `where` as the list (task-view.ts): for every role and every filter the
 *                 tiles add up to the list's length - never a task the list would not show
 *   the tab       the chips, the totals, the order, their last update (not mine), the report, Remind
 *   negatives     a salesperson never gets company totals; createdBy takes only 'me'; people= narrows
 *                 and never widens; a private task stays out
 */

type Row = Record<string, any>;
const DAY = 86400000;
const TODAY = bangkokToday();
const day = (offset: number) => new Date(Date.parse(`${TODAY}T00:00:00.000Z`) + offset * DAY);

/** Enough of Prisma's `where` to run the real fragments against rows. */
function cmp(value: any, cond: any): boolean {
  const v = value instanceof Date ? value.getTime() : value;
  if (cond instanceof Date) return v === cond.getTime();
  if (cond === null || typeof cond !== 'object' || Array.isArray(cond)) return (value ?? null) === cond;
  return Object.entries(cond).every(([op, x]: [string, any]) => {
    const y = x instanceof Date ? x.getTime() : x;
    switch (op) {
      case 'in': return (x as unknown[]).includes(value);
      case 'notIn': return !(x as unknown[]).includes(value);
      case 'has': return (value ?? []).includes(x);
      case 'hasSome': return (x as unknown[]).some((e) => (value ?? []).includes(e));
      case 'isEmpty': return ((value ?? []).length === 0) === x;
      case 'equals': return JSON.stringify(value ?? null) === JSON.stringify(x);
      case 'lt': return v != null && v < y;
      case 'lte': return v != null && v <= y;
      case 'gt': return v != null && v > y;
      case 'gte': return v != null && v >= y;
      case 'not': return (value ?? null) !== x;
      case 'contains': return String(value ?? '').toLowerCase().includes(String(x).toLowerCase());
      case 'mode': return true;
      default: return value && typeof value === 'object' ? matches(value, { [op]: x }) : false;
    }
  });
}
function matches(row: Row, where?: Row): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) => {
    if (k === 'OR') return (v as Row[]).some((w) => matches(row, w));
    if (k === 'AND') return (Array.isArray(v) ? v : [v]).every((w: Row) => matches(row, w));
    if (k === 'NOT') return !(Array.isArray(v) ? v : [v]).some((w: Row) => matches(row, w));
    return cmp(row[k], v);
  });
}

// ─── The people ──────────────────────────────────────────────────────────────
const EMPS: Row[] = [
  { id: 'e-boss', name: 'Nina', userId: 'u-boss', teamId: null, position: 'admin_manager', photoUrl: null },
  { id: 'e-sam', name: 'Sam', userId: 'u-sam', teamId: 'team-1', position: 'sales', photoUrl: 'sam.jpg' },
  { id: 'e-sue', name: 'Sue', userId: 'u-sue', teamId: 'team-1', position: 'sales', photoUrl: null },
  { id: 'e-cole', name: 'Cole', userId: 'u-cole', teamId: null, position: 'closer', photoUrl: null },
  { id: 'e-hana', name: 'Hana', userId: 'u-hana', teamId: null, position: 'hr', photoUrl: null },
  { id: 'e-mara', name: 'Mara', userId: 'u-mara', teamId: null, position: 'marketing', photoUrl: null },
];
const who = (role: string, id: string) => ({ id, name: id, role, activeRole: role }) as never;
const MANAGER = who('manager', 'u-boss');
const SALES = who('sales', 'u-sam');
const CLOSER = who('closer', 'u-cole');
const HR = who('hr', 'u-hana');
const MARKETING = who('marketing', 'u-mara');

// ─── The tasks ───────────────────────────────────────────────────────────────
const base = (over: Row): Row => ({
  title: over.id, description: null, tag: 'general', type: 'manual', priority: 'medium', status: 'pending',
  assignedToId: null, assigneeIds: over.assignedToId ? [over.assignedToId] : [], createdById: null, privateOwnerId: null,
  carryCount: 0, dueDate: day(1), dueTime: null, doneAt: null, reason: null, report: null, agencyId: null, customerName: null,
  sourceType: null, sourceId: null, isRecurring: false, visitPlanId: null, dealId: null, customerLeadId: null, depositId: null,
  onboardingId: null, workflowInstanceId: null, helpRequestId: null,
  createdAt: new Date(Date.now() - DAY), updatedAt: new Date(Date.now() - DAY), ...over,
});
const ROWS = (): Row[] => [
  // Nina (manager) gave these - by her USER id (Management -> Assign) and her EMPLOYEE id (+ Add Task)
  base({ id: 't1', createdById: 'u-boss', assignedToId: 'e-sam', dueDate: day(2) }),
  base({ id: 't2', createdById: 'e-boss', assignedToId: 'e-sue', status: 'in_progress', dueDate: day(0), carryCount: 2 }), // 2 days late
  base({
    id: 't3', createdById: 'e-boss', assignedToId: 'e-sam', assigneeIds: ['e-sam', 'e-sue'], status: 'done', doneAt: new Date(),
    report: { completion: { text: 'Both agencies visited, price list sent', at: '2027-01-01T03:00:00.000Z', byName: 'Sue' } },
  }),
  base({ id: 't4', createdById: 'e-boss', assignedToId: 'e-boss', assigneeIds: ['e-boss'] }), // only me
  base({ id: 't4b', createdById: 'u-boss', assignedToId: 'e-boss', assigneeIds: [] }), // only me, older row with no list
  base({ id: 't6', createdById: 'u-boss', assignedToId: 'e-sue', type: 'ai' }), // the AI's, though under her id
  base({ id: 't10', createdById: 'e-boss', assignedToId: 'e-boss', assigneeIds: ['e-boss', 'e-sam'], dueDate: day(1) }), // shared with me
  base({ id: 't11', createdById: 'u-boss', assignedToId: 'e-sam', status: 'cancelled', reason: 'Not needed any more' }),
  base({ id: 't14', createdById: 'u-boss', assignedToId: 'e-sue', status: 'waiting', dueDate: day(3) }),
  // the system's
  base({ id: 't5', createdById: null, assignedToId: 'e-sam', type: 'auto' }),
  // HR gave two: a plain one, and one on the Management flow whose due day is a manager's
  base({ id: 't7', createdById: 'e-hana', assignedToId: 'e-sam' }),
  base({ id: 't15', createdById: 'e-hana', assignedToId: 'e-sue', tag: 'follow_up_customer' }),
  // Marketing gave one by user id; it is late by its date
  base({ id: 't8', createdById: 'u-mara', assignedToId: 'e-sue', dueDate: day(-3) }),
  // Sam's own
  base({ id: 't9', createdById: 'e-sam', assignedToId: 'e-sam' }),
  // Sue's private task: nobody else sees it, not even the manager (Sue does not report to her)
  base({ id: 't12', createdById: 'e-sue', assignedToId: 'e-sue', privateOwnerId: 'e-sue' }),
  // the closer's agency request to Sam
  base({ id: 't13', createdById: 'e-cole', assignedToId: 'e-sam', sourceType: AGENCY_TEAM_REQUEST_SOURCE, agencyId: 'a1' }),
];

function world(opts: { comments?: Row[]; audits?: Row[] } = {}) {
  const tasks = ROWS();
  const withRelations = (t: Row) => {
    const lead = EMPS.find((e) => e.id === t.assignedToId);
    return { ...t, assignedTo: lead ? { id: lead.id, name: lead.name, code: null, teamId: lead.teamId } : null, agency: t.agencyId ? { id: t.agencyId, name: 'Agency One' } : null, visitPlan: null };
  };
  const byWhere = (w?: Row) => EMPS.filter((e) => {
    if (!w) return true;
    if (w.id?.in) return w.id.in.includes(e.id);
    if (w.id) return e.id === w.id;
    if (w.userId) return e.userId === w.userId;
    if (w.teamId?.in) return w.teamId.in.includes(e.teamId);
    return false;
  });
  const prisma: Row = {
    employee: {
      findUnique: jest.fn(async (a: Row) => byWhere(a.where)[0] ?? null),
      findFirst: jest.fn(async (a: Row) => {
        const e = byWhere(a?.where)[0];
        return e ? { ...e, directReports: [] } : null;
      }),
      findMany: jest.fn(async (a?: Row) => byWhere(a?.where).map((e) => ({ ...e, user: { photoUrl: null } }))),
    },
    team: { findMany: jest.fn(async () => []) },
    agencyAssignment: { findMany: jest.fn(async () => []) },
    booking: { findMany: jest.fn(async () => []) },
    dealStage: { findMany: jest.fn(async () => []) },
    task: {
      count: jest.fn(async (a?: Row) => tasks.filter((t) => matches(withRelations(t), a?.where)).length),
      findMany: jest.fn(async (a?: Row) => {
        const found = tasks.map(withRelations).filter((t) => matches(t, a?.where));
        return typeof a?.take === 'number' ? found.slice(0, a.take) : found;
      }),
    },
    taskComment: {
      findMany: jest.fn(async (a: Row) => (opts.comments ?? []).filter((c) => matches(c, a.where))),
    },
    auditLog: {
      findMany: jest.fn(async (a: Row) => (opts.audits ?? []).filter((c) => matches(c, a.where))),
    },
  };
  const tasksSvc = new TaskService(prisma as never, { get: () => undefined } as never, {} as never, {} as never, {} as never,
    {} as never, {} as never, undefined, { closableBy: async () => new Set<string>() } as never);
  const assigned = new AssignedByMeService(prisma as never);
  return { prisma, tasksSvc, assigned };
}

const ids = (rows: Row[]) => rows.map((t) => t.id).sort();
/** Every task the tiles count: each status once. */
const allOf = (s: Row) => s.total + s.waiting + s.cancelled;

// ═══ 1. The rule ═════════════════════════════════════════════════════════════
describe('which tasks are "assigned by me"', () => {
  const NINA = { userId: 'u-boss', employeeId: 'e-boss' };

  it('both of my ids, each once; an account with no employee record has only its login', () => {
    expect(assignerIds(NINA)).toEqual(['e-boss', 'u-boss']);
    expect(assignerIds({ userId: 'u-x', employeeId: null })).toEqual(['u-x']);
  });

  it.each([
    ['made with + Add Task (my employee id)', { createdById: 'e-boss', type: 'manual', assignedToId: 'e-sam', assigneeIds: ['e-sam'] }, true],
    ['made in Management (my user id)', { createdById: 'u-boss', type: 'manual', assignedToId: 'e-sam', assigneeIds: ['e-sam'] }, true],
    ['shared with me and Sam: Sam was given work', { createdById: 'e-boss', type: 'manual', assignedToId: 'e-boss', assigneeIds: ['e-boss', 'e-sam'] }, true],
    ['Sam leads and I share it', { createdById: 'e-boss', type: 'manual', assignedToId: 'e-sam', assigneeIds: ['e-sam', 'e-boss'] }, true],
    ['only me', { createdById: 'e-boss', type: 'manual', assignedToId: 'e-boss', assigneeIds: ['e-boss'] }, false],
    ['only me, an older row with no list', { createdById: 'u-boss', type: 'manual', assignedToId: 'e-boss', assigneeIds: [] }, false],
    ['the system\'s', { createdById: 'u-boss', type: 'auto', assignedToId: 'e-sam', assigneeIds: ['e-sam'] }, false],
    ['the AI\'s', { createdById: 'e-boss', type: 'ai', assignedToId: 'e-sam', assigneeIds: ['e-sam'] }, false],
    ['somebody else made it', { createdById: 'e-hana', type: 'manual', assignedToId: 'e-sam', assigneeIds: ['e-sam'] }, false],
    ['nobody made it', { createdById: null, type: 'manual', assignedToId: 'e-sam', assigneeIds: ['e-sam'] }, false],
  ])('%s -> %s, and the Prisma `where` says the same', (_name, t, expected) => {
    expect(isAssignedByMe(NINA, t)).toBe(expected);
    expect(matches(t, assignedByMeWhere(NINA) as Row)).toBe(expected);
  });

  it('without an employee record nothing is "only me": every task I made counts', () => {
    const me = { userId: 'u-x', employeeId: null };
    const t = { createdById: 'u-x', type: 'manual', assignedToId: 'e-sam', assigneeIds: ['e-sam'] };
    expect(isAssignedByMe(me, t)).toBe(true);
    expect(matches(t, assignedByMeWhere(me) as Row)).toBe(true);
  });

  it('a shared task counts once for each person in the chips and once in the totals; late is part of open', () => {
    const rows = ROWS().filter((t) => isAssignedByMe(NINA, t));
    expect(ids(rows)).toEqual(['t1', 't10', 't11', 't14', 't2', 't3']);
    const { people, totals } = countAssigned(rows, NINA, TODAY);
    expect(totals).toMatchObject({ open: 4, late: 1, done: 1, cancelled: 1, pending: 2, inProgress: 1, waiting: 1, total: 5 });
    const sue = people.find((p) => p.employeeId === 'e-sue')!;
    const sam = people.find((p) => p.employeeId === 'e-sam')!;
    expect(sue).toMatchObject({ open: 2, late: 1, done: 1, cancelled: 0 });
    expect(sam).toMatchObject({ open: 2, late: 0, done: 1, cancelled: 1 });
    // t3 is Sam's AND Sue's: twice in the chips, once in the totals
    expect(sam.done + sue.done).toBe(2);
    expect(totals.done).toBe(1);
    // I am never a chip of my own
    expect(people.map((p) => p.employeeId)).not.toContain('e-boss');
    // whoever needs following up first: as much open work, but late
    expect(people.map((p) => p.employeeId)).toEqual(['e-sue', 'e-sam']);
  });

  it('late first (most days on top), then open by due day with undated last, then done, then cancelled', () => {
    const rows = [
      { id: 'cancelled', status: 'cancelled', dueDate: day(-9), carryCount: 0, updatedAt: new Date() },
      { id: 'done', status: 'done', dueDate: day(-1), carryCount: 0, doneAt: new Date() },
      { id: 'undated', status: 'pending', dueDate: null, carryCount: 0 },
      { id: 'tomorrow', status: 'pending', dueDate: day(1), carryCount: 0 },
      { id: 'late1', status: 'pending', dueDate: day(-1), carryCount: 0 },
      { id: 'late5', status: 'in_progress', dueDate: day(0), carryCount: 5 },
      { id: 'today', status: 'waiting', dueDate: day(0), carryCount: 0 },
    ];
    expect(orderAssigned(rows, TODAY).map((r) => r.id)).toEqual(['late5', 'late1', 'today', 'tomorrow', 'undated', 'done', 'cancelled']);
  });

  it('the status choices: the default hides cancelled; late is the one definition of late', () => {
    const late = { status: 'pending', dueDate: day(0), carryCount: 1 };
    expect(matchesAssignedStatus({ status: 'cancelled' }, '', TODAY)).toBe(false);
    expect(matchesAssignedStatus({ status: 'cancelled' }, 'all', TODAY)).toBe(true);
    expect(matchesAssignedStatus({ status: 'done' }, '', TODAY)).toBe(true);
    expect(matchesAssignedStatus({ status: 'waiting' }, 'open', TODAY)).toBe(true);
    expect(matchesAssignedStatus(late, 'late', TODAY)).toBe(true);
    expect(matchesAssignedStatus({ status: 'pending', dueDate: day(1), carryCount: 0 }, 'late', TODAY)).toBe(false);
    expect(readAssignedStatus(undefined)).toBe('');
    expect(readAssignedStatus('late')).toBe('late');
    expect(readAssignedStatus('everything')).toBeNull();
  });

  it('?people= keeps ids only, each once, at most 100', () => {
    expect(readPeople('e-sam, e-sue,e-sam,,bad id!,x;drop')).toEqual(['e-sam', 'e-sue']);
    expect(readPeople(['e-a,e-b', 'e-c'])).toEqual(['e-a', 'e-b', 'e-c']);
    expect(readPeople(undefined)).toEqual([]);
    expect(readPeople(Array.from({ length: 150 }, (_, i) => `e-${i}`).join(','))).toHaveLength(MAX_PEOPLE);
  });

  it('?createdBy= takes only "me": somebody else\'s id is refused, not ignored', () => {
    expect(readCreatedBy('me')).toEqual({ me: true });
    expect(readCreatedBy(undefined)).toEqual({ me: false });
    expect(readCreatedBy('u-hana')).toEqual({ me: false, error: CREATED_BY_ONLY_ME });
  });

  it('their last update is theirs: my own reminder or edit is not their answer', () => {
    const at = (h: number) => new Date(Date.UTC(2027, 0, 1, h));
    const marks = [
      { at: at(9), byUserId: 'u-boss', what: 'wrote' as const }, // my reminder-ish line, newest
      { at: at(7), byUserId: 'u-sam', what: 'changed' as const },
      { at: at(8), byUserId: 'u-sam', what: 'wrote' as const },
    ];
    expect(theirLastUpdate(marks, new Set(['u-sam']))).toEqual({ at: at(8), byUserId: 'u-sam', what: 'wrote' });
    expect(theirLastUpdate(marks, new Set(['u-sue']))).toBeNull();
  });
});

// ═══ 2. The tiles follow the view, never wider than the list ═════════════════
describe('GET /tasks/summary counts what the list shows', () => {
  const ROLES: [string, never][] = [['manager', MANAGER], ['sales', SALES], ['closer', CLOSER], ['hr', HR], ['marketing', MARKETING]];
  const FILTERS: Row[] = [{}, { assignedToId: 'e-sue' }, { from: TODAY, to: TODAY }, { tag: 'general' }, { customerName: 'nobody' }];

  it.each(ROLES)('%s: for every filter the tiles add up to the list under them', async (_role, user) => {
    const { tasksSvc } = world();
    for (const f of FILTERS) {
      const list = await tasksSvc.list(user, f);
      const s = await tasksSvc.summary(user, f);
      expect({ f, all: allOf(s) }).toEqual({ f, all: list.length });
      // and the open / late figures are of those same tasks
      const open = list.filter((t: Row) => t.status !== 'done' && t.status !== 'cancelled');
      expect(s.open).toBe(open.length);
      expect(s.overdue).toBeLessThanOrEqual(s.open);
    }
  });

  it('a salesperson gets their own tasks, never the company\'s - whatever they ask for', async () => {
    const { tasksSvc } = world();
    const mine = await tasksSvc.summary(SALES, {});
    expect(allOf(mine)).toBe(8); // t1 t3 t5 t7 t9 t10 t11 t13: the ones Sam is on
    const company = await tasksSvc.summary(MANAGER, {});
    expect(allOf(company)).toBe(ROWS().length - 1); // every task but Sue's private one
    // asking for a colleague is ignored for sales, as on the list
    expect(allOf(await tasksSvc.summary(SALES, { assignedToId: 'e-sue' }))).toBe(8);
    // people= narrows to the tasks Sam shares with Sue, and never reaches Sue's own
    expect(allOf(await tasksSvc.summary(SALES, { people: 'e-sue' }))).toBe(1);
  });

  it('HR and Marketing no longer see the company: their own tasks and the ones they gave', async () => {
    const { tasksSvc } = world();
    expect(allOf(await tasksSvc.summary(HR, {}))).toBe(2); // t7, t15
    expect(allOf(await tasksSvc.summary(MARKETING, {}))).toBe(1); // t8, made with her user id
    // people= cannot widen: Sam is on 8 tasks, HR sees one of them
    expect(allOf(await tasksSvc.summary(HR, { people: 'e-sam' }))).toBe(1);
  });

  it('a private task is in nobody else\'s tiles, not even a manager\'s', async () => {
    const { tasksSvc, prisma } = world();
    await tasksSvc.summary(MANAGER, { people: 'e-sue' });
    const where = prisma.task.count.mock.calls[0][0].where;
    const t12 = ROWS().find((t) => t.id === 't12')!;
    expect(matches(t12, where.AND[0])).toBe(false);
  });

  it('createdBy=me: the tasks I gave - the manager\'s figures', async () => {
    const { tasksSvc } = world();
    const s = await tasksSvc.summary(MANAGER, { createdBy: 'me' });
    expect(s).toMatchObject({ pending: 2, inProgress: 1, done: 1, overdue: 1, late: 1, open: 4, waiting: 1, cancelled: 1 });
    // one person: Sue's share of them
    const sue = await tasksSvc.summary(MANAGER, { createdBy: 'me', people: 'e-sue' });
    expect(sue).toMatchObject({ pending: 0, inProgress: 1, waiting: 1, done: 1, overdue: 1, open: 2, cancelled: 0 });
    // both of my ids, for the other roles too
    expect(await tasksSvc.summary(HR, { createdBy: 'me' })).toMatchObject({ pending: 2, open: 2 });
    expect(await tasksSvc.summary(MARKETING, { createdBy: 'me' })).toMatchObject({ pending: 1, overdue: 1 });
    expect(await tasksSvc.summary(CLOSER, { createdBy: 'me' })).toMatchObject({ pending: 1, open: 1 });
  });

  it('createdBy=me for a salesperson: only what is in their sight, and their own task is not "given"', async () => {
    const { tasksSvc } = world();
    const s = await tasksSvc.summary(SALES, { createdBy: 'me' });
    expect(allOf(s)).toBe(0);
  });

  it('createdBy takes only "me": somebody else\'s tasks cannot be asked for, by any role', async () => {
    const { tasksSvc } = world();
    for (const [, user] of ROLES) {
      await expect(tasksSvc.summary(user, { createdBy: 'u-hana' })).rejects.toBeInstanceOf(BadRequestException);
      await expect(tasksSvc.summary(user, { createdBy: 'e-boss' })).rejects.toThrow(CREATED_BY_ONLY_ME);
    }
  });

  it('a date that is not a date is refused, not read as "every day"', async () => {
    const { tasksSvc } = world();
    await expect(tasksSvc.summary(MANAGER, { from: 'yesterday' })).rejects.toThrow(/not a date/);
  });

  it('with no parameters the old callers still get the five old numbers', async () => {
    const { tasksSvc } = world();
    const s = await tasksSvc.summary(MANAGER);
    expect(Object.keys(s)).toEqual(expect.arrayContaining(['pending', 'inProgress', 'done', 'overdue', 'total']));
  });
});

// ═══ 3. The Assigned by me tab ═══════════════════════════════════════════════
describe('GET /tasks/assigned-by-me', () => {
  const COMMENTS: Row[] = [
    { taskId: 't1', authorId: 'u-sam', reminder: false, createdAt: new Date('2027-01-01T02:00:00Z') },
    { taskId: 't1', authorId: 'u-boss', reminder: false, createdAt: new Date('2027-01-01T05:00:00Z') }, // mine: not their update
    { taskId: 't1', authorId: 'u-boss', reminder: true, createdAt: new Date('2027-01-01T04:00:00Z') },
  ];
  const AUDITS: Row[] = [{ entity: 'task', entityId: 't2', userId: 'u-sue', createdAt: new Date('2027-01-01T01:00:00Z') }];

  it('the chips are everybody I gave work to; the totals and the tiles are one figure', async () => {
    const { assigned, tasksSvc } = world({ comments: COMMENTS, audits: AUDITS });
    const r = await assigned.list(MANAGER, {});
    expect(r.people.map((p) => [p.employeeId, p.name, p.open, p.late, p.done])).toEqual([['e-sue', 'Sue', 2, 1, 1], ['e-sam', 'Sam', 2, 0, 1]]);
    expect(r.people[1].photoUrl).toBe('sam.jpg');
    const s = await tasksSvc.summary(MANAGER, { createdBy: 'me' });
    expect({ open: r.totals.open, late: r.totals.late, done: r.totals.done, cancelled: r.totals.cancelled })
      .toEqual({ open: s.open, late: s.late, done: s.done, cancelled: s.cancelled });
  });

  it('late first, cancelled hidden by default; each row says who it is for and what they last did', async () => {
    const { assigned } = world({ comments: COMMENTS, audits: AUDITS });
    const r = await assigned.list(MANAGER, {});
    expect(r.tasks.map((t) => t.id)).toEqual(['t2', 't10', 't1', 't14', 't3']);
    const [t2, t10, t1, , t3] = r.tasks;
    expect(t2).toMatchObject({ daysLate: 2, status: 'in_progress', canRemind: true });
    expect(t2.lastUpdate).toMatchObject({ what: 'changed', employeeId: 'e-sue', name: 'Sue' });
    expect(t10.people.map((p) => p.employeeId)).toEqual(['e-sam']); // not me
    expect(t10.withMe).toBe(true);
    // Sam's line, not my newer one; my reminder is its own field
    expect(t1.lastUpdate).toMatchObject({ what: 'wrote', employeeId: 'e-sam' });
    expect(t1.lastUpdate!.at).toEqual(new Date('2027-01-01T02:00:00Z'));
    expect(t1.lastReminderAt).toEqual(new Date('2027-01-01T04:00:00Z'));
    expect(t3.completion).toMatchObject({ text: 'Both agencies visited, price list sent', byName: 'Sue' });
    expect(t3.canRemind).toBe(false);
    expect(t3.people.map((p) => p.employeeId)).toEqual(['e-sam', 'e-sue']);
  });

  it('one person chosen: their tasks and their totals; the chips keep everybody', async () => {
    const { assigned } = world();
    const r = await assigned.list(MANAGER, { people: 'e-sue' });
    expect(r.chosen).toEqual(['e-sue']);
    expect(r.people).toHaveLength(2);
    expect(r.totals).toMatchObject({ open: 2, late: 1, done: 1, cancelled: 0 });
    expect(r.tasks.map((t) => t.id)).toEqual(['t2', 't14', 't3']);
  });

  it('a status narrows the list, not the chips; cancelled shows with its reason', async () => {
    const { assigned } = world();
    const r = await assigned.list(MANAGER, { status: 'cancelled' });
    expect(r.tasks.map((t) => [t.id, t.reason])).toEqual([['t11', 'Not needed any more']]);
    expect(r.people).toHaveLength(2);
    expect((await assigned.list(MANAGER, { status: 'late' })).tasks.map((t) => t.id)).toEqual(['t2']);
    await expect(assigned.list(MANAGER, { status: 'everything' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('the due day can be moved only where PATCH /tasks/:id would accept it', async () => {
    const { assigned } = world();
    const r = await assigned.list(HR, {});
    expect(managedIn({ tag: 'follow_up_customer' })).toBe('management');
    const by = new Map(r.tasks.map((t) => [t.id, t]));
    expect(by.get('t7')!.canMoveDue).toBe(true);
    expect(by.get('t15')!.canMoveDue).toBe(false); // a Management task's day is a manager's
  });

  it('a salesperson is never shown what others gave, and a date range is by due day', async () => {
    const { assigned } = world();
    const sam = await assigned.list(SALES, {});
    expect(sam.people).toEqual([]);
    expect(sam.tasks).toEqual([]);
    const today = await assigned.list(MANAGER, { from: TODAY, to: TODAY });
    expect(today.tasks.map((t) => t.id)).toEqual(['t2']);
  });
});

// ═══ 4. Remind: whoever gave the task may ring them ═════════════════════════
describe('POST /management/tasks/:id/remind from the tab', () => {
  function make(createdById: string, me: { id: string } | null) {
    const created: Row[] = [];
    const task = { id: 't7', title: 'Send the contract', status: 'pending', assignedToId: 'e-sam', assigneeIds: ['e-sam'], createdById, assignedTo: { userId: 'u-sam', name: 'Sam' } };
    const prisma = {
      task: { findUnique: async () => task },
      taskComment: {
        findMany: async () => [],
        count: async () => 0,
        create: async (a: { data: Row }) => { created.push(a.data); return { id: 'c1', ...a.data, createdAt: new Date() }; },
      },
      user: { findMany: async () => [] },
      employee: { findFirst: async () => (me ? { ...me, directReports: [] } : null) },
    };
    const notify = { createInAppFor: async () => undefined };
    return { svc: new ManagementService(prisma as never, notify as never, {} as never), created };
  }

  it('HR who made it with + Add Task (employee id) may remind', async () => {
    const { svc, created } = make('e-hana', { id: 'e-hana' });
    await svc.remind(HR, 't7', 'Any news?');
    expect(created[0]).toMatchObject({ body: 'Any news?', reminder: true, authorId: 'u-hana' });
  });

  it('and so may whoever made it in Management (user id)', async () => {
    const { svc, created } = make('u-hana', { id: 'e-hana' });
    await svc.remind(HR, 't7');
    expect(created[0]).toMatchObject({ reminder: true });
  });

  it('somebody who neither made it nor is on it is refused', async () => {
    const { svc, created } = make('e-hana', { id: 'e-mara' });
    await expect(svc.remind(MARKETING, 't7')).rejects.toThrow(/access/i);
    expect(created).toHaveLength(0);
  });
});
