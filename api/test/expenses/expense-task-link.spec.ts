import 'reflect-metadata';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ExpensesService } from '../../src/expenses/expenses.service';
import { ExpenseTaskLinkService } from '../../src/expenses/expense-task-link.service';
import { LinkedTaskService } from '../../src/task-link/linked-task.service';
import { ManagementService } from '../../src/management/management.service';
import { TaskService } from '../../src/task/task.service';
import { ApprovalsController } from '../../src/approvals/approvals.controller';
import {
  EXPENSE_TASK_SOURCE, EXPENSE_TASK_TAG, decisionForTaskStatus, deciderLogins, mayDecideClaim,
  taskDescriptionFor, taskStatusForDecision, taskTitleFor,
} from '../../src/expenses/expense-task-link.rules';
import { APPROVAL_TASK_SOURCE, APPROVAL_TASK_TAG } from '../../src/approvals/approval-task-link.rules';
import { allowedStatuses, fieldRefusal, managedIn, statusChangeRefusal } from '../../src/task/task-edit.rules';
import { DECIDE_WITH_REPORT } from '../../src/task/task-completion.rules';

/** A completion report: a request's Done carries one (owner, 2026-12-25; src/task/task-completion.rules.ts). */
const DONE_REPORT = { whatHappened: 'Read the request and its papers', result: 'Decided as the request asked' };

/**
 * An expense claim opens a linked Management task, and the two decide together (owner, 2026-11-30).
 *
 * What the owner asked (said for Approvals, then for Expenses among others): "connect this page to
 * management task: every time someone requests approval it needs to be copied to management task,
 * and if we update there it will also update or show here." Decisions carried over from Approvals:
 * one task per NEW request, no backfill (a "Create task" button for an open old one); the task is
 * held by whoever decides the claim now; deciding on either page updates the other, through the
 * module's own service; only the people who may decide today may decide via the task.
 *
 * What was wrong: a claim waiting for approval lived only on the Expenses page and in the Approval
 * Center. Nothing of it reached the Management board or anybody's task list.
 *
 * What this proves:
 *   - a SUBMITTED claim opens exactly one task (a new one, and a draft when it is sent on); a draft
 *     opens none; the task is held by the named approver's staff record, or - for "Any manager" -
 *     by the claimant's boss when they may decide, with the managers the claim was sent to on it;
 *   - opening it notifies nobody beyond the claim's own `expense_submitted`, and copies no receipt;
 *   - deciding from the task goes through ExpensesService.decide (spied): history row, amount,
 *     the claimant told, the audit line, the task closed - one write per side, no loop;
 *   - the claimant, and a manager who is not the named approver, cannot decide from the task by any
 *     of its doors, and nothing is written when they try; an admin may step in, as on the page;
 *   - deciding on the Expenses page or in the Approval Center closes the task, once, silently;
 *   - a new approver moves the task's lead; deleting the claim cancels the task;
 *   - other task kinds keep their own rules, and nothing is backfilled.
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
      return out(r, a.include);
    }),
    update: jest.fn(async (a: Row) => {
      const r = rows.find((x) => matches(x, a.where));
      if (!r) throw new Error('Record to update not found');
      Object.assign(r, a.data, { updatedAt: new Date() });
      return out(r, a.include);
    }),
    delete: jest.fn(async (a: Row) => {
      const i = rows.findIndex((x) => matches(x, a.where));
      if (i < 0) throw new Error('Record to delete not found');
      return rows.splice(i, 1)[0];
    }),
  };
}

const USERS: Row[] = [
  { id: 'u-sam', name: 'Sam', role: 'sales', isActive: true },          // files the claim
  { id: 'u-carl', name: 'Carl', role: 'closer', isActive: true },       // Sam's boss - closers decide expenses
  { id: 'u-mia', name: 'Mia', role: 'manager', isActive: true },        // a named approver
  { id: 'u-max', name: 'Max', role: 'manager', isActive: true },        // a manager, not the one named
  { id: 'u-ada', name: 'Ada', role: 'admin', isActive: true },          // may step in for a named approver
  { id: 'u-ivy', name: 'Ivy', role: 'manager', isActive: true },        // a manager with no staff record
  { id: 'u-tom', name: 'Tom', role: 'sales', isActive: true },          // nobody to this claim
];
const EMPS: Row[] = [
  { id: 'e-sam', name: 'Sam', userId: 'u-sam', isActive: true, reportsTo: { userId: 'u-carl', user: { role: 'closer' } } },
  { id: 'e-carl', name: 'Carl', userId: 'u-carl', isActive: true, reportsTo: null },
  { id: 'e-mia', name: 'Mia', userId: 'u-mia', isActive: true, reportsTo: null },
  { id: 'e-max', name: 'Max', userId: 'u-max', isActive: true, reportsTo: null },
  { id: 'e-ada', name: 'Ada', userId: 'u-ada', isActive: true, reportsTo: null },
  { id: 'e-tom', name: 'Tom', userId: 'u-tom', isActive: true, reportsTo: { userId: 'u-tom', user: { role: 'sales' } } },
];

const user = (id: string) => {
  const u = USERS.find((x) => x.id === id)!;
  return { id, name: u.name, role: u.role, activeRole: u.role, additionalRoles: [], employeeId: EMPS.find((e) => e.userId === id)?.id } as never;
};
const SAM = user('u-sam');
const MIA = user('u-mia');
const MAX = user('u-max');
const ADA = user('u-ada');
const TOM = user('u-tom');
/** What ExpensesController hands the service for a person. */
const actor = (id: string) => ({ userId: id, role: USERS.find((u) => u.id === id)!.role, employeeId: EMPS.find((e) => e.userId === id)?.id ?? null });
const req = (u: unknown) => ({ user: u }) as never;

