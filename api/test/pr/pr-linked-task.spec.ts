import 'reflect-metadata';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PrService } from '../../src/pr/pr.service';
import { PrTaskLinkService } from '../../src/pr/pr-task-link.service';
import { LinkedTaskService } from '../../src/task-link/linked-task.service';
import { ManagementService } from '../../src/management/management.service';
import { TaskService } from '../../src/task/task.service';
import { ApprovalsController } from '../../src/approvals/approvals.controller';
import {
  PR_TASK_SOURCE, PR_TASK_TAG, actorAt, canDecidePrFromTask, handOver, prDecisionForTaskStatus, prTaskStep, sourceStatusFor,
} from '../../src/pr/pr-task-link.rules';
import { APPROVAL_TASK_SOURCE, APPROVAL_TASK_TAG } from '../../src/approvals/approval-task-link.rules';
import { allowedStatuses, fieldRefusal, managedIn, statusChangeRefusal } from '../../src/task/task-edit.rules';

/** A completion report: a request's Done carries one (owner, 2026-12-25; src/task/task-completion.rules.ts). */
const DONE_REPORT = { whatHappened: 'Read the request and its papers', result: 'Decided as the request asked' };

/**
 * A purchase request (PR Tracking) opens a linked Management task that follows the PR's step
 * (owner, 2026-11-30).
 *
 * What the owner asked (for Approvals, then for PR Tracking): "connect this page to management task:
 * every time someone requests approval it needs to be copied to management task, and if we update
 * there it will also update or show here." Decisions carried over from Approvals: every NEW PR opens
 * ONE task; it is held by whoever acts at the PR's current step; deciding from the task goes through
 * the PR's own service; the person who raised it cannot approve it from its task; no backfill.
 *
 * What was wrong: a PR lived only on the PR Tracking page. Nothing of it reached the Management
 * board, "My tasks" or the team workload, so a PR waiting on an approver was invisible there.
 *
 * What this proves:
 *   - a new PR opens exactly one task, held by the requester while it is a draft ("assigned by" the
 *     requester), on the Management board; nobody is notified by the task;
 *   - submitting hands the task to the named approver; submitted -> waiting_approval moves nothing;
 *   - an approver deciding from the task runs PrService.changeStatus: the PR's activity row, its own
 *     notification (once), its audit line, and the task closes - one write per side, no loop;
 *   - the requester (even a manager raising their own PR), a salesperson and a draft are refused,
 *     with nothing written; a reject without a reason is refused by the PR's own rule;
 *   - deciding on the PR page or in the Approval Center closes the task; later purchasing stages
 *     leave it done; a rejection cancels it with the reason and a resubmission reopens it;
 *   - a new approver while the PR waits moves the task; PRs made before this get none (no backfill);
 *   - approval-request tasks and ordinary tasks are untouched.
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

/** Plain columns only: nested relation writes (activities, items, ...) are kept aside, undefined is "leave it". */
function columns(data: Row, nested: Row[] = []): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined) continue;
    if (v && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v) && ('create' in v || 'deleteMany' in v)) { nested.push({ [k]: v }); continue; }
    out[k] = v;
  }
  return out;
}

function table(prefix: string, rows: Row[], defaults: Row = {}, unique: string[][] = [], include?: (r: Row, inc: Row) => Row) {
  let n = 0;
  const nested: Row[] = [];
  const out = (r: Row, inc?: Row) => (inc && include ? include({ ...r }, inc) : { ...r });
  const findUnique = jest.fn(async (a: Row) => { const r = rows.find((x) => matches(x, a.where)); return r ? out(r, a.include) : null; });
  return {
    rows,
    nested,
    findUnique,
    findUniqueOrThrow: jest.fn(async (a: Row) => { const r = await findUnique(a); if (!r) throw new Error('not found'); return r; }),
    findFirst: jest.fn(async (a: Row) => { const r = rows.find((x) => matches(x, a?.where)); return r ? out(r, a?.include) : null; }),
    findMany: jest.fn(async (a?: Row) => rows.filter((x) => matches(x, a?.where)).map((r) => out(r, a?.include))),
    count: jest.fn(async (a?: Row) => rows.filter((x) => matches(x, a?.where)).length),
    create: jest.fn(async (a: Row) => {
      for (const cols of unique) {
        if (cols.every((c) => a.data[c] != null) && rows.some((x) => cols.every((c) => x[c] === a.data[c]))) {
          throw Object.assign(new Error(`Unique constraint failed on ${cols.join(',')}`), { code: 'P2002' });
        }
      }
      const r = { id: `${prefix}${++n}`, createdAt: new Date(), updatedAt: new Date(), ...defaults, ...columns(a.data, nested) };
      rows.push(r);
      return out(r, a.include);
    }),
    update: jest.fn(async (a: Row) => {
      const r = rows.find((x) => matches(x, a.where));
      if (!r) throw new Error('Record to update not found');
      Object.assign(r, columns(a.data, nested), { updatedAt: new Date() });
      return out(r, a.include);
    }),
    upsert: jest.fn(async () => null),
  };
}

