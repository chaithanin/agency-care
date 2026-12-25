import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PrService } from '../../src/pr/pr.service';
import { PrTaskLinkService } from '../../src/pr/pr-task-link.service';
import { LinkedTaskService } from '../../src/task-link/linked-task.service';
import { ManagementService } from '../../src/management/management.service';
import { TaskService } from '../../src/task/task.service';
import { ApprovalsController } from '../../src/approvals/approvals.controller';
import { NOT_A_PR_APPROVER, prDecisionRefusal } from '../../src/pr/pr-workflow';
import { approverRankError } from '../../src/common/approver-rank';

/** A completion report: a request's Done carries one (owner, 2026-12-25; src/task/task-completion.rules.ts). */
const DONE_REPORT = { whatHappened: 'Read the request and its papers', result: 'Decided as the request asked' };

/**
 * Who approves whose purchase request (owner, 2026-12-01).
 *
 * What the owner asked: "Can a manager approve their own expense / PR?" -> NO, someone higher must.
 * Follow-ups: a manager's own request goes to ANOTHER manager (admin and super_admin are the same top
 * tier); a closer KEEPS approving PRs of people below a closer. The approver roles do not change
 * (manager, super_admin, admin, closer - any role held); the shared rule (common/approver-rank.ts)
 * adds "who over whom" on top.
 *
 * What was wrong: anyone holding an approver role could approve or reject ANY waiting PR - a manager
 * their own (from the PR page and the Approval Center; only the Management task refused it), a closer
 * a manager's. The Approver picker offered the requester themself and closers for a manager's PR, and
 * a PR addressed to such a person notified them and handed them its task.
 *
 * What this proves, door by door - the PR page (changeStatus), the Approval Center (queue + action),
 * the Management task (decide / describe / closableBy), the Approver picker and the create / edit
 * that names an approver, and who is told / leads the task when a PR is submitted:
 *   - approving or rejecting your own PR is refused with the shared rule's text and nothing written;
 *   - a closer is refused on a closer's or a manager's PR, with nothing written;
 *   - a closer still approves a salesperson's PR, with the PR's side effects (status, activity,
 *     notification, task completed);
 *   - a manager's own PR is approved by ANOTHER manager (or an admin);
 *   - the requester may still withdraw (cancel) their own PR, as before; a closer may not cancel a
 *     manager's;
 *   - the picker never offers the requester or someone too junior, and the API refuses naming them;
 *   - an OLDER PR addressed to someone who can no longer decide is routed as "no approver named":
 *     the top tier minus the requester is told, the task is not handed to that person, and another
 *     manager can decide it - nothing is rewritten.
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
      if ('hasSome' in v) return (row[k] ?? []).some((x: unknown) => (v.hasSome as unknown[]).includes(x));
      if ('has' in v) return (row[k] ?? []).includes(v.has);
      if ('not' in v) return row[k] !== v.not;
      return true;
    }
    return row[k] === v;
  });
}

function columns(data: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined) continue;
    if (v && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v) && ('create' in v || 'deleteMany' in v)) continue;
    out[k] = v;
  }
  return out;
}

function table(prefix: string, rows: Row[], defaults: Row = {}, include?: (r: Row, inc: Row) => Row) {
  let n = 0;
  const out = (r: Row, inc?: Row) => (inc && include ? include({ ...r }, inc) : { ...r });
  const findUnique = jest.fn(async (a: Row) => { const r = rows.find((x) => matches(x, a.where)); return r ? out(r, a.include) : null; });
  return {
    rows,
    findUnique,
    findUniqueOrThrow: jest.fn(async (a: Row) => { const r = await findUnique(a); if (!r) throw new Error('not found'); return r; }),
    findFirst: jest.fn(async (a: Row) => { const r = rows.find((x) => matches(x, a?.where)); return r ? out(r, a?.include) : null; }),
    findMany: jest.fn(async (a?: Row) => rows.filter((x) => matches(x, a?.where)).map((r) => out(r, a?.include))),
    count: jest.fn(async (a?: Row) => rows.filter((x) => matches(x, a?.where)).length),
    create: jest.fn(async (a: Row) => {
      const r = { id: `${prefix}${++n}`, createdAt: new Date(), updatedAt: new Date(), ...defaults, ...columns(a.data) };
      rows.push(r);
      return out(r, a.include);
    }),
    update: jest.fn(async (a: Row) => {
      const r = rows.find((x) => matches(x, a.where));
      if (!r) throw new Error('Record to update not found');
      Object.assign(r, columns(a.data), { updatedAt: new Date() });
      return out(r, a.include);
    }),
    upsert: jest.fn(async () => null),
  };
}

const USERS: Row[] = [
  { id: 'u-anna', name: 'Anna', role: 'sales', activeRole: 'sales', additionalRoles: [], isActive: true },
  { id: 'u-cleo', name: 'Cleo', role: 'closer', activeRole: 'closer', additionalRoles: [], isActive: true },
  { id: 'u-carl', name: 'Carl', role: 'closer', activeRole: 'closer', additionalRoles: [], isActive: true },
  { id: 'u-boss', name: 'Boss', role: 'manager', activeRole: 'manager', additionalRoles: [], isActive: true },
  { id: 'u-max', name: 'Max', role: 'manager', activeRole: 'manager', additionalRoles: [], isActive: true },
  { id: 'u-ivy', name: 'Ivy', role: 'admin', activeRole: 'admin', additionalRoles: [], isActive: true },
  // a salesperson who also holds manager: a manager for this rule
  { id: 'u-sam', name: 'Sam', role: 'sales', activeRole: 'sales', additionalRoles: ['manager'], isActive: true },
];
const EMPS: Row[] = ['anna', 'cleo', 'carl', 'boss', 'max', 'ivy', 'sam'].map((k) => ({
  id: `e-${k}`, name: k[0].toUpperCase() + k.slice(1), userId: `u-${k}`, isActive: true,
}));

const who = (id: string) => {
  const u = USERS.find((x) => x.id === id)!;
  return { id: u.id, name: u.name, role: u.role, activeRole: u.activeRole, additionalRoles: [...u.additionalRoles] } as never;
};
const ANNA = who('u-anna'); const CLEO = who('u-cleo'); const CARL = who('u-carl');
const BOSS = who('u-boss'); const MAX = who('u-max'); const IVY = who('u-ivy');

const OWN = 'You cannot approve your own request - someone more senior has to';
const TOP = 'A manager\'s request has to be approved by another manager';
const HIGHER = 'This request has to be approved by someone more senior than the person who made it';

function world(seed: { prs?: Row[] } = {}) {
  const userName = (id: string | null) => USERS.find((u) => u.id === id)?.name;
  const prisma: Row = {
    user: table('u', USERS.map((u) => ({ ...u }))),
    employee: table('e', EMPS.map((e) => ({ ...e }))),
    purchaseRequest: table('pr', seed.prs ?? [], {
      status: 'draft', approverId: null, responsibleId: null, rejectReason: null, cancelReason: null, receivedAt: null,
      description: null, department: 'Marketing', budgetTotal: null, priority: 'medium', dueDate: null, agencyId: null,
    }, (r, inc) => {
      const cb = USERS.find((u) => u.id === r.createdById);
      return {
        ...r,
        ...(inc.items ? { items: [] } : {}),
        ...(inc.approver ? { approver: r.approverId ? { id: r.approverId, name: userName(r.approverId) } : null } : {}),
        ...(inc.responsible ? { responsible: null } : {}),
        // whatever was selected - the Approval Center asks for the raiser's roles
        ...(inc.createdBy ? { createdBy: Object.fromEntries(Object.keys(inc.createdBy.select ?? { id: 1, name: 1 }).map((k) => [k, cb?.[k]])) } : {}),
      };
    }),
    prSequence: { findUnique: jest.fn(async () => null), upsert: jest.fn(async () => null) },
    prActivity: table('a', []),
    task: table('t', [], {
      status: 'pending', assigneeIds: [], startedAt: null, report: null, checklist: [], doneAt: null, dueDate: null,
      agencyId: null, workflowInstanceId: null, workflowStep: null, rejectReason: null, helpRequestId: null,
      sourceType: null, sourceId: null, createdById: null, tag: null, reason: null,
    }, (r, inc) => ({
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
    managerUserIds: jest.fn(async () => ['u-boss', 'u-max', 'u-ivy']),
  };
  const audit = { log: jest.fn(async () => null) };
  const notif = { createInApp: jest.fn(async () => null), createInAppFor: jest.fn(async () => null) };
  const messaging = { notifyEmployee: jest.fn(async () => null), notifyEmployeeFor: jest.fn(async () => null) };
  const gate = { isOn: jest.fn(async () => true), channelOn: jest.fn(async () => true) };
  const linked = new LinkedTaskService(prisma as never);
  const link = new PrTaskLinkService(prisma as never, linked);
  const prs = new PrService(prisma as never, {} as never, outbox as never, audit as never, link);
  prs.onModuleInit();
  const mgmt = new ManagementService(prisma as never, notif as never, {} as never, undefined, linked);
  const tasks = new TaskService(prisma as never, { get: () => undefined } as never, { advanceOnTaskDone: jest.fn() } as never,
    audit as never, messaging as never, notif as never, gate as never, undefined, linked);
  const ctl = new ApprovalsController(prisma as never, messaging as never, notif as never, {} as never, {} as never,
    {} as never, prs, {} as never, {} as never);
  return { prisma, outbox, prs, mgmt, tasks, ctl };
}
type W = ReturnType<typeof world>;

/** A PR raised by `by`, submitted and waiting for approval - approver named or not. */
async function waiting(w: W, by: string, approverId?: string) {
  const pr = await w.prs.create(by, { department: 'Marketing', prType: 'posm', title: 'Toner', approverId } as never) as Row;
  await w.prs.changeStatus(pr.id, by, 'sales', 'submitted');
  await w.prs.changeStatus(pr.id, by, 'sales', 'waiting_approval');
  w.prisma.purchaseRequest.update.mockClear(); w.prisma.task.update.mockClear(); w.outbox.emit.mockClear();
  return pr;
}
const prOf = (w: W, id: string) => w.prisma.purchaseRequest.rows.find((r: Row) => r.id === id);
const taskOf = (w: W, prId: string) => w.prisma.task.rows.find((t: Row) => t.sourceId === prId);
const nothingWritten = (w: W, id: string) => {
  expect(prOf(w, id).status).toBe('waiting_approval');
  expect(w.prisma.purchaseRequest.update).not.toHaveBeenCalled();
  expect(w.prisma.task.update).not.toHaveBeenCalled();
  expect(w.outbox.emit).not.toHaveBeenCalled();
};

