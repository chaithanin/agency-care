import { readFileSync } from 'fs';
import { join } from 'path';
import { AgencyService } from '../../src/agency/agency.service';
import {
  PERFORMANCE_SEARCH_MAX_WORDS, performanceSearchWords,
} from '../../src/agency/agency-performance.rules';
import { fakeDb, serviceOn, SAMPLE } from './performance-fake-db';

/**
 * A search box on Agency Performance (owner, 2026-11-30, from a screenshot of
 * /agencies?section=performance): "so we can search by agency name or key words name or unit
 * number".
 *
 * What was missing: the report could be narrowed by project and year only. Finding one agency
 * meant scrolling a table of hundreds of rows, and finding the agency behind a unit number was not
 * possible at all - the unit lives on the deal, which the table only counts.
 *
 * Why the search is on the SERVER: the page does no counting of its own. A filter in the browser
 * would hide rows and leave the server's Grand Total row (and the sold-units total, and the "N
 * customers undated" notes) counting the rows it hid. So the words go to the server, which keeps the
 * matching CUSTOMERS (since 2026-12-26) for the table, the notes, the sold units and the drill-down.
 *
 * What these tests prove:
 *  - the words are parsed by the same rule as every other search box (every word must match);
 *  - a customer is kept when every word is in the agency's name or code, or in the customer's names,
 *    units, booking numbers, deal names or projects (the rule itself: performance-customers.spec.ts);
 *  - the Grand Total, the sold units and the drill-down are those of the matching customers - and an
 *    empty box keeps everybody;
 *  - the rows carry the sellers' EMPLOYEE ids, which is what a task is assigned to;
 *  - one salesperson's figures are the customers they sell to, matched by id - never the closer's.
 */

describe('the words of a search', () => {
  it('splits on spaces and drops the empty ones', () => {
    expect(performanceSearchWords('  anna   1203 ')).toEqual(['anna', '1203']);
  });

  it('empty, blank and missing all mean no search', () => {
    expect(performanceSearchWords('')).toEqual([]);
    expect(performanceSearchWords('   ')).toEqual([]);
    expect(performanceSearchWords(undefined)).toEqual([]);
    expect(performanceSearchWords(null)).toEqual([]);
  });

  it('is capped, so a pasted paragraph does not become a hundred-clause scan', () => {
    const many = Array.from({ length: 30 }, (_, i) => `w${i}`).join(' ');
    expect(performanceSearchWords(many)).toHaveLength(PERFORMANCE_SEARCH_MAX_WORDS);
  });

  it('a repeated word is tested once', () => {
    expect(performanceSearchWords('anna anna')).toEqual(['anna']);
  });
});

describe('performance() with a search', () => {
  it('a unit number finds the one customer on it, under their agency, and the totals are theirs', async () => {
    const { db } = fakeDb(SAMPLE);
    const r = await serviceOn(db).performance(undefined, undefined, 'A-1201');
    expect(r.agencies.map((a) => a.name)).toEqual(['Siam Homes']);
    expect(r.grandTotal.total).toBe(1);
    expect(r.soldTotal).toEqual({ customers: 1, deals: 1, units: 2 });
    expect(r.q).toBe('A-1201');
  });

  it('the agency\'s name or code keeps its whole row; a customer\'s name, a booking number or a project keeps them', async () => {
    const { db } = fakeDb(SAMPLE);
    const svc = serviceOn(db);
    expect((await svc.performance(undefined, undefined, 'bangkok')).grandTotal.total).toBe(2);
    expect((await svc.performance(undefined, undefined, 'SH')).grandTotal.total).toBe(3);
    expect((await svc.performance(undefined, undefined, 'mali')).agencies.map((a) => a.byYear)).toEqual([{ 2026: 1 }]);
    expect((await svc.performance(undefined, undefined, 'BK-002')).grandTotal.total).toBe(1);
    expect((await svc.performance(undefined, undefined, 'annex')).grandTotal.total).toBe(1);
  });

  it('every word must match', async () => {
    const { db } = fakeDb(SAMPLE);
    const svc = serviceOn(db);
    expect((await svc.performance(undefined, undefined, 'siam kanya')).grandTotal.total).toBe(1);
    expect((await svc.performance(undefined, undefined, 'siam bob')).agencies).toEqual([]);
  });

  it('NEGATIVE - an empty box keeps every customer, and the project picker is never narrowed by a search', async () => {
    const { db } = fakeDb(SAMPLE);
    const svc = serviceOn(db);
    const all = await svc.performance(undefined, undefined, '  ');
    expect(all.grandTotal.total).toBe(6);
    expect(all.q).toBeNull();
    expect((await svc.performance(undefined, undefined, 'A-1201')).projects).toEqual(all.projects);
    expect(all.projects).toEqual(['Annex', 'Olympus']);
  });

  it('each row carries its sellers with EMPLOYEE ids - what a task is assigned to', async () => {
    const { db } = fakeDb({
      ...SAMPLE,
      assignments: [
        { agencyId: 'siam', employee: { id: 'emp-anna', name: 'Anna' } },
        { agencyId: 'siam', employee: { id: 'emp-bee', name: 'Bee' } },
      ],
    });
    const r = await serviceOn(db).performance(undefined, undefined, undefined);
    const siam = r.agencies.find((a) => a.agencyId === 'siam');
    expect(siam?.sellers).toEqual(['Anna', 'Bee']);
    expect(siam?.sellerEmployees).toEqual([{ id: 'emp-anna', name: 'Anna' }, { id: 'emp-bee', name: 'Bee' }]);
    expect(r.agencies.find((a) => a.agencyId === 'bkk')?.sellerEmployees).toEqual([]);
  });
});

