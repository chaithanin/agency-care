import {
  sortReportRows,
  nextSort,
  REPORT_COLUMN_ORDER,
  type ReportSort,
  type SortableReportRow,
} from '../../../web/src/utils/reportSort';

/**
 * Item 3 follow-up — Lead Status Quantitative Report column sorting.
 * Sorting is a PRESENTATION concern applied to the already filtered/grouped/classified rows.
 * These tests exercise the pure sort helper (the single source of truth for on-screen + export
 * order) — behaviour, not source text. The totals row is never passed to the helper.
 */

const row = (salesName: string, closerName: string, nums: Partial<SortableReportRow> = {}): SortableReportRow => ({
  salesName,
  closerName,
  customers: 0, holding: 0, reservation: 0, open: 0,
  followUp1: 0, followUp2: 0, followUp3: 0, followUp4: 0, missed: 0, closedDeals: 0, cancelled: 0,
  ...nums,
});

const names = (rows: SortableReportRow[]) => rows.map((r) => r.salesName);
const closers = (rows: SortableReportRow[]) => rows.map((r) => r.closerName);

describe('report column order — single source (drives table, CSV, PDF)', () => {
  it('columns are exactly: customers, open, 1st, 2nd, 3rd, holding, 4th, reservation, missed, closed, cancelled', () => {
    expect(REPORT_COLUMN_ORDER).toEqual([
      'customers',
      'open',
      'followUp1',
      'followUp2',
      'followUp3',
      'holding',
      'followUp4',
      'reservation',
      'missed',
      'closedDeals',
      'cancelled',
    ]);
  });

  it('followUp4 sits after holding and before reservation; no duplicates', () => {
    const i = (k: string) => REPORT_COLUMN_ORDER.indexOf(k as never);
    expect(i('holding')).toBeLessThan(i('followUp4'));
    expect(i('followUp4')).toBeLessThan(i('reservation'));
    expect(new Set(REPORT_COLUMN_ORDER).size).toBe(REPORT_COLUMN_ORDER.length);
  });
});

