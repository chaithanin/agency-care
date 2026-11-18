import { BadRequestException } from '@nestjs/common';
import { WorkflowService, agencyTaggedText } from '../../src/workflow/workflow.service';
import { cleanStepOwner, pickStepOwners, stepRole } from '../../src/workflow/workflow-step-owner.rules';
import { NOTIFICATIONS } from '../../src/notification-gate/registry';

/**
 * Workflow templates run under different staff (owner, 2026-11-18: "tag staff that need to follow
 * this workflow, tag agency that need to participate ... save it as a template so next time we can
 * use the same workflow but under different staff ... set it up under customer, staff, agency").
 *
 * The real WorkflowService against an in-memory Prisma: what reaches task.create and
 * inAppNotification.create is what every screen and every bell afterwards reads.
 */

type Row = Record<string, any>;

// Employee ids (e-*) and the logins they belong to (u-*): two different ids for one person.
const STAFF: Row[] = [
  { id: 'e-ann', userId: 'u-ann', code: 'S01', name: 'Ann Lee', isActive: true, user: { role: 'sales', activeRole: 'sales', additionalRoles: [], isActive: true } },
  { id: 'e-bob', userId: 'u-bob', code: 'S02', name: 'Bob Ng', isActive: true, user: { role: 'sales', activeRole: 'sales', additionalRoles: [], isActive: true } },
  { id: 'e-cat', userId: 'u-cat', code: 'S03', name: 'Cat Wu', isActive: true, user: { role: 'sales', activeRole: 'sales', additionalRoles: ['closer'], isActive: true } },
  { id: 'e-dan', userId: 'u-dan', code: 'S04', name: 'Dan Ho', isActive: true, user: { role: 'sales', activeRole: 'sales', additionalRoles: [], isActive: true } },
  { id: 'e-max', userId: 'u-max', code: 'M01', name: 'Max Fox', isActive: true, user: { role: 'manager', activeRole: 'manager', additionalRoles: [], isActive: true } },
  { id: 'e-old', userId: 'u-old', code: 'M02', name: 'Old Man', isActive: false, user: { role: 'manager', activeRole: 'manager', additionalRoles: [], isActive: true } },
];

// Agencies: two linked their LINE through the bot (Agency.lineUserId), one never did.
const AGENCIES: Row[] = [
  { id: 'ag-7', name: 'Sunrise Realty', lineUserId: 'L-ag7' },
  { id: 'ag-3', name: 'Bay Homes', lineUserId: 'L-ag3' },
  { id: 'ag-9', name: 'No Line Co', lineUserId: null },
];

