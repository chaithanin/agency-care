import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { DealsService } from '../../src/deals/deals.service';
import { UnitHoldService } from '../../src/deals/unit-hold.service';

/**
 * Taking and releasing the exclusive hold on a deal's units.
 *
 * The rules themselves are tested in unit-link.spec.ts. What is tested here is the WRITE: which
 * rows actually change, because the dangerous mistakes in this feature are all in the `where`
 * clause rather than in the decision - freeing a room another deal is holding, freeing one that
 * has been sold, or taking one that was never free.
 *
 * The database here is a small in-memory one that applies the `where` it is given. The first
 * version of this file used a fake that returned a count for whatever it was asked, which is why
 * it could not see that a hold was written over a `sold` room: the fake never looked at the room.
 */

type Row = Record<string, any>;

function matches(u: Row, where: Row): boolean {
  if (where.id?.in && !where.id.in.includes(u.id)) return false;
  if ('bookingId' in where) {
    if (where.bookingId && typeof where.bookingId === 'object') {
      if (!where.bookingId.in.includes(u.bookingId)) return false;
    } else if ((u.bookingId ?? null) !== where.bookingId) return false;
  }
  if ('status' in where && u.status !== where.status) return false;
  return true;
}

function world(opts: { deals?: Row[]; isWon?: boolean; units?: Row[]; broken?: boolean } = {}) {
  const deals = opts.deals ?? [{ id: 'd1', status: 'holding_reservation', unitIds: ['a'], deletedAt: null }];
  const units = (opts.units ?? [{ id: 'a', status: 'available', bookingId: null }]).map((u) => ({ ...u }));
  const writes: { where: Row; data: Row }[] = [];
  const looked: string[] = [];
  const emitted: unknown[] = [];
  const prisma = {
    booking: {
      findUnique: async ({ where }: { where: Row }) => {
        if (opts.broken) throw new Error('database is away');
        looked.push(where.id);
        return deals.find((d) => d.id === where.id) ?? null;
      },
      findMany: async ({ where }: { where: Row }) => {
        if (opts.broken) throw new Error('database is away');
        return deals.filter((d) => where.id.in.includes(d.id) && (d.unitIds ?? []).length > 0).map((d) => ({ id: d.id }));
      },
    },
    dealStage: { findUnique: async () => ({ isWon: opts.isWon ?? false }) },
    unit: {
      findMany: async ({ where }: { where: Row }) => units.filter((u) => matches(u, where)).map((u) => ({ ...u })),
      updateMany: async (args: { where: Row; data: Row }) => {
        writes.push(args);
        let count = 0;
        for (const u of units) if (matches(u, args.where)) { Object.assign(u, args.data); count++; }
        return { count };
      },
    },
  };
  const service = new UnitHoldService(prisma as never, { emitChange: (...a: unknown[]) => emitted.push(a) } as never);
  const unit = (id: string) => units.find((u) => u.id === id)!;
  return { service, writes, unit, looked, emitted, prisma };
}

const deal = (over: Row = {}) => ({ id: 'd1', status: 'holding_reservation', unitIds: ['a'], deletedAt: null, ...over });
const mine = (over: Row = {}) => ({ id: 'a', status: 'reserved', bookingId: 'd1', ...over });

