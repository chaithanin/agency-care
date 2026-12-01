import { approverRankError, mayApproveFor, personTier, roleTier } from '../../src/common/approver-rank';

/** Owner, 2026-12-01: nobody approves their own; someone higher does; a manager's goes to another manager. */

const p = (id: string, role: string, extra: Partial<{ activeRole: string; additionalRoles: string[] }> = {}) => ({ id, role, ...extra });

describe('roleTier / personTier', () => {
  it('three tiers: top (manager, admin, super_admin), closer, everyone else; outside accounts below all', () => {
    expect(['manager', 'admin', 'super_admin'].map(roleTier)).toEqual([3, 3, 3]);
    expect(roleTier('closer')).toBe(2);
    expect(['sales', 'staff', 'hr', 'marketing', 'read_only'].map(roleTier)).toEqual([1, 1, 1, 1, 1]);
    expect(roleTier('agency_user')).toBe(0);
    expect(roleTier(null)).toBe(0);
  });

  it('a person is as senior as the most senior role they hold', () => {
    expect(personTier(p('u', 'sales', { additionalRoles: ['manager'] }))).toBe(3);
    expect(personTier(p('u', 'staff', { activeRole: 'closer' }))).toBe(2);
  });
});

describe('approverRankError', () => {
  it('never your own request - whatever your role', () => {
    for (const role of ['manager', 'admin', 'super_admin', 'closer', 'sales']) {
      expect(approverRankError(p('u1', role), p('u1', role))).toMatch(/own request/);
    }
  });

  it('a manager\'s request: another top-tier person yes, a closer no', () => {
    expect(mayApproveFor(p('u2', 'manager'), p('u1', 'manager'))).toBe(true);
    expect(mayApproveFor(p('u2', 'super_admin'), p('u1', 'manager'))).toBe(true);
    expect(mayApproveFor(p('u2', 'admin'), p('u1', 'manager'))).toBe(true);
    expect(approverRankError(p('u2', 'closer'), p('u1', 'manager'))).toMatch(/another manager/);
  });

  it('a closer\'s request: the top tier only - not another closer', () => {
    expect(mayApproveFor(p('u2', 'manager'), p('u1', 'closer'))).toBe(true);
    expect(approverRankError(p('u2', 'closer'), p('u1', 'closer'))).toMatch(/more senior/);
  });

  it('a staff member\'s request: a closer or the top tier; not a colleague', () => {
    expect(mayApproveFor(p('u2', 'closer'), p('u1', 'sales'))).toBe(true);
    expect(mayApproveFor(p('u2', 'manager'), p('u1', 'staff'))).toBe(true);
    expect(mayApproveFor(p('u2', 'sales'), p('u1', 'staff'))).toBe(false);
  });

  it('a junior role held too does not lower the requester: a closer cannot approve a manager-by-additional-role', () => {
    expect(mayApproveFor(p('u2', 'closer'), p('u1', 'sales', { additionalRoles: ['manager'] }))).toBe(false);
  });

  it('an approver acts with the most senior role they hold', () => {
    expect(mayApproveFor(p('u2', 'sales', { additionalRoles: ['manager'] }), p('u1', 'closer'))).toBe(true);
  });

  it('a requester with no login: only the tier half applies', () => {
    expect(mayApproveFor(p('u2', 'closer'), { id: null, role: 'sales' })).toBe(true);
    expect(mayApproveFor(p('u2', 'closer'), { id: null, role: 'closer' })).toBe(false);
  });
});
