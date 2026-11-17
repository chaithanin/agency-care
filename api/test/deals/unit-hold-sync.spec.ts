import { readFileSync } from 'fs';
import { join } from 'path';
import { DealsService } from '../../src/deals/deals.service';

/**
 * Taking and releasing the exclusive hold on a deal's units.
 *
 * The rules themselves are tested in unit-link.spec.ts. What is tested here is the WRITE: which
 * rows the service actually touches, because the dangerous mistakes in this feature are all in the
 * `where` clause rather than in the decision — freeing a room another deal is holding, or freeing
 * one that has been sold.
 */

type Row = Record<string, any>;

function make(opts: { deal?: Row | null; isWon?: boolean; held?: Row[] } = {}) {
  const updates: { where: Row; data: Row }[] = [];
  const prisma = {
    booking: {
      findUnique: async () => (opts.deal === undefined
        ? { id: 'd1', status: 'holding_reservation', unitIds: ['a'], deletedAt: null }
        : opts.deal),
    },
    dealStage: { findUnique: async () => ({ isWon: opts.isWon ?? false }) },
    unit: {
      findMany: async () => opts.held ?? [],
      updateMany: async (args: { where: Row; data: Row }) => {
        updates.push(args);
        const ids = args.where?.id?.in ?? [];
        return { count: ids.length };
      },
    },
  };
  const service = new DealsService(
    prisma as never,
    { log: async () => {} } as never,
    { emitChange: () => {} } as never,
    {} as never, {} as never, undefined, undefined, undefined,
  );
  return { service, updates };
}

const held = (over: Row = {}) => ({ id: 'a', status: 'reserved', bookingId: 'd1', ...over });

describe('taking the hold', () => {
  it('reserves the picked units once the deal is at Holding / Reservation', async () => {
    const { service, updates } = make();
    await service.syncUnitHold('d1');
    expect(updates).toHaveLength(1);
    expect(updates[0].data).toEqual({ status: 'reserved', bookingId: 'd1' });
    expect(updates[0].where.id.in).toEqual(['a']);
  });

  it('will not take a unit somebody else grabbed between the read and the write', async () => {
    // The race this guards: two deals reach the holding stage within the same second. The filter
    // means the loser's update matches no rows instead of overwriting the winner's booking id.
    const { service, updates } = make();
    await service.syncUnitHold('d1');
    expect(updates[0].where.OR).toEqual([{ bookingId: null }, { bookingId: 'd1' }]);
  });

  it('does nothing while the deal is below the holding stage', async () => {
    const { service, updates } = make({ deal: { id: 'd1', status: 'first_follow_up', unitIds: ['a'], deletedAt: null } });
    await service.syncUnitHold('d1');
    expect(updates).toHaveLength(0);
  });

  it('a deal already holding what it picks writes nothing at all', async () => {
    // This runs on every stage move and every unit edit. A plan that always wrote would churn
    // `updatedAt` on units nobody touched and make the unit history unreadable.
    const { service, updates } = make({ held: [held()] });
    await service.syncUnitHold('d1');
    expect(updates).toHaveLength(0);
  });
});

