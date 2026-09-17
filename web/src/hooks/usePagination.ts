import { useEffect, useMemo, useState } from 'react';
import { usePref } from './usePref';

// Client-side paging for tables that fetch everything at once (UX-016 / UX-021).
// const pg = usePagination(rows, 'tasks');   → render pg.pageRows, and <TablePager {...pg.pager} />
// Rows-per-page is remembered per table; the page resets to the first one when the data
// changes shape (a filter narrows the list) so nobody lands on an empty page 7.

export const PAGE_SIZES = [25, 50, 100];

export function usePagination<T>(rows: T[], tableId: string, defaultSize = 25) {
  const [size, setSize] = usePref<number>(`${tableId}.pageSize`, defaultSize);
  const [page, setPage] = useState(0);

  const count = rows.length;
  const lastPage = Math.max(0, Math.ceil(count / size) - 1);

  // keep the page valid when rows shrink (filtering, deleting the last row of a page)
  useEffect(() => { if (page > lastPage) setPage(lastPage); }, [page, lastPage]);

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
