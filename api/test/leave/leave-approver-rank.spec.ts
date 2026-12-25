import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ForbiddenException } from '@nestjs/common';
import { ApprovalsController } from '../../src/approvals/approvals.controller';
import { LeaveController } from '../../src/leave/leave.controller';
import { LeaveService } from '../../src/leave/leave.service';
import { LeaveTaskLinkService } from '../../src/leave/leave-task-link.service';
import { LinkedTaskService } from '../../src/task-link/linked-task.service';
import { ManagementService } from '../../src/management/management.service';
import { TaskService } from '../../src/task/task.service';
import { ROLES_KEY } from '../../src/auth/guards';
import {
  canApproveLeave, LEAVE_APPROVER_ROLES, leaveDecisionError, mayDecideLeave, NOT_A_LEAVE_APPROVER,
} from '../../src/leave/leave-approval.rules';
import { fallbackLeaveDeciders } from '../../src/leave/leave-task-link.rules';
import { DECIDE_WITH_REPORT } from '../../src/task/task-completion.rules';

/** A completion report: a request's Done carries one (owner, 2026-12-25; src/task/task-completion.rules.ts). */
const DONE_REPORT = { whatHappened: 'Read the request and its papers', result: 'Decided as the request asked' };

/**
 * Who approves leave - the owner's decisions of 2026-12-01, through every door.
 *
 * What the owner said: (1) nobody approves their own leave, someone higher does; (2) leave is
 * approved by a MANAGER OR HIGHER; a manager's own leave goes to ANOTHER manager (admin and
 * super_admin are in the same top tier). The shared rule is common/approver-rank.ts (#477).
 *
 * What was wrong:
 *   - closers approved leave (LEAVE_APPROVER_ROLES = admin, super_admin, closer);
 *   - the Leave page let a manager approve (RolesGuard: a manager's role grants "closer") while the
 *     Approval Center refused the same manager (can() on the bare list) - one decision, two answers;
 *   - the Leave page's own routes and the Approval Center let anyone allowed approve THEIR OWN leave
 *     (only the task checked "not your own");
 *   - the leave's task went to a closer supervisor or team leader, who now cannot decide it, and a
 *     requester with nobody able in their line got no task at all;
 *   - the Leave page showed Approve / Reject by role, not by what the API would accept.
 *
 * What this proves, for each door - the Leave page routes, the Approval Center, the leave's task:
 *   - the person on leave is refused, in the shared rule's words, and nothing is written;
 *   - a closer (too junior now) is refused and nothing is written;
 *   - a manager decides somebody else's leave, with the side effects (approved, audited, task closed);
 *   - a manager's own leave is decided by ANOTHER manager;
 *   - the task is held only by somebody who may decide it (up the line, else the managers, else the
 *     administrators, never the requester), and the buttons / lists say exactly what the API does.
 */

type Row = Record<string, any>;

function matches(row: Row, where?: Row): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) => {
    if (k === 'OR') return (v as Row[]).some((w) => matches(row, w));
    if (k === 'AND') return (v as Row[]).every((w) => matches(row, w));
    if (k === 'sourceType_sourceId') return row.sourceType === v.sourceType && row.sourceId === v.sourceId;
    if (v && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v)) {
      if ('in' in v) return (v.in as unknown[]).includes(row[k]);
      if ('has' in v) return (row[k] ?? []).includes(v.has);
      if ('not' in v) return row[k] !== v.not;
      return true; // relation filters: the code under test applies the rule itself
    }
    return row[k] === v;
  });
}

