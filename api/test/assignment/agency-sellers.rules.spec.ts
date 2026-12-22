import {
  MAX_SELLERS, SELLERS_FULL, SELLERS_SAME_PERSON, addSeller, coSellerId, freeSeats, giveToMain, mainSellerByAgency,
  mainSellerId, mainSellerRows, orderSellers, removeSeller, roleOf, sellerRoles, setSellers, withSeats,
} from '../../src/assignment/agency-sellers.rules';

/**
 * Two people look after one agency (owner, 2026-12-22): a main seller and a co-seller. The owner chose
 * "main + co" (not two equals), that the co-seller sees and works the agency's customers, and that
 * plans, tasks and targets go to the main seller only.
 */

const row = (employeeId: string, role: string | null, assignedAt: string, position: string | null = 'sales') =>
  ({ employeeId, role, isActive: true, assignedAt, position });
const support = (employeeId: string) => row(employeeId, 'main', '2026-01-01', 'agency_support_manager');

describe('who is main and who is co', () => {
  it('is two seats', () => {
    expect(MAX_SELLERS).toBe(2);
  });

  it('a row from before the column reads as main', () => {
    expect(roleOf({ employeeId: 'a', role: null })).toBe('main');
    expect(roleOf({ employeeId: 'a', role: 'main' })).toBe('main');
    expect(roleOf({ employeeId: 'a', role: 'co' })).toBe('co');
  });

  it('main first, then co; between two old "main" rows the earlier one is main', () => {
    const rows = [row('late', 'main', '2026-05-01'), row('early', 'main', '2026-02-01')];
    expect(mainSellerId(rows)).toBe('early');
    expect(coSellerId(rows)).toBe('late');
    expect(sellerRoles([row('c', 'co', '2026-01-01'), row('m', 'main', '2026-06-01')]).main?.employeeId).toBe('m');
  });

  it('a lone co-seller is the main seller', () => {
    expect(mainSellerId([row('c', 'co', '2026-01-01')])).toBe('c');
  });

  it('support managers and ended rows are never sellers', () => {
    const rows = [support('sup'), { ...row('gone', 'main', '2026-01-01'), isActive: false }, row('s', 'main', '2026-03-01')];
    expect(orderSellers(rows).map((r) => r.employeeId)).toEqual(['s']);
    expect(mainSellerId([support('sup')])).toBeNull();
    // the position can come from the employee relation, as the services read it
    expect(mainSellerId([{ employeeId: 'b', role: 'main', employee: { position: 'businessman' } }])).toBeNull();
  });

  it('more than two (only old data) keeps the extra ones as "others"', () => {
    const r = sellerRoles([row('a', 'main', '2026-01-01'), row('b', 'main', '2026-02-01'), row('c', 'main', '2026-03-01')]);
    expect([r.main?.employeeId, r.co?.employeeId, r.others.map((o) => o.employeeId)]).toEqual(['a', 'b', ['c']]);
  });

  it('each agency has its own main seller, read from rows of many agencies', () => {
    const rows = [
      { ...row('x', 'co', '2026-01-01'), agencyId: 'A' }, { ...row('y', 'main', '2026-05-01'), agencyId: 'A' },
      { ...row('x', 'main', '2026-01-01'), agencyId: 'B' }, { ...support('sup'), agencyId: 'B' },
    ];
    expect([...mainSellerByAgency(rows)]).toEqual([['A', 'y'], ['B', 'x']]);
    expect(mainSellerRows(rows).map((r) => `${r.agencyId}:${r.employeeId}`)).toEqual(['A:y', 'B:x']);
  });

  it('free seats count sellers only', () => {
    expect(freeSeats([])).toBe(2);
    expect(freeSeats([row('a', 'main', '2026-01-01'), support('sup')])).toBe(1);
    expect(freeSeats([row('a', 'main', '2026-01-01'), row('b', 'co', '2026-01-02')])).toBe(0);
  });
});

describe('adding somebody (Add seller, bulk upload, restore, a shared transfer)', () => {
  const main = row('m', 'main', '2026-01-01');
  const co = row('c', 'co', '2026-02-01');

  it('an agency with nobody: main', () => {
    expect(addSeller([], { employeeId: 'n' })).toEqual({ end: [], set: [{ employeeId: 'n', role: 'main' }] });
  });

  it('beside a main seller: co', () => {
    expect(addSeller([main], { employeeId: 'n' })).toEqual({ end: [], set: [{ employeeId: 'n', role: 'co' }] });
  });

  it('asked for as main beside a main seller: swaps them, nobody is taken off', () => {
    expect(addSeller([main], { employeeId: 'n' }, 'main')).toEqual({
      end: [], set: [{ employeeId: 'n', role: 'main' }, { employeeId: 'm', role: 'co' }],
    });
  });

  it('both seats taken: refused', () => {
    expect(addSeller([main, co], { employeeId: 'n' })).toEqual({ error: SELLERS_FULL });
  });

  it('somebody already there keeps their seat', () => {
    expect(addSeller([main, co], { employeeId: 'm' })).toEqual({ end: [], set: [{ employeeId: 'm', role: 'main' }] });
    expect(addSeller([main, co], { employeeId: 'c' })).toEqual({ end: [], set: [{ employeeId: 'c', role: 'co' }] });
  });

  it('a support manager takes no seat, even on a full agency', () => {
    expect(addSeller([main, co], { employeeId: 'sup', position: 'agency_support_manager' }))
      .toEqual({ end: [], set: [{ employeeId: 'sup', role: 'main' }] });
  });
});

