import 'reflect-metadata';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ApprovalsController } from '../../src/approvals/approvals.controller';
import { ApprovalRequestService } from '../../src/approvals/approval-request.service';
import { ApprovalTaskLinkService } from '../../src/approvals/approval-task-link.service';
import { LinkedTaskService } from '../../src/task-link/linked-task.service';
import { ManagementService } from '../../src/management/management.service';
import { TaskService } from '../../src/task/task.service';
import {
  APPROVAL_TASK_SOURCE, APPROVAL_TASK_TAG, decisionForTaskStatus, taskDescriptionFor, taskStatusForDecision, taskTitleFor,
} from '../../src/approvals/approval-task-link.rules';
import { canDecideRequest } from '../../src/approvals/approval-request.rules';
import { closeTaskData, orderedEmployeeIds, sourceOf } from '../../src/task-link/task-link.rules';
import { allowedStatuses, fieldRefusal, managedIn, statusChangeRefusal } from '../../src/task/task-edit.rules';
import { DECIDE_WITH_REPORT } from '../../src/task/task-completion.rules';

/** A completion report: a request's Done carries one (owner, 2026-12-25; src/task/task-completion.rules.ts). */
const DONE_REPORT = { whatHappened: 'Read the request and its papers', result: 'Decided as the request asked' };

