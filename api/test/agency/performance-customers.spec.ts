import {
  bangkokDay, broughtAt, customerPasses, performanceCustomers, performanceView, soldDealsOf, soldStageKeys,
  type PerfCustomer, type PerformanceCustomersInput,
} from '../../src/agency/performance-customers.rules';
import { STAGES } from './performance-fake-db';

/**
 * Agencies -> Performance counts CUSTOMERS (owner, 2026-12-26).
 *
 * The owner sent the Performance tab with "Agency brought customers, not sold" on: "Please fix this as
 * the data is not correct". Their answers: the numbers per year were wrong; a year cell is the
 * customers the agency brought, as the Customers Brought tab counts them; for the whole table; and a
 * customer is sold once a deal of theirs is at Booking or later.
 *
 * What these tests prove:
 *  - sold is Booking, Deposit, Contract, Transfer and Completed - not Reservation, not Booking Request,
 *    not Cancelled - and follows the board's own order;
 *  - the date a record gives the year: never an import's day; a Venio expected close is a marked proxy;
 *  - a customer is ONE row however many deals, visits and appointments they have (the old cells
 *    counted each deal), merged as the Customers Brought tab merges them, per agency;
 *  - the year is the first time the agency brought them, in Bangkok;
 *  - undated and future customers sit in no column and are counted; the project, search and seller
 *    filters keep whole customers; "not sold" keeps the agencies none of whose customers booked.
 */

const TODAY = '2026-12-26';

const base = (over: Partial<PerformanceCustomersInput> = {}): PerformanceCustomersInput => ({
  agencies: [
    { id: 'siam', name: 'Siam Homes', code: 'SH', phone: '021111111' },
    { id: 'bkk', name: 'Bangkok Realty', code: 'BR' },
  ],
  staffPhones: new Map([['siam', ['0899999999']]]),
  leads: [],
  visits: [],
  appointments: [],
  arrivalVisits: [],
  deals: [],
  stages: STAGES,
  projectNames: new Map([['p-oly', 'Olympus'], ['p-ann', 'Annex']]),
  ...over,
});
const agencyMap = (input: PerformanceCustomersInput) => new Map(input.agencies.map((a) => [a.id, a]));
const deal = (id: string, agencyId: string, status: string, over: Record<string, unknown> = {}) =>
  ({ id, agencyId, status, unitCount: 1, createdAt: '2025-05-01T03:00:00Z', ...over });
const lead = (id: string, agencyId: string | null, over: Record<string, unknown> = {}) =>
  ({ id, name: id, agencyId, createdAt: '2025-05-01T03:00:00Z', ...over });

describe('what counts as sold: Booking and every stage after it', () => {
  it('Booking, Deposit, Contract, Transfer and Completed', () => {
    expect([...soldStageKeys(STAGES)].sort()).toEqual(['booking', 'completed', 'contract', 'deposit', 'transfer']);
  });

  it('NEGATIVE - Reservation and Booking Request come before Booking; Cancelled is lost', () => {
    const sold = soldStageKeys(STAGES);
    for (const k of ['reserve', 'booking_request', 'negotiation', 'cancelled', 'register_only']) expect(sold.has(k)).toBe(false);
  });

  it('a stage an admin adds after Booking counts, by the board\'s order', () => {
    const sold = soldStageKeys([...STAGES, { key: 'handover', label: 'Handover', sortOrder: 115, isWon: false, isLost: false }]);
    expect(sold.has('handover')).toBe(true);
  });

  it('CONTROL - with no Booking stage at all, only the won stages count', () => {
    expect([...soldStageKeys(STAGES.filter((s) => s.key !== 'booking'))]).toEqual(['completed']);
  });
});

