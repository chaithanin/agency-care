import { isSelfScoped, isVisitManager, planAccess } from '../../src/visit/visit-access';

/**
 * Who is scoped to their own visits.
 *
 * Four places in visit.service asked this as `user.activeRole === 'sales'`. The role switcher is
 * a view, not a grant, so a manager or a closer who had switched their view to "sales" was forced
 * to create plans for themselves, saw only their own in the list, and was refused the report of a
 * visit that was not theirs. The owner asked for the opposite: a manager or closer may bring in
 * somebody from another team to do a visit report.
 */
/*
 * 2026-12-10 (owner: "every seller can only see this customer and agency list"): a closer is no
 * longer management here. They are scoped like any seller; leading a team (Team.leaderId) is what
 * widens anybody's scope to that team — see visit-access.ts `ledPlan`.
 */
describe('self-scoping reads the permanent role', () => {
  it('a manager is never scoped to their own work', () => {
    expect(isSelfScoped({ role: 'manager' })).toBe(false);
    expect(isSelfScoped({ role: 'admin' })).toBe(false);
    expect(isSelfScoped({ role: 'super_admin' })).toBe(false);
  });

  it('stays unscoped when the role switcher says sales', () => {
    // the whole bug: the switcher used to decide this
    expect(isSelfScoped({ role: 'manager' })).toBe(false);
  });

  it('a salesperson is scoped, and so is anyone else without a management role — a closer included', () => {
    for (const role of ['sales', 'staff', 'read_only', 'marketing', 'closer']) {
      expect(isSelfScoped({ role })).toBe(true);
    }
  });

  it('a team lead reads and writes their team\'s plans, and nobody else\'s', () => {
    const lead = { role: 'closer', employeeId: 'me', ledEmployeeIds: ['me', 'mate'] };
    expect(planAccess(lead, { employeeId: 'mate' })).toMatchObject({ read: true, write: true });
    expect(planAccess(lead, { employeeId: 'stranger' })).toMatchObject({ read: false, write: false });
    // the role alone opens nothing: the same closer, leading no team
    expect(planAccess({ role: 'closer', employeeId: 'me' }, { employeeId: 'mate' })).toMatchObject({ read: false, write: false });
  });

  it('an account with no role at all is scoped, which is the safe direction', () => {
    expect(isSelfScoped({ role: null })).toBe(true);
    expect(isSelfScoped({})).toBe(true);
  });

  it('agrees with the roles that already read and write every plan', () => {
    // one list, so widening one and not the other cannot happen again
    for (const role of ['manager', 'admin', 'super_admin']) {
      expect(isVisitManager(role)).toBe(true);
      expect(isSelfScoped({ role })).toBe(false);
      expect(planAccess({ role }, { employeeId: 'someone-else' })).toMatchObject({ read: true, write: true });
    }
  });

  it('does not accidentally admit an external account', () => {
    expect(isSelfScoped({ role: 'agency_user' })).toBe(true);
    expect(planAccess({ role: 'agency_user' }, { employeeId: 'x' }).read).toBe(false);
  });

  it('a salesperson still cannot write a plan that is not theirs', () => {
    expect(planAccess({ role: 'sales', employeeId: 'me' }, { employeeId: 'them' }))
      .toMatchObject({ read: false, write: false });
    expect(planAccess({ role: 'sales', employeeId: 'me' }, { employeeId: 'me' }))
      .toMatchObject({ read: true, write: true });
  });

  it('an attendee from another team reads but does not write', () => {
    const plan = { employeeId: 'them', attendees: [{ employeeId: 'me' }] };
    expect(planAccess({ role: 'sales', employeeId: 'me' }, plan))
      .toMatchObject({ read: true, write: false });
  });
});