describe('releasing it', () => {
  it('frees what the deal held and no longer picks', async () => {
    const { service, updates } = make({
      deal: { id: 'd1', status: 'holding_reservation', unitIds: [], deletedAt: null },
      held: [held()],
    });
    await service.syncUnitHold('d1');
    expect(updates).toHaveLength(1);
    expect(updates[0].data).toEqual({ status: 'available', bookingId: null });
  });

  it('frees everything when the deal falls back below the holding stage', async () => {
    const { service, updates } = make({
      deal: { id: 'd1', status: 'second_follow_up', unitIds: ['a'], deletedAt: null },
      held: [held()],
    });
    await service.syncUnitHold('d1');
    expect(updates[0].data).toEqual({ status: 'available', bookingId: null });
  });

  it('frees only rows this deal holds, even if the plan named more', async () => {
    // Belt and braces with the rule: `bookingId` in the WHERE means a release can never touch a
    // room another deal has, whatever the in-memory plan decided.
    const { service, updates } = make({
      deal: { id: 'd1', status: 'open', unitIds: [], deletedAt: null },
      held: [held()],
    });
    await service.syncUnitHold('d1');
    expect(updates[0].where.bookingId).toBe('d1');
  });

  it('NEVER frees a sold unit, in the rule AND in the query', async () => {
    // Somebody drags a won card back to an earlier column. Without this a room that has been paid
    // for returns to the available list, to be shown to a second customer.
    const { service, updates } = make({
      deal: { id: 'd1', status: 'open', unitIds: [], deletedAt: null },
      held: [held({ status: 'sold' })],
    });
    await service.syncUnitHold('d1');
    expect(updates).toHaveLength(0); // the rule stopped it

    // and the query would have refused too, had the rule let it through
    const { service: s2, updates: u2 } = make({
      deal: { id: 'd1', status: 'open', unitIds: [], deletedAt: null },
      held: [held({ id: 'b' }), held({ id: 'c' })],
    });
    await s2.syncUnitHold('d1');
    expect(u2[0].where.status).toBe('reserved');
  });

  it('NEVER frees a unit booked from the Bookings page', async () => {
    // The Bookings page points a unit at its deal with status `booked` and leaves `unitIds`
    // empty. Moving that deal's stage used to free the room. Every stage, and a delete.
    for (const deal of [
      { id: 'd1', status: 'open', unitIds: [], deletedAt: null },
      { id: 'd1', status: 'holding_reservation', unitIds: [], deletedAt: null },
      { id: 'd1', status: 'holding_reservation', unitIds: [], deletedAt: new Date() },
    ]) {
      const { service, updates } = make({ deal, held: [held({ status: 'booked' })] });
      await service.syncUnitHold('d1');
      expect(updates).toHaveLength(0);
    }
    // Control: reserved by this mechanism, the same move does free it.
    const { service, updates } = make({
      deal: { id: 'd1', status: 'open', unitIds: [], deletedAt: null }, held: [held()],
    });
    await service.syncUnitHold('d1');
    expect(updates).toHaveLength(1);
  });

  it('a booked unit beside a reserved one: only the reserved one is named in the release', async () => {
    const { service, updates } = make({
      deal: { id: 'd1', status: 'open', unitIds: [], deletedAt: null },
      held: [held({ id: 'booked-one', status: 'booked' }), held({ id: 'reserved-one' })],
    });
    await service.syncUnitHold('d1');
    expect(updates).toHaveLength(1);
    expect(updates[0].where.id.in).toEqual(['reserved-one']);
  });

  it('a deleted deal gives its units back', async () => {
    const { service, updates } = make({
      deal: { id: 'd1', status: 'holding_reservation', unitIds: ['a'], deletedAt: new Date() },
      held: [held()],
    });
    await service.syncUnitHold('d1');
    expect(updates[0].data).toEqual({ status: 'available', bookingId: null });
  });

  it('a deal that no longer exists is left alone rather than throwing', async () => {
    const { service, updates } = make({ deal: null });
    await expect(service.syncUnitHold('gone')).resolves.toBeUndefined();
    expect(updates).toHaveLength(0);
  });
});

describe('a won deal', () => {
  it('holds whatever its stage is called', async () => {
    // Stage keys are configurable per deployment, so a won stage must not have to be in a list.
    const { service, updates } = make({
      deal: { id: 'd1', status: 'a_local_stage_name', unitIds: ['a'], deletedAt: null },
      isWon: true,
    });
    await service.syncUnitHold('d1');
    expect(updates[0].data).toEqual({ status: 'reserved', bookingId: 'd1' });
  });
});

describe('every path that can change the answer calls it', () => {
  const SRC = readFileSync(join(__dirname, '..', '..', 'src', 'deals', 'deals.service.ts'), 'utf8');

  it('editing the picked list, moving the stage, and deleting the deal', () => {
    // Three callers. Miss one and the hold silently drifts from what the board shows — which is
    // invisible until somebody is sold a room that was already taken.
    expect((SRC.match(/this\.syncUnitHold\(/g) ?? [])).toHaveLength(3);
    expect(SRC).toContain("if (changes.includes('unitIds')) {");
    expect(SRC).toContain('syncUnitHold(${id}) after stage move failed');
    expect(SRC).toContain('syncUnitHold(${id}) after delete failed');
  });

  it('a failure is logged, not thrown — the edit itself still stands', () => {
    // The alternative is a save that reports failure after it has already written the deal.
    expect(SRC).toContain('this.logger.warn(`syncUnitHold(');
  });

  it('Convert to Sold Deal keeps the single `unitId` and the list in step', () => {
    // Three fields have meant "which unit" since this change: `unit` (free text), `unitId` (the
    // sold one) and `unitIds` (the list). The sold one must be IN the list, or the dialog shows no
    // unit on a deal that plainly has one.
    expect(SRC).toContain('unitIds: input.unitId ? [input.unitId] : before.unitIds ?? [],');
  });

  it('the picker and the sold-deal wizard offer the same units', () => {
    // One filter, used twice. Two copies is how a unit appears in one picker and not the other.
    expect((SRC.match(/pickableUnitWhere\(/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(SRC).not.toContain("OR: [{ status: 'available' }, { bookingId: id }] }");
  });
});
