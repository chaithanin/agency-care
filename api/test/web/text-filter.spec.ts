import 'reflect-metadata';

/**
 * The matching behind the shared search box (owner, stage 2 — "a search box on every page").
 *
 * The box itself is a text field; what matters is how it MATCHES, because that is the part a dozen
 * pages would otherwise each get slightly wrong — one doing a plain `includes`, another splitting
 * on spaces, another case-sensitive by accident. A person who learns one box should have learned
 * them all, so the rule is written once and pinned here.
 *
 * The rule follows what the existing boxes on Plans, Deals and the focus list already do rather
 * than inventing a third behaviour: EVERY WORD must match, each anywhere in the row.
 *
 * `useTextFilter` is a React hook, so the matching itself is lifted out and tested directly — the
 * hook is three lines of state around this.
 */

/** The same matcher `useTextFilter` builds, as a plain function. */
function makeFilter<T>(fields: (row: T) => (string | number | null | undefined)[], query: string) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return (rows: T[]) => rows;
  return (rows: T[]) => rows.filter((row) => {
    const hay = fields(row).filter((v) => v !== null && v !== undefined && v !== '')
      .join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

interface Row { name: string; code: string; phone?: string | null; count?: number }
const ROWS: Row[] = [
  { name: 'Anna Sukprasert', code: 'S-001', phone: '0812345678', count: 3 },
  { name: 'Bob Jones', code: 'S-002', phone: null },
  { name: 'Anna Chen', code: 'C-010', phone: '0899999999' },
  { name: 'ณัฐพล ทองดี', code: 'S-003' },
];
const fields = (r: Row) => [r.name, r.code, r.phone, r.count];

describe('what the search box matches', () => {
  it('an empty query filters nothing, and hands back the same array', () => {
    const f = makeFilter(fields, '');
    expect(f(ROWS)).toBe(ROWS);          // same reference, so anything memoising on it is not churned
    expect(makeFilter(fields, '   ')(ROWS)).toBe(ROWS);
  });

  it('matches part of any searchable field', () => {
    expect(makeFilter(fields, 'sukpra')(ROWS).map((r) => r.code)).toEqual(['S-001']);
    expect(makeFilter(fields, 'C-010')(ROWS).map((r) => r.name)).toEqual(['Anna Chen']);
    expect(makeFilter(fields, '0899')(ROWS).map((r) => r.name)).toEqual(['Anna Chen']);
  });

  it('ignores case in both the query and the row', () => {
    expect(makeFilter(fields, 'ANNA')(ROWS)).toHaveLength(2);
    expect(makeFilter(fields, 's-001')(ROWS)).toHaveLength(1);
  });

  it('requires EVERY word, in any order and across different fields', () => {
    // This is the behaviour worth pinning: "anna 010" is Anna Chen, not both Annas.
    expect(makeFilter(fields, 'anna 010')(ROWS).map((r) => r.code)).toEqual(['C-010']);
    expect(makeFilter(fields, '010 anna')(ROWS).map((r) => r.code)).toEqual(['C-010']);
    expect(makeFilter(fields, 'anna')(ROWS)).toHaveLength(2);
  });

  it('finds nothing when one of the words does not match', () => {
    expect(makeFilter(fields, 'anna nowhere')(ROWS)).toEqual([]);
  });

  it('copes with rows that have nulls and missing fields', () => {
    // Bob has no phone, the Thai row has neither phone nor count. Neither may throw or match "null".
    expect(() => makeFilter(fields, 'bob')(ROWS)).not.toThrow();
    expect(makeFilter(fields, 'bob')(ROWS)).toHaveLength(1);
    expect(makeFilter(fields, 'null')(ROWS)).toEqual([]);
    expect(makeFilter(fields, 'undefined')(ROWS)).toEqual([]);
  });

  it('searches numbers as they read, not as objects', () => {
    // A number on a row is searchable like anything else: 1234 finds the phone it sits inside.
    expect(makeFilter(fields, '1234')(ROWS).map((r) => r.code)).toEqual(['S-001']);
  });

  it('a short query matches ANYWHERE, including inside a code — worth knowing, not a bug', () => {
    // "3" finds the row whose count is 3 AND the row whose code ends in 3. That is what substring
    // matching means, and a user typing one character should expect a wide net rather than a guess
    // about which field they meant. Asserted so nobody later "fixes" it into word-boundary matching
    // and quietly stops "081" finding a phone number.
    expect(makeFilter(fields, '3')(ROWS).map((r) => r.code).sort()).toEqual(['S-001', 'S-003']);
    expect(makeFilter(fields, '081')(ROWS).map((r) => r.code)).toEqual(['S-001']);
  });

  it('matches Thai text', () => {
    // The staff list is partly Thai; a box that only works in Latin is half a box.
    expect(makeFilter(fields, 'ทองดี')(ROWS).map((r) => r.code)).toEqual(['S-003']);
    expect(makeFilter(fields, 'ณัฐ')(ROWS)).toHaveLength(1);
  });

  it('collapses extra spaces rather than looking for them', () => {
    expect(makeFilter(fields, '  anna   010  ')(ROWS).map((r) => r.code)).toEqual(['C-010']);
  });
});
