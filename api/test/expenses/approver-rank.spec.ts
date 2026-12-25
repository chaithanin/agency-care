import 'reflect-metadata';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ExpensesService } from '../../src/expenses/expenses.service';
import { ExpenseTaskLinkService } from '../../src/expenses/expense-task-link.service';
import { LinkedTaskService } from '../../src/task-link/linked-task.service';
import { ManagementService } from '../../src/management/management.service';
import { TaskService } from '../../src/task/task.service';
import { ApprovalsController, decides } from '../../src/approvals/approvals.controller';
import { approverRankError } from '../../src/common/approver-rank';
import { claimDecisionError, eligibleApprover, namedApproverError } from '../../src/expenses/expenses.rules';

/** A completion report: a request's Done carries one (owner, 2026-12-25; src/task/task-completion.rules.ts). */
const DONE_REPORT = { whatHappened: 'Read the request and its papers', result: 'Decided as the request asked' };

/**
 * Who approves whose expense claim (owner, 2026-12-01).
 *
 * What the owner asked: "Can a manager approve their own expense?" - NO, someone higher must. A
 * manager's own request goes to ANOTHER manager (admin and super admin sit in the same top tier),
 * and a closer KEEPS approving the expenses of the people below a closer. The roles that approve
 * expenses at all stay as they were (manager, admin, super admin, closer); the shared rank rule
 * (common/approver-rank.ts) is added on top.
 *
 * What was wrong: anyone holding one of those roles could approve ANY claim - their own included -
 * from the Expenses page, the Approval Center and the claim's Management task. An admin could even
 * "step in" over the named approver on their own claim. A closer could approve a manager's claim.
 * And a manager's own claim was announced to that manager and put on their task list.
 *
 * What this proves, for every door (Expenses page, Approval Center, Management task):
 *   - nobody approves their own claim - refused with the shared rule's text, nothing written;
 *   - a closer cannot decide another closer's or a manager's claim - refused, nothing written;
 *   - a closer still decides a salesperson's claim, with every side effect (history, message, task);
 *   - a manager's claim is decided by ANOTHER manager, with every side effect;
 *   - an admin's step-in still works over a named approver, but never on their own claim;
 *   - the buttons follow the rule: the Expenses list's canDecide, the Approval Center queue, the
 *     task page's canDecide and the Tasks page's Done / Cancelled;
 *   - the people told and the people on the task are people who CAN decide: never the claimant,
 *     never a boss too junior; a named approver only while they may decide it;
 *   - naming an approver who could not decide (yourself, someone too junior) is refused on file and
 *     on change; the page's picker never offers yourself;
 *   - a claim filed BEFORE this, named to someone who can no longer decide it, is not rewritten: the
 *     lock on it lifts, so the top tier sees it and decides it.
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
    return row[k] === v;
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
  { id: 'u-sam', name: 'Sam', role: 'sales', isActive: true, additionalRoles: [] },     // below a closer
  { id: 'u-carl', name: 'Carl', role: 'closer', isActive: true, additionalRoles: [] },  // Sam's and Cal's boss
  { id: 'u-cal', name: 'Cal', role: 'closer', isActive: true, additionalRoles: [] },    // another closer
  { id: 'u-mia', name: 'Mia', role: 'manager', isActive: true, additionalRoles: [] },   // Carl's boss
  { id: 'u-max', name: 'Max', role: 'manager', isActive: true, additionalRoles: [] },   // another manager
  { id: 'u-ada', name: 'Ada', role: 'admin', isActive: true, additionalRoles: [] },     // steps in
];
const EMPS: Row[] = [
  { id: 'e-sam', name: 'Sam', userId: 'u-sam', isActive: true, reportsTo: { userId: 'u-carl', user: { role: 'closer', additionalRoles: [] } } },
  { id: 'e-carl', name: 'Carl', userId: 'u-carl', isActive: true, reportsTo: { userId: 'u-mia', user: { role: 'manager', additionalRoles: [] } } },
  { id: 'e-cal', name: 'Cal', userId: 'u-cal', isActive: true, reportsTo: { userId: 'u-carl', user: { role: 'closer', additionalRoles: [] } } },
  { id: 'e-mia', name: 'Mia', userId: 'u-mia', isActive: true, reportsTo: null },
  { id: 'e-max', name: 'Max', userId: 'u-max', isActive: true, reportsTo: null },
  { id: 'e-ada', name: 'Ada', userId: 'u-ada', isActive: true, reportsTo: null },
];

/** The signed-in person as the request carries them (Approval Center and task doors). */
const user = (id: string, extra: Row = {}) => {
  const u = USERS.find((x) => x.id === id)!;
  return { id, name: u.name, role: u.role, activeRole: u.role, additionalRoles: [], employeeId: EMPS.find((e) => e.userId === id)?.id, ...extra } as never;
};
/** What ExpensesController hands the service (the Expenses page door). */
const pageActor = (id: string) => ({
  userId: id, role: USERS.find((u) => u.id === id)!.role, employeeId: EMPS.find((e) => e.userId === id)?.id ?? null, additionalRoles: [],
});
const req = (u: unknown) => ({ user: u }) as never;

