import { readFileSync } from 'fs';
import { join } from 'path';
import { AgencyService } from '../../src/agency/agency.service';
import { AgencyController } from '../../src/agency/agency.controller';

/**
 * Agency performance per seller (owner, 2026-12-15, #30): "reuse the existing agency performance
 * queries; don't duplicate them". Each row is `performance()` narrowed to one seller.
 */
const src = (p: string) => readFileSync(join(__dirname, '../../..', p), 'utf8');
type Row = Record<string, any>;

const SELLERS = [
  { id: 'e-ann', name: 'Ann', code: 'S1', position: 'sales', team: { name: 'North' } },
  { id: 'e-ben', name: 'Ben', code: 'S2', position: 'closer', team: null },
  { id: 'e-cat', name: 'Cat', code: 'S3', position: 'online_sale', team: { name: 'South' } },
];
const FIGURES: Record<string, Row> = {
  '': { years: [2025, 2026], availableYears: [2024, 2025, 2026], agencyCount: 9, grandTotal: { byYear: { 2025: 10, 2026: 12 }, total: 22 }, soldTotal: { deals: 6, units: 7 } },
  'e-ann': { agencyCount: 4, grandTotal: { byYear: { 2025: 3, 2026: 5 }, total: 8 }, soldTotal: { deals: 2, units: 3 } },
  'e-ben': { agencyCount: 0, grandTotal: { byYear: {}, total: 0 }, soldTotal: { deals: 0, units: 0 } },
  'e-cat': { agencyCount: 6, grandTotal: { byYear: { 2025: 7, 2026: 6 }, total: 13 }, soldTotal: { deals: 4, units: 4 } },
};

function svcWith() {
  const asked: Row[] = [];
  const calls: unknown[][] = [];
  const db = { employee: { findMany: async (a: Row) => { asked.push(a); return SELLERS; } } };
  const svc = new AgencyService(db as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  jest.spyOn(svc, 'performance').mockImplementation(async (...args: unknown[]) => {
    calls.push(args);
    return { projects: ['P1'], project: args[1] ?? null, ...FIGURES[(args[4] as string) ?? ''] } as never;
  });
  return { svc, asked, calls };
}

describe('GET /agencies/performance/sellers', () => {
  it('asks the report once for its year columns, then once per active seller, narrowed to them', async () => {
    const { svc, asked, calls } = svcWith();
    const r = await svc.performanceBySeller(undefined, 'P1');
    expect(asked[0].where).toMatchObject({ isActive: true, position: { in: ['sales', 'closer', 'online_sale'] } });
    expect(calls[0]).toEqual([undefined, 'P1']);
    // every seller's row has the report's year columns, the project, and their own id as the seller
    expect(calls.slice(1)).toEqual(SELLERS.map((s) => ['2025,2026', 'P1', undefined, undefined, s.id]));
    expect(r.years).toEqual([2025, 2026]);
    expect(r.grandTotal.total).toBe(22);
  });

  it('a row is that seller\'s figures; most first; a seller with nothing is counted, not listed', async () => {
    const r = await svcWith().svc.performanceBySeller('2025,2026');
    expect(r.sellers.map((s) => [s.name, s.team, s.agencies, s.total, s.sold.units])).toEqual([
      ['Cat', 'South', 6, 13, 4], ['Ann', 'North', 4, 8, 3],
    ]);
    expect(r.sellers[0].byYear).toEqual({ 2025: 7, 2026: 6 });
    expect(r.sellersWithNone).toBe(1);
  });

  it('is Management only, like the report, and declared above :id', () => {
    const roles = Reflect.getMetadata('roles', AgencyController.prototype.performanceBySeller);
    expect(roles).toEqual(Reflect.getMetadata('roles', AgencyController.prototype.performance));
    expect(roles).toEqual(['manager', 'super_admin', 'admin']);
    const c = src('api/src/agency/agency.controller.ts');
    expect(c.indexOf("@Get('performance/sellers')")).toBeGreaterThan(0);
    // the route itself, not the comments that name it
    expect(c.indexOf("@Get('performance/sellers')")).toBeLessThan(c.indexOf("\n  @Get(':id')\n"));
  });

  it('does not copy the report\'s queries', () => {
    const s = src('api/src/agency/agency.service.ts');
    const body = s.slice(s.indexOf('async performanceBySeller('), s.indexOf('async performanceBySeller(') + 3000);
    expect(body).not.toMatch(/\$queryRaw|performanceSellerSql/);
    expect(body).toContain('await this.performance(columns, project, undefined, undefined, e.id)');
  });

  it('the page: By agency | By seller; a seller\'s name opens the agencies filtered to them', () => {
    const page = src('web/src/pages/AgencyPerformancePage.tsx');
    expect(page).toContain('<ToggleButton value="seller">By seller</ToggleButton>');
    expect(page).toContain("onPick={(s) => { setSeller(s); setBy('agency'); }}");
    expect(src('web/src/components/agency/PerformanceBySeller.tsx')).toContain("api.get<Answer>('/agencies/performance/sellers', { params })");
  });
});
