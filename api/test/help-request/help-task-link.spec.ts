import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { HelpRequestService } from '../../src/help-request/help-request.service';
import { HelpTaskLinkService } from '../../src/help-request/help-task-link.service';
import { MGMT_TASKS, ManagementService } from '../../src/management/management.service';
import { TaskService } from '../../src/task/task.service';
import {
  HELP_TASK_TAG, requestStatusForTask, taskPriorityFor, taskStatusForRequest, taskTitleFor,
} from '../../src/help-request/help-task-link.rules';

/**
 * A help request opens a linked Management task (owner, 2026-11-30).
 *
 * What the owner asked: "link both pages together with task management: if someone makes a help
 * request, it needs to show also in management task" - and chose a LINKED TASK.
 *
 * What was wrong: a help request lived only on /help-requests. The Management task list, the team
 * workload and "My tasks" never saw it, so work asked for there was invisible to the people who run
 * the task board, and nothing tied the two together.
 *
 * What this proves:
 *   - a new request opens exactly one task: "HR-00001 · subject", priority mapped, given to the
 *     people the request went to, tagged so the Management board lists it;
 *   - the link reads both ways (request -> linkedTask, task -> helpRequest);
 *   - request Accepted/Done/Rejected moves the task; task started/approved/completed moves the request;
 *   - neither sync triggers the other (one write per side) and a repeat is a no-op;
 *   - opening the task sends no second message to people the request already told;
 *   - requests made before this are not given tasks at start-up, and nothing happens to them until a
 *     manager presses "Create task".
 */

type Row = Record<string, any>;

function matches(row: Row, where?: Row): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) => {
    if (k === 'OR') return (v as Row[]).some((w) => matches(row, w));
    if (k === 'AND') return (v as Row[]).every((w) => matches(row, w));
    if (v && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v)) {
      if ('in' in v) return (v.in as unknown[]).includes(row[k]);
      if ('has' in v) return (row[k] ?? []).includes(v.has);
      if ('notIn' in v) return !(v.notIn as unknown[]).includes(row[k]);
      if ('not' in v) return row[k] !== v.not;
      return true;
    }
    return row[k] === v;
  });
}

function table(prefix: string, rows: Row[], defaults: Row = {}, unique: string[] = [], include?: (r: Row, inc: Row) => Row) {
  let n = 0;
  const out = (r: Row, inc?: Row) => (inc && include ? include({ ...r }, inc) : { ...r });
  return {
    rows,
    findUnique: jest.fn(async (a: Row) => { const r = rows.find((x) => matches(x, a.where)); return r ? out(r, a.include) : null; }),
    findFirst: jest.fn(async (a: Row) => { const r = rows.find((x) => matches(x, a?.where)); return r ? out(r, a?.include) : null; }),
    findMany: jest.fn(async (a?: Row) => rows.filter((x) => matches(x, a?.where)).map((r) => out(r, a?.include))),
    count: jest.fn(async (a?: Row) => rows.filter((x) => matches(x, a?.where)).length),
    create: jest.fn(async (a: Row) => {
      for (const u of unique) {
        if (a.data[u] != null && rows.some((x) => x[u] === a.data[u])) throw Object.assign(new Error(`Unique constraint failed on ${u}`), { code: 'P2002' });
      }
      const r = { id: `${prefix}${++n}`, createdAt: new Date(), updatedAt: new Date(), ...defaults, ...a.data };
      rows.push(r);
      return { ...r };
    }),
    update: jest.fn(async (a: Row) => {
      const r = rows.find((x) => matches(x, a.where));
      if (!r) throw new Error('Record to update not found');
      Object.assign(r, a.data);
      return { ...r };
    }),
  };
}

