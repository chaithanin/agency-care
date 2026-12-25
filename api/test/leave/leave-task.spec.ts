import 'reflect-metadata';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ApprovalsController } from '../../src/approvals/approvals.controller';
import { LeaveService } from '../../src/leave/leave.service';
import { LeaveTaskLinkService } from '../../src/leave/leave-task-link.service';
import { LinkedTaskService } from '../../src/task-link/linked-task.service';
import { ManagementService } from '../../src/management/management.service';
import { TaskService } from '../../src/task/task.service';
import { canApproveLeave, mayDecideLeave, NOT_A_LEAVE_APPROVER } from '../../src/leave/leave-approval.rules';
import {
  LEAVE_TASK_SOURCE, LEAVE_TASK_TAG, decisionForTaskStatus, leaveSpan, pickLeaveDecider, taskDescriptionFor,
  taskStatusForLeave, taskTitleFor,
} from '../../src/leave/leave-task-link.rules';
import { allowedStatuses, fieldRefusal, managedIn, statusChangeRefusal } from '../../src/task/task-edit.rules';
import { DECIDE_WITH_REPORT } from '../../src/task/task-completion.rules';

/** A completion report: a request's Done carries one (owner, 2026-12-25; src/task/task-completion.rules.ts). */
const DONE_REPORT = { whatHappened: 'Read the request and its papers', result: 'Decided as the request asked' };

/**
 * A leave request opens a linked Management task, and the two decide together (owner, 2026-11-30).
 *
 * What the owner asked (for Approvals, then Leave): "connect this page to management task: every time
 * someone requests approval it needs to be copied to management task, and if we update there it will
 * also update or show here." Decisions as for approval requests (#469): every NEW leave opens one
 * task, no backfill; two-way; the task's lead is whoever decides it; deciding from the task goes
 * through the Leave module's own approve / reject; the person on leave never approves their own.
 *
 * What was wrong: a leave lived only on the Leave page and in the Approval Center. Nothing of it
 * reached the Management board or the approver's "My tasks".
 *
 * Who decides a leave: nobody is named on it - since 2026-12-01 the top tier (manager, admin,
 * super_admin, by any role held), never the person on leave (leave-approval.rules.ts; the rank
 * rule's own spec is test/leave/leave-approver-rank.spec.ts). So the task goes to the requester's
 * supervisor (reportsToId), else their team leader - the first who may decide it - else up the
 * line, else the managers. The people below were re-cast that day: Boss and Cara are managers and
 * Lea an administrator, so these tests still exercise the task link with approvers who may decide.
 *
 * What this proves:
 *   - a new leave opens exactly one task for the supervisor's STAFF record, assigned by the requester,
 *     carrying type, dates and days - NOT the reason (it can be medical) and not the files;
 *   - a supervisor who cannot approve leave is skipped for the team leader; nobody able -> no task,
 *     and the leave still saves; nobody is notified by opening it;
 *   - the approver closing the task approves / rejects through LeaveService (spied), with its audit
 *     line, and the task closes - one write each side, no loop;
 *   - the requester (even one holding an approver role) and a non-approver on the task cannot decide,
 *     by any of the task's doors, and nothing is written;
 *   - deciding on the Leave page or in the Approval Center closes the task; the requester withdrawing
 *     the leave cancels it; a decided leave's task is not reopened or closed the other way;
 *   - approval-request tasks are untouched; no other code opens a leave task; nothing is backfilled.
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
      if ('notIn' in v) return !(v.notIn as unknown[]).includes(row[k]);
      if ('not' in v) return row[k] !== v.not;
      return true;
    }
    return (row[k] ?? null) === (v ?? null); // a column never set is null, as in the database
  });
}

/** A fake table. `rel` adds a row's relations whatever was asked for (the fake ignores select). */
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