function make(opts: { off?: string[] } = {}) {
  const off = opts.off ?? [];
  const templates: Row[] = [];
  const instances: Row[] = [];
  const tasks: Row[] = [];
  const bell: Row[] = [];
  let seq = 0;
  const pick = (row: Row, select?: Row) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k]])) : row);
  const inIds = (where: Row | undefined, row: Row) => !where?.id?.in || where.id.in.includes(row.id);

  const prisma: Row = {
    workflowTemplate: {
      create: jest.fn(async ({ data }: Row) => { const t = { id: `tpl-${++seq}`, isActive: true, ...data }; templates.push(t); return t; }),
      findUnique: jest.fn(async ({ where }: Row) => templates.find((t) => t.id === where.id) ?? null),
    },
    workflowInstance: {
      create: jest.fn(async ({ data }: Row) => { const i = { id: `wf-${++seq}`, ...data }; instances.push(i); return i; }),
      findUnique: jest.fn(async ({ where }: Row) => instances.find((i) => i.id === where.id) ?? null),
      update: jest.fn(async ({ where, data }: Row) => Object.assign(instances.find((i) => i.id === where.id)!, data)),
    },
    task: {
      create: jest.fn(async ({ data }: Row) => { const t = { id: `t-${++seq}`, ...data }; tasks.push(t); return t; }),
      findMany: jest.fn(async ({ where }: Row) => tasks.filter((t) => t.workflowInstanceId === where.workflowInstanceId)),
      findFirst: jest.fn(async ({ where }: Row) => tasks.find((t) => t.workflowInstanceId === where.workflowInstanceId && t.workflowStep === where.workflowStep) ?? null),
    },
    employee: {
      findUnique: jest.fn(async ({ where, select }: Row) => { const e = STAFF.find((s) => s.id === where.id); return e ? pick(e, select) : null; }),
      findMany: jest.fn(async ({ where, select }: Row) => {
        let rows = STAFF.filter((s) => inIds(where, s));
        if (where?.isActive !== undefined) rows = rows.filter((s) => s.isActive === where.isActive);
        if (where?.user?.OR) {
          const role = where.user.OR[0].role;
          rows = rows.filter((s) => s.user.isActive && (s.user.role === role || s.user.activeRole === role || s.user.additionalRoles.includes(role)));
        }
        return rows.map((r) => pick(r, select));
      }),
    },
    agency: {
      findUnique: jest.fn(async ({ where, select }: Row) => {
        const a = AGENCIES.find((x) => x.id === where.id) ?? (where.id.startsWith('ag-') ? { id: where.id, name: null, lineUserId: null } : null);
        return a ? pick(a, select) : null;
      }),
    },
    customerLead: { findUnique: jest.fn(async ({ where }: Row) => (where.id.startsWith('lead-') ? { id: where.id } : null)) },
    inAppNotification: { create: jest.fn(async ({ data }: Row) => { bell.push(data); return { id: `n-${++seq}`, ...data }; }) },
  };
  const gate = {
    isOn: jest.fn(async (k: string) => !off.includes(k)),
    channelOn: jest.fn(async () => true),
  };
  const push = { sendToUser: jest.fn(async () => undefined) };
  // the agency's own LINE — what reached it is what the agency read
  const line = { pushTextFor: jest.fn(async () => true) };
  const svc = new WorkflowService(prisma as never, push as never, gate as never, line as never);
  return { svc, prisma, templates, instances, tasks, bell, gate, line };
}

const STEPS = [
  { title: 'Call the customer', tag: 'call', offsetDays: 0 },
  { title: 'Manager approves', tag: 'other', offsetDays: 1, owner: 'role' as const, assigneeRole: 'manager' },
  { title: 'Visit', tag: 'visit', offsetDays: 2 },
];

describe('step owner rule', () => {
  const tagged = [STAFF[0], STAFF[2]];
  it('a step without owner - or with assigneeRole alone, which was never read - is the tagged staff', () => {
    expect(pickStepOwners({}, tagged, [])).toEqual(['e-ann', 'e-cat']);
    expect(pickStepOwners({ assigneeRole: 'manager' }, tagged, [{ id: 'e-max' }])).toEqual(['e-ann', 'e-cat']);
    expect(stepRole({ assigneeRole: 'manager' })).toBeNull();
  });
  it('a role step goes to the tagged staff who hold the role, by any of their roles', () => {
    expect(pickStepOwners({ owner: 'role', assigneeRole: 'closer' }, tagged, [{ id: 'e-max' }])).toEqual(['e-cat']);
  });
  it('no tagged holder → every active holder; no holder at all → the tagged staff, never nobody', () => {
    expect(pickStepOwners({ owner: 'role', assigneeRole: 'manager' }, tagged, [{ id: 'e-max' }])).toEqual(['e-max']);
    expect(pickStepOwners({ owner: 'role', assigneeRole: 'manager' }, tagged, [])).toEqual(['e-ann', 'e-cat']);
  });
  it('a role the list does not know is not a role step; saving drops a bad owner and keeps the rest', () => {
    expect(stepRole({ owner: 'role', assigneeRole: 'agency_user' })).toBeNull();
    expect(cleanStepOwner({ title: 'x', owner: 'role', assigneeRole: 'nope' } as Row)).toEqual({ title: 'x', assigneeRole: 'nope' });
    expect(cleanStepOwner({ title: 'x', owner: 'role', assigneeRole: 'manager' } as Row)).toEqual({ title: 'x', owner: 'role', assigneeRole: 'manager' });
  });
});