const USERS: Row[] = [
  { id: 'u-amy', name: 'Amy', role: 'closer', isActive: true },
  { id: 'u-ben', name: 'Ben', role: 'closer', isActive: true },
  { id: 'u-sam', name: 'Sam', role: 'sales', isActive: true },
  { id: 'u-max', name: 'Max', role: 'manager', isActive: true },
  { id: 'u-ivy', name: 'Ivy', role: 'admin', isActive: true }, // no employee record
];
const EMPS: Row[] = [
  { id: 'e-amy', name: 'Amy', userId: 'u-amy', isActive: true, teamId: 'T1' },
  { id: 'e-ben', name: 'Ben', userId: 'u-ben', isActive: true, teamId: 'T1' },
  { id: 'e-sam', name: 'Sam', userId: 'u-sam', isActive: true },
  { id: 'e-max', name: 'Max', userId: 'u-max', isActive: true },
];

const SAM = { id: 'u-sam', name: 'Sam', role: 'sales', activeRole: 'sales' } as never;
const AMY = { id: 'u-amy', name: 'Amy', role: 'closer', activeRole: 'closer' } as never;
const MAX = { id: 'u-max', name: 'Max', role: 'manager', activeRole: 'manager' } as never;

function world(seed: { requests?: Row[]; tasks?: Row[] } = {}) {
  const employees = table('e', EMPS.map((e) => ({ ...e })));
  const prisma: Row = {
    user: table('u', USERS.map((u) => ({ ...u }))),
    employee: employees,
    team: table('team', [{ id: 'T1', leaderId: 'e-ben' }]),
    agency: table('ag', []),
    helpRequest: table('hr', seed.requests ?? [], { status: 'pending', acceptedById: null, rejectReason: null, attachments: [] }),
    helpRequestEvent: table('ev', []),
    task: table('t', seed.tasks ?? [], {
      status: 'pending', assigneeIds: [], startedAt: null, report: null, checklist: [], doneAt: null,
      agencyId: null, workflowInstanceId: null, workflowStep: null, rejectReason: null,
    }, ['helpRequestId'], (r, inc) => ({
      ...r,
      ...(inc.assignedTo ? { assignedTo: EMPS.find((e) => e.id === r.assignedToId) ?? null } : {}),
      ...(inc.agency ? { agency: null } : {}),
    })),
    taskComment: table('c', []),
    leaveRequest: table('l', []),
  };
  const notif = { createInApp: jest.fn(async () => null), createInAppFor: jest.fn(async () => null) };
  const messaging = { notifyEmployee: jest.fn(async () => null), notifyEmployeeCard: jest.fn(async () => null), notifyEmployeeFor: jest.fn(async () => null) };
  const audit = { log: jest.fn(async () => null) };
  const realtime = { emitChange: jest.fn(), emitToUser: jest.fn() };
  const gate = { isOn: jest.fn(async () => true), channelOn: jest.fn(async () => true) };
  const line = { buildCard: () => ({}) };

  const link = new HelpTaskLinkService(prisma as never, audit as never, realtime as never, notif as never, messaging as never);
  const help = new HelpRequestService(prisma as never, audit as never, realtime as never, notif as never, messaging as never, line as never, gate as never, link);
  const mgmt = new ManagementService(prisma as never, notif as never, {} as never, link);
  const tasks = new TaskService(prisma as never, { get: () => undefined } as never, { advanceOnTaskDone: jest.fn() } as never,
    audit as never, messaging as never, notif as never, gate as never, link);
  return { prisma, notif, messaging, link, help, mgmt, tasks };
}

const ask = (over: Row = {}) => ({
  category: 'pricing_approval', priority: 'high', recipientType: 'role', recipientRole: 'closer',
  subject: 'Need a price approval', description: 'Unit A-1203, customer wants 3%', ...over,
});

/** Everyone who received anything, and how many times. */
function received(w: ReturnType<typeof world>) {
  const byUser = new Map<string, number>();
  for (const c of [...w.notif.createInApp.mock.calls, ...w.notif.createInAppFor.mock.calls] as unknown[][]) {
    const uid = String(c[0]).startsWith('u-') ? String(c[0]) : String(c[1]);
    byUser.set(uid, (byUser.get(uid) ?? 0) + 1);
  }
  return byUser;
}

