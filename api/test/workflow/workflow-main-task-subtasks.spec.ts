import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { WorkflowService } from '../../src/workflow/workflow.service';
import { TaskService } from '../../src/task/task.service';
import { SALES_SELF_ONLY, assignsOthersAsSales } from '../../src/task/task-people.rules';
import {
  SUBTASKS_SELF_ONLY, SUBTASK_MAX, isSubtaskPlan, readSubtasks, subtaskNoticeBody, subtaskProgress, subtasksAsTemplateSteps, withoutSubtaskFields,
} from '../../src/workflow/workflow-subtasks.rules';
import { TASK_TEXT } from '../../src/task/task-texts';
import {
  EMPTY_START, EMPTY_SUBTASK, isMainTask, mainTaskPayload, rowsToSend, subtaskProblem, subtaskRowsFromSteps, subtasksSelfOnly,
} from '../../../web/src/utils/workflowStart';

/**
 * Workflow: a main task with titled sub-tasks (owner, 2026-12-15, feedback #12): "each sub-task has
 * its own date and person, appears in that person's schedule, and gets the existing notifications".
 *
 * A main task is a WorkflowInstance whose steps carry their own date and person; its sub-tasks are
 * real tasks, all created at the start through the workflow's own task creation and notification.
 * The real WorkflowService runs here against an in-memory Prisma: what reaches task.create is what
 * My Day, the calendars and the reminders read afterwards.
 */

type Row = Record<string, any>;

const STAFF: Row[] = [
  { id: 'e-ann', userId: 'u-ann', code: 'S01', name: 'Ann Lee', isActive: true, user: { role: 'sales', activeRole: 'sales', additionalRoles: [], isActive: true } },
  { id: 'e-bob', userId: 'u-bob', code: 'S02', name: 'Bob Ng', isActive: true, user: { role: 'sales', activeRole: 'sales', additionalRoles: [], isActive: true } },
  { id: 'e-max', userId: 'u-max', code: 'M01', name: 'Max Fox', isActive: true, user: { role: 'manager', activeRole: 'manager', additionalRoles: [], isActive: true } },
  { id: 'e-old', userId: 'u-old', code: 'S09', name: 'Old Hand', isActive: false, user: { role: 'sales', activeRole: 'sales', additionalRoles: [], isActive: true } },
];

function make() {
  const templates: Row[] = [];
  const instances: Row[] = [];
  const tasks: Row[] = [];
  const bell: Row[] = [];
  let seq = 0;
  const pick = (row: Row, select?: Row) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k]])) : row);
  const prisma: Row = {
    workflowTemplate: {
      create: jest.fn(async ({ data }: Row) => { const t = { id: `tpl-${++seq}`, isActive: true, ...data }; templates.push(t); return t; }),
      findUnique: jest.fn(async ({ where }: Row) => templates.find((t) => t.id === where.id) ?? null),
    },
    workflowInstance: {
      create: jest.fn(async ({ data }: Row) => { const i = { id: `wf-${++seq}`, createdAt: new Date('2099-12-01T03:00:00Z'), ...data }; instances.push(i); return i; }),
      findUnique: jest.fn(async ({ where }: Row) => instances.find((i) => i.id === where.id) ?? null),
      update: jest.fn(async ({ where, data }: Row) => Object.assign(instances.find((i) => i.id === where.id)!, data)),
    },
    task: {
      create: jest.fn(async ({ data }: Row) => { const t = { id: `t-${++seq}`, status: 'pending', ...data }; tasks.push(t); return t; }),
      findMany: jest.fn(async ({ where, select }: Row) => tasks.filter((t) => t.workflowInstanceId === where.workflowInstanceId).map((t) => pick(t, select))),
      findFirst: jest.fn(async ({ where }: Row) => tasks.find((t) => t.workflowInstanceId === where.workflowInstanceId && t.workflowStep === where.workflowStep) ?? null),
    },
    employee: {
      findUnique: jest.fn(async ({ where, select }: Row) => {
        const e = STAFF.find((s) => (where.id !== undefined ? s.id === where.id : s.userId === where.userId));
        return e ? pick(e, select) : null;
      }),
      findMany: jest.fn(async ({ where, select }: Row) => STAFF.filter((s) => !where?.id?.in || where.id.in.includes(s.id)).map((r) => pick(r, select))),
    },
    agency: { findUnique: jest.fn(async ({ where, select }: Row) => (where.id.startsWith('ag-') ? pick({ id: where.id, name: 'Sunrise', lineUserId: null }, select) : null)) },
    customerLead: { findUnique: jest.fn(async ({ where }: Row) => (where.id.startsWith('lead-') ? { id: where.id } : null)) },
    inAppNotification: { create: jest.fn(async ({ data }: Row) => { bell.push(data); return { id: `n-${++seq}`, ...data }; }) },
  };
  const gate = { isOn: jest.fn(async () => true), channelOn: jest.fn(async () => true) };
  const push = { sendToUser: jest.fn(async () => undefined) };
  const line = { pushTextFor: jest.fn(async () => true) };
  const svc = new WorkflowService(prisma as never, push as never, gate as never, line as never);
  return { svc, prisma, templates, instances, tasks, bell };
}