const OWN = approverRankError({ id: 'a' }, { id: 'a' })!;
const JUNIOR = approverRankError({ role: 'closer' }, { role: 'closer' })!;
const MANAGERS = approverRankError({ role: 'closer' }, { role: 'manager' })!;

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
    purchaseRequest: table('p', []),
    documentRecord: table('dr', []),
    agency: table('ag', []),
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
  svc.onModuleInit();
  const ctl = new ApprovalsController(prisma as never, messaging as never, notif as never, svc, {} as never,
    {} as never, {} as never, {} as never, {} as never);
  const mgmt = new ManagementService(prisma as never, notif as never, {} as never, undefined, linked);
  const tasks = new TaskService(prisma as never, { get: () => undefined } as never, { advanceOnTaskDone: jest.fn() } as never,
    audit as never, messaging as never, notif as never, gate as never, undefined, linked);
  return { prisma, outbox, audit, svc, ctl, mgmt, tasks };
}
type World = ReturnType<typeof world>;

const CLAIM = { date: '2026-12-01', category: 'fuel', amount: '900', purpose: 'Agency visits' };

/** File a claim as `who`, from the Expenses page; the world is quiet afterwards. */
async function filed(who: string, over: Row = {}, seed: { expenses?: Row[] } = {}) {
  const w = world(seed);
  const e = await w.svc.create(pageActor(who), { ...CLAIM, ...over }) as Row;
  const t = w.prisma.task.rows[0];
  w.outbox.emit.mockClear();
  w.audit.log.mockClear();
  w.prisma.expenseReport.update.mockClear();
  w.prisma.task.update.mockClear();
  return { w, e, t };
}

const emitted = (w: World) => (w.outbox.emit.mock.calls as unknown[][]).flatMap((c) => (c[1] as string[]).map((u) => `${c[0]}:${u}`));

/** Nothing was decided: no claim write, no history row, no message, no audit line, the task untouched. */
function nothingWritten(w: World) {
  expect(w.prisma.expenseReport.rows[0].status).toBe('pending');
  expect(w.prisma.expenseReport.update).not.toHaveBeenCalled();
  expect(w.prisma.expenseDecision.rows.map((d: Row) => d.action)).toEqual(['submit']);
  expect(w.prisma.task.update).not.toHaveBeenCalled();
  expect(w.outbox.emit).not.toHaveBeenCalled();
  expect(w.audit.log).not.toHaveBeenCalled();
}

/** Every door, for one person and one claim. Each must refuse with `text`. */
async function everyDoorRefuses(w: World, t: Row, e: Row, who: string, text: string) {
  await expect(w.svc.decide(pageActor(who), e.id, 'approve')).rejects.toThrow(text);
  await expect(w.svc.decide(pageActor(who), e.id, 'reject', 'No')).rejects.toThrow(text);
  await expect(w.ctl.doAction(req(user(who)), 'expense', e.id, { action: 'approve' })).rejects.toThrow(text);
  if (t) {
    await expect(w.mgmt.decideRecord(user(who), t.id, 'approve', undefined, DONE_REPORT)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.tasks.update(user(who), t.id, { status: 'done', completion: DONE_REPORT } as never)).rejects.toThrow();
  }
  nothingWritten(w);
  // and no door offers them the decision
  expect(((await w.ctl.queue(req(user(who)), 'expense')).items as Row[]).map((i) => i.id)).not.toContain(e.id);
  expect(((await w.svc.list(pageActor(who), {})) as Row[]).find((r) => r.id === e.id)?.canDecide ?? false).toBe(false);
  if (t) expect((await w.svc.describeForTask(t as never, user(who)))?.canDecide).toBe(false);
}

