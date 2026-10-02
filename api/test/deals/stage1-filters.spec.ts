import 'reflect-metadata';
import { DealsService } from '../../src/deals/deals.service';
import { BookingService } from '../../src/booking/booking.service';

/**
 * Stage 1 filters (owner, 2026-10-02) — management asked to "search from date to date" on bookings
 * and by project on closed deals. Tested through the query each service sends, because that is what
 * decides which records come back.
 */
const MGR = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as never;

// ── closed deals · project ───────────────────────────────────────────────
function dealsDb() {
  const booking = { findMany: jest.fn().mockResolvedValue([]) };
  const db: any = {
    dealStage: { findMany: jest.fn().mockResolvedValue([{ key: 'completed' }]) },
    booking,
    customerLead: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([]) },
    agency: { findMany: jest.fn().mockResolvedValue([]) },
    employee: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) },
    dealsSetting: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  const svc = new DealsService(db, { log: jest.fn() } as never, { emitChange: jest.fn() } as never, {} as never, {} as never);
  return { svc, booking };
}
const andOf = (booking: any) => booking.findMany.mock.calls[0][0].where.AND ?? [];

describe('closed deals — filter by project', () => {
  it('matches the unit’s project or a project the customer was interested in', async () => {
    const { svc, booking } = dealsDb();
    await svc.closedDeals(MGR, { project: 'Sky' });
    expect(andOf(booking)).toContainEqual({
      OR: [{ projectName: 'Sky' }, { interestedProjects: { has: 'Sky' } }],
    });
  });

  it('no project chosen means no project constraint', async () => {
    const { svc, booking } = dealsDb();
    await svc.closedDeals(MGR, {});
    expect(JSON.stringify(andOf(booking))).not.toContain('projectName');
  });

  it('project narrows alongside the other filters, it does not replace them', async () => {
    const { svc, booking } = dealsDb();
    await svc.closedDeals(MGR, { project: 'Sky', q: 'anna' });
    const and = andOf(booking);
    expect(and.some((c: any) => JSON.stringify(c).includes('projectName'))).toBe(true);
    expect(and.some((c: any) => JSON.stringify(c).includes('customerName'))).toBe(true);
  });
});

// ── bookings · date range ────────────────────────────────────────────────
function bookingDb() {
  const booking = { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) };
  const db: any = {
    booking,
    dealsSetting: { findUnique: jest.fn().mockResolvedValue(null) },
    dealStage: { findMany: jest.fn().mockResolvedValue([]) },
    agency: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const svc = new BookingService(db, { log: jest.fn() } as never, { emitChange: jest.fn() } as never);
  return { svc, booking };
}
const whereOf = (booking: any) => booking.findMany.mock.calls[0][0].where;

describe('bookings — filter from date to date', () => {
  it('a full range includes its last day', async () => {
    const { svc, booking } = bookingDb();
    await svc.list(MGR, { from: '2026-08-01', to: '2026-08-31' });
    expect(whereOf(booking).bookingDate).toEqual({
      gte: new Date('2026-08-01T00:00:00.000Z'),
      lt: new Date('2026-09-01T00:00:00.000Z'),
    });
  });

  it('either end on its own still narrows', async () => {
    let r = bookingDb();
    await r.svc.list(MGR, { from: '2026-08-01' });
    expect(whereOf(r.booking).bookingDate).toEqual({ gte: new Date('2026-08-01T00:00:00.000Z') });

    r = bookingDb();
    await r.svc.list(MGR, { to: '2026-08-31' });
    expect(whereOf(r.booking).bookingDate).toEqual({ lt: new Date('2026-09-01T00:00:00.000Z') });
  });

  it.each([['nonsense', 'last week'], ['empty', ''], ['wrong shape', '31/08/2026']])
  ('an unreadable date is ignored rather than returning nothing — %s', async (_label, bad) => {
    const { svc, booking } = bookingDb();
    await svc.list(MGR, { from: bad });
    expect(whereOf(booking).bookingDate).toBeUndefined();
  });

  it('no dates means no date constraint, exactly as before', async () => {
    const { svc, booking } = bookingDb();
    await svc.list(MGR, {});
    expect(whereOf(booking).bookingDate).toBeUndefined();
  });

  it('the date range sits beside the stage filter, not instead of it', async () => {
    const { svc, booking } = bookingDb();
    await svc.list(MGR, { status: 'completed', from: '2026-08-01', to: '2026-08-31' });
    const w = whereOf(booking);
    expect(w.status).toBe('completed');
    expect(w.bookingDate).toBeDefined();
    expect(w.deletedAt).toBeNull();
    expect(w.dataScope).toEqual({ not: 'legacy' });
  });
});
