import 'reflect-metadata';
import {
  MAX_ATTENDEES, appearsInReportOf, attendeeCountError, countVisitsOnce, normaliseAttendees, reportsFor,
} from '../../src/visit/visit-attendees.rules';

/**
 * Who else was at a visit, and how it is counted (owner, 5 October 2026).
 *
 * The owner was asked the question that decides whether this feature is useful or corrosive: does a
 * visit attended by two people count as two visits, or as one visit appearing in two reports? He
 * answered ONE visit in two reports.
 *
 * So the tests that matter here are not about storing a list of names. They are about the two
 * different questions the data has to answer without contradicting each other:
 *
 *   per person  -> what you owned plus what you attended
 *   company     -> each plan once, however many people were there
 *
 * Getting the second wrong doubles every company total, and the wrong figure looks perfectly
 * plausible, which is why it is pinned here.
 */

describe('cleaning a submitted list', () => {
  it('drops the plan owner, because they are the salesperson and not an "other person"', () => {
    const out = normaliseAttendees([{ employeeId: 'e-anna' }, { employeeId: 'e-mgr' }], 'e-anna');
    expect(out).toEqual([{ employeeId: 'e-mgr', role: null }]);
  });

  it('drops blanks and repeats, keeping the first mention of someone', () => {
    const out = normaliseAttendees(
      [{ employeeId: '' }, { employeeId: 'e-mgr', role: 'manager' }, { employeeId: 'e-mgr', role: 'closer' }, { employeeId: '  ' }],
      'e-anna',
    );
    expect(out).toEqual([{ employeeId: 'e-mgr', role: 'manager' }]);
  });

  it('turns an empty role into nothing rather than an empty string', () => {
    expect(normaliseAttendees([{ employeeId: 'e-mgr', role: '   ' }], 'e-anna')).toEqual([{ employeeId: 'e-mgr', role: null }]);
  });

  it('copes with nothing submitted at all', () => {
    expect(normaliseAttendees(undefined, 'e-anna')).toEqual([]);
  });

  it('refuses a list long enough to be a paste', () => {
    const many = Array.from({ length: MAX_ATTENDEES + 1 }, (_, i) => ({ employeeId: `e${i}` }));
    expect(attendeeCountError(many)).toMatch(/Up to 20/);
    expect(attendeeCountError(many.slice(0, MAX_ATTENDEES))).toBeNull();
  });
});

describe('whose report the visit appears in', () => {
  it('the salesperson who owns it, and whoever attended', () => {
    expect(reportsFor('e-anna', [{ employeeId: 'e-mgr' }, { employeeId: 'e-cleo' }]))
      .toEqual(['e-anna', 'e-mgr', 'e-cleo']);
  });

  it('never lists the owner twice, even if they were submitted as an attendee', () => {
    expect(reportsFor('e-anna', [{ employeeId: 'e-anna' }, { employeeId: 'e-mgr' }]))
      .toEqual(['e-anna', 'e-mgr']);
  });

  it('answers per person the same way', () => {
    const plan = { employeeId: 'e-anna', attendees: [{ employeeId: 'e-mgr' }] };
    expect(appearsInReportOf('e-anna', plan)).toBe(true);   // owner
    expect(appearsInReportOf('e-mgr', plan)).toBe(true);    // attended
    expect(appearsInReportOf('e-bob', plan)).toBe(false);   // neither
  });

  it('a plan with nobody else recorded still belongs to its salesperson', () => {
    expect(appearsInReportOf('e-anna', { employeeId: 'e-anna' })).toBe(true);
    expect(appearsInReportOf('e-mgr', { employeeId: 'e-anna' })).toBe(false);
  });
});

describe('the company figure', () => {
  it('counts a visit once however many people were there', () => {
    // What a per-person query legitimately returns: the same plan twice, once per person.
    const perPerson = [{ visitPlanId: 'vp1' }, { visitPlanId: 'vp1' }, { visitPlanId: 'vp2' }];
    expect(perPerson.length).toBe(3);        // adding these up is the mistake
    expect(countVisitsOnce(perPerson)).toBe(2);
  });

  it('is unchanged when nobody attended anything together', () => {
    expect(countVisitsOnce([{ visitPlanId: 'vp1' }, { visitPlanId: 'vp2' }])).toBe(2);
  });

  it('is zero for nothing, not NaN', () => {
    expect(countVisitsOnce([])).toBe(0);
  });

  it('agrees with the per-person view instead of contradicting it', () => {
    // One visit, two people. Each person's report shows it; the company counts it once.
    const plan = { visitPlanId: 'vp1', employeeId: 'e-anna', attendees: [{ employeeId: 'e-mgr' }] };
    const whose = reportsFor(plan.employeeId, plan.attendees);
    expect(whose).toHaveLength(2);
    expect(countVisitsOnce(whose.map(() => ({ visitPlanId: plan.visitPlanId })))).toBe(1);
  });
});
