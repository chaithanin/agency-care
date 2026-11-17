import {
  HOLDING_STAGES, HOLD_STATUS, holdPlan, holdsUnits, normaliseUnitIds, refusedPicks, unitCountFor,
  unitCountIsDerived,
} from '../../src/deals/unit-link.rules';
import { unitBlockedBy } from '../../src/deals/sold-deal.rules';

/**
 * Which units a deal is for (owner, 2026-11-17).
 *
 * The owner chose "pick early, hold late": units attach to a deal at any stage without stopping
 * anybody else, and the exclusive hold is taken when the deal reaches Holding / Reservation. The
 * unit count is derived from the picked list once there is one.
 *
 * These are the rules that decide who loses a unit and when, so each has its negative case beside
 * it — a rule that only ever says yes passes a suite that only ever asks it to.
 */

const unit = (over: Partial<{ id: string; status: string | null; bookingId: string | null }> = {}) => ({
  id: 'u1', status: 'available', bookingId: null, ...over,
});

describe('when a deal holds its units', () => {
  it('holds at Holding / Reservation — the stage where a customer is told the unit is theirs', () => {
    expect(holdsUnits({ status: 'holding_reservation' })).toBe(true);
  });

  it('does not hold while it is still a follow-up', () => {
    for (const status of ['open', 'first_follow_up', 'second_follow_up', 'third_follow_up', 'missed']) {
      expect(holdsUnits({ status })).toBe(false);
    }
  });

  it('holds on any won stage, whatever it is called', () => {
    // Stage keys are configurable per deployment, so a won stage must not have to be in a list.
    expect(holdsUnits({ status: 'some_local_stage', isWon: true })).toBe(true);
  });

  it('a deleted deal holds nothing', () => {
    // Otherwise a soft-deleted deal keeps a room off the market with no screen showing why.
    expect(holdsUnits({ status: 'holding_reservation', deletedAt: new Date() })).toBe(false);
    expect(holdsUnits({ status: 'completed', isWon: true, deletedAt: new Date() })).toBe(false);
  });

  it('the holding stage list names the merged stage, not the retired keys', () => {
    expect(HOLDING_STAGES).toContain('holding_reservation');
    // Control: `holding` and `reserve` are the pre-merge keys; a deal is never stored on them now,
    // and listing them would hold units for stages that no longer exist.
    expect(HOLDING_STAGES).not.toContain('holding');
    expect(HOLDING_STAGES).not.toContain('reserve');
  });
});

describe('the picked list', () => {
  it('drops duplicates, because the count is derived from it', () => {
    expect(normaliseUnitIds(['a', 'b', 'a'])).toEqual(['a', 'b']);
  });

  it('drops blanks and non-strings rather than storing them', () => {
    expect(normaliseUnitIds(['a', '', '  ', null, 3, undefined])).toEqual(['a']);
  });

  it('trims, so a copied id with a trailing space is not a second unit', () => {
    expect(normaliseUnitIds([' a ', 'a'])).toEqual(['a']);
  });

  it('anything that is not a list at all is no units', () => {
    expect(normaliseUnitIds(undefined)).toEqual([]);
    expect(normaliseUnitIds('a,b')).toEqual([]);
  });
});

describe('the unit count', () => {
  it('is the number of picked units once there are any', () => {
    expect(unitCountFor(['a', 'b', 'c'], 1)).toBe(3);
    expect(unitCountIsDerived(['a'])).toBe(true);
  });

  it('keeps what was typed when nothing is picked', () => {
    // Every existing deal has a count and no units. Deriving unconditionally would quietly turn
    // all of them into 1 and change figures nobody asked to change.
    expect(unitCountFor([], 4)).toBe(4);
    expect(unitCountIsDerived([])).toBe(false);
    expect(unitCountIsDerived(undefined)).toBe(false);
  });

  it('a missing or nonsense typed count falls back to one, never to zero', () => {
    expect(unitCountFor([], null)).toBe(1);
    expect(unitCountFor([], 0)).toBe(1);
    expect(unitCountFor([], -3)).toBe(1);
    expect(unitCountFor([], Number.NaN)).toBe(1);
  });
});

describe('which picks are refused', () => {
  it('a unit held by another deal', () => {
    const refused = refusedPicks([unit({ bookingId: 'other' })], 'mine');
    expect(refused).toHaveLength(1);
    expect(refused[0]).toMatchObject({ unitId: 'u1' });
    expect(refused[0].reason).toMatch(/another deal/i);
  });

  it('a unit this deal already holds is fine — editing a deal is not a conflict with itself', () => {
    expect(refusedPicks([unit({ bookingId: 'mine', status: 'reserved' })], 'mine')).toEqual([]);
  });

  it('a unit marked taken by something that set no booking id', () => {
    for (const status of ['sold', 'booked', 'reserved']) {
      expect(refusedPicks([unit({ status })], 'mine')).toHaveLength(1);
    }
  });

  it('an available unit is fine', () => {
    expect(refusedPicks([unit()], 'mine')).toEqual([]);
  });

  it('uses the same rule as Convert to Sold Deal, not a second copy of it', () => {
    // If these ever diverge, a unit becomes pickable on one screen and refused on the next.
    const u = unit({ bookingId: 'other' });
    expect(refusedPicks([u], 'mine')[0].reason).toBe(unitBlockedBy(u, 'mine'));
  });
});