describe('the rule, as the expense module reads it', () => {
  const p = (role: string, id = `u-${role}`) => ({ id, role });
  const parties = (req: Row, named: Row | null = null) => ({ requester: req, named });
  const decide = (decider: Row, requester: Row, approverId: string | null = null, named: Row | null = null) =>
    claimDecisionError({ role: decider.role, decider: decider as never, claim: { status: 'pending', approverId }, action: 'approve', parties: parties(requester, named) as never });

  it('the roles that approve at all are unchanged; rank is added on top', () => {
    expect(decide(p('sales'), p('agency_user'))).toBe('Only a manager can approve or reject an expense');
    expect(decide(p('closer'), p('sales'))).toBeNull();
    expect(decide(p('closer'), p('closer', 'u-other'))).toBe(JUNIOR);
    expect(decide(p('closer'), p('manager'))).toBe(MANAGERS);
    expect(decide(p('manager'), p('manager', 'u-other'))).toBeNull();
    expect(decide(p('manager'), p('manager'))).toBe(OWN);
    expect(decide(p('admin'), p('admin'))).toBe(OWN);
    // a claimant with no login is nobody's own claim
    expect(claimDecisionError({ role: 'closer', decider: p('closer') as never, claim: { status: 'pending' }, action: 'approve', parties: { requester: null, named: null } })).toBeNull();
  });

  it('the admin step-in survives, but not on their own claim', () => {
    const mia = p('manager', 'u-mia');
    expect(decide(p('admin'), p('sales'), 'u-mia', mia)).toBeNull();
    expect(decide(p('admin'), p('admin'), 'u-mia', mia)).toBe(OWN);
    expect(decide(p('manager', 'u-max'), p('sales'), 'u-mia', mia)).toBe('This expense is assigned to another approver');
  });

  it('a named approver who may not decide the claim does not lock it', () => {
    // a manager's claim named to that manager, a closer's claim named to another closer
    expect(decide(p('manager', 'u-max'), p('manager', 'u-mia'), 'u-mia', p('manager', 'u-mia'))).toBeNull();
    expect(decide(p('manager', 'u-mia'), p('closer', 'u-cal'), 'u-carl', p('closer', 'u-carl'))).toBeNull();
    expect(eligibleApprover(p('closer', 'u-carl'), p('closer', 'u-cal'))).toBe(false);
    // a named login that is gone does not lock it either
    expect(decide(p('manager', 'u-max'), p('sales'), 'u-gone', null)).toBeNull();
  });

  it('who may be NAMED: never the claimant, never someone too junior, someone who approves expenses', () => {
    expect(namedApproverError(p('manager', 'u-mia'), p('manager', 'u-mia'))).toMatch(/cannot name the person the expense is for/);
    expect(namedApproverError(p('closer', 'u-carl'), p('closer', 'u-cal'))).toMatch(/more senior/);
    expect(namedApproverError(p('closer', 'u-carl'), p('manager', 'u-mia'))).toMatch(/another manager/);
    expect(namedApproverError(p('sales', 'u-tom'), p('sales'))).toMatch(/does not approve expenses/);
    expect(namedApproverError(null, p('sales'))).toMatch(/not found/);
    expect(namedApproverError(p('manager', 'u-max'), p('manager', 'u-mia'))).toBeNull();
    expect(namedApproverError(p('closer', 'u-carl'), p('sales'))).toBeNull();
  });

  it('every role a person HOLDS counts, on both sides', () => {
    const closerAlsoManager = { id: 'u-x', role: 'closer', additionalRoles: ['manager'] };
    expect(decide(closerAlsoManager, p('closer', 'u-cal'))).toBeNull();
    expect(decide(p('closer'), { id: 'u-y', role: 'sales', additionalRoles: ['manager'] })).toBe(MANAGERS);
  });
});

describe('nobody approves their own claim - at any door', () => {
  it('a manager', async () => {
    const { w, e, t } = await filed('u-mia');
    await everyDoorRefuses(w, t, e, 'u-mia', OWN);
  });

  it('an admin, even as the step-in over a named approver', async () => {
    const { w, e, t } = await filed('u-ada', { approverId: 'u-mia' });
    await everyDoorRefuses(w, t, e, 'u-ada', OWN);
  });

  it('a closer', async () => {
    const { w, e, t } = await filed('u-carl');
    await everyDoorRefuses(w, t, e, 'u-carl', OWN);
  });
});

