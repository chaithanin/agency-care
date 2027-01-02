import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { SchedulingService } from '../../src/scheduling/scheduling.service';
import {
  PERSON_TASKS, managementTasksWhere, meetingsWhere, newAgencyTargetOf, orderTasks, showsManagementWork, showsPersonWork, viewerMayReadTasks,
} from '../../src/scheduling/my-day-management.rules';
import { MGMT_TAGS, MGMT_TASKS } from '../../src/management/management.service';

/**
 * My Day for management (owner, 2026-12-04). Lennie (role admin, position Businessman) has no visit
 * plans, so her My Day was empty while her Management tasks lived elsewhere. Management now also
 * sees their Tasks and Meetings; everyone else's day is unchanged.
 */

describe('who counts as management - the Meetings / Documents rule', () => {
  it.each([
    [{ role: 'admin' }, 'businessman', true], // Lennie
    [{ role: 'admin' }, 'sales', true],
    [{ role: 'manager' }, null, true],
    [{ role: 'super_admin' }, null, true],
    [{ role: 'sales', activeRole: 'manager' }, 'sales', true],
    [{ role: 'sales' }, 'businessman', true],
    [{ role: 'sales' }, 'agency_support_manager', true],
    [{ role: 'sales' }, 'sales', false],
    [{ role: 'closer' }, 'closer', false],
    [null, 'sales', false],
  ])('%j with position %s → %s', (person, position, expected) => {
    expect(showsManagementWork(person as never, position)).toBe(expected);
  });
});

describe('who may see the task list on somebody\'s day - the task page\'s read rule', () => {
  it('the person themself and managers; a closer looking at a teammate does not', () => {
    expect(viewerMayReadTasks({ id: 'u1', role: 'sales' }, 'u1')).toBe(true);
    expect(viewerMayReadTasks({ id: 'boss', role: 'manager' }, 'u1')).toBe(true);
    expect(viewerMayReadTasks({ id: 'root', role: 'super_admin' }, 'u1')).toBe(true);
    expect(viewerMayReadTasks({ id: 'c1', role: 'closer' }, 'u1')).toBe(false);
  });
});

describe('whose work shows on somebody else\'s day (2027-01-01)', () => {
  it('management: the Management section; anybody else opened by another person: their own work; your own day: nothing extra', () => {
    expect(showsPersonWork(true, 'boss', 'u-s')).toBe(false); // the management section covers it
    expect(showsPersonWork(false, 'boss', 'u-s')).toBe(true);
    expect(showsPersonWork(false, 'u-s', 'u-s')).toBe(false); // a salesperson's own day is unchanged
  });

  it('their tasks are the manual ones, not the system\'s automatic reminders', () => {
    expect(PERSON_TASKS).toEqual({ type: 'manual' });
  });

  it.each([
    [5, 'businessman', 5],
    [0, 'businessman', 0], // a plan that says 0 says 0
    [null, 'businessman', null],
    [undefined, 'admin_manager', null],
    [null, 'sales', 2],
    [3, 'sales', 3],
    [null, null, null],
  ])('New Agency Target: plan %p, position %p -> %p', (plan, position, expected) => {
    expect(newAgencyTargetOf(plan as never, position as never, 2)).toBe(expected);
  });
});

describe('which tasks and meetings', () => {
  const lastDay = new Date('2026-12-04T00:00:00Z');
  const doneIn = { gte: new Date('2026-12-03T17:00:00Z'), lt: new Date('2026-12-04T17:00:00Z') };

  it('Management-board tasks the person is on: open and due by the last day (or undated), or done in the range', () => {
    const w: any = managementTasksWhere('emp-l', MGMT_TASKS, lastDay, doneIn);
    expect(w.AND[0]).toEqual(MGMT_TASKS);
    // not the system's automatic reminders, which have their own sections and pages
    expect(MGMT_TAGS).not.toContain('auto_call');
    expect(MGMT_TAGS).not.toContain('office_visit');
    expect(w.AND[1]).toEqual({ OR: [{ assignedToId: 'emp-l' }, { assigneeIds: { has: 'emp-l' } }] });
    const [open, done] = w.AND[2].OR;
    expect(open.status.in).toEqual(expect.arrayContaining(['pending', 'in_progress', 'waiting', 'submitted', 'overdue']));
    expect(open.status.in).not.toContain('done');
    expect(open.status.in).not.toContain('cancelled');
    expect(open.OR).toEqual([{ dueDate: null }, { dueDate: { lte: lastDay } }]);
    expect(done.status).toBe('done');
    expect(done.OR).toEqual([{ doneAt: doneIn }, { doneAt: null, updatedAt: doneIn }]);
  });

  it('meetings in the range that the person attends or recorded, never deleted ones', () => {
    const first = new Date('2026-12-01T00:00:00Z');
    expect(meetingsWhere('emp-l', 'user-l', first, lastDay)).toEqual({
      deletedAt: null,
      meetingDate: { gte: first, lte: lastDay },
      OR: [{ attendeeIds: { has: 'emp-l' } }, { createdById: 'user-l' }],
    });
  });

  it('late work first, most days late on top; then by due date; finished work last', () => {
    const today = new Date('2026-12-04T00:00:00Z');
    const d = (s: string) => new Date(`${s}T00:00:00Z`);
    const rows = [
      { id: 'done', status: 'done', dueDate: d('2026-12-01'), carryCount: 0 },
      { id: 'today', status: 'pending', dueDate: d('2026-12-04'), carryCount: 0 },
      { id: 'late1', status: 'pending', dueDate: d('2026-12-03'), carryCount: 0 },
      { id: 'late3', status: 'submitted', dueDate: d('2026-12-04'), carryCount: 3 }, // rolled forward 3 times
      { id: 'undated', status: 'in_progress', dueDate: null, carryCount: 0 },
    ];
    expect(orderTasks(rows, today).map((r) => r.id)).toEqual(['late3', 'late1', 'today', 'undated', 'done']);
  });
});