describe('taking the hold', () => {
  it('reserves the picked units once the deal is at Holding / Reservation', async () => {
    const w = world();
    const res = await w.service.sync('d1');
    expect(w.unit('a')).toEqual({ id: 'a', status: 'reserved', bookingId: 'd1' });
    expect(res).toEqual({ held: ['a'], released: [], missed: [] });
  });

  it('will not take a unit another deal holds', async () => {
    const w = world({ units: [{ id: 'a', status: 'reserved', bookingId: 'other' }] });
    const res = await w.service.sync('d1');
    expect(w.unit('a')).toEqual({ id: 'a', status: 'reserved', bookingId: 'other' });
    expect(res.missed).toEqual(['a']);
    expect(res.held).toEqual([]);
  });

  it('will not take a unit the feed marked sold or booked, though nobody points at it', async () => {
    // The unit feed sets a status and no booking id - 208 `booked` rooms on production the day
    // this was found. A deal picks one while it is still available; the feed marks it sold; the
    // deal reaches Holding. Asking only "does nobody point at it?" wrote `reserved` over `sold`,
    // and the room went back on the market when the deal was later lost.
    for (const status of ['sold', 'booked', 'reserved', 'transferred']) {
      const w = world({ units: [{ id: 'a', status, bookingId: null }] });
      const res = await w.service.sync('d1');
      expect(w.unit('a')).toEqual({ id: 'a', status, bookingId: null });
      expect(res).toEqual({ held: [], released: [], missed: ['a'] });
    }
    // Control: the same room, available, IS taken. Without this the loop above would pass for a
    // service that never held anything.
    const w = world();
    expect((await w.service.sync('d1')).held).toEqual(['a']);
  });

  it('the write itself asks for a free unit, so a race loses instead of overwriting', async () => {
    // Two deals reach the holding stage within the same second, or the feed lands between this
    // call's read and its write. The filter is the guard; the in-memory plan cannot be.
    const w = world();
    await w.service.sync('d1');
    expect(w.writes[0].where).toEqual({ id: { in: ['a'] }, bookingId: null, status: 'available' });
  });

  it('says WHICH units it could not hold, not how many', async () => {
    const w = world({
      deals: [deal({ unitIds: ['a', 'b', 'c'] })],
      units: [
        { id: 'a', status: 'available', bookingId: null },
        { id: 'b', status: 'sold', bookingId: null },
        { id: 'c', status: 'reserved', bookingId: 'other' },
      ],
    });
    expect(await w.service.sync('d1')).toEqual({ held: ['a'], released: [], missed: ['b', 'c'] });
  });

  it('does nothing while the deal is below the holding stage', async () => {
    const w = world({ deals: [deal({ status: 'first_follow_up' })] });
    await w.service.sync('d1');
    expect(w.writes).toHaveLength(0);
  });

  it('a deal already holding what it picks writes nothing at all', async () => {
    // This runs on every stage move and every unit edit. A plan that always wrote would churn
    // `updatedAt` on units nobody touched and make the unit history unreadable.
    const w = world({ units: [mine()] });
    await w.service.sync('d1');
    expect(w.writes).toHaveLength(0);
    expect(w.emitted).toHaveLength(0);
  });
});

describe('releasing it', () => {
  it('frees what the deal held and no longer picks', async () => {
    const w = world({ deals: [deal({ unitIds: [] })], units: [mine()] });
    const res = await w.service.sync('d1');
    expect(w.unit('a')).toEqual({ id: 'a', status: 'available', bookingId: null });
    expect(res.released).toEqual(['a']);
  });

  it('frees everything when the deal falls back below the holding stage', async () => {
    const w = world({ deals: [deal({ status: 'second_follow_up' })], units: [mine()] });
    await w.service.sync('d1');
    expect(w.unit('a').status).toBe('available');
  });

  it('frees only rows this deal holds, in the query as well as the plan', async () => {
    const w = world({ deals: [deal({ status: 'open', unitIds: [] })], units: [mine()] });
    await w.service.sync('d1');
    expect(w.writes[0].where.bookingId).toBe('d1');
    expect(w.writes[0].where.status).toBe('reserved');
  });

  it('NEVER frees a sold unit', async () => {
    // Somebody drags a won card back to an earlier column. Without this a room that has been paid
    // for returns to the available list, to be shown to a second customer.
    const w = world({ deals: [deal({ status: 'open', unitIds: [] })], units: [mine({ status: 'sold' })] });
    await w.service.sync('d1');
    expect(w.unit('a')).toEqual({ id: 'a', status: 'sold', bookingId: 'd1' });
    expect(w.writes).toHaveLength(0);
  });

  it('NEVER frees a unit booked from the Bookings page', async () => {
    // The Bookings page points a unit at its deal with status `booked` and leaves `unitIds`
    // empty. Moving that deal's stage used to free the room. Every stage, and a delete.
    for (const d of [
      deal({ status: 'open', unitIds: [] }),
      deal({ unitIds: [] }),
      deal({ unitIds: [], deletedAt: new Date() }),
    ]) {
      const w = world({ deals: [d], units: [mine({ status: 'booked' })] });
      await w.service.sync('d1');
      expect(w.unit('a')).toEqual({ id: 'a', status: 'booked', bookingId: 'd1' });
    }
    // Control: reserved by this mechanism, the same move does free it.
    const w = world({ deals: [deal({ status: 'open', unitIds: [] })], units: [mine()] });
    await w.service.sync('d1');
    expect(w.unit('a').status).toBe('available');
  });

  it('a booked unit beside a reserved one: only the reserved one is given back', async () => {
    const w = world({
      deals: [deal({ status: 'open', unitIds: [] })],
      units: [mine({ id: 'booked-one', status: 'booked' }), mine({ id: 'reserved-one' })],
    });
    await w.service.sync('d1');
    expect(w.unit('booked-one').bookingId).toBe('d1');
    expect(w.unit('reserved-one')).toEqual({ id: 'reserved-one', status: 'available', bookingId: null });
  });

  it('a deleted deal gives its units back', async () => {
    const w = world({ deals: [deal({ deletedAt: new Date() })], units: [mine()] });
    await w.service.sync('d1');
    expect(w.unit('a').status).toBe('available');
  });

  it('a deal that no longer exists is left alone rather than throwing', async () => {
    const w = world({ deals: [] });
    await expect(w.service.sync('gone')).resolves.toEqual({ held: [], released: [], missed: [] });
    expect(w.writes).toHaveLength(0);
  });
});

