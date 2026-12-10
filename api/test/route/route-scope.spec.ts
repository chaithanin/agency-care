import { ForbiddenException } from '@nestjs/common';
import { RouteService } from '../../src/route/route.service';

/**
 * Whose route `GET /route` draws (owner, 2026-12-10: "every seller can only see this customer and
 * agency list"). The route is a list of agency pins, so it follows the customer sight: a manager
 * anybody's, the leader set on a team (Team.leaderId) a member's, everybody else their own. Only a
 * role of exactly `sales` was held to their own before; a closer, staff or any other role could
 * name any employee — or none, for every plan of the day.
 */
const user = (role: string) => ({ id: 'u-me', role, activeRole: role }) as never;

function svc(o: { leads?: string[] | null; employee?: boolean } = {}) {
  const visitPlan = { findMany: jest.fn().mockResolvedValue([]) };
  const prisma: any = {
    visitPlan,
    employee: {
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue(o.employee === false ? null : { id: 'e-me', teamId: 't1' }),
      findMany: jest.fn().mockResolvedValue((o.leads ?? []).map((id) => ({ id, userId: `u-${id}` }))),
    },
    team: { findMany: jest.fn().mockResolvedValue(o.leads ? [{ id: 't1' }] : []) },
  };
  return { s: new RouteService(prisma), visitPlan };
}
const whose = (visitPlan: jest.Mock | any) => visitPlan.findMany.mock.calls[0][0].where.employeeId;

describe('GET /route', () => {
  it('a manager may draw anybody\'s, or every plan of the day', async () => {
    const a = svc();
    await a.s.planRoute(user('manager'), { date: '2026-12-10', employeeId: 'e-x' });
    expect(whose(a.visitPlan)).toBe('e-x');
    const b = svc();
    await b.s.planRoute(user('manager'), { date: '2026-12-10' });
    expect(whose(b.visitPlan)).toBeUndefined();
  });

  it('everybody else gets their own when they name nobody', async () => {
    for (const role of ['sales', 'closer', 'staff', 'read_only']) {
      const { s, visitPlan } = svc();
      await s.planRoute(user(role), { date: '2026-12-10' });
      expect(whose(visitPlan)).toBe('e-me');
    }
  });

  it('and is refused somebody else\'s — a closer included', async () => {
    for (const role of ['sales', 'closer', 'staff']) {
      const { s, visitPlan } = svc();
      await expect(s.planRoute(user(role), { date: '2026-12-10', employeeId: 'e-x' })).rejects.toThrow(ForbiddenException);
      expect(visitPlan.findMany).not.toHaveBeenCalled();
    }
  });

  it('the leader set on a team may draw a member\'s, and nobody outside it', async () => {
    const a = svc({ leads: ['e-me', 'e-mate'] });
    await a.s.planRoute(user('sales'), { date: '2026-12-10', employeeId: 'e-mate' });
    expect(whose(a.visitPlan)).toBe('e-mate');
    const b = svc({ leads: ['e-me', 'e-mate'] });
    await expect(b.s.planRoute(user('sales'), { date: '2026-12-10', employeeId: 'e-x' })).rejects.toThrow('That person is not on your team');
  });

  it('an account with no employee record is told so, rather than shown every plan', async () => {
    const { s, visitPlan } = svc({ employee: false });
    await expect(s.planRoute(user('staff'), { date: '2026-12-10' })).rejects.toThrow(ForbiddenException);
    expect(visitPlan.findMany).not.toHaveBeenCalled();
  });
});
