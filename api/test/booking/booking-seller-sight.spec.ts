import 'reflect-metadata';
import { Reflector } from '@nestjs/core';
import { ForbiddenException } from '@nestjs/common';
import { RolesGuard } from '../../src/auth/guards';
import { BookingController } from '../../src/booking/booking.controller';
import { BookingService } from '../../src/booking/booking.service';
import { DealsController } from '../../src/deals/deals.controller';
import { DealsService } from '../../src/deals/deals.service';
import {
  BOOKED_STAGES, BOOKING_READ_ROLES, BOOKING_REGISTER_ROLES, bookedMoveWhere, bookedOn, bookingPageSightWhere, bookingPrice,
  bookingUnits, pickedUnitIds, type UnitRow,
} from '../../src/booking/booking-list.rules';

/**
 * #15 (owner, 2026-12-15): sellers may open the Booking page again - "each seller sees ONLY the deals
 * they are on (as seller or closer); team leaders (Team.leaderId) see their team's deals; management
 * sees everything". Every Booking read a seller can now reach filters on the SERVER, which is what
 * this file holds: a seller asking the list, the stage counts or the Sold tab never gets another
 * seller's booking back, whatever the page shows or hides.
 *
 * The database below answers `where` for real (a small evaluator over the shapes these services
 * build), so the test reads what a seller would receive, not only the query that was sent.
 */

// ── the people ─────────────────────────────────────────────────────────────────────────────────
//   Alice  sales, team t1        Bob   sales, team t2
//   Carol  closer, LEADS t1      Dan   sales, team t1           Mia   manager
const EMPLOYEES = [
  { id: 'e-alice', userId: 'u-alice', teamId: 't1', isActive: true },
  { id: 'e-bob', userId: 'u-bob', teamId: 't2', isActive: true },
  { id: 'e-carol', userId: 'u-carol', teamId: 't1', isActive: true },
  { id: 'e-dan', userId: 'u-dan', teamId: 't1', isActive: true },
];
const TEAMS = [{ id: 't1', leaderId: 'e-carol', isActive: true }, { id: 't2', leaderId: null, isActive: true }];
const as = (id: string, role: string) => ({ id, role, activeRole: role }) as never;
const ALICE = as('u-alice', 'sales');
const BOB = as('u-bob', 'sales');
const CAROL = as('u-carol', 'closer');
const MIA = as('u-mia', 'manager');

// ── the deals ──────────────────────────────────────────────────────────────────────────────────
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
const deal = (id: string, over: Record<string, unknown>) => ({
  id, bookingNo: id.toUpperCase(), status: 'booking', deletedAt: null, dataScope: 'operational',
  saleId: null, closerId: null, createdById: null, leadId: null, agencyId: null, projectId: null, projectName: 'Sky',
  unit: null, unitIds: [], unitId: null, customerName: `Customer of ${id}`, bookingDate: day('2026-12-01'),
  createdAt: day('2026-12-01'), stageChangedAt: day('2026-12-01'), sellingPrice: 3_000_000, discount: 0, unitCount: 1,
  interestedProjects: [], dealType: 'sale',
  ...over,
});
const DEALS = [
  deal('b-alice', { saleId: 'u-alice' }),
  deal('b-bob', { saleId: 'u-bob' }),
  // Alice is the closer on Bob's sale: it is a deal she is ON
  deal('b-bob-closed-by-alice', { saleId: 'u-bob', closerId: 'u-alice' }),
  // Alice only keyed it in: not a deal she is on, so not on her Booking page
  deal('b-keyed-by-alice', { saleId: 'u-bob', createdById: 'u-alice' }),
  // Dan's, in Carol's team
  deal('b-dan', { saleId: 'u-dan' }),
  // closed (won) deals, for the Sold tab
  deal('w-alice', { saleId: 'u-alice', status: 'completed', unit: '1201' }),
  deal('w-bob', { saleId: 'u-bob', status: 'completed', unit: '1502' }),
];