describe('a won deal', () => {
  it('holds whatever its stage is called', async () => {
    // Stage keys are configurable per deployment, so a won stage must not have to be in a list.
    const w = world({ deals: [deal({ status: 'a_local_stage_name' })], isWon: true });
    await w.service.sync('d1');
    expect(w.unit('a')).toEqual({ id: 'a', status: 'reserved', bookingId: 'd1' });
  });

  it('sold as ONE unit, it lets go of the others it was holding', async () => {
    // Convert to Sold Deal rewrites the list to the single unit sold. A deal that had been
    // holding A-1204 and A-1205 and was sold as A-1204 used to leave A-1205 reserved against a
    // deal that no longer listed it: off the market, with nothing on any screen to say why.
    const w = world({
      deals: [deal({ status: 'completed', unitIds: ['a'] })], isWon: true,
      units: [mine({ id: 'a', status: 'sold' }), mine({ id: 'b' })],
    });
    const res = await w.service.sync('d1');
    expect(w.unit('a')).toEqual({ id: 'a', status: 'sold', bookingId: 'd1' });
    expect(w.unit('b')).toEqual({ id: 'b', status: 'available', bookingId: null });
    expect(res).toEqual({ held: [], released: ['b'], missed: [] });
  });
});

describe('for callers whose own write already stood', () => {
  it('a failure is logged and swallowed, not thrown', async () => {
    // The alternative is a save that reports failure after it has already written the deal.
    const w = world({ broken: true });
    await expect(w.service.syncQuietly('d1', 'a test')).resolves.toBeNull();
    // Control: `sync` itself does throw, so the line above is the wrapper's doing.
    await expect(w.service.sync('d1')).rejects.toThrow('database is away');
  });

  it('and returns what happened when it worked', async () => {
    const w = world();
    expect(await w.service.syncQuietly('d1', 'a test')).toEqual({ held: ['a'], released: [], missed: [] });
  });
});