function world(seed: { expenses?: Row[] } = {}) {
  const prisma: Row = {
    user: table('u', USERS.map((u) => ({ ...u }))),
    employee: table('e', EMPS.map((e) => ({ ...e }))),
    expenseReport: table('x', seed.expenses ?? [], {
      status: 'pending', currency: 'THB', category: 'other', note: null, approverId: null, approvedById: null,
      approvedAt: null, receiptUrl: null, description: null, purpose: null, agencyId: null, departmentId: null,
    }, [], (r, inc) => ({ ...r, ...(inc.employee ? { employee: EMPS.find((e) => e.id === r.employeeId) ?? null } : {}) })),
    expenseDecision: table('d', []),
    attachment: table('a', []),
    task: table('t', [], {
      status: 'pending', assigneeIds: [], startedAt: null, report: null, checklist: [], doneAt: null, dueDate: null,
      agencyId: null, workflowInstanceId: null, workflowStep: null, rejectReason: null, helpRequestId: null,
      sourceType: null, sourceId: null, createdById: null, tag: null,
    }, [['sourceType', 'sourceId']], (r, inc) => ({
      ...r,
      ...(inc.assignedTo ? { assignedTo: EMPS.find((e) => e.id === r.assignedToId) ?? null } : {}),
      ...(inc.agency ? { agency: null } : {}),
    })),
    taskComment: table('c', []),
    approvalRequest: table('r', []),
    leaveRequest: table('l', []),
    department: { findFirst: jest.fn(async () => null) },
  };
  const outbox = {
    emit: jest.fn(async () => undefined),
    userIdsForEmployees: jest.fn(async (ids: string[]) => EMPS.filter((e) => ids.includes(e.id)).map((e) => e.userId)),
    managerUserIds: jest.fn(async () => USERS.filter((u) => ['manager', 'admin', 'super_admin'].includes(u.role)).map((u) => u.id)),
  };
  const notif = { createInApp: jest.fn(async () => null), createInAppFor: jest.fn(async () => null) };
  const messaging = { notifyEmployee: jest.fn(async () => null), notifyEmployeeFor: jest.fn(async () => null) };
  const audit = { log: jest.fn(async () => null) };
  const gate = { isOn: jest.fn(async () => true), channelOn: jest.fn(async () => true) };

  const linked = new LinkedTaskService(prisma as never);
  const link = new ExpenseTaskLinkService(prisma as never, linked);
  const svc = new ExpensesService(prisma as never, outbox as never, audit as never, link, linked);
  svc.onModuleInit(); // what Nest does at start-up: the claim registers its rule with the task side
  const ctl = new ApprovalsController(prisma as never, messaging as never, notif as never, svc, {} as never,
    {} as never, {} as never, {} as never, {} as never);
  const mgmt = new ManagementService(prisma as never, notif as never, {} as never, undefined, linked);
  const tasks = new TaskService(prisma as never, { get: () => undefined } as never, { advanceOnTaskDone: jest.fn() } as never,
    audit as never, messaging as never, notif as never, gate as never, undefined, linked);
  return { prisma, outbox, notif, messaging, audit, linked, link, svc, ctl, mgmt, tasks };
}

const CLAIM = { date: '2026-11-30', category: 'fuel', amount: '1250', purpose: 'Visit to the Bang Na agencies', approverId: 'u-mia' };

/** File a claim from the Expenses page, as the dialog does. */
async function file(w: ReturnType<typeof world>, over: Row = {}) {
  return w.svc.create(actor('u-sam'), { ...CLAIM, ...over }) as Promise<Row>;
}

