import { useEffect, useMemo } from 'react';
import { usePref } from './usePref';
import { usePageState } from './usePageState';

// Client-side paging for tables that fetch everything at once (UX-016 / UX-021).
// const pg = usePagination(rows, 'tasks');   → render pg.pageRows, and <TablePager {...pg.pager} />
// Rows-per-page is remembered per table; the page resets to the first one when the data
// changes shape (a filter narrows the list) so nobody lands on an empty page 7.
// The page itself is remembered per step of the history (usePageState, 2026-12-24): Back from a
// record opened on page 3 is page 3 again, and so is a reload.

export const PAGE_SIZES = [25, 50, 100];

export function usePagination<T>(rows: T[], tableId: string, defaultSize = 25) {
  const [size, setSize] = usePref<number>(`${tableId}.pageSize`, defaultSize);
  const [page, setPage] = usePageState<number>(`${tableId}.page`, 0);

  const count = rows.length;
  const lastPage = Math.max(0, Math.ceil(count / size) - 1);

  // keep the page valid when rows shrink (filtering, deleting the last row of a page) — but not
  // while there are none at all: that is a list still waiting for its rows, and the page it came
  // Back on must still be there when they arrive
  useEffect(() => { if (count > 0 && page > lastPage) setPage(lastPage); }, [count, page, lastPage, setPage]);

  const pageRows = useMemo(() => rows.slice(page * size, page * size + size), [rows, page, size]);

  return {
    pageRows,
    page,
    setPage,
    /** Spread onto <TablePager/>. */
    pager: {
      count,
      page: Math.min(page, lastPage),
      rowsPerPage: size,
      onPageChange: (_: unknown, p: number) => setPage(p),
      onRowsPerPageChange: (e: { target: { value: string } }) => { setSize(parseInt(e.target.value, 10)); setPage(0); },
    },
  };
}
