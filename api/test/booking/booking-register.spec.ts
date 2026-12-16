import 'reflect-metadata';
import { Reflector } from '@nestjs/core';
import { ForbiddenException } from '@nestjs/common';
import { RolesGuard, ROLES_KEY } from '../../src/auth/guards';
import { BookingController } from '../../src/booking/booking.controller';
import { BookingService } from '../../src/booking/booking.service';
import { DealsController } from '../../src/deals/deals.controller';
import { DealsService } from '../../src/deals/deals.service';
import { BOOKING_REGISTER_ROLES, bookingListWhere, newestBookedFirst } from '../../src/booking/booking-list.rules';
import { LIST_CAP } from '../../src/common/capped-list';

/**
 * Booking (owner, 2026-12-09): "restriction sales team cannot enter this page only managment",
 * "clarify issue of booking and sold deals ... fix mean meaing of those", and "running numbers and
 * the newset unit on the top of the list".
 *
 * Held here: who the server lets in (the page's list, counts and writes, and the Sold tab), what
 * stays open for the pages that read units and the price list, that the chips count the list's own
 * deals, the order, and that a cut-off list says so.
 */

// ── who gets in ────────────────────────────────────────────────────────────────────────────────

const guard = new RolesGuard(new Reflector());
const as = (role: string) => ({ id: `u-${role}`, role, activeRole: role });
function allowed(cls: any, method: string, role: string, httpMethod = 'GET'): boolean {
  const handler = cls.prototype[method];
  const ctx = {
    getHandler: () => handler,
    getClass: () => cls,
    switchToHttp: () => ({ getRequest: () => ({ user: as(role), method: httpMethod, originalUrl: '/api/bookings', url: '/api/bookings' }) }),
  } as any;
  try { return guard.canActivate(ctx); } catch (e) { if (e instanceof ForbiddenException) return false; throw e; }
}

describe('the Booking page is management\'s', () => {
  it('management means manager, admin and super admin — not a closer', () => {
    expect([...BOOKING_REGISTER_ROLES]).toEqual(['manager', 'super_admin', 'admin']);
  });

  const REGISTER: [string, string][] = [
    ['list', 'GET'], ['summary', 'GET'], ['create', 'POST'], ['update', 'PATCH'],
    ['advance', 'POST'], ['revert', 'POST'], ['cancel', 'POST'],
  ];

  // #15 (owner, 2026-12-15): the list, the counts and the Sold tab are open to the sales team again,
  // each seller to the deals they are on (booking/booking-seller-sight.spec.ts). The writes are not.
  it('every write on it refuses sales and closers; the reads are the sales team\'s too since 2026-12-15', () => {
    for (const [m, verb] of REGISTER.filter(([, v]) => v !== 'GET')) {
      for (const role of ['sales', 'closer', 'staff', 'marketing', 'hr']) {
        expect([m, role, allowed(BookingController, m, role, verb)]).toEqual([m, role, false]);
      }
      for (const role of ['manager', 'admin', 'super_admin']) {
        expect([m, role, allowed(BookingController, m, role, verb)]).toEqual([m, role, true]);
      }
    }
    for (const [m] of REGISTER.filter(([, v]) => v === 'GET')) {
      for (const role of ['sales', 'closer', 'staff']) expect([m, role, allowed(BookingController, m, role)]).toEqual([m, role, true]);
      for (const role of ['marketing', 'hr']) expect([m, role, allowed(BookingController, m, role)]).toEqual([m, role, false]);
    }
  });

  it('the Sold tab is read by the sales team too; its Restore stays management\'s', () => {
    expect(allowed(DealsController, 'closed', 'sales')).toBe(true);
    expect(allowed(DealsController, 'closed', 'closer')).toBe(true);
    expect(allowed(DealsController, 'restore', 'sales', 'POST')).toBe(false);
    expect(allowed(DealsController, 'restore', 'closer', 'POST')).toBe(false);
    for (const m of ['closed', 'restore']) expect(allowed(DealsController, m, 'manager')).toBe(true);
  });

  it('what the Price List and the deal window read stays open to everybody signed in', () => {
    for (const m of ['units', 'unitProjects', 'priceListStats', 'quotaReport', 'unitPriceHistory', 'priceListFiles']) {
      expect(Reflect.getMetadata(ROLES_KEY, BookingController.prototype[m as keyof BookingController])).toBeUndefined();
      expect(allowed(BookingController, m, 'sales')).toBe(true);
    }
  });
});

// ── what the list and the chips count ──────────────────────────────────────────────────────────

describe('bookingListWhere — one definition for the list and its chips', () => {
  it('leaves out deleted deals and imported history, always', () => {
    expect(bookingListWhere({})).toEqual({ deletedAt: null, dataScope: { not: 'legacy' } });
  });

  it('floors on the start date as a Bangkok day, and the chosen dates on the booking date', () => {
    const w = bookingListWhere({ status: 'booking', from: '2026-08-01', to: '2026-08-31' }, '2026-06-01');
    expect(w.status).toBe('booking');
    expect(w.bookingDate).toEqual({ gte: new Date('2026-08-01T00:00:00.000Z'), lt: new Date('2026-09-01T00:00:00.000Z') });
    expect(w.createdAt).toEqual({ gte: new Date('2026-05-31T17:00:00.000Z') });
  });

  it('an unreadable start date or day is no filter, not an error', () => {
    const w = bookingListWhere({ from: '2026-02-30' }, 'soon');
    expect(w.bookingDate).toBeUndefined();
    expect(w.createdAt).toBeUndefined();
  });
});

