import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import {
  AVAILABLE_STATUS, HOLD_STATUS, SOLD_STATUS, STATUS_LADDER,
  cancelReleaseWhere, feedLowersHeldUnit, feedStatusOf, feedUnitWrite, holderIsLive, manualEditClearsLink, staleUnitEdit,
} from '../../src/deals/unit-link.rules';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { unitEditPatch } from '../../../web/src/utils/unitEdit';
import { UnitHoldService } from '../../src/deals/unit-hold.service';
import { BookingService } from '../../src/booking/booking.service';
import { MangoService } from '../../src/integrations/mango/mango.service';
import { cancelKeptNote, importKeptNote } from '../../../web/src/utils/unitNotes';

/**
 * Everything that writes `Unit.status` besides the hold (2026-11-18).
 *
 * The hold was made careful on 2026-11-17: it takes only a free unit and gives back only what it
 * took. Four other writers of the same column knew nothing about it:
 *
 *   the Mango unit feed          `status: row.status ?? 'available'` over every unit matched
 *   the pasted price-list sheet  the same line
 *   the Price List edit dialog   wrote the status, left `bookingId` behind
 *   Cancel on the Bookings page  freed every unit pointing at the booking - a SOLD one included
 *
 * As in unit-hold-sync.spec.ts the database is a small in-memory one that applies the `where` it
 * is given: every mistake worth catching here is in which rows change, not in a count.
 */

type Row = Record<string, any>;

// ─── the rules ────────────────────────────────────────────────────────────────

describe('the ladder', () => {
  it('runs available, reserved, booked, sold - and the names are the ones the hold uses', () => {
    expect(STATUS_LADDER).toEqual(['available', 'reserved', 'booked', 'sold']);
    expect(STATUS_LADDER[0]).toBe(AVAILABLE_STATUS);
    expect(STATUS_LADDER[1]).toBe(HOLD_STATUS);
    expect(STATUS_LADDER[3]).toBe(SOLD_STATUS);
  });
});

describe('what a feed cell says', () => {
  it('nothing, when it is absent, null, empty or blank', () => {
    for (const v of [undefined, null, '', '   ']) expect(feedStatusOf(v)).toBeNull();
  });

  it('otherwise the word, trimmed and lower-cased', () => {
    expect(feedStatusOf(' Sold ')).toBe('sold');
    expect(feedStatusOf('AVAILABLE')).toBe('available');
  });
});

describe('would the feed take a held unit down?', () => {
  const held = (status: string) => ({ id: 'a', status, bookingId: 'd1' });

  it('yes for every step down the ladder', () => {
    expect(feedLowersHeldUnit(held('reserved'), 'available')).toBe(true);
    expect(feedLowersHeldUnit(held('booked'), 'available')).toBe(true);
    expect(feedLowersHeldUnit(held('booked'), 'reserved')).toBe(true);
    expect(feedLowersHeldUnit(held('sold'), 'available')).toBe(true);
    expect(feedLowersHeldUnit(held('sold'), 'booked')).toBe(true);
  });

  it('no for the same rung or a step up', () => {
    expect(feedLowersHeldUnit(held('reserved'), 'reserved')).toBe(false);
    expect(feedLowersHeldUnit(held('reserved'), 'booked')).toBe(false);
    expect(feedLowersHeldUnit(held('reserved'), 'sold')).toBe(false);
    expect(feedLowersHeldUnit(held('booked'), 'sold')).toBe(false);
  });

  it('no when nobody holds the unit - the feed is the source for those', () => {
    expect(feedLowersHeldUnit({ id: 'a', status: 'sold', bookingId: null }, 'available')).toBe(false);
    expect(feedLowersHeldUnit({ id: 'a', status: 'booked' }, 'available')).toBe(false);
  });

  it('no when the feed says nothing, or there is no unit', () => {
    expect(feedLowersHeldUnit(held('sold'), null)).toBe(false);
    expect(feedLowersHeldUnit(null, 'available')).toBe(false);
  });

  it('a word that is not on the ladder is neither refused nor protected', () => {
    // The feed may know a status this system does not. Ranking it would be inventing a rule.
    expect(feedLowersHeldUnit(held('reserved'), 'transferred')).toBe(false);
    expect(feedLowersHeldUnit(held('transferred'), 'available')).toBe(false);
  });

  it('reads the stored status whatever its case', () => {
    expect(feedLowersHeldUnit(held(' Sold '), 'available')).toBe(true);
  });
});