// far in the future, so "not in the past" holds whenever this runs
const SUBTASKS = [
  { title: 'Book the venue', dueDate: '2099-12-20', dueTime: '10:00', assigneeId: 'e-ann', tag: 'event' },
  { title: 'Print the flyers', dueDate: '2099-12-22', assigneeId: 'e-bob' },
  { title: 'Invite the agencies', dueDate: '2099-12-23', dueTime: '14:30', assigneeId: 'e-ann' },
];

describe('the rule (workflow-subtasks.rules.ts)', () => {
  const today = '2026-12-15';
  it('every sub-task needs a title, a real date from today on and a person; the time is optional HH:mm', () => {
    expect(readSubtasks([], today).error).toBe('Add at least one sub-task');
    expect(readSubtasks(undefined, today).error).toBe('Add at least one sub-task');
    expect(readSubtasks([{ dueDate: today, assigneeId: 'e' }], today).error).toBe('Sub-task 1 needs a title');
    expect(readSubtasks([{ title: 'A', assigneeId: 'e' }], today).error).toBe('Sub-task 1 ("A") needs a date');
    expect(readSubtasks([{ title: 'A', dueDate: '2026-02-30', assigneeId: 'e' }], today).error).toBe('Sub-task 1 ("A"): the date is not a real day');
    expect(readSubtasks([{ title: 'A', dueDate: '2026-12-14', assigneeId: 'e' }], today).error).toBe('Sub-task 1 ("A"): the date cannot be in the past');
    expect(readSubtasks([{ title: 'A', dueDate: today, dueTime: '25:00', assigneeId: 'e' }], today).error).toBe('Sub-task 1 ("A"): the time must be HH:mm');
    expect(readSubtasks([{ title: 'A', dueDate: today }], today).error).toBe('Sub-task 1 ("A") needs a person');
    expect(readSubtasks([{ title: 'A', dueDate: today, assigneeId: 'e', priority: 'whenever' }], today).error).toBe('Sub-task 1: unknown priority');
    expect(readSubtasks(Array.from({ length: SUBTASK_MAX + 1 }, () => ({ title: 'A', dueDate: today, assigneeId: 'e' })), today).error)
      .toBe(`A main task can have up to ${SUBTASK_MAX} sub-tasks`);
  });

  it('cleans what it keeps: trimmed, nothing empty, nothing it does not know', () => {
    expect(readSubtasks([{ title: '  Venue ', dueDate: today, dueTime: '', assigneeId: ' e-ann ', tag: '', junk: 'x' }], today))
      .toEqual({ steps: [{ title: 'Venue', dueDate: today, assigneeId: 'e-ann' }] });
  });

  it('a main task is a workflow whose EVERY step has a date and a person', () => {
    expect(isSubtaskPlan(SUBTASKS)).toBe(true);
    expect(isSubtaskPlan([SUBTASKS[0], { title: 'Step', offsetDays: 2 }])).toBe(false);
    expect(isSubtaskPlan([{ title: 'Old', assigneeRole: 'manager', offsetDays: 1 }])).toBe(false);
    expect(isSubtaskPlan([])).toBe(false);
    expect(isSubtaskPlan(null)).toBe(false);
  });

  it('a template keeps no person and no day; saved from a main task it keeps the spacing in days', () => {
    expect(withoutSubtaskFields({ title: 'A', dueDate: today, dueTime: '10:00', assigneeId: 'e', tag: 'call' })).toEqual({ title: 'A', tag: 'call' });
    expect(subtasksAsTemplateSteps(SUBTASKS, '2099-12-18')).toEqual([
      { title: 'Book the venue', tag: 'event', offsetDays: 2 },
      { title: 'Print the flyers', offsetDays: 2 },
      { title: 'Invite the agencies', offsetDays: 1 },
    ]);
  });

  it('finished = done or cancelled; all finished closes it - done if any was done, cancelled if none', () => {
    expect(subtaskProgress(['done', 'pending', 'cancelled'], 3)).toEqual({ finished: 2, status: 'active' });
    expect(subtaskProgress(['done', 'done', 'cancelled'], 3)).toEqual({ finished: 3, status: 'done' });
    expect(subtaskProgress(['cancelled', 'cancelled'], 2)).toEqual({ finished: 2, status: 'cancelled' });
  });

  it('the notification line says which main task and when, in English', () => {
    expect(subtaskNoticeBody('Year-end party', { dueDate: '2099-12-20', dueTime: '10:00' })).toBe('Sub-task of "Year-end party" · due 20 Dec 2099 10:00');
    expect(subtaskNoticeBody('Year-end party', { dueDate: '2099-12-22' })).toBe('Sub-task of "Year-end party" · due 22 Dec 2099');
    expect(TASK_TEXT.workflowSubtask('Year-end party', 2, 3)).toBe('Main task: Year-end party - sub-task 2 of 3');
  });
});

