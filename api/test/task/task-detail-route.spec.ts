import { readFileSync } from 'fs';
import { join } from 'path';
import { NotFoundException } from '@nestjs/common';
import { TaskService, canSeeTask } from '../../src/task/task.service';

/**
 * `GET /tasks/:id` (2026-11-18). The Activity panel - opened by clicking a task on the Sale Plan -
 * asked for it and the route did not exist: "Couldn't load activity details. Cannot GET
 * /api/tasks/...". Now it exists, and answers by the list's rule for whose tasks a person sees.
 */

type Row = Record<string, any>;

function svc(task: Row | null, me: Row = { id: 'e-me', teamId: 'team-1' }) {
  const s = Object.create(TaskService.prototype) as TaskService;
  (s as unknown as { prisma: unknown }).prisma = {
    task: { findUnique: async () => task },
    employee: { findUnique: async () => me },
  };
  return s;
}
const u = (role: string) => ({ id: 'u-me', role, activeRole: role }) as never;
const task = (over: Row = {}) => ({ id: 't1', title: 'Follow up deal: Mr. X', assignedToId: 'e-other', assigneeIds: [], assignedTo: { id: 'e-other', name: 'Other', teamId: 'team-2' }, ...over });

describe('the rule', () => {
  const me = { id: 'e-me', teamId: 'team-1' };

  it('a salesperson sees the tasks they are on - as owner or as one of several', () => {
    expect(canSeeTask('sales', me, task({ assignedToId: 'e-me' }))).toBe(true);
    expect(canSeeTask('sales', me, task({ assigneeIds: ['e-x', 'e-me'] }))).toBe(true);
    expect(canSeeTask('sales', me, task())).toBe(false);
    // a salesperson is not shown a team-mate's task, even in the same team
    expect(canSeeTask('sales', me, task({ assignedTo: { teamId: 'team-1' } }))).toBe(false);
  });

  it('a closer sees their team\'s tasks, or their own without a team', () => {
    expect(canSeeTask('closer', me, task({ assignedTo: { teamId: 'team-1' } }))).toBe(true);
    expect(canSeeTask('closer', me, task())).toBe(false);
    expect(canSeeTask('closer', { id: 'e-me', teamId: null }, task({ assignedTo: { teamId: null } }))).toBe(false);
    expect(canSeeTask('closer', { id: 'e-me', teamId: null }, task({ assignedToId: 'e-me' }))).toBe(true);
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