describe('is the deal behind the link still holding anything?', () => {
  it('yes while it exists, is not deleted, not cancelled and not at a lost stage', () => {
    expect(holderIsLive({ status: 'holding_reservation' })).toBe(true);
    expect(holderIsLive({ status: 'completed', deletedAt: null, isLost: false })).toBe(true);
  });

  it('no when it is gone, deleted, cancelled, or at a stage marked lost', () => {
    expect(holderIsLive(null)).toBe(false);
    expect(holderIsLive(undefined)).toBe(false);
    expect(holderIsLive({ status: 'completed', deletedAt: new Date() })).toBe(false);
    expect(holderIsLive({ status: 'cancelled' })).toBe(false);
    // stage keys are configurable; `isLost` is what says a stage is a lost one
    expect(holderIsLive({ status: 'gave_up', isLost: true })).toBe(false);
  });
});

describe('what a feed may write', () => {
  const held = (status: string) => ({ id: 'a', status, bookingId: 'd1' });

  it('a new unit: what the feed says, else available', () => {
    expect(feedUnitWrite(null, 'sold', true)).toEqual({ data: { status: 'sold' }, kept: false });
    expect(feedUnitWrite(null, null, true)).toEqual({ data: { status: 'available' }, kept: false });
  });

  it('the feed says nothing: the status is not in the write at all', () => {
    // Not `status: undefined` by luck - no key. A price-only row must not touch a sold room.
    const w = feedUnitWrite({ id: 'a', status: 'sold', bookingId: null }, null, true);
    expect(w).toEqual({ data: {}, kept: false });
    expect('status' in w.data).toBe(false);
  });

  it('nobody holds the unit: the feed is taken at its word, down as well as up', () => {
    expect(feedUnitWrite({ id: 'a', status: 'sold', bookingId: null }, 'available', true)).toEqual({ data: { status: 'available' }, kept: false });
    expect(feedUnitWrite({ id: 'a', status: 'available', bookingId: null }, 'booked', true)).toEqual({ data: { status: 'booked' }, kept: false });
  });

  it('a live deal holds it: a step down is refused, counted, and writes nothing', () => {
    const w = feedUnitWrite(held('reserved'), 'available', true);
    expect(w).toEqual({ data: {}, kept: true });
    expect('bookingId' in w.data).toBe(false);
  });

  it('a live deal holds it: a step up is written, and the link is left alone', () => {
    const w = feedUnitWrite(held('reserved'), 'sold', true);
    expect(w).toEqual({ data: { status: 'sold' }, kept: false });
    expect('bookingId' in w.data).toBe(false);
  });

  it('the deal holds nothing any more: the feed is taken at its word and the dead link goes', () => {
    expect(feedUnitWrite(held('sold'), 'available', false)).toEqual({ data: { status: 'available', bookingId: null }, kept: false });
  });

  it('a dead link is only looked at when the feed would lower the unit', () => {
    // Same rung: nothing to decide, so nothing about the link is written either way.
    expect(feedUnitWrite(held('sold'), 'sold', false)).toEqual({ data: { status: 'sold' }, kept: false });
  });
});

describe('what a cancel gives back', () => {
  it('everything pointing at the booking except what was sold', () => {
    expect(cancelReleaseWhere('d1')).toEqual({ bookingId: 'd1', status: { not: 'sold' } });
  });
});

describe('a unit marked available by hand', () => {
  it('loses its link', () => {
    expect(manualEditClearsLink({ id: 'a', status: 'sold', bookingId: 'd1' }, 'available')).toBe(true);
    expect(manualEditClearsLink({ id: 'a', status: 'available', bookingId: 'd1' }, ' Available ')).toBe(true);
  });

  it('keeps it for any other status, and has none to lose when nobody held it', () => {
    for (const s of ['reserved', 'booked', 'sold', '', null, undefined]) {
      expect(manualEditClearsLink({ id: 'a', status: 'booked', bookingId: 'd1' }, s)).toBe(false);
    }
    expect(manualEditClearsLink({ id: 'a', status: 'sold', bookingId: null }, 'available')).toBe(false);
  });
});

// ─── a small database ─────────────────────────────────────────────────────────

function matches(u: Row, where: Row): boolean {
  if ('id' in where && u.id !== where.id) return false;
  if ('bookingId' in where && (u.bookingId ?? null) !== where.bookingId) return false;
  if ('externalId' in where && (u.externalId ?? null) !== where.externalId) return false;
  if ('status' in where) {
    if (where.status && typeof where.status === 'object') {
      if ('not' in where.status && u.status === where.status.not) return false;
    } else if (u.status !== where.status) return false;
  }
  if (where.project_room && !(u.project === where.project_room.project && u.room === where.project_room.room)) return false;
  return true;
}

