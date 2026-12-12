import { readFileSync } from 'fs';
import { join } from 'path';
import { HelpTaskLinkService } from '../../src/help-request/help-task-link.service';
import { HomeService } from '../../src/home/home.service';
import { ManagementService } from '../../src/management/management.service';
import { TaskService } from '../../src/task/task.service';
import { bangkokToday } from '../../src/common/day-range';
import {
  carryAfterRedate, isTaskOverdue, overdueTaskSql, overdueTaskWhere, taskDaysOverdue,
} from '../../src/task/task-overdue.rules';
import * as web from '../../../web/src/utils/taskOverdue';
import { taskBuckets } from '../../../web/src/utils/agencyProfile';

/**
 * One definition of "overdue" for a task (owner, 2026-12-01: "The Overdue counter is always 0 -
 * should it count tasks that are past their due date and not done?" - yes).
 *
 * What was wrong: the nightly roll-over (task.service.ts rollOverdueTasks, 00:05 Bangkok) moves every
 * unfinished late task's due date ONTO TODAY and adds the days it was late to `carry_count`. Every
 * reader that asked `dueDate < today` - the Team cards, the dashboard KPI, the list those numbers
 * open, the home and report figures, the escalation reminder - therefore found nothing after
 * midnight. Others asked for `status = 'overdue'`, which the same job turns back into `pending`.
 *
 * The definition (api/src/task/task-overdue.rules.ts, mirrored in web/src/utils/taskOverdue.ts):
 *   overdue       open (not done/cancelled) AND (carryCount > 0 OR dueDate < today)
 *   days overdue  carryCount + max(0, today - dueDate)
 * and setting a new due date clears the carry, or a task moved to next week stays overdue for ever.
 *
 * What this proves: a task rolled by the cron (due today, carry 3) counts as overdue - 3 days - in
 * team(), the dashboard KPI and list(filter=overdue), and all three agree; a done task with a carry
 * does not; an on-time task does not; re-dating clears it (both edit paths, and only when the day
 * actually moves).
 */

type Row = Record<string, any>;
const DAY = 86400000;
const TODAY = bangkokToday();
const day = (offset: number) => new Date(Date.parse(`${TODAY}T00:00:00.000Z`) + offset * DAY);
const ymd = (offset: number) => day(offset).toISOString().slice(0, 10);

/** Just enough of Prisma's `where` to run the real fragments against rows. */
function cmp(value: any, cond: any): boolean {
  const v = value instanceof Date ? value.getTime() : value;
  if (cond instanceof Date) return v === cond.getTime();
  if (cond === null || typeof cond !== 'object' || Array.isArray(cond)) return (value ?? null) === cond; // a column never set is null
  return Object.entries(cond).every(([op, x]: [string, any]) => {
    const y = x instanceof Date ? x.getTime() : x;
    switch (op) {
      case 'in': return (x as unknown[]).includes(value);
      case 'notIn': return !(x as unknown[]).includes(value);
      case 'has': return (value ?? []).includes(x);
      case 'hasSome': return (x as unknown[]).some((e) => (value ?? []).includes(e));
      case 'lt': return v != null && v < y;
      case 'lte': return v != null && v <= y;
      case 'gt': return v != null && v > y;
      case 'gte': return v != null && v >= y;
      case 'not': return value !== x;
      case 'contains': return String(value ?? '').toLowerCase().includes(String(x).toLowerCase());
      case 'mode': return true;
      // a relation filter (assignedTo: { name: ... }): the row here carries no relation, so no match
      default: return value && typeof value === 'object' ? matches(value, { [op]: x }) : false;
    }
  });
}
function matches(row: Row, where?: Row): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) => {
    if (k === 'OR') return (v as Row[]).some((w) => matches(row, w));
    if (k === 'AND') return (Array.isArray(v) ? v : [v]).every((w: Row) => matches(row, w));
    return cmp(row[k], v);
  });
}

const EMPS: Row[] = [
  { id: 'e-anna', name: 'Anna', userId: 'u-anna', isActive: true, position: 'admin_manager', departmentId: null, teamId: null },
  { id: 'e-max', name: 'Max', userId: 'u-max', isActive: true, position: 'admin_manager', departmentId: null, teamId: null },
];
const MANAGER = { id: 'u-max', name: 'Max', role: 'manager', activeRole: 'manager' } as never;