const USERS: Row[] = [
  { id: 'u-anna', name: 'Anna', role: 'sales', isActive: true },  // raises PRs
  { id: 'u-boss', name: 'Boss', role: 'manager', isActive: true }, // the approver she names
  { id: 'u-max', name: 'Max', role: 'manager', isActive: true },   // another manager
  { id: 'u-cat', name: 'Cat', role: 'sales', isActive: true },     // not on the PR
  { id: 'u-ivy', name: 'Ivy', role: 'admin', isActive: true },     // no staff record
];
const EMPS: Row[] = [
  { id: 'e-anna', name: 'Anna', userId: 'u-anna', isActive: true },
  { id: 'e-boss', name: 'Boss', userId: 'u-boss', isActive: true },
  { id: 'e-max', name: 'Max', userId: 'u-max', isActive: true },
  { id: 'e-cat', name: 'Cat', userId: 'u-cat', isActive: true },
];

const user = (id: string, role: string) => ({ id, name: USERS.find((u) => u.id === id)!.name, role, activeRole: role, additionalRoles: [] }) as never;
const ANNA = user('u-anna', 'sales');
const BOSS = user('u-boss', 'manager');
const MAX = user('u-max', 'manager');
const CAT = user('u-cat', 'sales');
const IVY = user('u-ivy', 'admin');

function world(seed: { prs?: Row[]; tasks?: Row[] } = {}) {
  const userName = (id: string | null) => USERS.find((u) => u.id === id)?.name;
  const prisma: Row = {
    user: table('u', USERS.map((u) => ({ ...u }))),
    employee: table('e', EMPS.map((e) => ({ ...e }))),
    // Team.leaderId, read by the shared sight that scopes GET /tasks (2026-12-10); nobody leads one here
    team: table('team', []),
    purchaseRequest: table('pr', seed.prs ?? [], {
      status: 'draft', approverId: null, responsibleId: null, rejectReason: null, cancelReason: null, receivedAt: null,
      description: null, department: 'Marketing', budgetTotal: null, priority: 'medium', dueDate: null, agencyId: null,
    }, [], (r, inc) => ({
      ...r,
      ...(inc.items ? { items: [] } : {}),
      ...(inc.approver ? { approver: r.approverId ? { id: r.approverId, name: userName(r.approverId) } : null } : {}),
      ...(inc.responsible ? { responsible: null } : {}),
      ...(inc.createdBy ? { createdBy: { id: r.createdById, name: userName(r.createdById) } } : {}),
    })),
    prSequence: { findUnique: jest.fn(async () => null), upsert: jest.fn(async () => null) },
    prActivity: table('a', []),
    task: table('t', seed.tasks ?? [], {
      status: 'pending', assigneeIds: [], startedAt: null, report: null, checklist: [], doneAt: null, dueDate: null,
      agencyId: null, workflowInstanceId: null, workflowStep: null, rejectReason: null, helpRequestId: null,
      sourceType: null, sourceId: null, createdById: null, tag: null, reason: null,
    }, [['sourceType', 'sourceId']], (r, inc) => ({
      ...r,
      ...(inc.assignedTo ? { assignedTo: EMPS.find((e) => e.id === r.assignedToId) ?? null } : {}),
      ...(inc.agency ? { agency: null } : {}),
    })),
    taskComment: table('c', []),
    department: { findFirst: jest.fn(async () => null) },
  };
  prisma.$transaction = jest.fn(async (fn: (tx: unknown) => unknown) => fn(prisma));
  const outbox = {
    emit: jest.fn(async () => null),
    userIdsForEmployees: jest.fn(async () => []),
    managerUserIds: jest.fn(async () => ['u-boss', 'u-max']),
  };
  const audit = { log: jest.fn(async () => null) };
  const notif = { createInApp: jest.fn(async () => null), createInAppFor: jest.fn(async () => null) };
  const messaging = { notifyEmployee: jest.fn(async () => null), notifyEmployeeFor: jest.fn(async () => null) };
  const gate = { isOn: jest.fn(async () => true), channelOn: jest.fn(async () => true) };

  const linked = new LinkedTaskService(prisma as never);
  const link = new PrTaskLinkService(prisma as never, linked);
  const prs = new PrService(prisma as never, {} as never, outbox as never, audit as never, link);
  prs.onModuleInit(); // what Nest does at start-up: the PR registers its rule with the task side
  const mgmt = new ManagementService(prisma as never, notif as never, {} as never, undefined, linked);
  const tasks = new TaskService(prisma as never, { get: () => undefined } as never, { advanceOnTaskDone: jest.fn() } as never,
    audit as never, messaging as never, notif as never, gate as never, undefined, linked);
  const ctl = new ApprovalsController(prisma as never, messaging as never, notif as never, {} as never, {} as never,
    {} as never, prs, {} as never, {} as never);
  return { prisma, outbox, audit, notif, linked, link, prs, mgmt, tasks, ctl };
}