/** Every event the outbox sent, by key and person. */
const emitted = (w: ReturnType<typeof world>) => (w.outbox.emit.mock.calls as unknown[][]).flatMap((c) => (c[1] as string[]).map((u) => `${c[0]}:${u}`));

describe('the rules', () => {
  it('task -> claim: done approves, cancelled rejects, anything else decides nothing', () => {
    expect(decisionForTaskStatus('done')).toBe('approve');
    expect(decisionForTaskStatus('cancelled')).toBe('reject');
    for (const s of ['pending', 'in_progress', 'waiting', 'submitted', 'overdue']) expect(decisionForTaskStatus(s)).toBeNull();
    expect(taskStatusForDecision('approved')).toBe('done');
    expect(taskStatusForDecision('rejected')).toBe('cancelled');
    expect(taskStatusForDecision('pending')).toBeNull();
    expect(taskStatusForDecision('draft')).toBeNull();
  });

  it('who holds it: the named approver alone; otherwise the boss who may decide, then the managers by name, never the sender', () => {
    const pool = [{ id: 'u-max', name: 'Max', role: 'manager' }, { id: 'u-ada', name: 'Ada', role: 'admin' }, { id: 'u-mia', name: 'Mia', role: 'manager' }];
    // the claimant's login and roles, and the named approver's (2026-12-01: the rank rule reads them)
    const sams = { requester: { id: 'u-sam', role: 'sales' }, named: null };
    const toMia = { ...sams, named: { id: 'u-mia', role: 'manager' } };
    expect(deciderLogins({ approverId: 'u-mia' }, { pool, parties: toMia, senderId: 'u-sam' })).toEqual(['u-mia']);
    expect(deciderLogins({ approverId: 'u-mia' }, { pool, parties: toMia, senderId: 'u-mia' })).toEqual([]);
    expect(deciderLogins({}, { pool, parties: sams, boss: { id: 'u-carl', role: 'closer' }, senderId: 'u-sam' })).toEqual(['u-carl', 'u-ada', 'u-max', 'u-mia']);
    // a boss who may not decide expenses does not lead
    expect(deciderLogins({}, { pool, parties: sams, boss: { id: 'u-tom', role: 'sales' }, senderId: 'u-sam' })).toEqual(['u-ada', 'u-max', 'u-mia']);
    expect(deciderLogins({}, { pool, parties: { requester: { id: 'u-ada', role: 'admin' }, named: null }, senderId: 'u-ada' })).toEqual(['u-max', 'u-mia']);
  });

  it('who may decide is the expense rule itself, read with the stronger of the two roles', () => {
    const named = { status: 'pending', approverId: 'u-mia' };
    const p = { requester: { id: 'u-sam', role: 'sales' }, named: { id: 'u-mia', role: 'manager' } };
    const none = { requester: { id: 'u-sam', role: 'sales' }, named: null };
    expect(mayDecideClaim({ id: 'u-mia', role: 'manager' }, named, p)).toBe(true);
    expect(mayDecideClaim({ id: 'u-max', role: 'manager' }, named, p)).toBe(false);
    expect(mayDecideClaim({ id: 'u-ada', role: 'admin' }, named, p)).toBe(true);
    expect(mayDecideClaim({ id: 'u-sam', role: 'sales' }, named, p)).toBe(false);
    expect(mayDecideClaim({ id: 'u-max', role: 'manager' }, { status: 'pending', approverId: null }, none)).toBe(true);
    expect(mayDecideClaim({ id: 'u-mia', role: 'manager' }, { ...named, status: 'approved' }, p)).toBe(false);
    expect(mayDecideClaim({ id: 'u-x', role: 'sales', activeRole: 'admin' }, named, p)).toBe(true);
  });

  it('title and description - a link to the claim, not its receipt', () => {
    expect(taskTitleFor({ id: 'x1', amount: 1250, currency: 'THB', category: 'fuel' }, 'Sam')).toBe('Expense: ฿1,250 fuel - Sam');
    expect(taskTitleFor({ id: 'x1', amount: 40, currency: 'usd', category: 'food' }, '')).toBe('Expense: 40 USD food');
    const d = taskDescriptionFor({ id: 'x1', amount: 1250, currency: 'THB', category: 'fuel', purpose: 'Visit', description: 'Toll too' }, { claimant: 'Sam', approver: null }, 'https://x');
    expect(d).toBe('Purpose: Visit\nToll too\n\nExpense claim of Sam: ฿1,250, fuel.\nApprover: any manager\nOpen the claim (receipt and files are there): https://x/expenses?expense=x1');
  });
});