describe('the rule (pr-workflow.ts prDecisionRefusal over common/approver-rank.ts)', () => {
  const anna = { id: 'u-anna', role: 'sales' };
  const cleo = { id: 'u-cleo', role: 'closer' };
  const boss = { id: 'u-boss', role: 'manager' };
  it('uses the shared rule\'s words, not its own', () => {
    expect(prDecisionRefusal(boss, boss, 'approved')).toBe(approverRankError(boss, boss));
    expect(prDecisionRefusal(boss, boss, 'approved')).toBe(OWN);
  });
  it('approve and reject: never your own, a closer below a closer only, a manager by another manager', () => {
    for (const next of ['approved', 'rejected']) {
      expect(prDecisionRefusal(anna, anna, next)).toBe(OWN);
      expect(prDecisionRefusal(cleo, anna, next)).toBeNull();
      expect(prDecisionRefusal(cleo, { id: 'u-carl', role: 'closer' }, next)).toBe(HIGHER);
      expect(prDecisionRefusal(cleo, boss, next)).toBe(TOP);
      expect(prDecisionRefusal({ id: 'u-max', role: 'manager' }, boss, next)).toBeNull();
      expect(prDecisionRefusal({ id: 'u-ivy', role: 'admin' }, boss, next)).toBeNull();
      expect(prDecisionRefusal(boss, { id: 'u-ivy', role: 'admin' }, next)).toBeNull();
      // a requester who also holds manager is a manager for this rule
      expect(prDecisionRefusal(cleo, { id: 'u-sam', role: 'sales', additionalRoles: ['manager'] }, next)).toBe(TOP);
      // the approver roles have not changed: a salesperson approves nobody's
      expect(prDecisionRefusal({ id: 'u-cat', role: 'sales' }, anna, next)).toBe(NOT_A_PR_APPROVER);
    }
  });
  it('cancel: the requester may withdraw their own (with an approver role, as before); others need the rank', () => {
    expect(prDecisionRefusal(boss, boss, 'cancelled')).toBeNull();
    expect(prDecisionRefusal(anna, anna, 'cancelled')).toBe(NOT_A_PR_APPROVER); // unchanged: sales never could
    expect(prDecisionRefusal(cleo, anna, 'cancelled')).toBeNull();
    expect(prDecisionRefusal(cleo, boss, 'cancelled')).toBe(TOP);
  });
  it('any other status is not a decision', () => {
    expect(prDecisionRefusal(anna, anna, 'submitted')).toBeNull();
    expect(prDecisionRefusal(cleo, boss, 'purchasing')).toBeNull();
  });
});