/** A `where` as the services build it, answered against one row. */
function matches(row: Record<string, unknown>, where: Record<string, any>): boolean {
  return Object.entries(where ?? {}).every(([k, v]) => {
    if (k === 'AND') return (v as any[]).every((w) => matches(row, w));
    if (k === 'OR') return (v as any[]).some((w) => matches(row, w));
    const value = row[k];
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      if ('in' in v) return (v.in as unknown[]).includes(value);
      if ('not' in v) return value !== v.not;
      if ('has' in v) return Array.isArray(value) && value.includes(v.has);
      if ('gte' in v || 'lt' in v) {
        const t = value instanceof Date ? value.getTime() : NaN;
        return (!v.gte || t >= v.gte.getTime()) && (!v.lt || t < v.lt.getTime());
      }
      throw new Error(`the test database does not answer ${k}: ${JSON.stringify(v)}`);
    }
    return value === v;
  });
}

function db(deals = DEALS, mango: any[] = []) {
  const read = (where: any) => deals.filter((d) => matches(d, where));
  const booking = {
    findMany: jest.fn(async (q: any) => read(q?.where)),
    groupBy: jest.fn(async (q: any) => {
      const counts = new Map<string, number>();
      for (const d of read(q.where)) counts.set(d.status, (counts.get(d.status) ?? 0) + 1);
      return [...counts].map(([status, n]) => ({ status, _count: { _all: n } }));
    }),
  };
  const prisma: any = {
    booking,
    employee: {
      findUnique: jest.fn(async () => null),
      findFirst: jest.fn(async (q: any) => EMPLOYEES.find((e) => e.userId === q.where.userId) ?? null),
      findMany: jest.fn(async (q: any) => EMPLOYEES.filter((e) => matches(e, q.where))),
    },
    team: { findMany: jest.fn(async (q: any) => TEAMS.filter((t) => matches(t, q.where))) },
    dealsSetting: { findUnique: jest.fn(async () => null) },
    dealStage: {
      findMany: jest.fn(async (q: any) => (q?.where?.isWon ? [{ key: 'completed' }] : q?.where?.isLost ? [{ key: 'cancelled' }] : [])),
    },
    agency: { findMany: jest.fn(async () => []) },
    project: { findMany: jest.fn(async () => []) },
    user: { findMany: jest.fn(async () => []) },
    customerLead: { findMany: jest.fn(async () => []) },
    unit: { findMany: jest.fn(async () => []) },
    leadStatusHistory: { groupBy: jest.fn(async () => []) },
    mangoSale: {
      findMany: jest.fn(async () => mango),
      findFirst: jest.fn(async () => (mango.length ? { syncedAt: new Date() } : null)),
    },
  };
  return prisma;
}
const bookingSvc = (prisma: any) => new BookingService(prisma, { log: jest.fn() } as never, { emitChange: jest.fn() } as never, {} as never, {} as never);
const dealsSvc = (prisma: any) => new DealsService(prisma, { log: jest.fn() } as never, { emitChange: jest.fn() } as never, {} as never, {} as never);
const ids = (r: { items: { id: string }[] }) => r.items.map((i) => i.id).sort();

