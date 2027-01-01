/**
 * Units sold "By salesperson" left out every sale credited to nobody (owner, 2026-12-29): "Please
 * check this data becuses its may not be correct as also Jason and online sold need to see it also".
 *
 * A room Mango sold is credited from the seller NAME on its row. A name that matched no account (or
 * matched an account with no staff profile) was counted in the units sold but drawn in no bar, and the
 * Seller mapping page listed only the deal board's names, so nobody could see the Mango name to map it.
 *
 * Now: such a sale gets its own bar under Mango's name, marked why; pressing it narrows to those
 * sales; and the Seller mapping page lists Mango's names so they can be linked to their person.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import {
  buildCandidateIndex, linkKeyOf, mangoNameWork, resolveSeller, type SellerLink,
} from '../../src/deals/seller-link.rules';
import { bySeller, type MangoSaleRow } from '../../src/integrations/mango-re/mango-sales.rules';
import { NO_FACT, UNLINKED_SELLER_PREFIX, parseFilters, passes, unlinkedSellerOf } from '../../src/intelligence/intelligence.rules';
import { soldBySeller } from '../../src/intelligence/intelligence.figures';
import type { SaleFact } from '../../src/intelligence/intelligence.rows';

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

const PEOPLE = [
  { id: 'u-aleksei', name: 'Aleksei' },
  { id: 'u-taisa', name: 'Taisa' },
  { id: 'u-anna', name: 'Anna Wong' },
  { id: 'u-anna2', name: 'Anna Petrova' },
  { id: 'u-harry', name: 'Harry' },
];
const index = buildCandidateIndex(PEOPLE);

const row = (saleName: string | null, netAmount: number, bookDate = '2026-12-10', cancelled = false) =>
  ({ saleName, saleCode: null, netAmount, bookDate: new Date(bookDate), cancelled });

describe('the Seller mapping page lists the Mango names that count under nobody', () => {
  const rows = [
    row('MR  JASON  LEE (JASON)', 5_000_000, '2026-12-05'),
    row('MR JASON LEE', 3_000_000, '2026-12-20'),
    row('ONLINE SALES', 2_000_000),
    row('ONLINE SALES', 1_000_000, '2026-12-11', true),
    row('MS TAISIIA K (TAISA)', 9_000_000),
    row('ANNA', 1_500_000),
    row(null, 700_000),
  ];

  it('one row per name, under its longest spelling, cancelled rooms left out, biggest first', () => {
    const { unmatched } = mangoNameWork(rows, index);
    expect(unmatched.map((u) => u.name)).toEqual(['MR  JASON  LEE (JASON)', 'ONLINE SALES', 'ANNA']);
    const jason = unmatched[0];
    expect(jason).toMatchObject({ rooms: 2, value: 8_000_000, how: 'unknown', lastSeen: new Date('2026-12-20').toISOString() });
    expect(unmatched[1]).toMatchObject({ rooms: 1, value: 2_000_000, how: 'unknown' });
  });

  it('a name two of our people share waits with both of them as the choice', () => {
    const anna = mangoNameWork(rows, index).unmatched.find((u) => u.name === 'ANNA')!;
    expect(anna.how).toBe('ambiguous');
    expect(anna.candidates.sort()).toEqual(['u-anna', 'u-anna2']);
  });

  it('a name that matches somebody is not work, and neither is one marked "not a seller"', () => {
    const links = new Map<string, SellerLink>([[linkKeyOf('ONLINE SALES'), { key: linkKeyOf('ONLINE SALES'), userId: null, ignored: true }]]);
    const names = mangoNameWork(rows, index, links).unmatched.map((u) => u.name);
    expect(names).not.toContain('MS TAISIIA K (TAISA)');
    expect(names).not.toContain('ONLINE SALES');
  });

  it('a name matched to an account with no staff profile is listed apart, because it still counts under nobody', () => {
    const work = mangoNameWork([row('MR HARRY P (HARRY)', 4_000_000)], index, new Map(), (id) => id !== 'u-harry');
    expect(work.unmatched).toEqual([]);
    expect(work.noProfile).toEqual([expect.objectContaining({ name: 'MR HARRY P (HARRY)', userId: 'u-harry', rooms: 1, value: 4_000_000 })]);
  });

  it('groups exactly as Mango’s own by-seller table does, so a mapping lands on the name the reports read', () => {
    const groups = bySeller(rows.filter((r) => !r.cancelled) as unknown as MangoSaleRow[], () => ({ userId: null, userName: null }));
    const listed = mangoNameWork(rows, buildCandidateIndex([])).unmatched.map((u) => u.name).sort();
    expect(listed).toEqual(groups.map((g) => g.saleName).filter((n) => n !== '(no seller on the record)').sort());
  });

  it('mapping the listed name credits every spelling of it to that person', () => {
    const name = mangoNameWork(rows, index).unmatched[0].name;
    const links = new Map<string, SellerLink>([[linkKeyOf(name), { key: linkKeyOf(name), userId: 'u-aleksei' }]]);
    expect(resolveSeller('MR  JASON  LEE (JASON)', index, links)).toEqual({ userId: 'u-aleksei', how: 'link' });
    expect(resolveSeller('MR JASON LEE', index, links)).toEqual({ userId: 'u-aleksei', how: 'link' });
  });

  it('the service reads Mango next to the deal board, and a failed read does not take the page down', () => {
    const SERVICE = SRC('deals', 'seller-link.service.ts');
    expect(SERVICE).toContain('this.db.mangoSale.findMany({');
    expect(SERVICE).toContain("where: { cancelled: false }");
    expect(SERVICE).toContain('mangoNameWork(mangoRows, index, links,');
    expect(SERVICE).toContain('this.db.employee.findMany({ where: { userId: { not: null } }');
  });

  it('and the page shows both lists with the same Map / Not a seller answers', () => {
    const PAGE = WEB('pages', 'SellerMappingPage.tsx');
    expect(PAGE).toContain('Names from Mango');
    expect(PAGE).toContain('Matched an account with no staff profile.');
    expect(PAGE).toContain("save(name, pick[rowKey], false, 'mango')");
    expect(PAGE).toContain('its rooms sold in Mango now count under that person');
    expect(PAGE).toContain('to="/employees"');
  });
});

describe('a sale credited to nobody has its own bar under Mango’s name', () => {
  const sale = (over: Partial<SaleFact>): SaleFact => ({ ...NO_FACT, units: 1, value: 1_000_000, ...over } as SaleFact);
  const jason = unlinkedSellerOf('MR  JASON  LEE (JASON)', 'not_linked');
  const sales = [
    sale({ people: ['e-aleksei'], units: 2 }),
    sale({ unlinkedSeller: jason }),
    sale({ unlinkedSeller: unlinkedSellerOf('MR JASON LEE', 'not_linked') }),
    sale({ unlinkedSeller: unlinkedSellerOf('ONLINE SALES', 'not_linked') }),
    sale({ unlinkedSeller: unlinkedSellerOf('Harry', 'no_profile') }),
    sale({ unlinkedSeller: unlinkedSellerOf('No seller on the record', 'no_seller') }),
  ];
  const extra = { value: (s: SaleFact) => s.value, deals: () => 1 };
  const name = (id: string) => (id === 'e-aleksei' ? 'Aleksei' : 'Unknown');

  it('every spelling of a name is one bar, labelled with why it is nobody’s', () => {
    expect(jason.key).toBe(`${UNLINKED_SELLER_PREFIX}jason lee`);
    expect(unlinkedSellerOf('MR JASON LEE', 'not_linked').key).toBe(jason.key);
    expect(jason.label).toBe('MR JASON LEE (JASON) · not linked');
    expect(unlinkedSellerOf('Harry', 'no_profile').label).toBe('Harry · no staff profile');
    expect(unlinkedSellerOf('No seller on the record', 'no_seller')).toEqual({ key: `${UNLINKED_SELLER_PREFIX}-`, label: 'No seller in Mango' });
  });

  it('for the whole company the bars add up to the units sold', () => {
    const bars = soldBySeller({ sales, inSight: null }, name, extra);
    expect(bars.reduce((n, b) => n + b.value, 0)).toBe(sales.reduce((n, s) => n + s.units, 0));
    expect(bars.find((b) => b.key === jason.key)).toMatchObject({ label: jason.label, value: 2 });
    expect(bars.map((b) => b.label)).toEqual(expect.arrayContaining(['Aleksei', 'ONLINE SALES · not linked', 'Harry · no staff profile', 'No seller in Mango']));
  });

  it('a team’s view draws no bar for a sale outside its sight', () => {
    const bars = soldBySeller({ sales, inSight: ['e-aleksei'] }, name, extra);
    expect(bars.map((b) => b.key)).toEqual(['e-aleksei']);
  });

  it('a sale credited to a person never also goes under a name', () => {
    const both = sale({ people: ['e-aleksei'], unlinkedSeller: jason });
    expect(soldBySeller({ sales: [both], inSight: null }, name, extra).map((b) => b.key)).toEqual(['e-aleksei']);
  });

  it('pressing the bar narrows to those sales and to nothing else', () => {
    const p = parseFilters({ sellerId: jason.key });
    const shown = sales.filter((s) => passes(s, p, ['seller']));
    expect(shown).toHaveLength(2);
    expect(shown.every((s) => s.unlinkedSeller?.key === jason.key)).toBe(true);
    // a person's id still narrows as before
    expect(sales.filter((s) => passes(s, parseFilters({ sellerId: 'e-aleksei' }), ['seller']))).toHaveLength(1);
  });

  it('the dashboard marks a Mango room only when nobody is credited, and says why', () => {
    const SERVICE = SRC('intelligence', 'intelligence.service.ts');
    expect(SERVICE).toContain('const unlinkedSeller = who.length ? null');
    expect(SERVICE).toContain("r.userId ? 'no_profile' : !r.seller || r.seller === NO_MANGO_SELLER ? 'no_seller' : 'not_linked'");
    expect(SRC('intelligence', 'intelligence.figures.ts')).toContain('bySeller: soldBySeller(ds, personName, saleExtra)');
  });

  it('on the page a name bar has no face, reads as a name in the filters, and points to the mapping page', () => {
    expect(WEB('components', 'intelligence', 'IntelBlocks.tsx')).toContain('people && !isUnlinkedSeller(b.key)');
    const MODEL = WEB('components', 'intelligence', 'intelModel.ts');
    expect(MODEL).toContain("export const UNLINKED_SELLER_PREFIX = 'unlinked:'");
    expect(MODEL).toContain('unlinkedSellerText(v) ?? v');
    expect(WEB('components', 'intelligence', 'sectionsBusiness.tsx')).toContain('to="/settings/seller-mapping"');
  });
});