describe('a submitted claim opens one linked task', () => {
  it('held by the named approver, assigned by the claimant, on the Management board - and nobody told twice', async () => {
    const w = await (async () => { const w = world(); await file(w, { description: 'Bang Na toll' }); return w; })();
    const [e] = w.prisma.expenseReport.rows;
    expect(w.prisma.task.create).toHaveBeenCalledTimes(1);
    expect(w.prisma.task.rows[0]).toMatchObject({
      title: 'Expense: ฿1,250 fuel - Sam', status: 'pending', priority: 'medium',
      tag: EXPENSE_TASK_TAG, sourceType: EXPENSE_TASK_SOURCE, sourceId: e.id,
      assignedToId: 'e-mia', assigneeIds: ['e-mia'], createdById: 'u-sam',
    });
    expect(w.prisma.task.rows[0].description).toContain(`/expenses?expense=${e.id}`);
    expect(w.prisma.task.rows[0].description).toContain('Approver: Mia');
    // the claim's own message, once, to its approver - and nothing from the task
    expect(emitted(w)).toEqual(['expense_submitted:u-mia']);
    expect(w.notif.createInAppFor).not.toHaveBeenCalled();
    expect(w.notif.createInApp).not.toHaveBeenCalled();
    expect(w.messaging.notifyEmployeeFor).not.toHaveBeenCalled();
    expect(w.prisma.taskComment.create).not.toHaveBeenCalled();
    // no receipt or file is copied onto the task
    expect(w.prisma.attachment.create).not.toHaveBeenCalled();
    expect((await w.mgmt.list(MAX)).map((x: Row) => x.id)).toEqual([w.prisma.task.rows[0].id]);
    expect((await w.mgmt.myTasks(MIA)).map((x: Row) => x.id)).toEqual([w.prisma.task.rows[0].id]);
    expect(await w.mgmt.myTasks(SAM)).toEqual([]);
  });

  it('a draft opens none; sending it on opens one; sending it twice is refused and still one', async () => {
    const w = world();
    const d = await file(w, { draft: true });
    expect(w.prisma.task.create).not.toHaveBeenCalled();
    w.prisma.expenseReport.rows[0].receiptUrl = 'private/receipt.jpg';
    await w.svc.submit(actor('u-sam'), d.id);
    expect(w.prisma.task.rows).toHaveLength(1);
    expect(w.prisma.task.rows[0]).toMatchObject({ sourceId: d.id, assignedToId: 'e-mia' });
    expect(JSON.stringify(w.prisma.task.rows[0])).not.toContain('private/receipt.jpg');
    await expect(w.svc.submit(actor('u-sam'), d.id)).rejects.toBeInstanceOf(ForbiddenException);
    expect(w.prisma.task.rows).toHaveLength(1);
  });

  it('"Any manager": the claimant\'s boss leads, the managers it was sent to are on it', async () => {
    const w = world();
    await file(w, { approverId: '' });
    expect(w.prisma.task.rows[0]).toMatchObject({ assignedToId: 'e-carl', assigneeIds: ['e-carl', 'e-ada', 'e-max', 'e-mia'] });
    expect(w.prisma.task.rows[0].description).toContain('Approver: any manager');
  });

  it('"Any manager" with a boss who may not decide: the first manager by name leads', async () => {
    const w = world();
    await w.svc.create(actor('u-tom'), { ...CLAIM, approverId: '' });
    expect(w.prisma.task.rows[0]).toMatchObject({ assignedToId: 'e-ada', assigneeIds: ['e-ada', 'e-max', 'e-mia'] });
  });

  it('a named approver with no staff record gets no task - and the claim still saves and is still sent', async () => {
    const w = world();
    const e = await file(w, { approverId: 'u-ivy' });
    expect(e.id).toBeTruthy();
    expect(w.prisma.expenseReport.rows[0].status).toBe('pending');
    expect(w.prisma.task.create).not.toHaveBeenCalled();
    expect(emitted(w)).toEqual(['expense_submitted:u-ivy']);
  });
});

