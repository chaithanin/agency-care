import * as fs from 'fs';
import * as path from 'path';
import {
  ADMIN_OR_CLOSER_ROLES, ROLE_RANK, can, effectiveRole, isAboveSales, isSalesOnly,
} from '../../src/common/role-access';
import {
  ROLE_RANK as WEB_RANK, can as webCan, effectiveRole as webEffective,
  isSalesOnly as webSalesOnly,
} from '../../../web/src/auth/roleAccess';

/**
 * The role switcher is a VIEW, not a grant. `switchRole` only accepts a role the account already
 * holds, so consulting both roles can never give anybody something they were not given — but
 * reading `activeRole` ALONE takes things away: an admin whose switcher sits at "sales" stops
 * being an admin, and admins commonly have no employee record, so the self-lookup that follows
 * throws rather than refusing politely.
 *
 * That bug was fixed in the visits module on 19 October and found in six more places the next day.
 */
describe('either role grants a permission', () => {
  it('a manager viewing as sales is still a manager', () => {
    expect(can({ role: 'manager', activeRole: 'sales' }, ADMIN_OR_CLOSER_ROLES)).toBe(true);
  });

  it('a salesperson who also holds manager, switched to manager, is a manager', () => {
    expect(can({ role: 'sales', activeRole: 'manager' }, ADMIN_OR_CLOSER_ROLES)).toBe(true);
  });

  it('a plain salesperson is not', () => {
    expect(can({ role: 'sales', activeRole: 'sales' }, ADMIN_OR_CLOSER_ROLES)).toBe(false);
  });

  it('nobody at all is not', () => {
    expect(can(null, ADMIN_OR_CLOSER_ROLES)).toBe(false);
    expect(can({}, ADMIN_OR_CLOSER_ROLES)).toBe(false);
  });

  it('an empty role never matches an empty entry in a list', () => {
    expect(can({ role: '', activeRole: '' }, ['' as string])).toBe(false);
  });
});

describe('self-scoping needs BOTH roles to say sales', () => {
  it('an admin viewing as sales is not scoped', () => {
    expect(isSalesOnly({ role: 'admin', activeRole: 'sales' })).toBe(false);
    expect(isAboveSales({ role: 'admin', activeRole: 'sales' })).toBe(true);
  });

  it('a real salesperson is scoped', () => {
    expect(isSalesOnly({ role: 'sales', activeRole: 'sales' })).toBe(true);
    expect(isSalesOnly({ role: 'sales' })).toBe(true);
  });

  it('leaves every other role exactly where it was', () => {
    // written as "is sales" rather than "is not a manager" on purpose
    for (const role of ['hr', 'marketing', 'support', 'read_only']) {
      expect(isSalesOnly({ role, activeRole: role })).toBe(false);
    }
  });

  it('treats nobody as scoped, which is the safe direction', () => {
    expect(isSalesOnly(null)).toBe(true);
  });
});

describe('one role string, when one is all that fits', () => {
  it('gives the more privileged of the two', () => {
    expect(effectiveRole({ role: 'admin', activeRole: 'sales' })).toBe('admin');
    expect(effectiveRole({ role: 'sales', activeRole: 'manager' })).toBe('manager');
  });

  it('an unknown role never out-ranks a known one', () => {
    expect(effectiveRole({ role: 'manager', activeRole: 'wizard' })).toBe('manager');
  });

  it('falls back when the person has no role at all', () => {
    expect(effectiveRole({})).toBe('sales');
    expect(effectiveRole(null, 'read_only')).toBe('read_only');
  });
});

describe('the server copy and the web copy agree', () => {
  it('rank the roles identically', () => {
    expect([...ROLE_RANK]).toEqual([...WEB_RANK]);
  });

  it('answer the same for every pair of roles', () => {
    const roles = [...ROLE_RANK, 'wizard', ''];
    for (const role of roles) {
      for (const activeRole of roles) {
        const u = { role, activeRole };
        expect(can(u, ADMIN_OR_CLOSER_ROLES)).toBe(webCan(u, ADMIN_OR_CLOSER_ROLES));
        expect(isSalesOnly(u)).toBe(webSalesOnly(u));
        expect(effectiveRole(u)).toBe(webEffective(u));
      }
    }
  });
});

describe('no gate decides on activeRole alone any more', () => {
  const SRC = path.join(__dirname, '..', '..', 'src');
  const read = (...p: string[]) => fs.readFileSync(path.join(SRC, ...p), 'utf8');

  it.each([
    ['common/visit-ownership.ts'],
    ['route/route.service.ts'],
    ['leave/leave.controller.ts'],
    ['agency-promotion/agency-promotion.controller.ts'],
    ['docs/docs.controller.ts'],
    ['customer-lead/customer-lead.controller.ts'],
  ])('%s asks the shared rule', (file) => {
    const src = read(...file.split('/'));
    // route.service.ts now asks the customer sight instead (owner, 2026-12-10): the closer role and
    // every other non-manager are held to their own route, a team leader to their team's.
    expect(src).toMatch(/from '\.\.?\/(\.\.\/)?common\/(role-access|customer-sight)'|from '\.\/role-access'/);
    // the three shapes that read the switcher instead of the permanent role
    expect(src).not.toMatch(/activeRole === 'sales'/);
    expect(src).not.toMatch(/includes\(\s*\w+\.user\.activeRole\s*\)/);
    expect(src).not.toMatch(/activeRole \?\? \w+\.role/);
  });

  it('the leave list now includes manager, which it never did', () => {
    // the old list was ['admin','super_admin','closer'] - a manager could not see the team's leave
    expect([...ADMIN_OR_CLOSER_ROLES]).toContain('manager');
    expect(read('leave', 'leave.controller.ts')).toContain('ADMIN_OR_CLOSER_ROLES');
  });
});
