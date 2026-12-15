import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Prisma } from '@prisma/client';
import { AgencySalesService } from '../../src/agency-sales/agency-sales.service';
import { linkerFor } from '../../src/agency-sales/agency-sales.rules';
import { salesFound, searchWords } from '../../src/agency-sales/agency-sales-search.rules';

/**
 * Agency Sales search (owner, 15 Dec #42): "search by seller or agency", and the tiles should follow
 * the search. The page used to filter its agency lines by name and code only, and the tiles kept
 * counting every agency. The search is now the server's and narrows the bookings themselves.
 */

const sale = (id: string, over: Record<string, unknown> = {}) => ({
  id, importId: 'i1', rowNo: 1, project: 'Love It', building: 'A', unit: id, units: 1,
  agentCode: 'AG1', agentName: 'At Home Real Estate (Agency)', customerName: `Buyer ${id}`, customerType: 'foreign', unitStatus: 'Down',
  bookDate: new Date('2026-05-04T00:00:00Z'), contractDate: null, transferDate: null, price: new Prisma.Decimal(1_000_000),
  saleStaff: 'MRS ANNA (ANNA)', paidAmount: null, cancelStatus: null, originalUnit: null, ...over,
});

const SALES = [
  sale('s1'),                                                                          // At Home, by Anna
  sale('s2', { saleStaff: 'MR BEN (BEN)', units: 2, price: new Prisma.Decimal(3_000_000) }), // At Home, by Ben
  sale('s3', { agentCode: 'AG2', agentName: 'Blue Sea Property (Agency)', saleStaff: 'MR BEN (BEN)' }),
  sale('s4', { agentCode: 'AG3', agentName: 'Unknown Homes (Agency)', saleStaff: 'MRS ANNA (ANNA)' }), // not in register
  sale('s5', { agentCode: null, agentName: null, saleStaff: 'MS CHAI (CHAI)' }),          // no agent
];
const REGISTER = [
  { id: 'ag-home', code: 'AC0001', name: 'At Home Real Estate' },
  { id: 'ag-blue', code: 'AC0002', name: 'Blue Sea Property' },
];
const ASSIGNED = [
  { agencyId: 'ag-blue', isActive: true, employee: { name: 'Naam Seller' } },
  { agencyId: 'ag-home', isActive: false, employee: { name: 'Former Seller' } }, // no longer assigned
];

function prisma() {
  const p: any = {
    agencySaleImport: { findMany: jest.fn(async () => [{ id: 'i1', project: 'Love It', createdAt: new Date(), rowCount: 5, units: 6 }]) },
    agencySale: { findMany: jest.fn(async () => SALES) },
    agency: { findMany: jest.fn(async () => REGISTER) },
    agencySaleLink: { findMany: jest.fn(async () => []) },
    agencyAssignment: {
      findMany: jest.fn(async ({ where }: any) => ASSIGNED.filter((a) => where.agencyId.in.includes(a.agencyId) && a.isActive === where.isActive)),
    },
    $queryRaw: jest.fn(async () => [{ y: 2026 }]),
  };
  return p;
}
const summary = (q?: string) => new AgencySalesService(prisma()).summary({ q });

describe('the search finds bookings by agency or by seller', () => {
  it.each([
    ['the Mango agent name', 'at home', ['s1', 's2']],
    ['the Mango agent code', 'ag2', ['s3']],
    ['the linked register agency code', 'AC0002', ['s3']],
    ["Mango's sales staff on the booking", 'ben', ['s2', 's3']],
    ['a seller assigned to the linked agency', 'naam', ['s3']],
    ['every word, in any field', 'anna home', ['s1', 's4']],
    ['a booking with no agent, by its staff', 'chai', ['s5']],
  ])('%s', async (_what, q, ids) => {
    const rows = await new AgencySalesService(prisma()).rows(undefined, { q });
    expect(rows.map((r) => r.id).sort()).toEqual(ids);
  });

  it('a seller no longer assigned does not find the agency', async () => {
    expect(await new AgencySalesService(prisma()).rows(undefined, { q: 'former' })).toEqual([]);
  });

  it('no search is every booking, and nothing extra is read', async () => {
    const p = prisma();
    const rows = await new AgencySalesService(p).rows(undefined, { q: '  ' });
    expect(rows).toHaveLength(5);
    expect(p.agencyAssignment.findMany).not.toHaveBeenCalled();
  });
});

describe('the tiles follow the search', () => {
  it('totals count only the bookings found', async () => {
    const all = await summary();
    expect(all.totals).toMatchObject({ agencies: 3, units: 6, bookings: 5, value: 7_000_000 });
    expect(all.search).toBeNull();

    const ben = await summary('ben');
    expect(ben.totals).toMatchObject({ agencies: 2, units: 3, bookings: 2, value: 4_000_000 });
    expect(ben.lines.map((l) => [l.agentCode, l.bookings])).toEqual([['AG1', 1], ['AG2', 1]]);
    expect(ben.search).toMatchObject({ q: 'ben', of: 5, basis: expect.stringContaining('seller') });
  });

  it('a line opened under a search shows the bookings the line counts', async () => {
    const svc = new AgencySalesService(prisma());
    const ben = await svc.summary({ q: 'ben' });
    const line = ben.lines.find((l) => l.agentCode === 'AG1')!;
    const p = prisma();
    p.agencySale.findMany = jest.fn(async () => SALES.filter((s) => s.agentCode === 'AG1'));
    const rows = await new AgencySalesService(p).rows('AG1', { q: 'ben' });
    expect(rows).toHaveLength(line.bookings);
    expect(rows.map((r) => r.id)).toEqual(['s2']);
  });

  it('the agency page\'s own Mango figures (no search) are unchanged', async () => {
    const all = await summary();
    expect(all.lines.find((l) => l.agentCode === 'AG1')).toMatchObject({ bookings: 2, units: 3 });
  });
});

describe('the rule', () => {
  it('words are split and lower-cased; blank is no search', () => {
    expect(searchWords('  Anna   HOME ')).toEqual(['anna', 'home']);
    expect(searchWords(undefined)).toEqual([]);
  });

  it('a booking is matched against the agency its line names', () => {
    const link = linkerFor(REGISTER);
    const rows = [
      { agentCode: 'AG1', agentName: 'Old Name (Agency)', bookDate: '2026-01-01', saleStaff: null },
      { agentCode: 'AG1', agentName: 'At Home Real Estate (Agency)', bookDate: '2026-05-01', saleStaff: null },
    ];
    // the line is named by its latest booking and linked to AC0001, so both bookings carry that code
    expect(salesFound(rows, 'ac0001', link, new Map())).toHaveLength(2);
  });
});

describe('the page', () => {
  const page = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'AgencySalesPage.tsx'), 'utf8');

  it('asks the server, and no longer filters lines itself', () => {
    expect(page).toContain("if (query) p.set('q', query);");
    expect(page).toContain('const lines = data?.lines ?? [];');
    expect(page).not.toContain('The figures above cover all of them');
    expect(page).toContain('placeholder="Search agency or seller"');
  });

  it('a tile no longer clears the search', () => {
    expect(page).toContain("const showTable = () => { tableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };");
    expect(page).not.toMatch(/showTable = \(\) => \{ setQ\(''\)/);
  });
});