function world(opts: { units?: Row[]; deals?: Row[]; lostStages?: string[] } = {}) {
  const units = (opts.units ?? []).map((u) => ({ ...u }));
  const deals = (opts.deals ?? [{ id: 'd1', status: 'holding_reservation', deletedAt: null }]).map((d) => ({ ...d }));
  const asked = { holder: 0, stage: 0 };
  const audits: Row[] = [];
  const history: Row[] = [];
  let seq = 0;
  const prisma = {
    unit: {
      findUnique: async ({ where }: { where: Row }) => { const u = units.find((x) => matches(x, where)); return u ? { ...u } : null; },
      findFirst: async ({ where }: { where: Row }) => { const u = units.find((x) => matches(x, where)); return u ? { ...u } : null; },
      update: async ({ where, data }: { where: Row; data: Row }) => {
        const u = units.find((x) => x.id === where.id)!;
        Object.assign(u, data);
        return { ...u };
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        let count = 0;
        for (const u of units) if (matches(u, where)) { Object.assign(u, data); count++; }
        return { count };
      },
      count: async ({ where }: { where: Row }) => units.filter((u) => matches(u, where)).length,
      create: async ({ data }: { data: Row }) => { const u = { id: `new${++seq}`, bookingId: null, ...data }; units.push(u); return { ...u }; },
    },
    unitPriceHistory: { create: async ({ data }: { data: Row }) => { history.push(data); return data; } },
    booking: {
      findUnique: async ({ where }: { where: Row }) => { asked.holder++; return deals.find((d) => d.id === where.id) ?? null; },
      update: async ({ where, data }: { where: Row; data: Row }) => {
        const d = deals.find((x) => x.id === where.id)!;
        Object.assign(d, data);
        return { ...d };
      },
    },
    dealStage: {
      findUnique: async ({ where }: { where: Row }) => { asked.stage++; return { isLost: (opts.lostStages ?? []).includes(where.key) }; },
    },
  };
  const realtime = { emitChange: () => {} };
  const audit = { log: async (...a: unknown[]) => { audits.push(a as never); } };
  const hold = new UnitHoldService(prisma as never, realtime as never);
  const booking = (withHold = true) => new BookingService(
    prisma as never, audit as never, realtime as never, {} as never, {} as never, undefined, withHold ? hold : undefined,
  );
  const mango = (withHold = true) => new MangoService(prisma as never, realtime as never, {} as never, withHold ? hold : undefined);
  const unit = (id: string) => units.find((u) => u.id === id)!;
  const deal = (id: string) => deals.find((d) => d.id === id)!;
  return { hold, booking, mango, unit, deal, units, asked, audits, history };
}

const room = (over: Row = {}) => ({
  id: 'a', project: 'X', room: 'A-1204', status: 'available', bookingId: null, externalId: null,
  priceTC: 5_000_000, priceFQ: null, priceTQ: null, ...over,
});
const sheet = (over: Row = {}) => ({ project: 'X', room: 'A-1204', priceTC: '5,000,000', ...over });

// ─── the holder lookup ────────────────────────────────────────────────────────

describe('feedWrite: the one lookup', () => {
  it('is not made for a unit nobody holds', async () => {
    const w = world();
    expect(await w.hold.feedWrite(room({ status: 'sold' }), 'available')).toEqual({ data: { status: 'available' }, kept: false });
    expect(w.asked).toEqual({ holder: 0, stage: 0 });
  });

  it('is not made when the feed does not lower the unit', async () => {
    const w = world();
    await w.hold.feedWrite(room({ status: 'reserved', bookingId: 'd1' }), 'reserved');
    await w.hold.feedWrite(room({ status: 'reserved', bookingId: 'd1' }), 'sold');
    await w.hold.feedWrite(room({ status: 'reserved', bookingId: 'd1' }), null);
    expect(w.asked).toEqual({ holder: 0, stage: 0 });
  });

  it('a live deal keeps its unit', async () => {
    const w = world();
    expect(await w.hold.feedWrite(room({ status: 'reserved', bookingId: 'd1' }), 'available')).toEqual({ data: {}, kept: true });
    expect(w.asked.holder).toBe(1);
  });

  it('a deleted deal, a cancelled one, one at a lost stage and one that is gone do not', async () => {
    const freed = { data: { status: 'available', bookingId: null }, kept: false };
    const unit = room({ status: 'sold', bookingId: 'd1' });
    expect(await world({ deals: [{ id: 'd1', status: 'completed', deletedAt: new Date() }] }).hold.feedWrite(unit, 'available')).toEqual(freed);
    expect(await world({ deals: [{ id: 'd1', status: 'cancelled', deletedAt: null }] }).hold.feedWrite(unit, 'available')).toEqual(freed);
    expect(await world({ deals: [{ id: 'd1', status: 'gave_up', deletedAt: null }], lostStages: ['gave_up'] }).hold.feedWrite(unit, 'available')).toEqual(freed);
    expect(await world({ deals: [] }).hold.feedWrite(unit, 'available')).toEqual(freed);
  });

  it('a stage that is not a lost one is live, whatever it is called', async () => {
    // Control for the lost-stage case above: the same deal, the stage not marked lost.
    const w = world({ deals: [{ id: 'd1', status: 'gave_up', deletedAt: null }], lostStages: [] });
    expect(await w.hold.feedWrite(room({ status: 'sold', bookingId: 'd1' }), 'available')).toEqual({ data: {}, kept: true });
  });
});

