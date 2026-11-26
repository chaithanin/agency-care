import {
  MANGO_MATCH_BASIS, MANGO_ONLY_BASIS, indexMango, mangoDateOf, mangoUnusable, matchDeal,
  moneyAgrees, normaliseKey, projectKey, reconcile, windowOf, projectsAgree, dealUnitKeys, dealUnitKeysIn, buildingKey,
} from './deal-match.rules';

/**
 * Closed Deals against Mango (owner, 2026-10-26): "map the data on this page from Mango".
 *
 * The failure to guard hardest against is NOT a wrong match — it is Mango having no rows, which
 * would make every single deal report "not in Mango". One broken integration rendered as a hundred
 * reconciliation findings is worse than showing nothing, so that state is its own.
 */

const HEALTHY = { connected: true, rows: 3, lastSyncedAt: new Date('2026-10-26T00:00:00Z') };

const mango = (o: Partial<Parameters<typeof indexMango>[0][number]> = {}) => ({
  maincode: 'MG1', docno: 'D1', bookNumber: null, contractNumber: null,
  projectName: 'Marina Golden Bay', unitCode: null, room: '1201',
  customerName: 'Mr Lee', saleName: 'MS LENNIE (LENNIE)',
  bookDate: new Date('2026-09-01'), contractDate: new Date('2026-09-10'),
  transferDate: null, cancelled: false, netAmount: 5_000_000, ...o,
});

const deal = (o: Partial<Parameters<typeof matchDeal>[0]> = {}) => ({
  id: 'b1', bookingNo: null, projectName: 'Marina Golden Bay', unit: '1201',
  customerName: 'Mr Lee', value: 5_000_000, ...o,
});

describe('when Mango has nothing to compare against', () => {
  it('says so, and does NOT say the deal is missing from Mango', () => {
    for (const health of [
      { connected: false, rows: 0 },
      { connected: false, rows: 500 },   // credentials gone, stale cache
      { connected: true, rows: 0 },      // connected but never delivered
    ]) {
      expect(matchDeal(deal(), indexMango([]), health).status).toBe('mango_unavailable');
      expect(mangoUnusable(health)).toBe(true);
    }
  });

  it('and claims no missed sales either — there is nothing to claim them against', () => {
    const r = reconcile([deal()], [mango()], { connected: true, rows: 0 });
    expect(r.mangoOnly).toEqual([]);
    expect(r.summary.mango_unavailable).toBe(1);
    expect(r.summary.not_in_mango).toBe(0);
  });
});