type W = ReturnType<typeof world>;
const BODY = { department: 'Marketing', prType: 'posm', title: 'Printer toner', description: 'For the sales office', budgetTotal: 4500, approverId: 'u-boss' };

/** Raise a PR as the form does. */
async function raise(w: W, by = 'u-anna', over: Row = {}) {
  return w.prs.create(by, { ...BODY, ...over } as never) as Promise<Row>;
}
/** Raise and submit, as the PR page does (draft -> submitted -> waiting_approval). */
async function waiting(w: W, by = 'u-anna', over: Row = {}) {
  const pr = await raise(w, by, over);
  await w.prs.changeStatus(pr.id, by, 'sales', 'submitted');
  await w.prs.changeStatus(pr.id, by, 'sales', 'waiting_approval');
  return pr;
}
const prRow = (w: W) => w.prisma.purchaseRequest.rows[0];
const taskRow = (w: W) => w.prisma.task.rows[0];
const comments = (w: W) => w.prisma.taskComment.rows.map((c: Row) => c.body);
const events = (w: W) => (w.outbox.emit.mock.calls as unknown[][]).map((c) => c[0]);

describe('the rules', () => {
  it('step mapping: draft = requester, submitted/waiting = approver, approved and later = done, rejected/cancelled = cancelled', () => {
    expect(prTaskStep('draft')).toEqual({ kind: 'open', actor: 'requester' });
    expect(prTaskStep('submitted')).toEqual({ kind: 'open', actor: 'approver' });
    expect(prTaskStep('waiting_approval')).toEqual({ kind: 'open', actor: 'approver' });
    for (const s of ['approved', 'purchasing', 'ordered', 'received', 'completed']) expect(prTaskStep(s)).toEqual({ kind: 'close', to: 'done' });
    for (const s of ['rejected', 'cancelled']) expect(prTaskStep(s)).toEqual({ kind: 'close', to: 'cancelled' });
    expect(actorAt({ status: 'draft', createdById: 'u-a', approverId: 'u-b' })).toBe('u-a');
    expect(actorAt({ status: 'submitted', createdById: 'u-a', approverId: 'u-b' })).toBe('u-b');
    expect(actorAt({ status: 'submitted', createdById: 'u-a', approverId: null })).toBeNull();
  });

  it('task -> PR: done approves, cancelled rejects, anything else decides nothing', () => {
    expect(prDecisionForTaskStatus('done')).toBe('approved');
    expect(prDecisionForTaskStatus('cancelled')).toBe('rejected');
    for (const s of ['pending', 'in_progress', 'waiting', 'submitted']) expect(prDecisionForTaskStatus(s)).toBeNull();
  });

  it('who decides from the task: an approver role, while waiting, never the requester', () => {
    const pr = { status: 'waiting_approval', createdById: 'u-anna' };
    const anna = { id: 'u-anna', role: 'sales' };
    expect(canDecidePrFromTask({ id: 'u-boss', role: 'manager' }, pr, anna)).toBe(true);
    expect(canDecidePrFromTask({ id: 'u-x', role: 'sales', additionalRoles: ['closer'] }, pr, anna)).toBe(true);
    expect(canDecidePrFromTask({ id: 'u-cat', role: 'sales' }, pr, anna)).toBe(false);
    expect(canDecidePrFromTask({ id: 'u-anna', role: 'manager' }, pr, anna)).toBe(false);
    expect(canDecidePrFromTask({ id: 'u-boss', role: 'manager' }, { ...pr, status: 'draft' }, anna)).toBe(false);
    expect(canDecidePrFromTask({ id: 'u-boss', role: 'manager' }, { ...pr, status: 'approved' }, anna)).toBe(false);
    // the rank rule (2026-12-01): a closer may not decide a closer's or a manager's PR
    expect(canDecidePrFromTask({ id: 'u-x', role: 'closer' }, pr, { id: 'u-anna', role: 'closer' })).toBe(false);
    expect(canDecidePrFromTask({ id: 'u-x', role: 'closer' }, pr, { id: 'u-anna', role: 'manager' })).toBe(false);
  });

  it('handing over keeps anybody else on the task; the source status words', () => {
    expect(handOver({ assignedToId: 'e-a', assigneeIds: ['e-a', 'e-x'] }, 'e-b')).toEqual({ assignedToId: 'e-b', assigneeIds: ['e-b', 'e-x'] });
    expect(['draft', 'submitted', 'approved', 'received', 'rejected', 'cancelled'].map(sourceStatusFor))
      .toEqual(['draft', 'pending', 'approved', 'approved', 'rejected', 'cancelled']);
  });
});