describe('door 1 - the PR page (PATCH /pr/:id/status)', () => {
  it('a manager approving or rejecting their OWN PR is refused with the shared text, nothing written', async () => {
    const w = world();
    const pr = await waiting(w, 'u-boss', 'u-max');
    await expect(w.prs.changeStatus(pr.id, 'u-boss', 'manager', 'approved', undefined, BOSS)).rejects.toThrow(OWN);
    await expect(w.prs.changeStatus(pr.id, 'u-boss', 'manager', 'rejected', 'x', BOSS)).rejects.toBeInstanceOf(ForbiddenException);
    nothingWritten(w, pr.id);
  });

  it('a closer is refused on a closer\'s PR and on a manager\'s PR, nothing written', async () => {
    const w = world();
    const a = await waiting(w, 'u-carl', 'u-boss');
    const b = await waiting(w, 'u-boss', 'u-max');
    await expect(w.prs.changeStatus(a.id, 'u-cleo', 'closer', 'approved', undefined, CLEO)).rejects.toThrow(HIGHER);
    await expect(w.prs.changeStatus(b.id, 'u-cleo', 'closer', 'rejected', 'No', CLEO)).rejects.toThrow(TOP);
    await expect(w.prs.changeStatus(b.id, 'u-cleo', 'closer', 'cancelled', 'No', CLEO)).rejects.toThrow(TOP);
    nothingWritten(w, a.id);
    nothingWritten(w, b.id);
  });

  it('a closer still approves a salesperson\'s PR - status, activity, notification, task completed', async () => {
    const w = world();
    const pr = await waiting(w, 'u-anna', 'u-cleo');
    await w.prs.changeStatus(pr.id, 'u-cleo', 'closer', 'approved', undefined, CLEO);
    expect(prOf(w, pr.id)).toMatchObject({ status: 'approved', approvedAt: expect.any(Date) });
    expect((w.outbox.emit.mock.calls as unknown[][]).map((c) => c[0])).toEqual(['pr_approved']);
    expect(taskOf(w, pr.id).status).toBe('done');
  });

  it('a manager\'s own PR is approved by ANOTHER manager', async () => {
    const w = world();
    const pr = await waiting(w, 'u-boss', 'u-max');
    await w.prs.changeStatus(pr.id, 'u-max', 'manager', 'approved', undefined, MAX);
    expect(prOf(w, pr.id).status).toBe('approved');
  });

  it('the requester may still withdraw their own PR', async () => {
    const w = world();
    const pr = await waiting(w, 'u-boss', 'u-max');
    await w.prs.changeStatus(pr.id, 'u-boss', 'manager', 'cancelled', 'Not needed', BOSS);
    expect(prOf(w, pr.id)).toMatchObject({ status: 'cancelled', cancelReason: 'Not needed' });
  });

  it('the page is told what this viewer may decide, and why not', async () => {
    const w = world();
    const pr = await waiting(w, 'u-boss', 'u-max');
    expect((await w.prs.findOne(pr.id, 'u-boss', 'manager', BOSS) as Row).decision).toEqual({ canApprove: false, canCancel: true, refusal: OWN });
    expect((await w.prs.findOne(pr.id, 'u-cleo', 'closer', CLEO) as Row).decision).toEqual({ canApprove: false, canCancel: false, refusal: TOP });
    expect((await w.prs.findOne(pr.id, 'u-max', 'manager', MAX) as Row).decision).toEqual({ canApprove: true, canCancel: true, refusal: null });
    // a salesperson is not told a rank reason - they are no approver at all
    expect((await w.prs.findOne(pr.id, 'u-anna', 'manager', ANNA) as Row).decision).toEqual({ canApprove: false, canCancel: false, refusal: null });
  });
});