describe('how a deal is matched', () => {
  it('a contract number wins, even when the unit would match something else', () => {
    const right = mango({ docno: 'RIGHT', contractNumber: 'CT-900', room: '9999' });
    const wrong = mango({ docno: 'WRONG', room: '1201' });
    const m = matchDeal(deal({ bookingNo: 'CT900' }), indexMango([wrong, right]), HEALTHY);
    expect(m.on).toBe('contract_number');
    expect(m.docno).toBe('RIGHT');
  });

  it('a booking number counts as a contract number', () => {
    const m = matchDeal(deal({ bookingNo: 'BK-77' }), indexMango([mango({ bookNumber: 'BK77' })]), HEALTHY);
    expect(m.on).toBe('contract_number');
  });

  it('then project and unit', () => {
    const m = matchDeal(deal(), indexMango([mango()]), HEALTHY);
    expect(m.on).toBe('project_and_unit');
    expect(m.status).toBe('matched');
  });

  it('punctuation and case do not stop a match', () => {
    const m = matchDeal(deal({ unit: 'a/1201' }), indexMango([mango({ room: 'A-1201' })]), HEALTHY);
    expect(m.on).toBe('project_and_unit');
  });

  it('a project written slightly differently still matches on its first run of letters', () => {
    const m = matchDeal(deal({ projectName: 'Marina Golden Bay' }), indexMango([mango({ projectName: 'MARINA GOLDEN BAY 1' })]), HEALTHY);
    expect(m.on).toBe('project_and_unit');
  });

  it('a unit alone matches ONLY when exactly one Mango row carries it', () => {
    const only = indexMango([mango({ projectName: 'Somewhere Else' })]);
    expect(matchDeal(deal({ projectName: 'Marina Golden Bay' }), only, HEALTHY).on).toBe('unit_only');
  });

  it('two Mango rooms with the same number report NO match rather than guessing one', () => {
    // attributing a sale to the wrong deal is worse than reporting no match
    const two = indexMango([
      mango({ docno: 'A', projectName: 'Elsewhere One' }),
      mango({ docno: 'B', projectName: 'Elsewhere Two' }),
    ]);
    const m = matchDeal(deal({ projectName: 'Marina Golden Bay' }), two, HEALTHY);
    expect(m.status).toBe('not_in_mango');
    expect(m.docno).toBeNull();
  });

  it('two rows for the same room in the same project also report no match', () => {
    const two = indexMango([mango({ docno: 'A' }), mango({ docno: 'B' })]);
    expect(matchDeal(deal(), two, HEALTHY).status).toBe('not_in_mango');
  });

  it('a deal with no unit and no contract number cannot match', () => {
    expect(matchDeal(deal({ unit: null }), indexMango([mango()]), HEALTHY).status).toBe('not_in_mango');
  });

  it('a duplicate contract number in Mango does not make the match depend on read order', () => {
    const first = mango({ docno: 'FIRST', contractNumber: 'CT-1' });
    const second = mango({ docno: 'SECOND', contractNumber: 'CT-1' });
    expect(matchDeal(deal({ bookingNo: 'CT-1' }), indexMango([first, second]), HEALTHY).docno).toBe('FIRST');
    expect(matchDeal(deal({ bookingNo: 'CT-1' }), indexMango([second, first]), HEALTHY).docno).toBe('SECOND');
  });
});

describe('what the match then says', () => {
  it('cancelled in Mango outranks a money disagreement', () => {
    // if the sale fell through, the amount is beside the point
    const m = matchDeal(deal({ value: 9_000_000 }), indexMango([mango({ cancelled: true })]), HEALTHY);
    expect(m.status).toBe('cancelled_in_mango');
  });

  it('a money disagreement, with the difference and its direction', () => {
    const m = matchDeal(deal({ value: 5_500_000 }), indexMango([mango({ netAmount: 5_000_000 })]), HEALTHY);
    expect(m.status).toBe('amount_differs');
    expect(m.amountDiff).toBe(500_000); // positive = we are showing more than Mango has
  });

  it('rounding does not count as a disagreement', () => {
    expect(moneyAgrees(5_000_000, 5_000_001)).toBe(true);
    expect(moneyAgrees(5_000_000, 5_020_000)).toBe(true); // inside 0.5%
    expect(moneyAgrees(5_000_000, 5_200_000)).toBe(false);
    // the ฿1 floor matters for small numbers, where 0.5% is pennies: a one-baht gap agrees,
    // anything past it does not
    expect(moneyAgrees(100, 101)).toBe(true);
    expect(moneyAgrees(100, 101.01)).toBe(false);
  });

  it('a Mango row with no amount is matched, not called a disagreement', () => {
    const m = matchDeal(deal(), indexMango([mango({ netAmount: null })]), HEALTHY);
    expect(m.status).toBe('matched');
    expect(m.amountDiff).toBeNull();
  });

  it('carries Mango\'s own dates and seller through, for the row to show', () => {
    const m = matchDeal(deal(), indexMango([mango({ transferDate: new Date('2026-10-01') })]), HEALTHY);
    expect(m.contractNumber).toBeNull();
    expect(m.mangoSaleName).toBe('MS LENNIE (LENNIE)');
    expect(m.transferDate).toEqual(new Date('2026-10-01'));
  });
});