describe('a new PR opens one linked task', () => {
  it('held by the requester while a draft, assigned by them, on the Management board, nobody told', async () => {
    const w = world();
    const pr = await raise(w);
    expect(w.prisma.task.create).toHaveBeenCalledTimes(1);
    expect(taskRow(w)).toMatchObject({
      title: `PR ${pr.prNumber}: Printer toner`, status: 'pending', priority: 'medium',
      tag: PR_TASK_TAG, sourceType: PR_TASK_SOURCE, sourceId: pr.id,
      assignedToId: 'e-anna', assigneeIds: ['e-anna'], createdById: 'u-anna',
    });
    expect(taskRow(w).description).toContain('For the sales office');
    expect(taskRow(w).description).toContain('Requested by Anna.');
    expect(taskRow(w).description).toContain('Budget: 4,500 THB');
    expect(taskRow(w).description).toContain(`/pr/${pr.id}`);
    // silent: no notification and no thread line from the task
    expect(w.outbox.emit).not.toHaveBeenCalled();
    expect(w.notif.createInAppFor).not.toHaveBeenCalled();
    expect(w.prisma.taskComment.create).not.toHaveBeenCalled();
    // and it is on the Management list
    expect((await w.mgmt.list(MAX)).map((x: Row) => x.id)).toEqual([taskRow(w).id]);
  });

  it('a requester with no staff record: the approver holds it; nobody with one: no task, the PR still saves', async () => {
    const w = world();
    await raise(w, 'u-ivy');
    expect(taskRow(w)).toMatchObject({ assignedToId: 'e-boss', createdById: 'u-ivy' });
    const w2 = world();
    const pr = await raise(w2, 'u-ivy', { approverId: undefined });
    expect(pr.id).toBeTruthy();
    expect(w2.prisma.task.create).not.toHaveBeenCalled();
  });
});