describe('too junior - at any door', () => {
  it('a closer cannot decide another closer\'s claim', async () => {
    const { w, e, t } = await filed('u-cal');
    await everyDoorRefuses(w, t, e, 'u-carl', JUNIOR);
  });

  it('a closer cannot decide a manager\'s claim', async () => {
    const { w, e, t } = await filed('u-mia');
    await everyDoorRefuses(w, t, e, 'u-carl', MANAGERS);
  });
});

describe('the right approver is accepted, with every side effect', () => {
  it('a closer still decides a salesperson\'s claim - from the Expenses page', async () => {
    const { w, e } = await filed('u-sam');
    await w.svc.decide(pageActor('u-carl'), e.id, 'approve');
    expect(w.prisma.expenseReport.rows[0]).toMatchObject({ status: 'approved', approvedById: 'u-carl' });
    expect(w.prisma.expenseDecision.rows.map((d: Row) => [d.action, d.byId])).toEqual([['submit', 'u-sam'], ['approve', 'u-carl']]);
    expect(emitted(w)).toEqual(['expense_approved:u-sam']);
    expect(w.prisma.task.rows[0].status).toBe('done');
  });

  it('a manager\'s claim, approved by ANOTHER manager - from the Approval Center', async () => {
    const { w, e } = await filed('u-mia');
    expect(((await w.ctl.queue(req(user('u-max')), 'expense')).items as Row[]).map((i) => i.id)).toEqual([e.id]);
    await w.ctl.doAction(req(user('u-max')), 'expense', e.id, { action: 'approve' });
    expect(w.prisma.expenseReport.rows[0]).toMatchObject({ status: 'approved', approvedById: 'u-max' });
    expect(w.prisma.expenseDecision.rows.map((d: Row) => [d.action, d.byId])).toEqual([['submit', 'u-mia'], ['approve', 'u-max']]);
    expect(emitted(w)).toEqual(['expense_approved:u-mia']);
    expect(w.audit.log).toHaveBeenCalledWith('u-max', 'approve', 'expense', e.id, expect.any(Object));
    expect(w.prisma.task.rows[0].status).toBe('done');
  });

  it('a manager\'s claim, rejected by another manager - from its Management task', async () => {
    const { w, e, t } = await filed('u-mia');
    expect((await w.svc.describeForTask(t, user('u-max')))?.canDecide).toBe(true);
    await w.tasks.update(user('u-max'), t.id, { status: 'cancelled', reason: 'Not a business trip' } as never);
    expect(w.prisma.expenseReport.rows[0]).toMatchObject({ id: e.id, status: 'rejected', approvedById: 'u-max', note: 'Not a business trip' });
    expect(emitted(w)).toEqual(['expense_rejected:u-mia']);
    expect(w.prisma.task.rows[0].status).toBe('cancelled');
  });

  it('a closer\'s claim, by their manager; the admin may step in over a named approver on someone else\'s', async () => {
    const a = await filed('u-cal');
    await a.w.svc.decide(pageActor('u-mia'), a.e.id, 'approve');
    expect(a.w.prisma.expenseReport.rows[0]).toMatchObject({ status: 'approved', approvedById: 'u-mia' });

    const b = await filed('u-sam', { approverId: 'u-mia' });
    await b.w.ctl.doAction(req(user('u-ada')), 'expense', b.e.id, { action: 'approve' });
    expect(b.w.prisma.expenseReport.rows[0]).toMatchObject({ status: 'approved', approvedById: 'u-ada' });
  });

  it('a closer who also holds manager decides another closer\'s claim', async () => {
    const { w, e } = await filed('u-cal');
    await w.ctl.doAction(req(user('u-carl', { additionalRoles: ['manager'] })), 'expense', e.id, { action: 'approve' });
    expect(w.prisma.expenseReport.rows[0]).toMatchObject({ status: 'approved', approvedById: 'u-carl' });
  });
});