describe('the Booking list: a seller sees only the deals they are on', () => {
  it('Alice: her own sale and the sale she closes - not Bob\'s, not one she only keyed in, not her team mate\'s', async () => {
    const r = await bookingSvc(db()).list(ALICE, {});
    expect(ids(r)).toEqual(['b-alice', 'b-bob-closed-by-alice', 'w-alice']);
    expect(ids(r)).not.toContain('b-bob');
    expect(ids(r)).not.toContain('b-keyed-by-alice');
    expect(ids(r)).not.toContain('b-dan');
  });

  it('Bob cannot read Alice\'s booking, by stage either', async () => {
    const svc = bookingSvc(db());
    expect(ids(await svc.list(BOB, {}))).toEqual(['b-bob', 'b-bob-closed-by-alice', 'b-keyed-by-alice', 'w-bob']);
    const onlyBooking = await svc.list(BOB, { status: 'booking' });
    expect(ids(onlyBooking)).not.toContain('b-alice');
  });

  it('the team leader set on the team sees the team\'s deals, and no other team\'s', async () => {
    const r = await bookingSvc(db()).list(CAROL, {});
    expect(ids(r)).toEqual(['b-alice', 'b-bob-closed-by-alice', 'b-dan', 'w-alice']);
    expect(ids(r)).not.toContain('b-bob');
  });

  it('management sees every deal', async () => {
    expect(ids(await bookingSvc(db()).list(MIA, {}))).toEqual(DEALS.map((d) => d.id).sort());
  });

  it('the stage counts count the same deals as the list', async () => {
    const svc = bookingSvc(db());
    expect(await svc.summary(ALICE, {})).toEqual({ booking: 2, completed: 1 });
    expect(await svc.summary(BOB, {})).toEqual({ booking: 3, completed: 1 });
    expect(await svc.summary(MIA, {})).toEqual({ booking: 5, completed: 2 });
  });

  it('a seller with no employee record still sees only their own deals, never everybody\'s', async () => {
    const r = await bookingSvc(db()).list(as('u-ghost', 'sales'), {});
    expect(r.items).toEqual([]);
  });
});

describe('the Sold tab: a seller sees only their own closed deals, and none of Mango\'s other sales', () => {
  const OLD = { ...process.env };
  beforeAll(() => { process.env.MANGO_USER = 'reader'; process.env.MANGO_PASS = 'x'; });
  afterAll(() => { process.env.MANGO_USER = OLD.MANGO_USER; process.env.MANGO_PASS = OLD.MANGO_PASS; });
  // Mango holds Alice's room and a room nobody here claims - a direct sale, with its buyer's name
  const mango = [
    { maincode: 'MG1', docno: 'D1', contractNumber: null, bookNumber: null, projectName: 'Sky', room: '1201', unitCode: '1201', building: null,
      customerName: 'Customer of w-alice', saleName: 'ALICE', netAmount: 3_000_000, bookDate: day('2026-12-01'), contractDate: null, transferDate: null, cancelled: false },
    { maincode: 'MG1', docno: 'D9', contractNumber: 'C-9', bookNumber: null, projectName: 'Sky', room: '1909', unitCode: '1909', building: null,
      customerName: 'A direct buyer', saleName: 'SOMEONE ELSE', netAmount: 5_000_000, bookDate: day('2026-12-02'), contractDate: null, transferDate: null, cancelled: false },
  ];

  it('Alice gets her won deal only, and no "in Mango with no deal here" list', async () => {
    const r = await dealsSvc(db(DEALS, mango)).closedDeals(ALICE, {});
    expect(r.items.map((i: any) => i.id)).toEqual(['w-alice']);
    expect(r.mango.only).toEqual([]);
    expect(r.mango.summary.mangoOnly).toBe(0);
    expect(JSON.stringify(r)).not.toContain('A direct buyer');
  });

  it('Bob cannot read Alice\'s closed deal', async () => {
    const r = await dealsSvc(db(DEALS, mango)).closedDeals(BOB, {});
    expect(r.items.map((i: any) => i.id)).toEqual(['w-bob']);
  });

  it('management still gets every closed deal and the Mango sales nothing here claims', async () => {
    const r = await dealsSvc(db(DEALS, mango)).closedDeals(MIA, {});
    expect(r.items.map((i: any) => i.id).sort()).toEqual(['w-alice', 'w-bob']);
    expect(r.mango.only.map((o: any) => o.docno)).toEqual(['D9']);
  });
});

// ── who the routes let in ──────────────────────────────────────────────────────────────────────

const guard = new RolesGuard(new Reflector());
function allowed(cls: any, method: string, role: string, httpMethod = 'GET'): boolean {
  const ctx = {
    getHandler: () => cls.prototype[method],
    getClass: () => cls,
    switchToHttp: () => ({ getRequest: () => ({ user: { id: 'u', role, activeRole: role }, method: httpMethod, originalUrl: '/api/bookings', url: '/api/bookings' }) }),
  } as any;
  try { return guard.canActivate(ctx); } catch (e) { if (e instanceof ForbiddenException) return false; throw e; }
}