describe('the rules', () => {
  it('request -> task: accepted/in progress work, Done completes, rejected and cancelled cancel', () => {
    expect(taskStatusForRequest('accepted', 'pending')).toBe('in_progress');
    expect(taskStatusForRequest('in_progress', 'pending')).toBe('in_progress');
    expect(taskStatusForRequest('waiting', 'in_progress')).toBe('waiting');
    expect(taskStatusForRequest('completed', 'in_progress')).toBe('done');
    expect(taskStatusForRequest('rejected', 'pending')).toBe('cancelled');
    expect(taskStatusForRequest('cancelled', 'pending')).toBe('cancelled');
  });

  it('request -> task: nothing when the task is already there, and an approval in waiting is not pulled back', () => {
    expect(taskStatusForRequest('completed', 'done')).toBeNull();
    expect(taskStatusForRequest('accepted', 'in_progress')).toBeNull();
    expect(taskStatusForRequest('in_progress', 'submitted')).toBeNull();
    expect(taskStatusForRequest('nonsense', 'pending')).toBeNull();
  });

  it('task -> request: started accepts a pending request, done completes an open one, nothing else', () => {
    expect(requestStatusForTask('in_progress', 'pending')).toBe('accepted');
    expect(requestStatusForTask('done', 'pending')).toBe('completed');
    expect(requestStatusForTask('done', 'waiting')).toBe('completed');
    expect(requestStatusForTask('in_progress', 'accepted')).toBeNull();
    expect(requestStatusForTask('submitted', 'accepted')).toBeNull();
    expect(requestStatusForTask('waiting', 'accepted')).toBeNull();
    expect(requestStatusForTask('cancelled', 'accepted')).toBeNull();
  });

  it('a closed request is never reopened as Done by its task', () => {
    for (const closed of ['rejected', 'cancelled', 'completed']) expect(requestStatusForTask('done', closed)).toBeNull();
  });

  it('priority and title', () => {
    expect(taskPriorityFor('urgent')).toBe('urgent');
    expect(taskPriorityFor('high')).toBe('high');
    expect(taskPriorityFor('normal')).toBe('medium');
    expect(taskPriorityFor('low')).toBe('medium');
    expect(taskTitleFor({ requestNo: 'HR-00069', subject: 'Need help' })).toBe('HR-00069 · Need help');
  });
});

describe('a new help request opens one linked task', () => {
  it('titled with its number, priority mapped, given to the people it was sent to, on the Management board', async () => {
    const w = world();
    const req = await w.help.create(SAM, ask());
    expect(w.prisma.task.create).toHaveBeenCalledTimes(1);
    const [task] = w.prisma.task.rows;
    expect(task.title).toBe(`${req.requestNo} · Need a price approval`);
    expect(task.description).toContain('Unit A-1203, customer wants 3%');
    expect(task.description).toContain(`/help-requests?id=${req.id}`);
    expect(task.priority).toBe('high');
    expect(task.status).toBe('pending');
    expect(task.tag).toBe(HELP_TASK_TAG);
    expect(task.helpRequestId).toBe(req.id);
    expect(task.createdById).toBe('u-sam'); // "assigned by" the person who asked
    // sent to the closer role: both closers, by name; the requester is NOT on it
    expect(task.assigneeIds).toEqual(['e-amy', 'e-ben']);
    expect(task.assignedToId).toBe('e-amy');
    expect(task.dueDate).toBeInstanceOf(Date);
  });

  it('a request to one person makes them the lead; one to a team, the team leader', async () => {
    const one = world();
    await one.help.create(SAM, ask({ recipientType: 'user', recipientUserId: 'u-ben', recipientRole: undefined }));
    expect(one.prisma.task.rows[0].assignedToId).toBe('e-ben');
    expect(one.prisma.task.rows[0].assigneeIds).toEqual(['e-ben']);

    const team = world();
    await team.help.create(SAM, ask({ recipientType: 'team', recipientTeamId: 'T1', recipientRole: undefined }));
    expect(team.prisma.task.rows[0].assignedToId).toBe('e-ben'); // the leader, though Amy sorts first
    expect(team.prisma.task.rows[0].assigneeIds).toEqual(['e-ben', 'e-amy']);
  });

  it('tells each recipient once - the task adds no second message', async () => {
    const w = world();
    await w.help.create(SAM, ask());
    const got = received(w);
    expect(got.get('u-amy')).toBe(1);
    expect(got.get('u-ben')).toBe(1);
    expect(w.notif.createInAppFor).not.toHaveBeenCalled(); // no "Task assigned to you"
    expect(w.messaging.notifyEmployeeFor).not.toHaveBeenCalled();
  });

  it('when nobody it went to can hold a task, the request is still made and says why there is no task', async () => {
    const w = world();
    const req = await w.help.create(SAM, ask({ recipientType: 'user', recipientUserId: 'u-ivy', recipientRole: undefined }));
    expect(req.id).toBeTruthy();
    expect(w.prisma.task.rows).toHaveLength(0);
    expect(w.prisma.helpRequestEvent.rows.map((e: Row) => e.message).join(' ')).toContain('No management task was created');
  });

  it('a failing task create does not fail the help request', async () => {
    const w = world();
    w.prisma.task.create.mockRejectedValueOnce(new Error('db down'));
    w.prisma.task.findUnique.mockResolvedValue(null);
    await expect(w.help.create(SAM, ask())).resolves.toMatchObject({ subject: 'Need a price approval' });
  });

  it('the Management board lists the help-request tag', async () => {
    const w = world();
    await w.mgmt.list(MAX);
    const where = w.prisma.task.findMany.mock.calls[0][0].where;
    expect(where.AND).toContainEqual(MGMT_TASKS);
    expect(MGMT_TASKS.OR[0]).toEqual({ tag: { in: expect.arrayContaining([HELP_TASK_TAG]) } });
  });
});

