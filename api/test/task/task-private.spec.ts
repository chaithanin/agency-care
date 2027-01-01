import { readFileSync, readdirSync } from 'fs';
import { join, relative } from 'path';
import { AuditLogsController } from '../../src/audit-logs/audit-logs.controller';
import { ManagementService } from '../../src/management/management.service';
import { TaskService } from '../../src/task/task.service';
import {
  TaskViewer, cannotBePrivate, deletedTaskRecord, hiddenTaskIds, maySeeTask, privateChoice, privateOwnerAfter, privateOwnerFor, seenTaskWhere, taskViewer,
} from '../../src/task/task-private.rules';

/**
 * Who may see a task (owner, 2026-12-08: "make options for task to be visible to all manager or only
 * to you and the manager above you").
 *
 * The people: Nina (manager) reports to Wee (super_admin). Mark (manager) is nobody's boss here.
 * Anna (sales) reports to Nina.
 */
type Row = Record<string, any>;
const EMPLOYEES: Row[] = [
  { id: 'e-wee', userId: 'u-wee', name: 'Wee', isActive: true, reportsToId: null },
  { id: 'e-nina', userId: 'u-nina', name: 'Nina', isActive: true, reportsToId: 'e-wee' },
  { id: 'e-mark', userId: 'u-mark', name: 'Mark', isActive: true, reportsToId: null },
  { id: 'e-anna', userId: 'u-anna', name: 'Anna', isActive: true, reportsToId: 'e-nina' },
  { id: 'e-bob', userId: 'u-bob', name: 'Bob', isActive: true, reportsToId: null },
];
const user = (key: string, role: string) => ({ id: `u-${key}`, name: key, role, activeRole: role }) as never;
const WEE = user('wee', 'super_admin');
const NINA = user('nina', 'manager');
const MARK = user('mark', 'manager');
const ANNA = user('anna', 'sales');
const BOB = user('bob', 'sales');

const withLines = (e: Row | undefined) => e && {
  ...e,
  directReports: EMPLOYEES.filter((x) => x.reportsToId === e.id).map((x) => ({ id: x.id })),
  reportsTo: EMPLOYEES.find((x) => x.id === e.reportsToId) ?? null,
};

function db(tasks: Row[] = [], deleted: Row[] = []) {
  const writes: Row[] = [];
  return {
    writes,
    auditLog: { findMany: async () => deleted },
    employee: {
      findFirst: async ({ where }: Row) => withLines(EMPLOYEES.find((e) => e.userId === where.userId)) ?? null,
      findUnique: async ({ where }: Row) => withLines(EMPLOYEES.find((e) => e.id === where.id || e.userId === where.userId)) ?? null,
      findMany: async ({ where }: Row) => EMPLOYEES.filter((e) => where?.id?.in?.includes(e.id) ?? false),
    },
    user: { findMany: async () => [{ id: 'u-wee' }, { id: 'u-nina' }, { id: 'u-mark' }], findUnique: async () => null },
    task: {
      findUnique: async ({ where }: Row) => tasks.find((t) => t.id === where.id) ?? null,
      findMany: async () => tasks.filter((t) => t.privateOwnerId),
      update: async (a: Row) => { writes.push(a); return { ...tasks.find((t) => t.id === a.where.id), ...a.data }; },
      create: async (a: Row) => { writes.push(a); return { id: 'new', createdAt: new Date(), ...a.data }; },
      delete: async (a: Row) => { writes.push(a); return {}; },
    },
    taskComment: { count: async () => 0, findMany: async () => [] },
  };
}

// Nina's own plan, kept private
const SECRET: Row = {
  id: 't1', title: 'Salary review', status: 'pending', tag: null, assignedToId: 'e-nina', assigneeIds: ['e-nina'],
  createdById: 'e-nina', privateOwnerId: 'e-nina', dueDate: null, checklist: [], assignedTo: { id: 'e-nina', name: 'Nina', teamId: null },
};
const OPEN: Row = { ...SECRET, id: 't2', title: 'Order brochures', privateOwnerId: null };