function table(prefix: string, rows: Row[], defaults: Row = {}, unique: string[][] = [], rel?: (r: Row) => Row) {
  let n = 0;
  const out = (r: Row) => (rel ? { ...r, ...rel(r) } : { ...r });
  return {
    rows,
    findUnique: jest.fn(async (a: Row) => { const r = rows.find((x) => matches(x, a.where)); return r ? out(r) : null; }),
    findFirst: jest.fn(async (a: Row) => { const r = rows.find((x) => matches(x, a?.where)); return r ? out(r) : null; }),
    findMany: jest.fn(async (a?: Row) => rows.filter((x) => matches(x, a?.where)).map(out)),
    count: jest.fn(async (a?: Row) => rows.filter((x) => matches(x, a?.where)).length),
    create: jest.fn(async (a: Row) => {
      for (const cols of unique) {
        if (cols.every((c) => a.data[c] != null) && rows.some((x) => cols.every((c) => x[c] === a.data[c]))) {
          throw Object.assign(new Error(`Unique constraint failed on ${cols.join(',')}`), { code: 'P2002' });
        }
      }
      const r = { id: `${prefix}${++n}`, createdAt: new Date(), updatedAt: new Date(), ...defaults, ...a.data };
      rows.push(r);
      return out(r);
    }),
    update: jest.fn(async (a: Row) => {
      const r = rows.find((x) => matches(x, a.where));
      if (!r) throw new Error('Record to update not found');
      Object.assign(r, a.data);
      return out(r);
    }),
  };
}

const ALL_USERS: Row[] = [
  { id: 'u-anna', name: 'Anna', role: 'sales', additionalRoles: [], isActive: true },  // asks for leave
  { id: 'u-cole', name: 'Cole', role: 'closer', additionalRoles: [], isActive: true }, // Anna's supervisor and team leader - a closer
  { id: 'u-max', name: 'Max', role: 'manager', additionalRoles: [], isActive: true },  // Cole's supervisor
  { id: 'u-mia', name: 'Mia', role: 'manager', additionalRoles: [], isActive: true },  // another manager
  { id: 'u-xav', name: 'Xav', role: 'sales', additionalRoles: ['manager'], isActive: true }, // a manager by additional role
  { id: 'u-ada', name: 'Ada', role: 'admin', additionalRoles: [], isActive: true },
  { id: 'u-sid', name: 'Sid', role: 'super_admin', additionalRoles: [], isActive: true },
  { id: 'u-ned', name: 'Ned', role: 'sales', additionalRoles: [], isActive: true },    // no supervisor, no team
];
const ALL_EMPS: Row[] = [
  { id: 'e-anna', name: 'Anna', userId: 'u-anna', isActive: true, reportsToId: 'e-cole', teamId: 'team-1' },
  { id: 'e-cole', name: 'Cole', userId: 'u-cole', isActive: true, reportsToId: 'e-max', teamId: 'team-1' },
  { id: 'e-max', name: 'Max', userId: 'u-max', isActive: true, reportsToId: null, teamId: null },
  { id: 'e-mia', name: 'Mia', userId: 'u-mia', isActive: true, reportsToId: null, teamId: null },
  { id: 'e-xav', name: 'Xav', userId: 'u-xav', isActive: true, reportsToId: null, teamId: null },
  { id: 'e-ada', name: 'Ada', userId: 'u-ada', isActive: true, reportsToId: null, teamId: null },
  { id: 'e-sid', name: 'Sid', userId: 'u-sid', isActive: true, reportsToId: null, teamId: null },
  { id: 'e-ned', name: 'Ned', userId: 'u-ned', isActive: true, reportsToId: null, teamId: null },
];

const person = (id: string) => {
  const u = ALL_USERS.find((x) => x.id === id)!;
  return { id, name: u.name, role: u.role, activeRole: u.role, additionalRoles: u.additionalRoles, employeeId: `e-${id.slice(2)}` } as never;
};
const ANNA = person('u-anna');
const COLE = person('u-cole');
const MAX = person('u-max');
const MIA = person('u-mia');
const XAV = person('u-xav');

const OWN = 'You cannot approve your own request - someone more senior has to';
const ASK = { leaveType: 'annual', startDate: '2026-12-10', endDate: '2026-12-11', days: 2, reason: 'Family' };