const USERS: Row[] = [
  { id: 'u-anna', name: 'Anna', role: 'sales', isActive: true },   // asks for leave
  { id: 'u-boss', name: 'Boss', role: 'manager', isActive: true }, // Anna's supervisor, a leave approver
  { id: 'u-lead', name: 'Lea', role: 'admin', isActive: true },    // leader of Anna's team, a leave approver
  { id: 'u-pat', name: 'Pat', role: 'sales', isActive: true },     // a supervisor who cannot approve leave
  { id: 'u-zed', name: 'Zed', role: 'sales', isActive: true },     // reports to Pat, in Lea's team
  { id: 'u-cara', name: 'Cara', role: 'manager', isActive: true }, // a manager asking for her own leave
  { id: 'u-nia', name: 'Nia', role: 'sales', isActive: true },     // no supervisor, no team
  { id: 'u-sam', name: 'Sam', role: 'sales', isActive: true },     // nobody in particular
  { id: 'u-max', name: 'Max', role: 'manager', isActive: true },   // Management
];
const EMPS: Row[] = [
  { id: 'e-anna', name: 'Anna', userId: 'u-anna', isActive: true, reportsToId: 'e-boss', teamId: 'team-1' },
  { id: 'e-boss', name: 'Boss', userId: 'u-boss', isActive: true, reportsToId: null, teamId: null },
  { id: 'e-lead', name: 'Lea', userId: 'u-lead', isActive: true, reportsToId: null, teamId: 'team-1' },
  { id: 'e-pat', name: 'Pat', userId: 'u-pat', isActive: true, reportsToId: null, teamId: null },
  { id: 'e-zed', name: 'Zed', userId: 'u-zed', isActive: true, reportsToId: 'e-pat', teamId: 'team-1' },
  { id: 'e-cara', name: 'Cara', userId: 'u-cara', isActive: true, reportsToId: 'e-boss', teamId: 'team-1' },
  { id: 'e-nia', name: 'Nia', userId: 'u-nia', isActive: true, reportsToId: null, teamId: null },
  { id: 'e-sam', name: 'Sam', userId: 'u-sam', isActive: true, reportsToId: null, teamId: null },
  { id: 'e-max', name: 'Max', userId: 'u-max', isActive: true, reportsToId: null, teamId: null },
];

const user = (id: string) => { const u = USERS.find((x) => x.id === id)!; return { id, name: u.name, role: u.role, activeRole: u.role, additionalRoles: [], employeeId: `e-${id.slice(2)}` } as never; };
const ANNA = user('u-anna');
const BOSS = user('u-boss');
const SAM = user('u-sam');
const CARA = user('u-cara');
const MAX = user('u-max');

const ASK = { leaveType: 'sick', startDate: '2026-12-03', endDate: '2026-12-05', days: 3, reason: 'Fever - doctor certificate attached' };

function world() {
  const prisma: Row = {};
  Object.assign(prisma, {
    user: table('u', USERS.map((u) => ({ ...u }))),
    employee: table('e', EMPS.map((e) => ({ ...e })), {}, [], (e) => ({ user: USERS.find((u) => u.id === e.userId) ?? null })),
    team: table('team-', [{ id: 'team-1', leaderId: 'e-lead' }]),
    leaveRequest: table('l', [], { status: 'pending', approvedById: null, approvedAt: null, rejectedReason: null }, [], (l) => ({
      employee: ((e) => (e ? { ...e, user: USERS.find((u) => u.id === e.userId) ?? null } : null))(EMPS.find((e) => e.id === l.employeeId)),
      approvedBy: USERS.find((u) => u.id === l.approvedById) ?? null,
    })),
    task: table('t', [], {
      status: 'pending', assigneeIds: [], startedAt: null, report: null, checklist: [], doneAt: null, dueDate: null,
      agencyId: null, workflowInstanceId: null, workflowStep: null, rejectReason: null, helpRequestId: null,
      sourceType: null, sourceId: null, createdById: null, tag: null,
    }, [['sourceType', 'sourceId']], (r) => ({ assignedTo: EMPS.find((e) => e.id === r.assignedToId) ?? null, agency: null })),
    taskComment: table('c', []),
    approvalRequest: table('r', []),
    department: { findFirst: jest.fn(async () => null) },
  });
  const notif = { createInApp: jest.fn(async () => null), createInAppFor: jest.fn(async () => null) };
  const messaging = { notifyEmployee: jest.fn(async () => null), notifyEmployeeFor: jest.fn(async () => null) };
  const audit = { log: jest.fn(async () => null) };
  const gate = { isOn: jest.fn(async () => true), channelOn: jest.fn(async () => true) };

  const linked = new LinkedTaskService(prisma as never);
  const link = new LeaveTaskLinkService(prisma as never, linked);
  const leave = new LeaveService(prisma as never, audit as never, link, linked);
  leave.onModuleInit(); // what Nest does at start-up: the leave registers its rule with the task side
  const approve = jest.spyOn(leave, 'approve');
  const reject = jest.spyOn(leave, 'reject');
  const ctl = new ApprovalsController(prisma as never, messaging as never, notif as never, {} as never, {} as never,
    leave, {} as never, {} as never, {} as never);
  const mgmt = new ManagementService(prisma as never, notif as never, {} as never, undefined, linked);
  const tasks = new TaskService(prisma as never, { get: () => undefined } as never, { advanceOnTaskDone: jest.fn() } as never,
    audit as never, messaging as never, notif as never, gate as never, undefined, linked);
  return { prisma, notif, messaging, audit, linked, link, leave, approve, reject, ctl, mgmt, tasks };
}