describe('the task follows the step', () => {
  it('submitting hands it to the approver - one line in its thread, only the PR\'s own notification', async () => {
    const w = world();
    const pr = await raise(w);
    await w.prs.changeStatus(pr.id, 'u-anna', 'sales', 'submitted');
    expect(taskRow(w)).toMatchObject({ assignedToId: 'e-boss', assigneeIds: ['e-boss'], status: 'pending' });
    expect(comments(w)).toEqual([`Anna submitted PR ${pr.prNumber} - waiting for Boss to approve it.`]);
    expect(events(w)).toEqual(['pr_submitted']);
    // submitted -> waiting_approval is the same person: nothing moves, nothing is said
    w.prisma.task.update.mockClear();
    await w.prs.changeStatus(pr.id, 'u-anna', 'sales', 'waiting_approval');
    expect(w.prisma.task.update).not.toHaveBeenCalled();
    expect(comments(w)).toHaveLength(1);
  });

  it('a new approver while it waits: the task moves to them', async () => {
    const w = world();
    const pr = await waiting(w);
    await w.prs.update(pr.id, 'u-boss', 'manager', { approverId: 'u-max' } as never);
    expect(taskRow(w)).toMatchObject({ assignedToId: 'e-max', assigneeIds: ['e-max'] });
    // an edit that leaves the approver alone moves nothing
    w.prisma.task.update.mockClear();
    await w.prs.update(pr.id, 'u-boss', 'manager', { title: 'Printer toner x2' } as never);
    expect(w.prisma.task.update).not.toHaveBeenCalled();
  });
});

describe('an approver decides from the task', () => {
  it('approve: PrService.changeStatus runs - activity, the PR\'s notification, audit - and the task completes, once each', async () => {
    const w = world();
    const pr = await waiting(w);
    const t = taskRow(w);
    const spy = jest.spyOn(w.prs, 'changeStatus');
    w.outbox.emit.mockClear(); w.audit.log.mockClear(); w.prisma.task.update.mockClear(); w.prisma.purchaseRequest.update.mockClear();

    const out = await w.mgmt.decideRecord(BOSS, t.id, 'approve', undefined, DONE_REPORT) as Row;

    expect(spy).toHaveBeenCalledWith(pr.id, 'u-boss', 'manager', 'approved', undefined, BOSS);
    expect(prRow(w)).toMatchObject({ status: 'approved', approvedAt: expect.any(Date) });
    expect(w.prisma.purchaseRequest.nested.some((n: Row) => n.activities?.create?.newValue === 'approved')).toBe(true);
    expect(events(w)).toEqual(['pr_approved']);
    expect(w.audit.log).toHaveBeenCalledWith('u-boss', 'approve', 'purchase_request', pr.id, expect.objectContaining({ after: expect.objectContaining({ status: 'approved' }) }));
    expect(out).toMatchObject({ id: t.id, status: 'done', doneAt: expect.any(Date) });
    // no loop: the PR once
    expect(w.prisma.purchaseRequest.update).toHaveBeenCalledTimes(1);
    // the task once for the decision, then once for its completion report - nothing else in that write
    expect(w.prisma.task.update).toHaveBeenCalledTimes(2);
    expect(w.prisma.task.update.mock.calls[1][0].data).toEqual({ report: expect.objectContaining({ completion: expect.objectContaining(DONE_REPORT) }) });
    expect(comments(w).pop()).toBe(`Boss approved PR ${pr.prNumber}. This task is completed.`);
  });

  it('reject through PATCH /tasks with a reason: the PR is rejected with it, the task is cancelled saying why', async () => {
    const w = world();
    await waiting(w);
    await w.tasks.update(BOSS, taskRow(w).id, { status: 'cancelled', reason: 'Too expensive' } as never);
    expect(prRow(w)).toMatchObject({ status: 'rejected', rejectReason: 'Too expensive', rejectedAt: expect.any(Date) });
    expect(taskRow(w)).toMatchObject({ status: 'cancelled', reason: 'PR rejected: Too expensive' });
    expect(events(w)).toContain('pr_rejected');
  });

  it('a manager who is not the named approver may decide too - exactly as on the PR page', async () => {
    const w = world();
    await waiting(w);
    await w.mgmt.decideRecord(MAX, taskRow(w).id, 'approve', undefined, DONE_REPORT);
    expect(prRow(w).status).toBe('approved');
    expect(taskRow(w).status).toBe('done');
  });

  it('starting the task leaves the PR waiting', async () => {
    const w = world();
    await waiting(w);
    w.prisma.purchaseRequest.update.mockClear();
    await w.mgmt.start(BOSS, taskRow(w).id);
    expect(taskRow(w).status).toBe('in_progress');
    expect(prRow(w).status).toBe('waiting_approval');
    expect(w.prisma.purchaseRequest.update).not.toHaveBeenCalled();
  });
});

