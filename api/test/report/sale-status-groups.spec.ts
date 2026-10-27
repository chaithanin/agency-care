import { groupBySeller, SaleStatusRow } from '../../../web/src/utils/saleStatusGroups';

/**
 * Sale Status grouped by salesperson (owner, 2026-10-27).
 *
 * The grouping lives in `web/src/utils` because the page filters client-side and the group figures
 * must follow the filtered rows — but it is a pure function, so it is tested here with the rest of
 * the suite rather than left as the only untested arithmetic on the page.
 *
 * The property worth protecting is the last test: a group describes the rows it was GIVEN. A parent
 * total computed from everything while its children are filtered is the "two rules, one number"
 * bug this codebase keeps meeting — the row and its own expansion would disagree, and neither
 * would be wrong on its own terms.
 */

const row = (over: Partial<SaleStatusRow> & { saleId: string; saleName: string; agencyId: string }): SaleStatusRow => ({
  agencyStatus: 'active',
  ctn: { rooms: 0, booked: 0 },
  deal: { total: 0, open: 0, won: 0, value: 0 },
  mango: { sales: 0, value: 0 },
  disagreement: [],
  ...over,
});

describe('groupBySeller', () => {
  it('returns nothing for no rows, rather than one empty group', () => {
    expect(groupBySeller([])).toEqual([]);
  });

  it('makes one group per salesperson, ordered by name', () => {
    const groups = groupBySeller([
      row({ saleId: 's2', saleName: 'Somchai', agencyId: 'a1' }),
      row({ saleId: 's1', saleName: 'Anong', agencyId: 'a2' }),
      row({ saleId: 's2', saleName: 'Somchai', agencyId: 'a3' }),
    ]);
    expect(groups.map((g) => g.saleName)).toEqual(['Anong', 'Somchai']);
    expect(groups.map((g) => g.agencies)).toEqual([1, 2]);
  });

  it('counts an agency for every seller assigned to it — the server\'s rule, kept', () => {
    // AgencyAssignment is many-to-many. Counting a shared agency for one seller would need a rule
    // for picking which, and every such rule is wrong for somebody.
    const groups = groupBySeller([
      row({ saleId: 's1', saleName: 'Anong', agencyId: 'shared' }),
      row({ saleId: 's2', saleName: 'Somchai', agencyId: 'shared' }),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups.every((g) => g.agencies === 1)).toBe(true);
  });

  it('breaks down the statuses, commonest first', () => {
    const [g] = groupBySeller([
      row({ saleId: 's1', saleName: 'Anong', agencyId: 'a1', agencyStatus: 'prospect' }),
      row({ saleId: 's1', saleName: 'Anong', agencyId: 'a2', agencyStatus: 'active' }),
      row({ saleId: 's1', saleName: 'Anong', agencyId: 'a3', agencyStatus: 'active' }),
      row({ saleId: 's1', saleName: 'Anong', agencyId: 'a4', agencyStatus: 'active' }),
    ]);
    expect(g.statuses).toEqual([
      { status: 'active', count: 3 },
      { status: 'prospect', count: 1 },
    ]);
  });

  it('orders equal status counts alphabetically, so the breakdown is stable', () => {
    const [g] = groupBySeller([
      row({ saleId: 's1', saleName: 'Anong', agencyId: 'a1', agencyStatus: 'prospect' }),
      row({ saleId: 's1', saleName: 'Anong', agencyId: 'a2', agencyStatus: 'active' }),
    ]);
    expect(g.statuses.map((s) => s.status)).toEqual(['active', 'prospect']);
  });

  it('adds up rooms, deals, values and Mango across the seller\'s agencies', () => {
    const [g] = groupBySeller([
      row({
        saleId: 's1', saleName: 'Anong', agencyId: 'a1',
        ctn: { rooms: 4, booked: 2 },
        deal: { total: 3, open: 1, won: 2, value: 1_000_000 },
        mango: { sales: 1, value: 900_000 },
      }),
      row({
        saleId: 's1', saleName: 'Anong', agencyId: 'a2',
        ctn: { rooms: 1, booked: 0 },
        deal: { total: 2, open: 2, won: 0, value: 0 },
        mango: { sales: 0, value: 0 },
      }),
    ]);
    expect(g).toMatchObject({
      agencies: 2,
      ctnRooms: 5,
      ctnBooked: 2,
      agenciesWithBooking: 1,
      agenciesWithoutBooking: 1,
      deals: 5,
      dealsOpen: 3,
      dealsWon: 2,
      dealValue: 1_000_000,
      mangoSales: 1,
      mangoValue: 900_000,
    });
  });

  it('counts an agency with a booked room once, however many rooms it booked', () => {
    const [g] = groupBySeller([
      row({ saleId: 's1', saleName: 'Anong', agencyId: 'a1', ctn: { rooms: 9, booked: 7 } }),
    ]);
    expect(g.agenciesWithBooking).toBe(1);
    expect(g.ctnBooked).toBe(7);
  });

  it('counts agencies where the sources disagree, not the number of disagreements', () => {
    const [g] = groupBySeller([
      row({ saleId: 's1', saleName: 'Anong', agencyId: 'a1', disagreement: ['one', 'two'] }),
      row({ saleId: 's1', saleName: 'Anong', agencyId: 'a2', disagreement: [] }),
    ]);
    expect(g.disagreements).toBe(1);
  });

  it('keeps the rows for the expansion, in the order given', () => {
    const [g] = groupBySeller([
      row({ saleId: 's1', saleName: 'Anong', agencyId: 'a1' }),
      row({ saleId: 's1', saleName: 'Anong', agencyId: 'a2' }),
    ]);
    expect(g.rows.map((r) => r.agencyId)).toEqual(['a1', 'a2']);
  });

  it('aggregates ONLY the rows it was given, so a filtered group cannot disagree with its own children', () => {
    const all = [
      row({ saleId: 's1', saleName: 'Anong', agencyId: 'a1', ctn: { rooms: 2, booked: 2 } }),
      row({ saleId: 's1', saleName: 'Anong', agencyId: 'a2', ctn: { rooms: 5, booked: 0 } }),
    ];
    const [whole] = groupBySeller(all);
    const [booked] = groupBySeller(all.filter((r) => r.ctn.booked > 0));

    expect(whole).toMatchObject({ agencies: 2, ctnRooms: 7, ctnBooked: 2 });
    // the same seller, filtered to their booked agency: the line matches what is listed under it
    expect(booked).toMatchObject({ agencies: 1, ctnRooms: 2, ctnBooked: 2 });
    expect(booked.rows).toHaveLength(1);
  });
});
