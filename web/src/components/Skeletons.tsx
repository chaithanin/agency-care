import { Box, Skeleton, Stack, Table, TableBody, TableCell, TableRow } from '@mui/material';

// Reusable skeleton loaders — use instead of a bare <CircularProgress/> so the page keeps
// its shape while data loads (perceived speed).

/** Rows of a table body. Render inside <TableBody>. */
export function TableSkeleton({ rows = 8, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, r) => (
        <TableRow key={r}>
          {Array.from({ length: cols }).map((__, c) => (
            <TableCell key={c}><Skeleton variant="text" width={c === 0 ? '70%' : '55%'} /></TableCell>
          ))}
        </TableRow>
      ))}
    </>
  );
}

/**
 * Table rows for a place with NO table around it yet (a page or tab that returns early while
 * loading). <TableSkeleton> alone there puts <tr> inside a <div>, which the browser repairs
 * and React warns about (validateDOMNesting).
 */
export function TableSkeletonBlock(props: { rows?: number; cols?: number }) {
  return (
    <Table size="small">
      <TableBody><TableSkeleton {...props} /></TableBody>
    </Table>
  );
}

/** A vertical list of line items. */
export function ListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <Stack spacing={1.25} sx={{ p: 2 }}>
      {Array.from({ length: rows }).map((_, i) => (
        <Stack key={i} direction="row" spacing={1.5} alignItems="center">
          <Skeleton variant="circular" width={34} height={34} />
          <Box sx={{ flex: 1 }}>
            <Skeleton variant="text" width="45%" />
            <Skeleton variant="text" width="30%" height={12} />
          </Box>
        </Stack>
      ))}
    </Stack>
  );
}

/** A grid of cards. */
export function CardSkeleton({ count = 4, height = 120 }: { count?: number; height?: number }) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 1.5, p: 1 }}>
      {Array.from({ length: count }).map((_, i) => (
        <Skeleton key={i} variant="rounded" height={height} />
      ))}
    </Box>
  );
}