describe('nobody else decides from the task - and nothing is written when they try', () => {
  const untouched = (w: W) => {
    expect(prRow(w).status).toBe('waiting_approval');
    expect(w.prisma.purchaseRequest.update).not.toHaveBeenCalled();
    expect(w.prisma.task.update).not.toHaveBeenCalled();
    expect(w.outbox.emit).not.toHaveBeenCalled();
  };
  async function opened(by = 'u-anna') {
    const w = world();
    await waiting(w, by);
    w.outbox.emit.mockClear(); w.prisma.task.update.mockClear(); w.prisma.purchaseRequest.update.mockClear();
    return w;
  }

  it('the REQUESTER marking the task done does not approve their own PR', async () => {
    const w = await opened();
    // the shared rule's words since 2026-12-01 (common/approver-rank.ts)
    await expect(w.tasks.update(ANNA, taskRow(w).id, { status: 'done', completion: DONE_REPORT } as never)).rejects.toThrow('You cannot approve your own request');
    await expect(w.mgmt.decideRecord(ANNA, taskRow(w).id, 'approve', undefined, DONE_REPORT)).rejects.toBeInstanceOf(ForbiddenException);
    untouched(w);
  });

  it('a MANAGER who raised the PR cannot approve it from its task either', async () => {
    const w = await opened('u-max');
    await expect(w.mgmt.decideRecord(MAX, taskRow(w).id, 'approve', undefined, DONE_REPORT)).rejects.toThrow('You cannot approve your own request');
    await expect(w.tasks.update(MAX, taskRow(w).id, { status: 'done', completion: DONE_REPORT } as never)).rejects.toBeInstanceOf(ForbiddenException);
    untouched(w);
  });

  it('a salesperson not on it is refused', async () => {
    const w = await opened();
    await expect(w.tasks.update(CAT, taskRow(w).id, { status: 'done', completion: DONE_REPORT } as never)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.mgmt.decideRecord(CAT, taskRow(w).id, 'approve', undefined, DONE_REPORT)).rejects.toBeInstanceOf(ForbiddenException);
    untouched(w);
  });

  it('a reject without a reason is refused by the PR\'s own rule', async () => {
    const w = await opened();
    await expect(w.mgmt.decideRecord(BOSS, taskRow(w).id, 'reject')).rejects.toThrow('A reason is required to reject a purchase request');
    untouched(w);
  });

  it('a draft cannot be decided from its task; starting it is fine', async () => {
    const w = world();
    await raise(w);
    await expect(w.mgmt.decideRecord(BOSS, taskRow(w).id, 'approve', undefined, DONE_REPORT)).rejects.toThrow('has not been submitted yet');
    expect(prRow(w).status).toBe('draft');
    await w.tasks.update(ANNA, taskRow(w).id, { status: 'in_progress' } as never);
    expect(taskRow(w).status).toBe('in_progress');
  });

  it('what the task page is told: only a deciding manager gets the buttons', async () => {
    const w = await opened();
    const boss = (await w.mgmt.get(BOSS, taskRow(w).id) as Row).source;
    const max = (await w.mgmt.get(MAX, taskRow(w).id) as Row).source;
    expect(boss).toMatchObject({ type: 'purchase_request', status: 'pending', canDecide: true, decider: 'Boss', path: `/pr/${prRow(w).id}`, label: 'Purchase request' });
    expect(max).toMatchObject({ canDecide: true });
    const anna = await w.prs.describeForTask(taskRow(w), ANNA);
    expect(anna).toMatchObject({ canDecide: false });
  });

  it('GET /tasks: Done / Cancelled offered to a deciding manager, never to the requester', async () => {
    const w = await opened();
    const forBoss = (await w.tasks.list(BOSS, {} as never) as Row[])[0];
    expect(forBoss).toMatchObject({ managedIn: 'purchase_request', allowedStatuses: ['in_progress', 'done', 'cancelled'] });
    // the requester is no longer on it once it waits for the approver, and may not close it
    expect(await w.tasks.list(ANNA, {} as never)).toEqual([]);
    expect((await w.linked.closableBy([taskRow(w)], ANNA)).size).toBe(0);
    expect(allowedStatuses(taskRow(w), { mayDecide: false })).toEqual(['in_progress']);
  });
});