// ─── the pasted price-list sheet ──────────────────────────────────────────────

describe('importing the price-list sheet', () => {
  it('a unit a deal holds stays reserved when the sheet says available - and says so', async () => {
    const w = world({ units: [room({ status: 'reserved', bookingId: 'd1' })] });
    const res = await w.booking().bulkImportUnits([sheet({ status: 'Available' })]);
    expect(w.unit('a')).toMatchObject({ status: 'reserved', bookingId: 'd1' });
    expect(res).toEqual({ created: 0, updated: 1, priceChanges: 0, statusKept: 1 });
  });

  it('the rest of that row is still applied: only the status is held back', async () => {
    const w = world({ units: [room({ status: 'reserved', bookingId: 'd1' })] });
    const res = await w.booking().bulkImportUnits([sheet({ status: 'available', priceTC: '5,500,000', view: 'Sea' })]);
    expect(w.unit('a')).toMatchObject({ status: 'reserved', bookingId: 'd1', priceTC: 5_500_000, view: 'Sea' });
    expect(res.priceChanges).toBe(1);
    expect(w.history).toHaveLength(1);
  });

  it('a room booked from the Bookings page is kept the same way', async () => {
    const w = world({ units: [room({ status: 'booked', bookingId: 'd1' })] });
    await w.booking().bulkImportUnits([sheet({ status: 'available' })]);
    expect(w.unit('a')).toMatchObject({ status: 'booked', bookingId: 'd1' });
  });

  it('the sheet may move a held unit UP: reserved here, sold in the sheet', async () => {
    const w = world({ units: [room({ status: 'reserved', bookingId: 'd1' })] });
    const res = await w.booking().bulkImportUnits([sheet({ status: 'sold' })]);
    expect(w.unit('a')).toMatchObject({ status: 'sold', bookingId: 'd1' });
    expect(res.statusKept).toBe(0);
  });

  it('a unit nobody holds takes whatever the sheet says, down included', async () => {
    // Control for the cases above: without a link the sheet is the source of truth.
    const w = world({ units: [room({ status: 'booked', bookingId: null })] });
    const res = await w.booking().bulkImportUnits([sheet({ status: 'available' })]);
    expect(w.unit('a').status).toBe('available');
    expect(res.statusKept).toBe(0);
  });

  it('a sheet with NO status column leaves every status where it was', async () => {
    // `status: row.status || 'available'` made a price-only sheet reset sold rooms to available.
    const w = world({ units: [room({ status: 'sold' }), room({ id: 'b', room: 'B-301', status: 'booked' })] });
    await w.booking().bulkImportUnits([sheet({ priceTC: '6,000,000' }), sheet({ room: 'B-301', priceTC: '3,000,000' })]);
    expect(w.unit('a')).toMatchObject({ status: 'sold', priceTC: 6_000_000 });
    expect(w.unit('b')).toMatchObject({ status: 'booked', priceTC: 3_000_000 });
  });

  it('a status column with an empty cell still means available, as it always has', async () => {
    const w = world({ units: [room({ status: 'booked', bookingId: null })] });
    await w.booking().bulkImportUnits([sheet({ status: '' })]);
    expect(w.unit('a').status).toBe('available');
  });

  it('a unit whose deal was cancelled or deleted is put back, link and all', async () => {
    for (const dead of [{ id: 'd1', status: 'cancelled', deletedAt: null }, { id: 'd1', status: 'completed', deletedAt: new Date() }]) {
      const w = world({ units: [room({ status: 'sold', bookingId: 'd1' })], deals: [dead] });
      const res = await w.booking().bulkImportUnits([sheet({ status: 'available' })]);
      expect(w.unit('a')).toMatchObject({ status: 'available', bookingId: null });
      expect(res.statusKept).toBe(0);
    }
  });

  it('a new unit gets the sheet\'s status, or available when the sheet has none', async () => {
    const w = world();
    const res = await w.booking().bulkImportUnits([sheet({ status: 'Sold' }), sheet({ room: 'B-301' })]);
    expect(w.units.map((u) => [u.room, u.status])).toEqual([['A-1204', 'sold'], ['B-301', 'available']]);
    expect(res).toEqual({ created: 2, updated: 0, priceChanges: 0, statusKept: 0 });
  });

  it('built without the hold service it errs on the side of keeping the unit', async () => {
    const w = world({ units: [room({ status: 'reserved', bookingId: 'd1' })], deals: [] });
    const res = await w.booking(false).bulkImportUnits([sheet({ status: 'available' })]);
    expect(w.unit('a')).toMatchObject({ status: 'reserved', bookingId: 'd1' });
    expect(res.statusKept).toBe(1);
  });
});

// ─── the Mango unit feed ──────────────────────────────────────────────────────