/** `only` keeps just these people in the company, for the "who holds the task" cases. */
function world(only?: string[]) {
  const USERS = ALL_USERS.filter((u) => !only || only.includes(u.id)).map((u) => ({ ...u }));
  const EMPS = ALL_EMPS.filter((e) => !only || only.includes(e.userId)).map((e) => ({ ...e }));
  const withUser = (e: Row | undefined) => (e ? { ...e, user: USERS.find((u) => u.id === e.userId) ?? null } : null);
  const prisma: Row = {};
  Object.assign(prisma, {
    user: table('u', USERS),
    employee: table('e', EMPS, {}, [], (e) => ({ user: USERS.find((u) => u.id === e.userId) ?? null })),
    team: table('team-', [{ id: 'team-1', leaderId: 'e-cole' }]),
    leaveRequest: table('l', [], { status: 'pending', approvedById: null, approvedAt: null, rejectedReason: null }, [], (l) => ({
      employee: withUser(EMPS.find((e) => e.id === l.employeeId)),
      approvedBy: USERS.find((u) => u.id === l.approvedById) ?? null,
    })),
    task: table('t', [], {
      status: 'pending', assigneeIds: [], startedAt: null, report: null, checklist: [], doneAt: null, dueDate: null,
      agencyId: null, workflowInstanceId: null, workflowStep: null, rejectReason: null, helpRequestId: null,
      sourceType: null, sourceId: null, createdById: null, tag: null,
    }, [['sourceType', 'sourceId']], (r) => ({ assignedTo: EMPS.find((e) => e.id === r.assignedToId) ?? null, agency: null })),
    taskComment: table('c', []),
    approvalRequest: table('r', []),
    purchaseRequest: { findMany: jest.fn(async () => []) },
    documentRecord: { findMany: jest.fn(async () => []) },
    expenseReport: { findMany: jest.fn(async () => []) },
    agency: { findMany: jest.fn(async () => []) },
    department: { findFirst: jest.fn(async () => null) },
  });
  const notif = { createInApp: jest.fn(async () => null), createInAppFor: jest.fn(async () => null) };
  const messaging = { notifyEmployee: jest.fn(async () => null), notifyEmployeeFor: jest.fn(async () => null) };
  const audit = { log: jest.fn(async () => null) };
  const gate = { isOn: jest.fn(async () => true), channelOn: jest.fn(async () => true) };
  const linked = new LinkedTaskService(prisma as never);
  const link = new LeaveTaskLinkService(prisma as never, linked);
  const leave = new LeaveService(prisma as never, audit as never, link, linked);
  leave.onModuleInit();
  const page = new LeaveController(leave);
  const center = new ApprovalsController(prisma as never, messaging as never, notif as never, {} as never, {} as never,
    leave, {} as never, {} as never, {} as never);
  const mgmt = new ManagementService(prisma as never, notif as never, {} as never, undefined, linked);
  const tasks = new TaskService(prisma as never, { get: () => undefined } as never, { advanceOnTaskDone: jest.fn() } as never,
    audit as never, messaging as never, notif as never, gate as never, undefined, linked);
  return { prisma, audit, leave, page, center, mgmt, tasks, linked, link };
}
type W = ReturnType<typeof world>;

async function ask(w: W, who: string): Promise<Row> {
  const l = await w.leave.create(`e-${who}`, ASK, `u-${who}`) as Row;
  w.audit.log.mockClear();
  w.prisma.task.update.mockClear();
  return l;
}

/** Nothing was decided: the leave pending, no write, no audit line, its task untouched. */
function untouched(w: W) {
  expect(w.prisma.leaveRequest.update).not.toHaveBeenCalled();
  expect(w.prisma.leaveRequest.rows.every((r: Row) => r.status === 'pending')).toBe(true);
  expect(w.audit.log).not.toHaveBeenCalled();
  expect(w.prisma.task.update).not.toHaveBeenCalled();
}

