import {
  MenuGroup, searchFlatMenu, searchMenu, searchWords,
} from '../../../web/src/utils/menuSearch';

/**
 * The sidebar is eleven collapsed groups deep, so a page somebody opens twice a month is a page
 * they hunt for. The search box under the logo filters every group at once.
 */
const GROUPS: MenuGroup[] = [
  { key: 'overview', label: 'Overview', items: [
    { to: '/home', label: 'Home' },
    { to: '/dashboard', label: 'Dashboard' },
  ] },
  { key: 'sales', label: 'Sales', items: [
    { to: '/customers', label: 'Lead Registration' },
    { to: '/deals', label: 'Leads' },
    { to: '/holdings', label: 'Holding Unit Information' },
  ] },
  { key: 'agencies', label: 'Agency', items: [
    { to: '/agencies', label: 'Agencies' },
    { to: '/agency-matrix', label: 'Agency Matrix' },
  ] },
];

describe('the words of a query', () => {
  it('splits on any run of spaces', () => {
    expect(searchWords('  holding   unit ')).toEqual(['holding', 'unit']);
  });

  it('treats an empty or all-space query as no query', () => {
    expect(searchWords('')).toEqual([]);
    expect(searchWords('    ')).toEqual([]);
  });
});

describe('searching the menu', () => {
  it('returns nothing at all until something is typed', () => {
    // no query is not the same as nothing matched - the caller shows the real menu
    expect(searchMenu(GROUPS, '')).toEqual([]);
    expect(searchMenu(GROUPS, '   ')).toEqual([]);
  });

  it('finds an entry buried in a collapsed group', () => {
    const hits = searchMenu(GROUPS, 'holding');
    expect(hits).toHaveLength(1);
    expect(hits[0].item.to).toBe('/holdings');
  });

  it('says which group the hit lives in, so next time they know where to look', () => {
    expect(searchMenu(GROUPS, 'holding')[0]).toMatchObject({
      groupKey: 'sales', groupLabel: 'Sales',
    });
  });

  it('ignores case', () => {
    expect(searchMenu(GROUPS, 'HOLDING UNIT')).toHaveLength(1);
  });

  it('needs every word, in any order', () => {
    expect(searchMenu(GROUPS, 'unit holding')).toHaveLength(1);
    expect(searchMenu(GROUPS, 'holding matrix')).toEqual([]);
  });

  it('matches the path as well as the label', () => {
    // somebody who knows the address types it
    const hits = searchMenu(GROUPS, '/agency-matrix');
    expect(hits).toHaveLength(1);
    expect(hits[0].item.label).toBe('Agency Matrix');
  });

  it('matches the group name, so "sales" shows everything under Sales', () => {
    expect(searchMenu(GROUPS, 'sales').map((h) => h.item.to))
      .toEqual(['/customers', '/deals', '/holdings']);
  });

  it('keeps menu order rather than reshuffling as the query grows', () => {
    expect(searchMenu(GROUPS, 'a').map((h) => h.item.to))
      .toEqual(['/dashboard', '/customers', '/deals', '/holdings', '/agencies', '/agency-matrix']);
  });

  it('shows a path that appears in two groups only once', () => {
    const dup: MenuGroup[] = [
      { key: 'a', label: 'A', items: [{ to: '/same', label: 'Same Page' }] },
      { key: 'b', label: 'B', items: [{ to: '/same', label: 'Same Page' }] },
    ];
    const hits = searchMenu(dup, 'same');
    expect(hits).toHaveLength(1);
    expect(hits[0].groupKey).toBe('a');
  });

  it('returns an empty list when nothing matches, which the caller shows as a message', () => {
    expect(searchMenu(GROUPS, 'zzzz')).toEqual([]);
  });

  it('survives a group with no items', () => {
    expect(searchMenu([{ key: 'x', label: 'X', items: [] }], 'anything')).toEqual([]);
  });
});

describe('the flat menu a salesperson sees', () => {
  it('searches it the same way, with no group label to show', () => {
    const hits = searchFlatMenu([{ to: '/visits', label: 'Visits' }, { to: '/tasks', label: 'Tasks' }], 'task');
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ groupLabel: '', item: { to: '/tasks' } });
  });

  it('is empty with no query', () => {
    expect(searchFlatMenu([{ to: '/visits', label: 'Visits' }], '')).toEqual([]);
  });
});