describe('deciding from the task goes through ExpensesService.decide', () => {
  it('approve: claim approved with its history, amount and message, the task completes - one write each side', async () => {
    const w = world();
    const e = await file(w);
    const t = w.prisma.task.rows[0];
    const decide = jest.spyOn(w.svc, 'decide');
    w.outbox.emit.mockClear();
    w.prisma.expenseReport.update.mockClear();

    const out = await w.mgmt.decideRecord(MIA, t.id, 'approve', undefined, DONE_REPORT) as Row;

    expect(decide).toHaveBeenCalledTimes(1);
    expect(decide).toHaveBeenCalledWith({ userId: 'u-mia', role: 'manager', employeeId: null, activeRole: 'manager', additionalRoles: [] }, e.id, 'approve', undefined);
    expect(w.prisma.expenseReport.rows[0]).toMatchObject({ status: 'approved', approvedById: 'u-mia', approvedAt: expect.any(Date) });
    expect(w.prisma.expenseDecision.rows.map((d: Row) => [d.action, d.byId, String(d.amountAt), d.statusAfter]))
      .toEqual([['submit', 'u-sam', '1250', 'pending'], ['approve', 'u-mia', '1250', 'approved']]);
    expect(emitted(w)).toEqual(['expense_approved:u-sam']);
    expect(w.audit.log).toHaveBeenCalledWith('u-mia', 'approve', 'expense', e.id, expect.any(Object));
    expect(out).toMatchObject({ id: t.id, status: 'done', doneAt: expect.any(Date) });
    expect(w.prisma.expenseReport.update).toHaveBeenCalledTimes(1);
    // the task once for the decision, then once for its completion report - nothing else in that write
    expect(w.prisma.task.update).toHaveBeenCalledTimes(2);
    expect(w.prisma.task.update.mock.calls[1][0].data).toEqual({ report: expect.objectContaining({ completion: expect.objectContaining(DONE_REPORT) }) });
    expect(w.prisma.taskComment.rows.map((c: Row) => c.body)).toEqual(['Mia approved the expense claim. This task is completed.']);
  });

  it('reject through PATCH /tasks with a reason: claim rejected with it, the task cancelled saying why', async () => {
    const w = world();
    const e = await file(w);
    const t = w.prisma.task.rows[0];
    await w.tasks.update(MIA, t.id, { status: 'cancelled', reason: 'No toll receipts' } as never);
    expect(w.prisma.expenseReport.rows[0]).toMatchObject({ status: 'rejected', note: 'No toll receipts' });
    expect(w.prisma.task.rows[0]).toMatchObject({ status: 'cancelled', reason: 'Expense claim rejected: No toll receipts' });
    expect(emitted(w)).toContain('expense_rejected:u-sam');
    expect(w.prisma.expenseDecision.rows.at(-1)).toMatchObject({ expenseId: e.id, action: 'reject', note: 'No toll receipts' });
  });

  it('reject with no reason is refused, as on the Expenses page - nothing written', async () => {
    const w = world();
    await file(w);
    const t = w.prisma.task.rows[0];
    w.prisma.task.update.mockClear();
    await expect(w.mgmt.decideRecord(MIA, t.id, 'reject')).rejects.toThrow('Please give the reason this expense was rejected');
    expect(w.prisma.expenseReport.rows[0].status).toBe('pending');
    expect(w.prisma.task.update).not.toHaveBeenCalled();
  });

  it('an admin may step in for the named approver from the task, as on the page', async () => {
    const w = world();
    await file(w);
    await w.tasks.update(ADA, w.prisma.task.rows[0].id, { status: 'done', completion: DONE_REPORT } as never);
    expect(w.prisma.expenseReport.rows[0]).toMatchObject({ status: 'approved', approvedById: 'u-ada' });
    expect(w.prisma.task.rows[0].status).toBe('done');
  });

  it('starting the task or marking it waiting leaves the claim pending', async () => {
    const w = world();
    await file(w);
    const t = w.prisma.task.rows[0];
    await w.mgmt.start(MIA, t.id);
    await w.mgmt.setWaiting(MIA, t.id, 'Asked Sam for the toll slip');
    expect(w.prisma.task.rows[0].status).toBe('waiting');
    expect(w.prisma.expenseReport.rows[0].status).toBe('pending');
    expect(w.prisma.expenseReport.update).not.toHaveBeenCalled();
  });
});