type W = ReturnType<typeof world>;

/** Ask for leave as the Leave page does (LeaveController.create passes these). */
async function ask(w: W, who = 'anna', over: Row = {}) {
  return w.leave.create(`e-${who}`, { ...ASK, ...over }, `u-${who}`) as Promise<Row>;
}

const nothingSent = (w: W) => {
  expect(w.notif.createInApp).not.toHaveBeenCalled();
  expect(w.notif.createInAppFor).not.toHaveBeenCalled();
  expect(w.messaging.notifyEmployee).not.toHaveBeenCalled();
  expect(w.messaging.notifyEmployeeFor).not.toHaveBeenCalled();
};

describe('the rules', () => {
  it('who approves leave: a manager or higher (owner, 2026-12-01) - a closer no longer', () => {
    for (const role of ['super_admin', 'admin', 'manager']) expect(canApproveLeave({ role })).toBe(true);
    for (const role of ['closer', 'sales', 'staff', 'hr', 'marketing', 'read_only', '']) expect(canApproveLeave({ role })).toBe(false);
    expect(canApproveLeave(null)).toBe(false);
  });

  it('never the person on leave, even with an approver role', () => {
    expect(mayDecideLeave({ id: 'u-boss', role: 'manager' }, { id: 'u-anna', role: 'sales' })).toBe(true);
    expect(mayDecideLeave({ id: 'u-cara', role: 'manager' }, { id: 'u-cara', role: 'manager' })).toBe(false);
    expect(mayDecideLeave({ id: 'u-sam', role: 'sales' }, { id: 'u-anna', role: 'sales' })).toBe(false);
  });

  it('task <-> leave mapping', () => {
    expect(decisionForTaskStatus('done')).toBe('approve');
    expect(decisionForTaskStatus('cancelled')).toBe('reject');
    for (const s of ['pending', 'in_progress', 'waiting', 'submitted', 'overdue']) expect(decisionForTaskStatus(s)).toBeNull();
    expect(taskStatusForLeave('approved')).toBe('done');
    expect(taskStatusForLeave('rejected')).toBe('cancelled');
    expect(taskStatusForLeave('cancelled')).toBe('cancelled');
    expect(taskStatusForLeave('pending')).toBeNull();
  });

  it('title and description: type, dates, days, the way back - never the reason', () => {
    const l = { id: 'l9', leaveType: 'sick', startDate: new Date('2026-12-03'), endDate: new Date('2026-12-05'), days: 3, reason: 'Fever' };
    expect(taskTitleFor(l, 'Anna')).toBe('Leave: Anna - Sick Leave, 3 Dec 2026 - 5 Dec 2026 (3 days)');
    expect(leaveSpan({ startDate: '2026-12-03', endDate: '2026-12-03', days: 1 })).toBe('3 Dec 2026 (1 day)');
    const d = taskDescriptionFor(l, 'Anna', 'https://x');
    expect(d).toContain('Dates: 3 Dec 2026 - 5 Dec 2026 (3 days)');
    expect(d).toContain('Open the leave request: https://x/leave?request=l9');
    expect(d).not.toContain('Fever');
  });

  it('the lead: the first of supervisor, team leader who can approve and is not the requester', () => {
    const c = (employeeId: string, role: string, extra: Row = {}) => ({ employeeId, isActive: true, user: { id: `u-${employeeId}`, role, isActive: true }, ...extra });
    const yes = canApproveLeave;
    expect(pickLeaveDecider({ employeeId: 'a' }, [c('boss', 'manager'), c('lead', 'admin')], yes)!.employeeId).toBe('boss');
    expect(pickLeaveDecider({ employeeId: 'a' }, [c('pat', 'sales'), c('lead', 'admin')], yes)!.employeeId).toBe('lead');
    expect(pickLeaveDecider({ employeeId: 'a' }, [c('cl', 'closer'), c('lead', 'admin')], yes)!.employeeId).toBe('lead');
    expect(pickLeaveDecider({ employeeId: 'a' }, [null, c('lead', 'admin', { isActive: false })], yes)).toBeNull();
    expect(pickLeaveDecider({ employeeId: 'a' }, [c('boss', 'manager', { user: null })], yes)).toBeNull();
    expect(pickLeaveDecider({ employeeId: 'lead', userId: 'u-lead' }, [null, c('lead', 'admin')], yes)).toBeNull();
  });
});

