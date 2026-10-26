import {
  agencyCustomerRows, agentsBroughtRows, callPerformanceRows, normalizeNumber, planVsActualRows,
  projectSalesRows, sellerIdsOf,
} from './seller-dashboard.rules';
import { broughtACustomer, broughtNoCustomer } from '../common/agency-brought';
import type { SalesListRow } from './sales-list.rules';

/**
 * The Sales Dashboard asked the server for six blocks it never sent, so five charts and three
 * tables were simply absent and the "Agency Bring Customers" card read 0 forever. These pin what
 * each block is derived from — because the derivation, not the plumbing, is where the next silent
 * zero will come from.
 */

const agencyName = (id: string) => ({ a1: 'Alpha Property', a2: 'Beta Homes' } as Record<string, string>)[id];
const sellerName = (id: string) => ({ u1: 'Nok', u2: 'Win' } as Record<string, string>)[id];

describe('did the agency bring a customer', () => {
  it('only an explicit yes counts, and only on an agency visit', () => {
    expect(broughtACustomer({ agencyId: 'a1', broughtCustomer: 'yes' })).toBe(true);
    expect(broughtACustomer({ agencyId: 'a1', broughtCustomer: 'no' })).toBe(false);
    expect(broughtACustomer({ agencyId: 'a1', broughtCustomer: null })).toBe(false);
    // a walk-in with no agency is not an agency bringing anyone, whatever the field says
    expect(broughtACustomer({ agencyId: null, broughtCustomer: 'yes' })).toBe(false);
  });

  it('a blank is counted in NEITHER column — that is the whole point of the rule', () => {
    const blank = { agencyId: 'a1', broughtCustomer: null };
    expect(broughtACustomer(blank)).toBe(false);
    expect(broughtNoCustomer(blank)).toBe(false);
  });
});

describe('agency bring customer', () => {
  const visits = [
    { agencyId: 'a1', broughtCustomer: 'yes', saleId: 'u1', saleIds: ['u1'] },
    { agencyId: 'a1', broughtCustomer: 'yes', saleId: 'u1', saleIds: ['u1', 'u2'] },
    { agencyId: 'a1', broughtCustomer: 'no', saleId: 'u1', saleIds: ['u1'] },
    { agencyId: 'a2', broughtCustomer: 'yes', saleId: 'u2', saleIds: ['u2'] },
    { agencyId: 'a2', broughtCustomer: null, saleId: 'u2', saleIds: ['u2'] },
  ];

  it('counts one customer per yes, and nothing per no or blank', () => {
    const rows = agencyCustomerRows(visits, agencyName, sellerName);
    expect(rows.map((r) => [r.agencyName, r.customerCount])).toEqual([
      ['Alpha Property', 2],
      ['Beta Homes', 1],
    ]);
  });

  it('names every seller the visit was assigned to, not only the first', () => {
    const rows = agencyCustomerRows(visits, agencyName, sellerName);
    expect(rows[0].sellerName).toBe('Nok, Win');
  });

  it('leaves out an agency whose visits were never answered, rather than showing it as 0', () => {
    const rows = agencyCustomerRows(
      [{ agencyId: 'a2', broughtCustomer: null, saleId: 'u2', saleIds: ['u2'] }],
      agencyName,
      sellerName,
    );
    expect(rows).toEqual([]);
  });

  it('survives an agency whose name is missing', () => {
    const rows = agencyCustomerRows(
      [{ agencyId: 'gone', broughtCustomer: 'yes', saleId: null, saleIds: [] }],
      agencyName,
      sellerName,
    );
    expect(rows).toEqual([{ agencyId: 'gone', agencyName: '—', customerCount: 1, sellerName: '—' }]);
  });
});

describe('sellerIdsOf', () => {
  it('de-duplicates the legacy single id against the list it mirrors', () => {
    expect(sellerIdsOf({ saleId: 'u1', saleIds: ['u1', 'u2'] })).toEqual(['u1', 'u2']);
  });
  it('still finds the seller when only the legacy field is set', () => {
    expect(sellerIdsOf({ saleId: 'u1', saleIds: [] })).toEqual(['u1']);
  });
  it('is empty, not [null], when nobody is assigned', () => {
    expect(sellerIdsOf({ saleId: null, saleIds: [] })).toEqual([]);
  });
});