describe('nobody else decides from the task', () => {
  async function opened() {
    const w = world();
    await file(w);
    w.outbox.emit.mockClear();
    w.audit.log.mockClear();
    w.prisma.task.update.mockClear();
    return { w, t: w.prisma.task.rows[0] };
  }
  const untouched = (w: ReturnType<typeof world>) => {
    expect(w.prisma.expenseReport.rows[0].status).toBe('pending');
    expect(w.prisma.expenseReport.update).not.toHaveBeenCalled();
    expect(w.prisma.expenseDecision.rows.map((d: Row) => d.action)).toEqual(['submit']);
    expect(w.prisma.task.rows[0].status).toBe('pending');
    expect(w.prisma.task.update).not.toHaveBeenCalled();
    expect(w.outbox.emit).not.toHaveBeenCalled();
    expect(w.audit.log).not.toHaveBeenCalled();
  };

  it('the CLAIMANT marking the task done does not approve their own claim - every door refuses', async () => {
    const { w, t } = await opened();
    await expect(w.tasks.update(SAM, t.id, { status: 'done', completion: DONE_REPORT } as never)).rejects.toThrow('Only a manager can approve or reject an expense');
    await expect(w.mgmt.decideRecord(SAM, t.id, 'approve', undefined, DONE_REPORT)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.mgmt.approve(SAM, t.id)).rejects.toThrow(DECIDE_WITH_REPORT);
    untouched(w);
  });

  it('a manager who is not the named approver cannot either - Management\'s own Approve is refused on this task', async () => {
    const { w, t } = await opened();
    await expect(w.mgmt.approve(MAX, t.id)).rejects.toThrow(DECIDE_WITH_REPORT);
    await expect(w.mgmt.decideRecord(MAX, t.id, 'approve', undefined, DONE_REPORT)).rejects.toThrow('This expense is assigned to another approver');
    await expect(w.mgmt.reject(MAX, t.id, 'No')).rejects.toThrow('This expense is assigned to another approver');
    await expect(w.tasks.update(MAX, t.id, { status: 'done', completion: DONE_REPORT } as never)).rejects.toBeInstanceOf(ForbiddenException);
    untouched(w);
  });

  it('what the task page is told: buttons only for who may decide; the claim\'s files for its owner and managers', async () => {
    const { w, t } = await opened();
    const mia = (await w.mgmt.get(MIA, t.id) as Row).source;
    const max = (await w.mgmt.get(MAX, t.id) as Row).source;
    expect(mia).toMatchObject({
      type: EXPENSE_TASK_SOURCE, label: 'Expense claim', title: '฿1,250 fuel - Sam', status: 'pending',
      canDecide: true, decider: 'Mia', path: `/expenses?expense=${t.sourceId}`, filesEntity: 'expense',
    });
    expect(max).toMatchObject({ canDecide: false, filesEntity: 'expense' });
    const sam = await w.svc.describeForTask(t, SAM);
    const tom = await w.svc.describeForTask(t, TOM);
    expect(sam).toMatchObject({ canDecide: false, filesEntity: 'expense' });
    expect(tom).toMatchObject({ canDecide: false, filesEntity: null });
  });

  it('GET /tasks offers Done / Cancelled only to who may decide', async () => {
    const { w } = await opened();
    const forMia = (await w.tasks.list(MIA, {} as never) as Row[])[0];
    const forMax = (await w.tasks.list(MAX, {} as never) as Row[])[0];
    expect(forMia).toMatchObject({ managedIn: 'expense_claim', canEdit: true, allowedStatuses: ['in_progress', 'done', 'cancelled'] });
    // a manager who is not the named approver may edit the task, not decide the claim
    expect(forMax).toMatchObject({ managedIn: 'expense_claim', canEdit: true, allowedStatuses: ['in_progress'] });
  });
});

describe('a decision on the Expenses page or in the Approval Center closes the task', () => {
  it('Expenses page approve: the task completes, silently, once', async () => {
    const w = world();
    const e = await file(w);
    w.outbox.emit.mockClear();
    await w.svc.decide(actor('u-mia'), e.id, 'approve');
    expect(w.prisma.task.rows[0]).toMatchObject({ status: 'done' });
    expect(w.prisma.task.update).toHaveBeenCalledTimes(1);
    expect(w.prisma.expenseReport.update).toHaveBeenCalledTimes(1);
    expect(emitted(w)).toEqual(['expense_approved:u-sam']);
    expect(w.notif.createInAppFor).not.toHaveBeenCalled();
  });

  it('Approval Center reject: the task is cancelled with the reason', async () => {
    const w = world();
    const e = await file(w);
    await w.ctl.doAction(req(MIA), 'expense', e.id, { action: 'reject', note: 'Duplicate of last week' });
    expect(w.prisma.expenseReport.rows[0].status).toBe('rejected');
    expect(w.prisma.task.rows[0]).toMatchObject({ status: 'cancelled', reason: 'Expense claim rejected: Duplicate of last week' });
  });

  it('a decided claim\'s task is not closed the other way, nor reopened', async () => {
    const w = world();
    const e = await file(w);
    await w.svc.decide(actor('u-mia'), e.id, 'approve');
    const t = w.prisma.task.rows[0];
    w.prisma.task.update.mockClear();
    await expect(w.tasks.update(MIA, t.id, { status: 'cancelled', reason: 'Oops' } as never))
      .rejects.toThrow('This expense claim was already decided; its task follows the decision.');
    await expect(w.tasks.update(MIA, t.id, { status: 'in_progress' } as never)).rejects.toBeInstanceOf(BadRequestException);
    expect(w.prisma.task.update).not.toHaveBeenCalled();
    expect(w.prisma.expenseReport.update).toHaveBeenCalledTimes(1);
    // the generic link only brings a stray task back into line the same way
    t.status = 'in_progress';
    await expect(w.linked.beforeTaskStatus({ ...t }, 'cancelled', MIA)).rejects.toBeInstanceOf(BadRequestException);
    expect(await w.linked.beforeTaskStatus({ ...t }, 'done', MIA)).toMatchObject({ status: 'done' });
    expect(w.prisma.expenseReport.update).toHaveBeenCalledTimes(1);
  });

  it('the Expenses list carries each claim\'s task', async () => {
    const w = world();
    const e = await file(w);
    const rows = await w.svc.list(actor('u-sam'), {}) as Row[];
    expect(rows.find((r) => r.id === e.id)!.linkedTask).toEqual({ id: w.prisma.task.rows[0].id, title: 'Expense: ฿1,250 fuel - Sam', status: 'pending' });
  });
});