describe('a new leave opens one linked task', () => {
  it('held by the supervisor, assigned by the requester, on the Management board - and no reason in it', async () => {
    const w = world();
    const l = await ask(w);
    expect(w.prisma.task.create).toHaveBeenCalledTimes(1);
    const [t] = w.prisma.task.rows;
    expect(t).toMatchObject({
      title: 'Leave: Anna - Sick Leave, 3 Dec 2026 - 5 Dec 2026 (3 days)',
      status: 'pending', priority: 'medium', tag: LEAVE_TASK_TAG, sourceType: LEAVE_TASK_SOURCE, sourceId: l.id,
      assignedToId: 'e-boss', assigneeIds: ['e-boss'], createdById: 'u-anna',
    });
    expect(t.description).toContain(`/leave?request=${l.id}`);
    expect(`${t.title}\n${t.description}`).not.toMatch(/Fever|certificate attached/);
    expect((await w.mgmt.list(MAX)).map((x: Row) => x.id)).toEqual([t.id]);
    expect((await w.mgmt.myTasks(BOSS)).map((x: Row) => x.id)).toEqual([t.id]);
    expect(await w.mgmt.myTasks(ANNA)).toEqual([]);
  });

  it('tells nobody anything: no "task assigned", no comment', async () => {
    const w = world();
    await ask(w);
    nothingSent(w);
    expect(w.prisma.taskComment.create).not.toHaveBeenCalled();
  });

  it('a supervisor who cannot approve leave is skipped for the team leader', async () => {
    const w = world();
    await ask(w, 'zed');
    expect(w.prisma.task.rows[0].assignedToId).toBe('e-lead');
  });

  it('nobody in the line: the managers hold it (2026-12-01; before, no task at all) - and the leave saves', async () => {
    const w = world();
    const l = await ask(w, 'nia');
    expect(l.id).toBeTruthy();
    expect(w.prisma.leaveRequest.rows).toHaveLength(1);
    expect(w.prisma.task.rows[0]).toMatchObject({ assignedToId: 'e-boss', assigneeIds: ['e-boss', 'e-cara', 'e-max'] });
  });

  it('is idempotent - a second open hands back the same task', async () => {
    const w = world();
    const l = await ask(w);
    const again = await w.link.openLeaveTask(w.prisma.leaveRequest.rows[0]);
    expect(again!.id).toBe(w.prisma.task.rows[0].id);
    expect(w.prisma.task.rows).toHaveLength(1);
    expect((await w.link.taskOf(l.id))!.id).toBe(again!.id);
  });

  it('the Leave list shows each leave\'s task', async () => {
    const w = world();
    const l = await ask(w);
    const t = w.prisma.task.rows[0];
    const [row] = await w.leave.list({}) as Row[];
    expect(row).toMatchObject({ id: l.id, linkedTask: { id: t.id, title: t.title, status: 'pending' } });
  });
});