describe('the Booking reads are open to the sales team; its writes stay management\'s', () => {
  it('reading: management and the sales team (staff and read-only count as sales)', () => {
    expect([...BOOKING_READ_ROLES]).toEqual(['manager', 'super_admin', 'admin', 'closer', 'sales']);
    for (const [cls, m] of [[BookingController, 'list'], [BookingController, 'summary'], [DealsController, 'closed']] as const) {
      for (const role of ['sales', 'closer', 'staff', 'read_only', 'manager', 'admin', 'super_admin']) {
        expect([m, role, allowed(cls, m, role)]).toEqual([m, role, true]);
      }
      for (const role of ['hr', 'marketing', 'agency_user']) {
        expect([m, role, allowed(cls, m, role)]).toEqual([m, role, false]);
      }
    }
  });

  it('writing: management only, as before', () => {
    expect([...BOOKING_REGISTER_ROLES]).toEqual(['manager', 'super_admin', 'admin']);
    const writes: [any, string, string][] = [
      [BookingController, 'create', 'POST'], [BookingController, 'update', 'PATCH'], [BookingController, 'advance', 'POST'],
      [BookingController, 'revert', 'POST'], [BookingController, 'cancel', 'POST'], [DealsController, 'restore', 'POST'],
    ];
    for (const [cls, m, verb] of writes) {
      for (const role of ['sales', 'closer', 'staff']) expect([m, role, allowed(cls, m, role, verb)]).toEqual([m, role, false]);
      expect(allowed(cls, m, 'manager', verb)).toBe(true);
    }
  });
});

describe('bookingPageSightWhere', () => {
  it('no limit for management; the deals a person is on, as seller or closer, for anybody else', () => {
    expect(bookingPageSightWhere({ all: true })).toBeNull();
    const s = { all: false as const, employeeIds: ['e1'], userIds: ['u1', 'u2'], teamIds: [], dealLeadIds: ['l1'], dealAgencyIds: ['a1'] };
    expect(bookingPageSightWhere(s)).toEqual({ OR: [{ saleId: { in: ['u1', 'u2'] } }, { closerId: { in: ['u1', 'u2'] } }] });
    // the customers of their deals do not widen it: that is the Leads board's rule, not this page's
    expect(JSON.stringify(bookingPageSightWhere(s))).not.toContain('leadId');
    expect(JSON.stringify(bookingPageSightWhere(s))).not.toContain('createdById');
  });
});

// ── the Booking table's fallbacks for deals made on the Leads board ─────────────────────────────

