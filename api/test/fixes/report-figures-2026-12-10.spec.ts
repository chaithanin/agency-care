import { readFileSync } from 'fs';
import { join } from 'path';
import { APPOINTMENT_DONE_STATUSES, apptTypeToMatrix } from '../../src/agency-matrix/matrix-letters.rules';
import { MANGO_STALE_AFTER_HOURS, syncFreshness } from '../../src/integrations/mango-re/mango-sales.rules';
import { ledgerVisitRow } from '../../src/manager-report/manager-report.rules';
import {
  PERIOD_SNAPSHOT_BASIS, customerTally, customerVisits, isCustomerVisit, roomsGoneCount,
} from '../../src/report/period-snapshot.rules';

/**
 * Screenshots from the sales manager, 2026-12-10:
 *
 *   Reports → Weekly Activity, the strip     "this data is not correct ... it shows not up to date
 *     (Customers 58 · Deals Closed · Mango 2 · Holding / Reservation 8)    information"
 *   Agency Performance → "We visited"        "not correct and not integrated, data not showing"
 *
 * What was found, and is pinned here:
 *   - Customers counted every office visit as a customer, an agent who came alone included.
 *   - Deals Closed is a copy of Mango, read five times a day, and nothing said how old the copy was;
 *     a company whose read failed hid behind the others. Its list left out the cancelled rooms the
 *     figure named.
 *   - Holding / Reservation is the deal board as it stands now, whatever the dates (a one-day report of
 *     7 December and the week's report both said 8), and was labelled as if it belonged to the dates.
 *   - "We visited" read plans only: an appointment to visit the agency that took place, and a V ticked
 *     on the Agency Matrix, were in no report (work-ledger-rules.spec.ts pins how they are counted).
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const API = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

describe('Customers: the people who came, not every visit', () => {
  const walkIn = { purpose: 'walk_in', customerName: 'Somchai', customerPhone: '0811111111' };
  const agencyAlone = { purpose: 'agency_appointment', agencyId: 'a1', broughtCustomer: 'no', customerName: 'LIV agent' };
  const agencyWithCustomer = { purpose: 'agency_appointment', agencyId: 'a1', broughtCustomer: 'yes', customerKind: 'new', customerName: 'Anna', customerPhone: '0822222222' };
  const orientation = { purpose: 'agency_appointment,orientation', agencyId: 'a2', customerName: 'Trivedi team' };
  const newAgency = { purpose: 'new_agency', customerName: 'New agency' };
  const oldCustomer = { purpose: 'old_customer', customerKind: 'existing', customerName: 'Mr Old', customerPhone: '0833333333' };

  it('a walk-in, an agency with a customer and an old customer are customers', () => {
    for (const v of [walkIn, agencyWithCustomer, oldCustomer]) expect([v.customerName, isCustomerVisit(v)]).toEqual([v.customerName, true]);
  });

  it('an agency alone, an orientation without a customer and a new agency are visits, not customers', () => {
    for (const v of [agencyAlone, orientation, newAgency]) expect([v.customerName, isCustomerVisit(v)]).toEqual([v.customerName, false]);
    // the type stored by Add Visit says the same
    expect(isCustomerVisit({ visitType: 'agency_visit', agencyId: 'a1' })).toBe(false);
    expect(isCustomerVisit({ visitType: 'agency_visit', agencyId: 'a1', broughtCustomer: 'yes' })).toBe(true);
    expect(isCustomerVisit({ visitType: 'new_customer_by_agency', agencyId: 'a1' })).toBe(true);
  });

  it('the figure and its list count the same people: the customers among the visits, each once', () => {
    const visits = [walkIn, agencyAlone, agencyWithCustomer, orientation, newAgency, oldCustomer, { ...walkIn }];
    expect(customerVisits(visits).map((v) => v.customerName)).toEqual(['Somchai', 'Anna', 'Mr Old', 'Somchai']);
    expect(customerTally(visits)).toEqual({ total: 3, newCustomers: 1, agencyBrought: 1 });
  });

  it('"by agency" is the CRM 360 answer: an agency on the visit that answered yes', () => {
    expect(customerTally([{ ...walkIn, broughtCustomer: 'yes' }]).agencyBrought).toBe(0); // no agency on it
    expect(customerTally([agencyWithCustomer]).agencyBrought).toBe(1);
  });

  it('the basis says who is not counted', () => {
    expect(PERIOD_SNAPSHOT_BASIS.customers).toMatch(/without a customer/);
    expect(PERIOD_SNAPSHOT_BASIS.customers).toMatch(/counts once/i);
  });

  it('the list is built from the same rule as the figure', () => {
    const service = API('report', 'report.service.ts');
    // the customers' rule, over the visits the viewer may see (the sellers' sight rule)
    expect(service).toContain('const visits = customerVisits(await this.dealsInSight(sight, everyVisit));');
    expect(service).toContain('customers: customerTally(visits)');
    expect(service).toContain('brought: broughtACustomer(v)');
  });
});

describe('Deals Closed · Mango: the period, and how old the copy of Mango is', () => {
  const now = new Date('2026-12-10T07:00:00.000Z'); // 14:00 Bangkok
  const at = (iso: string) => new Date(iso);

  it('names the oldest read when every company was read on time', () => {
    const f = syncFreshness(['MG1', 'MG2'], [
      { maincode: 'MG1', syncedAt: at('2026-12-10T06:00:10.000Z') },
      { maincode: 'MG2', syncedAt: at('2026-12-10T06:01:30.000Z') },
    ], now);
    expect(f).toEqual({
      readAt: '2026-12-10T06:00:10.000Z',
      companies: [{ maincode: 'MG1', readAt: '2026-12-10T06:00:10.000Z' }, { maincode: 'MG2', readAt: '2026-12-10T06:01:30.000Z' }],
      stale: [],
    });
  });

  it('a company whose read keeps failing is named, though the others are current', () => {
    const f = syncFreshness(['MG1', 'MG2', 'MG3'], [
      { maincode: 'MG1', syncedAt: at('2026-12-10T06:00:00.000Z') },
      { maincode: 'MG2', syncedAt: at('2026-12-07T12:00:00.000Z') },
    ], now);
    expect(f.stale).toEqual(['MG2', 'MG3']);
    expect(f.readAt).toBeNull(); // MG3 was never read: the figure is not "as of" any time
    expect(f.companies.find((c) => c.maincode === 'MG3')).toEqual({ maincode: 'MG3', readAt: null });
  });

  it('the night between the last read and the first is not "out of date"; a missed read is', () => {
    // read at 19:00 Bangkok, looked at 05:59 the next morning
    const evening = [{ maincode: 'MG1', syncedAt: at('2026-12-09T12:00:00.000Z') }];
    expect(syncFreshness(['MG1'], evening, at('2026-12-09T22:59:00.000Z')).stale).toEqual([]);
    expect(MANGO_STALE_AFTER_HOURS).toBeGreaterThan(11); // 19:00 → 06:00
    expect(syncFreshness(['MG1'], evening, at('2026-12-10T01:00:01.000Z')).stale).toEqual(['MG1']);
  });

  it('reads only the rows of the period, booked or cancelled in it, not the first 20,000 of the table', () => {
    const service = API('report', 'report.service.ts');
    expect(service).toContain("where: { OR: [{ bookDate: tsRange }, { cancelDate: tsRange }] }");
    expect(service).not.toContain('mangoSale.findMany({ take: 20000 })');
  });

  it('the list shows the cancelled rooms the figure names, and the strip says when Mango was read', () => {
    expect(API('report', 'report.service.ts')).toContain('cancelled: c.cancelled.slice()');
    expect(WEB('components', 'PeriodSnapshotDrill.tsx')).toContain('Cancelled in these dates');
    expect(WEB('components', 'PeriodSnapshot.tsx')).toContain('mangoReadText(snap.freshness?.mango)');
    expect(PERIOD_SNAPSHOT_BASIS.closed).toMatch(/06:00, 10:00, 13:00, 16:00 and 19:00/);
  });
});

describe('On hold now: the deal board as it stands, labelled so', () => {
  it('counts the deals whose room is already booked or sold: they were not moved on', () => {
    expect(roomsGoneCount([{ roomsGone: [] }, { roomsGone: ['A-101'] }, { roomsGone: ['B-1', 'B-2'] }, {}])).toBe(2);
  });

  it('is called "On hold now" and says when now was, whatever dates the report shows', () => {
    const strip = WEB('components', 'PeriodSnapshot.tsx');
    expect(strip).toContain('label="On hold now"');
    expect(strip).toContain('As of ${formatDateTime(asOf)}');
    expect(strip).not.toContain('label="Holding / Reservation"');
    expect(PERIOD_SNAPSHOT_BASIS.holding).toMatch(/right now, whatever dates the report shows/);
  });
});

describe('We visited: an appointment and a Matrix tick are visits too', () => {
  it('an appointment ticks the letter its type names, on the Matrix and in the reports alike', () => {
    expect(apptTypeToMatrix('site_visit')).toBe('visit');
    expect(apptTypeToMatrix('showroom')).toBe('visit_us');
    expect(apptTypeToMatrix('call')).toBe('call');
    expect(apptTypeToMatrix('bring_customer')).toBe('bring_customer');
    expect(apptTypeToMatrix(null)).toBe('visit_us');
    expect(APPOINTMENT_DONE_STATUSES).toEqual(['completed', 'done', 'checked_in']);
    const matrix = API('agency-matrix', 'agency-matrix.service.ts');
    expect(matrix).not.toMatch(/function apptTypeToMatrix/);
    expect(matrix).toContain("from './matrix-letters.rules'");
  });

  it('the Manager Report lists them under "We visited agencies", each opening its own record', () => {
    const names = { person: new Map([['e1', 'Thomas'], ['e2', 'Nok']]), agency: new Map([['a1', 'A01 Siam Homes']]) };
    const base = { date: '2026-12-03', time: '10:00', people: ['e1', 'e2'], sellerText: null, agencyId: 'a1', written: 'Appointment AP-1 · completed' };
    const appt = ledgerVisitRow({ ...base, id: 'appointment:x', source: 'appointment', recordId: 'x', reportState: 'missing' }, names);
    expect(appt).toMatchObject({
      seller: 'Thomas, Nok', agency: 'A01 Siam Homes', type: 'Appointment · We Visit the Agency', done: true,
      reportState: 'missing', reportComplete: false, link: '/appointments?appointment=x', employeeId: 'e1',
    });
    const tick = ledgerVisitRow({ ...base, id: 'matrix:m', source: 'matrix', recordId: 'm', time: null, people: ['e1'], reportState: 'written' }, names);
    expect(tick).toMatchObject({ type: 'Agency Matrix · V', reportState: 'written', reportComplete: true, link: '/agencies/a1' });
    expect(ledgerVisitRow({ ...base, id: 'matrix:n', source: 'matrix', recordId: 'n', people: [], sellerText: 'No seller', agencyId: null, reportState: null }, names))
      .toMatchObject({ seller: 'No seller', agency: '—', link: '/agency-matrix', reportState: 'missing' });
  });

  it("the section counts what the sellers' table counts: the plans, and the ledger's other visits", () => {
    const service = API('manager-report', 'manager-report.service.ts');
    expect(service).toContain("i.source !== 'plan' && i.kinds.includes('visit_agency')");
    expect(service).toContain('done: weVisitDone.length + otherRows.length');
    expect(WEB('pages', 'ManagerReportPage.tsx')).toContain('r.link ? nav(r.link)');
  });

  it('their rows open the appointment, or the agency the tick is on', () => {
    const list = WEB('components', 'WorkList.tsx');
    expect(list).toContain("'appointment'");
    expect(list).toContain('/appointments?appointment=');
  });
});