describe('who sees a private task', () => {
  it.each([
    ['Nina, who keeps it', NINA, true],
    ['Wee, the manager above her', WEE, true],
    ['Mark, another manager', MARK, false],
    ['Anna, who reports to her', ANNA, false],
  ])('%s: %#', async (_who, u: any, sees) => {
    expect(maySeeTask(await taskViewer(db(), u.id), SECRET)).toBe(sees);
    expect(maySeeTask(await taskViewer(db(), u.id), OPEN)).toBe(true);
  });

  it('the people on it and whoever made it see it, by either id', async () => {
    const mark = await taskViewer(db(), 'u-mark');
    expect(maySeeTask(mark, { ...SECRET, assigneeIds: ['e-nina', 'e-mark'] })).toBe(true);
    expect(maySeeTask(mark, { ...SECRET, createdById: 'u-mark' })).toBe(true);
    expect(maySeeTask(mark, { ...SECRET, createdById: 'e-mark' })).toBe(true);
  });

  it('somebody who cannot be read sees the tasks that are not private, and nothing more', async () => {
    const broken = { employee: { findFirst: async () => { throw new Error('db down'); } } };
    const v = await taskViewer(broken, 'u-wee');
    expect(v).toEqual({ userId: 'u-wee', employeeId: null, reportIds: [] });
    expect([maySeeTask(v, SECRET), maySeeTask(v, OPEN)]).toEqual([false, true]);
    expect(maySeeTask(await taskViewer({}, undefined), SECRET)).toBe(false);
  });

  // the lists ask the database and the pages ask the function: they must give one answer
  it('the database filter and the function agree on every combination', () => {
    const matches = (w: any, t: Row): boolean => Object.entries(w).every(([k, v]: [string, any]) => {
      if (k === 'OR') return v.some((x: any) => matches(x, t));
      if (v === null || typeof v !== 'object') return (t[k] ?? null) === v;
      if ('in' in v) return v.in.includes(t[k]);
      if ('has' in v) return t[k].includes(v.has);
      throw new Error(`no rule for ${k}`);
    });
    const viewers: TaskViewer[] = [
      { userId: 'u-nina', employeeId: 'e-nina', reportIds: ['e-anna'] },
      { userId: 'u-mark', employeeId: null, reportIds: [] },
      { userId: null, employeeId: null, reportIds: [] },
    ];
    let seen = 0; let hidden = 0;
    for (const v of viewers) {
      for (const privateOwnerId of [null, 'e-nina', 'e-anna', 'e-bob']) {
        for (const assignedToId of ['e-nina', 'e-bob']) {
          for (const assigneeIds of [[], ['e-nina'], ['e-bob']]) {
            for (const createdById of [null, 'u-nina', 'e-nina', 'u-mark', 'e-bob']) {
              const t = { privateOwnerId, assignedToId, assigneeIds, createdById };
              const answer = maySeeTask(v, t);
              expect({ v, t, sees: matches(seenTaskWhere(v), t) }).toEqual({ v, t, sees: answer });
              if (answer) seen += 1; else hidden += 1;
            }
          }
        }
      }
    }
    expect(seen).toBeGreaterThan(50); expect(hidden).toBeGreaterThan(50); // both answers were really tried
  });

  it('the log of other managers leaves the task out', async () => {
    expect(await hiddenTaskIds(db([SECRET, OPEN]), 'u-mark')).toEqual(['t1']);
    expect(await hiddenTaskIds(db([SECRET, OPEN]), 'u-wee')).toEqual([]);
    // an empty creator must not let it slip through, as NOT (created_by IN ...) would in SQL
    expect(await hiddenTaskIds(db([{ ...SECRET, createdById: null }]), 'u-mark')).toEqual(['t1']);
  });

  // the rows written while it existed still hold its title, its files' names and why it was sent back
  it('... and still does after the task is deleted, with the same people let in', async () => {
    const row = { entityId: 't1', metadata: deletedTaskRecord(SECRET as never) };
    expect(row.metadata).toMatchObject({ before: { title: 'Private task' }, privateTask: { privateOwnerId: 'e-nina' } });
    expect(await hiddenTaskIds(db([], [row]), 'u-mark')).toEqual(['t1']);
    for (const u of ['u-nina', 'u-wee']) expect(await hiddenTaskIds(db([], [row]), u)).toEqual([]);
    expect(deletedTaskRecord(OPEN as never)).toEqual({ before: { title: 'Order brochures' } });
  });

  it('the Activity Log asks for everything but those, a row with no id included', async () => {
    const asked: Row[] = [];
    const log = { findMany: async (a: Row) => { if (a.include) asked.push(a.where); return []; }, count: async () => 0 };
    const of = (tasks: Row[]) => new AuditLogsController({ ...db(tasks), auditLog: log } as never);
    const none = [undefined, undefined, undefined, undefined, undefined, undefined, undefined] as const;
    await of([SECRET]).list('50', '0', ...none, 'u-mark');
    await of([SECRET]).list('50', '0', ...none, 'u-wee');
    expect(asked).toEqual([{ AND: [{ OR: [{ entity: { not: 'task' } }, { entityId: null }, { entityId: { notIn: ['t1'] } }] }] }, {}]);
  });
});