/** Decided by `by`: the leave, its audit line and its task. */
function decided(w: W, l: Row, status: 'approved' | 'rejected', by: string) {
  expect(w.prisma.leaveRequest.rows.find((r: Row) => r.id === l.id)).toMatchObject({ status, approvedById: by, approvedAt: expect.any(Date) });
  expect(w.audit.log).toHaveBeenCalledWith(by, status === 'approved' ? 'approve' : 'update', 'leave_request', l.id, expect.anything());
  const t = w.prisma.task.rows.find((x: Row) => x.sourceId === l.id);
  if (t) expect(t.status).toBe(status === 'approved' ? 'done' : 'cancelled');
}

describe('the rule', () => {
  it('a manager or higher - by any role held - and a closer no longer', () => {
    expect([...LEAVE_APPROVER_ROLES]).toEqual(['manager', 'admin', 'super_admin']);
    for (const r of ['manager', 'admin', 'super_admin']) expect(canApproveLeave({ role: r })).toBe(true);
    expect(canApproveLeave({ role: 'sales', additionalRoles: ['manager'] })).toBe(true);
    expect(canApproveLeave({ role: 'closer' })).toBe(false);
    expect(canApproveLeave({ role: 'closer', activeRole: 'closer', additionalRoles: ['sales'] })).toBe(false);
  });

  it('never one\'s own; a manager\'s leave by another manager; the refusals are the shared rule\'s words', () => {
    expect(leaveDecisionError({ id: 'u-max', role: 'manager' }, { id: 'u-max', role: 'manager' })).toBe(OWN);
    expect(leaveDecisionError({ id: 'u-mia', role: 'manager' }, { id: 'u-max', role: 'manager' })).toBeNull();
    expect(leaveDecisionError({ id: 'u-ada', role: 'admin' }, { id: 'u-max', role: 'manager' })).toBeNull();
    expect(leaveDecisionError({ id: 'u-cole', role: 'closer' }, { id: 'u-anna', role: 'sales' })).toBe(NOT_A_LEAVE_APPROVER);
    expect(leaveDecisionError({ id: 'u-cole', role: 'closer' }, { id: 'u-max', role: 'manager' })).toBe(NOT_A_LEAVE_APPROVER);
    // a requester with no login is graded as nobody: any top-tier person decides
    expect(mayDecideLeave({ id: 'u-max', role: 'manager' }, null)).toBe(true);
    // no login on the approver side: refused
    expect(mayDecideLeave({ role: 'manager' }, null)).toBe(false);
  });
});

describe('door 1 - the Leave page routes', () => {
  it('carry no @Roles: the one rule in LeaveService is the gate (RolesGuard read only the permanent role)', () => {
    const proto = LeaveController.prototype as Row;
    expect(Reflect.getMetadata(ROLES_KEY, proto.approve)).toBeUndefined();
    expect(Reflect.getMetadata(ROLES_KEY, proto.reject)).toBeUndefined();
  });

  it('a manager approving their OWN leave is refused, and nothing is written', async () => {
    const w = world();
    const l = await ask(w, 'max');
    await expect(w.page.approve(l.id, MAX)).rejects.toThrow(OWN);
    await expect(w.page.reject(l.id, MAX, { reason: 'x' })).rejects.toBeInstanceOf(ForbiddenException);
    untouched(w);
  });

  it('a closer is refused - too junior now - and nothing is written', async () => {
    const w = world();
    const l = await ask(w, 'anna');
    await expect(w.page.approve(l.id, COLE)).rejects.toThrow(NOT_A_LEAVE_APPROVER);
    await expect(w.page.reject(l.id, COLE, { reason: 'Busy' })).rejects.toThrow(NOT_A_LEAVE_APPROVER);
    untouched(w);
  });

  it('a closer learns nothing about a leave that does not exist either - refused before the read', async () => {
    const w = world();
    await expect(w.page.approve('nope', COLE)).rejects.toThrow(NOT_A_LEAVE_APPROVER);
    expect(w.prisma.leaveRequest.findUnique).not.toHaveBeenCalled();
  });

  it('a manager approves somebody else\'s leave: approved, audited, its task completed', async () => {
    const w = world();
    const l = await ask(w, 'anna');
    await w.page.approve(l.id, MAX);
    decided(w, l, 'approved', 'u-max');
  });

  it('a manager\'s own leave is approved by ANOTHER manager; an administrator may reject one', async () => {
    const w = world();
    const l = await ask(w, 'max');
    await w.page.approve(l.id, MIA);
    decided(w, l, 'approved', 'u-mia');
    const w2 = world();
    const l2 = await ask(w2, 'max');
    await w2.page.reject(l2.id, person('u-ada'), { reason: 'Year-end' });
    decided(w2, l2, 'rejected', 'u-ada');
  });

  it('a manager by additional role decides too - the same answer the Approval Center gives', async () => {
    const w = world();
    const l = await ask(w, 'anna');
    await w.page.approve(l.id, XAV);
    decided(w, l, 'approved', 'u-xav');
  });
});

