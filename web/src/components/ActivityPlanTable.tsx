import { useCallback, type ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Box, Chip, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import SearchField, { NoMatchRow, useTextFilter } from './SearchField';
import WrittenReport from './WrittenReport';
import { formatDate } from '../utils/format';
import { phoneCards } from '../utils/phoneCards';
import { statusColor, statusLabel } from '../utils/status';

/** One visit, call or text plan as a report lists it. */
export interface ActivityPlanRow {
  id: string;
  /** yyyy-mm-dd */
  date: string;
  time?: string | null;
  agencyId?: string | null;
  agency: string;
  seller?: string | null;
  /** The person called, texted or met. */
  recipient?: string | null;
  /** "Call", "Text", "We Visit the Agency Office" ... */
  type?: string | null;
  status: string;
  /** Completed with a report: what Seller Performance counts as done. */
  done?: boolean;
  reportComplete?: boolean;
  /** success, follow_up, customer_not_available ... */
  outcome?: string | null;
  /** What the seller wrote (api/src/common/written-report.ts). */
  written?: string | null;
}

/**
 * The activities behind a figure, with what the seller wrote on each and one search box over all of
 * it (2026-12-08). Used by the Dashboard's and the Manager Report's dialogs, so the same plans read
 * the same wherever they are opened from.
 */
export default function ActivityPlanTable({ rows, onOpen, showSeller = false, empty = 'No plans', tools }: {
  rows: ActivityPlanRow[];
  onOpen: (r: ActivityPlanRow) => void;
  showSeller?: boolean;
  empty?: string;
  /** Extra filters, beside the search box. */
  tools?: ReactNode;
}) {
  const fields = useCallback((r: ActivityPlanRow) => [
    r.agency, r.seller, r.recipient, r.type, r.outcome && statusLabel(r.outcome), r.written, statusLabel(r.status), formatDate(r.date),
  ], []);
  const { query, setQuery, filter, active } = useTextFilter<ActivityPlanRow>(fields);
  const shown = filter(rows);
  const cols = showSeller ? 5 : 4;

  return (
    <>
      <Stack direction="row" gap={1} mb={1.5} flexWrap="wrap" alignItems="center">
        <SearchField value={query} onChange={setQuery} width="min(320px, 100%)"
          placeholder={showSeller ? 'Search agency, seller or report' : 'Search agency or report'} />
        {tools}
        {active && (
          <Typography variant="caption" color="text.secondary" role="status">{shown.length} of {rows.length}</Typography>
        )}
      </Stack>
      <Box sx={{ overflowX: 'auto' }}>
        <Table size="small" stickyHeader sx={(t) => ({ minWidth: 620, '& td': { verticalAlign: 'top' }, [t.breakpoints.down('sm')]: phoneCards(2, cols) })}>
          <TableHead>
            <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
              <TableCell>Date</TableCell>
              <TableCell>Agency</TableCell>
              {showSeller && <TableCell>Seller</TableCell>}
              <TableCell>Status</TableCell>
              <TableCell sx={{ width: '45%' }}>What the seller wrote</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {shown.map((r) => (
              <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => onOpen(r)}>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {formatDate(r.date)}{r.time && <Typography variant="caption" color="text.secondary" sx={{ display: { xs: 'inline', sm: 'block' }, ml: { xs: 0.5, sm: 0 } }}>{r.time}</Typography>}
                </TableCell>
                <TableCell>
                  {r.agencyId
                    ? <RouterLink to={`/agencies/${r.agencyId}`} onClick={(e) => e.stopPropagation()}>{r.agency || '—'}</RouterLink>
                    : (r.agency || '—')}
                  {(r.type || r.recipient) && (
                    <Typography variant="caption" color="text.secondary" display="block">{[r.type, r.recipient].filter(Boolean).join(' · ')}</Typography>
                  )}
                </TableCell>
                {showSeller && <TableCell>{r.seller || '—'}</TableCell>}
                <TableCell>
                  <Stack direction={{ xs: 'row', sm: 'column' }} gap={0.5} alignItems="flex-start">
                    <Chip size="small" label={statusLabel(r.status)} color={statusColor(r.status, 'plan')} />
                    <Chip size="small" variant="outlined"
                      label={r.reportComplete ?? r.done ? '✓ Report written' : 'No report yet'}
                      color={r.reportComplete ?? r.done ? 'success' : 'warning'} />
                  </Stack>
                </TableCell>
                <TableCell>
                  <WrittenReport text={r.written} query={query} />
                  {r.outcome && <Typography variant="caption" color="text.secondary" display="block">Outcome: {statusLabel(r.outcome)}</Typography>}
                </TableCell>
              </TableRow>
            ))}
            {!rows.length && <TableRow><TableCell colSpan={cols} align="center" sx={{ color: 'text.secondary', py: 3 }}>{empty}</TableCell></TableRow>}
            {!!rows.length && !shown.length && <NoMatchRow query={query} cols={cols} what="activity" onClear={() => setQuery('')} />}
          </TableBody>
        </Table>
      </Box>
    </>
  );
}