describe('choosing it', () => {
  it('names the manager who will still see the task', async () => {
    expect(await privateChoice(db(), ANNA)).toMatchObject({ allowed: true, employeeId: 'e-anna', manager: 'Nina' });
  });

  it('with nobody above them, a manager may and a salesperson may not', async () => {
    expect(await privateChoice(db(), MARK)).toMatchObject({ allowed: true, manager: null });
    expect(await privateChoice(db(), BOB)).toMatchObject({ allowed: false, manager: null });
    await expect(privateOwnerFor(db(), BOB, 'private')).rejects.toThrow('No manager is set above you');
  });

  it('a manager above who has left or cannot sign in is nobody', async () => {
    const boss = EMPLOYEES[1];
    for (const gone of [{ isActive: false }, { userId: null }]) {
      const me = { id: 'e-anna', reportsTo: { ...boss, ...gone } };
      expect(await privateChoice({ employee: { findFirst: async () => me } }, ANNA)).toMatchObject({ allowed: false });
    }
  });

  it('all managers is the answer when nothing is chosen', async () => {
    expect(await privateOwnerFor(db(), NINA, undefined)).toBeNull();
    expect(await privateOwnerFor(db(), NINA, 'managers')).toBeNull();
    expect(await privateOwnerFor(db(), NINA, 'private')).toBe('e-nina');
  });

  it('a task other people have to find cannot be private', () => {
    for (const t of [{ tag: 'help_request' }, { sourceType: 'approval_request' }, { sourceType: 'leave_request' }, { sourceType: 'agency_team_request' }, { workflowInstanceId: 'w1' }]) {
      expect(cannotBePrivate(t)).toBeTruthy();
    }
    for (const t of [{}, { tag: 'call' }, { tag: 'general' }, { sourceType: 'chat_message' }]) expect(cannotBePrivate(t)).toBeNull();
  });

  it('only whoever made the task changes it; saving the same choice again is no change', async () => {
    const given = { ...OPEN, createdById: 'u-mark' }; // Mark gave it to Nina
    expect(await privateOwnerAfter(db(), NINA, 'managers', given)).toBeUndefined();
    await expect(privateOwnerAfter(db(), NINA, 'private', given)).rejects.toThrow('Only the person who made this task');
    expect(await privateOwnerAfter(db(), MARK, 'private', given)).toBe('e-mark');
    expect(await privateOwnerAfter(db(), NINA, 'managers', SECRET)).toBeNull();
    await expect(privateOwnerAfter(db(), WEE, 'managers', SECRET)).rejects.toThrow('Only the person who made this task');
  });
});