describe('the Booking table reads a Leads-board deal\'s rooms, price and booking day', () => {
  const unit = (id: string, room: string, priceFQ: number | null, priceTC: number | null = null): UnitRow => ({
    id, project: 'Sky', building: 'A', floor: '12', room, roomType: '1BR', priceFQ, priceTC,
  });
  const units = new Map([['u1', unit('u1', '1201', 3_100_000)], ['u2', unit('u2', '1202', null, 2_900_000)]]);

  it('every picked room, the sold one included, each once', () => {
    expect(pickedUnitIds({ unitIds: ['u1', 'u2'], unitId: 'u1' })).toEqual(['u1', 'u2']);
    expect(pickedUnitIds({ unitIds: [], unitId: 'u2' })).toEqual(['u2']);
    const rooms = bookingUnits({ unitIds: ['u1', 'u2'] }, units, 'Sky');
    expect(rooms.map((r) => [r.room, r.price])).toEqual([['1201', 3_100_000], ['1202', 2_900_000]]);
  });

  it('a room typed on the deal is shown when nothing was picked, and not twice when it was', () => {
    expect(bookingUnits({ unit: 'B-305', building: 'B', floor: '3' }, units, 'Sky')).toEqual([
      { id: null, project: 'Sky', building: 'B', floor: '3', room: 'B-305', roomType: null, price: null },
    ]);
    expect(bookingUnits({ unitIds: ['u1'], unit: '1201' }, units, 'Sky')).toHaveLength(1);
    expect(bookingUnits({ unitIds: ['u1'], unit: 'A1201' }, units, 'Sky')).toHaveLength(1);
  });

  it('a picked room since deleted from the unit list is left out, not shown blank', () => {
    expect(bookingUnits({ unitIds: ['gone'] }, units, 'Sky')).toEqual([]);
  });

  it('the price on the deal wins; else the rooms\' list prices, said as such', () => {
    const rooms = bookingUnits({ unitIds: ['u1', 'u2'] }, units, 'Sky');
    expect(bookingPrice({ sellingPrice: 3_000_000 }, rooms)).toEqual({ price: 3_000_000, from: 'deal' });
    expect(bookingPrice({ sellingPrice: null }, rooms)).toEqual({ price: 6_000_000, from: 'units' });
    expect(bookingPrice({ sellingPrice: null }, [])).toEqual({ price: null, from: null });
  });

  it('the booking date on the deal; else the Bangkok day of its first booked move on the board', () => {
    expect(bookedOn({ bookingDate: day('2026-12-03') }, new Date('2026-11-01T00:00:00Z'))).toEqual({ day: '2026-12-03', from: 'booking' });
    // 20:00 UTC on the 4th is the 5th in Bangkok
    expect(bookedOn({ bookingDate: null }, new Date('2026-12-04T20:00:00Z'))).toEqual({ day: '2026-12-05', from: 'board' });
    expect(bookedOn({ bookingDate: null }, null)).toEqual({ day: null, from: null });
  });

  it('a booked move is a reservation on the merged column or a move to Booking or later - holding alone is not', () => {
    const w = bookedMoveWhere(['d1']) as any;
    expect(w.bookingId).toEqual({ in: ['d1'] });
    expect(w.OR).toEqual([{ newStage: 'holding_reservation', newSubStatus: 'reservation' }, { newStage: { in: [...BOOKED_STAGES] } }]);
    expect(BOOKED_STAGES).not.toContain('holding_reservation');
  });

  it('the list fills a Leads-board deal\'s blanks from those reads', async () => {
    const board = deal('b-board', {
      saleId: 'u-alice', bookingDate: null, customerName: null, leadId: 'lead-1', sellingPrice: null, unitIds: ['u1'], projectName: null,
    });
    const prisma = db([board]);
    prisma.unit.findMany = jest.fn(async () => [units.get('u1')]);
    prisma.customerLead.findMany = jest.fn(async () => [{ id: 'lead-1', name: 'Khun Somchai' }]);
    prisma.leadStatusHistory.groupBy = jest.fn(async () => [{ bookingId: 'b-board', _min: { changedAt: new Date('2026-12-04T20:00:00Z') } }]);
    const [row] = (await bookingSvc(prisma).list(ALICE, {})).items as any[];
    expect(row.rooms.map((r: any) => r.room)).toEqual(['1201']);
    expect(row.projectDisplay).toBe('Sky');
    expect(row).toMatchObject({ customerDisplay: 'Khun Somchai', leadId: 'lead-1', price: 3_100_000, priceFrom: 'units', bookedOn: '2026-12-05', bookedFrom: 'board' });
    // the first booked move is found by the database, for the undated deals only
    expect(prisma.leadStatusHistory.groupBy.mock.calls[0][0]).toMatchObject({ by: ['bookingId'], _min: { changedAt: true } });
  });

  it('a side read that fails leaves its blank, never the list empty', async () => {
    const prisma = db([deal('b-board', { saleId: 'u-alice', bookingDate: null, unitIds: ['u1'] })]);
    prisma.unit.findMany = jest.fn(async () => { throw new Error('down'); });
    prisma.leadStatusHistory.groupBy = jest.fn(async () => { throw new Error('down'); });
    const r = await bookingSvc(prisma).list(ALICE, {});
    expect(r.items).toHaveLength(1);
    expect((r.items[0] as any).bookedOn).toBeNull();
  });
});