/**
 * A general approval request opens a linked Management task, and the two decide together
 * (owner, 2026-11-30).
 *
 * What the owner asked: "connect this page to management task: every time someone requests approval
 * it needs to be copied to management task, and if we update there it will also update or show
 * here." Then: "if our staff tag management it should show also in management task." Decisions:
 * only the general requests made with "New Approval Request"; two-way; the task is the APPROVER's;
 * task done = request Approved, task rejected/cancelled = request Rejected; deciding in the Approval
 * Center closes the task; only the approver can decide, on either page.
 *
 * What was wrong: a request lived only in the Approval Center. Nothing of it reached the Management
 * task board, "My tasks" or the team workload, and the decision logic sat inside the controller, so
 * a second door to it would have been a second, different decision.
 *
 * What this proves:
 *   - a new request opens exactly one task: "Approval: <title>", held by the approver's STAFF record,
 *     with the tagged people on it (those with a staff record), "assigned by" the requester;
 *   - an approver with no staff record gets no task, and the request still saves;
 *   - opening the task tells nobody anything the request did not already tell them;
 *   - the approver approving / rejecting from the task decides the request through the request's
 *     own service: the same messages, the same audit, and the task closes - one write per side;
 *   - the requester, a tagged person on the task, and a manager who is not the approver CANNOT
 *     decide from the task - by any of the task's doors - and nothing is written when they try;
 *   - deciding in the Approval Center closes the task, silently and once;
 *   - leave, PR, document, expense and agency approvals open no task.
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

function table(prefix: string, rows: Row[], defaults: Row = {}, unique: string[][] = [], include?: (r: Row, inc: Row) => Row) {
  let n = 0;
  const out = (r: Row, inc?: Row) => (inc && include ? include({ ...r }, inc) : { ...r });
  return {
    rows,
    findUnique: jest.fn(async (a: Row) => { const r = rows.find((x) => matches(x, a.where)); return r ? out(r, a.include) : null; }),
    findFirst: jest.fn(async (a: Row) => { const r = rows.find((x) => matches(x, a?.where)); return r ? out(r, a?.include) : null; }),
    findMany: jest.fn(async (a?: Row) => rows.filter((x) => matches(x, a?.where)).map((r) => out(r, a?.include))),
    count: jest.fn(async (a?: Row) => rows.filter((x) => matches(x, a?.where)).length),
    create: jest.fn(async (a: Row) => {
      for (const cols of unique) {
        if (cols.every((c) => a.data[c] != null) && rows.some((x) => cols.every((c) => x[c] === a.data[c]))) {
          throw Object.assign(new Error(`Unique constraint failed on ${cols.join(',')}`), { code: 'P2002' });
        }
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
  { id: 'u-anna', name: 'Anna', role: 'closer', isActive: true }, // the requester
  { id: 'u-boss', name: 'Boss', role: 'closer', isActive: true }, // the approver - not Management
  { id: 'u-cat', name: 'Cat', role: 'sales', isActive: true },    // tagged, has a staff record
  { id: 'u-dan', name: 'Dan', role: 'sales', isActive: true },    // tagged, no staff record
  { id: 'u-max', name: 'Max', role: 'manager', isActive: true },  // Management, not on the request
  { id: 'u-ivy', name: 'Ivy', role: 'admin', isActive: true },    // an approver with no staff record
];
const EMPS: Row[] = [
  { id: 'e-anna', name: 'Anna', userId: 'u-anna', isActive: true },
  { id: 'e-boss', name: 'Boss', userId: 'u-boss', isActive: true },
  { id: 'e-cat', name: 'Cat', userId: 'u-cat', isActive: true },
  { id: 'e-max', name: 'Max', userId: 'u-max', isActive: true },
];

const user = (id: string, role: string) => ({ id, name: USERS.find((u) => u.id === id)!.name, role, activeRole: role, additionalRoles: [] }) as never;
const ANNA = user('u-anna', 'closer');
const BOSS = user('u-boss', 'closer');
const CAT = user('u-cat', 'sales');
const MAX = user('u-max', 'manager');
const req = (u: unknown) => ({ user: u }) as never;

function world(seed: { requests?: Row[]; tasks?: Row[] } = {}) {
  const prisma: Row = {
    user: table('u', USERS.map((u) => ({ ...u }))),
    employee: table('e', EMPS.map((e) => ({ ...e }))),
    // Team.leaderId, read by the shared sight that scopes GET /tasks (2026-12-10); nobody leads one here
    team: table('team', []),
    approvalRequest: table('r', seed.requests ?? [], { status: 'pending', ccUserIds: [], decisionNote: null, decidedAt: null, attachments: [], category: null, detail: null }),
    task: table('t', seed.tasks ?? [], {
      status: 'pending', assigneeIds: [], startedAt: null, report: null, checklist: [], doneAt: null, dueDate: null,
      agencyId: null, workflowInstanceId: null, workflowStep: null, rejectReason: null, helpRequestId: null,
      sourceType: null, sourceId: null, createdById: null, tag: null,
    }, [['sourceType', 'sourceId']], (r, inc) => ({
      ...r,
      ...(inc.assignedTo ? { assignedTo: EMPS.find((e) => e.id === r.assignedToId) ?? null } : {}),
      ...(inc.agency ? { agency: null } : {}),
    })),
    taskComment: table('c', []),
    leaveRequest: table('l', []),
    department: { findFirst: jest.fn(async () => null) },
  };
  const notif = { createInApp: jest.fn(async () => null), createInAppFor: jest.fn(async () => null) };
  const messaging = { notifyEmployee: jest.fn(async () => null), notifyEmployeeFor: jest.fn(async () => null) };
  const audit = { log: jest.fn(async () => null) };
  const gate = { isOn: jest.fn(async () => true), channelOn: jest.fn(async () => true) };

  const linked = new LinkedTaskService(prisma as never);
  const link = new ApprovalTaskLinkService(prisma as never, linked);
  const requests = new ApprovalRequestService(prisma as never, messaging as never, notif as never, audit as never, link, linked);
  requests.onModuleInit(); // what Nest does at start-up: the request registers its rule with the task side
  const leave = { approve: jest.fn(async () => ({ id: 'l1', status: 'approved' })), reject: jest.fn() };
  const ctl = new ApprovalsController(prisma as never, messaging as never, notif as never, {} as never, {} as never,
    leave as never, {} as never, {} as never, requests);
  const mgmt = new ManagementService(prisma as never, notif as never, {} as never, undefined, linked);
  const tasks = new TaskService(prisma as never, { get: () => undefined } as never, { advanceOnTaskDone: jest.fn() } as never,
    audit as never, messaging as never, notif as never, gate as never, undefined, linked);
  return { prisma, notif, messaging, audit, linked, link, requests, ctl, mgmt, tasks, leave };
}

const ASK = { title: 'Budget for the fair', detail: 'Booth + printing, 45,000 THB', category: 'budget', approverId: 'u-boss', ccUserIds: ['u-cat', 'u-dan'] };

/** Make a request through the Approval Center, as the dialog does. */
async function ask(w: ReturnType<typeof world>, over: Row = {}) {
  return w.ctl.createRequest(req(ANNA), { ...ASK, ...over }) as Promise<Row>;
}