describe('deciding on the PR page or in the Approval Center closes the task', () => {
  it('PR page approve: the task completes, silently, once; buying it afterwards leaves it done', async () => {
    const w = world();
    const pr = await waiting(w);
    w.prisma.task.update.mockClear();
    await w.prs.changeStatus(pr.id, 'u-boss', 'manager', 'approved', undefined, BOSS);
    expect(taskRow(w)).toMatchObject({ status: 'done' });
    expect(w.prisma.task.update).toHaveBeenCalledTimes(1);
    for (const s of ['purchasing', 'ordered', 'received', 'completed']) await w.prs.changeStatus(pr.id, 'u-boss', 'manager', s as never, undefined, BOSS);
    expect(w.prisma.task.update).toHaveBeenCalledTimes(1);
    expect(taskRow(w).status).toBe('done');
    expect(w.notif.createInAppFor).not.toHaveBeenCalled();
  });

  it('Approval Center reject: the task is cancelled with the reason', async () => {
    const w = world();
    const pr = await waiting(w);
    await w.ctl.doAction({ user: BOSS } as never, 'pr', pr.id, { action: 'reject', note: 'Not this month' });
    expect(prRow(w).status).toBe('rejected');
    expect(taskRow(w)).toMatchObject({ status: 'cancelled', reason: 'PR rejected: Not this month' });
  });

  it('rejected and resubmitted: the same task reopens, with the approver', async () => {
    const w = world();
    const pr = await waiting(w);
    await w.prs.changeStatus(pr.id, 'u-boss', 'manager', 'rejected', 'Get a second quote', BOSS);
    await w.prs.changeStatus(pr.id, 'u-anna', 'sales', 'submitted');
    expect(w.prisma.task.rows).toHaveLength(1);
    expect(taskRow(w)).toMatchObject({ status: 'pending', assignedToId: 'e-boss', reason: null, doneAt: null });
    expect(comments(w).pop()).toBe(`Anna resubmitted PR ${pr.prNumber} - waiting for Boss to approve it.`);
  });

  it('cancelled before the decision: cancelled with the reason; cancelled after approval: stays completed', async () => {
    const w = world();
    const a = await raise(w);
    await w.prs.changeStatus(a.id, 'u-boss', 'manager', 'cancelled', 'Duplicate', BOSS);
    expect(taskRow(w)).toMatchObject({ status: 'cancelled', reason: 'PR cancelled: Duplicate' });

    const w2 = world();
    const b = await waiting(w2);
    await w2.prs.changeStatus(b.id, 'u-boss', 'manager', 'approved', undefined, BOSS);
    await w2.prs.changeStatus(b.id, 'u-boss', 'manager', 'cancelled', 'Supplier closed', BOSS);
    expect(taskRow(w2).status).toBe('done');
    expect(comments(w2).pop()).toContain('after it was approved: Supplier closed. This task stays completed.');
  });

  it('a decided PR\'s task cannot be closed the other way, nor reopened from the Tasks page', async () => {
    const w = world();
    const pr = await waiting(w);
    await w.prs.changeStatus(pr.id, 'u-boss', 'manager', 'approved', undefined, BOSS);
    await expect(w.tasks.update(BOSS, taskRow(w).id, { status: 'cancelled', reason: 'x' } as never))
      .rejects.toThrow('This purchase request was already decided; its task follows the PR.');
    await expect(w.tasks.update(BOSS, taskRow(w).id, { status: 'in_progress' } as never)).rejects.toBeInstanceOf(BadRequestException);
    expect(prRow(w).status).toBe('approved');
  });
});