describe('starting a main task', () => {
  it('creates EVERY sub-task now, as a real task for its own person on its own day and time', async () => {
    const { svc, tasks, instances } = make();
    const inst = await svc.createInstance('u-max', { name: 'Year-end party', subtasks: SUBTASKS, assigneeIds: ['e-max'], agencyId: 'ag-7' });
    expect(tasks).toHaveLength(3);
    expect(tasks[0]).toMatchObject({
      title: 'Book the venue', assignedToId: 'e-ann', assigneeIds: ['e-ann'], dueTime: '10:00', tag: 'event', status: 'pending',
      workflowInstanceId: inst.id, workflowStep: 0, agencyId: 'ag-7', description: 'Main task: Year-end party - sub-task 1 of 3',
    });
    // a calendar day, the way every task stores it (Task.dueDate is @db.Date)
    expect(tasks[0].dueDate.toISOString()).toBe('2099-12-20T00:00:00.000Z');
    expect(tasks[1]).toMatchObject({ title: 'Print the flyers', assignedToId: 'e-bob', assigneeIds: ['e-bob'], dueTime: null, workflowStep: 1 });
    expect(tasks[1].dueDate.toISOString()).toBe('2099-12-22T00:00:00.000Z');
    expect(tasks[2]).toMatchObject({ assignedToId: 'e-ann', dueTime: '14:30', workflowStep: 2 });
    // the main task: the followers first, then each sub-task's person, so "their workflows" finds it
    expect(instances[0]).toMatchObject({ name: 'Year-end party', assignedToId: 'e-max', assigneeIds: ['e-max', 'e-ann', 'e-bob'], totalSteps: 3, currentStep: 0, status: 'active' });
    expect(isSubtaskPlan(instances[0].steps)).toBe(true);
  });

  it('each person is told about their own sub-task, with the task id, the main task and the due day; followers are told they were tagged', async () => {
    const { svc, bell, tasks } = make();
    await svc.createInstance('u-max', { name: 'Year-end party', subtasks: SUBTASKS, assigneeIds: ['e-max', 'e-bob'] });
    const taskNotes = bell.filter((n) => n.type === 'task_due');
    expect(taskNotes.map((n) => [n.userId, n.title, n.refId])).toEqual([
      ['u-ann', 'New task: Book the venue', tasks[0].id],
      ['u-bob', 'New task: Print the flyers', tasks[1].id],
      ['u-ann', 'New task: Invite the agencies', tasks[2].id],
    ]);
    expect(taskNotes[0]).toMatchObject({ body: 'Sub-task of "Year-end party" · due 20 Dec 2099 10:00', refType: 'task', link: '/task' });
    // tagged: the followers only (not the starter, u-max); Ann has only her sub-tasks
    expect(bell.filter((n) => n.type === 'workflow_tagged').map((n) => n.userId)).toEqual(['u-bob']);
  });

  it('nobody tagged: the first sub-task\'s person owns the main task', async () => {
    const { svc, instances } = make();
    await svc.createInstance('u-max', { name: 'Party', subtasks: [SUBTASKS[1], SUBTASKS[0]] });
    expect(instances[0]).toMatchObject({ assignedToId: 'e-bob', assigneeIds: ['e-bob', 'e-ann'] });
  });

  it('from a template: the template names it and is recorded; its own steps are not run', async () => {
    const { svc, instances, tasks } = make();
    const tpl = await svc.createTemplate('u-max', { name: 'Event prep', steps: [{ title: 'Only step', offsetDays: 0 }] });
    await svc.createInstance('u-max', { templateId: tpl.id, subtasks: SUBTASKS });
    expect(instances[0]).toMatchObject({ name: 'Event prep', templateId: tpl.id, totalSteps: 3 });
    expect(tasks.map((t) => t.title)).toEqual(['Book the venue', 'Print the flyers', 'Invite the agencies']);
  });

  it('is refused, with nothing written, for a bad sub-task, an unknown or departed person, or no title', async () => {
    const cases: [Row, RegExp][] = [
      [{ name: 'X', subtasks: [{ ...SUBTASKS[0], dueDate: '2000-01-01' }] }, /cannot be in the past/],
      [{ name: 'X', subtasks: [{ ...SUBTASKS[0], assigneeId: 'u-ann' }] }, /Unknown staff: u-ann/],
      [{ name: 'X', subtasks: [{ ...SUBTASKS[0], assigneeId: 'e-old' }] }, /Old Hand no longer works here/],
      [{ name: '  ', subtasks: SUBTASKS }, /Give the main task a title/],
      [{ name: 'X', subtasks: [] }, /Add at least one sub-task/],
    ];
    for (const [dto, words] of cases) {
      const { svc, tasks, instances } = make();
      const err = await svc.createInstance('u-max', dto).catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.message).toMatch(words);
      expect(tasks).toHaveLength(0);
      expect(instances).toHaveLength(0);
    }
  });
});

