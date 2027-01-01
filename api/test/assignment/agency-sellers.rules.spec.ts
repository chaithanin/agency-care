import * as rules from '../../src/assignment/agency-sellers.rules';
import {
  SELLERS_SAME_PERSON, addSeller, coSellerIds, giveToMain, mainSellerByAgency,
  mainSellerId, mainSellerRows, orderSellers, removeSeller, roleOf, sellerRoles, setSellers, withSeats,
} from '../../src/assignment/agency-sellers.rules';

/**
 * People who look after one agency (owner, 2026-12-22): a main seller and a co-seller. The owner chose
 * "main + co" (not two equals), that the co-seller sees and works the agency's customers, and that
 * plans, tasks and targets go to the main seller only. On 2026-12-28 the owner asked for "another
 * seller or multiply seller on each agency" and chose several co-sellers: one main seller and any
 * number of co-sellers, each of them a co-seller as above.
 */

const row = (employeeId: string, role: string | null, assignedAt: string, position: string | null = 'sales') =>
  ({ employeeId, role, isActive: true, assignedAt, position });
const support = (employeeId: string) => row(employeeId, 'main', '2026-01-01', 'agency_support_manager');

describe('who is main and who is co', () => {
  it('has no cap of two any more (2026-12-28)', () => {
    expect('MAX_SELLERS' in rules).toBe(false);
    expect('SELLERS_FULL' in rules).toBe(false);
    expect('freeSeats' in rules).toBe(false);
  });

  it('a row from before the column reads as main', () => {
    expect(roleOf({ employeeId: 'a', role: null })).toBe('main');
    expect(roleOf({ employeeId: 'a', role: 'main' })).toBe('main');
    expect(roleOf({ employeeId: 'a', role: 'co' })).toBe('co');
  });

  it('main first, then co; between two old "main" rows the earlier one is main', () => {
    const rows = [row('late', 'main', '2026-05-01'), row('early', 'main', '2026-02-01')];
    expect(mainSellerId(rows)).toBe('early');
    expect(coSellerIds(rows)).toEqual(['late']);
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

  it('every seller after the main seller is a co-seller, in the order they came', () => {
    const r = sellerRoles([row('c', 'co', '2026-03-01'), row('a', 'main', '2026-01-01'), row('b', 'co', '2026-02-01'), support('sup')]);
    expect([r.main?.employeeId, r.co?.employeeId, r.cos.map((o) => o.employeeId)]).toEqual(['a', 'b', ['b', 'c']]);
  });

  it('old data with three "main" rows: the earliest is main, the others are co-sellers', () => {
    const rows = [row('a', 'main', '2026-01-01'), row('b', 'main', '2026-02-01'), row('c', 'main', '2026-03-01')];
    expect([mainSellerId(rows), coSellerIds(rows)]).toEqual(['a', ['b', 'c']]);
  });

  it('each agency has its own main seller, read from rows of many agencies', () => {
    const rows = [
      { ...row('x', 'co', '2026-01-01'), agencyId: 'A' }, { ...row('y', 'main', '2026-05-01'), agencyId: 'A' },
      { ...row('x', 'main', '2026-01-01'), agencyId: 'B' }, { ...support('sup'), agencyId: 'B' },
    ];
    expect([...mainSellerByAgency(rows)]).toEqual([['A', 'y'], ['B', 'x']]);
    expect(mainSellerRows(rows).map((r) => `${r.agencyId}:${r.employeeId}`)).toEqual(['A:y', 'B:x']);
  });

});

describe("adding somebody (Add seller, the list's +, bulk upload, restore, a shared transfer)", () => {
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

  it('beside a main seller and a co-seller: another co-seller, nobody is taken off (2026-12-28)', () => {
    expect(addSeller([main, co], { employeeId: 'n' })).toEqual({ end: [], set: [{ employeeId: 'n', role: 'co' }] });
    const many = [main, co, row('d', 'co', '2026-03-01'), row('e', 'co', '2026-04-01')];
    expect(addSeller(many, { employeeId: 'n' })).toEqual({ end: [], set: [{ employeeId: 'n', role: 'co' }] });
  });

  it('asked for as main beside several: the main seller before becomes a co-seller, every co-seller stays', () => {
    expect(addSeller([main, co], { employeeId: 'n' }, 'main')).toEqual({
      end: [], set: [{ employeeId: 'n', role: 'main' }, { employeeId: 'm', role: 'co' }, { employeeId: 'c', role: 'co' }],
    });
  });

  it('a co-seller asked for as main swaps with the main seller', () => {
    expect(addSeller([main, co], { employeeId: 'c' }, 'main')).toEqual({
      end: [], set: [{ employeeId: 'c', role: 'main' }, { employeeId: 'm', role: 'co' }],
    });
  });

  it('never refuses', () => {
    const many = Array.from({ length: 12 }, (_, i) => row(`s${i}`, i ? 'co' : 'main', `2026-01-${String(i + 1).padStart(2, '0')}`));
    expect('error' in addSeller(many, { employeeId: 'n' })).toBe(false);
  });

  it('somebody already there keeps their seat', () => {
    expect(addSeller([main, co], { employeeId: 'm' })).toEqual({ end: [], set: [{ employeeId: 'm', role: 'main' }] });
    expect(addSeller([main, co], { employeeId: 'c' })).toEqual({ end: [], set: [{ employeeId: 'c', role: 'co' }] });
  });

  it('a support manager takes no seat', () => {
    expect(addSeller([main, co], { employeeId: 'sup', position: 'agency_support_manager' }))
      .toEqual({ end: [], set: [{ employeeId: 'sup', role: 'main' }] });
  });
});

describe('the agency form names the main seller and the co-sellers', () => {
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

  it('the main seller also named as a co-seller is refused', () => {
    expect(setSellers(rows, { mainId: 'm', coId: 'm' })).toEqual({ error: SELLERS_SAME_PERSON });
    expect(setSellers(rows, { mainId: 'm', coIds: ['c', 'm'] })).toEqual({ error: SELLERS_SAME_PERSON });
  });

  it('several co-sellers: each named one is a co-seller, a seller not named is taken off (2026-12-28)', () => {
    expect(setSellers(rows, { mainId: 'm', coIds: ['c', 'n', 'o'] })).toEqual({
      end: [], set: [{ employeeId: 'm', role: 'main' }, { employeeId: 'c', role: 'co' }, { employeeId: 'n', role: 'co' }, { employeeId: 'o', role: 'co' }],
    });
    const four = [...rows, row('d', 'co', '2026-03-01'), row('e', 'co', '2026-04-01')];
    expect(setSellers(four, { mainId: 'm', coIds: ['e'] })).toEqual({
      end: ['c', 'd'], set: [{ employeeId: 'm', role: 'main' }, { employeeId: 'e', role: 'co' }],
    });
  });

  it('a name twice, or an empty one, counts once', () => {
    expect(setSellers(rows, { mainId: 'm', coIds: ['c', 'c', '', null] })).toEqual({
      end: [], set: [{ employeeId: 'm', role: 'main' }, { employeeId: 'c', role: 'co' }],
    });
  });

  it('no main seller named: the first co-seller becomes the main seller, the rest stay co-sellers', () => {
    expect(setSellers(rows, { mainId: null, coIds: ['c', 'n'] })).toEqual({
      end: ['m'], set: [{ employeeId: 'c', role: 'main' }, { employeeId: 'n', role: 'co' }],
    });
  });

  it('coIds wins over the one coId a page opened before 2026-12-28 sends', () => {
    expect(setSellers(rows, { mainId: 'm', coId: 'c', coIds: ['n'] })).toEqual({
      end: ['c'], set: [{ employeeId: 'm', role: 'main' }, { employeeId: 'n', role: 'co' }],
    });
  });

  it('an old agency with three sellers keeps all three when all are named', () => {
    const three = [row('a', 'main', '2026-01-01'), row('b', 'main', '2026-02-01'), row('c', 'main', '2026-03-01')];
    expect(setSellers(three, { mainId: 'a', coIds: ['b', 'c'] })).toEqual({
      end: [], set: [{ employeeId: 'a', role: 'main' }, { employeeId: 'b', role: 'co' }, { employeeId: 'c', role: 'co' }],
    });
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

  it('the co-seller can be the new main seller; it then leaves the co-sellers', () => {
    expect(giveToMain(rows, 'c')).toEqual({ end: ['m'], set: [{ employeeId: 'c', role: 'main' }] });
  });

  it('every co-seller stays when the agency gets a new main seller (2026-12-28)', () => {
    const many = [...rows, row('d', 'co', '2026-03-01'), row('e', 'co', '2026-04-01')];
    expect(giveToMain(many, 'n')).toEqual({
      end: ['m'],
      set: [{ employeeId: 'n', role: 'main' }, { employeeId: 'c', role: 'co' }, { employeeId: 'd', role: 'co' }, { employeeId: 'e', role: 'co' }],
    });
    expect(giveToMain(many, 'd')).toEqual({
      end: ['m'], set: [{ employeeId: 'd', role: 'main' }, { employeeId: 'c', role: 'co' }, { employeeId: 'e', role: 'co' }],
    });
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

  it('the main seller of several: the first co-seller becomes main, the others stay co-sellers', () => {
    const many = [...rows, row('d', 'co', '2026-03-01')];
    expect(removeSeller(many, 'm')).toEqual({ end: ['m'], set: [{ employeeId: 'c', role: 'main' }] });
    expect(removeSeller(many, 'd')).toEqual({ end: ['d'], set: [] });
  });
});

describe('screens get the rows in seat order', () => {
  it('main, then every co-seller in order, then support managers, each with its seat', () => {
    const rows = [support('sup'), row('c', 'co', '2026-02-01'), row('x', 'main', '2026-03-01'), row('m', 'main', '2026-01-01')];
    expect(withSeats(rows).map((r) => [r.employeeId, r.seat])).toEqual([['m', 'main'], ['x', 'co'], ['c', 'co'], ['sup', null]]);
  });

  it('four co-sellers all read co', () => {
    const rows = ['b', 'c', 'd', 'e'].map((id, i) => row(id, 'co', `2026-0${i + 2}-01`));
    expect(withSeats([...rows, row('m', 'main', '2026-01-01')]).map((r) => r.seat)).toEqual(['main', 'co', 'co', 'co', 'co']);
  });

  it('keeps every field of the row', () => {
    const r = { ...row('m', 'main', '2026-01-01'), employee: { id: 'm', name: 'Mai', position: 'sales' } };
    expect(withSeats([r])[0]).toEqual({ ...r, seat: 'main' });
  });
});