describe('after a write that moved many deals', () => {
  const many = () => world({
    deals: [
      deal({ id: 'picks', unitIds: ['a'] }),
      deal({ id: 'plain', unitIds: [] }),
      deal({ id: 'left-holding', status: 'open', unitIds: [] }),
    ],
    units: [
      { id: 'a', status: 'available', bookingId: null },
      { id: 'b', status: 'reserved', bookingId: 'left-holding' },
      { id: 'c', status: 'booked', bookingId: 'plain' },
    ],
  });

  it('looks properly only at deals that picked a unit or still hold one', async () => {
    // An import writes a stage onto a thousand deals, nearly all of which have never picked a
    // unit. Three reads apiece would be three thousand queries to change nothing.
    const w = many();
    const n = await w.service.syncMany(['picks', 'plain', 'left-holding'], 'a test');
    expect(n).toBe(2);
    expect(w.looked.sort()).toEqual(['left-holding', 'picks']);
  });

  it('and does the work for those: takes for one, gives back for the other', async () => {
    const w = many();
    await w.service.syncMany(['picks', 'plain', 'left-holding'], 'a test');
    expect(w.unit('a')).toEqual({ id: 'a', status: 'reserved', bookingId: 'picks' });
    expect(w.unit('b')).toEqual({ id: 'b', status: 'available', bookingId: null });
    // a Bookings-page room is not a hold of ours and does not make its deal worth a look
    expect(w.unit('c')).toEqual({ id: 'c', status: 'booked', bookingId: 'plain' });
  });

  it('nothing to do is no query at all', async () => {
    const w = many();
    expect(await w.service.syncMany([], 'a test')).toBe(0);
    expect(await w.service.syncMany(['', ''], 'a test')).toBe(0);
    expect(w.looked).toHaveLength(0);
  });

  it('the same deal named twice is looked at once', async () => {
    const w = many();
    await w.service.syncMany(['picks', 'picks'], 'a test');
    expect(w.looked).toEqual(['picks']);
  });

  it('a failure is logged, not thrown - the import already happened', async () => {
    const w = world({ broken: true });
    await expect(w.service.syncMany(['d1'], 'a test')).resolves.toBe(0);
  });
});

describe('DealsService still answers to the old name', () => {
  it('and builds the hold service itself when a bare test did not supply one', async () => {
    const w = world();
    const svc = new DealsService(
      w.prisma as never, { log: async () => {} } as never, { emitChange: () => {} } as never,
      {} as never, {} as never, undefined, undefined, undefined,
    );
    expect(await svc.syncUnitHold('d1')).toEqual({ held: ['a'], released: [], missed: [] });
    expect(w.unit('a').bookingId).toBe('d1');
  });
});