describe('the agency form names the two', () => {
  const rows = [row('m', 'main', '2026-01-01'), row('c', 'co', '2026-02-01'), support('sup')];

  it('swapping them ends nobody', () => {
    expect(setSellers(rows, { mainId: 'c', coId: 'm' })).toEqual({
      end: [], set: [{ employeeId: 'c', role: 'main' }, { employeeId: 'm', role: 'co' }],
    });
  });

  it('a seller not named is taken off; the support manager is left alone', () => {
    expect(setSellers(rows, { mainId: 'n', coId: null })).toEqual({ end: ['m', 'c'], set: [{ employeeId: 'n', role: 'main' }] });
  });

  it('a co-seller without a main seller becomes the main seller', () => {
    expect(setSellers(rows, { mainId: null, coId: 'c' })).toEqual({ end: ['m'], set: [{ employeeId: 'c', role: 'main' }] });
  });

  it('nobody named: every seller is taken off', () => {
    expect(setSellers(rows, { mainId: null, coId: null })).toEqual({ end: ['m', 'c'], set: [] });
  });

  it('the same person twice is refused', () => {
    expect(setSellers(rows, { mainId: 'm', coId: 'm' })).toEqual({ error: SELLERS_SAME_PERSON });
  });

  it('an old agency with three sellers ends the one not named', () => {
    const three = [row('a', 'main', '2026-01-01'), row('b', 'main', '2026-02-01'), row('c', 'main', '2026-03-01')];
    expect(setSellers(three, { mainId: 'a', coId: 'b' })).toEqual({
      end: ['c'], set: [{ employeeId: 'a', role: 'main' }, { employeeId: 'b', role: 'co' }],
    });
  });
});

describe('giving the agency to a new main seller (plan publish, auto-assign, transfer)', () => {
  const rows = [row('m', 'main', '2026-01-01'), row('c', 'co', '2026-02-01'), support('sup')];

  it('the old main seller goes, the co-seller and the support manager stay', () => {
    expect(giveToMain(rows, 'n')).toEqual({ end: ['m'], set: [{ employeeId: 'n', role: 'main' }, { employeeId: 'c', role: 'co' }] });
  });

  it('the co-seller can be the new main seller; the co seat is then empty', () => {
    expect(giveToMain(rows, 'c')).toEqual({ end: ['m'], set: [{ employeeId: 'c', role: 'main' }] });
  });

  it('given to the main seller it already has: nothing ends', () => {
    expect(giveToMain(rows, 'm')).toEqual({ end: [], set: [{ employeeId: 'm', role: 'main' }, { employeeId: 'c', role: 'co' }] });
  });

  it('an agency with nobody', () => {
    expect(giveToMain([], 'n')).toEqual({ end: [], set: [{ employeeId: 'n', role: 'main' }] });
  });
});

describe('taking somebody off', () => {
  const rows = [row('m', 'main', '2026-01-01'), row('c', 'co', '2026-02-01')];

  it('the main seller: the co-seller becomes the main seller', () => {
    expect(removeSeller(rows, 'm')).toEqual({ end: ['m'], set: [{ employeeId: 'c', role: 'main' }] });
  });

  it('the co-seller, or a main seller alone: just them', () => {
    expect(removeSeller(rows, 'c')).toEqual({ end: ['c'], set: [] });
    expect(removeSeller([rows[0]], 'm')).toEqual({ end: ['m'], set: [] });
  });
});

describe('screens get the rows in seat order', () => {
  it('main, co, other sellers, then support managers, each with its seat', () => {
    const rows = [support('sup'), row('c', 'co', '2026-02-01'), row('x', 'main', '2026-03-01'), row('m', 'main', '2026-01-01')];
    expect(withSeats(rows).map((r) => [r.employeeId, r.seat])).toEqual([['m', 'main'], ['x', 'co'], ['c', null], ['sup', null]]);
  });

  it('keeps every field of the row', () => {
    const r = { ...row('m', 'main', '2026-01-01'), employee: { id: 'm', name: 'Mai', position: 'sales' } };
    expect(withSeats([r])[0]).toEqual({ ...r, seat: 'main' });
  });
});