const base = (over: Row): Row => ({
  title: over.id, tag: 'general', type: 'manual', priority: 'medium', assignedToId: 'e-anna', assigneeIds: ['e-anna'],
  createdById: null, carryCount: 0, status: 'pending', dueDate: day(0), createdAt: new Date(), ...over,
});
const ROWS = () => [
  base({ id: 'rolled', dueDate: day(0), carryCount: 3, status: 'pending' }),        // the cron rolled it: due today, 3 days late
  base({ id: 'done-carry', dueDate: day(-5), carryCount: 5, status: 'done' }),     // finished late - not overdue now
  base({ id: 'cancel-carry', dueDate: day(-2), carryCount: 2, status: 'cancelled' }),
  base({ id: 'on-time', dueDate: day(1), carryCount: 0, status: 'in_progress' }),  // due tomorrow
  base({ id: 'fresh-today', dueDate: day(0), carryCount: 0, status: 'pending' }),  // due today, not late yet
];

function world(rows: Row[] = ROWS()) {
  const tasks = rows.map((r) => ({ ...r }));
  const prisma: Row = {
    department: { findFirst: async () => null },
    leaveRequest: { findMany: async () => [] },
    user: { findMany: async () => [], findUnique: async () => null },
    employee: {
      findMany: async (a?: Row) => EMPS.filter((e) => !a?.where?.id?.in || a.where.id.in.includes(e.id)),
      findFirst: async (a?: Row) => EMPS.find((e) => !a?.where?.userId || e.userId === a.where.userId) ?? null,
      findUnique: async (a: Row) => EMPS.find((e) => e.id === a.where.id) ?? null,
      count: async () => 1,
    },
    agency: { findUnique: async () => null },
    task: {
      rows: tasks,
      count: jest.fn(async (a?: Row) => tasks.filter((t) => matches(t, a?.where)).length),
      findMany: jest.fn(async (a?: Row) => tasks.filter((t) => matches(t, a?.where)).map((t) => ({ ...t, assignedTo: { name: 'Anna' } }))),
      findUnique: jest.fn(async (a: Row) => { const t = tasks.find((x) => x.id === a.where.id); return t ? { ...t, assignedTo: { teamId: null } } : null; }),
      update: jest.fn(async (a: Row) => { const t = tasks.find((x) => x.id === a.where.id)!; Object.assign(t, a.data); return { ...t }; }),
    },
  };
  const notif = { createInApp: jest.fn(async () => null), createInAppFor: jest.fn(async () => null) };
  const messaging = { notifyEmployee: jest.fn(async () => null), notifyEmployeeFor: jest.fn(async () => null), notifyEmployeeCard: jest.fn(async () => null) };
  const audit = { log: jest.fn(async () => null) };
  const realtime = { emitChange: jest.fn(), emitToUser: jest.fn() };
  const link = new HelpTaskLinkService(prisma as never, audit as never, realtime as never, notif as never, messaging as never);
  const mgmt = new ManagementService(prisma as never, notif as never, {} as never, link);
  const taskSvc = new TaskService(prisma as never, { get: () => undefined } as never, { advanceOnTaskDone: jest.fn() } as never,
    audit as never, messaging as never, notif as never, { isOn: jest.fn(async () => true) } as never, link);
  return { prisma, mgmt, taskSvc, row: (id: string) => tasks.find((t) => t.id === id)! };
}