describe('the Mango unit feed', () => {
  const row = (over: Row = {}) => ({ externalId: 'M-1', project: 'X', room: 'A-1204', priceTC: 5_000_000, ...over });

  it('a unit a deal holds is not put back on the list by the ERP', async () => {
    const w = world({ units: [room({ externalId: 'M-1', status: 'reserved', bookingId: 'd1' })] });
    const res = await w.mango().upsertUnits([row({ status: 'Available' })]);
    expect(w.unit('a')).toMatchObject({ status: 'reserved', bookingId: 'd1' });
    expect(res).toEqual({ created: 0, updated: 1, priceChanges: 0, skipped: 0, statusKept: 1 });
  });

  it('a row with no status changes the price and leaves a sold room sold', async () => {
    for (const blank of [{}, { status: '' }, { status: null }]) {
      const w = world({ units: [room({ externalId: 'M-1', status: 'sold' })] });
      await w.mango().upsertUnits([row({ ...blank, priceTC: 6_000_000 })]);
      expect(w.unit('a')).toMatchObject({ status: 'sold', priceTC: 6_000_000 });
    }
  });

  it('the ERP marking a held unit sold is believed', async () => {
    const w = world({ units: [room({ externalId: 'M-1', status: 'reserved', bookingId: 'd1' })] });
    await w.mango().upsertUnits([row({ status: 'sold' })]);
    expect(w.unit('a')).toMatchObject({ status: 'sold', bookingId: 'd1' });
  });

  it('a unit nobody holds follows the ERP', async () => {
    const w = world({ units: [room({ externalId: 'M-1', status: 'booked' })] });
    const res = await w.mango().upsertUnits([row({ status: 'available' })]);
    expect(w.unit('a').status).toBe('available');
    expect(res.statusKept).toBe(0);
  });

  it('matched by project and room when the row has no external id', async () => {
    const w = world({ units: [room({ status: 'reserved', bookingId: 'd1' })] });
    const res = await w.mango().upsertUnits([row({ externalId: undefined, status: 'available' })]);
    expect(w.unit('a')).toMatchObject({ status: 'reserved', bookingId: 'd1' });
    expect(res.statusKept).toBe(1);
  });

  it('a new unit: the ERP\'s status, or available', async () => {
    const w = world();
    await w.mango().upsertUnits([row({ status: 'Booked' }), row({ externalId: 'M-2', room: 'B-301' })]);
    expect(w.units.map((u) => [u.room, u.status, u.source])).toEqual([['A-1204', 'booked', 'mango'], ['B-301', 'available', 'mango']]);
  });
});

// ─── Cancel on the Bookings page ──────────────────────────────────────────────

describe('cancelling a booking', () => {
  const three = () => [
    room({ id: 'a', room: 'A-1', status: 'booked', bookingId: 'd1' }),
    room({ id: 'b', room: 'A-2', status: 'reserved', bookingId: 'd1' }),
    room({ id: 'c', room: 'A-3', status: 'sold', bookingId: 'd1' }),
  ];

  it('gives back the booked and the reserved rooms', async () => {
    const w = world({ units: three() });
    await w.booking().cancel('d1', 'changed mind', 'u1');
    expect(w.unit('a')).toMatchObject({ status: 'available', bookingId: null });
    expect(w.unit('b')).toMatchObject({ status: 'available', bookingId: null });
  });

  it('a SOLD room stays sold, and stays with the deal', async () => {
    const w = world({ units: three() });
    await w.booking().cancel('d1', 'changed mind', 'u1');
    expect(w.unit('c')).toMatchObject({ status: 'sold', bookingId: 'd1' });
  });

  it('says how many of each, in the answer and in the audit line', async () => {
    const w = world({ units: three() });
    const res = await w.booking().cancel('d1', 'changed mind', 'u1');
    expect(res).toMatchObject({ id: 'd1', status: 'cancelled', lostReason: 'changed mind', unitsReleased: 2, unitsKeptSold: 1 });
    expect(w.audits).toEqual([['u1', 'update', 'booking', 'd1', { status: 'cancelled', lostReason: 'changed mind', unitsReleased: 2, unitsKeptSold: 1 }]]);
  });

  it('with nothing sold, nothing is reported kept', async () => {
    const w = world({ units: three().slice(0, 2) });
    expect(await w.booking().cancel('d1')).toMatchObject({ unitsReleased: 2, unitsKeptSold: 0 });
  });

  it('does not touch another booking\'s rooms', async () => {
    const w = world({ units: [...three(), room({ id: 'z', room: 'Z-9', status: 'booked', bookingId: 'other' })] });
    await w.booking().cancel('d1');
    expect(w.unit('z')).toMatchObject({ status: 'booked', bookingId: 'other' });
  });

  it('the booking is cancelled either way', async () => {
    const w = world({ units: three() });
    await w.booking().cancel('d1');
    expect(w.deal('d1').status).toBe('cancelled');
  });

  it('afterwards the sheet may put the sold room back: the deal behind it holds nothing', async () => {
    // The two halves together. Cancel keeps the sold room; the deal is now cancelled, so its
    // link no longer protects the room from a sheet that says it is free.
    const w = world({ units: three() });
    await w.booking().cancel('d1');
    await w.booking().bulkImportUnits([sheet({ room: 'A-3', status: 'available' })]);
    expect(w.unit('c')).toMatchObject({ status: 'available', bookingId: null });
  });
});

