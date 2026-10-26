import * as fs from 'fs';
import * as path from 'path';

/**
 * The bug this file exists to prevent, found 2026-10-26.
 *
 * The Sales Dashboard read six things the server never sent — `agenciesWithCustomers`,
 * `projectSales`, `agentsBrought`, `callPerformance`, `planVsActual` and
 * `totals.totalAgencyCustomers`. Nothing crashed: every block is guarded by `length > 0`, so the
 * charts numbered 1, 3, 4, 5 and 6 and three whole tables were simply not on the page, the
 * "Agency Bring Customers" card read 0 for everyone, and the Agency filter dropdown — which is
 * built from `agenciesWithCustomers` — was permanently empty. Nobody could see anything was wrong,
 * because absence looks exactly like "no data in this period".
 *
 * A type is no help here: the page declares those fields OPTIONAL, which is what makes the silence
 * type-correct. So the guard compares the two sides directly: every field the page reads off the
 * response has to appear in the service's return, or this fails.
 */
const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);

const SERVICE = fs.readFileSync(repo('api', 'src', 'report', 'report.service.ts'), 'utf8');
const PAGE = fs.readFileSync(repo('web', 'src', 'pages', 'SalesDashboardTab.tsx'), 'utf8');

/**
 * Just the dashboard method, so a field returned by some other report does not count.
 *
 * The end is the NEXT method declaration, found by pattern — naming a particular neighbour is how
 * this broke once already: a new method inserted between the two swallowed it into the slice, and
 * `lastIndexOf('return {')` then found the newcomer's return instead of this one's.
 */
const method = (() => {
  const start = SERVICE.indexOf('async sellerPerformanceDashboard(');
  expect(start).toBeGreaterThan(-1);
  const rest = SERVICE.slice(start + 1);
  const next = /\n {2}(?:async |private |public )?\w+\(/.exec(rest);
  expect(next).not.toBeNull();
  return rest.slice(0, next!.index);
})();

const uniq = (ms: RegExpMatchArray[] | IterableIterator<RegExpMatchArray>) =>
  [...new Set([...ms].map((m) => m[1]))].sort();

/**
 * The RETURN block, not the whole method. Searching the method is the trap: a field computed into a
 * local and then forgotten in the return still appears in the method's text, so the guard would pass
 * on exactly the bug it was written for. Verified by deleting a returned field and watching this
 * fail.
 */
const ret = method.slice(method.lastIndexOf('return {'));

describe('the dashboard response carries every block the page draws', () => {
  it('each top-level field the page reads is in the service return', () => {
    // `data?.thing` / `data.thing` — the shapes the page uses to reach the response
    const read = uniq(PAGE.matchAll(/\bdata\??\.(\w+)/g)).filter((f) => f !== 'totals');
    expect(read.length).toBeGreaterThan(3); // the regex still finds things
    const missing = read.filter((f) => !new RegExp(`(^|[\\s,{])${f}[,:\\s]`, 'm').test(ret));
    expect(missing).toEqual([]);
  });

  it('each totals field the page reads is in the service return', () => {
    const read = uniq(PAGE.matchAll(/\btotals\??\.(\w+)/g));
    expect(read.length).toBeGreaterThan(3);
    const totalsBlock = ret.slice(ret.indexOf('totals: {'), ret.indexOf('agenciesWithCustomers'));
    const missing = read.filter((f) => !totalsBlock.includes(f));
    expect(missing).toEqual([]);
  });

  it('each seller-row field the page reads off a seller is in the seller map', () => {
    const sellerMap = method.slice(method.indexOf('const sellerMap'), method.indexOf('const sellers ='));
    for (const f of ['closedDeals', 'closedValue', 'closedUnits', 'agencyCustomers']) {
      expect(sellerMap).toContain(f);
    }
  });

  it('the six blocks are named in the return, not merely computed', () => {
    for (const f of ['agenciesWithCustomers', 'projectSales', 'agentsBrought', 'callPerformance',
      'planVsActual', 'totalAgencyCustomers', 'basis']) {
      expect(ret).toContain(f);
    }
  });
});

describe('closed deals and commission stay two different questions', () => {
  it('the service returns both, under names that say which is which', () => {
    expect(ret).toContain('totalClosedDeals');
    expect(ret).toContain('totalDealValue'); // commission posted, the original figure, still there
  });

  it('nothing credited to nobody is dropped — both leftovers are reported', () => {
    expect(ret).toContain('unassignedClosedDeals');
    expect(ret).toContain('unpostedCommissionValue');
  });

  it('the page does not print commission under the heading "Deals Closed"', () => {
    // the Deals Closed column and bar must read the closed figures
    expect(PAGE).toMatch(/'Deals Closed':\s*s\.closedDeals/);
    expect(PAGE).toMatch(/Deals Closed<\/TableCell>/);
    expect(PAGE).toMatch(/Commission Posted/);
  });

  it('"Seller Sales Amount" is ranked and drawn on what was sold, not on commission filed', () => {
    expect(PAGE).toMatch(/sellersSorted = \[\.\.\.sellers\]\.sort\(\(a, b\) => \(b\.closedValue \?\? 0\) - \(a\.closedValue \?\? 0\)\)/);
    expect(PAGE).toMatch(/dataKey="closedValue"/);
  });
});

describe('"Customers Assisted" means one thing on this page', () => {
  it('the chart bar reads the same field as the table cell', () => {
    expect(PAGE).toMatch(/'Customers Assisted':\s*s\.customer,/);
    // and orientation is its own series rather than folded into that label
    expect(PAGE).toMatch(/'Orientation':\s*s\.orientation,/);
    expect(PAGE).not.toMatch(/'Customers Assisted':\s*s\.customer \+ s\.orientation/);
  });
});

describe('one rule for whether an agency brought a customer', () => {
  it('CRM 360 and the dashboard both call the shared predicate', () => {
    const crm360 = fs.readFileSync(repo('api', 'src', 'crm360', 'crm360.service.ts'), 'utf8');
    expect(crm360).toMatch(/from '\.\.\/common\/agency-brought'/);
    expect(crm360).toMatch(/broughtACustomer\(v\)/);
    expect(crm360).not.toMatch(/v\.broughtCustomer === 'yes'/);
    expect(SERVICE).toMatch(/from '\.\.\/common\/agency-brought'/);
  });
});
