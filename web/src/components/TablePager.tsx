import { TablePagination } from '@mui/material';
import { PAGE_SIZES } from '../hooks/usePagination';

/**
 * The one table pager (UX-016 / UX-021). Pair with usePagination:
 *   const pg = usePagination(rows, 'tasks');
 *   …render pg.pageRows…
 *   <TablePager {...pg.pager} />
 * Renders nothing while everything fits on one page at the smallest size, so short lists
 * stay uncluttered.
 */
export default function TablePager(props: {
  count: number;
  page: number;
  rowsPerPage: number;
  onPageChange: (e: unknown, page: number) => void;
  onRowsPerPageChange: (e: { target: { value: string } }) => void;
}) {
  if (props.count <= PAGE_SIZES[0]) return null;
  return (
    <TablePagination
      component="div"
      rowsPerPageOptions={PAGE_SIZES}
      labelRowsPerPage="Rows"
      showFirstButton
      showLastButton
      {...props}
      sx={{ borderTop: 1, borderColor: 'divider' }}
    />
  );
}