describe('the link reads both ways', () => {
  it('request -> linkedTask, task -> "From help request HR-…"', async () => {
    const w = world();
    const req = await w.help.create(SAM, ask());
    const task = w.prisma.task.rows[0];

    const shown = await w.help.get(AMY, req.id);
    expect(shown.linkedTask).toMatchObject({ id: task.id, title: task.title, status: 'pending' });

    const detail = await w.mgmt.get(MAX, task.id);
    expect(detail.helpRequest).toMatchObject({ id: req.id, requestNo: req.requestNo, path: `/help-requests?id=${req.id}` });
  });

  it('an ordinary task has no help request', async () => {
    const w = world({ tasks: [{ id: 'plain', title: 'Call', assignedToId: 'e-amy', assigneeIds: ['e-amy'], status: 'pending', helpRequestId: null }] });
    expect((await w.mgmt.get(MAX, 'plain')).helpRequest).toBeNull();
  });
});

describe('request -> task', () => {
  it('Accepted: the task is in progress and belongs to the person who accepted', async () => {
    const w = world();
    const req = await w.help.create(SAM, ask());
    await w.help.accept(AMY, req.id);
    const task = w.prisma.task.rows[0];
    expect(task.status).toBe('in_progress');
    expect(task.startedAt).toBeInstanceOf(Date);
    expect(task.assignedToId).toBe('e-amy');
    expect(task.assigneeIds).toEqual(['e-amy']);
  });

  it('Done: the task is completed, with a line in its thread saying why', async () => {
    const w = world();
    const req = await w.help.create(SAM, ask());
    await w.help.updateStatus(AMY, req.id, 'completed');
    const task = w.prisma.task.rows[0];
    expect(task.status).toBe('done');
    expect(task.doneAt).toBeInstanceOf(Date);
    expect(w.prisma.taskComment.rows[0].body).toContain(`marked help request ${req.requestNo} as Done`);
  });

  it('Rejected: the task is cancelled with the reason', async () => {
    const w = world();
    const req = await w.help.create(SAM, ask());
    await w.help.reject(AMY, req.id, 'Not our call');
    const task = w.prisma.task.rows[0];
    expect(task.status).toBe('cancelled');
    expect(task.reason).toBe('Help request rejected: Not our call');
  });

  it('no loop: the request is written once by its own service, the task once by the sync, and nobody extra is told', async () => {
    const w = world();
    const req = await w.help.create(SAM, ask());
    const before = received(w);
    w.prisma.helpRequest.update.mockClear();
    w.prisma.task.update.mockClear();
    await w.help.updateStatus(AMY, req.id, 'completed');
    expect(w.prisma.helpRequest.update).toHaveBeenCalledTimes(1);
    expect(w.prisma.task.update).toHaveBeenCalledTimes(1);
    // only the requester hears, from the request's own message
    const after = received(w);
    expect(after.get('u-sam')).toBe((before.get('u-sam') ?? 0) + 1);
    expect(after.get('u-amy')).toBe(before.get('u-amy'));
    expect(after.get('u-ben')).toBe(before.get('u-ben'));
  });

  it('a repeated sync is a no-op', async () => {
    const w = world();
    const req = await w.help.create(SAM, ask());
    await w.help.updateStatus(AMY, req.id, 'completed');
    w.prisma.task.update.mockClear();
    expect(await w.link.onRequestStatus(w.prisma.helpRequest.rows[0], AMY as never)).toBeNull();
    expect(w.prisma.task.update).not.toHaveBeenCalled();
  });
});