describe('door 2 - the Approval Center', () => {
  it('the queue lists only PRs this person may decide', async () => {
    const w = world();
    const sales = await waiting(w, 'u-anna');
    const closer = await waiting(w, 'u-carl');
    const mgr = await waiting(w, 'u-boss');
    const ids = async (u: never) => ((await w.ctl.queue({ user: u } as never, 'pr')).items as Row[]).map((i) => i.id).sort();
    expect(await ids(CLEO)).toEqual([sales.id]);
    expect(await ids(BOSS)).toEqual([sales.id, closer.id].sort());
    expect(await ids(MAX)).toEqual([sales.id, closer.id, mgr.id].sort());
    // the raiser's roles are read, not sent on
    const row = ((await w.ctl.queue({ user: MAX } as never, 'pr')).items as Row[]).find((i) => i.id === mgr.id)!;
    expect(row.createdBy).toEqual({ id: 'u-boss', name: 'Boss' });
  });

  it('the action refuses self-approval and a too-junior approver with the shared text, nothing written', async () => {
    const w = world();
    const pr = await waiting(w, 'u-boss');
    await expect(w.ctl.doAction({ user: BOSS } as never, 'pr', pr.id, { action: 'approve' })).rejects.toThrow(OWN);
    await expect(w.ctl.doAction({ user: CLEO } as never, 'pr', pr.id, { action: 'reject', note: 'no' })).rejects.toThrow(TOP);
    nothingWritten(w, pr.id);
    await w.ctl.doAction({ user: IVY } as never, 'pr', pr.id, { action: 'approve' });
    expect(prOf(w, pr.id).status).toBe('approved');
  });
});