describe('SchedulingService.myDay', () => {
  const visibility = (userId: string) => ({ resolveTarget: async () => ({ userId }) }) as any;

  function prismaFor(emp: Record<string, unknown>) {
    return {
      employee: { findUnique: jest.fn().mockResolvedValue(emp) },
      visitPlan: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      dailySchedule: { findUnique: jest.fn().mockResolvedValue(null) },
      monthlyPlan: { findUnique: jest.fn().mockResolvedValue(null) },
      agencyAssignment: { count: jest.fn().mockResolvedValue(0) },
      officeVisit: { findMany: jest.fn().mockResolvedValue([]) },
      agency: { findMany: jest.fn().mockResolvedValue([]) },
      task: {
        findMany: jest.fn().mockResolvedValue([
          { id: 't-today', title: 'Pricelist artwork', status: 'pending', priority: 'medium', dueDate: new Date('2026-12-04T00:00:00Z'), carryCount: 0, customerName: null, projectName: null },
          { id: 't-late', title: 'Job description', status: 'submitted', priority: 'urgent', dueDate: new Date('2026-12-04T00:00:00Z'), carryCount: 2, customerName: null, projectName: 'Harmonia' },
        ]),
      },
      meeting: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'm1', type: 'weekly', title: 'Sales weekly', meetingDate: new Date('2026-12-04T00:00:00Z'), startTime: '09:30' },
        ]),
      },
    } as any;
  }
  const lennie = { id: 'emp-l', name: 'Lennie', code: 'CMO', position: 'businessman', userId: 'user-l', user: { role: 'admin', activeRole: 'admin' } };
  const seller = { id: 'emp-s', name: 'Sam', code: 'S1', position: 'sales', userId: 'user-s', user: { role: 'sales', activeRole: 'sales' } };

  it('a manager\'s own day carries their tasks (late first) and meetings', async () => {
    const prisma = prismaFor(lennie);
    const res: any = await new SchedulingService(prisma, {} as any, visibility('user-l'))
      .myDay('user-l', undefined, '2026-12-04', '2026-12-04', 'admin');
    expect(res.management.tasks.map((t: any) => t.id)).toEqual(['t-late', 't-today']);
    // rolled forward twice: at least 2 days late (more if this runs after 4 Dec)
    expect(res.management.tasks[0].overdueDays).toBeGreaterThanOrEqual(2);
    expect(res.management.tasks[0]).toMatchObject({ dueDate: '2026-12-04', priority: 'urgent', projectName: 'Harmonia' });
    expect(res.management.meetings).toEqual([{ id: 'm1', type: 'weekly', title: 'Sales weekly', meetingDate: '2026-12-04', startTime: '09:30' }]);
    // the queries are the rules' own
    expect(prisma.task.findMany.mock.calls[0][0].where.AND[0].AND[0]).toEqual(MGMT_TASKS);
    expect(prisma.meeting.findMany.mock.calls[0][0].where.OR).toEqual([{ attendeeIds: { has: 'emp-l' } }, { createdById: 'user-l' }]);
    // the visits, office visits and month numbers are still there, unchanged
    expect(res.visits).toEqual([]);
    expect(res.officeVisits).toEqual([]);
    expect(res.month).toBeDefined();
  });

  it('a salesperson\'s day is unchanged: no management key, and no extra query', async () => {
    const prisma = prismaFor(seller);
    const res: any = await new SchedulingService(prisma, {} as any, visibility('user-s'))
      .myDay('user-s', undefined, '2026-12-04', '2026-12-04', 'sales');
    expect(res).not.toHaveProperty('management');
    expect(prisma.task.findMany).not.toHaveBeenCalled();
    expect(prisma.meeting.findMany).not.toHaveBeenCalled();
  });

  it('a closer who may open a manager\'s day sees the meetings but not tasks they could not open', async () => {
    const prisma = prismaFor(lennie);
    const res: any = await new SchedulingService(prisma, {} as any, visibility('user-l'))
      .myDay('user-c', undefined, '2026-12-04', '2026-12-04', 'closer', 'user-l');
    expect(res.management.tasks).toBeNull();
    expect(res.management.meetings).toHaveLength(1);
    expect(prisma.task.findMany).not.toHaveBeenCalled();
  });

  // ── A manager picking a salesperson (owner, 2027-01-01: "the Tasks & Meetings tiles vanish") ──
  it('a manager looking at a salesperson gets THEIR tasks of any manual kind and meetings, as personWork', async () => {
    const prisma = prismaFor(seller);
    const res: any = await new SchedulingService(prisma, {} as any, visibility('user-s'))
      .myDay('user-boss', undefined, '2026-12-04', '2026-12-04', 'manager', 'user-s');
    // not the Management section: the page still calls the day "Sales"
    expect(res).not.toHaveProperty('management');
    expect(res.personWork.tasks.map((t: any) => t.id)).toEqual(['t-late', 't-today']);
    expect(res.personWork.meetings).toHaveLength(1);
    // the salesperson's own tasks, every manual kind - not the Management board's tags only
    const where = prisma.task.findMany.mock.calls[0][0].where;
    expect(where.AND[0].AND[0]).toEqual(PERSON_TASKS);
    expect(where.AND[0].AND[1]).toEqual({ OR: [{ assignedToId: 'emp-s' }, { assigneeIds: { has: 'emp-s' } }] });
    // and still without the tasks kept private from the manager
    expect(where.AND[1]).toBeDefined();
  });

  it('a closer looking at a teammate gets their meetings, but not tasks the closer could not open', async () => {
    const prisma = prismaFor(seller);
    const res: any = await new SchedulingService(prisma, {} as any, visibility('user-s'))
      .myDay('user-c', undefined, '2026-12-04', '2026-12-04', 'closer', 'user-s');
    expect(res.personWork.tasks).toBeNull();
    expect(res.personWork.meetings).toHaveLength(1);
    expect(prisma.task.findMany).not.toHaveBeenCalled();
  });

  it('the New Agency Target is the plan\'s, or the sales default for a salesperson only - never a made-up 2 for a manager', async () => {
    const boss: any = await new SchedulingService(prismaFor(lennie), {} as any, visibility('user-l'))
      .myDay('user-l', undefined, '2026-12-04', '2026-12-04', 'admin');
    expect(boss.month.newAgencyTarget).toBeNull();
    const sam: any = await new SchedulingService(prismaFor(seller), {} as any, visibility('user-s'))
      .myDay('user-s', undefined, '2026-12-04', '2026-12-04', 'sales');
    expect(sam.month.newAgencyTarget).toBe(2);
    const planned = prismaFor(lennie);
    planned.monthlyPlan.findUnique.mockResolvedValue({ newAgencyTarget: 5 });
    const withPlan: any = await new SchedulingService(planned, {} as any, visibility('user-l'))
      .myDay('user-l', undefined, '2026-12-04', '2026-12-04', 'admin');
    expect(withPlan.month.newAgencyTarget).toBe(5);
  });

  it('a failed task or meeting query empties that list and the day still loads', async () => {
    const prisma = prismaFor(lennie);
    prisma.task.findMany.mockRejectedValue(new Error('boom'));
    prisma.meeting.findMany.mockRejectedValue(new Error('relation "meetings" does not exist'));
    const res: any = await new SchedulingService(prisma, {} as any, visibility('user-l'))
      .myDay('user-l', undefined, '2026-12-04', '2026-12-04', 'admin');
    expect(res.management).toEqual({ tasks: [], meetings: [] });
    expect(res.visits).toEqual([]);
  });
});

describe('the page', () => {
  const page = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'MyDayPage.tsx'), 'utf8');
  const part = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'components', 'MyDayManagement.tsx'), 'utf8');

  it('draws the Tasks and Meetings only when the server sent them', () => {
    // the list reloads after a task's Update box changed it (owner, 2026-12-30, quick-task-update)
    // a manager's own, or the person picked when they are not management (personWork, 2027-01-01)
    expect(page).toContain('const dayWork = data.management ?? data.personWork ?? null;');
    expect(page).toMatch(/dayWork && <MyDayManagement work=\{dayWork\} management=\{!!data\.management\} onChanged=\{\(\) => void load\(\)\} \/>/);
  });

  it('each row opens the task or meeting itself; the task list is left out when it is null', () => {
    expect(part).toMatch(/nav\(`\/management\/tasks\/\$\{t\.id\}`\)/);
    expect(part).toMatch(/nav\(`\/management\/meetings\/\$\{m\.id\}`\)/);
    expect(part).toMatch(/\{tasks && \(/);
  });
});