/** Everything sent, by key and person. */
function sent(w: ReturnType<typeof world>) {
  return (w.notif.createInAppFor.mock.calls as unknown[][]).map((c) => `${c[0]}:${c[1]}`);
}

describe('the rules', () => {
  it('task -> request: done approves, cancelled rejects, anything else decides nothing', () => {
    expect(decisionForTaskStatus('done')).toBe('approve');
    expect(decisionForTaskStatus('cancelled')).toBe('reject');
    for (const s of ['pending', 'in_progress', 'waiting', 'submitted', 'overdue']) expect(decisionForTaskStatus(s)).toBeNull();
  });

  it('request -> task: approved completes, rejected cancels, pending moves nothing', () => {
    expect(taskStatusForDecision('approved')).toBe('done');
    expect(taskStatusForDecision('rejected')).toBe('cancelled');
    expect(taskStatusForDecision('pending')).toBeNull();
  });

  it('only the approver decides - not the requester, not somebody tagged', () => {
    const r = { requesterId: 'u-anna', approverId: 'u-boss', ccUserIds: ['u-cat'] };
    expect(canDecideRequest('u-boss', r)).toBe(true);
    expect(canDecideRequest('u-anna', r)).toBe(false);
    expect(canDecideRequest('u-cat', r)).toBe(false);
    expect(canDecideRequest('', r)).toBe(false);
  });

  it('title and description', () => {
    expect(taskTitleFor({ title: 'Budget' })).toBe('Approval: Budget');
    const d = taskDescriptionFor({ id: 'r1', detail: 'Booth', category: 'policy_exception' }, { requester: 'Anna', tagged: ['Cat'] }, 'https://x');
    expect(d).toBe('Booth\n\nRequested by Anna.\nCategory: policy exception\nTagged: Cat\nOpen the request: https://x/approvals?request=r1');
  });

  it('the generic helpers: staff ids in login order, one each; a source pair; closing data', () => {
    expect(orderedEmployeeIds(['u-b', 'u-x', 'u-a', 'u-b'], [{ id: 'e-a', userId: 'u-a' }, { id: 'e-b', userId: 'u-b' }])).toEqual(['e-b', 'e-a']);
    expect(sourceOf({ sourceType: 'approval_request', sourceId: 'r1' })).toEqual({ type: 'approval_request', id: 'r1' });
    expect(sourceOf({ sourceType: 'approval_request', sourceId: null })).toBeNull();
    expect(closeTaskData('done', { status: 'pending' })).toMatchObject({ status: 'done', doneAt: expect.any(Date) });
    expect(closeTaskData('cancelled', { status: 'done' }, 'No budget')).toEqual({ status: 'cancelled', doneAt: null, reason: 'No budget' });
  });
});