describe('a leave approver decides from the task, through the Leave service', () => {
  it('approve: LeaveService.approve, audited, the leave approved, the task completed - one write each side', async () => {
    const w = world();
    const l = await ask(w);
    const t = w.prisma.task.rows[0];
    w.audit.log.mockClear();
    const out = await w.mgmt.decideRecord(BOSS, t.id, 'approve', undefined, DONE_REPORT) as Row;
    expect(w.approve).toHaveBeenCalledWith(l.id, BOSS);
    expect(w.prisma.leaveRequest.rows[0]).toMatchObject({ status: 'approved', approvedById: 'u-boss', approvedAt: expect.any(Date) });
    expect(out).toMatchObject({ id: t.id, status: 'done', doneAt: expect.any(Date) });
    expect(w.prisma.leaveRequest.update).toHaveBeenCalledTimes(1);
    // the task once for the decision, then once for its completion report - nothing else in that write
    expect(w.prisma.task.update).toHaveBeenCalledTimes(2);
    expect(w.prisma.task.update.mock.calls[1][0].data).toEqual({ report: expect.objectContaining({ completion: expect.objectContaining(DONE_REPORT) }) });
    expect(w.audit.log).toHaveBeenCalledWith('u-boss', 'approve', 'leave_request', l.id, { name: 'Anna' });
    expect(w.prisma.taskComment.rows.map((c: Row) => c.body)).toEqual(['Boss approved the leave request. This task is completed.']);
    nothingSent(w);
  });

  it('reject with a reason: LeaveService.reject with it, the task cancelled saying why', async () => {
    const w = world();
    const l = await ask(w);
    const t = w.prisma.task.rows[0];
    await w.mgmt.decideRecord(BOSS, t.id, 'reject', 'Peak week');
    expect(w.reject).toHaveBeenCalledWith(l.id, BOSS, 'Peak week');
    expect(w.prisma.leaveRequest.rows[0]).toMatchObject({ status: 'rejected', rejectedReason: 'Peak week' });
    expect(w.prisma.task.rows[0]).toMatchObject({ status: 'cancelled', reason: 'Leave request rejected: Peak week' });
  });

  it('the Tasks page route works the same: PATCH done approves, cancelled rejects', async () => {
    const w = world();
    await ask(w);
    await ask(w, 'anna', { startDate: '2026-12-10', endDate: '2026-12-10', days: 1 });
    const [a, b] = w.prisma.task.rows;
    await w.tasks.update(BOSS, a.id, { status: 'done', completion: DONE_REPORT } as never);
    await w.tasks.update(BOSS, b.id, { status: 'cancelled', reason: 'Too short notice' } as never);
    expect(w.prisma.leaveRequest.rows.map((r: Row) => r.status)).toEqual(['approved', 'rejected']);
    expect(w.prisma.leaveRequest.rows[1].rejectedReason).toBe('Too short notice');
    expect(w.prisma.task.rows.map((t: Row) => t.status)).toEqual(['done', 'cancelled']);
  });

  it('another manager - not only the one holding the task - may decide it too, on the task page', async () => {
    const w = world();
    await ask(w);
    const t = w.prisma.task.rows[0];
    await w.mgmt.decideRecord(MAX, t.id, 'approve', undefined, DONE_REPORT);
    expect(w.approve).toHaveBeenCalledWith(t.sourceId, MAX);
    expect(w.prisma.task.rows[0].status).toBe('done');
    nothingSent(w);
  });

  it('starting the task leaves the leave pending', async () => {
    const w = world();
    await ask(w);
    const t = w.prisma.task.rows[0];
    await w.mgmt.start(BOSS, t.id);
    expect(w.prisma.task.rows[0].status).toBe('in_progress');
    expect(w.prisma.leaveRequest.rows[0].status).toBe('pending');
    expect(w.prisma.leaveRequest.update).not.toHaveBeenCalled();
  });
});