describe('the claim changes while it waits', () => {
  it('a new approver takes over the same task; a new amount retitles it', async () => {
    const w = world();
    const e = await file(w);
    const id = w.prisma.task.rows[0].id;
    await w.svc.update(actor('u-sam'), e.id, { approverId: 'u-max', amount: '1400' });
    expect(w.prisma.task.rows).toHaveLength(1);
    expect(w.prisma.task.rows[0]).toMatchObject({ id, assignedToId: 'e-max', assigneeIds: ['e-max'], title: 'Expense: ฿1,400 fuel - Sam' });
    expect(w.prisma.taskComment.rows.map((c: Row) => c.body)).toEqual(['Sam changed the approver to Max.']);
    // and the old approver no longer decides it, from the task or anywhere
    await expect(w.tasks.update(MIA, id, { status: 'done', completion: DONE_REPORT } as never)).rejects.toThrow('assigned to another approver');
    await w.tasks.update(MAX, id, { status: 'done', completion: DONE_REPORT } as never);
    expect(w.prisma.expenseReport.rows[0]).toMatchObject({ status: 'approved', approvedById: 'u-max' });
  });

  it('deleted by its owner (the only way to withdraw one): the task is cancelled, saying so', async () => {
    const w = world();
    const e = await file(w);
    await w.svc.remove(actor('u-sam'), e.id);
    expect(w.prisma.expenseReport.rows).toHaveLength(0);
    expect(w.prisma.task.rows[0]).toMatchObject({ status: 'cancelled', reason: 'Expense claim deleted by Sam' });
    expect(w.prisma.taskComment.rows.map((c: Row) => c.body)).toEqual(['Sam deleted the expense claim. This task is cancelled.']);
  });

  it('a decided claim still cannot be deleted - its approval trail and its task stay as they are', async () => {
    const w = world();
    const e = await file(w);
    await w.svc.decide(actor('u-mia'), e.id, 'approve');
    await expect(w.svc.remove(actor('u-sam'), e.id)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.svc.remove(actor('u-ada'), e.id)).rejects.toThrow('Deleting it would take its approval history');
    expect(w.prisma.expenseReport.delete).not.toHaveBeenCalled();
    expect(w.prisma.task.rows[0].status).toBe('done');
    expect(w.prisma.expenseDecision.rows.map((d: Row) => d.action)).toEqual(['submit', 'approve']);
  });

  it('deleting a draft touches no task', async () => {
    const w = world();
    const d = await file(w, { draft: true });
    await w.svc.remove(actor('u-sam'), d.id);
    expect(w.prisma.task.create).not.toHaveBeenCalled();
    expect(w.prisma.task.update).not.toHaveBeenCalled();
  });
});