describe('door 2 - the Approval Center', () => {
  it('the person on leave: refused in the shared rule\'s words, nothing written', async () => {
    const w = world();
    const l = await ask(w, 'max');
    await expect(w.center.doAction({ user: MAX } as never, 'leave', l.id, { action: 'approve' })).rejects.toThrow(OWN);
    untouched(w);
  });

  it('a closer: refused, nothing written', async () => {
    const w = world();
    const l = await ask(w, 'anna');
    await expect(w.center.doAction({ user: COLE } as never, 'leave', l.id, { action: 'reject', note: 'No' })).rejects.toBeInstanceOf(ForbiddenException);
    untouched(w);
  });

  it('a manager - refused here until today while the Leave page let them in - now decides, through the same service', async () => {
    const w = world();
    const l = await ask(w, 'anna');
    await w.center.doAction({ user: MAX } as never, 'leave', l.id, { action: 'reject', note: 'Peak week' });
    decided(w, l, 'rejected', 'u-max');
    expect(w.prisma.leaveRequest.rows[0].rejectedReason).toBe('Peak week');
  });

  it('a manager\'s own leave, by another manager', async () => {
    const w = world();
    const l = await ask(w, 'max');
    await w.center.doAction({ user: MIA } as never, 'leave', l.id, { action: 'approve' });
    decided(w, l, 'approved', 'u-mia');
  });

  it('the queue: a manager sees the leave they may decide - not their own; a closer sees none', async () => {
    const w = world();
    const anna = await ask(w, 'anna');
    const own = await ask(w, 'max');
    const forMax = (await w.center.queue({ user: MAX } as never, 'leave')) as Row;
    expect(forMax.items.map((i: Row) => i.id)).toEqual([anna.id]);
    expect(forMax.items[0]).toMatchObject({ _module: 'leave', canDecide: true, _label: 'Leave: Anna' });
    // the requester's login and roles are read for the rule, not handed to the page
    expect(forMax.items[0].employee).not.toHaveProperty('user');
    expect(forMax.items[0].employee).not.toHaveProperty('userId');
    const forMia = (await w.center.queue({ user: MIA } as never, 'leave')) as Row;
    expect(forMia.items.map((i: Row) => i.id).sort()).toEqual([anna.id, own.id].sort());
    w.prisma.leaveRequest.findMany.mockClear();
    expect(await w.center.queue({ user: COLE } as never, 'leave')).toEqual({ items: [], total: 0 });
    expect(w.prisma.leaveRequest.findMany).not.toHaveBeenCalled();
  });
});