describe('one template, run under different staff', () => {
  it('two runs with two staff sets each get their own tasks, and the template names nobody', async () => {
    const { svc, templates, tasks } = make();
    const tpl = await svc.createTemplate('u-boss', { name: 'Onboard', category: 'agency', steps: STEPS });
    await svc.createInstance('u-boss', { templateId: tpl.id, assigneeIds: ['e-ann', 'e-bob'] });
    await svc.createInstance('u-boss', { templateId: tpl.id, assigneeIds: ['e-cat', 'e-dan'] });
    expect(tasks).toHaveLength(2);
    expect(tasks[0]).toMatchObject({ title: 'Call the customer', assignedToId: 'e-ann', assigneeIds: ['e-ann', 'e-bob'], workflowStep: 0 });
    expect(tasks[1]).toMatchObject({ title: 'Call the customer', assignedToId: 'e-cat', assigneeIds: ['e-cat', 'e-dan'], workflowStep: 0 });
    expect(tasks[0].workflowInstanceId).not.toBe(tasks[1].workflowInstanceId);
    expect(JSON.stringify(templates)).not.toMatch(/e-(ann|bob|cat|dan)/);
  });

  it('a role step goes to a manager although only salespeople were tagged; the next tagged step comes back to them', async () => {
    const { svc, tasks } = make();
    const tpl = await svc.createTemplate('u-boss', { name: 'Onboard', steps: STEPS });
    const inst = await svc.createInstance('u-boss', { templateId: tpl.id, assigneeIds: ['e-ann', 'e-bob'] });
    await svc.advanceOnTaskDone(inst.id, 0);
    expect(tasks[1]).toMatchObject({ title: 'Manager approves', assignedToId: 'e-max', assigneeIds: ['e-max'] }); // e-old is inactive
    await svc.advanceOnTaskDone(inst.id, 1);
    expect(tasks[2]).toMatchObject({ title: 'Visit', assignedToId: 'e-ann', assigneeIds: ['e-ann', 'e-bob'] });
  });

  it('a tagged closer takes the closer step instead of somebody untagged', async () => {
    const { svc, tasks } = make();
    await svc.createInstance('u-boss', { steps: [{ title: 'Close', owner: 'role', assigneeRole: 'closer' }], assigneeIds: ['e-ann', 'e-cat'] });
    expect(tasks[0]).toMatchObject({ assignedToId: 'e-cat', assigneeIds: ['e-cat'] });
  });

  it('a user id where an employee id belongs is refused, not turned into tasks nobody sees', async () => {
    const { svc, tasks } = make();
    await expect(svc.createInstance('u-boss', { steps: STEPS, assigneeIds: ['u-ann'] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.createInstance('u-boss', { steps: STEPS, assigneeIds: [] })).rejects.toBeInstanceOf(BadRequestException);
    expect(tasks).toHaveLength(0);
  });
});

describe('subject and agency', () => {
  it('a workflow for a customer with an agency taking part: every step task carries the agencyId', async () => {
    const { svc, tasks, instances } = make();
    const inst = await svc.createInstance('u-boss', {
      steps: STEPS, entityType: 'customer', entityId: 'lead-1', agencyId: 'ag-7', assigneeIds: ['e-ann'],
    });
    expect(instances[0]).toMatchObject({ entityType: 'customer', entityId: 'lead-1', agencyId: 'ag-7' });
    tasks[0].agencyId = null; // even if the first task lost it, the instance still knows
    await svc.advanceOnTaskDone(inst.id, 0);
    expect(tasks[1].agencyId).toBe('ag-7');
  });

  it('a workflow FOR an agency is that agency\'s, as before', async () => {
    const { svc, tasks } = make();
    await svc.createInstance('u-boss', { steps: STEPS, entityType: 'agency', entityId: 'ag-3', assigneeIds: ['e-bob'] });
    expect(tasks[0].agencyId).toBe('ag-3');
  });

  it('a subject that does not exist is refused', async () => {
    const { svc } = make();
    await expect(svc.createInstance('u-boss', { steps: STEPS, entityType: 'employee', entityId: 'u-ann', assigneeIds: ['e-ann'] }))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.createInstance('u-boss', { steps: STEPS, entityType: 'customer', entityId: 'nope', assigneeIds: ['e-ann'] }))
      .rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('Tagged on a Workflow', () => {
  it('is a switch on the Notification Center page, In-app only', () => {
    expect(NOTIFICATIONS.find((n) => n.key === 'workflow_tagged')).toMatchObject({ kind: 'auto', channels: ['In-app'] });
  });

  it('tells each tagged person once, by their login, and nobody else - not the starter, not the role step owner', async () => {
    const { svc, bell } = make({ off: ['task_assigned'] });
    // u-ann starts it and tags herself, Bob and Cat
    await svc.createInstance('u-ann', { steps: STEPS, assigneeIds: ['e-ann', 'e-bob', 'e-cat', 'e-bob'] });
    expect(bell.map((n) => [n.type, n.userId])).toEqual([['workflow_tagged', 'u-bob'], ['workflow_tagged', 'u-cat']]);
  });

  it('switch off → no tag notice; the step task is still announced under Task Assigned to Me', async () => {
    const { svc, bell } = make({ off: ['workflow_tagged'] });
    await svc.createInstance('u-boss', { steps: STEPS, assigneeIds: ['e-ann'] });
    expect(bell.map((n) => n.type)).toEqual(['task_due']);
  });
});

describe('older workflows', () => {
  it('an instance started before the new fields (no agencyId, steps with no owner) still advances to the same people', async () => {
    const { svc, instances, tasks } = make();
    instances.push({
      id: 'wf-legacy', templateId: null, name: 'Legacy', entityType: 'agency', entityId: 'ag-9',
      assignedToId: 'e-bob', assigneeIds: ['e-bob', 'e-dan'], status: 'active', currentStep: 0, totalSteps: 2,
      steps: [{ title: 'One', assigneeRole: 'manager' }, { title: 'Two', assigneeRole: 'manager' }], createdById: 'u-boss',
      // no agencyId column value
    });
    tasks.push({ id: 't-legacy', workflowInstanceId: 'wf-legacy', workflowStep: 0, assignedToId: 'e-bob', assigneeIds: ['e-bob', 'e-dan'], agencyId: 'ag-9', status: 'done' });
    await svc.advanceOnTaskDone('wf-legacy', 0);
    expect(tasks[1]).toMatchObject({ title: 'Two', assignedToId: 'e-bob', assigneeIds: ['e-bob', 'e-dan'], agencyId: 'ag-9', workflowStep: 1 });
    expect(instances[0].currentStep).toBe(1);
    await svc.advanceOnTaskDone('wf-legacy', 1);
    expect(instances[0].status).toBe('done');
  });
});

describe('save as template', () => {
  it('an ad-hoc workflow\'s steps become a template with nobody on it', async () => {
    const { svc, templates } = make();
    const inst = await svc.createInstance('u-boss', { name: 'One-off', steps: STEPS, entityType: 'customer', entityId: 'lead-1', assigneeIds: ['e-ann'] });
    const tpl = await svc.saveInstanceAsTemplate('u-boss', inst.id, {});
    expect(tpl).toMatchObject({ name: 'One-off', category: 'customer', createdById: 'u-boss' });
    expect(templates[0].steps.map((s: Row) => s.title)).toEqual(['Call the customer', 'Manager approves', 'Visit']);
    expect(templates[0].steps[1]).toMatchObject({ owner: 'role', assigneeRole: 'manager' });
    expect(JSON.stringify(templates[0])).not.toMatch(/e-ann|lead-1/);
  });
});

describe('Agency Tagged on a Workflow (to the agency itself)', () => {
  it('is a switch in "To Agencies", LINE only, OFF until the owner has read the text, and says it goes outside', () => {
    const def = NOTIFICATIONS.find((n) => n.key === 'workflow_agency_tagged');
    expect(def).toMatchObject({ kind: 'auto', section: 'To Agencies', channels: ['LINE'], defaultOn: false });
    expect(def!.description).toMatch(/OUTSIDE the company/);
    expect(def!.description).toMatch(/starts Off/);
    // the sample on the card is the text the code sends
    expect(def!.sample).toBe(agencyTaggedText('ABC Property', 'Onboarding', 'Ann Smith'));
  });

  it('switch on: the tagged agency is told once, on its own LINE, in English, naming the main owner', async () => {
    const { svc, line } = make();
    const inst = await svc.createInstance('u-boss', {
      name: 'Onboarding', steps: STEPS, entityType: 'customer', entityId: 'lead-1', agencyId: 'ag-7', assigneeIds: ['e-ann', 'e-bob'],
    });
    expect(line.pushTextFor).toHaveBeenCalledTimes(1);
    expect(line.pushTextFor).toHaveBeenCalledWith('workflow_agency_tagged', 'L-ag7',
      'Hello Sunrise Realty, Chaithanin has started "Onboarding" with you. Ann Lee will follow up with you on the next steps.');
    // advancing a step is not a new start: nothing more goes to the agency
    await svc.advanceOnTaskDone(inst.id, 0);
    expect(line.pushTextFor).toHaveBeenCalledTimes(1);
  });

  it('a workflow FOR an agency tells that agency - and no other agency, and no staff LINE', async () => {
    const { svc, line } = make();
    await svc.createInstance('u-boss', { steps: STEPS, entityType: 'agency', entityId: 'ag-3', assigneeIds: ['e-bob'] });
    expect((line.pushTextFor.mock.calls as unknown as unknown[][]).map((c) => c.slice(0, 2))).toEqual([['workflow_agency_tagged', 'L-ag3']]);
  });

  it('switch off (the default on a fresh install): nothing is sent to the agency', async () => {
    const { svc, line, gate } = make({ off: ['workflow_agency_tagged'] });
    await svc.createInstance('u-boss', { steps: STEPS, entityType: 'agency', entityId: 'ag-7', assigneeIds: ['e-ann'] });
    expect(gate.isOn).toHaveBeenCalledWith('workflow_agency_tagged');
    expect(line.pushTextFor).not.toHaveBeenCalled();
  });

  it('no agency taking part, or an agency that never linked LINE: nothing is sent and the workflow still starts', async () => {
    const { svc, line, tasks } = make();
    await svc.createInstance('u-boss', { steps: STEPS, entityType: 'customer', entityId: 'lead-1', assigneeIds: ['e-ann'] });
    await svc.createInstance('u-boss', { steps: STEPS, entityType: 'customer', entityId: 'lead-1', agencyId: 'ag-9', assigneeIds: ['e-ann'] });
    expect(line.pushTextFor).not.toHaveBeenCalled();
    expect(tasks).toHaveLength(2);
  });

  it('a failed LINE push does not stop the workflow', async () => {
    const { svc, line, tasks } = make();
    line.pushTextFor.mockRejectedValueOnce(new Error('LINE down') as never);
    await svc.createInstance('u-boss', { steps: STEPS, entityType: 'agency', entityId: 'ag-7', assigneeIds: ['e-ann'] });
    expect(tasks).toHaveLength(1);
  });

  it('the text falls back politely when the agency or the owner has no name', () => {
    expect(agencyTaggedText(null, 'Visit plan', null)).toBe('Hello, Chaithanin has started "Visit plan" with you. Our team will follow up with you on the next steps.');
  });
});
