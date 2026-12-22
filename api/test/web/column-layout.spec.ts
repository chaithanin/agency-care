import {
  adoptOldSettings, columnIds, createColumnStore, headingId, matchEntry, mergeEntry, moveColumn,
  orderColumns, pageKey, planRow,
} from '../../../web/src/utils/columnLayout';

const memory = (start: Record<string, string> = {}) => {
  const m = new Map(Object.entries(start));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, v); },
    removeItem: (k: string) => { m.delete(k); },
    keys: () => [...m.keys()],
  };
};

/** Draw a row of single cells the way the table does, to read the result as words. */
const draw = (cells: string[], order: number[]) => planRow(cells.map(() => 1), order, cells.length)
  .map((s) => (s.cell === null ? '' : cells[s.cell]));

describe('which page and which column', () => {
  it('one agency page is the same page as another', () => {
    expect(pageKey('/agencies/3f2a9c1e-1b2c-4d5e-8f90-123456789abc')).toBe('/agencies/:id');
    expect(pageKey('/agencies/cm4x8k2p90001abcd')).toBe('/agencies/:id');
    expect(pageKey('/reports/2026/')).toBe('/reports/:id');
    expect(pageKey('/agency-care/discount-requests')).toBe('/agency-care/discount-requests');
    expect(pageKey('/')).toBe('/');
  });

  it('a count in the heading is not part of its name, a year is', () => {
    expect(headingId('  Agencies (12) ')).toBe('agencies');
    expect(headingId('Agency (3 of 40)')).toBe('agency');
    expect(headingId('Sold 2026')).toBe('sold 2026');
    expect(headingId('Price (THB)')).toBe('price (thb)');
  });

  it('two headings with the same words stay two columns, and one with no words goes by its place', () => {
    expect(columnIds([{ text: 'Total', key: '.0' }, { text: '', key: '.1' }, { text: 'Total', key: '.2' }]))
      .toEqual(['total', '~.1', 'total#2']);
  });
});

describe('the order', () => {
  const ids = ['no.', 'code', 'name', 'status', 'phone'];

  it('is the page\'s own until somebody changes it', () => {
    expect(orderColumns(ids, [])).toEqual(ids);
  });

  it('puts a dragged column before or after the one it is dropped on', () => {
    expect(moveColumn(ids, 'status', 'code', 'before')).toEqual(['no.', 'status', 'code', 'name', 'phone']);
    expect(moveColumn(ids, 'code', 'phone', 'after')).toEqual(['no.', 'name', 'status', 'phone', 'code']);
    expect(moveColumn(ids, 'code', 'code', 'after')).toBe(ids);
    expect(moveColumn(ids, 'gone', 'code', 'after')).toBe(ids);
  });

  it('places a column added later after the one it follows on the page', () => {
    expect(orderColumns(['a', 'b', 'new', 'c'], ['c', 'b', 'a'])).toEqual(['c', 'b', 'new', 'a']);
    expect(orderColumns(['new', 'a', 'b'], ['b', 'a'])).toEqual(['new', 'b', 'a']);
  });

  it('and keeps a column last when it is last on the page, wherever its neighbour went', () => {
    expect(orderColumns(['a', 'b', 'c', 'menu'], ['c', 'a', 'b'])).toEqual(['c', 'a', 'b', 'menu']);
    expect(orderColumns(['a', 'b', 'c', 'menu'], [])).toEqual(['a', 'b', 'c', 'menu']);
  });

  it('leaves columns pinned to the edge where they are', () => {
    expect(orderColumns(['tick', 'a', 'b', 'buttons'], ['b', 'buttons', 'a', 'tick'], 1, 1)).toEqual(['tick', 'b', 'a', 'buttons']);
  });
});

describe('a row', () => {
  const cells = ['1', 'AG-1', 'Sample', 'Active', '02'];

  it('follows the headings, and a hidden column is left out', () => {
    expect(draw(cells, [0, 3, 1, 2, 4])).toEqual(['1', 'Active', 'AG-1', 'Sample', '02']);
    expect(draw(cells, [0, 2, 3])).toEqual(['1', 'Sample', 'Active']);
  });

  it('"nothing here" covers the columns that are left', () => {
    expect(planRow([5], [0, 2, 3], 5)).toEqual([{ cell: 0, span: 3 }]);
    expect(planRow([9], [0, 2, 3], 5)).toEqual([{ cell: 0, span: 3 }]);
  });

  it('a total keeps its words once and every figure stays under its heading', () => {
    // Total over columns 0-2, then the figures of columns 3 and 4
    expect(planRow([3, 1, 1], [0, 1, 2, 3, 4], 5)).toEqual([{ cell: 0, span: 3 }, { cell: 1, span: 1 }, { cell: 2, span: 1 }]);
    // the last column dragged to second place: "Total" stays first, the two columns it covered are empty
    expect(planRow([3, 1, 1], [0, 4, 1, 2, 3], 5)).toEqual([
      { cell: 0, span: 1 }, { cell: 2, span: 1 }, { cell: null, span: 2 }, { cell: 1, span: 1 },
    ]);
  });

  it('a group heading stands over each part of its group', () => {
    expect(planRow([1, 2, 1], [1, 0, 2, 3], 4, true)).toEqual([
      { cell: 1, span: 1 }, { cell: 0, span: 1 }, { cell: 1, span: 1 }, { cell: 2, span: 1 },
    ]);
  });

  it('a row with too few or too many cells never moves a figure under the wrong heading', () => {
    expect(planRow([1, 1], [2, 0, 1], 3)).toEqual([{ cell: null, span: 1 }, { cell: 0, span: 1 }, { cell: 1, span: 1 }]);
    expect(planRow([1, 1, 1], [1, 0], 2)).toEqual([{ cell: 1, span: 1 }, { cell: 0, span: 1 }, { cell: 2, span: 1 }]);
  });
});