// ─── the Price List edit ──────────────────────────────────────────────────────

describe('editing a unit by hand', () => {
  it('marking it available clears the link, and leaves a record of who did it', async () => {
    const w = world({ units: [room({ status: 'sold', bookingId: 'd1' })] });
    const res = await w.booking().updateUnit('a', { status: 'available' }, 'u-manager');
    expect(res).toMatchObject({ status: 'available', bookingId: null });
    // One History row (owner, 2026-12-01: every edit is on record); the release is named in it.
    expect(w.audits).toHaveLength(1);
    expect(w.audits[0].slice(0, 4)).toEqual(['u-manager', 'update', 'unit', 'a']);
    expect(w.audits[0][4]).toMatchObject({
      released: true, fromStatus: 'sold', fromBookingId: 'd1',
      changes: ['status'], before: { status: 'sold' }, after: { status: 'available' },
    });
  });

  it('a link left behind by the old edit is cleared the next time the unit is saved as available', async () => {
    const w = world({ units: [room({ status: 'available', bookingId: 'd1' })] });
    await w.booking().updateUnit('a', { status: 'available', note: 'x' }, 'u1');
    expect(w.unit('a').bookingId).toBeNull();
  });

  it('saving it with any other status keeps the link - the dialog sends the status every time', async () => {
    // The edit dialog posts the whole form. Changing a price on a held room must not release it.
    const w = world({ units: [room({ status: 'reserved', bookingId: 'd1' })] });
    await w.booking().updateUnit('a', { status: 'reserved', priceTC: '5,100,000' }, 'u1');
    expect(w.unit('a')).toMatchObject({ status: 'reserved', bookingId: 'd1', priceTC: 5_100_000 });
    // the ordinary History row for the price, and no release in it
    expect(w.audits).toHaveLength(1);
    expect(w.audits[0][4]).toMatchObject({ changes: ['priceTC'] });
    expect(w.audits[0][4]).not.toHaveProperty('released');
  });

  it('an edit that does not mention the status leaves the link alone', async () => {
    const w = world({ units: [room({ status: 'available', bookingId: 'd1' })] });
    await w.booking().updateUnit('a', { note: 'corner unit' }, 'u1');
    expect(w.unit('a').bookingId).toBe('d1');
  });

  it('a unit nobody held is edited as before, with nothing extra written', async () => {
    const w = world({ units: [room({ status: 'booked' })] });
    const res = await w.booking().updateUnit('a', { status: 'available' }, 'u1');
    expect(res.status).toBe('available');
    // the edit is on record (History), but it released nothing
    expect(w.audits).toHaveLength(1);
    expect(w.audits[0][4]).toMatchObject({ changes: ['status'] });
    expect(w.audits[0][4]).not.toHaveProperty('released');
  });
});

// ─── what the screens say ─────────────────────────────────────────────────────

describe('telling the person what was left alone', () => {
  it('the import says how many units kept their status, and what to do about it', () => {
    expect(importKeptNote(1)).toBe(' 1 unit held by a deal kept its status - release it from the deal, or edit the unit.');
    expect(importKeptNote(3)).toBe(' 3 units held by a deal kept their status - release them from the deal, or edit the unit.');
  });

  it('and says nothing when every status was applied', () => {
    for (const n of [0, undefined, null, -1]) expect(importKeptNote(n)).toBe('');
  });

  it('the cancel says the sold unit was not released, and who can release it', () => {
    expect(cancelKeptNote('BK-0042', 1)).toBe('Booking BK-0042 was cancelled. 1 unit already SOLD was not released - a manager can set it back to Available on the Price List.');
    expect(cancelKeptNote(null, 2)).toBe('The booking was cancelled. 2 units already SOLD were not released - a manager can set them back to Available on the Price List.');
  });

  it('and says nothing for an ordinary cancel', () => {
    for (const n of [0, undefined, null]) expect(cancelKeptNote('BK-0042', n)).toBe('');
  });

  const page = (name: string) => readFileSync(join(__dirname, '../../../web/src/pages', name), 'utf8');

  it('the Bookings page shows it', () => {
    const src = page('BookingPage.tsx');
    expect(src).toContain('setNotice(cancelKeptNote(cancelFor.bookingNo, r.data?.unitsKeptSold))');
    expect(src).toContain('{notice && <Alert severity="warning"');
  });

  it('the Price List import shows it, and leaves it on screen long enough to read', () => {
    const src = page('PriceListPage.tsx');
    expect(src).toContain('${importKeptNote(r.data.statusKept)}');
    expect(src).toContain('setTimeout(onDone, r.data.statusKept ? 6000 : 1200)');
  });
});

