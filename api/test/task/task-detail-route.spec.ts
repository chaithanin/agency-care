import { readFileSync } from 'fs';
import { join } from 'path';
import { NotFoundException } from '@nestjs/common';
import { TaskService, canSeeTask } from '../../src/task/task.service';
import type { TaskScope } from '../../src/task/task-sight';

/**
 * `GET /tasks/:id` (2026-11-18). The Activity panel - opened by clicking a task on the Sale Plan -
 * asked for it and the route did not exist: "Couldn't load activity details. Cannot GET
 * /api/tasks/...". Now it exists, and answers by the list's rule for whose tasks a person sees.
 */

type Row = Record<string, any>;

/** `leads`: the team this person is the leader SET ON (Team.leaderId), if any. */
function svc(task: Row | null, me: Row | null = { id: 'e-me', teamId: 'team-1' }, leads: string | null = null) {
  const s = Object.create(TaskService.prototype) as TaskService;
  (s as unknown as { prisma: unknown }).prisma = {
    task: { findUnique: async () => task },
    employee: { findUnique: async () => me, findFirst: async () => me, findMany: async () => [] },
    team: { findMany: async () => (leads ? [{ id: leads }] : []) },
  };
  return s;
}
const u = (role: string) => ({ id: 'u-me', role, activeRole: role }) as never;
const task = (over: Row = {}) => ({ id: 't1', title: 'Follow up deal: Mr. X', assignedToId: 'e-other', assigneeIds: [], createdById: 'e-other', assignedTo: { id: 'e-other', name: 'Other', teamId: 'team-2' }, ...over });

/*
 * Rewritten 2026-12-10 for the owner's rule ("every seller can only see this customer and agency
 * list"), now in task-sight.ts. Two things changed: the closer ROLE no longer opens the team they
 * belong to — the leader SET ON a team (Team.leaderId) sees it, whatever their role; and every role
 * that is not management is scoped. Before, only sales and closer were, and the rest (staff,
 * read_only, hr, marketing, support) fell through to every task.
 */
describe('the rule', () => {
  const scope = (over: Partial<TaskScope> = {}): TaskScope => ({ me: 'e-me', userId: 'u-me', ledTeamIds: [], created: false, asked: false, ...over });

  it('a salesperson sees the tasks they are on - as owner or as one of several', () => {
    const me = scope();
    expect(canSeeTask(me, task({ assignedToId: 'e-me' }))).toBe(true);
    expect(canSeeTask(me, task({ assigneeIds: ['e-x', 'e-me'] }))).toBe(true);
    expect(canSeeTask(me, task())).toBe(false);
    // a salesperson is not shown a team-mate's task, even in the same team
    expect(canSeeTask(me, task({ assignedTo: { teamId: 'team-1' } }))).toBe(false);
  });

  it('the leader set on a team sees its tasks; belonging to it is not enough', () => {
    expect(canSeeTask(scope({ ledTeamIds: ['team-1'] }), task({ assignedTo: { teamId: 'team-1' } }))).toBe(true);
    expect(canSeeTask(scope({ ledTeamIds: ['team-1'] }), task())).toBe(false);
    expect(canSeeTask(scope(), task({ assignedTo: { teamId: 'team-1' } }))).toBe(false);
  });

  it('a role that hands out work sees what it assigned, by employee or user id', () => {
    expect(canSeeTask(scope({ created: true }), task({ createdById: 'e-me' }))).toBe(true);
    expect(canSeeTask(scope({ created: true }), task({ createdById: 'u-me' }))).toBe(true);
    expect(canSeeTask(scope({ created: false }), task({ createdById: 'e-me' }))).toBe(false);
  });
});

describe('GET /tasks/:id', () => {
  it('management gets any task, with whom it is assigned to and its agency', async () => {
    for (const role of ['manager', 'super_admin', 'admin']) {
      await expect(svc(task()).get(u(role), 't1')).resolves.toMatchObject({ id: 't1', assignedTo: { name: 'Other' } });
    }
  });

  it('a salesperson gets their own, and "not found" for anybody else\'s', async () => {
    await expect(svc(task({ assignedToId: 'e-me' })).get(u('sales'), 't1')).resolves.toMatchObject({ id: 't1' });
    await expect(svc(task()).get(u('sales'), 't1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('every other role is scoped too — nobody below management falls through to every task', async () => {
    for (const role of ['staff', 'read_only', 'hr', 'marketing', 'closer']) {
      await expect(svc(task()).get(u(role), 't1')).rejects.toBeInstanceOf(NotFoundException);
      await expect(svc(task({ assigneeIds: ['e-me'] })).get(u(role), 't1')).resolves.toMatchObject({ id: 't1' });
    }
  });

  it('a closer sees a team-mate\'s task only as the leader set on the team', async () => {
    const mate = task({ assignedTo: { id: 'e-mate', name: 'Mate', teamId: 'team-1' } });
    await expect(svc(mate).get(u('closer'), 't1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc(mate, undefined, 'team-1').get(u('closer'), 't1')).resolves.toMatchObject({ id: 't1' });
    // and leading a team opens it whatever the role
    await expect(svc(mate, undefined, 'team-1').get(u('sales'), 't1')).resolves.toMatchObject({ id: 't1' });
  });

  it('a task that does not exist is the same answer', async () => {
    const missing = await svc(null).get(u('manager'), 'nope').catch((e) => e);
    const refused = await svc(task()).get(u('sales'), 't1').catch((e) => e);
    expect(missing.message).toBe(refused.message);
  });

  it('the route is declared after the fixed paths, so it does not swallow them', () => {
    const c = readFileSync(join(__dirname, '../../src/task/task.controller.ts'), 'utf8');
    const at = c.indexOf("@Get(':id')");
    expect(at).toBeGreaterThan(c.indexOf("@Get('summary')"));
    expect(at).toBeGreaterThan(c.indexOf("@Get('reminder-preview')"));
    expect(c).toContain("@Get('team-requests')");
    expect(at).toBeGreaterThan(c.indexOf("@Get('team-requests')"));
  });

  it('the Activity panel asks this route for a task', () => {
    const d = readFileSync(join(__dirname, '../../../web/src/components/ActivityDetailDialog.tsx'), 'utf8');
    expect(d).toContain("{ url: `/tasks/${realId}`, k: 'task' as const }");
  });
});
