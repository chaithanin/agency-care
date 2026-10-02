import 'reflect-metadata';
import { SchedulingService } from '../../src/scheduling/scheduling.service';

/**
 * Seller Performance date range (owner, 2026-10-02).
 *
 * The two date boxes were on screen but never reached the server, so whatever you picked the figures
 * stayed on the current month. The window is tested here through the queries the service actually
 * sends, because that is what decides which visits are counted.
 */
const svc = () => {
  const visitPlan = { groupBy: jest.fn().mockResolvedValue([]), findMany: jest.fn().mockResolvedValue([]) };
  const db: any = {
    employee: { findMany: jest.fn().mockResolvedValue([
      { id: 'e1', name: 'Anna', code: 'S1', position: 'sales', inTraining: false, team: { name: 'A' }, user: { photoUrl: null } },
    ]) },
    visitPlan,
    agencyAssignment: { groupBy: jest.fn().mockResolvedValue([]), findMany: jest.fn().mockResolvedValue([]) },
    agency: { groupBy: jest.fn().mockResolvedValue([]) },
    monthlyPlan: { findMany: jest.fn().mockResolvedValue([]) },
  };
  return { s: new SchedulingService(db), db, visitPlan };
};

/** The window the "visits done" count was asked for. */
const windowOf = (visitPlan: any) => visitPlan.groupBy.mock.calls[0][0].where.planDate;
/** The year and month the monthly targets were looked up for. */
const targetMonth = (db: any) => db.monthlyPlan.findMany.mock.calls[0][0].where;

describe('the window a seller is measured over', () => {
  it('a chosen range is used, and its last day is included', async () => {
    const { s, visitPlan } = svc();
    await s.sellerPerformance('e1', undefined, undefined, '2026-08-19', '2026-08-21');
    expect(windowOf(visitPlan)).toEqual({
      gte: new Date('2026-08-19T00:00:00.000Z'),
      lt: new Date('2026-08-22T00:00:00.000Z'), // 21 Aug counts in full
    });
  });

  it('one day is a valid range', async () => {
    const { s, visitPlan } = svc();
    await s.sellerPerformance('e1', undefined, undefined, '2026-08-19', '2026-08-19');
    expect(windowOf(visitPlan)).toEqual({
      gte: new Date('2026-08-19T00:00:00.000Z'),
      lt: new Date('2026-08-20T00:00:00.000Z'),
    });
  });

  it('with no dates it is the whole month, as before', async () => {
    const { s, visitPlan } = svc();
    await s.sellerPerformance('e1', 2026, 8);
    expect(windowOf(visitPlan)).toEqual({
      gte: new Date('2026-08-01T00:00:00.000Z'),
      lt: new Date('2026-09-01T00:00:00.000Z'),
    });
  });

  it.each([
    ['only a start', '2026-08-19', undefined],
    ['only an end', undefined, '2026-08-21'],
    ['end before start', '2026-08-21', '2026-08-19'],
    ['not a date', 'last week', 'tomorrow'],
    ['empty', '', ''],
  ])('falls back to the month when the range is unusable — %s', async (_label, from, to) => {
    const { s, visitPlan } = svc();
    await s.sellerPerformance('e1', 2026, 8, from, to);
    expect(windowOf(visitPlan)).toEqual({
      gte: new Date('2026-08-01T00:00:00.000Z'),
      lt: new Date('2026-09-01T00:00:00.000Z'),
    });
  });

  it('targets come from the month the range starts in', async () => {
    const { s, db } = svc();
    await s.sellerPerformance('e1', undefined, undefined, '2026-08-19', '2026-09-05');
    expect(targetMonth(db)).toEqual({ year: 2026, month: 8 });
  });

  it('the agency coverage count uses the same window as the visit count', async () => {
    const { s, visitPlan } = svc();
    await s.sellerPerformance('e1', undefined, undefined, '2026-08-19', '2026-08-21');
    const windows = visitPlan.groupBy.mock.calls.map((c: any) => c[0].where.planDate);
    expect(windows.length).toBeGreaterThan(1);
    for (const w of windows) expect(w).toEqual(windows[0]);
  });
});