describe('the hold plan', () => {
  const deal = { id: 'd1', status: 'holding_reservation' };

  it('takes the picks that are not held yet', () => {
    expect(holdPlan(deal, ['a', 'b'], [])).toEqual({ hold: ['a', 'b'], release: [] });
  });

  it('holds nothing while the deal is below the holding stage', () => {
    expect(holdPlan({ id: 'd1', status: 'open' }, ['a'], [])).toEqual({ hold: ['a'].slice(0, 0), release: [] });
  });

  it('releases what this deal held and no longer picks', () => {
    const held = [unit({ id: 'a', bookingId: 'd1', status: 'reserved' }), unit({ id: 'b', bookingId: 'd1', status: 'reserved' })];
    expect(holdPlan(deal, ['a'], held)).toEqual({ hold: [], release: ['b'] });
  });

  it('releases everything when the deal falls back below the holding stage', () => {
    const held = [unit({ id: 'a', bookingId: 'd1', status: 'reserved' })];
    expect(holdPlan({ id: 'd1', status: 'second_follow_up' }, ['a'], held)).toEqual({ hold: [], release: ['a'] });
  });

  it('NEVER releases a unit that is sold', () => {
    // The fault this guards against: somebody drags a won card back to an earlier column and a
    // room that has been paid for returns to the available list, to be shown to a second customer.
    const held = [unit({ id: 'a', bookingId: 'd1', status: 'sold' })];
    expect(holdPlan({ id: 'd1', status: 'open' }, [], held).release).toEqual([]);
    expect(holdPlan({ id: 'd1', status: 'open' }, [], held).hold).toEqual([]);
  });

  it('NEVER releases a unit booked from the Bookings page', () => {
    // Found in review the day this shipped. The Bookings page points a unit at its deal with
    // status `booked` and never writes `unitIds`, so to the first version of this rule it looked
    // exactly like "held by this deal and no longer picked". Dragging that card on the board
    // returned a booked room to the available list. Two units on production matched.
    const booked = [unit({ id: 'a', bookingId: 'd1', status: 'booked' })];
    for (const status of ['open', 'second_follow_up', 'holding_reservation']) {
      expect(holdPlan({ id: 'd1', status }, [], booked)).toEqual({ hold: [], release: [] });
    }
    expect(holdPlan({ id: 'd1', status: 'holding_reservation', deletedAt: new Date() }, [], booked).release).toEqual([]);
    // Control: the same unit, reserved by this mechanism, IS released by the same moves. Without
    // this the test above would pass for a rule that never released anything.
    const reserved = [unit({ id: 'a', bookingId: 'd1', status: 'reserved' })];
    expect(holdPlan({ id: 'd1', status: 'open' }, [], reserved).release).toEqual(['a']);
  });

  it('releases only what it wrote, whatever else a unit might be marked', () => {
    // The rule is "status is the one this mechanism writes", not "status is not sold": a status
    // nobody has thought of yet is somebody else's and stays where it is.
    for (const status of ['booked', 'sold', 'Sold', 'transferred', 'available', '', null]) {
      const held = [unit({ id: 'a', bookingId: 'd1', status: status as string })];
      expect(holdPlan({ id: 'd1', status: 'open' }, [], held).release).toEqual([]);
    }
    expect(HOLD_STATUS).toBe('reserved');
    expect(holdPlan({ id: 'd1', status: 'open' }, [], [unit({ id: 'a', bookingId: 'd1', status: 'Reserved' })]).release).toEqual(['a']);
  });

  it('never releases a unit another deal holds, even if this deal once picked it', () => {
    const held = [unit({ id: 'a', bookingId: 'other', status: 'reserved' })];
    expect(holdPlan({ id: 'd1', status: 'open' }, [], held).release).toEqual([]);
  });

  it('a deal already holding exactly what it picks does nothing at all', () => {
    // The no-op case matters: this runs on every save, and a plan that always writes would churn
    // `updatedAt` on units and make the unit history unreadable.
    const held = [unit({ id: 'a', bookingId: 'd1', status: 'reserved' })];
    expect(holdPlan(deal, ['a'], held)).toEqual({ hold: [], release: [] });
  });

  it('a deleted deal releases its hold', () => {
    const held = [unit({ id: 'a', bookingId: 'd1', status: 'reserved' })];
    expect(holdPlan({ id: 'd1', status: 'holding_reservation', deletedAt: new Date() }, ['a'], held))
      .toEqual({ hold: [], release: ['a'] });
  });
});