describe('the rule', () => {
  const cases: [string, Row, number][] = [
    ['rolled by the cron: due today, carry 3', { status: 'pending', dueDate: day(0), carryCount: 3 }, 3],
    ['in progress and rolled: keeps its status, still late', { status: 'in_progress', dueDate: day(0), carryCount: 1 }, 1],
    ['late and not rolled yet (before 00:05, or waiting/submitted which the cron leaves alone)', { status: 'waiting', dueDate: day(-2), carryCount: 0 }, 2],
    ['rolled, then a day passed before the next roll', { status: 'pending', dueDate: day(-1), carryCount: 3 }, 4],
    ['done with a carry', { status: 'done', dueDate: day(-5), carryCount: 5 }, 0],
    ['cancelled with a carry', { status: 'cancelled', dueDate: day(-2), carryCount: 2 }, 0],
    ['due today, not late', { status: 'pending', dueDate: day(0), carryCount: 0 }, 0],
    ['due tomorrow', { status: 'pending', dueDate: day(1), carryCount: 0 }, 0],
    ['no due date, no carry', { status: 'pending', dueDate: null, carryCount: 0 }, 0],
    ['status overdue with no due date (the roll-over cannot touch it) - at least a day', { status: 'overdue', dueDate: null, carryCount: 0 }, 1],
  ];

  it.each(cases)('%s', (_name, t, days) => {
    expect(taskDaysOverdue(t, TODAY)).toBe(days);
    expect(isTaskOverdue(t, TODAY)).toBe(days > 0);
    // the Prisma fragment says the same thing about the same row
    expect(matches(t, overdueTaskWhere(TODAY))).toBe(days > 0);
  });

  it.each(cases)('the browser copy agrees: %s', (_name, t, days) => {
    const asJson = { ...t, dueDate: t.dueDate ? (t.dueDate as Date).toISOString() : null };
    expect(web.taskDaysOverdue(asJson, TODAY)).toBe(days);
    expect(web.isTaskOverdue(asJson, TODAY)).toBe(days > 0);
  });

  it('the SQL fragment says the same, with today bound as a parameter', () => {
    const q = overdueTaskSql('2026-12-01');
    expect(q.sql).toContain(`NOT IN ('done', 'cancelled')`);
    expect(q.sql).toContain('COALESCE(carry_count, 0) > 0');
    expect(q.sql).toContain('due_date < ?::date');
    expect(q.values).toEqual(['2026-12-01']);
    expect(q.sql).not.toContain('NOW()');
  });

  it('the Agency profile tasks tab buckets a rolled task as past the deadline, a done one not', () => {
    const b = taskBuckets([
      { id: 'r', title: 'r', status: 'pending', dueDate: `${ymd(0)}T00:00:00.000Z`, carryCount: 3 },
      { id: 'd', title: 'd', status: 'done', dueDate: `${ymd(-4)}T00:00:00.000Z`, carryCount: 4 },
      { id: 'o', title: 'o', status: 'pending', dueDate: `${ymd(0)}T00:00:00.000Z`, carryCount: 0 },
    ], TODAY);
    expect(b.overdue.map((t) => t.id)).toEqual(['r']);
    expect(b.open.map((t) => t.id)).toEqual(['o']);
  });
});

describe('Management: the Team card, the dashboard KPI and the list it opens agree', () => {
  it('team(): the rolled task is the one overdue, and it is not also counted as today', async () => {
    const { mgmt } = world();
    const anna = (await mgmt.team()).find((m: Row) => m.employeeId === 'e-anna')!;
    expect(anna.overdue).toBe(1);
    expect(anna.today).toBe(1); // fresh-today only
    expect(anna.active).toBe(3); // rolled, on-time, fresh-today - done and cancelled are not in hand
  });

  it('dashboard(): kpi.overdue is 1, and the urgent list shows it with its 3 days', async () => {
    const { mgmt } = world();
    const d = await mgmt.dashboard();
    expect(d.kpi.overdue).toBe(1);
    expect(d.kpi.today).toBe(1);
    expect(d.urgent.map((t: Row) => [t.id, t.overdueDays])).toEqual([['rolled', 3]]);
  });

  it('list(filter=overdue) for the person on the card: the same one task, 3 days overdue', async () => {
    const { mgmt } = world();
    const rows = await mgmt.list(MANAGER, 'overdue', '', 'e-anna');
    expect(rows.map((t: Row) => [t.id, t.overdueDays])).toEqual([['rolled', 3]]);
    // and the Today filter does not repeat it
    const today = await mgmt.list(MANAGER, 'today', '', 'e-anna');
    expect(today.map((t: Row) => t.id)).toEqual(['fresh-today']);
  });

  it('the three numbers are one number', async () => {
    const { mgmt } = world();
    const [team, dash, list] = await Promise.all([mgmt.team(), mgmt.dashboard(), mgmt.list(MANAGER, 'overdue', '', 'e-anna')]);
    const card = team.find((m: Row) => m.employeeId === 'e-anna')!.overdue;
    expect(card).toBe(dash.kpi.overdue);
    expect(card).toBe(list.length);
  });

  it('a search next to the overdue filter keeps both ORs', async () => {
    const { mgmt } = world();
    expect(await mgmt.list(MANAGER, 'overdue', 'nothing-matches', 'e-anna')).toEqual([]);
    const found = await mgmt.list(MANAGER, 'overdue', 'roll', 'e-anna');
    expect(found.map((t: Row) => t.id)).toEqual(['rolled']);
  });

  it('myTasks() puts the rolled task first and shows its days', async () => {
    const { mgmt } = world();
    const rows = await mgmt.myTasks({ id: 'u-anna', role: 'admin_manager', activeRole: 'admin_manager' } as never);
    expect(rows[0].id).toBe('rolled');
    expect(rows[0].overdueDays).toBe(3);
    expect(rows.filter((t: Row) => t.overdueDays > 0)).toHaveLength(1);
  });
});

