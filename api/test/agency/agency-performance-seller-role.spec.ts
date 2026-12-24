import { readFileSync } from 'fs';
import { join } from 'path';
import { Prisma } from '@prisma/client';
import {
  AgencyService, PERFORMANCE_SELLER_ROLES, performanceSellerRole, performanceSellerSql,
} from '../../src/agency/agency.service';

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
 * Who may read the report is not touched: management only, as before.
 */

const API = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

const aleksei = { employeeId: 'emp-aleksei', userId: 'user-aleksei', name: 'Aleksei' };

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

describe('the deals each choice counts', () => {
  it('Seller is exactly the rule of 2026-12-05: never the closer', () => {
    const asDefault = performanceSellerSql(aleksei);
    const asSeller = performanceSellerSql(aleksei, 'seller');
    expect(asSeller.sql).toBe(asDefault.sql);
    expect(asSeller.values).toEqual(asDefault.values);
    expect(asSeller.sql).toContain('b.sale_id =');
    expect(asSeller.sql).not.toContain('closer');
  });

  it('Closer: the deal\'s closer or a co-closer on the customer, matched by id, and not the seller', () => {
    const { sql, values } = performanceSellerSql(aleksei, 'closer');
    expect(sql).toContain('b.closer_id =');
    expect(sql).toMatch(/FROM customer_leads cc[\s\S]*cc\.id = b\.lead_id[\s\S]*ANY\(cc\.closer_ids\)/);
    expect(sql).not.toContain('b.sale_id');
    expect(sql).not.toContain('owner_ids');
    // an import keeps a seller's name, never a closer's: no name matching here
    expect(sql).not.toContain('imported_seller_name');
    expect(values).toEqual(expect.arrayContaining(['user-aleksei', 'emp-aleksei']));
    expect(values).not.toContain('Aleksei');
  });

  it('Both: ONE condition on each deal, so a deal he sold and closed is counted once', () => {
    const { sql } = performanceSellerSql(aleksei, 'both');
    // a single AND ( seller OR closer ) - a row is in or out once; no second list to add up
    expect(sql.trim().startsWith('AND (')).toBe(true);
    expect(sql.match(/^\s*AND\b/gm)).toHaveLength(1);
    expect(sql).toMatch(/\)\s*OR\s*\(\s*b\.closer_id =/);
    expect(sql).toContain('b.sale_id =');
    expect(sql).toContain('imported_seller_name');
    expect(sql).not.toMatch(/UNION/i);
  });

  it('nobody picked: no condition whatever the switch says', () => {
    for (const role of PERFORMANCE_SELLER_ROLES) expect(performanceSellerSql(null, role).sql).toBe('');
  });

  it('someone with no login matches nothing on the user-keyed columns, as the closer too', () => {
    const { values } = performanceSellerSql({ ...aleksei, userId: null }, 'both');
    expect(values).toContain('__no_login__');
    expect(values).not.toContain(null);
  });
});

/** Every query of the report and its drill-down, as Postgres would be asked. */
function fakeDb() {
  const calls: Prisma.Sql[] = [];
  const db = {
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = Prisma.sql(strings, ...(values as never[]));
      calls.push(q);
      if (q.sql.includes('"undated"')) return [{ undated: 0n, byProxy: 0n, future: 0n }];
      return [];
    },
    dealStage: { findMany: async () => [{ key: 'transferred', label: 'Transferred', isWon: true, isLost: false }] },
    employee: {
      findMany: async () => [],
      findFirst: async () => ({ id: aleksei.employeeId, userId: aleksei.userId, name: aleksei.name }),
    },
    agencyAssignment: { findMany: async () => [] },
    user: { findMany: async () => [] },
  };
  return { db, calls };
}
const service = (db: unknown) =>
  new AgencyService(db as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);

