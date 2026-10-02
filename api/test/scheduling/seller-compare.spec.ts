import 'reflect-metadata';
import { SchedulingService } from '../../src/scheduling/scheduling.service';

/**
 * Several sellers side by side (owner, 2026-10-02 - stage 2).
 *
 * "See several sellers at once" is the most repeated ask in management's document and this page
 * could only ever show one. What these tests hold down is that the addition is an addition: the
 * single-seller figures, the week strip and the leaderboard have to come back exactly as they did
 * for a caller that asks for no comparison, because every existing caller is such a caller.
 *
 * They also hold down that a figure means the same thing in both places. If the comparison used the
 * plain rule while the single view used the seller's own monthly plan, two numbers on one screen
 * would disagree and the screen would be worse than no screen.
 */
const SELLERS = [
  { id: 'e1', name: 'Anna', code: 'S-001', position: 'sales', inTraining: false, team: { name: 'A' }, user: { photoUrl: 'https://x/a.jpg' } },
  { id: 'e2', name: 'Bob', code: 'S-002', position: 'sales', inTraining: false, team: null, user: { photoUrl: null } },
  { id: 'e3', name: 'Cleo', code: 'C-001', position: 'closer', inTraining: false, team: null, user: null },
];

function svc(over: Record<string, unknown> = {}) {
  const db: any = {
    employee: { findMany: jest.fn().mockResolvedValue(SELLERS) },
    visitPlan: {
      groupBy: jest.fn().mockResolvedValue([
        { employeeId: 'e1', _count: { _all: 7 } },
        { employeeId: 'e2', _count: { _all: 3 } },
      ]),
      findMany: jest.fn().mockResolvedValue([]),
    },
    agencyAssignment: {
      groupBy: jest.fn().mockResolvedValue([
        { employeeId: 'e1', _count: { _all: 4 } },
        { employeeId: 'e2', _count: { _all: 2 } },
      ]),
      findMany: jest.fn().mockResolvedValue([]),
    },
    agency: { groupBy: jest.fn().mockResolvedValue([{ addedById: 'e1', _count: { _all: 1 } }]) },
    // e1 has a monthly plan with its own targets; e2 has none, so e2 falls back to the rule.
    monthlyPlan: { findMany: jest.fn().mockResolvedValue([{ employeeId: 'e1', year: 2026, month: 10, visitTarget: 10, newAgencyTarget: 3 }]) },
    workCalendar: { findMany: jest.fn().mockResolvedValue([]) },
    ...over,
  };
  return new SchedulingService(db as never);
}

describe('comparing sellers', () => {
  it('returns nothing to compare when nobody was asked for', async () => {
    const out: any = await svc().sellerPerformance('e1', 2026, 10);
    expect(out.compare).toEqual([]);
  });

  it('leaves the single-seller view, the week and the leaderboard untouched', async () => {
    const alone: any = await svc().sellerPerformance('e1', 2026, 10);
    const withCompare: any = await svc().sellerPerformance('e1', 2026, 10, undefined, undefined, ['e1', 'e2']);
    expect(withCompare.selected).toEqual(alone.selected);
    expect(withCompare.kpis).toEqual(alone.kpis);
    expect(withCompare.pipeline).toEqual(alone.pipeline);
    expect(withCompare.leaderboard).toEqual(alone.leaderboard);
    expect(withCompare.week).toEqual(alone.week);
  });

  it('gives each asked-for seller their own figures, in the order asked', async () => {
    const out: any = await svc().sellerPerformance('e1', 2026, 10, undefined, undefined, ['e2', 'e1']);
    expect(out.compare.map((c: any) => c.name)).toEqual(['Bob', 'Anna']);
    expect(out.compare[1]).toMatchObject({
      employeeId: 'e1', code: 'S-001', visitsDone: 7, agencies: 4, newAgencies: 1,
      photoUrl: 'https://x/a.jpg',
    });
  });

  it('uses the seller own monthly plan for targets, and the rule when there is none', async () => {
    const out: any = await svc().sellerPerformance('e1', 2026, 10, undefined, undefined, ['e1', 'e2']);
    const [anna, bob] = out.compare;
    // Anna has a plan: target 10, so 7 of 10.
    expect(anna).toMatchObject({ visitTarget: 10, completionPct: 70, newAgencyTarget: 3 });
    // Bob has none: 2 agencies at the standard visits-per-agency rule.
    expect(bob.visitTarget).toBe(2 * 2);
    expect(bob.completionPct).toBe(75); // 3 of 4
  });

  it('agrees with the single-seller figures for the same person', async () => {
    const out: any = await svc().sellerPerformance('e1', 2026, 10, undefined, undefined, ['e1']);
    expect(out.compare[0].visitsDone).toBe(out.kpis.visitsDone);
    expect(out.compare[0].visitTarget).toBe(out.kpis.visitTarget);
    expect(out.compare[0].completionPct).toBe(out.kpis.completionPct);
  });

  it('ignores an id that is not a seller, rather than inventing a row for it', async () => {
    const out: any = await svc().sellerPerformance('e1', 2026, 10, undefined, undefined, ['e1', 'nobody']);
    expect(out.compare).toHaveLength(1);
    expect(out.compare[0].employeeId).toBe('e1');
  });

  it('shows zero rather than a blank for a seller with no activity', async () => {
    // A closer with no visits and no agencies: the comparison has to say 0, not leave a hole.
    const out: any = await svc().sellerPerformance('e1', 2026, 10, undefined, undefined, ['e3']);
    expect(out.compare[0]).toMatchObject({
      employeeId: 'e3', visitsDone: 0, agencies: 0, newAgencies: 0, visitTarget: 0, completionPct: 0,
      photoUrl: null,
    });
  });
});