describe('what is kept', () => {
  const list = ['no.', 'code', 'name', 'status', 'phone', 'email'];

  it('is found again when a column was added, and not used for a different table', () => {
    const e = { cols: ['name', 'code', 'no.', 'status', 'phone'], hidden: ['phone'] };
    expect(matchEntry([e], list)).toBe(e);
    expect(matchEntry([e], ['date', 'name', 'amount'])).toBeNull();
    expect(matchEntry([{ cols: ['name', 'status'], hidden: [] }], list)).toBeNull();
  });

  it('keeps the place of a column the table does not have today', () => {
    // the Seller column is only there for a manager
    const old = { cols: ['a', 'seller', 'b', 'c'], hidden: ['seller', 'c'] };
    expect(mergeEntry(old, ['c', 'b', 'a'], ['b'])).toEqual({ cols: ['c', 'seller', 'b', 'a'], hidden: ['seller', 'b'] });
  });

  it('is saved, read back in a new visit, and cleared by Reset', () => {
    const box = memory();
    const s = createColumnStore(box, 'me');
    const told = jest.fn();
    s.subscribe(told);
    s.save('/agencies', list, ['name', 'no.', 'code', 'status', 'phone', 'email'], ['email']);
    expect(told).toHaveBeenCalledTimes(1);
    const later = createColumnStore(box, 'me');
    expect(later.get('/agencies', list)).toEqual({ cols: ['name', 'no.', 'code', 'status', 'phone', 'email'], hidden: ['email'] });
    expect(later.get('/customers', list)).toBeNull();
    later.reset('/agencies', list);
    expect(createColumnStore(box, 'me').get('/agencies', list)).toBeNull();
  });

  it('two tables on one page are kept apart', () => {
    const s = createColumnStore(memory(), 'me');
    s.save('/kpi', ['a', 'b', 'c'], ['c', 'b', 'a'], []);
    s.save('/kpi', ['x', 'y', 'z'], ['y', 'x', 'z'], ['z']);
    expect(s.get('/kpi', ['a', 'b', 'c'])!.cols).toEqual(['c', 'b', 'a']);
    expect(s.get('/kpi', ['x', 'y', 'z'])).toEqual({ cols: ['y', 'x', 'z'], hidden: ['z'] });
  });

  it('damaged or blocked storage means the page\'s own order, not an error', () => {
    for (const bad of ['{', '[]', 'null', '{"/p":7}', '{"/p":[{"cols":3}]}']) {
      expect(createColumnStore(memory({ me: bad }), 'me').get('/p', ['a', 'b'])).toBeNull();
    }
    const blocked = createColumnStore({ getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } }, 'me');
    blocked.save('/p', ['a', 'b'], ['b', 'a'], []);
    expect(blocked.get('/p', ['a', 'b'])!.cols).toEqual(['b', 'a']);
  });
});

describe('two tables on one page with much the same headings', () => {
  // Sold Units: by month, by seller and by agency, each with Units, Net value and Share.
  const month = ['month', 'units', 'net value', 'share'];
  const seller = ['seller', 'units', 'net value', 'share'];

  it('are two tables: the first column says what a row is', () => {
    expect(matchEntry([{ cols: month, hidden: [] }], seller)).toBeNull();
    expect(matchEntry([{ cols: ['no.', ...month], hidden: [] }], ['no.', ...seller])).toBeNull();
    expect(matchEntry([{ cols: ['~tick', '#', ...month], hidden: [] }], ['~tick', '#', ...seller])).toBeNull();
  });

  it('and the same table is still found when a column in front of it comes or goes', () => {
    const e = { cols: ['share', 'month', 'units', 'net value'], hidden: ['units'] };
    expect(matchEntry([e], ['~tick', 'no.', ...month])).toBe(e);
  });
});

describe('the column settings the Deals list had before', () => {
  const cols = [{ key: 'customer', label: 'Customer / Deal' }, { key: 'owner', label: 'Owner' }, { key: 'value', label: 'Value' }];
  const ids = ['customer / deal', 'owner', 'value'];

  it('are carried over once', () => {
    const box = memory({ old: JSON.stringify({ hidden: ['value'], order: ['owner', 'customer', 'value'] }) });
    const s = createColumnStore(box, 'me');
    expect(adoptOldSettings(s, box, '/deals', 'old', cols)).toBe(true);
    expect(s.get('/deals', ids)).toEqual({ cols: ['owner', 'customer / deal', 'value'], hidden: ['value'] });
    expect(box.keys()).not.toContain('old');
    expect(adoptOldSettings(s, box, '/deals', 'old', cols)).toBe(false);
  });

  it('do not replace a newer choice, and an untouched list leaves nothing behind', () => {
    const box = memory({ old: JSON.stringify({ hidden: ['value'] }) });
    const s = createColumnStore(box, 'me');
    s.save('/deals', ids, ids, ['owner']);
    expect(adoptOldSettings(s, box, '/deals', 'old', cols)).toBe(false);
    expect(s.get('/deals', ids)!.hidden).toEqual(['owner']);
    const box2 = memory({ old: JSON.stringify({ hidden: [], order: ['customer', 'owner', 'value'] }) });
    const s2 = createColumnStore(box2, 'me');
    expect(adoptOldSettings(s2, box2, '/deals', 'old', cols)).toBe(false);
    expect(s2.get('/deals', ids)).toBeNull();
  });
});