describe('finishing a main task', () => {
  it('a done sub-task makes nothing new: it counts, and the last one closes the main task', async () => {
    const { svc, tasks, instances } = make();
    const inst = await svc.createInstance('u-max', { name: 'Party', subtasks: SUBTASKS });
    tasks[1].status = 'done';
    await svc.advanceOnTaskDone(inst.id, 1);
    expect(tasks).toHaveLength(3);
    expect(instances[0]).toMatchObject({ currentStep: 1, status: 'active' });
    tasks[0].status = 'done';
    await svc.advanceOnTaskDone(inst.id, 0);
    tasks[2].status = 'cancelled';
    await svc.settleSubtasks(inst.id);
    expect(instances[0]).toMatchObject({ currentStep: 3, status: 'done' });
    expect(tasks).toHaveLength(3);
  });

  it('every sub-task cancelled: the main task is cancelled', async () => {
    const { svc, tasks, instances } = make();
    const inst = await svc.createInstance('u-max', { name: 'Party', subtasks: SUBTASKS.slice(0, 2) });
    for (const t of tasks) t.status = 'cancelled';
    await svc.settleSubtasks(inst.id);
    expect(instances[0]).toMatchObject({ currentStep: 2, status: 'cancelled' });
  });

  it('saved as a template: the titles and the spacing in days, nobody and no date', async () => {
    const { svc, templates } = make();
    const inst = await svc.createInstance('u-max', { name: 'Party', subtasks: SUBTASKS });
    await svc.saveInstanceAsTemplate('u-max', inst.id, {});
    // made on 2099-12-01 (Bangkok): the first sub-task is 19 days later
    expect(templates[0].steps).toEqual([
      { title: 'Book the venue', tag: 'event', offsetDays: 19 },
      { title: 'Print the flyers', offsetDays: 2 },
      { title: 'Invite the agencies', offsetDays: 1 },
    ]);
    expect(JSON.stringify(templates[0])).not.toMatch(/e-ann|e-bob|2099-12-2/);
  });
});

