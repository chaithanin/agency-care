import { readFileSync } from 'fs';
import { join } from 'path';
import { PERFORMANCE_SELLER_ROLES, performanceSellerRole } from '../../src/agency/agency.service';
import { fakeDb, serviceOn, SAMPLE } from './performance-fake-db';

/**
 * Agency Performance by seller: a Seller / Closer / Both switch (owner, 2026-12-15, backlog #41).
 *
 * Aleksei read "No deals" for 2026. On 2026-12-05 the report was set to count the deals a person SOLD
 * ("being the closer is not selling"), and the deals of 2026 he is on, he closed for somebody else. The
 * owner kept that rule as the default and asked for a switch:
 *
 *   Seller  exactly what the page counted before - the default, so nobody's figures move by themselves
 *   Closer  the deals they closed: the deal's closer, or a co-closer on its customer
 *   Both    either; a deal where the person is the seller AND the closer is one deal, not two
 *
 * Since 2026-12-26 the report counts customers, not deals, and the switch says whose CUSTOMERS: the
 * ones the person sells to, closes for, or either - each customer once (the rule itself:
 * performance-customers.spec.ts, "the filters keep whole customers").
 *
 * Who may read the report is not touched: management only, as before.
 */

const API = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

describe('the switch, as the server reads it', () => {
  it('three choices, and nothing asked is the seller', () => {
    expect([...PERFORMANCE_SELLER_ROLES]).toEqual(['seller', 'closer', 'both']);
    expect(performanceSellerRole(undefined)).toBe('seller');
    expect(performanceSellerRole('')).toBe('seller');
    expect(performanceSellerRole(' Closer ')).toBe('closer');
    expect(performanceSellerRole('BOTH')).toBe('both');
  });

  it('NEGATIVE - an unknown choice is refused in words, not read as somebody\'s default', () => {
    expect(() => performanceSellerRole('manager')).toThrow(/seller, the closer or both/);
  });
});

describe('the report and its drill-down take the switch', () => {
  // Ben closes for Ann's customer Somchai: on his lead's closers and as the closer of his deal
  it('Closer: the customers he closes for, and not the ones he sells to', async () => {
    const { db } = fakeDb(SAMPLE);
    const r = await serviceOn(db).performance(undefined, undefined, undefined, undefined, 'e-ben', 'closer');
    expect(r.sellerRole).toBe('closer');
    expect(r.seller).toEqual({ employeeId: 'e-ben', name: 'Ben Closer' });
    expect(r.agencies.map((a) => [a.name, a.total])).toEqual([['Siam Homes', 1]]);
    expect(r.soldTotal.units).toBe(2);
  });

  it('CONTROL - nothing asked: the seller, as before - Ben sells to nobody', async () => {
    const { db } = fakeDb(SAMPLE);
    const r = await serviceOn(db).performance(undefined, undefined, undefined, undefined, 'e-ben');
    expect(r.sellerRole).toBe('seller');
    expect(r.agencies).toEqual([]);
  });

  it('Both: a customer the person sells to AND closes for is one customer', async () => {
    const { db } = fakeDb({
      ...SAMPLE,
      leads: SAMPLE.leads!.map((l) => (l.id === 'l-somchai' ? { ...l, closerIds: ['e-ann'] } : l)),
    });
    const r = await serviceOn(db).performance(undefined, undefined, undefined, undefined, 'e-ann', 'both');
    expect(r.agencies.find((a) => a.name === 'Siam Homes')?.total).toBe(1);
  });

  it('the customers behind a row use the same choice, so the list adds up to the number clicked', async () => {
    const { db } = fakeDb(SAMPLE);
    const r = await serviceOn(db).performanceCustomers('siam', undefined, undefined, undefined, 'e-ben', 'closer');
    expect(r.customers.map((c) => c.name)).toEqual(['Somchai']);
    const none = await serviceOn(db).performanceCustomers('siam', undefined, undefined, undefined, 'e-ben');
    expect(none.customers).toEqual([]);
  });

  it('NEGATIVE - an unknown choice is refused before anything is read', async () => {
    const { db, calls } = fakeDb(SAMPLE);
    await expect(serviceOn(db).performance(undefined, undefined, undefined, undefined, 'e-ben', 'everyone')).rejects.toThrow(/seller, the closer or both/);
    expect(Object.keys(calls)).toHaveLength(0);
  });
});

describe('routed and shown', () => {
  it('both routes pass ?sellerRole=, and stay management only', () => {
    const ctl = API('agency', 'agency.controller.ts');
    expect(ctl).toContain("@Query('sellerRole') sellerRole?: string");
    expect(ctl).toContain('this.service.performance(years, project, q, sold, sellerId, sellerRole)');
    expect(ctl).toContain('this.service.performanceCustomers(agencyId || null, years, project, q, sellerId, sellerRole)');
    expect(ctl).toMatch(/@Roles\('manager', 'super_admin', 'admin'\)\s*\n\s*@Get\('performance'\)/);
    expect(ctl).toMatch(/@Roles\('manager', 'super_admin', 'admin'\)\s*\n\s*@Get\('performance\/customers'\)/);
  });

  it('the page has the three choices, Seller first and chosen, and sends the others', () => {
    const page = WEB('pages', 'AgencyPerformancePage.tsx');
    expect(page).toContain("const [sellerRole, setSellerRole] = usePageState<SellerRole>('perf.role', 'seller');");
    expect(page).toMatch(/\{ key: 'seller', label: 'Seller' \},\s*\{ key: 'closer', label: 'Closer' \},\s*\{ key: 'both', label: 'Both' \}/);
    expect(page).toContain("if (role !== 'seller') params.sellerRole = role;");
    expect(page).toContain("if (sellerRole !== 'seller') params.sellerRole = sellerRole;");
    // the line under the filters says whose customers the figures are
    expect(page).toContain('Customers ${name} closes for (as the closer)');
    expect(page).toContain('(each customer once)');
    expect(page).toContain('Customers of ${name} as the seller (not as closer)');
    // nobody picked: the switch has nothing to apply to
    expect(page).toContain('disabled={!seller && !sellerShown}');
  });
});
