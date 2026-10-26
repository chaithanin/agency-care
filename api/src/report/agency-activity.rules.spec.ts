import { AGENCY_ACTIVITY_BASIS, agencyActivityRows } from './agency-activity.rules';
import type { SalesListRow } from './sales-list.rules';

/**
 * "On the agencies page, let me search for who brings customers and who sells" (owner, 2026-10-26).
 * The list was master data only, so neither question could be asked of it.
 */

const visit = (agencyId: string | null, brought: string | null, at: string) =>
  ({ agencyId, broughtCustomer: brought, visitAt: new Date(at) });

const deal = (agencyId: string | null, value: number, units = 1): SalesListRow => ({
  id: `b${agencyId}${value}`, bookingNo: null, dealName: null, closedAt: null, project: null,
  unit: null, roomType: null, units, customerName: null, sellerId: null, sellerName: null,
  importedSellerName: null, closerId: null, closerName: null, agencyId, agencyName: null,
  dealType: 'sale', value,
});

describe('who brings customers', () => {
  it('counts a visit with an explicit yes, and the visits separately', () => {
    const rows = agencyActivityRows([
      visit('a1', 'yes', '2026-10-02T03:00:00Z'),
      visit('a1', 'no', '2026-10-05T03:00:00Z'),
      visit('a1', null, '2026-10-09T03:00:00Z'),
    ], []);
    expect(rows).toEqual([{
      agencyId: 'a1', customersBrought: 1, visits: 3,
      dealsClosed: 0, closedValue: 0, closedUnits: 0,
      lastVisitAt: '2026-10-09T03:00:00.000Z',
    }]);
  });

  it('keeps the latest visit date, whatever order the rows arrive in', () => {
    const rows = agencyActivityRows([
      visit('a1', 'yes', '2026-10-20T03:00:00Z'),
      visit('a1', 'yes', '2026-10-02T03:00:00Z'),
    ], []);
    expect(rows[0].lastVisitAt).toBe('2026-10-20T03:00:00.000Z');
  });

  it('ignores a visit with no agency — nobody brought that customer', () => {
    expect(agencyActivityRows([visit(null, 'yes', '2026-10-02T03:00:00Z')], [])).toEqual([]);
  });
});

describe('who sells', () => {
  it('counts deals, units and value credited to the agency', () => {
    const rows = agencyActivityRows([], [deal('a1', 1_000_000, 2), deal('a1', 500_000)]);
    expect(rows[0]).toMatchObject({ agencyId: 'a1', dealsClosed: 2, closedUnits: 3, closedValue: 1_500_000 });
  });

  it('an agency that sold but did not visit still appears', () => {
    const rows = agencyActivityRows([], [deal('a2', 900_000)]);
    expect(rows.map((r) => r.agencyId)).toEqual(['a2']);
    expect(rows[0].visits).toBe(0);
    expect(rows[0].lastVisitAt).toBeNull();
  });

  it('a deal with no agency is not credited to anyone here', () => {
    expect(agencyActivityRows([], [deal(null, 900_000)])).toEqual([]);
  });
});

describe('the list', () => {
  it('ranks by value sold, then by customers brought', () => {
    const rows = agencyActivityRows(
      [visit('a3', 'yes', '2026-10-02T03:00:00Z'), visit('a3', 'yes', '2026-10-03T03:00:00Z')],
      [deal('a1', 2_000_000), deal('a2', 1_000_000)],
    );
    expect(rows.map((r) => r.agencyId)).toEqual(['a1', 'a2', 'a3']);
  });

  it('leaves out an agency that did nothing, instead of a row of zeros', () => {
    // the page already lists every agency from the master data; a zero row here is a second,
    // emptier copy of that list
    expect(agencyActivityRows([], [])).toEqual([]);
  });

  it('says that bringing and selling are different questions', () => {
    expect(AGENCY_ACTIVITY_BASIS).toMatch(/can bring customers without closing/);
  });
});