describe('the buttons follow the rule', () => {
  it('Expenses list: canDecide per claim, for the person looking', async () => {
    const w = world();
    const mine = await w.svc.create(pageActor('u-mia'), CLAIM) as Row;
    const sams = await w.svc.create(pageActor('u-sam'), CLAIM) as Row;
    const cals = await w.svc.create(pageActor('u-cal'), CLAIM) as Row;
    const flags = async (who: string) => Object.fromEntries(((await w.svc.list(pageActor(who), {})) as Row[]).map((r) => [r.id, r.canDecide]));
    expect(await flags('u-mia')).toEqual({ [mine.id]: false, [sams.id]: true, [cals.id]: true });
    expect(await flags('u-max')).toEqual({ [mine.id]: true, [sams.id]: true, [cals.id]: true });
    expect(await flags('u-carl')).toEqual({ [mine.id]: false, [sams.id]: true, [cals.id]: false });
    // a salesperson sees their own, and decides nothing
    expect(Object.values(await flags('u-sam'))).toEqual([false]);
  });

  it('Approval Center: a manager now sees expense claims - only the ones they may decide', async () => {
    const w = world();
    const mine = await w.svc.create(pageActor('u-mia'), CLAIM) as Row;
    const sams = await w.svc.create(pageActor('u-sam'), CLAIM) as Row;
    const ids = async (who: string) => ((await w.ctl.queue(req(user(who)), 'expense')).items as Row[]).map((i) => i.id);
    expect(decides(user('u-mia') as never, 'expense')).toBe(true);
    expect(decides(user('u-sam') as never, 'expense')).toBe(false);
    expect(await ids('u-mia')).toEqual([sams.id]);
    expect(await ids('u-max')).toEqual([mine.id, sams.id]);
    expect(await ids('u-carl')).toEqual([sams.id]);
    expect(await ids('u-sam')).toEqual([]);
  });

  it('Tasks page: Done / Cancelled only for who may decide', async () => {
    const { w, t } = await filed('u-mia');
    const forMax = (await w.tasks.list(user('u-max'), {} as never) as Row[]).find((x) => x.id === t.id);
    expect(forMax).toMatchObject({ allowedStatuses: ['in_progress', 'done', 'cancelled'] });
    const forAda = (await w.tasks.list(user('u-ada'), {} as never) as Row[]).find((x) => x.id === t.id);
    expect(forAda).toMatchObject({ allowedStatuses: ['in_progress', 'done', 'cancelled'] });
  });
});

describe('the people told and the people on the task can decide', () => {
  it('a manager\'s own claim goes to the OTHER top-tier people, not to them', async () => {
    const w = world();
    await w.svc.create(pageActor('u-mia'), CLAIM);
    expect(emitted(w)).toEqual(['expense_submitted:u-ada', 'expense_submitted:u-max']);
    expect(w.prisma.task.rows[0]).toMatchObject({ assignedToId: 'e-ada', assigneeIds: ['e-ada', 'e-max'] });
  });

  it('a closer\'s claim: their manager leads; a boss too junior to decide it does not', async () => {
    const w = world();
    await w.svc.create(pageActor('u-carl'), CLAIM);
    expect(w.prisma.task.rows[0]).toMatchObject({ assignedToId: 'e-mia', assigneeIds: ['e-mia', 'e-ada', 'e-max'] });
    await w.svc.create(pageActor('u-cal'), CLAIM); // Cal's boss is Carl, another closer
    expect(w.prisma.task.rows[1]).toMatchObject({ assignedToId: 'e-ada', assigneeIds: ['e-ada', 'e-max', 'e-mia'] });
    expect(w.prisma.task.rows[1].assigneeIds).not.toContain('e-carl');
  });

  it('a salesperson\'s claim: their closer boss still leads it', async () => {
    const w = world();
    await w.svc.create(pageActor('u-sam'), CLAIM);
    expect(w.prisma.task.rows[0]).toMatchObject({ assignedToId: 'e-carl' });
  });
});

