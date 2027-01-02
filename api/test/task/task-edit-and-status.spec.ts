import * as fs from 'fs';
import * as path from 'path';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { TaskService } from '../../src/task/task.service';
import { HelpTaskLinkService } from '../../src/help-request/help-task-link.service';
import { ManagementService } from '../../src/management/management.service';
import {
  MANAGEMENT_FLOW_TAGS, REPORT_FLOW_TAGS, allowedStatuses, canChangeTask, fieldRefusal, managedIn, statusChangeRefusal,
} from '../../src/task/task-edit.rules';

/**
 * Editing a task and changing its status on the Tasks page (owner, 2026-11-30).
 *
 * What the owner asked: "Please fix this to be able to edit the task data; pending tasks currently
 * do not have the option to update task status and information" - with a screenshot of Tasks &
 * Reminders where each row had only a pencil and a bin.
 *
 * What was wrong:
 *   - the pencil's dialog edited title, description, date, priority, type, customer and assignee,
 *     but had no status at all;
 *   - status moved only through four hover-tooltip icons, and a Done or Cancelled row (the list is by
 *     due date across every status, so months-old ones filled the first pages) had none - nothing
 *     could reopen it;
 *   - PATCH /tasks/:id checked one thing, "a salesperson must be on it": every other role could
 *     rewrite any task, and any status could be written over any other - "done" over a Management
 *     task still waiting for its approval included;
 *   - re-sending the same status (the calendar's quick edit sends it on every save) re-ran what
 *     finishing a task sets off, e.g. advancing a workflow again.
 *
 * What this proves:
 *   - every transition the page offers, and that the ones it does not offer are refused;
 *   - who: assignee yes, creator yes (by EITHER id - `createdById` holds an employee id or a user id
 *     depending on who wrote it), manager yes, closer for their team, anyone else 403 - and a user id
 *     that happens to sit in `assignedToId` grants nothing, because that column is an EMPLOYEE id;
 *   - a help-request task finished here still completes its request; cancelling it here is refused;
 *   - a Management-assigned task cannot be moved here at all, nor a submitted one closed: approval
 *     stays on its Management page;
 *   - the page draws its controls from what the server says (`canEdit`, `allowedStatuses`).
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
      return true;
    }
    return (row[k] ?? null) === (v ?? null); // a column never set is null, as in the database
  });
}

function table(prefix: string, rows: Row[], defaults: Row = {}, include?: (r: Row, inc: Row) => Row) {
  let n = 0;
  const out = (r: Row, inc?: Row) => (inc && include ? include({ ...r }, inc) : { ...r });
  return {
    rows,
    findUnique: jest.fn(async (a: Row) => { const r = rows.find((x) => matches(x, a.where)); return r ? out(r, a.include) : null; }),
    findFirst: jest.fn(async (a: Row) => { const r = rows.find((x) => matches(x, a?.where)); return r ? out(r, a?.include) : null; }),
    findMany: jest.fn(async (a?: Row) => rows.filter((x) => matches(x, a?.where)).map((r) => out(r, a?.include))),
    count: jest.fn(async (a?: Row) => rows.filter((x) => matches(x, a?.where)).length),
    create: jest.fn(async (a: Row) => {
      const r = { id: `${prefix}${++n}`, createdAt: new Date(), updatedAt: new Date(), ...defaults, ...a.data };
      rows.push(r);
      return { ...r };
    }),
    update: jest.fn(async (a: Row) => {
      const r = rows.find((x) => matches(x, a.where));
      if (!r) throw new Error('Record to update not found');
      const data = { ...a.data };
      if (data.assignedTo?.connect) { data.assignedToId = data.assignedTo.connect.id; delete data.assignedTo; }
      Object.assign(r, data);
      return { ...r };
    }),
  };
}

// Employee ids and user ids are deliberately different strings, so a comparison of the wrong kind fails.
const EMPS: Row[] = [
  { id: 'e-sam', name: 'Sam', userId: 'u-sam', isActive: true, teamId: 'T1' },   // sales, the assignee
  { id: 'e-cara', name: 'Cara', userId: 'u-cara', isActive: true, teamId: null }, // created the task on the Tasks page
  { id: 'e-amy', name: 'Amy', userId: 'u-amy', isActive: true, teamId: 'T1' },   // closer of team T1
  { id: 'e-zed', name: 'Zed', userId: 'u-zed', isActive: true, teamId: 'T2' },   // closer of another team
  { id: 'e-hana', name: 'Hana', userId: 'u-hana', isActive: true, teamId: null }, // hr, unrelated
  { id: 'e-max', name: 'Max', userId: 'u-max', isActive: true, teamId: null },
];
const who = (id: string, role: string, activeRole = role) => ({ id, name: id, role, activeRole } as never);
const SAM = who('u-sam', 'sales');
const CARA = who('u-cara', 'marketing');
const AMY = who('u-amy', 'closer');
const ZED = who('u-zed', 'closer');
const HANA = who('u-hana', 'hr');
const MAX = who('u-max', 'manager');
const IVY = who('u-ivy', 'admin'); // no employee record at all

function world(tasks: Row[], requests: Row[] = []) {
  const prisma: Row = {
    user: table('u', [{ id: 'u-max', role: 'manager', isActive: true }]),
    employee: table('e', EMPS.map((e) => ({ ...e }))),
    team: table('team', []),
    agency: table('ag', []),
    helpRequest: table('hr', requests, { status: 'pending', acceptedById: null, rejectReason: null }),
    helpRequestEvent: table('ev', []),
    taskComment: table('c', []),
    task: table('t', tasks, {
      status: 'pending', assigneeIds: [], startedAt: null, doneAt: null, reason: null, report: null,
      agencyId: null, workflowInstanceId: null, workflowStep: null, helpRequestId: null, createdById: null, tag: null,
    }, (r, inc) => ({
      ...r,
      ...(inc.assignedTo ? { assignedTo: EMPS.find((e) => e.id === r.assignedToId) ?? null } : {}),
      ...(inc.agency ? { agency: null } : {}),
      ...(inc.visitPlan ? { visitPlan: null } : {}),
    })),
  };
  const notif = { createInApp: jest.fn(async () => null), createInAppFor: jest.fn(async () => null) };
  const messaging = { notifyEmployee: jest.fn(async () => null), notifyEmployeeFor: jest.fn(async () => null), notifyEmployeeCard: jest.fn(async () => null) };
  const audit = { log: jest.fn(async () => null) };
  const realtime = { emitChange: jest.fn(), emitToUser: jest.fn() };
  const gate = { isOn: jest.fn(async () => true), channelOn: jest.fn(async () => true) };
  const workflow = { advanceOnTaskDone: jest.fn(async () => null) };
  const link = new HelpTaskLinkService(prisma as never, audit as never, realtime as never, notif as never, messaging as never);
  const tasks2 = new TaskService(prisma as never, { get: () => undefined } as never, workflow as never,
    audit as never, messaging as never, notif as never, gate as never, link);
  const mgmt = new ManagementService(prisma as never, notif as never, {} as never, link);
  return { prisma, audit, svc: tasks2, mgmt, workflow, task: (id: string) => prisma.task.rows.find((r: Row) => r.id === id) };
}

/** Done by a person carries a completion report since 2026-12-24 (task-completion-report.spec.ts). */
const REPORT = { whatHappened: 'Called the customer back', result: 'Booked a viewing for Friday' };