describe('the other direction — a Mango sale this page does not match', () => {
  const WIN = { from: new Date('2026-08-01'), to: new Date('2026-11-30') };

  it('lists a Mango sale no deal claims, inside the window', () => {
    const r = reconcile([deal()], [mango({ docno: 'CLAIMED' }), mango({ docno: 'ORPHAN', room: '2002' })], HEALTHY, WIN);
    expect(r.mangoOnly.map((x) => x.docno)).toEqual(['ORPHAN']);
    expect(r.summary.mangoOnly).toBe(1);
  });

  it('reports NOTHING without a window, instead of every Mango sale ever made', () => {
    // Mango holds every sale the company made; this app holds the ones it was asked to track. An
    // unbounded list is hundreds of ordinary direct sales under a heading that reads as an accusation.
    const r = reconcile([deal()], [mango({ docno: 'ORPHAN', room: '2002' })], HEALTHY);
    expect(r.mangoOnly).toEqual([]);
    expect(reconcile([deal()], [mango({ docno: 'O', room: '2002' })], HEALTHY, null).mangoOnly).toEqual([]);
  });

  it('leaves out a Mango sale from outside the window', () => {
    const old = mango({ docno: 'OLD', room: '2002', contractDate: new Date('2024-01-01'), transferDate: null, bookDate: null });
    expect(reconcile([deal()], [old], HEALTHY, WIN).mangoOnly).toEqual([]);
  });

  it('a Mango row with no date at all cannot be placed, so it is left out', () => {
    const undated = mango({ docno: 'NODATE', room: '2002', bookDate: null, contractDate: null, transferDate: null });
    expect(mangoDateOf(undated)).toBeNull();
    expect(reconcile([deal()], [undated], HEALTHY, WIN).mangoOnly).toEqual([]);
  });

  it('but matching still uses EVERY row — a paperwork lag must not unmatch a deal', () => {
    const lagging = mango({ docno: 'LAG', contractDate: new Date('2020-01-01'), transferDate: null, bookDate: null });
    const r = reconcile([deal()], [lagging], HEALTHY, WIN);
    expect(r.items[0].mango.status).toBe('matched');
    expect(r.items[0].mango.docno).toBe('LAG');
  });

  it('excludes a CANCELLED Mango row — that is not a missed sale', () => {
    const r = reconcile([], [mango({ docno: 'DEAD', cancelled: true })], HEALTHY, WIN);
    expect(r.mangoOnly).toEqual([]);
  });

  it('a row claimed by one deal is not also reported as orphaned', () => {
    const r = reconcile([deal(), deal({ id: 'b2', unit: '2002' })], [mango(), mango({ docno: 'D2', room: '2002' })], HEALTHY, WIN);
    expect(r.mangoOnly).toEqual([]);
    expect(r.summary.matched).toBe(2);
  });

  it('the summary adds up to the number of deals', () => {
    const r = reconcile(
      [deal(), deal({ id: 'b2', unit: '404' }), deal({ id: 'b3', unit: '1201', value: 9_000_000 })],
      [mango()],
      HEALTHY,
    );
    const total = r.summary.matched + r.summary.amount_differs + r.summary.cancelled_in_mango
      + r.summary.not_in_mango + r.summary.mango_unavailable;
    expect(total).toBe(3);
  });
});

describe('text coming out of Mango', () => {
  it('zero-width junk does not stop a comparison', () => {
    expect(normaliseKey('12​01')).toBe('1201');
  });
  it('an empty project key does not match everything', () => {
    expect(projectKey(null)).toBe('');
    // two rows with no project share the key '', so the unit must still disambiguate
    const two = indexMango([mango({ docno: 'A', projectName: null }), mango({ docno: 'B', projectName: null })]);
    expect(matchDeal(deal({ projectName: null }), two, HEALTHY).status).toBe('not_in_mango');
  });
  it('the basis explains both sides and the unavailable case', () => {
    expect(MANGO_MATCH_BASIS).toMatch(/Mango holds the sale itself/);
    expect(MANGO_MATCH_BASIS).toMatch(/no rows at all/);
  });

  it('the orphan caption says what Mango is, so the list is not read as an accusation', () => {
    expect(MANGO_ONLY_BASIS).toMatch(/every sale the company made/);
    expect(MANGO_ONLY_BASIS).toMatch(/never should/);
    expect(MANGO_ONLY_BASIS).toMatch(/not a list of errors/);
  });
});