describe('newestBookedFirst', () => {
  const row = (id: string, bookingDate: string | null, createdAt: string) => ({
    id, bookingDate: bookingDate ? new Date(`${bookingDate}T00:00:00.000Z`) : null, createdAt: new Date(createdAt),
  });

  it('puts the unit booked last on top, whenever it was keyed in', () => {
    const rows = [
      row('keyed-today-booked-last-month', '2026-11-05', '2026-12-09T03:00:00Z'),
      row('booked-last-week', '2026-12-02', '2026-12-02T03:00:00Z'),
      row('not-booked-yet-entered-yesterday', null, '2026-12-08T03:00:00Z'),
    ];
    expect(newestBookedFirst(rows).map((r) => r.id)).toEqual([
      'not-booked-yet-entered-yesterday', 'booked-last-week', 'keyed-today-booked-last-month',
    ]);
  });

  it('on the same booking day, the one entered later first; the input is not changed', () => {
    const rows = [row('a', '2026-12-01', '2026-12-01T02:00:00Z'), row('b', '2026-12-01', '2026-12-01T09:00:00Z')];
    expect(newestBookedFirst(rows).map((r) => r.id)).toEqual(['b', 'a']);
    expect(rows.map((r) => r.id)).toEqual(['a', 'b']);
  });
});

// ── the service ────────────────────────────────────────────────────────────────────────────────

const MGR = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as never;

function bookingDb(rows: any[] = [], startDate: string | null = '2026-06-01') {
  const booking = {
    findMany: jest.fn().mockResolvedValue(rows),
    groupBy: jest.fn().mockResolvedValue([{ status: 'booking', _count: { _all: 3 } }]),
  };
  const db: any = {
    booking,
    dealsSetting: { findUnique: jest.fn().mockResolvedValue(startDate ? { startDate } : null) },
    agency: { findMany: jest.fn().mockResolvedValue([]) },
    project: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([]) },
  };
  return { svc: new BookingService(db, { log: jest.fn() } as never, { emitChange: jest.fn() } as never, {} as never, {} as never), booking };
}

describe('the chips count the list\'s own deals', () => {
  it('summary asks with the same filter as the list, minus the stage', async () => {
    const { svc, booking } = bookingDb();
    await svc.list(MGR, { status: 'booking', from: '2026-08-01', to: '2026-08-31' });
    expect(await svc.summary(MGR, { from: '2026-08-01', to: '2026-08-31' })).toEqual({ booking: 3 });
    const listWhere = booking.findMany.mock.calls[0][0].where;
    const chipWhere = booking.groupBy.mock.calls[0][0].where;
    const { status, ...rest } = listWhere;
    expect(status).toBe('booking');
    expect(chipWhere).toEqual(rest);
    expect(chipWhere).toMatchObject({ deletedAt: null, dataScope: { not: 'legacy' } });
    expect(chipWhere.createdAt).toBeDefined();
  });
});

describe('the list says when it is cut off, and comes newest booked first', () => {
  const mk = (i: number) => ({
    id: `b${i}`, bookingDate: new Date(Date.UTC(2026, 0, 1 + (i % 300))), createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
    agencyId: null, projectId: null, saleId: null, projectName: null,
  });

  it('reads one more than the cap and reports it', async () => {
    const { svc, booking } = bookingDb(Array.from({ length: LIST_CAP.bookings + 1 }, (_, i) => mk(i)));
    const r = await svc.list(MGR, {});
    expect(booking.findMany.mock.calls[0][0].take).toBe(LIST_CAP.bookings + 1);
    expect(r).toMatchObject({ truncated: true, cap: LIST_CAP.bookings });
    expect(r.items).toHaveLength(LIST_CAP.bookings);
  });

  it('a list under the cap is not truncated, and is in booking order', async () => {
    const { svc } = bookingDb([mk(1), mk(5), mk(3)]);
    const r = await svc.list(MGR, {});
    expect(r.truncated).toBe(false);
    expect(r.items.map((b: any) => b.id)).toEqual(['b5', 'b3', 'b1']);
  });
});

describe('Sold leaves imported history out, like the other tabs', () => {
  it('closedDeals asks for operational deals only', async () => {
    const booking = { findMany: jest.fn().mockResolvedValue([]) };
    const db: any = {
      dealStage: { findMany: jest.fn().mockResolvedValue([{ key: 'completed' }]) },
      booking,
      customerLead: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      agency: { findMany: jest.fn().mockResolvedValue([]) },
      employee: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) },
      dealsSetting: { findUnique: jest.fn().mockResolvedValue(null) },
      mangoSale: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0), aggregate: jest.fn().mockResolvedValue({ _max: {} }) },
    };
    const svc = new DealsService(db, { log: jest.fn() } as never, { emitChange: jest.fn() } as never, {} as never, {} as never);
    await svc.closedDeals(MGR, {});
    expect(booking.findMany.mock.calls[0][0].where.dataScope).toEqual({ not: 'legacy' });
  });
});