const plain = (over: Row = {}): Row => ({
  id: 'T', title: 'Follow up deal: Elena and Igor', status: 'pending', type: 'auto', tag: 'followup',
  assignedToId: 'e-sam', assigneeIds: ['e-sam'], createdById: 'u-cara', dealId: 'deal-1', dueDate: new Date('2026-07-22'), ...over,
});

describe('the transition rules', () => {
  it('pending (and overdue) can be started, finished or cancelled', () => {
    expect(allowedStatuses({ status: 'pending' })).toEqual(['in_progress', 'done', 'cancelled']);
    expect(allowedStatuses({ status: 'overdue' })).toEqual(['in_progress', 'done', 'cancelled']);
  });
  it('in progress can go back to pending, be finished or cancelled; waiting can be resumed', () => {
    expect(allowedStatuses({ status: 'in_progress' })).toEqual(['pending', 'done', 'cancelled']);
    expect(allowedStatuses({ status: 'waiting' })).toEqual(['in_progress', 'done', 'cancelled']);
  });
  it('done and cancelled can be reopened - the screenshot rows had no way back', () => {
    expect(allowedStatuses({ status: 'done' })).toEqual(['pending', 'in_progress']);
    expect(allowedStatuses({ status: 'cancelled' })).toEqual(['pending']);
  });
  it('a submitted task waits for its approval: nothing here', () => {
    expect(allowedStatuses({ status: 'submitted' })).toEqual([]);
    expect(statusChangeRefusal({ status: 'submitted' }, 'done')).toMatch(/approve/);
  });
  it('a Management-assigned task is moved only on its Management page, whatever its status', () => {
    expect(MANAGEMENT_FLOW_TAGS).toEqual(expect.arrayContaining(['verify_payment', 'general', 'follow_up_customer']));
    expect(REPORT_FLOW_TAGS).not.toContain('general');
    for (const status of ['pending', 'in_progress', 'waiting', 'done', 'cancelled']) {
      expect(allowedStatuses({ status, tag: 'verify_payment' })).toEqual([]);
      expect(statusChangeRefusal({ status, tag: 'verify_payment' }, status === 'done' ? 'pending' : 'done')).toMatch(/Management page/);
    }
    expect(managedIn({ tag: 'general', type: 'manual' })).toBeNull(); // a General task has no report to hand in
    expect(managedIn({ tag: 'follow_up_customer', type: 'manual' })).toBe('management');
    // a deal follow-up shares the tag 'followup' with the Management board, but has no approval step
    expect(managedIn({ tag: 'followup' })).toBeNull();
  });
  it('an auto-made task (meeting invitation / reminder, tag general) is closed by the person on it, even when overdue', () => {
    const meeting = { tag: 'general', type: 'auto', sourceType: 'meeting_attend' };
    expect(managedIn(meeting)).toBeNull();
    for (const status of ['pending', 'overdue', 'in_progress', 'waiting']) {
      expect(allowedStatuses({ status, ...meeting })).toEqual(expect.arrayContaining(['done']));
      expect(statusChangeRefusal({ status, ...meeting }, 'done')).toBeNull();
    }
    expect(allowedStatuses({ status: 'pending', ...meeting })).toEqual(expect.arrayContaining(['in_progress', 'done']));
    // an auto task is never a report-flow task, whatever its tag
    expect(managedIn({ tag: 'follow_up_customer', type: 'auto' })).toBeNull();
  });
  it('a General Management task (an announcement) is completed by its responsible person; a report-flow one is not', () => {
    const announcement = { tag: 'general', type: 'manual' };
    for (const status of ['pending', 'overdue', 'in_progress']) expect(allowedStatuses({ status, ...announcement })).toContain('done');
    expect(allowedStatuses({ status: 'in_progress', tag: 'verify_payment', type: 'manual' })).toEqual([]);
  });
  it('Management may close or cancel a report-flow task straight away (the approval), but the person on it may not', () => {
    const visit = { tag: 'schedule_visit', type: 'manual' };
    for (const status of ['pending', 'overdue', 'in_progress', 'waiting']) {
      expect(allowedStatuses({ status: 'submitted', ...visit }, { manager: true })).toEqual([]); // approved with Approve
      expect(allowedStatuses({ status, ...visit }, { manager: true })).toEqual(['done', 'cancelled']);
      expect(statusChangeRefusal({ status, ...visit }, 'done', null, { manager: true })).toBeNull();
      expect(statusChangeRefusal({ status, ...visit }, 'done')).toMatch(/Management page/);
    }
    expect(statusChangeRefusal({ status: 'overdue', ...visit }, 'cancelled', '', { manager: true })).toMatch(/reason/);
    expect(allowedStatuses({ status: 'done', ...visit }, { manager: true })).toEqual([]);
  });
  it('the tag of a General task may be changed; a report-flow task keeps its type', () => {
    expect(fieldRefusal(MAX as never, { status: 'pending', tag: 'general', type: 'auto' }, { tag: 'followup' })).toBeNull();
    expect(fieldRefusal(MAX as never, { status: 'pending', tag: 'verify_payment', type: 'manual' }, { tag: 'general' })).toMatch(/cannot be changed/);
  });
  it('a help-request task only moves forward, and is not cancelled or reopened here', () => {
    expect(managedIn({ tag: 'help_request' })).toBe('help_request');
    expect(allowedStatuses({ status: 'pending', tag: 'help_request' })).toEqual(['in_progress', 'done']);
    expect(allowedStatuses({ status: 'in_progress', tag: 'help_request' })).toEqual(['done']);
    expect(allowedStatuses({ status: 'done', tag: 'help_request' })).toEqual([]);
    expect(statusChangeRefusal({ status: 'pending', tag: 'help_request' }, 'cancelled', 'no')).toMatch(/help request/);
  });
  it('a finished workflow step is not reopened (finishing it again would spawn the next step twice)', () => {
    expect(allowedStatuses({ status: 'done', workflowInstanceId: 'wf' })).toEqual([]);
    expect(allowedStatuses({ status: 'pending', workflowInstanceId: 'wf' })).toEqual(['in_progress', 'done', 'cancelled']);
  });
  it('cancelling needs a reason; the same status is not a change; overdue is the system\'s', () => {
    expect(statusChangeRefusal({ status: 'pending' }, 'cancelled')).toMatch(/reason/);
    expect(statusChangeRefusal({ status: 'pending' }, 'cancelled', '   ')).toMatch(/reason/);
    expect(statusChangeRefusal({ status: 'pending' }, 'cancelled', 'customer bought elsewhere')).toBeNull();
    expect(statusChangeRefusal({ status: 'done' }, 'done')).toBeNull();
    expect(statusChangeRefusal({ status: 'pending' }, 'overdue')).not.toBeNull();
  });
  it('no task is moved into or out of the Management / help-request flow by changing its type', () => {
    expect(fieldRefusal(MAX as never, { status: 'pending', tag: 'call' }, { tag: 'verify_payment' })).not.toBeNull();
    expect(fieldRefusal(MAX as never, { status: 'pending', tag: 'help_request' }, { tag: 'call' })).not.toBeNull();
    expect(fieldRefusal(SAM as never, { status: 'pending', tag: 'call' }, { tag: 'visit' })).toBeNull();
  });
});