describe('the comparison window', () => {
  it('spans what is on the page, padded a month each side', () => {
    const w = windowOf(['2026-10-10T00:00:00Z', '2026-10-20T00:00:00Z'])!;
    // the padding is the point: a deal closed 1 Oct whose Mango contract is dated 28 Sep is the
    // same sale, and an exact span would call it an orphan
    expect(w.from.getTime()).toBeLessThan(new Date('2026-09-10T00:00:00Z').getTime());
    expect(w.to.getTime()).toBeGreaterThan(new Date('2026-11-19T00:00:00Z').getTime());
  });

  it('is null when nothing on the page has a date to span', () => {
    expect(windowOf([])).toBeNull();
    expect(windowOf([null, undefined])).toBeNull();
  });

  it('ignores an unparseable date rather than producing an Invalid Date window', () => {
    const w = windowOf(['nonsense', '2026-10-10T00:00:00Z'])!;
    expect(Number.isNaN(w.from.getTime())).toBe(false);
    expect(Number.isNaN(w.to.getTime())).toBe(false);
  });

  it('a single deal still makes a usable two-month window', () => {
    const w = windowOf(['2026-10-15T00:00:00Z'])!;
    expect(w.to.getTime() - w.from.getTime()).toBe(2 * 31 * 86_400_000);
  });
});

/**
 * 2026-11-26: 0 of 109 sold deals matched on production. Three causes, each pinned here with the
 * shapes the live data actually had.
 */
describe('matching the way the two systems really write a room', () => {
  const loveIt = (o: Partial<Parameters<typeof indexMango>[0][number]> = {}) =>
    mango({ projectName: 'Love It Wongamat Beach Pattaya', building: 'B', room: '320', ...o });

  it('a short project name agrees with Mango\'s long one, and nothing shorter than 4 letters agrees', () => {
    expect(projectsAgree('Love It', 'Love It Wongamat Beach Pattaya')).toBe(true);
    expect(projectsAgree('Marina Golden Bay', 'MARINA GOLDEN BAY 1')).toBe(true);
    expect(projectsAgree('The', 'The Cloud')).toBe(false);
    expect(projectsAgree('Love It', 'Olympus City Garden')).toBe(false);
    expect(projectsAgree(null, 'Love It')).toBe(false);
  });

  it('our "B320" is Mango\'s building B + room 320', () => {
    const m = matchDeal(deal({ projectName: 'Love It', unit: 'B320' }), indexMango([loveIt()]), HEALTHY);
    expect(m.on).toBe('project_and_unit');
  });

  it('spaces, a project word in front, and a Cyrillic letter do not stop it', () => {
    const idx = indexMango([loveIt({ docno: 'A713', building: 'A', room: '713' }), loveIt({ docno: 'B824', room: '824' }), loveIt({ docno: 'B416', room: '416' })]);
    expect(matchDeal(deal({ projectName: 'Love It', unit: 'B 416' }), idx, HEALTHY).docno).toBe('B416');
    expect(matchDeal(deal({ projectName: 'Love It', unit: 'LOV B824' }), idx, HEALTHY).docno).toBe('B824');
    expect(matchDeal(deal({ projectName: 'Love It', unit: 'А713' }), idx, HEALTHY).docno).toBe('A713');
  });

  it('a Mango room range covers each room in it, and a deal listing two units finds one', () => {
    const idx = indexMango([loveIt({ docno: 'R', room: '408-409' })]);
    expect(matchDeal(deal({ projectName: 'Love It', unit: 'B409' }), idx, HEALTHY).docno).toBe('R');
    expect(matchDeal(deal({ projectName: 'Love It', unit: 'B 101, B 409' }), idx, HEALTHY).docno).toBe('R');
  });

  it('CONTROL — building A\'s room never takes building B\'s deal', () => {
    // B320 is not in Mango yet; A320 is. The bare number must not cross buildings.
    const idx = indexMango([loveIt({ docno: 'A320', building: 'A' }), loveIt({ docno: 'OTHER', building: 'A', room: '999' })]);
    expect(matchDeal(deal({ projectName: 'Love It', unit: 'B320' }), idx, HEALTHY).status).toBe('not_in_mango');
  });

  it('in a one-building project the room number alone is enough ("VTR909" against อาคาร A + 909)', () => {
    const idx = indexMango([
      mango({ docno: 'M909', building: 'อาคาร A', room: '909' }),
      mango({ docno: 'M912', building: 'อาคาร A', room: '912' }),
    ]);
    expect(matchDeal(deal({ unit: 'VTR909' }), idx, HEALTHY).docno).toBe('M909');
  });

  it('two candidates inside the project is still no match', () => {
    const idx = indexMango([loveIt({ docno: 'X' }), loveIt({ docno: 'Y' })]);
    expect(matchDeal(deal({ projectName: 'Love It', unit: 'B320' }), idx, HEALTHY).status).toBe('not_in_mango');
  });

  it('dealUnitKeys reads the shapes typed on production', () => {
    expect(dealUnitKeys('APUS 802-803')).toEqual(expect.arrayContaining(['APUS802', 'APUS803']));
    expect(dealUnitKeys('A609- A610')).toEqual(expect.arrayContaining(['A609', 'A610']));
    expect(dealUnitKeys('LOVE IT A710')).toContain('A710');
    expect(buildingKey('อาคาร A')).toBe('A');
  });
});