describe('nobody else decides from the task', () => {
  const untouched = (w: W) => {
    expect(w.approve).not.toHaveBeenCalled();
    expect(w.reject).not.toHaveBeenCalled();
    expect(w.prisma.leaveRequest.update).not.toHaveBeenCalled();
    expect(w.prisma.leaveRequest.rows[0].status).toBe('pending');
    expect(w.prisma.task.update).not.toHaveBeenCalled();
    expect(w.prisma.task.rows[0].status).toBe('pending');
  };

  it('the REQUESTER marking the task done does not approve their own leave - every door refuses', async () => {
    const w = world();
    await ask(w);
    const t = w.prisma.task.rows[0];
    await expect(w.tasks.update(ANNA, t.id, { status: 'done', completion: DONE_REPORT } as never)).rejects.toThrow(NOT_A_LEAVE_APPROVER);
    await expect(w.mgmt.decideRecord(ANNA, t.id, 'approve', undefined, DONE_REPORT)).rejects.toBeInstanceOf(ForbiddenException);
    untouched(w);
  });

  it('a requester who IS a leave approver (a manager) still cannot approve her own leave from its task', async () => {
    const w = world();
    await ask(w, 'cara');
    const t = w.prisma.task.rows[0];
    expect(t).toMatchObject({ assignedToId: 'e-boss', createdById: 'u-cara' });
    await expect(w.tasks.update(CARA, t.id, { status: 'done', completion: DONE_REPORT } as never)).rejects.toThrow('You cannot approve your own request - someone more senior has to');
    await expect(w.mgmt.decideRecord(CARA, t.id, 'approve', undefined, DONE_REPORT)).rejects.toBeInstanceOf(ForbiddenException);
    untouched(w);
  });

  it('somebody who is not a leave approver cannot, even when put on the task', async () => {
    const w = world();
    await ask(w);
    const t = w.prisma.task.rows[0];
    t.assigneeIds = ['e-boss', 'e-sam'];
    await expect(w.tasks.update(SAM, t.id, { status: 'cancelled', reason: 'No' } as never)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.mgmt.decideRecord(SAM, t.id, 'reject', 'No')).rejects.toThrow(NOT_A_LEAVE_APPROVER);
    untouched(w);
  });

  it('what the task page is told: buttons for approvers only, the dates - no reason, no files', async () => {
    const w = world();
    await ask(w);
    const t = w.prisma.task.rows[0];
    const boss = (await w.mgmt.get(BOSS, t.id) as Row).source;
    const anna = (await w.mgmt.get(ANNA, t.id) as Row).source;
    expect(boss).toMatchObject({
      type: 'leave_request', label: 'Leave request', status: 'pending', canDecide: true, decider: 'Boss',
      title: 'Anna - Sick Leave, 3 Dec 2026 - 5 Dec 2026 (3 days)', path: `/leave?request=${t.sourceId}`, filesEntity: null,
    });
    expect(anna).toMatchObject({ canDecide: false, filesEntity: null });
    expect(JSON.stringify(boss)).not.toMatch(/Fever/);
  });

  it('GET /tasks offers Done / Cancelled to the approver only', async () => {
    const w = world();
    await ask(w);
    w.prisma.task.rows[0].assigneeIds = ['e-boss', 'e-sam']; // somebody added to it who cannot approve leave
    const forBoss = (await w.tasks.list(BOSS, {} as never) as Row[])[0];
    const forSam = (await w.tasks.list(SAM, {} as never) as Row[])[0];
    expect(forBoss).toMatchObject({ managedIn: 'leave_request', canEdit: true, allowedStatuses: ['in_progress', 'done', 'cancelled'] });
    expect(forSam).toMatchObject({ managedIn: 'leave_request', canEdit: true, allowedStatuses: ['in_progress'] });
  });
});

describe('deciding elsewhere closes the task', () => {
  it('approve on the Leave page: the task completes, silently, once', async () => {
    const w = world();
    const l = await ask(w);
    await w.leave.approve(l.id, user('u-lead'));
    expect(w.prisma.task.rows[0]).toMatchObject({ status: 'done', doneAt: expect.any(Date) });
    expect(w.prisma.task.update).toHaveBeenCalledTimes(1);
    expect(w.prisma.taskComment.rows.map((c: Row) => c.body)).toEqual(['Lea approved the leave request. This task is completed.']);
    nothingSent(w);
  });

  it('reject in the Approval Center: through the same service, the task cancelled with the reason', async () => {
    const w = world();
    const l = await ask(w);
    await w.ctl.doAction({ user: BOSS } as never, 'leave', l.id, { action: 'reject', note: 'Short-staffed' });
    expect(w.reject).toHaveBeenCalledWith(l.id, BOSS, 'Short-staffed');
    expect(w.prisma.task.rows[0]).toMatchObject({ status: 'cancelled', reason: 'Leave request rejected: Short-staffed' });
  });

  it('the requester withdrawing the leave cancels its task', async () => {
    const w = world();
    const l = await ask(w);
    await w.leave.cancel(l.id, 'e-anna', 'u-anna');
    expect(w.prisma.task.rows[0]).toMatchObject({ status: 'cancelled', reason: 'Leave request withdrawn by the requester' });
    expect(w.prisma.taskComment.rows.map((c: Row) => c.body)).toEqual(['Anna withdrew the leave request. This task is cancelled.']);
    nothingSent(w);
  });

  it('a decided leave is not decided again from its task, nor its task reopened', async () => {
    const w = world();
    const l = await ask(w);
    await w.leave.approve(l.id, BOSS);
    const t = w.prisma.task.rows[0];
    w.prisma.task.update.mockClear();
    await expect(w.tasks.update(BOSS, t.id, { status: 'cancelled', reason: 'Changed my mind' } as never))
      .rejects.toThrow('This leave request was already decided or withdrawn; its task follows the leave.');
    await expect(w.tasks.update(BOSS, t.id, { status: 'in_progress' } as never)).rejects.toBeInstanceOf(BadRequestException);
    expect(w.prisma.leaveRequest.update).toHaveBeenCalledTimes(1);
    expect(w.prisma.task.update).not.toHaveBeenCalled();
  });

  it('a task out of line with an already-decided leave is only brought into line the same way', async () => {
    const w = world();
    const l = await ask(w);
    await w.leave.reject(l.id, BOSS, 'No');
    const t = w.prisma.task.rows[0];
    t.status = 'in_progress';
    await expect(w.linked.beforeTaskStatus({ ...t }, 'done', BOSS)).rejects.toBeInstanceOf(BadRequestException);
    await expect(w.linked.beforeTaskStatus({ ...t }, 'cancelled', BOSS)).resolves.toMatchObject({ status: 'cancelled' });
    expect(w.prisma.leaveRequest.update).toHaveBeenCalledTimes(1);
  });
});