describe('the report and its drill-down take the switch', () => {
  it('Closer: every query of the report counts the deals he closed', async () => {
    const { db, calls } = fakeDb();
    const r = await service(db).performance(undefined, undefined, undefined, undefined, aleksei.employeeId, 'closer');
    expect(r.sellerRole).toBe('closer');
    expect(r.seller).toEqual({ employeeId: aleksei.employeeId, name: 'Aleksei' });
    const counted = calls.filter((c) => c.sql.includes('FROM bookings b') && c.sql.includes('LEFT JOIN agencies a'));
    expect(counted.length).toBeGreaterThanOrEqual(2);
    for (const c of counted) {
      expect(c.sql).toContain('b.closer_id =');
      expect(c.sql).not.toContain('b.sale_id =');
    }
  });

  it('CONTROL - nothing asked: the seller, as before', async () => {
    const { db, calls } = fakeDb();
    const r = await service(db).performance(undefined, undefined, undefined, undefined, aleksei.employeeId);
    expect(r.sellerRole).toBe('seller');
    const counted = calls.filter((c) => c.sql.includes('FROM bookings b') && c.sql.includes('LEFT JOIN agencies a'));
    for (const c of counted) {
      expect(c.sql).toContain('b.sale_id =');
      expect(c.sql).not.toContain('closer_id');
    }
  });

  it('the deals behind a row use the same choice, so the list adds up to the number clicked', async () => {
    const { db, calls } = fakeDb();
    await service(db).performanceDeals('agency-1', undefined, undefined, undefined, aleksei.employeeId, 'both');
    const q = calls.find((c) => c.sql.includes('b.booking_no AS "bookingNo"'));
    expect(q).toBeDefined();
    expect(q!.sql).toMatch(/b\.sale_id = [\s\S]*\)\s*OR\s*\(\s*b\.closer_id =/);
  });

  it('NEGATIVE - an unknown choice is refused before anything is read', async () => {
    const { db, calls } = fakeDb();
    await expect(service(db).performance(undefined, undefined, undefined, undefined, aleksei.employeeId, 'everyone')).rejects.toThrow(/seller, the closer or both/);
    expect(calls).toHaveLength(0);
  });
});

describe('routed and shown', () => {
  it('both routes pass ?sellerRole=, and stay management only', () => {
    const ctl = API('agency', 'agency.controller.ts');
    expect(ctl).toContain("@Query('sellerRole') sellerRole?: string");
    expect(ctl).toContain('this.service.performance(years, project, q, sold, sellerId, sellerRole)');
    expect(ctl).toContain('this.service.performanceDeals(agencyId || null, years, project, q, sellerId, sellerRole)');
    expect(ctl).toMatch(/@Roles\('manager', 'super_admin', 'admin'\)\s*\n\s*@Get\('performance'\)/);
    expect(ctl).toMatch(/@Roles\('manager', 'super_admin', 'admin'\)\s*\n\s*@Get\('performance\/deals'\)/);
  });

  it('the page has the three choices, Seller first and chosen, and sends the others', () => {
    const page = WEB('pages', 'AgencyPerformancePage.tsx');
    expect(page).toContain("const [sellerRole, setSellerRole] = usePageState<SellerRole>('perf.role', 'seller');");
    expect(page).toMatch(/\{ key: 'seller', label: 'Seller' \},\s*\{ key: 'closer', label: 'Closer' \},\s*\{ key: 'both', label: 'Both' \}/);
    expect(page).toContain("if (role !== 'seller') params.sellerRole = role;");
    expect(page).toContain("if (sellerRole !== 'seller') params.sellerRole = sellerRole;");
    // the line under the filters says which deals the figures are
    expect(page).toContain('Deals closed by ${name} (as the closer)');
    expect(page).toContain('(each deal once)');
    expect(page).toContain('Deals sold by ${name} (as the seller, not as closer)');
    // nobody picked: the switch has nothing to apply to
    expect(page).toContain('disabled={!seller && !sellerShown}');
  });
});
