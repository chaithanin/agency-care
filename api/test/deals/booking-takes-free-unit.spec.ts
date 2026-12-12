import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  UNIT_JUST_TAKEN, freeUnitWhere, newBookingUnitRefusal,
} from '../../src/deals/unit-link.rules';
import { BookingService } from '../../src/booking/booking.service';
import { BookingController } from '../../src/booking/booking.controller';
import { ROLES_KEY, RolesGuard } from '../../src/auth/guards';

/**
 * A new booking takes a unit only if the unit is free, and the unit import asks who is calling
 * (2026-11-18). Both were found while fixing the other writers of `Unit.status`.
 *
 * 1. Creating a booking with a unit from the master list ran
 *        unit.update({ where: { id }, data: { status: 'booked', bookingId } }).catch(() => {})
 *    after the booking was saved. No question was asked of the unit. The page lists only
 *    available units, but it reads that list when the project is chosen and writes when Save is
 *    pressed: a unit a deal reserved or another booking took in between was taken over, the
 *    first holder's link overwritten, and nothing said so.
 *
 * 2. POST /bookings/units/import had no @Roles. The page shows Import to four roles; the server
 *    let any signed-in account rewrite the price and status of every unit.
 */

type Row = Record<string, any>;

// ─── the rule ─────────────────────────────────────────────────────────────────

describe('may a new booking take this unit?', () => {
  it('yes, when nobody has it and it is available', () => {
    expect(newBookingUnitRefusal({ id: 'a', status: 'available', bookingId: null })).toBeNull();
    expect(newBookingUnitRefusal({ id: 'a', status: ' Available ' })).toBeNull();
  });

  it('no, when a deal holds it - whatever its status says', () => {
    for (const status of ['reserved', 'booked', 'sold', 'available']) {
      expect(newBookingUnitRefusal({ id: 'a', status, bookingId: 'd1' })).toBe('This unit is already held by another deal');
    }
  });

  it('no, when it is marked sold, booked or reserved with nobody pointing at it', () => {
    // What the unit feed writes: a status and no booking id. 208 `booked` rooms on production.
    expect(newBookingUnitRefusal({ id: 'a', status: 'sold', bookingId: null })).toMatch(/marked sold/);
    expect(newBookingUnitRefusal({ id: 'a', status: 'booked', bookingId: null })).toMatch(/marked booked/);
    expect(newBookingUnitRefusal({ id: 'a', status: 'reserved', bookingId: null })).toMatch(/marked reserved/);
  });

  it('no, for a status this system does not know - it is not an invitation', () => {
    expect(newBookingUnitRefusal({ id: 'a', status: 'transferred', bookingId: null })).toBe('This unit is marked transferred and cannot be booked');
    expect(newBookingUnitRefusal({ id: 'a', status: '', bookingId: null })).toBe('This unit is marked unknown and cannot be booked');
  });

  it('no, when the unit is not there at all', () => {
    expect(newBookingUnitRefusal(null)).toMatch(/could not be found/);
    expect(newBookingUnitRefusal(undefined)).toMatch(/could not be found/);
  });

  it('the write asks the same two things: no holder, and available', () => {
    expect(freeUnitWhere('a')).toEqual({ id: 'a', bookingId: null, status: 'available' });
  });
});

// ─── a small database, with a transaction that really rolls back ──────────────

