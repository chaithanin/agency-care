import { readFileSync } from 'fs';
import { join } from 'path';
import { Prisma } from '@prisma/client';
import { AgencyService, performanceSearchSql } from '../../src/agency/agency.service';
import {
  PERFORMANCE_SEARCH_MAX_WORDS, performanceSearchWords,
} from '../../src/agency/agency-performance.rules';

/**
 * A search box on Agency Performance (owner, 2026-11-30, from a screenshot of
 * /agencies?section=performance): "so we can search by agency name or key words name or unit
 * number".
 *
 * What was missing: the report could be narrowed by project and year only. Finding one agency
 * meant scrolling a table of hundreds of rows, and finding the agency behind a unit number was not
 * possible at all - the unit lives on the deal, which the table only counts.
 *
 * Why the search is on the SERVER: the report is aggregated in the database and the page does no
 * counting of its own. A filter in the browser would hide rows and leave the server's Grand Total
 * row (and the sold-units total, and the "N deals undated" notes) counting the rows it hid. So the
 * words go into the query, into every query of the report, and into the drill-down.
 *
 * What these tests prove:
 *  - the words are parsed by the same rule as every other search box (every word must match);
 *  - the SQL tests agency name and code, the seller (active assignments), the deal's sale/closer,
 *    customer, unit, booking number, deal name and project, with ILIKE wildcards escaped;
 *  - every query of the report and the drill-down carries it, and joins the tables it names, so the
 *    Grand Total is the total of the matching deals - and none carries it when the box is empty;
 *  - the rows carry the sellers' EMPLOYEE ids, which is what a task is assigned to.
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

describe('the SQL a search builds', () => {
  it('no words, no SQL - an empty box changes nothing', () => {
    expect(performanceSearchSql('').sql).toBe('');
    expect(performanceSearchSql('   ').sql).toBe('');
    expect(performanceSearchSql(undefined).values).toEqual([]);
  });

  it('tests every field the owner named, and the seller', () => {
    const { sql } = performanceSearchSql('anna');
    for (const field of [
      'a.name ILIKE', 'a.code ILIKE', 'b.customer_name ILIKE', 'b.unit ILIKE', 'b.booking_no ILIKE',
      'b.deal_name ILIKE', 'COALESCE(p.name, b.project_name) ILIKE',
    ]) expect(sql).toContain(field);
    // the Seller column: the agency's ACTIVE assignments, by employee name
    expect(sql).toMatch(/FROM agency_assignments aa JOIN employees e ON e\.id = aa\.employee_id[\s\S]*aa\.agency_id = b\.agency_id AND aa\.is_active AND e\.name ILIKE/);
    // the deal's own sale and closer, which are USER ids on bookings
    expect(sql).toMatch(/FROM users u[\s\S]*u\.id IN \(b\.sale_id, b\.closer_id\) AND u\.name ILIKE/);
  });

  it('every word must match: one AND group per word, OR across the fields inside it', () => {
    const one = performanceSearchSql('anna');
    const two = performanceSearchSql('anna 1203');
    expect((one.sql.match(/AND \(/g) ?? []).length).toBe(1);
    expect((two.sql.match(/AND \(/g) ?? []).length).toBe(2);
    expect(two.values).toContain('%anna%');
    expect(two.values).toContain('%1203%');
  });

  it('escapes the ILIKE wildcards, and says which character escapes them', () => {
    const { sql, values } = performanceSearchSql('50%_off');
    const bs = String.fromCharCode(92);
    expect(values[0]).toBe(`%50${bs}%${bs}_off%`);
    expect(sql).toContain(`ESCAPE '${bs}'`);
    // NEGATIVE - the raw text never reaches the query unescaped
    expect(values).not.toContain('%50%_off%');
  });

  it('the text is a bound value, never spliced into the SQL', () => {
    const { sql } = performanceSearchSql("x' OR 1=1 --");
    expect(sql).not.toContain('1=1');
  });

  it('every table and mapped column it names exists in the schema', () => {
    const schema = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');
    for (const t of ['agency_assignments', 'employees', 'users', 'agencies', 'bookings', 'projects']) {
      expect(schema).toContain(`@@map("${t}")`);
    }
    for (const c of ['employee_id', 'agency_id', 'is_active', 'customer_name', 'booking_no', 'deal_name', 'sale_id', 'closer_id', 'project_name']) {
      expect(schema).toContain(`@map("${c}")`);
    }
    // CONTROL - not vacuous
    expect(schema).not.toContain('@map("unit_number_typo")');
  });
});

/**
 * Drive `performance()` with a fake database that answers each query as Postgres would for a
 * search on unit 1203: thirty deals in the report, one of them on that unit.
 */