describe('a new approval request opens one linked task', () => {
  it('held by the approver, with the tagged staff on it, assigned by the requester, on the Management board', async () => {
    const w = world();
    const r = await ask(w);
    expect(w.prisma.task.create).toHaveBeenCalledTimes(1);
    const [t] = w.prisma.task.rows;
    expect(t).toMatchObject({
      title: 'Approval: Budget for the fair', status: 'pending', priority: 'medium',
      tag: APPROVAL_TASK_TAG, sourceType: APPROVAL_TASK_SOURCE, sourceId: r.id,
      // the approver is a LOGIN; the task holds their STAFF record
      assignedToId: 'e-boss',
      // Cat is on it; Dan was tagged too but has no staff record, so cannot hold a task
      assigneeIds: ['e-boss', 'e-cat'],
      createdById: 'u-anna',
    });
    expect(t.description).toContain('Booth + printing, 45,000 THB');
    expect(t.description).toContain('Requested by Anna.');
    expect(t.description).toContain('Tagged: Cat, Dan');
    expect(t.description).toContain(`/approvals?request=${r.id}`);
    // the requester is NOT on it - they asked; they do not do it
    expect(t.assigneeIds).not.toContain('e-anna');
  });

  it('shows on the Management list, on the approver\'s and the tagged person\'s My tasks - not the requester\'s', async () => {
    const w = world();
    await ask(w);
    const [t] = w.prisma.task.rows;
    expect((await w.mgmt.list(MAX)).map((x: Row) => x.id)).toEqual([t.id]);
    expect((await w.mgmt.myTasks(BOSS)).map((x: Row) => x.id)).toEqual([t.id]);
    expect((await w.mgmt.myTasks(CAT)).map((x: Row) => x.id)).toEqual([t.id]);
    expect(await w.mgmt.myTasks(ANNA)).toEqual([]);
  });

  it('tells nobody anything twice: no "task assigned" on top of the request\'s own messages', async () => {
    const w = world();
    await ask(w);
    expect(sent(w).sort()).toEqual(['approval_requested:u-boss', 'approval_tagged:u-cat', 'approval_tagged:u-dan']);
    expect(w.prisma.taskComment.create).not.toHaveBeenCalled();
  });

  it('is idempotent - a second open hands back the same task', async () => {
    const w = world();
    const r = await ask(w);
    const again = await w.link.openTaskFor(w.prisma.approvalRequest.rows[0]);
    expect(again!.id).toBe(w.prisma.task.rows[0].id);
    expect(w.prisma.task.rows).toHaveLength(1);
    expect((await w.link.taskOf(r.id))!.id).toBe(again!.id);
  });

  it('an approver with no staff record gets no task - and the request still saves and is still sent', async () => {
    const w = world();
    const r = await ask(w, { approverId: 'u-ivy' });
    expect(r.id).toBeTruthy();
    expect(w.prisma.task.create).not.toHaveBeenCalled();
    expect(sent(w)).toContain('approval_requested:u-ivy');
  });
});