// ─── every writer of the unit table ───────────────────────────────────────────

describe('tripwire: who writes the unit table', () => {
  /**
   * 2026-11-17 a rule was hooked to the writers somebody remembered rather than to all of them,
   * seven times in one day. The hold had been made careful; four other writers of the same column
   * had not been looked at. This counts them. When it fails, a unit write was added or removed:
   * decide whether it sets `status` or `bookingId`, give it one of the rules in
   * unit-link.rules.ts if it does, and then change the number.
   */
  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
    });
  }

  it('four files, and no more writes than were read', () => {
    const src = join(__dirname, '../../src');
    const found: Record<string, number> = {};
    for (const f of files(src)) {
      const n = (readFileSync(f, 'utf8').match(/\bunit\s*\.\s*(update|updateMany|upsert|create|createMany|delete|deleteMany)\(/g) ?? []).length;
      if (n) found[f.slice(src.length + 1).replace(/\\/g, '/')] = n;
    }
    expect(found).toEqual({
      // create booking (booked), cancel, promo, edit, sheet update, sheet create, delete
      'booking/booking.service.ts': 7,
      // Convert to Sold
      'deals/deals.service.ts': 1,
      // release, hold; and applyFeedRow - the feeds' conditional write and its status-less fallback
      'deals/unit-hold.service.ts': 4,
      // feed update, feed create
      'integrations/mango/mango.service.ts': 2,
    });
  });
});

// ─── a hand edit made in a dialog opened before somebody else moved the unit (2026-11-18 review) ─

describe('editing a unit that changed while the dialog was open', () => {
  it('a price-only save does not touch the status - the hold a deal took meanwhile stays', async () => {
    // The dialog now sends only what changed (unitEditPatch).
    const w = world({ units: [room({ status: 'reserved', bookingId: 'd1' })] });
    await w.booking().updateUnit('a', { priceTC: '5,500,000' }, 'u-mgr');
    expect(w.unit('a')).toMatchObject({ status: 'reserved', bookingId: 'd1', priceTC: 5_500_000 });
    expect(w.audits).toHaveLength(1);
    expect(w.audits[0][4]).toMatchObject({ changes: ['priceTC'] });
    expect(w.audits[0][4]).not.toHaveProperty('released');
  });

  it('a status change made from a status the unit no longer has is refused, and nothing is written', async () => {
    // Opened while available; a deal reserved it; the manager then set it to available on purpose.
    const w = world({ units: [room({ status: 'reserved', bookingId: 'd1' })] });
    const edit = w.booking().updateUnit('a', { status: 'available', expectedStatus: 'available', priceTC: '1' }, 'u-mgr');
    await expect(edit).rejects.toBeInstanceOf(ConflictException);
    await expect(w.booking().updateUnit('a', { status: 'available', expectedStatus: 'available' }, 'u-mgr'))
      .rejects.toThrow('This unit changed while it was open - it is now reserved, not available. Close it and open it again.');
    expect(w.unit('a')).toMatchObject({ status: 'reserved', bookingId: 'd1', priceTC: 5_000_000 });
    expect(w.audits).toHaveLength(0);
  });

  it('when the unit is still at the status the dialog saw, the change is applied - a release included', async () => {
    const w = world({ units: [room({ status: 'sold', bookingId: 'd1' })] });
    await w.booking().updateUnit('a', { status: 'available', expectedStatus: 'sold' }, 'u-mgr');
    expect(w.unit('a')).toMatchObject({ status: 'available', bookingId: null });
  });

  it('an edit that does not say what it changed from is applied as before (an older tab, the API)', async () => {
    const w = world({ units: [room({ status: 'booked' })] });
    await w.booking().updateUnit('a', { status: 'sold' }, 'u1');
    expect(w.unit('a').status).toBe('sold');
  });

  it('the status is stored normalised, and an unknown one is refused', async () => {
    const w = world({ units: [room({ status: 'booked' })] });
    await w.booking().updateUnit('a', { status: ' Sold ' }, 'u1');
    expect(w.unit('a').status).toBe('sold');
    await expect(w.booking().updateUnit('a', { status: 'transferred' }, 'u1')).rejects.toThrow('Status must be available, reserved, booked or sold');
    await expect(w.booking().updateUnit('a', { status: '' }, 'u1')).rejects.toBeInstanceOf(BadRequestException);
    expect(w.unit('a').status).toBe('sold');
  });
});