describe('every path that writes a stage onto a deal calls it', () => {
  const src = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
  const DEALS = src('deals', 'deals.service.ts');

  it('inside DealsService: the board, the dialog, delete, restore and conversion', () => {
    // The first version had three callers and missed that the dialog moves the stage too.
    expect((DEALS.match(/this\.syncUnitHold\(/g) ?? [])).toHaveLength(5);
    expect(DEALS).toContain('syncUnitHold(${id}) after stage move failed');
    expect(DEALS).toContain('syncUnitHold(${id}) after delete failed');
    expect(DEALS).toContain('syncUnitHold(${id}) after restore failed');
    expect(DEALS).toContain('syncUnitHold(${id}) after conversion failed');
  });

  it('the dialog re-asks when the STAGE changed, not only when the list did', () => {
    // Choosing a Follow-up / Report Status in the deal dialog drops the card into the matching
    // column. That is a stage move made by `update`, and the hold has to follow it.
    expect(DEALS).toContain("if (changes.includes('unitIds') || changes.includes('status')) {");
    expect(DEALS).not.toContain("if (changes.includes('unitIds')) {");
    expect(DEALS).toContain("if (!changes.includes('status')) changes.push('status');");
  });

  it('the two imports bring the deals they re-staged into step afterwards', () => {
    expect(DEALS).toContain("await this.unitHolds().syncMany(restaged, 'Venio import');");
    expect(DEALS).toContain("await this.unitHolds().syncMany(restaged, 'deal file import');");
    expect((DEALS.match(/restaged\.push\(prev\.id\)/g) ?? [])).toHaveLength(2);
  });

  it('the Bookings page: edit, advance and revert', () => {
    const s = src('booking', 'booking.service.ts');
    expect(s).toContain("if ('status' in data) await this.unitHold?.syncQuietly(id, 'booking edit');");
    expect(s).toContain("await this.unitHold?.syncQuietly(id, 'booking advance');");
    expect(s).toContain("await this.unitHold?.syncQuietly(id, 'booking revert');");
  });

  it('an office visit that moves the customer\'s deal', () => {
    expect(src('office-visit', 'office-visit.service.ts'))
      .toContain("await this.unitHold?.syncQuietly(target.dealId, 'office visit');");
  });

  it('a lead whose status moves all its deals', () => {
    const s = src('customer-lead', 'customer-lead.service.ts');
    expect(s).toContain("await this.unitHold?.syncMany(movedIds, 'lead status change');");
    // the ids are read with the SAME filter the write uses, before the write changes what matches
    expect(s.indexOf('findMany({ where: moving')).toBeGreaterThan(-1);
    expect(s.indexOf('findMany({ where: moving')).toBeLessThan(s.indexOf('where: moving,\n'));
  });

  it('the Mango booking feed', () => {
    const s = src('integrations', 'mango', 'mango.service.ts');
    expect(s).toContain("await this.unitHold?.syncMany(restaged, 'Mango booking feed');");
    expect(s).toContain('restaged.push(ex.id);');
  });

  it('the service is global, so none of those has to import DealsModule to reach it', () => {
    expect(src('deals', 'unit-hold.module.ts')).toMatch(/@Global\(\)\s*@Module/);
    expect(src('app.module.ts')).toMatch(/^\s+UnitHoldModule,$/m);
  });

  it('an ELEVENTH place that writes a deal row trips this', () => {
    // Seven of the ten were missed the first time because nobody had counted them. This is the
    // count. A new `booking.update(` or `booking.updateMany(` anywhere in the API changes a number
    // below; whoever adds it decides whether it can change `status`, calls UnitHoldService if so,
    // and updates the number. It is a tripwire, not a proof - it cannot see what a write sets.
    const found: Record<string, number> = {};
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) { walk(p); continue; }
        if (!name.endsWith('.ts') || name.endsWith('.spec.ts')) continue;
        const n = (readFileSync(p, 'utf8').match(/booking\.(update|updateMany|upsert)\(/g) ?? []).length;
        if (n) found[p.split(/[\\/]src[\\/]/)[1].replace(/\\/g, '/')] = n;
      }
    };
    walk(join(__dirname, '..', '..', 'src'));
    expect(found).toEqual({
      'booking/booking.service.ts': 4,                 // edit, advance, revert (synced) + cancel (frees its own rooms)
      'commission/commission.service.ts': 1,           // no stage
      'customer-lead/customer-lead.service.ts': 2,     // status move (synced) + seller ids
      'deals/deals.service.ts': 8,                     // 5 synced, 2 imports (synced after the loop), 1 timestamp
      'deals/departed-deals.service.ts': 2,            // seller ids
      'deals/hold-follow-up.service.ts': 1,            // why on hold + deadline (expire date), no stage
      'deals/online-follow-up.plans.ts': 1,            // the next follow-up of a new 3-day plan, no stage
      'deals/online-follow-up.service.ts': 1,          // the next follow-up a report sets, no stage
      'deals/seller-link.service.ts': 1,               // seller id
      'integrations/mango/mango.service.ts': 1,        // feed (synced after the loop)
      'notifications/reminder.service.ts': 2,          // a timestamp
      'office-visit/office-visit.service.ts': 1,       // status move (synced)
    });
  });

  it('Convert to Sold Deal keeps the single `unitId`, the list and the count in step', () => {
    // Three fields have meant "which unit" since #334: `unit` (free text), `unitId` (the sold
    // one) and `unitIds` (the list). The sold one must be IN the list, and the count follows it.
    expect(DEALS).toContain('unitIds: input.unitId ? [input.unitId] : before.unitIds ?? [],');
    expect(DEALS).toContain('unitCount: unitCountFor(input.unitId ? [input.unitId] : before.unitIds ?? [], before.unitCount),');
  });

  it('the picker and the sold-deal wizard offer the same units', () => {
    // One filter, used twice. Two copies is how a unit appears in one picker and not the other.
    expect((DEALS.match(/pickableUnitWhere\(/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(DEALS).not.toContain("OR: [{ status: 'available' }, { bookingId: id }] }");
  });
});