describe('the Tasks module', () => {
  const make = (tasks: Row[]) => {
    const prisma = db(tasks);
    const logs: Row[] = [];
    const audit = { log: async (...a: any[]) => { logs.push(a); } };
    const notif = { createInAppFor: async () => undefined };
    const svc = new TaskService(prisma as never, {} as never, {} as never, audit as never, {} as never, notif as never, {} as never);
    return { svc, prisma, logs };
  };

  it('answers another manager as if the task did not exist - to read, change or delete', async () => {
    const { svc, prisma } = make([SECRET]);
    await expect(svc.get(MARK, 't1')).rejects.toThrow('Task not found');
    await expect(svc.update(MARK, 't1', { title: 'x' })).rejects.toThrow('Task not found');
    await expect(svc.delete(MARK, 't1')).rejects.toThrow('Task not found');
    expect(prisma.writes).toEqual([]);
    expect(await svc.get(WEE, 't1')).toMatchObject({ title: 'Salary review' });
  });

  it('keeps the choice on a new task, and on an edit', async () => {
    const { svc, prisma } = make([OPEN]);
    await svc.create(NINA, { title: 'Plan', visibility: 'private' });
    await svc.create(NINA, { title: 'Plan' });
    await svc.update(NINA, 't2', { visibility: 'private' });
    expect(prisma.writes.map((w) => w.data.privateOwnerId)).toEqual(['e-nina', null, 'e-nina']);
  });

  it('a deleted private task leaves no title behind in the log', async () => {
    const { svc, logs } = make([SECRET, OPEN]);
    await svc.delete(NINA, 't1');
    await svc.delete(NINA, 't2');
    expect(logs.map((l) => l[4].before.title)).toEqual(['Private task', 'Order brochures']);
  });
});

describe('the Management pages', () => {
  const REPORT = { discussionSummary: 'a', customerFeedback: 'b', visitResult: 'c', nextFollowUpDate: '2026-12-20', tags: ['VIP'] };
  const make = (tasks: Row[]) => {
    const prisma = db(tasks);
    const told: string[] = [];
    const notify = { createInAppFor: async (_k: string, uid: string) => { told.push(uid); } };
    return { svc: new ManagementService(prisma as never, notify as never, {} as never), prisma, told };
  };

  it('refuse another manager every way in, and let the manager above through', async () => {
    const { svc, prisma } = make([{ ...SECRET, status: 'submitted' }]);
    const tries: (() => Promise<unknown>)[] = [
      () => svc.get(MARK, 't1'), () => svc.comments(MARK, 't1'), () => svc.history(MARK, 't1'), () => svc.addComment(MARK, 't1', 'hi'),
      () => svc.start(MARK, 't1'), () => svc.approve(MARK, 't1'), () => svc.reject(MARK, 't1', 'no'), () => svc.reassign(MARK, 't1', { dueDate: '2026-12-20' }),
      () => svc.toggleChecklist(MARK, 't1', 0),
    ];
    for (const run of tries) await expect(run()).rejects.toThrow('private');
    expect(prisma.writes).toEqual([]);
    await expect(svc.approve(WEE, 't1')).resolves.toMatchObject({ status: 'done' });
  });

  it('say on the task who sees it, and offer the choice to its maker only', async () => {
    const { svc } = make([SECRET]);
    expect(await svc.get(NINA, 't1')).toMatchObject({ visibility: 'private', privateTo: ['Nina', 'Wee'], canSetVisibility: true });
    expect(await svc.get(WEE, 't1')).toMatchObject({ canSetVisibility: false });
  });

  it('a private task sent for approval is told to its keeper and the manager above, not to every manager', async () => {
    // a report says its channel from 2026-12-15 (#29): task-channel-and-department.spec.ts
    const onAnna = { ...SECRET, assignedToId: 'e-anna', assigneeIds: ['e-anna'], createdById: 'u-nina', status: 'in_progress', report: REPORT, channel: 'meet' };
    const a = make([onAnna]);
    await a.svc.submit(ANNA, 't1');
    expect(a.told).toEqual(['u-nina', 'u-wee']);
    const b = make([{ ...onAnna, privateOwnerId: null }]);
    await b.svc.submit(ANNA, 't1');
    expect(b.told).toEqual(['u-wee', 'u-nina', 'u-mark']);
  });
});

/**
 * A page that reads tasks and shows their titles has to ask the rule. Every file that reads tasks is
 * named here or uses it, so a new one is a decision and not an oversight.
 */