describe('the Tasks page: the Overdue counter and the list it opens', () => {
  it('summary().overdue counts the rolled task; done-with-carry and on-time do not count', async () => {
    const { taskSvc } = world();
    const s = await taskSvc.summary(MANAGER);
    expect(s.overdue).toBe(1);
    // total is still the four statuses it always added up, not inflated by the overlap
    expect(s.total).toBe(s.pending + s.inProgress + s.done);
  });

  it('GET /tasks?status=overdue uses the definition, not the stored status', async () => {
    const { taskSvc } = world();
    const rows = await taskSvc.list(MANAGER, { status: 'overdue' });
    expect(rows.map((t: Row) => t.id)).toEqual(['rolled']);
  });
});

describe('the other readers', () => {
  it('the escalation (more than a day late) finds a rolled task by its carry, not by a due date two days back', async () => {
    const { taskSvc } = world([
      base({ id: 'rolled-3', carryCount: 3 }),
      base({ id: 'rolled-1', carryCount: 1 }),           // one day late: the digest's, not the escalation's
      base({ id: 'done-9', carryCount: 9, status: 'done' }),
    ]);
    const r = await taskSvc.sendOverdueEscalation(TODAY, true);
    expect(r.tasks).toBe(1);
  });

  it('HomeService.overdue(): the rolled task, not the done one', async () => {
    const { prisma } = world();
    const home = new HomeService(prisma as never, {} as never, {} as never);
    const rows = await home.overdue('u-anna');
    expect(rows.map((t: Row) => t.id)).toEqual(['rolled']);
  });

  it('a deal follow-up moved to a new date clears the carry of its task (deals.service syncFollowUpTask)', () => {
    // Since 2026-12-11 the day (and time) comes from follow-up-task-when.rules.ts, which clears the
    // carry the same way; test/deals/follow-up-task-when.spec.ts has the cases.
    const src = readFileSync(join(__dirname, '../../src/deals/deals.service.ts'), 'utf8');
    expect(src).toMatch(/title, assignedToId: emp\.id, assigneeIds: \[emp\.id\], \.\.\.followUpTaskMoment\(existing, deal\.nextFollowUpAt\)/);
    const rule = readFileSync(join(__dirname, '../../src/deals/follow-up-task-when.rules.ts'), 'utf8');
    expect(rule).toMatch(/\.\.\.carryAfterRedate\(existing\.dueDate, when\.dueDate\)/);
  });
});

describe('re-dating clears the carry', () => {
  it('carryAfterRedate: a moved day resets, the same day keeps', () => {
    expect(carryAfterRedate(day(0), day(7))).toEqual({ carryCount: 0 });
    expect(carryAfterRedate(day(0), ymd(0))).toEqual({});
    expect(carryAfterRedate(null, day(3))).toEqual({ carryCount: 0 });
  });

  it('PATCH /tasks/:id to next week: carry 0, no longer overdue', async () => {
    const { taskSvc, row } = world([base({ id: 'rolled', tag: 'call', carryCount: 3 })]);
    await taskSvc.update(MANAGER, 'rolled', { dueDate: ymd(7) } as never);
    expect(row('rolled').carryCount).toBe(0);
    expect(isTaskOverdue(row('rolled') as never, TODAY)).toBe(false);
  });

  it('PATCH with the same day (a re-saved form) is not a re-date: still 3 days overdue', async () => {
    const { taskSvc, row } = world([base({ id: 'rolled', tag: 'call', carryCount: 3 })]);
    await taskSvc.update(MANAGER, 'rolled', { dueDate: ymd(0), title: 'renamed' } as never);
    expect(row('rolled').carryCount).toBe(3);
    expect(taskDaysOverdue(row('rolled') as never, TODAY)).toBe(3);
  });

  it('PATCH to a day already past: overdue by the gap to that day only, not counted twice', async () => {
    const { taskSvc, row } = world([base({ id: 'rolled', tag: 'call', carryCount: 3 })]);
    await taskSvc.update(MANAGER, 'rolled', { dueDate: ymd(-1) } as never);
    expect(row('rolled').carryCount).toBe(0);
    expect(taskDaysOverdue(row('rolled') as never, TODAY)).toBe(1);
  });

  it('Management reassign with a new due date resets it too; without one it does not', async () => {
    const { mgmt, row } = world([base({ id: 'a', carryCount: 3 }), base({ id: 'b', carryCount: 3 })]);
    await mgmt.reassign(MANAGER, 'a', { dueDate: ymd(5) });
    await mgmt.reassign(MANAGER, 'b', { assignedToId: 'e-max' });
    expect(row('a').carryCount).toBe(0);
    expect(row('b').carryCount).toBe(3);
  });
});