describe('door 3 - the linked Management task', () => {
  it('a closer completing a manager\'s PR task is refused with the shared text, nothing written', async () => {
    const w = world();
    const pr = await waiting(w, 'u-boss', 'u-max');
    const t = taskOf(w, pr.id);
    await expect(w.mgmt.decideRecord(CLEO, t.id, 'approve', undefined, DONE_REPORT)).rejects.toThrow(TOP);
    await expect(w.tasks.update(CLEO, t.id, { status: 'done', completion: DONE_REPORT } as never)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.mgmt.decideRecord(BOSS, t.id, 'approve', undefined, DONE_REPORT)).rejects.toThrow(OWN);
    nothingWritten(w, pr.id);
  });

  it('canDecide and closableBy follow the rule; another manager decides it', async () => {
    const w = world();
    const pr = await waiting(w, 'u-boss', 'u-max');
    const t = taskOf(w, pr.id);
    expect(await w.prs.describeForTask(t, CLEO)).toMatchObject({ canDecide: false });
    expect(await w.prs.describeForTask(t, BOSS)).toMatchObject({ canDecide: false });
    expect(await w.prs.describeForTask(t, MAX)).toMatchObject({ canDecide: true, decider: 'Max' });
    expect((await w.prs.closableBy([t], CLEO)).size).toBe(0);
    expect((await w.prs.closableBy([t], MAX)).size).toBe(1);
    await w.mgmt.decideRecord(MAX, t.id, 'approve', undefined, DONE_REPORT);
    expect(prOf(w, pr.id).status).toBe('approved');
    expect(taskOf(w, pr.id).status).toBe('done');
  });

  it('a closer still decides a salesperson\'s PR from its task', async () => {
    const w = world();
    const pr = await waiting(w, 'u-anna', 'u-cleo');
    expect(await w.prs.describeForTask(taskOf(w, pr.id), CLEO)).toMatchObject({ canDecide: true });
    await w.tasks.update(CLEO, taskOf(w, pr.id).id, { status: 'cancelled', reason: 'Too much' } as never);
    expect(prOf(w, pr.id)).toMatchObject({ status: 'rejected', rejectReason: 'Too much' });
  });
});

describe('door 4 - the Approver picker and naming an approver', () => {
  const names = async (w: W, caller: string, prId?: string) => (await w.prs.approverOptions(caller, prId)).map((u: Row) => u.name).sort();

  it('never the requester, never someone too junior for them', async () => {
    const w = world();
    expect(await names(w, 'u-anna')).toEqual(['Boss', 'Carl', 'Cleo', 'Ivy', 'Max', 'Sam']);
    expect(await names(w, 'u-cleo')).toEqual(['Boss', 'Ivy', 'Max', 'Sam']);
    expect(await names(w, 'u-boss')).toEqual(['Ivy', 'Max', 'Sam']);
    expect(await names(w, 'u-sam')).toEqual(['Boss', 'Ivy', 'Max']);
  });

  it('an edit is judged by the PR\'s requester, not by whoever opens the form', async () => {
    const w = world();
    const pr = await waiting(w, 'u-boss', 'u-max');
    expect(await names(w, 'u-ivy', pr.id)).toEqual(['Ivy', 'Max', 'Sam']);
  });

  it('the API refuses naming the requester or someone too junior - nothing written', async () => {
    const w = world();
    await expect(w.prs.create('u-boss', { title: 'x', approverId: 'u-boss' } as never)).rejects.toBeInstanceOf(BadRequestException);
    await expect(w.prs.create('u-boss', { title: 'x', approverId: 'u-cleo' } as never)).rejects.toThrow(TOP);
    await expect(w.prs.create('u-carl', { title: 'x', approverId: 'u-cleo' } as never)).rejects.toThrow(HIGHER);
    expect(w.prisma.purchaseRequest.rows).toHaveLength(0);
    const pr = await w.prs.create('u-carl', { title: 'x', approverId: 'u-boss' } as never) as Row;
    w.prisma.purchaseRequest.update.mockClear();
    await expect(w.prs.update(pr.id, 'u-carl', 'closer', { approverId: 'u-cleo' } as never)).rejects.toThrow(HIGHER);
    expect(w.prisma.purchaseRequest.update).not.toHaveBeenCalled();
    expect(prOf(w, pr.id).approverId).toBe('u-boss');
  });
});