describe('workflows run step by step are as before', () => {
  const STEPS = [{ title: 'Call', tag: 'call', offsetDays: 0 }, { title: 'Visit', tag: 'visit', offsetDays: 2 }];

  it('a date or a person on the old `steps` field does not make a main task: one step at a time, for the tagged staff', async () => {
    const { svc, tasks, instances } = make();
    const inst = await svc.createInstance('u-max', {
      steps: STEPS.map((s) => ({ ...s, dueDate: '2099-12-20', assigneeId: 'e-bob' })), assigneeIds: ['e-ann'],
    });
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ title: 'Call', assignedToId: 'e-ann', assigneeIds: ['e-ann'], description: 'Workflow: Workflow - step 1' });
    expect(tasks[0]).not.toHaveProperty('dueTime');
    expect(instances[0].steps).toEqual(STEPS);
    tasks[0].status = 'done';
    await svc.advanceOnTaskDone(inst.id, 0);
    expect(tasks[1]).toMatchObject({ title: 'Visit', assignedToId: 'e-ann', workflowStep: 1 });
    expect(instances[0].currentStep).toBe(1);
  });

  it('a template never stores a person or a day', async () => {
    const { svc, templates } = make();
    await svc.createTemplate('u-max', { name: 'T', steps: [{ ...STEPS[0], dueDate: '2099-12-20', dueTime: '09:00', assigneeId: 'e-bob' }] as never });
    expect(templates[0].steps).toEqual([STEPS[0]]);
  });

  it('a cancelled step does not move a step-by-step workflow, as before', async () => {
    const { svc, tasks, instances } = make();
    const inst = await svc.createInstance('u-max', { steps: STEPS, assigneeIds: ['e-ann'] });
    tasks[0].status = 'cancelled';
    await svc.settleSubtasks(inst.id);
    expect(instances[0]).toMatchObject({ currentStep: 0, status: 'active' });
    expect(tasks).toHaveLength(1);
  });

  it('a cancelled task of a workflow asks the workflow to settle; a done one still advances it', () => {
    const src = readFileSync(join(__dirname, '../../src/task/task.service.ts'), 'utf8');
    expect(src).toContain("if (nextStatus === 'done' && task.workflowInstanceId != null && task.workflowStep != null) {");
    expect(src).toMatch(/if \(nextStatus === 'cancelled' && task\.workflowInstanceId != null\) \{[\s\S]{0,200}this\.workflow\.settleSubtasks\(instanceId\)\)\.catch\(\(\) => \{\}\);/);
  });
});