function fakeDb() {
  const calls: Prisma.Sql[] = [];
  const db = {
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = Prisma.sql(strings, ...(values as never[]));
      calls.push(q);
      const searched = q.values.includes('%1203%');
      if (q.sql.includes('GROUP BY b.agency_id, a.name')) {
        return searched
          ? [{ agencyId: 'ag1', agencyName: 'Siam Homes', year: 2025, deals: 1n }]
          : [
              { agencyId: 'ag1', agencyName: 'Siam Homes', year: 2025, deals: 10n },
              { agencyId: 'ag2', agencyName: 'Bangkok Realty', year: 2025, deals: 20n },
            ];
      }
      if (q.sql.includes('"undated"')) return [{ undated: searched ? 0n : 3n, byProxy: 0n, future: 0n }];
      if (q.sql.includes('SELECT DISTINCT COALESCE')) return [{ name: 'Olympus' }, { name: 'Harmonia' }];
      if (q.sql.includes('"units"')) return searched ? [{ agencyId: 'ag1', deals: 1n, units: 1n }] : [{ agencyId: 'ag1', deals: 5n, units: 6n }];
      return [];
    },
    dealStage: { findMany: async () => [{ key: 'transferred' }] },
    agencyAssignment: {
      findMany: async () => [
        { agencyId: 'ag1', employee: { id: 'emp-anna', name: 'Anna' } },
        { agencyId: 'ag1', employee: { id: 'emp-bee', name: 'Bee' } },
      ],
    },
  };
  return { db, calls };
}

describe('performance() with a search', () => {
  it('the Grand Total is the total of the matching deals, not of the whole report', async () => {
    const { db } = fakeDb();
    const svc = new AgencyService(db as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    const all = await svc.performance(undefined, undefined, undefined);
    const hit = await svc.performance(undefined, undefined, '1203');
    // CONTROL - unsearched, the report has both agencies and 30 deals
    expect(all.grandTotal.total).toBe(30);
    expect(all.agencies).toHaveLength(2);
    // searched: one agency, one deal, and the totals say so
    expect(hit.agencies.map((a) => a.name)).toEqual(['Siam Homes']);
    expect(hit.grandTotal.total).toBe(1);
    expect(hit.soldTotal).toEqual({ deals: 1, units: 1 });
    expect(hit.undated).toBe(0);
    expect(hit.q).toBe('1203');
    expect(all.q).toBeNull();
  });

  it('the search goes into the table, the notes and the sold units - and NOT the project picker', async () => {
    const { db, calls } = fakeDb();
    const svc = new AgencyService(db as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    await svc.performance(undefined, undefined, 'anna 1203');
    const searched = calls.filter((c) => c.sql.includes('ILIKE'));
    expect(searched).toHaveLength(3);
    for (const c of searched) {
      // every query that tests a.name / p.name must join them, or Postgres refuses it
      expect(c.sql).toContain('LEFT JOIN agencies a ON a.id = b.agency_id');
      expect(c.sql).toContain('LEFT JOIN projects p ON p.id = b.project_id');
      expect(c.values).toEqual(expect.arrayContaining(['%anna%', '%1203%']));
    }
    const picker = calls.find((c) => c.sql.includes('SELECT DISTINCT COALESCE'));
    expect(picker?.sql).not.toContain('ILIKE');
  });

  it('NEGATIVE - without a search no query carries one', async () => {
    const { db, calls } = fakeDb();
    const svc = new AgencyService(db as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    await svc.performance(undefined, undefined, '   ');
    expect(calls.length).toBeGreaterThanOrEqual(4);
    expect(calls.filter((c) => c.sql.includes('ILIKE'))).toHaveLength(0);
  });

  it('each row carries its sellers with EMPLOYEE ids - what a task is assigned to', async () => {
    const { db } = fakeDb();
    const svc = new AgencyService(db as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    const r = await svc.performance(undefined, undefined, undefined);
    const siam = r.agencies.find((a) => a.agencyId === 'ag1');
    expect(siam?.sellers).toEqual(['Anna', 'Bee']);
    expect(siam?.sellerEmployees).toEqual([{ id: 'emp-anna', name: 'Anna' }, { id: 'emp-bee', name: 'Bee' }]);
    expect(r.agencies.find((a) => a.agencyId === 'ag2')?.sellerEmployees).toEqual([]);
  });
});

describe('the drill-down takes the same search', () => {
  it('performanceDeals() filters by it and joins agencies for it', async () => {
    const calls: Prisma.Sql[] = [];
    const db = {
      $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
        calls.push(Prisma.sql(strings, ...(values as never[])));
        return [];
      },
      dealStage: { findMany: async () => [] },
      user: { findMany: async () => [] },
    };
    const svc = new AgencyService(db as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    await svc.performanceDeals('ag1', undefined, undefined, '1203');
    expect(calls[0].sql).toContain('LEFT JOIN agencies a ON a.id = b.agency_id');
    expect(calls[0].sql).toContain('b.unit ILIKE');
    expect(calls[0].values).toContain('%1203%');
    // NEGATIVE
    await svc.performanceDeals('ag1', undefined, undefined, undefined);
    expect(calls[1].sql).not.toContain('ILIKE');
  });

  it('the controller passes ?q= to both routes', () => {
    const ctl = readFileSync(join(__dirname, '..', '..', 'src', 'agency', 'agency.controller.ts'), 'utf8');
    // `?sold=` joined the report route on 2026-12-03 (agency-performance-not-sold.spec.ts)
    expect(ctl).toMatch(/performance\(\s*@Query\('years'\) years\?: string,\s*@Query\('project'\) project\?: string,\s*@Query\('q'\) q\?: string,/);
    expect(ctl).toContain('this.service.performance(years, project, q, sold)');
    expect(ctl).toContain('this.service.performanceDeals(agencyId || null, years, project, q)');
  });
});