describe('Harmonia building names (owner, 2026-11-26: "APUS=A, Castro=B")', () => {
  const harmonia = (o: Partial<Parameters<typeof indexMango>[0][number]> = {}) =>
    mango({ projectName: 'Harmonia City Garden Pattaya', building: '\u0e2d\u0e32\u0e04\u0e32\u0e23 A', room: '802', ...o });

  it('APUS 802 is Mango building A, room 802; Castro 114 is building B', () => {
    const idx = indexMango([harmonia({ docno: 'A802' }), harmonia({ docno: 'A803', room: '803' }), harmonia({ docno: 'B114', building: '\u0e2d\u0e32\u0e04\u0e32\u0e23 B', room: '114' })]);
    expect(matchDeal(deal({ projectName: 'Harmonia City Garden', unit: 'APUS 802-803' }), idx, HEALTHY).docno).toBe('A802');
    expect(matchDeal(deal({ projectName: 'Harmonia City Garden', unit: 'Castro 114' }), idx, HEALTHY).docno).toBe('B114');
    expect(matchDeal(deal({ projectName: 'Harmonia City Garden', unit: 'Apu 803' }), idx, HEALTHY).docno).toBe('A803');
  });

  it('CONTROL — the names mean nothing outside Harmonia', () => {
    expect(dealUnitKeysIn('APUS 802', 'Love It')).not.toContain('A802');
    expect(dealUnitKeysIn('APUS 802', 'Harmonia City Garden')).toContain('A802');
  });

  it('CONTROL — Castro never takes building A\'s room', () => {
    const idx = indexMango([harmonia({ docno: 'A114', room: '114' })]);
    expect(matchDeal(deal({ projectName: 'Harmonia City Garden', unit: 'Castro 114' }), idx, HEALTHY).status).toBe('not_in_mango');
  });
});

describe('Harmonia building names, all four (owner, 2026-11-26: A=APOLLO, B=BARCELON, C=CORSICA, D=DELOS)', () => {
  it('each name gives its letter inside Harmonia', () => {
    expect(dealUnitKeysIn('Apollo 215', 'Harmonia City Garden')).toContain('A215');
    expect(dealUnitKeysIn('Barcelona 301', 'Harmonia City Garden')).toContain('B301');
    expect(dealUnitKeysIn('BARCELON 301', 'Harmonia City Garden')).toContain('B301');
    expect(dealUnitKeysIn('Corsica 412', 'Harmonia City Garden')).toContain('C412');
    expect(dealUnitKeysIn('Delos 118', 'Harmonia City Garden')).toContain('D118');
  });
  it('CONTROL — a name with no letter given adds nothing', () => {
    expect(dealUnitKeysIn('Eden 101', 'Harmonia City Garden')).toEqual(dealUnitKeys('Eden 101'));
  });
});