function world(opts: { units?: Row[]; betweenCheckAndWrite?: (units: Row[]) => void } = {}) {
  const units = (opts.units ?? [{ id: 'a', status: 'available', bookingId: null }]).map((u) => ({ ...u }));
  const bookings: Row[] = [];
  const unitWrites: { where: Row; data: Row }[] = [];
  const audits: unknown[][] = [];
  const emitted: unknown[][] = [];
  const asked = { unit: 0 };
  const txCalls: string[] = [];
  let seq = 0;
  let inTx = false;
  // A query sent on the outer client while a transaction is open is not part of it: it is not
  // rolled back with it, and on a pool of three it competes for a connection the transaction is
  // holding. Nothing in the real client objects to that, so the fake does.
  const via = (viaTx: boolean, name: string) => {
    if (inTx && !viaTx) throw new Error(`${name} was sent outside the open transaction`);
    if (viaTx) txCalls.push(name);
  };
  const models = (viaTx: boolean): Row => ({
    unit: {
      findUnique: async ({ where }: { where: Row }) => { via(viaTx, 'unit.findUnique'); asked.unit++; const u = units.find((x) => x.id === where.id); return u ? { ...u } : null; },
      updateMany: async (args: { where: Row; data: Row }) => {
        via(viaTx, 'unit.updateMany');
        unitWrites.push(args);
        let count = 0;
        for (const u of units) {
          const w = args.where;
          if (u.id === w.id && (u.bookingId ?? null) === w.bookingId && u.status === w.status) { Object.assign(u, args.data); count++; }
        }
        return { count };
      },
    },
    booking: {
      // `genBookingNo` runs after the check and before the write - the gap a second save fits in.
      count: async () => { via(viaTx, 'booking.count'); opts.betweenCheckAndWrite?.(units); return bookings.length; },
      create: async ({ data }: { data: Row }) => { via(viaTx, 'booking.create'); const b = { id: `bk${++seq}`, ...data }; bookings.push(b); return { ...b }; },
    },
  });
  const prisma = models(false);
  prisma.$transaction = async (fn: (tx: Row) => Promise<unknown>) => {
    const u0 = units.map((u) => ({ ...u }));
    const b0 = bookings.map((b) => ({ ...b }));
    inTx = true;
    try {
      return await fn(models(true));
    } catch (e) {
      units.splice(0, units.length, ...u0);
      bookings.splice(0, bookings.length, ...b0);
      throw e;
    } finally {
      inTx = false;
    }
  };
  const svc = new BookingService(
    prisma as never,
    { log: async (...a: unknown[]) => { audits.push(a); } } as never,
    { emitChange: (...a: unknown[]) => { emitted.push(a); } } as never,
    {} as never, {} as never,
  );
  const unit = (id: string) => units.find((u) => u.id === id)!;
  return { svc, units, unit, bookings, unitWrites, audits, emitted, asked, txCalls };
}

const user = { id: 'u-sale', role: 'sales', activeRole: 'sales' } as never;
const body = (over: Row = {}) => ({ customerName: 'Khun A', projectName: 'X', unit: 'A-1204', unitId: 'a', ...over });

// ─── creating a booking ───────────────────────────────────────────────────────

describe('creating a booking with a unit from the master list', () => {
  it('a free unit is booked and tied to the new booking', async () => {
    const w = world();
    const b = await w.svc.create(user, body());
    expect(w.unit('a')).toEqual({ id: 'a', status: 'booked', bookingId: b.id });
    expect(w.bookings).toHaveLength(1);
    expect(w.audits).toHaveLength(1);
  });

  it('the write is the conditional one - it cannot land on a unit that stopped being free', async () => {
    const w = world();
    const b = await w.svc.create(user, body());
    expect(w.unitWrites).toEqual([{ where: { id: 'a', bookingId: null, status: 'available' }, data: { status: 'booked', bookingId: b.id } }]);
  });

  it('the booking and its unit are written through the SAME transaction', async () => {
    // Not the booking in it and the unit beside it: a unit write outside the transaction is not
    // undone when the booking is, and a booking outside it is saved for a unit it did not get.
    const w = world();
    await w.svc.create(user, body());
    expect(w.txCalls).toEqual(['booking.create', 'unit.updateMany']);
  });

  it('a unit another deal holds is refused, and NOTHING is written', async () => {
    const w = world({ units: [{ id: 'a', status: 'reserved', bookingId: 'd1' }] });
    const refused = w.svc.create(user, body());
    await expect(refused).rejects.toBeInstanceOf(BadRequestException);
    await expect(refused).rejects.toThrow('This unit is already held by another deal');
    expect(w.unit('a')).toEqual({ id: 'a', status: 'reserved', bookingId: 'd1' });
    expect(w.bookings).toHaveLength(0);
    expect(w.unitWrites).toHaveLength(0);
    expect(w.audits).toHaveLength(0);
    expect(w.emitted).toHaveLength(0);
  });

  it('so is one another booking took, one sold, one the feed marked booked, and one unknown', async () => {
    for (const taken of [
      { id: 'a', status: 'booked', bookingId: 'bk-other' },
      { id: 'a', status: 'sold', bookingId: 'd1' },
      { id: 'a', status: 'booked', bookingId: null },
      { id: 'a', status: 'transferred', bookingId: null },
    ]) {
      const w = world({ units: [taken] });
      await expect(w.svc.create(user, body())).rejects.toBeInstanceOf(BadRequestException);
      expect(w.unit('a')).toEqual(taken);
      expect(w.bookings).toHaveLength(0);
    }
  });

  it('a unit id that matches nothing is refused rather than quietly dropped', async () => {
    // The old `.catch(() => {})` made this a booking with no unit and no word about it.
    const w = world();
    await expect(w.svc.create(user, body({ unitId: 'gone' }))).rejects.toThrow(/could not be found/);
    expect(w.bookings).toHaveLength(0);
  });

  it('a unit taken between the check and the write: 409, and the booking is not left behind', async () => {
    const w = world({ betweenCheckAndWrite: (units) => Object.assign(units[0], { status: 'booked', bookingId: 'bk-first' }) });
    const lost = w.svc.create(user, body());
    // 409, not 400: nothing was wrong with the request. It was right when it was checked.
    await expect(lost).rejects.toBeInstanceOf(ConflictException);
    await expect(lost).rejects.toThrow(UNIT_JUST_TAKEN);
    // the first booking keeps its unit ...
    expect(w.unit('a')).toEqual({ id: 'a', status: 'booked', bookingId: 'bk-first' });
    // ... and the second is not saved without it
    expect(w.bookings).toHaveLength(0);
    expect(w.audits).toHaveLength(0);
  });

  it('control for the race: with nothing in between, the same request succeeds', async () => {
    const w = world({ betweenCheckAndWrite: () => {} });
    await expect(w.svc.create(user, body())).resolves.toMatchObject({ customerName: 'Khun A' });
    expect(w.bookings).toHaveLength(1);
  });
});