describe('task -> request', () => {
  it('approving the task marks the request Done and tells the requester once', async () => {
    const w = world();
    const req = await w.help.create(SAM, ask());
    const task = w.prisma.task.rows[0];
    task.status = 'submitted';
    const before = received(w).get('u-sam') ?? 0;
    w.prisma.helpRequest.update.mockClear();
    w.prisma.task.update.mockClear();

    await w.mgmt.approve(MAX, task.id);

    const r = w.prisma.helpRequest.rows[0];
    expect(r.status).toBe('completed');
    expect(r.completedAt).toBeInstanceOf(Date);
    // no loop: one write to each side
    expect(w.prisma.task.update).toHaveBeenCalledTimes(1);
    expect(w.prisma.helpRequest.update).toHaveBeenCalledTimes(1);
    expect(received(w).get('u-sam')).toBe(before + 1);
    expect(w.notif.createInAppFor).toHaveBeenCalledWith('help_request_updates', 'u-sam', '🎉 Help Request Completed', expect.any(String), 'help_request', `/help-requests?id=${req.id}`);
    expect(w.prisma.helpRequestEvent.rows.map((e: Row) => e.message)).toContain('Max completed the management task, so this request is Done');
  });

  it('starting the task accepts a pending request in the starter\'s name', async () => {
    const w = world();
    await w.help.create(SAM, ask());
    const task = w.prisma.task.rows[0];
    await w.mgmt.start(AMY, task.id);
    const r = w.prisma.helpRequest.rows[0];
    expect(r.status).toBe('accepted');
    expect(r.acceptedById).toBe('u-amy');
  });

  it('completing it on the Tasks page (PATCH /tasks/:id) marks the request Done too', async () => {
    const w = world();
    await w.help.create(SAM, ask());
    // a person's Done carries the completion report (owner, 2026-12-24)
    await w.tasks.update(MAX, w.prisma.task.rows[0].id, { status: 'done', completion: { whatHappened: 'Called the agency back', result: 'They confirmed the booking' } } as never);
    expect(w.prisma.helpRequest.rows[0].status).toBe('completed');
  });

  it('waiting, submitting and sending back leave the request alone', async () => {
    const w = world();
    await w.help.create(SAM, ask());
    const task = w.prisma.task.rows[0];
    await w.help.accept(AMY, w.prisma.helpRequest.rows[0].id);
    w.prisma.helpRequest.update.mockClear();
    await w.mgmt.setWaiting(AMY, task.id, 'waiting for the customer');
    await w.mgmt.reject(MAX, task.id, 'fix it');
    expect(w.prisma.helpRequest.update).not.toHaveBeenCalled();
    expect(w.prisma.helpRequest.rows[0].status).toBe('accepted');
  });

  it('the requester is not told when they are on the task themselves', async () => {
    const w = world();
    await w.help.create(SAM, ask());
    const task = w.prisma.task.rows[0];
    task.assigneeIds = [...task.assigneeIds, 'e-sam'];
    task.status = 'submitted';
    w.notif.createInAppFor.mockClear();
    await w.mgmt.approve(MAX, task.id);
    const toSam = w.notif.createInAppFor.mock.calls.filter((c: unknown[]) => c[1] === 'u-sam');
    expect(toSam).toHaveLength(1); // "Task approved" only, not also "Help Request Completed"
    expect(toSam[0][2]).toBe('✅ Task approved');
  });

  it('a task with no help request moves nothing', async () => {
    const w = world({ tasks: [{ id: 'plain', title: 'Call', assignedToId: 'e-amy', assigneeIds: ['e-amy'], status: 'submitted', helpRequestId: null }] });
    await w.mgmt.approve(MAX, 'plain');
    expect(w.prisma.helpRequest.update).not.toHaveBeenCalled();
  });
});