describe('the web side (utils/workflowStart.ts, WorkflowsPage)', () => {
  const today = '2026-12-15';
  const ann = { id: 'e-ann', name: 'Ann Lee' };

  it('a template\'s steps become rows on today plus the days counted so far, with nobody chosen', () => {
    expect(subtaskRowsFromSteps([{ title: 'A', offsetDays: 0 }, { title: 'B', tag: 'call', offsetDays: 2 }, { title: ' ', offsetDays: 9 }, { title: 'C', offsetDays: 1 }], today))
      .toEqual([
        { ...EMPTY_SUBTASK, title: 'A', dueDate: '2026-12-15' },
        { ...EMPTY_SUBTASK, title: 'B', tag: 'call', dueDate: '2026-12-17' },
        { ...EMPTY_SUBTASK, title: 'C', dueDate: '2026-12-18' },
      ]);
  });

  it('says what is missing in the server\'s own words', () => {
    const row = { ...EMPTY_SUBTASK, title: 'A', dueDate: today, person: ann };
    const cases: [typeof row[], unknown[]][] = [
      [[], []],
      [[{ ...row, title: '' }], [{ dueDate: today, assigneeId: 'e-ann' }]],
      [[{ ...row, dueDate: '' }], [{ title: 'A', assigneeId: 'e-ann' }]],
      [[{ ...row, dueDate: '2026-12-14' }], [{ title: 'A', dueDate: '2026-12-14', assigneeId: 'e-ann' }]],
      [[{ ...row, dueTime: '7:5' }], [{ title: 'A', dueDate: today, dueTime: '7:5', assigneeId: 'e-ann' }]],
      [[{ ...row, person: null }], [{ title: 'A', dueDate: today }]],
    ];
    for (const [rows, body] of cases) expect(subtaskProblem(rows, today)).toBe(readSubtasks(body, today).error);
    expect(subtaskProblem([row], today)).toBeNull();
  });

  it('posts the start fields with the sub-tasks; the server reads it as a main task', () => {
    const body = mainTaskPayload({ ...EMPTY_START, name: ' Party ' }, [
      { title: ' Venue ', dueDate: '2099-12-20', dueTime: '10:00', person: ann, tag: 'event' },
      { title: 'Flyers', dueDate: '2099-12-22', dueTime: '', person: { id: 'e-bob', name: 'Bob' }, tag: '' },
    ]);
    expect(body).toEqual({
      name: 'Party', entityType: 'general', entityId: undefined, assigneeIds: [], agencyId: undefined,
      subtasks: [
        { title: 'Venue', dueDate: '2099-12-20', dueTime: '10:00', assigneeId: 'e-ann', tag: 'event' },
        { title: 'Flyers', dueDate: '2099-12-22', assigneeId: 'e-bob' },
      ],
    });
    expect(readSubtasks(body.subtasks, today).steps).toEqual(body.subtasks);
    // the list tells a main task apart by the same rule as the server
    for (const steps of [SUBTASKS, [{ title: 'Old', offsetDays: 1 }], [], undefined]) expect(isMainTask(steps)).toBe(isSubtaskPlan(steps));
  });

  it('the page offers New main task to everyone who may start a workflow, and Run can make one from a template', () => {
    const page = readFileSync(join(__dirname, '../../../web/src/pages/WorkflowsPage.tsx'), 'utf8');
    expect(page).toContain('<Button variant="contained" startIcon={<PlaylistAddCheckIcon />} onClick={openMainTask}>New main task</Button>');
    expect(page).not.toMatch(/canManageTemplates && \([^)]*openMainTask/);
    expect(page).toContain('const sent = rowsToSend(mainRows, selfOnly, me);');
    expect(page).toContain("await api.post('/workflows/instances', mainTaskPayload(mainForm, sent));");
    expect(page).toContain('const runSent = rowsToSend(runRows, selfOnly, me);');
    expect(page).toContain('{ templateId: runTpl.id, ...mainTaskPayload(form, runSent) }');
    expect(page).toContain('<SubtaskRowsEditor rows={mainRows} onChange={setMainRows} employees={employees} today={today} fixedPerson={fixedPerson} />');
    // a sub-task's chip says its date, time and person
    expect(page).toMatch(/main \? `\$\{\(tk\.workflowStep \?\? 0\) \+ 1\}\. \$\{tk\.title\} · \$\{when \|\| '—'\} · \$\{empName\(tk\.assignedToId\)\}`/);
  });
});

