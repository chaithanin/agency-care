import {
  PERIOD_SNAPSHOT_BASIS, closedFromMango, closedTally, customerIdentity, customerTally, holdingTally,
} from './period-snapshot.rules';
import type { SalesListRow } from './sales-list.rules';

/**
 * "How many customers this period, how many deals closed, how much on hold" — asked of every
 * report (owner, 2026-10-26). Computed once so two tabs of one screen cannot give a manager two
 * answers to one question.
 */

describe('customers — one person is one customer', () => {
  it('a customer who visited three times counts once', () => {
    const t = customerTally([
      { leadId: 'l1', customerName: 'Nok', customerPhone: '0811111111' },
      { leadId: 'l1', customerName: 'Nok', customerPhone: '0811111111' },
      { leadId: 'l1', customerName: 'Nok', customerPhone: '0811111111' },
    ]);
    expect(t.total).toBe(1);
  });

  it('with no lead record, the name AND the phone identify them', () => {
    // two different people who share a name must not merge
    const t = customerTally([
      { customerName: 'Somchai', customerPhone: '0811111111' },
      { customerName: 'Somchai', customerPhone: '0822222222' },
    ]);
    expect(t.total).toBe(2);
  });

  it('the same person written two ways is still one', () => {
    const t = customerTally([
      { customerName: 'Somchai', customerPhone: '081-111-1111' },
      { customerName: ' somchai ', customerPhone: '0811111111' },
    ]);
    expect(t.total).toBe(1);
  });

  it('a visit with neither lead nor name is its own customer, not merged into one blank', () => {
    const t = customerTally([{}, {}, {}]);
    expect(t.total).toBe(3);
    expect(customerIdentity({}, 0)).not.toBe(customerIdentity({}, 1));
  });

  it('counts new customers and agency-brought ones as subsets of the total', () => {
    const t = customerTally([
      { leadId: 'l1', customerKind: 'new', agencyId: 'a1', broughtCustomer: 'yes' },
      { leadId: 'l2', customerKind: 'existing', agencyId: 'a1', broughtCustomer: 'no' },
      { leadId: 'l3', customerKind: 'new' },
    ]);
    expect(t).toEqual({ total: 3, newCustomers: 2, agencyBrought: 1 });
  });

  it('a repeat visitor counted as new once is still one new customer', () => {
    const t = customerTally([
      { leadId: 'l1', customerKind: 'new' },
      { leadId: 'l1', customerKind: 'new' },
    ]);
    expect(t).toMatchObject({ total: 1, newCustomers: 1 });
  });
});

describe('deals closed', () => {
  const row = (value: number, units: number): SalesListRow => ({
    id: 'b' + value, bookingNo: null, dealName: null, closedAt: null, project: null, unit: null,
    roomType: null, units, customerName: null, sellerId: null, sellerName: null,
    importedSellerName: null, closerId: null, closerName: null, agencyId: null, agencyName: null,
    dealType: 'sale', value,
  });

  it('counts deals, units and value from the rows themselves', () => {
    expect(closedTally([row(100, 1), row(250, 2)])).toEqual({ deals: 2, units: 3, value: 350, cancelled: 0, source: 'agency_care' });
  });

  it('is all zeros on an empty period, not a crash', () => {
    expect(closedTally([])).toEqual({ deals: 0, units: 0, value: 0, cancelled: 0, source: 'agency_care' });
  });

  // 2026-11-26: the strip shows Mango's rooms when Mango is connected; Agency Care's won deals are the
  // fallback. The figure says which it is, so the page can name its source.
  it('Mango totals become the figure, cancellations shown beside it, and the source is named', () => {
    expect(closedFromMango({ rooms: 5, value: 19_035_435.8, cancelled: 4 }))
      .toEqual({ deals: 5, units: 5, value: 19_035_435.8, cancelled: 4, source: 'mango' });
  });
});

describe('holding — two questions, both answered', () => {
  const now = new Date('2026-10-26T00:00:00.000Z');
  const future = new Date('2026-11-30T00:00:00.000Z');
  const past = new Date('2026-10-01T00:00:00.000Z');

  it('"started in period" and "live now" are counted separately', () => {
    const t = holdingTally([
      { status: 'active', expiresAt: future, holdingAmount: 50_000, startedInPeriod: true },
      // live, but started before this period — counts as live, not as started
      { status: 'active', expiresAt: future, holdingAmount: 90_000, startedInPeriod: false },
      // started in the period but already closed — counts as started, not as live
      { status: 'closed', expiresAt: future, holdingAmount: 10_000, startedInPeriod: true },
    ], now);
    expect(t.startedInPeriod).toBe(2);
    expect(t.liveNow).toBe(2);
    expect(t.amount).toBe(60_000); // only the two that started in the period
  });

  it('a holding stored as active whose expiry has passed is NOT holding a unit', () => {
    const t = holdingTally([{ status: 'active', expiresAt: past, startedInPeriod: true }], now);
    // reading the stored status alone would call this live; the shared rule does not
    expect(t.liveNow).toBe(0);
    expect(t.startedInPeriod).toBe(1);
  });

  it('a missing amount is 0, not NaN across the total', () => {
    const t = holdingTally([
      { status: 'active', expiresAt: future, holdingAmount: null, startedInPeriod: true },
      { status: 'active', expiresAt: future, holdingAmount: 5_000, startedInPeriod: true },
    ], now);
    expect(t.amount).toBe(5_000);
  });

  it('units equals the live count — one holding never covers two rooms', () => {
    const t = holdingTally([{ status: 'active', expiresAt: future, startedInPeriod: false }], now);
    expect(t.units).toBe(t.liveNow);
  });
});

describe('the basis travels with the figures', () => {
  it('each of the three says which question it answers', () => {
    expect(PERIOD_SNAPSHOT_BASIS.customers).toMatch(/counts once/i);
    expect(PERIOD_SNAPSHOT_BASIS.closed).toMatch(/Mango/);
    expect(PERIOD_SNAPSHOT_BASIS.closed).toMatch(/book date/);
    expect(PERIOD_SNAPSHOT_BASIS.holding).toMatch(/Holding \/ Reservation column/);
  });
});