describe('the date a record gives the year', () => {
  it('a lead made here: its creation; an imported one: its original date, else none - never the import\'s day', () => {
    expect(broughtAt('lead', lead('a', 'siam')).t).toBe(Date.parse('2025-05-01T03:00:00Z'));
    expect(broughtAt('lead', lead('b', 'siam', { importedAt: '2026-11-01T00:00:00Z', originalCreatedAt: '2023-02-02T00:00:00Z' })).t)
      .toBe(Date.parse('2023-02-02T00:00:00Z'));
    expect(broughtAt('lead', lead('c', 'siam', { importedAt: '2026-11-01T00:00:00Z' })).t).toBeNull();
    expect(broughtAt('lead', lead('d', 'siam', { dataSource: 'excel_import' })).t).toBeNull();
  });

  it('a deal made here: its creation; an import: its original date, its deal date, else Venio\'s expected close as a PROXY', () => {
    expect(broughtAt('deal', deal('a', 'siam', 'booking'))).toEqual({ t: Date.parse('2025-05-01T03:00:00Z'), proxy: false });
    const imp = { importedAt: '2026-11-01T00:00:00Z', createdAt: '2026-11-01T00:00:00Z' };
    expect(broughtAt('deal', deal('b', 'siam', 'booking', { ...imp, originalCreatedAt: '2023-01-05T00:00:00Z', bookingDate: '2023-03-01' })))
      .toEqual({ t: Date.parse('2023-01-05T00:00:00Z'), proxy: false });
    expect(broughtAt('deal', deal('c', 'siam', 'booking', { ...imp, bookingDate: '2023-03-01' }))).toEqual({ t: Date.parse('2023-03-01'), proxy: false });
    expect(broughtAt('deal', deal('d', 'siam', 'booking', { ...imp, expectedCloseDate: '2024-06-01T00:00:00Z' })))
      .toEqual({ t: Date.parse('2024-06-01T00:00:00Z'), proxy: true });
    expect(broughtAt('deal', deal('e', 'siam', 'booking', imp))).toEqual({ t: null, proxy: false });
  });

  it('NEGATIVE - a Venio deal from before the import tags is still an import (by its Venio number or source)', () => {
    expect(broughtAt('deal', deal('a', 'siam', 'booking', { venioDealNo: 'V9', createdAt: '2026-11-01T00:00:00Z' })).t).toBeNull();
    expect(broughtAt('deal', deal('b', 'siam', 'booking', { source: 'venio', createdAt: '2026-11-01T00:00:00Z' })).t).toBeNull();
  });

  it('an office visit: the visit; an appointment: its start, else its day', () => {
    expect(broughtAt('office_visit', { id: 'v', visitAt: '2026-05-05T04:00:00Z' }).t).toBe(Date.parse('2026-05-05T04:00:00Z'));
    expect(broughtAt('appointment', { id: 'a', status: 'completed', startTime: null, apptDate: '2026-04-02' }).t).toBe(Date.parse('2026-04-02'));
  });

  it('the day is Bangkok\'s: 18:00 UTC on 31 December is already the new year', () => {
    expect(bangkokDay(Date.parse('2025-12-31T18:00:00Z'))).toBe('2026-01-01');
    expect(bangkokDay(Date.parse('2025-12-31T16:59:00Z'))).toBe('2025-12-31');
  });
});

describe('one customer, once - however many records', () => {
  it('a lead, its two deals and a visit naming it are ONE customer, first brought at the earliest of them', () => {
    const input = base({
      leads: [lead('l1', 'siam', { name: 'Somchai', createdAt: '2025-03-10T03:00:00Z' })],
      deals: [deal('d1', 'siam', 'reserve', { leadId: 'l1' }), deal('d2', 'siam', 'cancelled', { leadId: 'l1', createdAt: '2024-12-31T18:30:00Z' })],
      visits: [{ id: 'v1', agencyId: 'siam', broughtCustomer: 'yes', visitAt: '2025-06-01T03:00:00Z', leadId: 'l1' }],
    });
    const cs = performanceCustomers(input);
    expect(cs).toHaveLength(1);
    expect(cs[0]).toMatchObject({ name: 'Somchai', leadId: 'l1', day: '2025-01-01', deals: 2, officeVisits: 1, sources: ['lead', 'office_visit', 'deal'] });
  });

  it('two deals with no lead and the same customer phone are one customer; the agency\'s own number joins nobody', () => {
    const input = base({
      deals: [
        deal('d1', 'siam', 'booking', { customerName: 'Nok', customerPhone: '081-234-5678' }),
        deal('d2', 'siam', 'cancelled', { customerName: 'Nok', customerPhone: '0812345678' }),
        deal('d3', 'siam', 'reserve', { customerName: 'X', customerPhone: '0899999999' }),
        deal('d4', 'siam', 'reserve', { customerName: 'Y', customerPhone: '0899999999' }),
      ],
    });
    expect(performanceCustomers(input).map((c) => c.name).sort()).toEqual(['Nok', 'X', 'Y']);
  });

  it('NEGATIVE - never by name: two "Somchai" deals with no lead and no phone are two customers', () => {
    const input = base({ deals: [deal('d1', 'siam', 'reserve', { customerName: 'Somchai' }), deal('d2', 'siam', 'reserve', { customerName: 'Somchai' })] });
    expect(performanceCustomers(input)).toHaveLength(2);
  });

  it('a customer two agencies brought is a customer of each, as on their two Customers Brought tabs', () => {
    const input = base({
      leads: [lead('l1', 'siam')],
      deals: [deal('d1', 'bkk', 'booking', { leadId: 'l1' })],
    });
    expect(performanceCustomers(input).map((c) => c.agencyId).sort()).toEqual(['bkk', 'siam']);
  });

  it('an appointment counts when attended and the door says they came; a "no" at the door wins over the booking', () => {
    const appt = (id: string, over: Record<string, unknown> = {}) =>
      ({ id, agencyId: 'siam', status: 'completed', bringsCustomer: 'yes', startTime: '2026-04-02T03:00:00Z', customerName: id, ...over });
    const input = base({
      appointments: [appt('came'), appt('door-no'), appt('cancelled', { status: 'cancelled' })],
      arrivalVisits: [{ appointmentId: 'door-no', agencyId: 'siam', broughtCustomer: 'no' }],
    });
    expect(performanceCustomers(input).map((c) => c.name)).toEqual(['came']);
  });

  it('NEGATIVE - a visit where the agency brought nobody is not a customer', () => {
    const input = base({ visits: [{ id: 'v1', agencyId: 'siam', broughtCustomer: 'no', visitAt: '2026-05-05T04:00:00Z', customerName: 'Nobody' }] });
    expect(performanceCustomers(input)).toHaveLength(0);
  });
});