describe('a seller gives sub-tasks only to themselves - the rule of every task (owner, 2026-12-16)', () => {
  const SELLER = { activeRole: 'sales' };
  const mine = SUBTASKS.map((st) => ({ ...st, assigneeId: 'e-ann' }));

  it('is ONE rule, task-people.rules.ts: acting as sales, only yourself; any other role, anyone', () => {
    expect(assignsOthersAsSales(SELLER, 'e-ann', ['e-ann', 'e-ann'])).toBe(false);
    expect(assignsOthersAsSales(SELLER, 'e-ann', ['e-ann', 'e-bob'])).toBe(true);
    expect(assignsOthersAsSales(SELLER, null, ['e-ann'])).toBe(true); // no staff record: nobody
    for (const activeRole of ['manager', 'admin', 'super_admin', 'closer']) {
      expect(assignsOthersAsSales({ activeRole }, 'e-max', ['e-ann', 'e-bob'])).toBe(false);
    }
    expect(SALES_SELF_ONLY).toBe('Sales can only create tasks for themselves');
  });

  it('ordinary task creation reads the same rule, with the same words as before', async () => {
    const svc = Object.create(TaskService.prototype) as TaskService;
    (svc as unknown as { prisma: unknown }).prisma = { employee: { findUnique: async () => ({ id: 'e-ann' }) } };
    const seller = { id: 'u-ann', role: 'sales', activeRole: 'sales' } as never;
    for (const dto of [{ title: 'x', assignedToId: 'e-bob' }, { title: 'x', assigneeIds: ['e-bob'] }]) {
      const err = await svc.create(seller, dto as never).catch((e) => e);
      expect(err).toBeInstanceOf(ForbiddenException);
      expect(err.message).toBe(SALES_SELF_ONLY);
    }
    const src = readFileSync(join(__dirname, '../../src/task/task.service.ts'), 'utf8');
    expect(src).toContain('if (assignsOthersAsSales(user, callerEmp.id, [assignedToId])) {');
    expect(src).toContain('if (assignsOthersAsSales(user, callerEmp.id, assigneeIds)) {');
    expect(src).not.toContain("user.activeRole === 'sales' && assign");
  });

  it('a seller giving a sub-task to somebody else is refused (403), and nothing is written', async () => {
    const { svc, tasks, instances, bell } = make();
    const err = await svc.createInstance('u-ann', { name: 'Party', subtasks: SUBTASKS }, SELLER).catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(err.message).toBe(SUBTASKS_SELF_ONLY);
    expect([tasks.length, instances.length, bell.length]).toEqual([0, 0, 0]);
  });

  it('a seller with every sub-task their own starts it; followers are not sub-tasks and stay as for any workflow', async () => {
    const { svc, tasks, instances } = make();
    await svc.createInstance('u-ann', { name: 'My week', subtasks: mine, assigneeIds: ['e-max'] }, SELLER);
    expect(tasks.map((t) => t.assignedToId)).toEqual(['e-ann', 'e-ann', 'e-ann']);
    expect(instances[0].assigneeIds).toEqual(['e-max', 'e-ann']);
  });

  it('a seller with no staff record gives sub-tasks to nobody', async () => {
    const { svc, tasks } = make();
    const err = await svc.createInstance('u-nobody', { name: 'X', subtasks: mine }, SELLER).catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(tasks).toHaveLength(0);
  });

  it('a manager, an admin, a super admin, a closer - or a manager viewing as manager - may give them to anyone', async () => {
    for (const activeRole of ['manager', 'admin', 'super_admin', 'closer']) {
      const { svc, tasks } = make();
      await svc.createInstance('u-max', { name: 'Party', subtasks: SUBTASKS }, { activeRole });
      expect(tasks.map((t) => t.assignedToId)).toEqual(['e-ann', 'e-bob', 'e-ann']);
    }
  });

  it('a manager acting as sales is a seller here too, exactly as for an ordinary task', async () => {
    const { svc, tasks } = make();
    const err = await svc.createInstance('u-max', { name: 'Party', subtasks: SUBTASKS }, { activeRole: 'sales' }).catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(tasks).toHaveLength(0);
  });

  it('a step-by-step workflow started by a seller is unchanged: it still tags anyone', async () => {
    const { svc, tasks } = make();
    await svc.createInstance('u-ann', { steps: [{ title: 'Call', offsetDays: 0 }], assigneeIds: ['e-bob'] }, SELLER);
    expect(tasks[0]).toMatchObject({ title: 'Call', assignedToId: 'e-bob' });
  });

  it('the controller passes the signed-in account along', () => {
    const ctl = readFileSync(join(__dirname, '../../src/workflow/workflow.controller.ts'), 'utf8');
    expect(ctl).toContain('return this.svc.createInstance(req.user.id, dto, req.user);');
  });

  describe('the web dialog', () => {
    const ann = { id: 'e-ann', name: 'Ann Lee' };
    it('a seller - by the active role, else the permanent one - has every row\'s person fixed to themselves', () => {
      expect(subtasksSelfOnly({ role: 'sales', activeRole: 'sales' })).toBe(true);
      expect(subtasksSelfOnly({ role: 'manager', activeRole: 'sales' })).toBe(true);
      expect(subtasksSelfOnly({ role: 'sales', activeRole: null })).toBe(true);
      for (const role of ['manager', 'admin', 'super_admin', 'closer']) expect(subtasksSelfOnly({ role, activeRole: role })).toBe(false);
      expect(subtasksSelfOnly({ role: 'sales', activeRole: 'manager' })).toBe(false);
      const rows = [{ ...EMPTY_SUBTASK, title: 'A', dueDate: '2099-12-20', person: { id: 'e-bob', name: 'Bob' } }, { ...EMPTY_SUBTASK, title: 'B', dueDate: '2099-12-21' }];
      expect(rowsToSend(rows, true, ann).map((r) => r.person)).toEqual([ann, ann]);
      expect(rowsToSend(rows, false, ann)).toBe(rows);
      // what a seller sends passes the server's rule
      const body = mainTaskPayload({ ...EMPTY_START, name: 'Mine' }, rowsToSend(rows, true, ann));
      expect(assignsOthersAsSales({ activeRole: 'sales' }, 'e-ann', body.subtasks.map((x) => x.assigneeId))).toBe(false);
    });

    it('the person picker is fixed and cannot be changed; new rows are theirs too', () => {
      const ed = readFileSync(join(__dirname, '../../../web/src/components/workflow/SubtaskRowsEditor.tsx'), 'utf8');
      expect(ed).toContain('value={fixed ? fixedPerson : r.person} disabled={fixed}');
      expect(ed).toContain("person: fixed ? fixedPerson : null }])}");
      const page = readFileSync(join(__dirname, '../../../web/src/pages/WorkflowsPage.tsx'), 'utf8');
      expect(page).toContain('const selfOnly = subtasksSelfOnly(user);');
      expect(page).toContain('const fixedPerson = selfOnly ? me : undefined;');
      expect(page).toContain('<SubtaskRowsEditor rows={runRows} onChange={setRunRows} employees={employees} today={today} fixedPerson={fixedPerson} />');
    });
  });
});