describe('door 5 - who is told and who leads the task', () => {
  it('submitted to a named approver who can decide: only them (control)', async () => {
    const w = world();
    const pr = await w.prs.create('u-anna', { title: 'Toner', approverId: 'u-cleo' } as never) as Row;
    await w.prs.changeStatus(pr.id, 'u-anna', 'sales', 'submitted');
    expect(w.outbox.emit).toHaveBeenCalledWith('pr_submitted', ['u-cleo'], expect.anything());
    expect(taskOf(w, pr.id).assignedToId).toBe('e-cleo');
  });

  it('no approver named on a manager\'s PR: the top tier is told, never the requester', async () => {
    const w = world();
    const pr = await w.prs.create('u-boss', { title: 'Toner' } as never) as Row;
    await w.prs.changeStatus(pr.id, 'u-boss', 'manager', 'submitted');
    expect(w.outbox.emit).toHaveBeenCalledWith('pr_submitted', ['u-max', 'u-ivy'], expect.anything());
  });

  it('an OLDER PR addressed to someone who can no longer decide: routed as unnamed, nothing rewritten, another manager decides', async () => {
    // a manager's draft naming a closer, saved before the rule
    const w = world({ prs: [{ id: 'old', prNumber: 'PR-2026-00001', title: 'Old', status: 'draft', createdById: 'u-boss', approverId: 'u-cleo', items: [], updatedAt: new Date() }] });
    await w.prs.createTaskFor(BOSS as never, 'old');
    await w.prs.changeStatus('old', 'u-boss', 'manager', 'submitted');
    // Cleo is not told and not handed the task; the top tier minus Boss is told
    expect(w.outbox.emit).toHaveBeenCalledWith('pr_submitted', ['u-max', 'u-ivy'], expect.anything());
    expect(taskOf(w, 'old').assignedToId).toBe('e-boss');
    expect(taskOf(w, 'old').assigneeIds).not.toContain('e-cleo');
    expect(prOf(w, 'old').approverId).toBe('u-cleo'); // nothing rewritten
    // the task page names who decides; Cleo cannot, Max can
    expect(await w.prs.describeForTask(taskOf(w, 'old'), CLEO)).toMatchObject({ canDecide: false, decider: 'another manager' });
    await w.prs.changeStatus('old', 'u-max', 'manager', 'waiting_approval', undefined, MAX);
    await expect(w.prs.changeStatus('old', 'u-cleo', 'closer', 'approved', undefined, CLEO)).rejects.toThrow(TOP);
    await w.prs.changeStatus('old', 'u-max', 'manager', 'approved', undefined, MAX);
    expect(prOf(w, 'old').status).toBe('approved');
  });
});

describe('the web follows the API', () => {
  const read = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', ...p), 'utf8');
  it('the PR page offers approve / reject / cancel only when the API says this viewer may, and says why not', () => {
    const page = read('web', 'src', 'pages', 'PrDetailPage.tsx');
    expect(page).toContain('offeredStatuses(NEXT_STATUSES[pr.status] ?? [], pr.decision)');
    expect(page).toMatch(/DECISIONS\.includes\(s\) \? !!decision\?\.canApprove : s === 'cancelled' \? !!decision\?\.canCancel : true/);
    expect(page).toContain('You cannot approve or reject this PR: {decisionBlocked}');
  });
  it('the edit form asks for the approvers of the PR\'s own requester', () => {
    expect(read('web', 'src', 'pages', 'PrFormPage.tsx')).toContain("api.get<User[]>('/pr/approver-options', { params: isEdit && id ? { prId: id } : undefined })");
  });
});