describe('claims made before this', () => {
  const OLD = { id: 'old', employeeId: 'e-sam', status: 'pending', amount: 300, category: 'food', approverId: 'u-mia', updatedAt: new Date(), createdAt: new Date() };

  it('are not backfilled: nothing at start-up opens tasks for expenses', () => {
    const boot = readFileSync(join(__dirname, '..', '..', 'src', 'prisma', 'prisma.service.ts'), 'utf8');
    expect(boot).not.toMatch(/expense_claim/);
  });

  it('"Create task": the owner or who may decide, pending only, twice is still one task', async () => {
    const w = world({ expenses: [{ ...OLD }, { ...OLD, id: 'done', status: 'approved' }, { ...OLD, id: 'draft', status: 'draft' }] });
    await expect(w.svc.createTaskFor(actor('u-tom'), 'old')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.svc.createTaskFor(actor('u-max'), 'old')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.svc.createTaskFor(actor('u-sam'), 'done')).rejects.toBeInstanceOf(BadRequestException);
    await expect(w.svc.createTaskFor(actor('u-sam'), 'draft')).rejects.toThrow('Send this expense for approval first');
    const a = await w.svc.createTaskFor(actor('u-sam'), 'old');
    const b = await w.svc.createTaskFor(actor('u-mia'), 'old');
    expect(a.id).toBe(b.id);
    expect(w.prisma.task.rows).toHaveLength(1);
    expect(w.prisma.task.rows[0]).toMatchObject({ assignedToId: 'e-mia', sourceId: 'old', createdById: 'u-sam' });
    expect(w.outbox.emit).not.toHaveBeenCalled();
  });

  it('only ExpensesService opens one: on submit, and from the "Create task" button', () => {
    const SRC = join(__dirname, '..', '..', 'src');
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => {
      const p = join(d, f);
      return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : [];
    });
    const callers = walk(SRC).flatMap((p) => {
      const n = (readFileSync(p, 'utf8').match(/\.openExpenseTask\(/g) ?? []).length;
      return n ? [`${p.slice(SRC.length + 1).split('\\').join('/')}:${n}`] : [];
    });
    expect(callers).toEqual(['expenses/expenses.service.ts:2']);
  });
});

describe('the Tasks page rules (#466) and the other kinds of task', () => {
  const T = { status: 'pending', tag: EXPENSE_TASK_TAG, sourceType: EXPENSE_TASK_SOURCE, sourceId: 'x1' };

  it('an expense task: Done / Cancelled only for who may decide; a decided one is not reopened; its type is fixed', () => {
    expect(managedIn(T)).toBe('expense_claim');
    expect(allowedStatuses(T)).toEqual(['in_progress']);
    expect(allowedStatuses(T, { mayDecide: true })).toEqual(['in_progress', 'done', 'cancelled']);
    expect(allowedStatuses({ ...T, status: 'done' }, { mayDecide: true })).toEqual([]);
    expect(statusChangeRefusal(T, 'done')).toBeNull();
    expect(fieldRefusal({ role: 'admin' } as never, T, { tag: 'general' })).toContain('cannot be changed here');
    expect(fieldRefusal({ role: 'admin' } as never, { status: 'pending', tag: 'general' }, { tag: EXPENSE_TASK_TAG })).toContain('cannot be changed here');
  });

  it('approval-request tasks and ordinary tasks are untouched', () => {
    expect(managedIn({ status: 'pending', tag: APPROVAL_TASK_TAG, sourceType: APPROVAL_TASK_SOURCE })).toBe('approval_request');
    expect(managedIn({ status: 'pending', tag: null })).toBeNull();
    expect(allowedStatuses({ status: 'pending', tag: null })).toEqual(['in_progress', 'done', 'cancelled']);
  });

  it('closing a task opened for something else never reaches the expense handler', async () => {
    const w = world();
    await file(w);
    const decide = jest.spyOn(w.svc, 'decide');
    const other = await w.prisma.task.create({ data: { title: 'Plain', status: 'pending', assignedToId: 'e-mia', assigneeIds: ['e-mia'], tag: null } });
    await w.tasks.update(MIA, other.id, { status: 'done', completion: { whatHappened: 'Called the agency back', result: 'They confirmed the booking' } } as never);
    expect(decide).not.toHaveBeenCalled();
    expect(w.prisma.expenseReport.rows[0].status).toBe('pending');
  });
});

describe('the pages', () => {
  const page = (p: string) => readFileSync(join(__dirname, '../../../web/src/pages', p), 'utf8');

  it('the Expenses page opens one claim from its task link, shows the task, and offers "Create task"', () => {
    const src = page('ExpensePage.tsx');
    expect(src).toContain("const onlyId = searchParams.get('expense');");
    expect(src).toContain('if (onlyId && e.id !== onlyId) return false;');
    expect(src).toContain('to={`/management/tasks/${e.linkedTask.id}`}');
    expect(src).toContain('await api.post(`/expenses/${id}/task`);');
  });

  it('the Tasks page links an expense task back to its claim', () => {
    const src = page('TasksPage.tsx');
    expect(src).toContain('const expenseClaimPath = (id: string) => `/expenses?expense=${id}`;');
    expect(src).toContain("statusMenu?.task.managedIn === 'expense_claim'");
  });
});
