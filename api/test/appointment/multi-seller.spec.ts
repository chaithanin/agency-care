import 'reflect-metadata';
import { AppointmentController } from '../../src/appointment/appointment.controller';

/**
 * Several sellers at once on All Appointments (owner, 2026-10-02 - stage 2).
 *
 * The filter builder here carries a warning in its own comments: ownership, seller and search are
 * SEPARATE AND clauses, because a seller filter once replaced the non-admin ownership scope and let
 * people read records that were not theirs. A list of sellers has to obey the same rule, so what
 * these tests check is the shape of the query: the ownership clause must still be there, and the new
 * clause must sit beside it rather than in place of it.
 *
 * The builder is private, so it is reached the way the class itself does.
 */
type Built = { where: any; planStatusValid: boolean };
const build = (userId: string, isAdmin: boolean, o: Record<string, unknown>): Built =>
  (AppointmentController.prototype as never as {
    buildGuidedPlanWhere(u: string, a: boolean, o: Record<string, unknown>): Built;
  }).buildGuidedPlanWhere(userId, isAdmin, o);

describe('several sellers on the guided plan filter', () => {
  it('adds its own clause for a manager', () => {
    const { where } = build('u-mgr', true, { saleIds: ['u1', 'u2'] });
    expect(where.AND).toContainEqual({ employee: { userId: { in: ['u1', 'u2'] } } });
  });

  it('never replaces a non-admin ownership scope - the bug that was fixed once already', () => {
    const { where } = build('u-anna', false, { saleIds: ['u-bob', 'u-zoe'] });
    // Ownership is still there...
    expect(where.AND).toContainEqual({ employee: { userId: 'u-anna' } });
    // ...and the seller list is an extra condition, so the two intersect.
    expect(where.AND).toContainEqual({ employee: { userId: { in: ['u-bob', 'u-zoe'] } } });
    expect(where.AND.length).toBe(2);
  });

  it('leaves the single-seller parameter exactly as it was', () => {
    const { where } = build('u-mgr', true, { saleId: 'u9' });
    expect(where.AND).toContainEqual({ employee: { userId: 'u9' } });
  });

  it('adds nothing when no sellers were asked for', () => {
    const { where } = build('u-mgr', true, { saleIds: [] });
    expect(where.AND).toBeUndefined();
  });

  it('does the same for a list of staff ids, used by the export', () => {
    const { where } = build('u-anna', false, { employeeIds: ['e1', 'e2'] });
    expect(where.AND).toContainEqual({ employee: { userId: 'u-anna' } });
    expect(where.AND).toContainEqual({ employeeId: { in: ['e1', 'e2'] } });
  });

  it('keeps every other filter working beside it', () => {
    const from = new Date('2026-10-01T00:00:00.000Z');
    const to = new Date('2026-10-31T23:59:59.999Z');
    const { where } = build('u-mgr', true, {
      saleIds: ['u1'], agencyId: 'a1', status: 'done', fromBound: from, toBound: to,
    });
    expect(where.agencyId).toBe('a1');
    expect(where.planDate).toEqual({ gte: from, lte: to });
    expect(where.AND).toContainEqual({ employee: { userId: { in: ['u1'] } } });
  });
});