describe('creating a booking with no unit from the list', () => {
  it('is saved as before, and no unit is looked at or written', async () => {
    // The room typed by hand: `unitId` is '' from the page, or absent.
    for (const unitId of ['', '   ', undefined, null, 42]) {
      const w = world();
      await w.svc.create(user, body({ unitId }));
      expect(w.bookings).toHaveLength(1);
      expect(w.asked.unit).toBe(0);
      expect(w.unitWrites).toHaveLength(0);
      expect(w.unit('a')).toEqual({ id: 'a', status: 'available', bookingId: null });
    }
  });
});

describe('the Bookings page after a refusal', () => {
  const src = readFileSync(join(__dirname, '../../../web/src/pages/BookingPage.tsx'), 'utf8');

  it('shows the server\'s reason and reloads the list it now knows to be out of date', () => {
    expect(src).toContain('setFormErr(errMsg(e));\n      if (!editId && form.unitId) refreshAvailUnits();');
  });

  it('does NOT clear the chosen unit - saving again would book the same room as typed text', () => {
    // The form keeps `unit: "A-1204"` as text. With `unitId` cleared, a second press of Save
    // would create the booking for the taken room with no link to it at all.
    const fn = src.slice(src.indexOf('const refreshAvailUnits'), src.indexOf('const pickUnit'));
    expect(fn).toContain("params: { project: unitProject, status: 'available' }");
    expect(fn).not.toContain('unitId');
  });
});

// ─── who may import units ─────────────────────────────────────────────────────

describe('POST /bookings/units/import', () => {
  const guard = new RolesGuard(new Reflector());
  const ctx = (handler: unknown, u: Row | undefined, method = 'POST') => ({
    getHandler: () => handler,
    getClass: () => BookingController,
    switchToHttp: () => ({ getRequest: () => ({ user: u, method }) }),
  }) as never;
  const may = (handler: unknown, u: Row | undefined) => {
    try { return guard.canActivate(ctx(handler, u)); } catch (e) { if (e instanceof ForbiddenException) return false; throw e; }
  };
  const importUnits = BookingController.prototype.importUnits;

  it('is limited to the roles the page shows the Import button to', () => {
    expect(Reflect.getMetadata(ROLES_KEY, importUnits)).toEqual(['admin', 'super_admin', 'manager', 'marketing']);
  });

  it('the same roles as editing or deleting a unit', () => {
    expect(Reflect.getMetadata(ROLES_KEY, importUnits)).toEqual(Reflect.getMetadata(ROLES_KEY, BookingController.prototype.updateUnit));
    expect(Reflect.getMetadata(ROLES_KEY, importUnits)).toEqual(Reflect.getMetadata(ROLES_KEY, BookingController.prototype.deleteUnit));
  });

  it('lets them through', () => {
    for (const role of ['admin', 'super_admin', 'manager', 'marketing']) expect(may(importUnits, { role })).toBe(true);
    // a Staff account in the Marketing department holds the marketing grant
    expect(may(importUnits, { role: 'staff', deptCode: 'MARKETING' })).toBe(true);
  });

  it('and nobody else - a salesperson, a closer, HR, plain staff, an agency-side account', () => {
    for (const role of ['sales', 'closer', 'hr', 'staff', 'agency_user', 'read_only']) expect(may(importUnits, { role })).toBe(false);
    expect(may(importUnits, undefined)).toBe(false);
  });

  it('control: reading the units is still open to a salesperson', () => {
    // So the harness above can tell a guarded handler from an unguarded one. (This was creating a
    // booking until 2026-12-09, when the Booking page became management's.)
    expect(Reflect.getMetadata(ROLES_KEY, BookingController.prototype.units)).toBeUndefined();
    expect(may(BookingController.prototype.units, { role: 'sales' })).toBe(true);
  });
});