describe('the approver decides from the task', () => {
  it('approve: the request is approved through its own service, the task completes, one write each side', async () => {
    const w = world();
    const r = await ask(w);
    const t = w.prisma.task.rows[0];
    w.notif.createInAppFor.mockClear();
    const out = await w.mgmt.decideRecord(BOSS, t.id, 'approve', undefined, DONE_REPORT) as Row;

    expect(w.prisma.approvalRequest.rows[0]).toMatchObject({ status: 'approved', decidedAt: expect.any(Date) });
    expect(out).toMatchObject({ id: t.id, status: 'done', doneAt: expect.any(Date) });
    // no loop: the request once
    expect(w.prisma.approvalRequest.update).toHaveBeenCalledTimes(1);
    // the task once for the decision, then once for its completion report - nothing else in that write
    expect(w.prisma.task.update).toHaveBeenCalledTimes(2);
    expect(w.prisma.task.update.mock.calls[1][0].data).toEqual({ report: expect.objectContaining({ completion: expect.objectContaining(DONE_REPORT) }) });
    // exactly what a decision in the Center sends: the requester and everybody tagged, once each
    expect(sent(w).sort()).toEqual(['approval_request_decided:u-anna', 'approval_request_decided:u-cat', 'approval_request_decided:u-dan']);
    expect(w.audit.log).toHaveBeenCalledWith('u-boss', 'update', 'approval_request', r.id, { status: 'approved', via: 'management_task' });
    // the task's thread says why it closed
    expect(w.prisma.taskComment.rows.map((c: Row) => c.body)).toEqual(['Boss approved the request. This task is completed.']);
  });

  it('reject with a reason: the request is rejected with that note, the task is cancelled saying why', async () => {
    const w = world();
    await ask(w);
    const t = w.prisma.task.rows[0];
    await w.mgmt.decideRecord(BOSS, t.id, 'reject', 'Over budget');
    expect(w.prisma.approvalRequest.rows[0]).toMatchObject({ status: 'rejected', decisionNote: 'Over budget' });
    expect(w.prisma.task.rows[0]).toMatchObject({ status: 'cancelled', reason: 'Approval request rejected: Over budget' });
  });

  it('the generic task route works the same: PATCH status done approves, cancelled rejects', async () => {
    const w = world();
    await ask(w);
    await ask(w, { title: 'Second' });
    const [a, b] = w.prisma.task.rows;
    await w.tasks.update(BOSS, a.id, { status: 'done', completion: DONE_REPORT } as never);
    await w.tasks.update(BOSS, b.id, { status: 'cancelled', reason: 'Not this quarter' } as never);
    expect(w.prisma.approvalRequest.rows.map((r: Row) => r.status)).toEqual(['approved', 'rejected']);
    expect(w.prisma.approvalRequest.rows[1].decisionNote).toBe('Not this quarter');
    expect(w.prisma.task.rows.map((t: Row) => t.status)).toEqual(['done', 'cancelled']);
  });

  it('Management\'s own Approve carries no report, so even the approver decides on the task page, with one', async () => {
    const w = world();
    await ask(w, { approverId: 'u-max', ccUserIds: [] });
    const t = w.prisma.task.rows[0];
    expect(t.assignedToId).toBe('e-max');
    // a request's Done carries its completion report (owner, 2026-12-25)
    await expect(w.mgmt.approve(MAX, t.id)).rejects.toThrow(DECIDE_WITH_REPORT);
    expect(w.prisma.approvalRequest.rows[0].status).toBe('pending');
    await w.mgmt.decideRecord(MAX, t.id, 'approve', undefined, DONE_REPORT);
    expect(w.prisma.approvalRequest.rows[0].status).toBe('approved');
    expect(w.prisma.task.rows[0].report.completion).toMatchObject({ ...DONE_REPORT, byUserId: 'u-max' });
    expect(w.prisma.task.rows[0].status).toBe('done');
    // and it is the request's message, not the task's "approved and closed"
    expect(sent(w)).not.toContain('management_task_flow:u-max');
  });

  it('starting the task or marking it waiting leaves the request pending', async () => {
    const w = world();
    await ask(w);
    const t = w.prisma.task.rows[0];
    await w.mgmt.start(BOSS, t.id);
    await w.mgmt.setWaiting(CAT, t.id, 'Need the quote');
    expect(w.prisma.task.rows[0].status).toBe('waiting');
    expect(w.prisma.approvalRequest.rows[0].status).toBe('pending');
    expect(w.prisma.approvalRequest.update).not.toHaveBeenCalled();
  });
});