describe('the table', () => {
  const input = base({
    leads: [
      lead('somchai', 'siam', { createdAt: '2025-03-10T03:00:00Z', ownerIds: ['e-ann'] }),
      lead('mali', 'siam', { createdAt: '2026-02-01T03:00:00Z', interestedProjects: ['Annex'] }),
      lead('ann', 'bkk', { createdAt: '2025-07-01T03:00:00Z' }),
      lead('chai', 'bkk', { importedAt: '2026-11-01T00:00:00Z' }),
    ],
    deals: [
      deal('d1', 'siam', 'booking', { leadId: 'somchai', unitCount: 2, project: 'Olympus', unit: 'A-1201', bookingNo: 'BK-001', saleId: 'u-ann', closerId: 'u-ben' }),
      deal('d2', 'siam', 'cancelled', { leadId: 'mali', project: 'Annex', createdAt: '2026-03-01T03:00:00Z' }),
      deal('d3', 'bkk', 'reserve', { leadId: 'ann', project: 'Olympus' }),
      deal('d4', 'bkk', 'cancelled', { leadId: 'ann', project: 'Olympus' }),
      deal('d5', 'bkk', 'completed', { leadId: 'chai', importedAt: '2026-11-01T00:00:00Z' }),
      deal('d6', 'siam', 'reserve', { customerName: 'Later', venioDealNo: 'V7', expectedCloseDate: '2099-01-01T00:00:00Z' }),
    ],
  });
  const customers = performanceCustomers(input);
  const agencies = agencyMap(input);

  it('a cell is customers: Bangkok Realty\'s Ann has two deals and counts ONCE', () => {
    const v = performanceView(customers, agencies, {}, [], TODAY);
    const by = Object.fromEntries(v.table.agencies.map((a) => [a.agencyId, a]));
    expect(by.siam.byYear).toEqual({ 2025: 1, 2026: 1 });
    expect(by.bkk.byYear).toEqual({ 2025: 1 });
    expect(v.table.grandTotal.total).toBe(3);
  });

  it('a customer with no date, or first brought after today, is in no column - counted', () => {
    const v = performanceView(customers, agencies, {}, [], TODAY);
    expect(v.table.undated).toBe(1);
    expect(v.table.future).toBe(1);
    expect(v.table.years).toEqual([2025, 2026]);
  });

  it('sold units are units on deals at Booking or later, of the customers counted; a Reservation sells nothing', () => {
    const v = performanceView(customers, agencies, {}, [], TODAY);
    expect(v.soldBy.get('siam')).toEqual({ customers: 1, deals: 1, units: 2 });
    expect(v.soldBy.has('bkk')).toBe(false);
    expect(v.soldTotal).toEqual({ customers: 1, deals: 1, units: 2 });
  });

  it('picked years: the columns and the sold units are those of the customers first brought then', () => {
    const v = performanceView(customers, agencies, {}, [2026], TODAY);
    expect(v.table.years).toEqual([2026]);
    expect(v.table.grandTotal.total).toBe(1);
    // Somchai was first brought in 2025, so his sale is 2025's
    expect(v.soldTotal.units).toBe(0);
    expect(v.table.availableYears).toEqual([2025, 2026]);
  });

  it('"not sold": the agencies none of whose customers booked; an agency whose only buyer is undated is left out and counted', () => {
    const v = performanceView(customers, agencies, {}, [], TODAY, 'none');
    // Siam sold (Somchai booked); Bangkok's only buyer, Chai, has no date - it HAS sold
    expect(v.table.agencies).toEqual([]);
    expect(v.leftOut).toBe(1);
    const noChai = performanceCustomers({ ...input, deals: input.deals.filter((d) => d.id !== 'd5') });
    const w = performanceView(noChai, agencies, {}, [], TODAY, 'none');
    expect(w.table.agencies.map((a) => a.agencyId)).toEqual(['bkk']);
    expect(w.table.grandTotal.total).toBe(1);
    expect(w.soldTotal).toEqual({ customers: 0, deals: 0, units: 0 });
    expect(w.leftOut).toBe(0);
  });

  it('the list behind a row is the customers its cells counted', () => {
    const v = performanceView(customers.filter((c) => c.agencyId === 'siam'), agencies, {}, [], TODAY);
    expect(v.counted.map((c) => c.leadId).sort()).toEqual(['mali', 'somchai']);
  });
});

