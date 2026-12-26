import { readFileSync } from 'fs';
import { join } from 'path';
import { AgencyController } from '../../src/agency/agency.controller';
import { fakeDb, serviceOn, SAMPLE } from './performance-fake-db';

/**
 * Agency performance per seller (owner, 2026-12-15, #30): "reuse the existing agency performance
 * queries; don't duplicate them". Each row is the report narrowed to one seller - since 2026-12-26 the
 * same customers, filtered by the same rule (`customerPasses`), loaded ONCE for every seller instead of
 * one report per seller.
 */
const src = (p: string) => readFileSync(join(__dirname, '../../..', p), 'utf8');

describe('GET /agencies/performance/sellers', () => {
  it('reads the records once, whatever the number of sellers, and asks for the active selling staff', async () => {
    const { db, calls } = fakeDb(SAMPLE);
    await serviceOn(db).performanceBySeller(undefined, 'Olympus');
    expect(calls.booking).toHaveLength(1);
    expect(calls.customerLead).toHaveLength(1);
    expect(calls.employee[0].where).toMatchObject({ isActive: true, position: { in: ['sales', 'closer', 'online_sale'] } });
  });

  it('a row is that seller\'s customers - the same figures as the report filtered to them; most first; nobody is counted, not listed', async () => {
    const { db } = fakeDb(SAMPLE);
    const svc = serviceOn(db);
    const r = await svc.performanceBySeller(undefined);
    expect(r.sellers.map((s) => [s.name, s.team, s.agencies, s.total, s.sold.units])).toEqual([
      ['Ann Seller', 'North', 3, 3, 2], ['Cat Seller', 'South', 1, 2, 0],
    ]);
    expect(r.sellersWithNone).toBe(1);
    expect(r.years).toEqual([2024, 2025, 2026]);
    expect(r.grandTotal.total).toBe(6);
    const ann = await svc.performance(r.years.join(','), undefined, undefined, undefined, 'e-ann');
    expect(r.sellers[0].byYear).toEqual(ann.grandTotal.byYear);
    expect(r.sellers[0].sold).toEqual(ann.soldTotal);
  });

  it('every row has the report\'s year columns, and the project narrows them all', async () => {
    const { db } = fakeDb(SAMPLE);
    const r = await serviceOn(db).performanceBySeller(undefined, 'Annex');
    expect(r.project).toBe('Annex');
    expect(r.years).toEqual([2026]);
    expect(r.sellers.map((s) => [s.name, s.total])).toEqual([['Cat Seller', 1]]);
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

  it('does not copy the report\'s rules', () => {
    const s = src('api/src/agency/agency.service.ts');
    const body = s.slice(s.indexOf('async performanceBySeller('), s.indexOf('async performanceBySeller(') + 3000);
    expect(body).not.toMatch(/\$queryRaw/);
    expect(body).toContain('this.performanceCustomersAll()');
    expect(body).toMatch(/performanceView\(all\.customers, all\.agencies, \{\s*project, seller: \{ employeeId: e\.id, userId: e\.userId, name: e\.name \}, role: 'seller',\s*\}, columns, today\)/);
  });

  it('the page: By agency | By seller; a seller\'s name opens the agencies filtered to them', () => {
    const page = src('web/src/pages/AgencyPerformancePage.tsx');
    expect(page).toContain('<ToggleButton value="seller">By seller</ToggleButton>');
    expect(page).toContain("onPick={(s) => { setSeller(s); setBy('agency'); }}");
    expect(src('web/src/components/agency/PerformanceBySeller.tsx')).toContain("api.get<Answer>('/agencies/performance/sellers', { params })");
  });
});
