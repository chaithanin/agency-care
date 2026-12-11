import { ForbiddenException } from '@nestjs/common';
import { TEAM_REQUEST_WHERE } from '../../src/task/agency-team-request.rules';
import { taskScopeFor, taskScopeWhere } from '../../src/task/task-sight';

/**
 * Whose tasks a person sees (task-sight.ts, owner 2026-12-10: "every seller can only see this
 * customer and agency list"). Only management is unscoped. Before, `GET /tasks` scoped `sales` and
 * `closer` by name and every other role fell through to every task in the company.
 */
const user = (role: string, activeRole = role) => ({ id: 'u-me', role, activeRole }) as never;

function prisma(o: { employee?: boolean; leads?: boolean } = {}) {
  return {
    employee: {
      findUnique: jest.fn().mockResolvedValue(o.employee === false ? null : { id: 'e-me', teamId: 't1' }),
      findFirst: jest.fn().mockResolvedValue(o.employee === false ? null : { id: 'e-me', teamId: 't1' }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    team: { findMany: jest.fn().mockResolvedValue(o.leads ? [{ id: 't1' }] : []) },
  } as any;
}

describe('task scope', () => {
  it('management is unscoped, by either role, and nothing is read to decide it', async () => {
    for (const u of [user('manager'), user('admin'), user('super_admin'), user('sales', 'manager')]) {
      const p = prisma();
      expect(await taskScopeFor(p, u)).toBeNull();
      expect(p.employee.findUnique).not.toHaveBeenCalled();
    }
  });

  it('a salesperson: the tasks they are on, and nothing they merely created', async () => {
    const s = (await taskScopeFor(prisma(), user('sales')))!;
    expect(taskScopeWhere(s)).toEqual({ OR: [{ assignedToId: 'e-me' }, { assigneeIds: { has: 'e-me' } }] });
  });

  it('every other role is scoped: on it, or assigned it — never every task', async () => {
    for (const role of ['staff', 'read_only', 'hr', 'marketing', 'support']) {
      const s = (await taskScopeFor(prisma(), user(role)))!;
      expect(taskScopeWhere(s)).toEqual({ OR: [
        { assignedToId: 'e-me' }, { assigneeIds: { has: 'e-me' } }, { createdById: { in: ['e-me', 'u-me'] } },
      ] });
    }
  });

  it('a closer also keeps the agency requests they sent (2026-12-08), but the role opens no team', async () => {
    const w = taskScopeWhere((await taskScopeFor(prisma(), user('closer')))!);
    expect(w.OR).toContainEqual({ createdById: 'e-me', AND: [TEAM_REQUEST_WHERE] });
    expect(JSON.stringify(w)).not.toContain('teamId');
  });

  it('the leader set on a team sees that team\'s tasks, whatever their role', async () => {
    const w = taskScopeWhere((await taskScopeFor(prisma({ leads: true }), user('sales')))!);
    expect(w.OR).toContainEqual({ assignedTo: { teamId: { in: ['t1'] } } });
  });

  it('a salesperson or closer with no employee record is refused, as before', async () => {
    await expect(taskScopeFor(prisma({ employee: false }), user('sales'))).rejects.toThrow(ForbiddenException);
    await expect(taskScopeFor(prisma({ employee: false }), user('closer'))).rejects.toThrow(ForbiddenException);
  });

  it('any other role with no employee record sees what it created, by user id — and nothing else', async () => {
    const w = taskScopeWhere((await taskScopeFor(prisma({ employee: false }), user('hr')))!);
    expect(w).toEqual({ OR: [{ createdById: { in: ['u-me'] } }] });
  });

  it('the calendar asks without the refusal, and a nobody matches nothing', async () => {
    const s = (await taskScopeFor(prisma({ employee: false }), user('sales'), { requireEmployee: false }))!;
    expect(taskScopeWhere(s)).toEqual({ id: { in: [] } });
  });
});