describe('who may change a task - employee ids vs user ids', () => {
  const me = (userId: string, employeeId: string | null, teamId: string | null = null) => ({ userId, employeeId, teamId });
  const task = { status: 'pending', assignedToId: 'e-sam', assigneeIds: ['e-sam', 'e-pat'], createdById: null, assignedTo: { teamId: 'T1' } };

  it('the lead and everyone shared on it, by EMPLOYEE id', () => {
    expect(canChangeTask(SAM as never, me('u-sam', 'e-sam'), task)).toBe(true);
    expect(canChangeTask(who('u-pat', 'sales') as never, me('u-pat', 'e-pat'), task)).toBe(true);
  });
  it('a user id that happens to equal assignedToId grants nothing - that column holds employee ids', () => {
    expect(canChangeTask(who('e-sam', 'sales') as never, me('e-sam', 'e-other'), task)).toBe(false);
  });
  it('the creator, whichever id was stored (the Tasks page stores the employee id, Management and deals the user id)', () => {
    expect(canChangeTask(CARA as never, me('u-cara', 'e-cara'), { ...task, createdById: 'e-cara' })).toBe(true);
    expect(canChangeTask(CARA as never, me('u-cara', 'e-cara'), { ...task, createdById: 'u-cara' })).toBe(true);
    expect(canChangeTask(CARA as never, me('u-cara', null), { ...task, createdById: 'e-cara' })).toBe(false);
  });
  it('management by either role; a closer for their own team only; anybody else no', () => {
    expect(canChangeTask(MAX as never, me('u-max', 'e-max'), task)).toBe(true);
    expect(canChangeTask(who('u-x', 'sales', 'admin') as never, me('u-x', null), task)).toBe(true);
    expect(canChangeTask(AMY as never, me('u-amy', 'e-amy', 'T1'), task)).toBe(true);
    expect(canChangeTask(ZED as never, me('u-zed', 'e-zed', 'T2'), task)).toBe(false);
    expect(canChangeTask(HANA as never, me('u-hana', 'e-hana'), task)).toBe(false);
  });
});