describe('requests made before this', () => {
  const OLD = { id: 'old', requestNo: 'HR-00042', subject: 'Old one', priority: 'normal', status: 'pending', requesterId: 'u-sam',
    recipientType: 'role', recipientRole: 'closer', acceptedById: null, slaDueAt: null };

  it('have no task, and moving them creates none', async () => {
    const w = world({ requests: [{ ...OLD }] });
    expect((await w.help.get(AMY, 'old')).linkedTask).toBeNull();
    await w.help.accept(AMY, 'old');
    await w.help.updateStatus(AMY, 'old', 'completed');
    expect(w.prisma.task.create).not.toHaveBeenCalled();
    expect(w.prisma.task.update).not.toHaveBeenCalled();
  });

  it('are not backfilled at start-up', () => {
    const boot = readFileSync(join(__dirname, '..', '..', 'src', 'prisma', 'prisma.service.ts'), 'utf8');
    expect(boot).toContain('ADD COLUMN IF NOT EXISTS "help_request_id"');
    expect(boot).not.toMatch(/INSERT INTO "tasks"/);
    expect(boot).not.toMatch(/UPDATE "tasks" SET "help_request_id"/);
  });

  it('get a task only from the two places that make one: a new request, and the manager button', () => {
    const SRC = join(__dirname, '..', '..', 'src');
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => {
      const p = join(d, f);
      return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') && !p.endsWith('.spec.ts') ? [p] : [];
    });
    const callers = walk(SRC).flatMap((p) => {
      const n = (readFileSync(p, 'utf8').match(/\.createForRequest\(/g) ?? []).length;
      return n ? [`${p.slice(SRC.length + 1).split('\\').join('/')}:${n}`] : [];
    });
    expect(callers).toEqual(['help-request/help-request.service.ts:2']);
  });

  it('"Create task": management only, open requests only, and pressing it twice makes one task', async () => {
    const w = world({ requests: [{ ...OLD }, { ...OLD, id: 'done', requestNo: 'HR-00043', status: 'completed' }] });
    await expect(w.help.createLinkedTask(SAM, 'old')).rejects.toThrow('Only Management');
    await expect(w.help.createLinkedTask(AMY, 'old')).rejects.toThrow('Only Management');
    await expect(w.help.createLinkedTask(MAX, 'done')).rejects.toThrow('already closed');

    const first = await w.help.createLinkedTask(MAX, 'old');
    const second = await w.help.createLinkedTask(MAX, 'old');
    expect(second.id).toBe(first.id);
    expect(w.prisma.task.create).toHaveBeenCalledTimes(1);
    expect(w.prisma.task.rows[0]).toMatchObject({ title: 'HR-00042 · Old one', priority: 'medium', helpRequestId: 'old' });
    expect(w.notif.createInAppFor).not.toHaveBeenCalled();
  });
});

describe('the pages link to each other', () => {
  const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

  it('the help request shows its task, and offers Create task to management when there is none', () => {
    const page = WEB('pages', 'HelpRequestsPage.tsx');
    expect(page).toContain('Linked task:');
    expect(page).toContain('to={`/management/tasks/${detail.linkedTask.id}`}');
    expect(page).toContain('api.post(`/help-requests/${r.id}/task`)');
    expect(page).toMatch(/isOutcomeManager && OPEN_STATUSES\.includes\(detail\.status\)/);
  });

  it('the task shows the request it came from', () => {
    const page = WEB('pages', 'management', 'TaskDetailPage.tsx');
    expect(page).toContain('From help request {t.helpRequest.requestNo}');
    expect(page).toContain('to={t.helpRequest.path}');
  });
});