describe('nothing else changes', () => {
  it('approval-request tasks keep their own owner; leave tasks are their own kind', () => {
    expect(managedIn({ tag: 'approval_request', sourceType: 'approval_request' })).toBe('approval_request');
    const T = { status: 'pending', tag: LEAVE_TASK_TAG, sourceType: LEAVE_TASK_SOURCE, sourceId: 'l1' };
    expect(managedIn(T)).toBe('leave_request');
    expect(allowedStatuses(T)).toEqual(['in_progress']);
    expect(allowedStatuses(T, { mayDecide: true })).toEqual(['in_progress', 'done', 'cancelled']);
    expect(allowedStatuses({ ...T, status: 'cancelled' }, { mayDecide: true })).toEqual([]);
    expect(statusChangeRefusal(T, 'done')).toBeNull();
    expect(fieldRefusal({ role: 'admin' } as never, T, { tag: 'general' })).toContain('cannot be changed here');
    expect(fieldRefusal({ role: 'admin' } as never, { status: 'pending', tag: 'call' }, { tag: LEAVE_TASK_TAG })).toContain('cannot be changed here');
  });

  it('only a new leave opens one: nothing else calls openLeaveTask', () => {
    const SRC = join(__dirname, '..', '..', 'src');
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => {
      const p = join(d, f);
      return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : [];
    });
    const callers = walk(SRC).flatMap((p) => {
      const n = (readFileSync(p, 'utf8').match(/\.openLeaveTask\(/g) ?? []).length;
      return n ? [`${p.slice(SRC.length + 1).split('\\').join('/')}:${n}`] : [];
    });
    expect(callers).toEqual(['leave/leave.service.ts:1']);
  });

  it('old leave is not backfilled at start-up', () => {
    const boot = readFileSync(join(__dirname, '..', '..', 'src', 'prisma', 'prisma.service.ts'), 'utf8');
    expect(boot).not.toMatch(/leave_request/);
    expect(boot).not.toMatch(/INSERT INTO "tasks"[^;]*leave/i);
  });

  it('the Leave service still works with no task link at all (older callers)', async () => {
    const w = world();
    const bare = new LeaveService(w.prisma as never);
    const l = await bare.create('e-anna', ASK) as Row;
    await bare.approve(l.id, BOSS);
    expect(w.prisma.task.create).not.toHaveBeenCalled();
    expect(w.prisma.leaveRequest.rows[0].status).toBe('approved');
  });
});

describe('the pages', () => {
  const page = (p: string) => readFileSync(join(__dirname, '../../../web/src/pages', p), 'utf8');

  it('the Leave page opens one leave from the task link, and links to the task', () => {
    const src = page('LeavePage.tsx');
    expect(src).toContain("const onlyRequest = params.get('request');");
    expect(src).toContain('to={`/management/tasks/${task.id}`}');
    expect(src).toContain('<LeaveTaskLink task={r.linkedTask} />');
  });

  it('the Tasks page links a leave task back to its leave', () => {
    const src = page('TasksPage.tsx');
    expect(src).toContain("statusMenu?.task.managedIn === 'leave_request'");
    expect(src).toContain('const leaveRequestPath = (id: string) => `/leave?request=${id}`;');
  });
});