describe('project sales', () => {
  const row = (project: string | null, value: number, units = 1): SalesListRow => ({
    id: 'b' + value, bookingNo: null, dealName: null, closedAt: null, project, unit: null,
    roomType: null, units, customerName: null, sellerId: null, sellerName: null,
    importedSellerName: null, closerId: null, closerName: null, agencyId: null, agencyName: null,
    dealType: 'sale', value,
  });

  it('folds the closed-won rows by project, biggest value first', () => {
    const rows = projectSalesRows([row('Marina', 100), row('Sky', 300), row('Marina', 50)]);
    expect(rows).toEqual([
      { projectId: 'Sky', projectName: 'Sky', dealCount: 1, totalValue: 300 },
      { projectId: 'Marina', projectName: 'Marina', dealCount: 2, totalValue: 150 },
    ]);
  });

  it('keeps a sale whose project nobody filled in, instead of dropping it', () => {
    const rows = projectSalesRows([row('Marina', 100), row(null, 400)]);
    expect(rows.map((r) => r.projectName)).toEqual(['Unrecorded project', 'Marina']);
    // the chart's total has to equal the sales list beside it
    expect(rows.reduce((n, r) => n + r.totalValue, 0)).toBe(500);
  });
});

describe('agents a seller brought', () => {
  it('counts the names already on the seller row', () => {
    expect(agentsBroughtRows([
      { id: 'e1', name: 'Nok', agenciesBrought: ['Beta Homes', 'Alpha Property'] },
      { id: 'e2', name: 'Win', agenciesBrought: ['Alpha Property'] },
    ])).toEqual([
      { sellerId: 'e1', sellerName: 'Nok', agentCount: 2, agents: ['Alpha Property', 'Beta Homes'] },
      { sellerId: 'e2', sellerName: 'Win', agentCount: 1, agents: ['Alpha Property'] },
    ]);
  });

  it('leaves out sellers who brought nobody, so the answer is not buried in zeros', () => {
    expect(agentsBroughtRows([{ id: 'e3', name: 'Lek', agenciesBrought: [] }])).toEqual([]);
  });
});

describe('plan vs actual', () => {
  const name = (id: string) => ({ e1: 'Nok', e2: 'Win' } as Record<string, string>)[id];

  it('counts every plan dated in the period, and the ones that reached done', () => {
    expect(planVsActualRows([
      { employeeId: 'e1', status: 'done' },
      { employeeId: 'e1', status: 'planned' },
      { employeeId: 'e2', status: 'done' },
    ], name)).toEqual([
      { sellerName: 'Nok', plan: 2, actual: 1 },
      { sellerName: 'Win', plan: 1, actual: 1 },
    ]);
  });

  it('keeps a cancelled plan in the plan count — it was still planned', () => {
    expect(planVsActualRows([{ employeeId: 'e1', status: 'cancelled' }], name))
      .toEqual([{ sellerName: 'Nok', plan: 1, actual: 0 }]);
  });

  it('drops a plan belonging to somebody who is not an active salesperson', () => {
    expect(planVsActualRows([{ employeeId: 'ghost', status: 'done' }], name)).toEqual([]);
  });
});

describe('call outcomes', () => {
  const name = (id: string) => ({ e1: 'Nok' } as Record<string, string>)[id];
  const call = (o: Partial<Parameters<typeof callPerformanceRows>[0][number]>) => ({
    employeeId: 'e1', direction: 'outbound', status: 'completed',
    toNumber: '0812345678', fromNumber: null, startedAt: new Date('2026-10-20T03:00:00Z'), ...o,
  });

  it('completed is answered; missed and failed are not answered', () => {
    expect(callPerformanceRows([
      call({}),
      call({ status: 'missed', toNumber: '0899999999' }),
      call({ status: 'failed', toNumber: '0899999998' }),
    ], name)).toEqual([{ sellerName: 'Nok', answered: 1, notAnswered: 2, notReturned: 2 }]);
  });

  it('a missed outbound call is "not returned" only if that number never called back', () => {
    const rows = callPerformanceRows([
      call({ status: 'missed', toNumber: '0812345678' }),
      // they called back and got through
      call({ direction: 'inbound', status: 'completed', fromNumber: '081-234-5678', toNumber: null }),
      call({ status: 'missed', toNumber: '0899999999' }),
    ], name);
    expect(rows[0].notAnswered).toBe(2);
    expect(rows[0].notReturned).toBe(1);
  });

  it('a missed INBOUND call is not "not returned" — we were the ones who did not answer', () => {
    const rows = callPerformanceRows([call({ direction: 'inbound', status: 'missed', toNumber: '0812345678' })], name);
    expect(rows[0]).toMatchObject({ notAnswered: 1, notReturned: 0 });
  });

  it('a seller with no logged calls is absent, not a row of zeros', () => {
    expect(callPerformanceRows([], name)).toEqual([]);
  });

  it('matches two spellings of one number', () => {
    expect(normalizeNumber('+66 81-234-5678')).toBe(normalizeNumber('0812345678'));
    expect(normalizeNumber('1234')).toBe('1234');
  });
});