describe('every reader of tasks', () => {
  const SRC = join(__dirname, '../../src');
  const WITHOUT: Record<string, string> = {
    'advertising/advertising.service.ts': 'the task of its own request, which is never private',
    'agency-onboarding/agency-onboarding.service.ts': 'tasks it made itself, to move them',
    'agency-request-task/agency-request-task.service.ts': 'the task of its own request',
    'approvals/approval-request.service.ts': 'the task of its own request',
    'audit-logs/audit-scope.ts': 'ids only, to narrow the History; the controller still removes the private ones (`hiddenTaskIds`) - test/audit/activity-history-online-scope.spec.ts',
    'automation/automation.scheduler.ts': 'reminders to the people on the task',
    'automation/automation.service.ts': 'looks for a duplicate',
    'automation/overdue-clear.service.ts': 'plan and lead ids only, to leave plans linked to an online lead alone',
    'deals/deal-activity.ts': 'asks with the rule deals.service.ts hands it (`seenTasks`) - test/deals/deal-activity.spec.ts',
    'common/lead-brief.ts': 'its caller has to give `seenTasks`, which the test below follows to `seenBy`',
    'expenses/expense-task-link.service.ts': 'the task of its own claim',
    'expenses/expenses.service.ts': 'the task of its own claim',
    'help-request/help-task-link.service.ts': 'the task of its own request',
    'home/performance-week.service.ts': "the person's own tasks",
    'integrations/zoho/zoho-import.service.ts': 'ids, for an import',
    'leave/leave.service.ts': 'the task of its own request',
    'management/task-extras.service.ts': 'adds to rows a service that did ask has found - test/management/task-board.spec.ts',
    'material-request/material-request.service.ts': 'the task of its own request',
    'meetings/meetings.service.ts': 'the tasks made from its own action items, whose text the minutes hold',
    'pr/pr-task-link.service.ts': 'the task of its own request',
    'pr/pr.service.ts': 'the task of its own request',
    'report/report.service.ts': 'counts only',
    'sales-support/sales-support.service.ts': 'the tasks of its own request, which the system made for the people it asked and are never private; the banner lists only the caller\'s own',
    'seller-follow-up/seller-follow-up.service.ts': 'the task of its own follow-up, named after the agency the report is on',
    'task/task-private.rules.ts': 'the rule itself',
    'task/assigned-by-me.service.ts': 'asks through task-view.ts, which puts seenTaskWhere first as GET /tasks does; its second read is of the ids the first found - test/task/tasks-assigned-by-me.spec.ts',
    'task-link/linked-task.service.ts': 'the task of a record, which is never private',
    'viewing-journey/viewing-journey.service.ts': 'the tasks of its own journey steps, which it made and are never private; their status and due time only, never a title',
    'workflow/workflow.service.ts': 'workflow steps, which are never private',
  };
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.ts') && !/\.(spec|generated)\.ts$/.test(e.name) ? [join(dir, e.name)] : []);

  it('asks who may see them, or says here why it need not', () => {
    const readers = files(SRC)
      .map((f) => ({ name: relative(SRC, f).replace(/\\/g, '/'), code: readFileSync(f, 'utf8') }))
      .filter((f) => /\.task\.find(Many|First|Unique)\(/.test(f.code));
    expect(readers.length).toBeGreaterThan(25);
    const without = readers.filter((f) => !f.code.includes("task-private.rules'")).map((f) => f.name);
    expect(without.filter((n) => !WITHOUT[n])).toEqual([]);
  });

  it('whoever reads lead briefs gives what `seenBy` answered for the person who asks', () => {
    const callers = files(SRC).map((f) => readFileSync(f, 'utf8'))
      .filter((code) => /\breadLeadBriefs\(/.test(code) && !code.includes('export async function readLeadBriefs('));
    expect(callers.length).toBeGreaterThan(0);
    for (const code of callers) {
      expect(code).toContain("task-private.rules'");
      expect(code).toMatch(/\bseenBy\(/);
      expect(code).not.toMatch(/seenTasks:\s*\{/); // no filter made up on the spot
    }
  });
});