describe('naming an approver', () => {
  it('yourself, on your own claim: refused, nothing written', async () => {
    const w = world();
    await expect(w.svc.create(pageActor('u-mia'), { ...CLAIM, approverId: 'u-mia' })).rejects.toBeInstanceOf(BadRequestException);
    expect(w.prisma.expenseReport.create).not.toHaveBeenCalled();
    expect(w.prisma.task.create).not.toHaveBeenCalled();
    expect(w.outbox.emit).not.toHaveBeenCalled();
  });

  it('someone too junior: refused; someone who may decide: saved and told', async () => {
    const w = world();
    await expect(w.svc.create(pageActor('u-cal'), { ...CLAIM, approverId: 'u-carl' })).rejects.toThrow(/more senior/);
    expect(w.prisma.expenseReport.create).not.toHaveBeenCalled();
    await w.svc.create(pageActor('u-sam'), { ...CLAIM, approverId: 'u-carl' });
    expect(emitted(w)).toEqual(['expense_submitted:u-carl']);
    expect(w.prisma.task.rows[0]).toMatchObject({ assignedToId: 'e-carl', assigneeIds: ['e-carl'] });
  });

  it('changing the approver to yourself is refused, nothing written', async () => {
    const { w, e } = await filed('u-mia');
    await expect(w.svc.update(pageActor('u-mia'), e.id, { approverId: 'u-mia' })).rejects.toBeInstanceOf(BadRequestException);
    expect(w.prisma.expenseReport.update).not.toHaveBeenCalled();
    expect(w.prisma.expenseReport.rows[0].approverId).toBeNull();
  });

  it('the page never offers yourself, and shows Approve / Reject only where the server would accept them', () => {
    const page = readFileSync(join(__dirname, '../../../web/src/pages/ExpensePage.tsx'), 'utf8');
    expect(page).toContain('approvers.filter(u => !filingForSelf || u.id !== user?.id)');
    expect(page).toContain("const filingForSelf = !form.employeeId || form.employeeId === user?.employee?.id;");
    expect(page.match(/e\.status === 'pending' && e\.canDecide && \(/g)).toHaveLength(2);
    expect(page).not.toMatch(/isManager && e\.status === 'pending'/);
  });
});

describe('claims filed before this, named to someone who can no longer decide them', () => {
  const OLD = { employeeId: 'e-mia', status: 'pending', amount: 300, category: 'food', approverId: 'u-mia', updatedAt: new Date(), createdAt: new Date() };

  it('a manager\'s claim named to themselves: not rewritten, the lock lifts, another manager decides it', async () => {
    const w = world({ expenses: [{ ...OLD, id: 'old' }] });
    await expect(w.svc.decide(pageActor('u-mia'), 'old', 'approve')).rejects.toThrow(OWN);
    expect(((await w.ctl.queue(req(user('u-max')), 'expense')).items as Row[]).map((i) => i.id)).toEqual(['old']);
    expect(((await w.ctl.queue(req(user('u-mia')), 'expense')).items as Row[])).toEqual([]);
    await w.svc.decide(pageActor('u-max'), 'old', 'approve');
    expect(w.prisma.expenseReport.rows[0]).toMatchObject({ status: 'approved', approvedById: 'u-max', approverId: 'u-mia' });
  });

  it('a closer\'s claim named to another closer: the closer is refused, a manager decides it', async () => {
    const w = world({ expenses: [{ ...OLD, id: 'old2', employeeId: 'e-cal', approverId: 'u-carl' }] });
    await expect(w.svc.decide(pageActor('u-carl'), 'old2', 'approve')).rejects.toThrow(JUNIOR);
    // its task, opened now from "Create task", is held by somebody who may decide it
    await w.svc.createTaskFor(pageActor('u-cal'), 'old2');
    expect(w.prisma.task.rows[0].assigneeIds).not.toContain('e-carl');
    expect(w.prisma.task.rows[0].description).toContain('Approver: any manager');
    const view = await w.svc.describeForTask(w.prisma.task.rows[0], user('u-mia'));
    expect(view).toMatchObject({ canDecide: true, decider: 'any manager' });
    await w.svc.decide(pageActor('u-mia'), 'old2', 'approve');
    expect(w.prisma.expenseReport.rows[0]).toMatchObject({ status: 'approved', approvedById: 'u-mia' });
  });
});

describe('one rule, every door', () => {
  it('nothing in the API decides an expense except through claimDecisionError', () => {
    const SRC = join(__dirname, '..', '..', 'src');
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => {
      const p = join(d, f);
      return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') && !p.endsWith('.spec.ts') ? [p] : [];
    });
    const callers = walk(SRC).flatMap((p) => {
      const n = (readFileSync(p, 'utf8').match(/(?<![A-Za-z])decisionError\(/g) ?? []).length;
      return n ? [`${p.slice(SRC.length + 1).split('\\').join('/')}:${n}`] : [];
    });
    // the definition and the one call inside claimDecisionError
    expect(callers).toEqual(['expenses/expenses.rules.ts:2']);
  });
});
