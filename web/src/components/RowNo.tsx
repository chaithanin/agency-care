import { TableCell, Typography } from '@mui/material';

/**
 * The running number at the left of a list: 1, 2, 3 … over the whole list as it is filtered and
 * sorted, so the last one is the total a search found (2026-12-08: "add in the left side of the
 * agency list the running numbers ... so we can total in the search"). Number pages onward, not
 * from 1 again: `n={page * pageSize + i + 1}`.
 *
 * The column is as narrow as its number: '1px', because `width: 1` in `sx` means 100%.
 */
export function RowNoHead() {
  return <TableCell align="right" sx={{ width: '1px', pr: 1, whiteSpace: 'nowrap', fontWeight: 700 }}>No.</TableCell>;
}
/** Its name in the Columns menu (`components/table/ColumnTable.tsx`). */
RowNoHead.columnLabel = 'No.';

export function RowNoCell({ n }: { n: number }) {
  return (
    <TableCell align="right" sx={{ width: '1px', pr: 1, color: 'text.secondary', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
      {n.toLocaleString('en-US')}
    </TableCell>
  );
}

/** The same number on a phone card or a list that is not a table. */
export function RowNoText({ n }: { n: number }) {
  return (
    <Typography component="span" variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums', minWidth: 24, flexShrink: 0 }}>
      {n.toLocaleString('en-US')}.
    </Typography>
  );
}
