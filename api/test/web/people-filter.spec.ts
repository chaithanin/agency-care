import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ALL_PEOPLE, nextPick, peopleMatching, pickLabel } from '../../../web/src/utils/peopleFilter';

/**
 * Activity Calendar → the Sales filter (owner, 2026-12-15, with a screenshot of the Overview's filters:
 * "here please add search box to search per seller, and also add 'all sales' so if we click all sales
 * it will search by all our sellers").
 *
 * The filter was a plain list of names: no way to type a name, and once a seller was picked the only
 * way back to everyone was to untick each one or press Clear, which also cleared the days, the
 * category and the status. It now has a search box at the top of its list and an "All Sales" line.
 */

const PEOPLE = [
  { id: 'u1', name: 'Taisa' },
  { id: 'u2', name: 'CHUTIMA SOMBOON' },
  { id: 'u3', name: 'Aleksei' },
  { id: 'u4', name: 'Harry' },
];

describe('the search box narrows the names shown', () => {
  it('shows everyone with nothing typed', () => {
    expect(peopleMatching(PEOPLE, '')).toEqual(PEOPLE);
    expect(peopleMatching(PEOPLE, '   ')).toEqual(PEOPLE);
  });

  it('finds part of a name, whatever its case', () => {
    expect(peopleMatching(PEOPLE, 'tai').map((p) => p.name)).toEqual(['Taisa']);
    expect(peopleMatching(PEOPLE, 'HAR').map((p) => p.name)).toEqual(['Harry']);
  });

  it('needs every word, in any order, like every other search box', () => {
    expect(peopleMatching(PEOPLE, 'somboon chu').map((p) => p.id)).toEqual(['u2']);
    expect(peopleMatching(PEOPLE, 'chu harry')).toEqual([]);
  });

  it('keeps the order it was given', () => {
    expect(peopleMatching(PEOPLE, 'a').map((p) => p.id)).toEqual(['u1', 'u2', 'u3', 'u4']);
  });
});

describe('"All Sales" is one click back to everyone', () => {
  it('a pick is the ids picked', () => {
    expect(nextPick(['u1', 'u3'])).toEqual(['u1', 'u3']);
  });

  it('picking All empties the pick, whatever was picked before', () => {
    expect(nextPick(['u1', 'u3', ALL_PEOPLE])).toEqual([]);
    expect(nextPick([ALL_PEOPLE])).toEqual([]);
  });

  it('reads the comma form a browser may hand back', () => {
    expect(nextPick('u1,u2')).toEqual(['u1', 'u2']);
    expect(nextPick('')).toEqual([]);
  });

  it('All is never sent on as an id', () => {
    for (const raw of [[ALL_PEOPLE], ['u1', ALL_PEOPLE], `u2,${ALL_PEOPLE}`]) {
      expect(nextPick(raw)).not.toContain(ALL_PEOPLE);
    }
  });
});

describe('what the closed filter reads', () => {
  it('nobody picked reads as All', () => {
    expect(pickLabel([], PEOPLE, 'All Sales', 'seller')).toBe('All Sales');
  });

  it('one person reads as their name, or "1 seller" when the name is unknown', () => {
    expect(pickLabel(['u4'], PEOPLE, 'All Sales', 'seller')).toBe('Harry');
    expect(pickLabel(['gone'], PEOPLE, 'All Sales', 'seller')).toBe('1 seller');
  });

  it('several read as a count', () => {
    expect(pickLabel(['u1', 'u2', 'u3'], PEOPLE, 'All Sales', 'seller')).toBe('3 sellers');
    expect(pickLabel(['u1', 'u2'], PEOPLE, 'All Closers', 'closer')).toBe('2 closers');
  });
});

describe('the Activity Calendar uses it', () => {
  const page = readFileSync(join(__dirname, '../../../web/src/pages/AppointmentPage.tsx'), 'utf8');
  const box = readFileSync(join(__dirname, '../../../web/src/components/PeopleFilterSelect.tsx'), 'utf8');

  it('for both Sales filters (Overview and Calendar) and the Overview Closer filter', () => {
    expect(page.match(/<PeopleFilterSelect label="Sales" allLabel="All Sales" noun="seller" people=\{sellerOpts\} known=\{userOpts\}/g)).toHaveLength(2);
    expect(page).toContain('value={ovSellers} onChange={setOvSellers}');
    expect(page).toContain('value={filterSellers} onChange={setFilterSellers}');
    expect(page).toContain('<PeopleFilterSelect label="Closer" allLabel="All Closers" noun="closer" people={userOpts}');
  });

  it('no plain list of sellers without a search box is left on the page', () => {
    expect(page).not.toMatch(/sellerOpts\.map\(/);
    expect(page).not.toContain("return 'All Sales'");
  });

  it('the list has the search box at the top and the All line, and the box keeps its keys', () => {
    expect(box).toMatch(/<ListSubheader[\s\S]*<TextField[\s\S]*placeholder=\{`Search \$\{noun\}s`\}/);
    expect(box).toContain('<MenuItem value={ALL_PEOPLE} dense>');
    expect(box).toContain("onKeyDown={(e) => { if (e.key !== 'Escape') e.stopPropagation(); }}");
    expect(box).toContain('MenuProps={{ autoFocus: false');
  });
});