describe('PATCH /tasks/:id', () => {
  it('pending -> in progress -> done -> reopened, each written with its timestamps', async () => {
    const w = world([plain()]);
    await w.svc.update(SAM, 'T', { status: 'in_progress' } as never);
    expect(w.task('T').status).toBe('in_progress');
    expect(w.task('T').startedAt).toBeInstanceOf(Date);
    await w.svc.update(SAM, 'T', { status: 'done', completion: REPORT } as never);
    expect(w.task('T').status).toBe('done');
    expect(w.task('T').doneAt).toBeInstanceOf(Date);
    await w.svc.update(SAM, 'T', { status: 'pending' } as never);
    expect(w.task('T').status).toBe('pending');
    expect(w.task('T').doneAt).toBeNull();
  });

  it('cancel needs a reason; reopening a cancelled task drops it', async () => {
    const w = world([plain()]);
    await expect(w.svc.update(SAM, 'T', { status: 'cancelled' } as never)).rejects.toBeInstanceOf(BadRequestException);
    expect(w.task('T').status).toBe('pending');
    await w.svc.update(SAM, 'T', { status: 'cancelled', reason: ' customer bought elsewhere ' } as never);
    expect(w.task('T')).toMatchObject({ status: 'cancelled', reason: 'customer bought elsewhere' });
    await w.svc.update(SAM, 'T', { status: 'pending' } as never);
    expect(w.task('T')).toMatchObject({ status: 'pending', reason: null });
  });

  it('a move the rules do not allow is refused and nothing is written', async () => {
    const w = world([plain({ status: 'cancelled' })]);
    await expect(w.svc.update(SAM, 'T', { status: 'done' } as never)).rejects.toBeInstanceOf(BadRequestException);
    expect(w.prisma.task.update).not.toHaveBeenCalled();
  });

  it('the information is editable too: title, notes, due date, priority, type, customer', async () => {
    const w = world([plain()]);
    await w.svc.update(SAM, 'T', {
      title: 'Call Elena', description: 'Ask about the 2nd floor unit', dueDate: '2026-12-03',
      priority: 'high', tag: 'call', customerName: 'Elena',
    } as never);
    expect(w.task('T')).toMatchObject({ title: 'Call Elena', description: 'Ask about the 2nd floor unit', priority: 'high', tag: 'call', customerName: 'Elena' });
    expect(new Date(w.task('T').dueDate).toISOString().slice(0, 10)).toBe('2026-12-03');
  });

  it('re-sending the current status changes nothing and sets nothing off', async () => {
    const w = world([plain({ status: 'done', workflowInstanceId: 'wf', workflowStep: 1, doneAt: new Date('2026-11-01') })]);
    await w.svc.update(SAM, 'T', { status: 'done', dueDate: '2026-12-01' } as never);
    expect(w.workflow.advanceOnTaskDone).not.toHaveBeenCalled();
    expect(w.task('T').doneAt).toEqual(new Date('2026-11-01'));
  });

  it('finishing a workflow step still advances the workflow - once', async () => {
    const w = world([plain({ workflowInstanceId: 'wf', workflowStep: 1 })]);
    await w.svc.update(SAM, 'T', { status: 'done', completion: REPORT } as never);
    expect(w.workflow.advanceOnTaskDone).toHaveBeenCalledTimes(1);
    await expect(w.svc.update(SAM, 'T', { status: 'pending' } as never)).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('who', () => {
    it('the assignee (a salesperson, matched by employee id) may', async () => {
      const w = world([plain()]);
      await expect(w.svc.update(SAM, 'T', { status: 'in_progress' } as never)).resolves.toBeDefined();
    });
    it('the creator may - stored as their user id, or as their employee id', async () => {
      const w = world([plain({ createdById: 'u-cara' }), plain({ id: 'T2', createdById: 'e-cara' })]);
      await expect(w.svc.update(CARA, 'T', { title: 'x' } as never)).resolves.toBeDefined();
      await expect(w.svc.update(CARA, 'T2', { status: 'done', completion: REPORT } as never)).resolves.toBeDefined();
    });
    it('a manager may, and an admin with no employee record may', async () => {
      const w = world([plain()]);
      await expect(w.svc.update(MAX, 'T', { status: 'in_progress' } as never)).resolves.toBeDefined();
      await expect(w.svc.update(IVY, 'T', { status: 'done', completion: REPORT } as never)).resolves.toBeDefined();
    });
    it('the closer of the assignee\'s team may; a closer of another team gets 403', async () => {
      const w = world([plain()]);
      await expect(w.svc.update(AMY, 'T', { status: 'in_progress' } as never)).resolves.toBeDefined();
      await expect(w.svc.update(ZED, 'T', { status: 'done' } as never)).rejects.toBeInstanceOf(ForbiddenException);
    });
    it('unrelated staff get 403 - for status and for information - and nothing is written', async () => {
      const w = world([plain()]);
      await expect(w.svc.update(HANA, 'T', { status: 'done' } as never)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(w.svc.update(HANA, 'T', { title: 'mine now' } as never)).rejects.toBeInstanceOf(ForbiddenException);
      expect(w.prisma.task.update).not.toHaveBeenCalled();
      expect(w.task('T')).toMatchObject({ status: 'pending', title: 'Follow up deal: Elena and Igor' });
    });
    it('a person whose USER id is what sits in assignedToId is not the assignee', async () => {
      // the classic mix-up: the task's lead column compared to the caller's user id
      const w = world([plain({ assignedToId: 'u-hana', assigneeIds: ['u-hana'] })]);
      await expect(w.svc.update(HANA, 'T', { status: 'done' } as never)).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('closing an overdue task (owner, 2026-12-12)', () => {
    const meeting = { tag: 'general', type: 'auto', sourceType: 'meeting_attend', sourceId: 'm1', status: 'overdue' };
    it('the person on an auto meeting task sets it Done or In Progress themselves, with a note, and the audit says so', async () => {
      const w = world([plain(meeting), plain({ ...meeting, id: 'T2' })]);
      await expect(w.svc.update(SAM, 'T', { status: 'done', reason: 'Joined, agenda sent', completion: REPORT } as never)).resolves.toBeDefined();
      expect(w.task('T')).toMatchObject({ status: 'done', reason: 'Joined, agenda sent' });
      expect(w.task('T').doneAt).toBeTruthy();
      expect(w.audit.log).toHaveBeenCalledWith('u-sam', 'update', 'task', 'T', expect.objectContaining({ changes: expect.arrayContaining(['status']) }));
      await expect(w.svc.update(SAM, 'T2', { status: 'in_progress' } as never)).resolves.toBeDefined();
    });
    it('the bulk close takes auto meeting tasks along, and the row offers Done', async () => {
      const w = world([plain(meeting), plain({ ...meeting, id: 'T2' })]);
      const res = await w.svc.bulkStatus(SAM, { ids: ['T', 'T2'], status: 'done', completion: REPORT });
      expect(res).toMatchObject({ changed: 2, refused: [] });
      const rows = (await world([plain(meeting)]).svc.list(SAM, {})) as Row[];
      expect(rows[0]).toMatchObject({ managedIn: null, allowedStatuses: expect.arrayContaining(['done']) });
    });
    it('a report-flow Management task: the person on it is still refused, a manager closes it and that is the approval', async () => {
      const visit = { id: 'V', tag: 'schedule_visit', type: 'manual', status: 'overdue' };
      const w = world([plain(visit)]);
      await expect(w.svc.update(SAM, 'V', { status: 'done' } as never)).rejects.toThrow(/Management page/);
      await expect(w.svc.update(MAX, 'V', { status: 'done', reason: 'Closed by manager', completion: REPORT } as never)).resolves.toBeDefined();
      expect(w.task('V')).toMatchObject({ status: 'done', approvedById: 'u-max' });
      expect(w.task('V').approvedAt).toBeTruthy();
    });
  });

  describe('a help-request task', () => {
    const REQ = { id: 'R1', requestNo: 'HR-00007', subject: 'Price approval', priority: 'normal', status: 'pending',
      requesterId: 'u-cara', recipientType: 'user', recipientUserId: 'u-sam', acceptedById: null };
    const helpTask = (over: Row = {}) => plain({ id: 'H', title: 'HR-00007 · Price approval', tag: 'help_request', helpRequestId: 'R1', createdById: 'u-cara', dealId: null, ...over });

    it('finished on the Tasks page, its request is completed too (the #461 sync still runs)', async () => {
      const w = world([helpTask()], [{ ...REQ }]);
      await w.svc.update(SAM, 'H', { status: 'done', completion: REPORT } as never);
      expect(w.task('H').status).toBe('done');
      expect(w.prisma.helpRequest.rows[0].status).toBe('completed');
    });
    it('started on the Tasks page, a pending request is accepted in the starter\'s name', async () => {
      const w = world([helpTask()], [{ ...REQ }]);
      await w.svc.update(SAM, 'H', { status: 'in_progress' } as never);
      expect(w.prisma.helpRequest.rows[0]).toMatchObject({ status: 'accepted', acceptedById: 'u-sam' });
    });
    it('cancelling it here is refused and the request is untouched', async () => {
      const w = world([helpTask()], [{ ...REQ }]);
      await expect(w.svc.update(SAM, 'H', { status: 'cancelled', reason: 'no' } as never)).rejects.toBeInstanceOf(BadRequestException);
      expect(w.task('H').status).toBe('pending');
      expect(w.prisma.helpRequest.rows[0].status).toBe('pending');
      expect(w.prisma.helpRequest.update).not.toHaveBeenCalled();
    });
    it('saving only its information moves nothing on the request', async () => {
      const w = world([helpTask()], [{ ...REQ }]);
      await w.svc.update(SAM, 'H', { description: 'more detail', status: 'pending' } as never);
      expect(w.prisma.helpRequest.update).not.toHaveBeenCalled();
    });
  });

  describe('a Management-assigned task', () => {
    const mt = (over: Row = {}) => plain({ id: 'M', title: 'Verify payment', type: 'manual', tag: 'verify_payment', dealId: null, createdById: 'u-max', ...over });

    it('cannot be finished here - not even by a manager - so approval is not bypassed', async () => {
      const w = world([mt({ status: 'submitted' })]);
      await expect(w.svc.update(MAX, 'M', { status: 'done' } as never)).rejects.toBeInstanceOf(BadRequestException);
      await expect(w.svc.update(SAM, 'M', { status: 'done' } as never)).rejects.toBeInstanceOf(BadRequestException);
      expect(w.task('M').status).toBe('submitted');
      expect(w.task('M').doneAt ?? null).toBeNull();
      // ...and the Management flow still closes it, with its approval recorded
      await w.mgmt.approve(MAX, 'M');
      expect(w.task('M')).toMatchObject({ status: 'done', approvedById: 'u-max' });
    });
    it('cannot be started here either: Start belongs to its Management page', async () => {
      const w = world([mt()]);
      await expect(w.svc.update(SAM, 'M', { status: 'in_progress' } as never)).rejects.toThrow(/Management page/);
      await w.mgmt.start(SAM, 'M');
      expect(w.task('M').status).toBe('in_progress');
    });
    it('its assignee may edit the notes, but not the due date - that is a manager\'s (as on its page)', async () => {
      const w = world([mt()]);
      await expect(w.svc.update(SAM, 'M', { description: 'called accounting' } as never)).resolves.toBeDefined();
      await expect(w.svc.update(SAM, 'M', { dueDate: '2026-12-24' } as never)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(w.svc.update(MAX, 'M', { dueDate: '2026-12-24' } as never)).resolves.toBeDefined();
    });
    it('a task cannot be pulled out of the flow by changing its type', async () => {
      const w = world([mt()]);
      await expect(w.svc.update(MAX, 'M', { tag: 'call' } as never)).rejects.toBeInstanceOf(ForbiddenException);
      expect(w.task('M').tag).toBe('verify_payment');
    });
    it('a submitted task of any kind is not closed here', async () => {
      const w = world([plain({ status: 'submitted' })]);
      await expect(w.svc.update(MAX, 'T', { status: 'done' } as never)).rejects.toThrow(/approve/);
    });
  });
});

describe('the list tells the page what each person may do', () => {
  it('canEdit, allowedStatuses and managedIn on every row', async () => {
    const w = world([
      plain(),
      plain({ id: 'M', tag: 'verify_payment', type: 'manual' }),
      plain({ id: 'H', tag: 'help_request', helpRequestId: 'R1', status: 'in_progress' }),
      plain({ id: 'X', assignedToId: 'e-max', assigneeIds: ['e-max'], createdById: 'u-max' }),
    ]);
    const rows = (await w.svc.list(SAM, {})) as Row[];
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get('T')).toMatchObject({ canEdit: true, allowedStatuses: ['in_progress', 'done', 'cancelled'], managedIn: null });
    expect(byId.get('M')).toMatchObject({ canEdit: true, allowedStatuses: [], managedIn: 'management' });
    expect(byId.get('H')).toMatchObject({ canEdit: true, allowedStatuses: ['done'], managedIn: 'help_request' });
    // This read someone else's row from HR's list, which used to hold every task in the company.
    // Since 2026-12-10 (owner: "every seller can only see this customer and agency list") only
    // management lists every task; HR lists the tasks it is on or assigned, so Max's is not there.
    // The "seen but not editable" answer is still pinned by canChangeTask above.
    const hr = new Map(((await w.svc.list(HANA, {})) as Row[]).map((r) => [r.id, r]));
    expect(hr.has('X')).toBe(false);
    const all = new Map(((await w.svc.list(MAX, {})) as Row[]).map((r) => [r.id, r]));
    expect(all.has('X')).toBe(true);
  });
});

describe('the Tasks page', () => {
  const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);
  const PAGE = fs.readFileSync(repo('web', 'src', 'pages', 'TasksPage.tsx'), 'utf8');
  const APPT = fs.readFileSync(repo('web', 'src', 'pages', 'AppointmentPage.tsx'), 'utf8');

  it('the status chip opens a menu of the moves the server allows', () => {
    expect(PAGE).toMatch(/setStatusMenu\(\{ anchor: e\.currentTarget, task: tk \}\)/);
    expect(PAGE).toMatch(/nextOf\(statusMenu\.task\)\.map\(\(s\) => \(/);
    expect(PAGE).toMatch(/const nextOf = \(tk: Task\): TaskStatus\[\] => tk\.allowedStatuses \?\? \[\];/);
    expect(PAGE).toMatch(/onClick=\{\(\) => chooseStatus\(statusMenu\.task, s\)\}/);
  });

  it('cancelling from the menu asks for the reason first', () => {
    const choose = PAGE.slice(PAGE.indexOf('const chooseStatus'), PAGE.indexOf('const statusText'));
    expect(choose).toMatch(/if \(to === 'cancelled'\) \{ setCancelReason\(''\); setCancelFor\(tk\); return; \}/);
  });

  it('the edit dialog has a Status field and sends it, with the reason when cancelling', () => {
    expect(PAGE).toMatch(/<TextField select label="Status" value=\{editForm\.status\}/);
    const save = PAGE.slice(PAGE.indexOf('const saveEdit'), PAGE.indexOf('const setStatus'));
    expect(save).toMatch(/body\.status = editForm\.status;/);
    expect(save).toMatch(/if \(editCancelling\) body\.reason = editForm\.reason\.trim\(\);/);
    // only what changed is sent - an unchanged assignee or date is not written again
    expect(save).toMatch(/editForm\.assignedToId !== editInitial\.assignedToId/);
  });

  it('a Management task links to its Management page instead of offering a status here', () => {
    expect(PAGE).toMatch(/statusMenu\?\.task\.managedIn === 'management'/);
    expect(PAGE).toMatch(/const managementPath = \(id: string\) => `\/management\/tasks\/\$\{id\}`;/);
    expect(PAGE).toMatch(/to=\{managementPath\(statusMenu\.task\.id\)\}/);
  });

  it('the pencil and the quick buttons follow canEdit / allowedStatuses', () => {
    expect(PAGE).toMatch(/\{canEditRow\(tk\) && \(\s*<Tooltip title=\{t\('tk\.editTooltip'\)\}>/);
    expect(PAGE).toMatch(/canEditRow\(tk\) && isOpen\(tk\.status\) && nextOf\(tk\)\.includes\('done'\)/);
    expect(PAGE).toMatch(/canEditRow\(tk\) && nextOf\(tk\)\.includes\('cancelled'\)/);
  });

  it('every change reloads the list AND the counters', () => {
    const load = PAGE.slice(PAGE.indexOf('const load = useCallback'), PAGE.indexOf('const loadFollowups'));
    // the counters are read by loadSummary, with what the tab on screen shows (owner, 2027-01-01)
    expect(load).toMatch(/void loadSummaryRef\.current\(\);/);
    const counters = PAGE.slice(PAGE.indexOf('const loadSummary = useCallback'), PAGE.indexOf('const load = useCallback'));
    expect(counters).toMatch(/api\.get<Summary>\('\/tasks\/summary', \{ params: tileFilters \}\)/);
    expect(counters).toMatch(/setSummaryOf\(\{ key: JSON\.stringify\(tileFilters\), data: s\.data \}\)/);
    expect(PAGE).toMatch(/await api\.patch\(`\/tasks\/\$\{id\}`, \{ status \}\); load\(\);/);
    const save = PAGE.slice(PAGE.indexOf('const saveEdit'), PAGE.indexOf('const setStatus'));
    expect(save).toMatch(/setEditOpen\(false\); setEditTask\(null\); load\(\);/);
  });

  it('open work is listed before Done and Cancelled', () => {
    expect(PAGE).toMatch(/\.sort\(\(a, b\) => Number\(!isOpen\(a\.status\)\) - Number\(!isOpen\(b\.status\)\)\)/);
  });

  it('the calendar\'s quick edit sends a reason when it cancels (the API now asks for one)', () => {
    expect(APPT).toMatch(/reason: cancelling \? reason\.trim\(\) : undefined/);
    expect(APPT).toMatch(/disabled=\{busy \|\| \(cancelling && !reason\.trim\(\)\)\}/);
  });
});