describe('the filters keep whole customers', () => {
  const c = (over: Partial<PerfCustomer>): PerfCustomer => ({
    agencyId: 'siam', name: 'Somchai', phone: null, leadId: 'l1', firstAt: 0, day: '2025-01-01', byProxy: false,
    sources: ['lead'], officeVisits: 0, appointments: 0, deals: 1, furthestStage: null, soldDeals: [], projects: ['Olympus'],
    texts: ['somchai', 'a-1201', 'bk-001', 'olympus'], sellerIds: ['e-ann', 'u-ann'], importedSellers: [], closerIds: ['u-ben'],
    sellerRef: null, ...over,
  });
  const siam = { name: 'Siam Homes', code: 'SH' };
  const ann = { employeeId: 'e-ann', userId: 'u-ann', name: 'Ann Seller' };
  const ben = { employeeId: 'e-ben', userId: 'u-ben', name: 'Ben Closer' };

  it('project: one of their records names it, matched whole and in any case', () => {
    expect(customerPasses(c({}), siam, { project: 'olympus' })).toBe(true);
    expect(customerPasses(c({}), siam, { project: 'Olymp' })).toBe(false);
  });

  it('with a project picked, only the units sold in it', () => {
    const x = c({ soldDeals: [{ units: 2, project: 'Olympus' }, { units: 1, project: 'Annex' }] });
    expect(soldDealsOf(x, { project: 'Annex' })).toEqual([{ units: 1, project: 'Annex' }]);
    expect(soldDealsOf(x, {})).toHaveLength(2);
  });

  it('search: every word, each in the agency\'s name or code or in the customer\'s names, units, booking numbers, projects', () => {
    expect(customerPasses(c({}), siam, { words: ['siam', 'a-1201'] })).toBe(true);
    expect(customerPasses(c({}), siam, { words: ['SH'] })).toBe(true);
    expect(customerPasses(c({}), siam, { words: ['siam', 'nobody'] })).toBe(false);
  });

  it('seller: the lead\'s owner or the sale on a record, by id; or the name an import kept', () => {
    expect(customerPasses(c({}), siam, { seller: ann })).toBe(true);
    expect(customerPasses(c({ sellerIds: [], importedSellers: ['ann seller'] }), siam, { seller: ann })).toBe(true);
    expect(customerPasses(c({ sellerIds: ['u-cat'] }), siam, { seller: ann })).toBe(false);
  });

  it('NEGATIVE - being the closer is not selling; as the closer, it is; both counts the customer once', () => {
    expect(customerPasses(c({}), siam, { seller: ben })).toBe(false);
    expect(customerPasses(c({}), siam, { seller: ben, role: 'closer' })).toBe(true);
    expect(customerPasses(c({}), siam, { seller: ann, role: 'closer' })).toBe(false);
    expect(customerPasses(c({}), siam, { seller: ann, role: 'both' })).toBe(true);
    const v = performanceView([c({ sellerIds: ['u-ben'], closerIds: ['u-ben'] })], new Map([['siam', siam]]), { seller: ben, role: 'both' }, [], TODAY);
    expect(v.table.grandTotal.total).toBe(1);
  });

  it('someone with no login matches only by their employee id', () => {
    expect(customerPasses(c({ sellerIds: ['e-ann'] }), siam, { seller: { employeeId: 'e-ann', userId: null, name: 'Ann' } })).toBe(true);
    expect(customerPasses(c({ sellerIds: ['u-ann'] }), siam, { seller: { employeeId: 'e-zed', userId: null, name: 'Zed' } })).toBe(false);
  });
});