describe('what the edit dialog sends', () => {
  const before = { floor: '12', status: 'available', priceTC: '5000000', note: '' };

  it('only the fields that were changed', () => {
    expect(unitEditPatch(before, { ...before, priceTC: '5500000' })).toEqual({ priceTC: '5500000' });
    expect(unitEditPatch(before, { ...before })).toEqual({});
  });

  it('a status change carries the status it was changed from', () => {
    expect(unitEditPatch(before, { ...before, status: 'sold', note: 'x' })).toEqual({ status: 'sold', note: 'x', expectedStatus: 'available' });
  });

  it('the dialog sends that, not the whole form', () => {
    const page = readFileSync(join(__dirname, '../../../web/src/pages/PriceListPage.tsx'), 'utf8');
    expect(page).toContain('const body = unitEditPatch(initialF, f);');
    expect(page).toContain('await api.patch(`/bookings/units/${unit.id}`, body);');
    expect(page).not.toContain('await api.patch(`/bookings/units/${unit.id}`, f);');
  });

  it('the rule: unchanged, empty or missing expectations pass; a different current status does not', () => {
    expect(staleUnitEdit('reserved', undefined)).toBeNull();
    expect(staleUnitEdit('reserved', '')).toBeNull();
    expect(staleUnitEdit(' Reserved', 'reserved')).toBeNull();
    expect(staleUnitEdit(null, 'available')).toBeNull();
    expect(staleUnitEdit('booked', 'available')).toMatch(/now booked, not available/);
  });
});

// ─── a feed writes against the unit as it is, not as it was read (review of 2026-11-18, finding 9) ─

describe('a feed row and a hold that land at the same moment', () => {
  it('the hold that arrived between the read and the write is kept - the rest of the row is applied', async () => {
    // The sheet read A-1204 as available and nobody's. Before its write, a deal reserved it.
    const w = world({ units: [room({ status: 'reserved', bookingId: 'd1' })] });
    const stale = { id: 'a', status: 'available', bookingId: null };
    const res = await w.hold.applyFeedRow(stale, 'available', { priceTC: 6_000_000 });
    expect(w.unit('a')).toMatchObject({ status: 'reserved', bookingId: 'd1', priceTC: 6_000_000 });
    expect(res).toEqual({ kept: true });
  });

  it('when nothing changed in between, the row is applied as decided', async () => {
    const w = world({ units: [room({ status: 'booked' })] });
    const res = await w.hold.applyFeedRow({ id: 'a', status: 'booked', bookingId: null }, 'available', { priceTC: 1 });
    expect(w.unit('a')).toMatchObject({ status: 'available', priceTC: 1 });
    expect(res).toEqual({ kept: false });
  });

  it('a change that keeps happening: the rest of the row is written and the status left alone', async () => {
    const w = world({ units: [room({ status: 'reserved', bookingId: 'd0' })] });
    // every read sees a different holder than the unit then has
    let n = 0;
    const prisma = (w.hold as any).prisma;
    const realUpdateMany = prisma.unit.updateMany;
    prisma.unit.updateMany = async () => ({ count: 0 });
    prisma.unit.findUnique = async () => ({ id: 'a', status: 'reserved', bookingId: `d${++n}` });
    const res = await w.hold.applyFeedRow({ id: 'a', status: 'available', bookingId: null }, 'available', { priceTC: 7 });
    prisma.unit.updateMany = realUpdateMany;
    expect(res).toEqual({ kept: true });
    // the price is written; the status and the holder are left exactly as they were
    expect(w.unit('a')).toMatchObject({ status: 'reserved', bookingId: 'd0', priceTC: 7 });
  });

  it('a unit RELEASED between the read and the write gets the status from the feed on the second look', async () => {
    // Read as held by d1 (so the sheet's "available" would have been kept back); by the write the
    // deal had let it go and it was sold to nobody in particular. Decided again, the feed applies.
    const w = world({ units: [room({ status: 'sold', bookingId: null })] });
    const res = await w.hold.applyFeedRow({ id: 'a', status: 'reserved', bookingId: 'd1' }, 'available', { priceTC: 2 });
    expect(res).toEqual({ kept: false });
    expect(w.unit('a')).toMatchObject({ status: 'available', bookingId: null, priceTC: 2 });
  });

  it('the sheet import and the Mango feed both write through it', () => {
    const booking = readFileSync(join(__dirname, '../../src/booking/booking.service.ts'), 'utf8');
    const mango = readFileSync(join(__dirname, '../../src/integrations/mango/mango.service.ts'), 'utf8');
    expect(booking).toContain('(await this.unitHold.applyFeedRow(ex, incoming, data)).kept');
    expect(mango).toContain('(await this.unitHold.applyFeedRow(ex, incoming, rest)).kept');
  });

  it('the write is conditional on the status AND the holder it was decided from', () => {
    const s = readFileSync(join(__dirname, '../../src/deals/unit-hold.service.ts'), 'utf8');
    expect(s).toContain('where: { id: seen.id, status: seen.status ?? undefined, bookingId: seen.bookingId ?? null },');
  });
});