describe('the drill-down takes the same search', () => {
  it('performanceCustomers() keeps the same customers, so the list adds up to the number clicked', async () => {
    const { db } = fakeDb(SAMPLE);
    const svc = serviceOn(db);
    const one = await svc.performanceCustomers('siam', undefined, undefined, 'A-1201');
    expect(one.customers.map((c) => c.name)).toEqual(['Somchai']);
    // NEGATIVE
    const all = await svc.performanceCustomers('siam', undefined, undefined, undefined);
    expect(all.customers.map((c) => c.name).sort()).toEqual(['Kanya', 'Mali', 'Somchai']);
  });

  it('the controller passes ?q= to both routes', () => {
    const ctl = readFileSync(join(__dirname, '..', '..', 'src', 'agency', 'agency.controller.ts'), 'utf8');
    // `?sold=` joined the report route on 2026-12-03 (agency-performance-not-sold.spec.ts)
    expect(ctl).toMatch(/performance\(\s*@Query\('years'\) years\?: string,\s*@Query\('project'\) project\?: string,\s*@Query\('q'\) q\?: string,/);
    // `?sellerId=` joined both on 2026-12-05 (figures for one salesperson, below), and
    // `?sellerRole=` on 2026-12-15 (agency-performance-seller-role.spec.ts)
    expect(ctl).toContain('this.service.performance(years, project, q, sold, sellerId, sellerRole)');
    expect(ctl).toContain('this.service.performanceCustomers(agencyId || null, years, project, q, sellerId, sellerRole)');
  });
});

describe('figures for one salesperson count the customers they SELL to (owner, 2026-12-05; customers 2026-12-26)', () => {
  it('the lead\'s owner, or the sale on a deal, visit or appointment - matched by id', async () => {
    const { db } = fakeDb(SAMPLE);
    const r = await serviceOn(db).performance(undefined, undefined, undefined, undefined, 'e-ann');
    expect(r.seller).toEqual({ employeeId: 'e-ann', name: 'Ann Seller' });
    // Somchai (his lead), Ann Customer (her lead), Dao (the appointment's sale)
    expect(Object.fromEntries(r.agencies.map((a) => [a.name, a.total]))).toEqual({ 'Siam Homes': 1, 'Bangkok Realty': 1, 'Pattaya Living': 1 });
  });

  it('NEGATIVE - being the closer is not selling', async () => {
    const { db } = fakeDb(SAMPLE);
    const r = await serviceOn(db).performance(undefined, undefined, undefined, undefined, 'e-ben');
    expect(r.agencies).toEqual([]);
  });

  it('a user id picks the same person', async () => {
    const { db } = fakeDb(SAMPLE);
    const r = await serviceOn(db).performance(undefined, undefined, undefined, undefined, 'u-ann');
    expect(r.seller?.employeeId).toBe('e-ann');
  });

  it('NEGATIVE - somebody not on the staff list is refused, not read as everybody', async () => {
    const { db } = fakeDb(SAMPLE);
    await expect(serviceOn(db).performance(undefined, undefined, undefined, undefined, 'e-nobody')).rejects.toThrow(/not on the staff list/);
  });
});

describe('typing a salesperson\'s name narrows to them', () => {
  const svc = (employees: Array<{ id: string; userId: string | null; name: string }>) => {
    const prisma: any = {
      employee: {
        findMany: jest.fn(async () => employees),
        findFirst: jest.fn(async ({ where }: any) => employees.find((e) => e.id === where.OR[0].id || e.userId === where.OR[1].userId) ?? null),
      },
    };
    return new AgencyService(prisma as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never) as any;
  };

  it('"harry" is Harry, and the text search is emptied', async () => {
    const r = await svc([{ id: 'e1', userId: 'u1', name: 'Harry' }, { id: 'e2', userId: 'u2', name: 'Harrison Lee' }]).performanceSeller(undefined, 'harry');
    expect(r.seller).toEqual({ employeeId: 'e1', userId: 'u1', name: 'Harry' });
    expect(r.rest).toBeUndefined();
  });

  it('a first name matches when only one person has it', async () => {
    const r = await svc([{ id: 'e1', userId: 'u1', name: 'Harry Smith' }]).performanceSeller(undefined, 'Harry');
    expect(r.seller?.employeeId).toBe('e1');
  });

  it('a name two people share stays a text search', async () => {
    const r = await svc([{ id: 'e1', userId: 'u1', name: 'Harry Smith' }, { id: 'e2', userId: 'u2', name: 'Harry Jones' }]).performanceSeller(undefined, 'harry');
    expect(r.seller).toBeNull();
    expect(r.rest).toBe('harry');
  });

  it('a customer or agency word is not a seller', async () => {
    const r = await svc([]).performanceSeller(undefined, 'Polar Property');
    expect(r.seller).toBeNull();
    expect(r.rest).toBe('Polar Property');
  });

  it('a picked seller wins and keeps the text search', async () => {
    const r = await svc([{ id: 'e1', userId: 'u1', name: 'Harry' }]).performanceSeller('e1', 'polar');
    expect(r.seller?.name).toBe('Harry');
    expect(r.rest).toBe('polar');
  });
});
