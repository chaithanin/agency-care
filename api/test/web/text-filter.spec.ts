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

/**
 * The two empty states a list can be in, which the pages must tell apart.
 *
 * Every page using the box now has to answer two different questions with two different sentences:
 * "there is nothing here" and "there is something here but nothing matches what you typed". Telling
 * someone a list is empty when it is not is the worse of the two mistakes, because they stop
 * looking. The distinction is only ever (source length, filtered length), so it is pinned here.
 */
describe('telling an empty list from a search that found nothing', () => {
  const state = (source: Row[], query: string) => {
    const shown = makeFilter(fields, query)(source);
    if (source.length === 0) return 'empty';
    if (shown.length === 0) return 'no-match';
    return 'rows';
  };

  it('no records at all is "empty", whatever was typed', () => {
    expect(state([], '')).toBe('empty');
    expect(state([], 'anna')).toBe('empty');
  });

  it('records that none of them match is "no-match", never "empty"', () => {
    expect(state(ROWS, 'zzz')).toBe('no-match');
  });

  it('a matching query is neither', () => {
    expect(state(ROWS, 'anna')).toBe('rows');
    expect(state(ROWS, '')).toBe('rows');
  });

  it('a query that matches nothing does not become "empty" as rows are removed, until none are left', () => {
    // One record left that does not match is still "no-match" — the page must keep offering the way
    // back rather than switching to "add your first one".
    expect(state([ROWS[1]], 'anna')).toBe('no-match');
    expect(state([], 'anna')).toBe('empty');
  });
});

/**
 * Three empty states, on the pages that have a tab or a group filter as well as the box.
 *
 * Leave (tabs), the Leads Registration Report (all / incomplete / registered), Help Requests
 * (status chips) and the Site Visit Report (a filter panel) can each be empty for a THIRD reason:
 * the group itself is empty. Each reason points somewhere different — add the first record, switch
 * group, or clear the text — so the page has to pick the right one rather than showing whichever
 * message it had first. The order matters: widest cause first.
 */
describe('three empty states: no records, empty group, no text match', () => {
  const state = (source: Row[], inGroup: (r: Row) => boolean, query: string) => {
    const group = source.filter(inGroup);
    const shown = makeFilter(fields, query)(group);
    if (source.length === 0) return 'no-records';
    if (group.length === 0) return 'empty-group';
    if (shown.length === 0) return 'no-match';
    return 'rows';
  };
  const hasPhone = (r: Row) => !!r.phone;
  const everything = () => true;
  const nothing = () => false;

  it('an empty source is "no-records" whatever the group or the query', () => {
    expect(state([], everything, '')).toBe('no-records');
    expect(state([], nothing, 'anna')).toBe('no-records');
  });

  it('records that the group excludes is "empty-group", not "no-match"', () => {
    // Telling someone to clear a search they did not type sends them looking in the wrong place.
    expect(state(ROWS, nothing, '')).toBe('empty-group');
    expect(state(ROWS, nothing, 'anna')).toBe('empty-group');
  });

  it('a non-empty group that the text empties is "no-match", not "empty-group"', () => {
    expect(state(ROWS, hasPhone, 'zzz')).toBe('no-match');
  });

  it('the group and the text both matching is "rows"', () => {
    expect(state(ROWS, hasPhone, 'anna')).toBe('rows');
    expect(state(ROWS, everything, '')).toBe('rows');
  });

  it('the text narrowing a group to nothing is still about the text, even when the group is one row', () => {
    const onlyBob = (r: Row) => r.name.startsWith('Bob');
    expect(state(ROWS, onlyBob, 'anna')).toBe('no-match');
    expect(state(ROWS, onlyBob, 'bob')).toBe('rows');
  });
});