describe('PRs made before this', () => {
  const OLD = { id: 'old', prNumber: 'PR-2026-00001', title: 'Old one', createdById: 'u-anna', approverId: 'u-boss', status: 'waiting_approval', items: [], updatedAt: new Date() };

  it('are not backfilled: a status change on a PR with no task opens none', async () => {
    const w = world({ prs: [{ ...OLD }] });
    await w.prs.changeStatus('old', 'u-boss', 'manager', 'approved', undefined, BOSS);
    expect(w.prisma.task.create).not.toHaveBeenCalled();
    expect(w.prisma.task.update).not.toHaveBeenCalled();
  });

  it('"Create task": requester, approver or a manager, open PRs only, twice is still one task', async () => {
    const w = world({ prs: [{ ...OLD }, { ...OLD, id: 'done', status: 'approved' }] });
    await expect(w.prs.createTaskFor(CAT as never, 'old')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.prs.createTaskFor(ANNA as never, 'done')).rejects.toBeInstanceOf(BadRequestException);
    const a = await w.prs.createTaskFor(ANNA as never, 'old');
    const b = await w.prs.createTaskFor(MAX as never, 'old');
    expect(a.id).toBe(b.id);
    expect(w.prisma.task.rows).toHaveLength(1);
    expect(taskRow(w)).toMatchObject({ assignedToId: 'e-boss', sourceId: 'old' });
    expect((await w.prs.findOne('old', 'u-anna', 'sales') as Row).linkedTask).toMatchObject({ id: a.id, title: 'PR PR-2026-00001: Old one', status: 'pending' });
  });

  it('nothing but a PR opens a PR task: create and "Create task" are the only callers', () => {
    const SRC = join(__dirname, '..', '..', 'src');
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => {
      const p = join(d, f);
      return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : [];
    });
    const callers = walk(SRC).flatMap((p) => {
      const n = (readFileSync(p, 'utf8').match(/\.openForPr\(/g) ?? []).length;
      return n ? [`${p.slice(SRC.length + 1).split('\\').join('/')}:${n}`] : [];
    });
    expect(callers).toEqual(['pr/pr.service.ts:2']);
  });
});

describe('other tasks are untouched', () => {
  it('approval-request and ordinary tasks keep their own owner and rules', () => {
    expect(managedIn({ tag: APPROVAL_TASK_TAG, sourceType: APPROVAL_TASK_SOURCE })).toBe('approval_request');
    expect(managedIn({ tag: 'call' })).toBeNull();
    expect(allowedStatuses({ status: 'pending', tag: 'call' })).toEqual(['in_progress', 'done', 'cancelled']);
    const T = { status: 'pending', tag: PR_TASK_TAG, sourceType: PR_TASK_SOURCE, sourceId: 'p1' };
    expect(managedIn(T)).toBe('purchase_request');
    expect(statusChangeRefusal(T, 'done')).toBeNull(); // WHO is the PR's rule, in beforeTaskStatus
    expect(fieldRefusal({ role: 'admin' } as never, T, { tag: 'general' })).toContain('cannot be changed here');
  });

  it('IVY (admin, no staff record) deciding works through the same service', async () => {
    const w = world();
    await waiting(w);
    await w.mgmt.decideRecord(IVY, taskRow(w).id, 'approve', undefined, DONE_REPORT);
    expect(prRow(w).status).toBe('approved');
  });
});

describe('the pages', () => {
  const page = (p: string) => readFileSync(join(__dirname, '../../../web/src/pages', p), 'utf8');

  it('the PR page shows its task and can open one; the Tasks page links back to the PR', () => {
    const pr = page('PrDetailPage.tsx');
    expect(pr).toContain('to={`/management/tasks/${pr.linkedTask.id}`}');
    expect(pr).toContain('api.post(`/pr/${id}/task`)');
    const tasks = page('TasksPage.tsx');
    expect(tasks).toContain("statusMenu?.task.managedIn === 'purchase_request'");
    expect(tasks).toContain('const purchaseRequestPath = (id: string) => `/pr/${id}`;');
  });
});