describe('nobody else decides from the task', () => {
  async function opened() {
    const w = world();
    await ask(w);
    w.notif.createInAppFor.mockClear();
    w.prisma.task.update.mockClear();
    return { w, t: w.prisma.task.rows[0] };
  }
  const untouched = (w: ReturnType<typeof world>) => {
    expect(w.prisma.approvalRequest.rows[0].status).toBe('pending');
    expect(w.prisma.approvalRequest.update).not.toHaveBeenCalled();
    expect(w.prisma.task.rows[0].status).toBe('pending');
    expect(w.prisma.task.update).not.toHaveBeenCalled();
    expect(sent(w)).toEqual([]);
  };

  it('the REQUESTER marking the task done does not approve their own request - every door refuses', async () => {
    const { w, t } = await opened();
    await expect(w.tasks.update(ANNA, t.id, { status: 'done', completion: DONE_REPORT } as never)).rejects.toThrow('Only the approver of this request can approve or reject it');
    await expect(w.mgmt.decideRecord(ANNA, t.id, 'approve', undefined, DONE_REPORT)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.mgmt.approve(ANNA, t.id)).rejects.toThrow(DECIDE_WITH_REPORT);
    untouched(w);
  });

  it('somebody TAGGED, though on the task, cannot approve or reject it', async () => {
    const { w, t } = await opened();
    await expect(w.mgmt.decideRecord(CAT, t.id, 'approve', undefined, DONE_REPORT)).rejects.toThrow('Only the approver');
    await expect(w.mgmt.reject(CAT, t.id, 'No')).rejects.toThrow('Only the approver');
    await expect(w.tasks.update(CAT, t.id, { status: 'cancelled', reason: 'No' } as never)).rejects.toBeInstanceOf(ForbiddenException);
    untouched(w);
  });

  it('a MANAGER who is not the approver cannot either - Management\'s Approve is refused on this task', async () => {
    const { w, t } = await opened();
    await expect(w.mgmt.approve(MAX, t.id)).rejects.toThrow(DECIDE_WITH_REPORT);
    await expect(w.mgmt.decideRecord(MAX, t.id, 'approve', undefined, DONE_REPORT)).rejects.toThrow('Only the approver');
    await expect(w.tasks.update(MAX, t.id, { status: 'done', completion: DONE_REPORT } as never)).rejects.toThrow('Only the approver');
    untouched(w);
  });

  it('what the task page is told: only the approver gets the buttons; the files only for people on the request', async () => {
    const { w, t } = await opened();
    const boss = (await w.mgmt.get(BOSS, t.id) as Row).source;
    const cat = (await w.mgmt.get(CAT, t.id) as Row).source;
    const max = (await w.mgmt.get(MAX, t.id) as Row).source;
    expect(boss).toMatchObject({ type: 'approval_request', status: 'pending', canDecide: true, decider: 'Boss', path: `/approvals?request=${t.sourceId}`, filesEntity: 'approval_request' });
    expect(cat).toMatchObject({ canDecide: false, filesEntity: 'approval_request' });
    expect(max).toMatchObject({ canDecide: false, filesEntity: null });
  });
});

describe('deciding in the Approval Center closes the task', () => {
  it('approve in the Center: the task completes, silently, once', async () => {
    const w = world();
    const r = await ask(w);
    w.notif.createInAppFor.mockClear();
    await w.ctl.doAction(req(BOSS), 'request', r.id, { action: 'approve' });
    expect(w.prisma.task.rows[0]).toMatchObject({ status: 'done', doneAt: expect.any(Date) });
    expect(w.prisma.task.update).toHaveBeenCalledTimes(1);
    expect(w.prisma.approvalRequest.update).toHaveBeenCalledTimes(1);
    // only the decision's own messages - nothing from the task
    expect(sent(w).every((s) => s.startsWith('approval_request_decided:'))).toBe(true);
    expect(w.audit.log).toHaveBeenCalledWith('u-boss', 'update', 'approval_request', r.id, { status: 'approved', via: 'approval_center' });
  });

  it('reject in the Center: the task is cancelled with the reason', async () => {
    const w = world();
    const r = await ask(w);
    await w.ctl.doAction(req(BOSS), 'request', r.id, { action: 'reject', note: 'No budget' });
    expect(w.prisma.task.rows[0]).toMatchObject({ status: 'cancelled', reason: 'Approval request rejected: No budget' });
  });

  it('a decided request is not decided again, and its task cannot be closed the other way', async () => {
    const w = world();
    const r = await ask(w);
    await w.ctl.doAction(req(BOSS), 'request', r.id, { action: 'approve' });
    await expect(w.ctl.doAction(req(BOSS), 'request', r.id, { action: 'reject' })).rejects.toBeInstanceOf(BadRequestException);
    const t = w.prisma.task.rows[0];
    await expect(w.tasks.update(BOSS, t.id, { status: 'cancelled', reason: 'Changed my mind' } as never))
      .rejects.toThrow('This approval request was already decided; its task follows the decision.');
    expect(w.prisma.approvalRequest.update).toHaveBeenCalledTimes(1);
  });

  it('the task of a decided request is not reopened from the Tasks page (#466 rules)', async () => {
    const w = world();
    const r = await ask(w);
    await w.ctl.doAction(req(BOSS), 'request', r.id, { action: 'approve' });
    const t = w.prisma.task.rows[0];
    w.notif.createInAppFor.mockClear();
    w.prisma.task.update.mockClear();
    await expect(w.tasks.update(BOSS, t.id, { status: 'in_progress' } as never)).rejects.toBeInstanceOf(BadRequestException);
    expect(w.prisma.task.rows[0].status).toBe('done');
    expect(w.prisma.task.update).not.toHaveBeenCalled();
    expect(w.prisma.approvalRequest.update).toHaveBeenCalledTimes(1);
    expect(sent(w)).toEqual([]);
  });

  it('the generic link still only brings a task back into line when the request was decided the same way', async () => {
    const w = world();
    const r = await ask(w);
    await w.ctl.doAction(req(BOSS), 'request', r.id, { action: 'approve' });
    const t = w.prisma.task.rows[0];
    t.status = 'in_progress'; // e.g. reopened before this rule existed
    const out = await w.linked.beforeTaskStatus({ ...t }, 'done', BOSS);
    expect(out).toMatchObject({ id: t.id, status: 'done' });
    expect(w.prisma.approvalRequest.update).toHaveBeenCalledTimes(1);
  });

  it('the Center lists show the linked task', async () => {
    const w = world();
    const r = await ask(w);
    const t = w.prisma.task.rows[0];
    const queue = await w.ctl.queue(req(BOSS), 'request') as Row;
    expect(queue.items[0].linkedTask).toEqual({ id: t.id, title: t.title, status: 'pending' });
    const mine = await w.ctl.myRequests(req(ANNA)) as Row[];
    expect(mine[0].linkedTask).toEqual({ id: t.id, title: t.title, status: 'pending' });
    const one = await w.ctl.requestDetail(req(BOSS), r.id) as Row;
    expect(one).toMatchObject({ mine: 'approver', canDecide: true, linkedTask: { id: t.id } });
    await expect(w.ctl.requestDetail(req(MAX), r.id)).rejects.toThrow('Request not found');
  });
});