describe('door 3 - the leave\'s Management task', () => {
  it('is held by somebody who can decide it: the closer supervisor is passed over for the manager above him', async () => {
    const w = world();
    const l = await ask(w, 'anna');
    expect(w.prisma.task.rows[0]).toMatchObject({ sourceId: l.id, assignedToId: 'e-max', assigneeIds: ['e-max'] });
  });

  it('the person on leave cannot close it, by any door; nothing is written', async () => {
    const w = world();
    const l = await ask(w, 'max');
    const t = w.prisma.task.rows[0];
    expect(t.assigneeIds).not.toContain('e-max');
    await expect(w.tasks.update(MAX, t.id, { status: 'done', completion: DONE_REPORT } as never)).rejects.toThrow(OWN);
    await expect(w.mgmt.decideRecord(MAX, t.id, 'approve', undefined, DONE_REPORT)).rejects.toThrow(OWN);
    await expect(w.mgmt.approve(MAX, t.id)).rejects.toThrow(DECIDE_WITH_REPORT);
    expect(w.prisma.leaveRequest.rows[0]).toMatchObject({ id: l.id, status: 'pending' });
    untouched(w);
  });

  it('a closer on the task cannot close it; nothing is written', async () => {
    const w = world();
    await ask(w, 'anna');
    const t = w.prisma.task.rows[0];
    t.assigneeIds = ['e-max', 'e-cole'];
    await expect(w.tasks.update(COLE, t.id, { status: 'cancelled', reason: 'No' } as never)).rejects.toThrow(NOT_A_LEAVE_APPROVER);
    await expect(w.mgmt.decideRecord(COLE, t.id, 'approve', undefined, DONE_REPORT)).rejects.toThrow(NOT_A_LEAVE_APPROVER);
    untouched(w);
  });

  it('the manager closing it approves the leave; another manager closes a manager\'s', async () => {
    const w = world();
    const l = await ask(w, 'anna');
    await w.tasks.update(MAX, w.prisma.task.rows[0].id, { status: 'done', completion: DONE_REPORT } as never);
    decided(w, l, 'approved', 'u-max');
    const w2 = world();
    const own = await ask(w2, 'max');
    await w2.mgmt.decideRecord(MIA, w2.prisma.task.rows[0].id, 'reject', 'Cover needed');
    decided(w2, own, 'rejected', 'u-mia');
  });

  it('what the task offers follows the rule: buttons and Done / Cancelled only for who may decide', async () => {
    const w = world();
    await ask(w, 'max');
    const t = w.prisma.task.rows[0];
    t.assigneeIds = [...t.assigneeIds, 'e-max', 'e-cole'];
    expect(((await w.mgmt.get(MIA, t.id)) as Row).source).toMatchObject({ canDecide: true });
    expect(((await w.mgmt.get(MAX, t.id)) as Row).source).toMatchObject({ canDecide: false });
    expect(((await w.mgmt.get(COLE, t.id)) as Row).source).toMatchObject({ canDecide: false });
    expect(((await w.tasks.list(MIA, {} as never)) as Row[])[0].allowedStatuses).toEqual(['in_progress', 'done', 'cancelled']);
    expect(((await w.tasks.list(MAX, {} as never)) as Row[])[0].allowedStatuses).toEqual(['in_progress']);
    expect(((await w.tasks.list(COLE, {} as never)) as Row[])[0].allowedStatuses).toEqual(['in_progress']);
  });

  it('a task a closer already holds (opened before today) is still decided by a manager - no data rewritten', async () => {
    const w = world();
    const l = await ask(w, 'anna');
    const t = w.prisma.task.rows[0];
    Object.assign(t, { assignedToId: 'e-cole', assigneeIds: ['e-cole'] }); // as the 30 Nov rule left it
    expect((await w.linked.closableBy([t], COLE)).size).toBe(0);
    expect((await w.linked.closableBy([t], MAX)).has(t.id)).toBe(true);
    await w.mgmt.decideRecord(MAX, t.id, 'approve', undefined, DONE_REPORT);
    decided(w, l, 'approved', 'u-max');
  });
});

