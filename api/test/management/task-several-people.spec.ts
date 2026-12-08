import { readFileSync } from 'fs';
import { join } from 'path';
import { MGMT_TASKS, ManagementService, peopleOn } from '../../src/management/management.service';
import { seenTaskWhere } from '../../src/task/task-private.rules';

/**
 * One task, several people (owner, 2026-11-30: "add another person - a few people on the same task
 * assignment", plus a topic, a description and files).
 *
 * `Task.assigneeIds` already existed and the attachments rule already let anyone in it upload, but
 * the Management flow wrote only `[assignedToId]` and every list, count and notification read
 * `assignedToId` alone - so a second person could never be put on a task, nor would they have seen it.
 */

type Row = Record<string, any>;
const EMPS: Row[] = [
  { id: 'e-lead', name: 'Anna', userId: 'u-anna' },
  { id: 'e-two', name: 'Bob', userId: 'u-bob' },
  { id: 'e-three', name: 'Cid', userId: null }, // no login: on the task, told nothing
];

function make(task?: Row) {
  const created: Row[] = [];
  const updated: Row[] = [];
  const notified: { userId: string; title: string }[] = [];
  const queries: Row[] = [];
  const prisma = {
    task: {
      create: async (a: { data: Row }) => { created.push(a.data); return { id: 't-new', createdAt: new Date(), dueDate: null, ...a.data }; },
      findUnique: async () => task ?? null,
      update: async (a: { data: Row }) => { updated.push(a.data); return { ...task, ...a.data }; },
      findMany: async (a: Row) => { queries.push(a); return []; },
      findFirst: async () => null,
    },
    employee: {
      findMany: async (a: Row) => EMPS.filter((e) => (a.where?.id?.in ?? []).includes(e.id)),
      findFirst: async () => ({ id: 'e-boss', name: 'Nina' }),
      findUnique: async (a: Row) => EMPS.find((e) => e.id === a.where.id) ?? null,
      count: async (a: Row) => EMPS.filter((e) => (a.where?.id?.in ?? []).includes(e.id)).length,
    },
    user: { findMany: async () => [] },
    leaveRequest: { findMany: async () => [] },
  };
  const notify = { createInAppFor: async (_k: string, userId: string, title: string) => { notified.push({ userId, title }); } };
  return { svc: new ManagementService(prisma as never, notify as never, {} as never), created, updated, notified, queries };
}

const MANAGER = { id: 'u-boss', name: 'Nina', role: 'manager', activeRole: 'manager' } as never;
const SALES = { id: 'u-bob', name: 'Bob', role: 'sales', activeRole: 'sales' } as never;

describe('peopleOn - the one way everyone on a task is read', () => {
  it('lead first, no repeats, older rows with an empty list still have their lead', () => {
    expect(peopleOn({ assignedToId: 'a', assigneeIds: ['b', 'a', 'b'] })).toEqual(['a', 'b']);
    expect(peopleOn({ assignedToId: 'a', assigneeIds: [] })).toEqual(['a']);
    expect(peopleOn({ assignedToId: 'a', assigneeIds: null })).toEqual(['a']);
  });
});

describe('assigning one task to several people', () => {
  it('stores everybody, lead first, with the description', async () => {
    const { svc, created } = make();
    await svc.assign(MANAGER, { title: 'Prepare the launch', assignedToId: 'e-lead', assigneeIds: ['e-two', 'e-three', 'e-lead'], description: '  Book the hall.  ' });
    expect(created[0]).toMatchObject({ assignedToId: 'e-lead', assigneeIds: ['e-lead', 'e-two', 'e-three'], description: 'Book the hall.' });
  });

  it('tells each person with a login once, naming everyone on it', async () => {
    const { svc, notified } = make();
    await svc.assign(MANAGER, { title: 'Prepare the launch', assignedToId: 'e-lead', assigneeIds: ['e-two', 'e-three'] });
    expect(notified.map((n) => n.userId).sort()).toEqual(['u-anna', 'u-bob']);
  });

  it('refuses a person who does not exist, rather than a task with a ghost on it', async () => {
    const { svc, created } = make();
    await expect(svc.assign(MANAGER, { title: 'x', assignedToId: 'e-lead', assigneeIds: ['e-nobody'] })).rejects.toThrow(/not found/i);
    expect(created).toHaveLength(0);
  });

  it('still works with one person and no list, as every older caller sends it', async () => {
    const { svc, created } = make();
    await svc.assign(MANAGER, { title: 'x', assignedToId: 'e-lead' });
    expect(created[0]).toMatchObject({ assignedToId: 'e-lead', assigneeIds: ['e-lead'], description: null });
  });
});