describe('report column sorting — pure helper', () => {
  // A — default (no sort) preserves the incoming order exactly
  it('A: null sort preserves original row order (and returns a copy, not the same ref)', () => {
    const rows = [row('Charlie', 'x'), row('Alice', 'y'), row('Bob', 'z')];
    const out = sortReportRows(rows, null);
    expect(names(out)).toEqual(['Charlie', 'Alice', 'Bob']);
    expect(out).not.toBe(rows);
  });

  // B — Sales ascending A→Z
  it('B: Sales ascending sorts A→Z', () => {
    const rows = [row('Charlie', 'x'), row('Alice', 'y'), row('Bob', 'z')];
    const out = sortReportRows(rows, { key: 'sales', dir: 'asc' });
    expect(names(out)).toEqual(['Alice', 'Bob', 'Charlie']);
  });

  // C — Sales descending Z→A (second click)
  it('C: Sales descending sorts Z→A', () => {
    const rows = [row('Charlie', 'x'), row('Alice', 'y'), row('Bob', 'z')];
    const out = sortReportRows(rows, { key: 'sales', dir: 'desc' });
    expect(names(out)).toEqual(['Charlie', 'Bob', 'Alice']);
  });

  // D — Closer ascending A→Z (sorts by the Closer column independently of Sales)
  it('D: Closer ascending sorts A→Z by closerName', () => {
    const rows = [row('s1', 'Zoe'), row('s2', 'Anna'), row('s3', 'Mike')];
    const out = sortReportRows(rows, { key: 'closer', dir: 'asc' });
    expect(closers(out)).toEqual(['Anna', 'Mike', 'Zoe']);
  });

  // E — Closer descending Z→A
  it('E: Closer descending sorts Z→A by closerName', () => {
    const rows = [row('s1', 'Zoe'), row('s2', 'Anna'), row('s3', 'Mike')];
    const out = sortReportRows(rows, { key: 'closer', dir: 'desc' });
    expect(closers(out)).toEqual(['Zoe', 'Mike', 'Anna']);
  });

  // F — numeric ascending low→high (numeric, not lexicographic)
  it('F: numeric column ascending sorts low→high numerically (2 < 10 < 100)', () => {
    const rows = [row('a', '-', { holding: 100 }), row('b', '-', { holding: 2 }), row('c', '-', { holding: 10 })];
    const out = sortReportRows(rows, { key: 'holding', dir: 'asc' });
    expect(out.map((r) => r.holding)).toEqual([2, 10, 100]);
  });

  // G — numeric descending high→low
  it('G: numeric column descending sorts high→low (100 > 10 > 2)', () => {
    const rows = [row('a', '-', { holding: 100 }), row('b', '-', { holding: 2 }), row('c', '-', { holding: 10 })];
    const out = sortReportRows(rows, { key: 'holding', dir: 'desc' });
    expect(out.map((r) => r.holding)).toEqual([100, 10, 2]);
  });

  // G2 — new followUp4 column sorts numerically via the same generic path (no sorter change)
  it('G2: followUp4 sorts numerically ascending and descending', () => {
    const rows = [row('a', '-', { followUp4: 100 }), row('b', '-', { followUp4: 2 }), row('c', '-', { followUp4: 10 })];
    expect(sortReportRows(rows, { key: 'followUp4', dir: 'asc' }).map((r) => r.followUp4)).toEqual([2, 10, 100]);
    expect(sortReportRows(rows, { key: 'followUp4', dir: 'desc' }).map((r) => r.followUp4)).toEqual([100, 10, 2]);
  });

  // H — switching to a different column resets to that column ascending
  it('H: nextSort — different column starts ascending; same column flips direction', () => {
    // Sales desc active, then click Holding → Holding asc, Sales no longer active
    const afterSalesDesc: ReportSort = { key: 'sales', dir: 'desc' };
    const afterClickHolding = nextSort(afterSalesDesc, 'holding');
    expect(afterClickHolding).toEqual({ key: 'holding', dir: 'asc' });
    // click Holding again → desc
    expect(nextSort(afterClickHolding, 'holding')).toEqual({ key: 'holding', dir: 'desc' });
    // click Closer → asc (reset)
    expect(nextSort({ key: 'holding', dir: 'desc' }, 'closer')).toEqual({ key: 'closer', dir: 'asc' });
    // first ever click (from null) → asc
    expect(nextSort(null, 'sales')).toEqual({ key: 'sales', dir: 'asc' });
  });

  // I — empty / em-dash Closer handling: last ascending, first descending, no crash
  it('I: empty/"—" closer sorts after populated ascending, before populated descending', () => {
    const rows = [row('s1', 'Mike'), row('s2', '—'), row('s3', 'Anna'), row('s4', '')];
    const asc = sortReportRows(rows, { key: 'closer', dir: 'asc' });
    expect(closers(asc)).toEqual(['Anna', 'Mike', '—', '']); // populated A→Z, then the two empties (stable)
    const desc = sortReportRows(rows, { key: 'closer', dir: 'desc' });
    expect(closers(desc)).toEqual(['—', '', 'Mike', 'Anna']); // empties first (stable), then Z→A
  });

  it('I2: does not crash on null/undefined-ish names treated as empty', () => {
    const rows = [row('Bob', undefined as unknown as string), row('Alice', 'Anna')];
    expect(() => sortReportRows(rows, { key: 'closer', dir: 'asc' })).not.toThrow();
    const out = sortReportRows(rows, { key: 'closer', dir: 'asc' });
    expect(out[0].closerName).toBe('Anna'); // populated first ascending
  });

  // J — stability: rows equal on the active column keep their original relative order (both dirs)
  it('J: equal sort values preserve original relative order (stable)', () => {
    const rows = [
      row('Alice', 'c1', { open: 5 }),
      row('Bob', 'c2', { open: 5 }),
      row('Carol', 'c3', { open: 5 }),
    ];
    expect(names(sortReportRows(rows, { key: 'open', dir: 'asc' }))).toEqual(['Alice', 'Bob', 'Carol']);
    expect(names(sortReportRows(rows, { key: 'open', dir: 'desc' }))).toEqual(['Alice', 'Bob', 'Carol']);
  });

  // K — totals safety: helper only ever reorders the rows it is given; caller keeps totals separate.
  it('K: helper never adds/removes rows and never mutates the input array', () => {
    const rows = [row('Charlie', 'x', { missed: 1 }), row('Alice', 'y', { missed: 9 })];
    const snapshot = names(rows);
    const out = sortReportRows(rows, { key: 'missed', dir: 'desc' });
    expect(out).toHaveLength(rows.length);
    expect(names(rows)).toEqual(snapshot); // input untouched
    expect(out.map((r) => r.missed)).toEqual([9, 1]);
  });

  // L — sorting is order-only: the same set of rows/values comes back, just reordered.
  it('L: sorting preserves the exact multiset of rows (order-only, no value change)', () => {
    const rows = [
      row('Bob', 'Anna', { customers: 3, cancelled: 1 }),
      row('Alice', 'Zoe', { customers: 7, cancelled: 0 }),
    ];
    const out = sortReportRows(rows, { key: 'customers', dir: 'asc' });
    // same rows, reordered by customers asc
    expect(out.map((r) => [r.salesName, r.customers, r.cancelled])).toEqual([
      ['Bob', 3, 1],
      ['Alice', 7, 0],
    ]);
  });
});