describe('who holds the task when nobody in the line can decide', () => {
  it('a manager\'s own leave: the OTHER managers - by additional role too - never the requester', async () => {
    const w = world();
    await ask(w, 'max');
    expect(w.prisma.task.rows[0]).toMatchObject({ assignedToId: 'e-mia', assigneeIds: ['e-mia', 'e-xav'] });
  });

  it('nobody above at all (no supervisor, no team): the managers - before today, no task', async () => {
    const w = world();
    await ask(w, 'ned');
    expect(w.prisma.task.rows[0]).toMatchObject({ assignedToId: 'e-max', assigneeIds: ['e-max', 'e-mia', 'e-xav'] });
  });

  it('no manager besides the requester: the administrators', async () => {
    const w = world(['u-max', 'u-ada', 'u-sid', 'u-cole']);
    await ask(w, 'max');
    expect(w.prisma.task.rows[0]).toMatchObject({ assignedToId: 'e-ada', assigneeIds: ['e-ada', 'e-sid'] });
  });

  it('nobody at all may decide: no task, and the leave still saves', async () => {
    const w = world(['u-max', 'u-cole']);
    const l = await ask(w, 'max');
    expect(l.id).toBeTruthy();
    expect(w.prisma.task.create).not.toHaveBeenCalled();
  });

  it('the fallback skips inactive people and logins, and caps at a task\'s 20', () => {
    const c = (n: number, role = 'manager', extra: Row = {}) => ({ employeeId: `e${n}`, name: `P${String(n).padStart(2, '0')}`, isActive: true, user: { id: `u${n}`, role, isActive: true }, ...extra });
    const may = (u: Row) => mayDecideLeave(u, { id: 'u0', role: 'sales' });
    expect(fallbackLeaveDeciders({ employeeId: 'e0', userId: 'u0' }, [c(1, 'manager', { isActive: false }), c(2, 'closer'), c(3, 'admin')], may).map((x) => x.employeeId)).toEqual(['e3']);
    expect(fallbackLeaveDeciders({ employeeId: 'e0', userId: 'u0' }, Array.from({ length: 30 }, (_, i) => c(i + 1)), may)).toHaveLength(20);
  });
});

describe('the Leave page list says what the API will accept', () => {
  it('canDecide per row for the viewer; mine for their own; no requester roles handed out', async () => {
    const w = world();
    const anna = await ask(w, 'anna');
    const own = await ask(w, 'max');
    const rows = (await w.page.list(MAX)) as Row[];
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(anna.id)).toMatchObject({ canDecide: true, mine: false });
    expect(byId.get(own.id)).toMatchObject({ canDecide: false, mine: true });
    for (const r of rows) expect(r.employee).not.toHaveProperty('user');
    // a closer still sees the team's leave (unchanged), and may decide none of it
    const forCole = (await w.page.list(COLE)) as Row[];
    expect(forCole.length).toBe(2);
    expect(forCole.every((r) => r.canDecide === false)).toBe(true);
  });

  it('a decided leave offers nothing', async () => {
    const w = world();
    const l = await ask(w, 'anna');
    await w.page.approve(l.id, MAX);
    expect(((await w.page.list(MIA)) as Row[])[0]).toMatchObject({ status: 'approved', canDecide: false });
  });

  it('the page draws Approve / Reject from canDecide, not from the role; Cancel from mine', () => {
    const src = readFileSync(join(__dirname, '../../../web/src/pages/LeavePage.tsx'), 'utf8');
    expect(src.match(/\{r\.canDecide && r\.status === 'pending' && \(/g)).toHaveLength(2);
    expect(src).not.toMatch(/\{isManager && r\.status === 'pending' && \(/);
    expect(src.match(/\{\(r\.mine \?\? !isManager\) && r\.status === 'pending' && \(/g)).toHaveLength(2);
  });
});