describe('a shared task is everybody\'s', () => {
  it('My Tasks finds the tasks I am on, not only the ones I lead', async () => {
    const { svc, queries } = make();
    (svc as any).myEmployeeId = async () => 'e-two';
    await svc.myTasks(SALES);
    expect(queries[0].where).toMatchObject({ OR: [{ assignedToId: 'e-two' }, { assigneeIds: { has: 'e-two' } }] });
  });

  it('the task list for a non-manager does the same, and a search does not undo it', async () => {
    const { svc, queries } = make();
    (svc as any).myEmployeeId = async () => 'e-two';
    await svc.list(SALES, 'all', 'hall');
    expect(queries[0].where.AND).toEqual([
      MGMT_TASKS,
      seenTaskWhere({ userId: 'u-bob', employeeId: 'e-boss', reportIds: [] }), // not a task kept private from them
      { OR: [{ assignedToId: 'e-two' }, { assigneeIds: { has: 'e-two' } }] },
    ]);
    expect(queries[0].where.OR).toBeDefined(); // the search
  });

  it('approval tells everybody on it', async () => {
    const { svc, notified } = make({ id: 't1', title: 'Launch', status: 'submitted', assignedToId: 'e-lead', assigneeIds: ['e-lead', 'e-two'], report: {} });
    await svc.approve(MANAGER, 't1');
    expect(notified.filter((n) => /approved/i.test(n.title)).map((n) => n.userId).sort()).toEqual(['u-anna', 'u-bob']);
  });
});

describe('changing who is on it', () => {
  const TASK = { id: 't1', title: 'Launch', status: 'pending', assignedToId: 'e-lead', assigneeIds: ['e-lead', 'e-two'], description: null, dueDate: null };

  it('a new lead replaces the lead only - the others stay', async () => {
    const { svc, updated } = make(TASK);
    await svc.reassign(MANAGER, 't1', { assignedToId: 'e-three' });
    expect(updated[0]).toMatchObject({ assignedToId: 'e-three', assigneeIds: ['e-three', 'e-two'] });
  });

  it('adding someone keeps the lead, and only the new person is told', async () => {
    const { svc, updated, notified } = make({ ...TASK, assigneeIds: ['e-lead'] });
    await svc.reassign(MANAGER, 't1', { assigneeIds: ['e-two'] });
    expect(updated[0]).toMatchObject({ assignedToId: 'e-lead', assigneeIds: ['e-lead', 'e-two'] });
    expect(notified.map((n) => n.userId)).toEqual(['u-bob']);
  });

  it('a due-date change alone leaves the people alone', async () => {
    const { svc, updated } = make(TASK);
    await svc.reassign(MANAGER, 't1', { dueDate: '2026-12-01' });
    expect(updated[0].assigneeIds).toBeUndefined();
    expect(updated[0].assignedToId).toBeUndefined();
  });
});

describe('the screens', () => {
  const web = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
  const WIZ = web('pages', 'management', 'AssignTaskWizard.tsx');
  const DETAIL = web('pages', 'management', 'TaskDetailPage.tsx');

  it('the wizard asks for a topic, a description and files', () => {
    expect(WIZ).toMatch(/'Topic, description and files'/);
    expect(WIZ).toMatch(/label="Description"/);
    expect(WIZ).toMatch(/<PendingAttachments files=\{files\}/);
  });

  it('it sends everybody picked, lead first, and uploads the files once the task exists', () => {
    expect(WIZ).toMatch(/assignedToId: assignee\.employeeId, assigneeIds: people\.slice\(1\)/);
    expect(WIZ).toMatch(/uploadPending\('task', data\.id, files\)/);
  });

  it('several people can be picked', () => {
    expect(WIZ).toMatch(/onClick=\{\(\) => togglePerson\(m\)\}/);
    expect(WIZ).toMatch(/Make lead/);
  });

  it('the task page shows the description, the files and everyone on it', () => {
    expect(DETAIL).toMatch(/<Attachments entity="task" id=\{t\.id\}/);
    expect(DETAIL).toMatch(/t\.description \|\| 'No description was written for this task\.'/);
    expect(DETAIL).toMatch(/'Together with'/);
    expect(DETAIL).toMatch(/label="Add a person"/);
  });
});