describe('only general requests open a task', () => {
  it('deciding a leave in the Center opens no task', async () => {
    const w = world();
    await w.ctl.doAction(req(user('u-ivy', 'admin')), 'leave', 'l1', { action: 'approve' });
    expect(w.leave.approve).toHaveBeenCalled();
    expect(w.prisma.task.create).not.toHaveBeenCalled();
  });

  it('nothing but the general request opens one: create, and the "Create task" button', () => {
    const SRC = join(__dirname, '..', '..', 'src');
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => {
      const p = join(d, f);
      return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : [];
    });
    const callers = walk(SRC).flatMap((p) => {
      const n = (readFileSync(p, 'utf8').match(/\.openTaskFor\(/g) ?? []).length;
      return n ? [`${p.slice(SRC.length + 1).split('\\').join('/')}:${n}`] : [];
    });
    expect(callers).toEqual(['approvals/approval-request.service.ts:2']);
  });
});

describe('requests made before this', () => {
  const OLD = { id: 'old', title: 'Old one', requesterId: 'u-anna', approverId: 'u-boss', ccUserIds: ['u-cat'], status: 'pending' };

  it('are not backfilled at start-up', () => {
    const boot = readFileSync(join(__dirname, '..', '..', 'src', 'prisma', 'prisma.service.ts'), 'utf8');
    expect(boot).toContain('ADD COLUMN IF NOT EXISTS "source_type"');
    expect(boot).toContain('CREATE UNIQUE INDEX IF NOT EXISTS "tasks_source_type_source_id_key" ON "tasks"("source_type", "source_id")');
    expect(boot).not.toMatch(/UPDATE "tasks" SET "source_/);
  });

  it('"Create task": the requester or the approver, pending only, twice is still one task', async () => {
    const w = world({ requests: [{ ...OLD }, { ...OLD, id: 'done', status: 'approved' }] });
    await expect(w.requests.createTaskFor({ id: 'u-cat' }, 'old')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.requests.createTaskFor({ id: 'u-max' }, 'old')).rejects.toThrow('Request not found');
    await expect(w.requests.createTaskFor({ id: 'u-anna' }, 'done')).rejects.toBeInstanceOf(BadRequestException);
    const a = await w.requests.createTaskFor({ id: 'u-anna' }, 'old');
    const b = await w.requests.createTaskFor({ id: 'u-boss' }, 'old');
    expect(a.id).toBe(b.id);
    expect(w.prisma.task.rows).toHaveLength(1);
    expect(w.prisma.task.rows[0]).toMatchObject({ assignedToId: 'e-boss', assigneeIds: ['e-boss', 'e-cat'] });
  });
});

describe('the Tasks page (#466 rules) knows approval tasks belong to their request', () => {
  const T = { status: 'pending', tag: APPROVAL_TASK_TAG, sourceType: APPROVAL_TASK_SOURCE, sourceId: 'r1' };

  it('managedIn says approval_request; only the approver is offered Done / Cancelled; a decided one is not reopened', () => {
    expect(managedIn(T)).toBe('approval_request');
    expect(allowedStatuses(T)).toEqual(['in_progress']);
    expect(allowedStatuses(T, { mayDecide: true })).toEqual(['in_progress', 'done', 'cancelled']);
    expect(allowedStatuses({ ...T, status: 'done' }, { mayDecide: true })).toEqual([]);
    expect(allowedStatuses({ ...T, status: 'cancelled' }, { mayDecide: true })).toEqual([]);
    expect(statusChangeRefusal({ ...T, status: 'done' }, 'pending')).toBe('This approval request was already decided; its task follows the decision.');
    // the server lets the move through to the request's own rule, which decides WHO
    expect(statusChangeRefusal(T, 'done')).toBeNull();
  });

  it('its type cannot be changed into or out of the approval flow', () => {
    expect(fieldRefusal({ role: 'admin' } as never, T, { tag: 'general' })).toContain('cannot be changed here');
    expect(fieldRefusal({ role: 'admin' } as never, { status: 'pending', tag: 'call' }, { tag: APPROVAL_TASK_TAG })).toContain('cannot be changed here');
  });

  it('GET /tasks gives each person their own answer', async () => {
    const w = world();
    await ask(w);
    const forBoss = (await w.tasks.list(BOSS, {} as never) as Row[])[0];
    const forCat = (await w.tasks.list(CAT, {} as never) as Row[])[0];
    expect(forBoss).toMatchObject({ managedIn: 'approval_request', canEdit: true, allowedStatuses: ['in_progress', 'done', 'cancelled'] });
    expect(forCat).toMatchObject({ managedIn: 'approval_request', canEdit: true, allowedStatuses: ['in_progress'] });
  });
});

describe('the generic link fails closed', () => {
  it('a task belonging to a kind of record nobody registered cannot be closed from the task side', async () => {
    const linked = new LinkedTaskService({} as never);
    const t = { id: 't1', status: 'pending', sourceType: 'something_new', sourceId: 'x' };
    await expect(linked.beforeTaskStatus(t, 'done', { id: 'u' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(linked.beforeTaskStatus(t, 'in_progress', { id: 'u' })).resolves.toBeNull();
    await expect(linked.beforeTaskStatus({ id: 't2', status: 'pending' }, 'done', { id: 'u' })).resolves.toBeNull();
  });
});

describe('the pages', () => {
  const page = (p: string) => readFileSync(join(__dirname, '../../../web/src/pages', p), 'utf8');

  it('the task page decides through the task route, and links back to the request', () => {
    const src = page('management/TaskDetailPage.tsx');
    // approving carries the completion report (owner, 2026-12-25)
    expect(src).toContain("await act('decide', { action, note: decisionNote, completion }");
    expect(src).toContain('<Link component={RouterLink} to={t.source.path}');
    expect(src).toContain('Only the approver can approve or reject this request.');
  });

  it('the Center opens one request from its link and shows the task both ways', () => {
    const src = page('ApprovalCenterPage.tsx');
    expect(src).toContain("const requestParam = params.get('request');");
    expect(src).toContain('api.get<RequestDetail>(`/approvals/requests/${id}`)');
    expect(src).toContain('<Link component={RouterLink} to={`/management/tasks/${task.id}`}');
    expect(src).toContain('api.post(`/approvals/requests/${requestId}/task`)');
  });
});
