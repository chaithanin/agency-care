// Pure, dependency-free sorting for the Lead Status Quantitative Report display rows.
// Sorting is a PRESENTATION concern only: it runs AFTER the server has filtered, grouped,
// canonicalised and stage-classified the rows, and it never touches the totals row or the counts.
// One active sort column at a time. Text columns (Sales/Closer) sort by the displayed name;
// numeric columns sort by value. Empty/"—" names sort last ascending, first descending.

export type ReportSortKey =
  | 'sales'
  | 'closer'
  | 'customers'
  | 'holding'
  | 'reservation'
  | 'open'
  | 'followUp1'
  | 'followUp2'
  | 'followUp3'
  | 'followUp4'
  | 'missed'
  | 'closedDeals'
  | 'cancelled';

export type ReportSortDir = 'asc' | 'desc';
export type ReportSort = { key: ReportSortKey; dir: ReportSortDir } | null;

/** Report column keys (the sortable value columns, i.e. every ReportSortKey except Sales/Closer). */
export type ReportColumnKey = Exclude<ReportSortKey, 'sales' | 'closer'>;

/**
 * Canonical Lead Status quantitative-report column order, after the Sales/Closer identity columns.
 * Single source of truth for the on-screen table, CSV, and PDF column order — matches the Kanban
 * board sequence (Open → 1st → 2nd → 3rd → Holding → 4th → Reservation → Missed → Closed → Cancelled),
 * with "No. of Customer" first.
 */
export const REPORT_COLUMN_ORDER: ReportColumnKey[] = [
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
];

// Minimal structural shape the sorter needs — the report's SalesRow satisfies it, so this
// helper stays free of any React/MUI import and can be unit-tested in isolation.
export interface SortableReportRow {
  salesName: string;
  closerName: string;
  customers: number;
  holding: number;
  reservation: number;
  open: number;
  followUp1: number;
  followUp2: number;
  followUp3: number;
  followUp4: number;
  missed: number;
  closedDeals: number;
  cancelled: number;
}

const EMPTY_NAMES = new Set(['', '—']);
const isEmptyName = (s: string): boolean => EMPTY_NAMES.has((s ?? '').trim());

/**
 * Sort state after a header click: clicking the active column flips its direction; clicking a
 * different column makes it active and starts ascending. There is no third "clear" state — the
 * default (no sort) only exists before the first click.
 */
export function nextSort(current: ReportSort, key: ReportSortKey): ReportSort {
  if (current && current.key === key) {
    return { key, dir: current.dir === 'asc' ? 'desc' : 'asc' };
  }
  return { key, dir: 'asc' };
}

// Ascending-oriented comparison: for names, empty/"—" is treated as the greatest value so it
// lands at the end ascending (and, once the direction sign is applied, at the start descending).
function compareBase(a: SortableReportRow, b: SortableReportRow, key: ReportSortKey): number {
  if (key === 'sales' || key === 'closer') {
    const av = key === 'sales' ? a.salesName : a.closerName;
    const bv = key === 'sales' ? b.salesName : b.closerName;
    const ae = isEmptyName(av);
    const be = isEmptyName(bv);
    if (ae && be) return 0;
    if (ae) return 1;
    if (be) return -1;
    return av.localeCompare(bv);
  }
  return (Number(a[key]) || 0) - (Number(b[key]) || 0);
}

/**
 * Returns a NEW array of rows in the given sort order. When `sort` is null the original order is
 * preserved (a shallow copy is returned so callers can treat the result uniformly). The sort is
 * stable: rows equal on the active column keep their original relative order in BOTH directions.
 * The totals row is the caller's concern and is never passed in here.
 */
export function sortReportRows<T extends SortableReportRow>(rows: T[], sort: ReportSort): T[] {
  if (!sort) return rows.slice();
  const sign = sort.dir === 'asc' ? 1 : -1;
  const decorated = rows.map((row, index) => ({ row, index }));
  decorated.sort((a, b) => {
    const base = compareBase(a.row, b.row, sort.key);
    if (base !== 0) return base * sign;
    return a.index - b.index; // stable tiebreaker — original order regardless of direction
  });
  return decorated.map((d) => d.row);
}
