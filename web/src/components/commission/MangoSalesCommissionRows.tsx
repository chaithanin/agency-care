import { Link as RouterLink } from 'react-router-dom';
import {
  Chip, Link, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tooltip, Typography,
} from '@mui/material';
import type { SalesCommission, SalesCommissionRow } from '../../api/salesCommission';
import { RowNoCell, RowNoHead } from '../RowNo';
import TablePager from '../TablePager';
import { usePagination } from '../../hooks/usePagination';
import { formatMoney } from '../../utils/format';
import { AGENCY_SALES_PATH } from './MangoSalesCommissionAgencies';
import { PROBLEM_HINT, PROBLEM_LABEL, RATE_SOURCE_LABEL, dayLabel } from './mangoCommissionFormat';

function AgencyCell({ r }: { r: SalesCommissionRow }) {
  if (r.direct) return <Typography variant="body2" color="text.secondary">Direct sale (no agent)</Typography>;
  return (
    <Stack spacing={0.25} alignItems="flex-start">
      {r.agency
        ? <Link component={RouterLink} to={`/agencies/${r.agency.id}`}>{r.agency.name}</Link>
        : <Typography variant="body2">{r.agentName ?? r.agentCode}</Typography>}
      {r.problem && (
        <Tooltip title={PROBLEM_HINT[r.problem]}>
          <Chip
            size="small" variant="outlined" color="warning" clickable component={RouterLink}
            to={r.problem === 'type_not_set' && r.agency ? `/agencies/${r.agency.id}` : AGENCY_SALES_PATH}
            label={PROBLEM_LABEL[r.problem]}
          />
        </Tooltip>
      )}
    </Stack>
  );
}

/** The due date: a week after the contract date. None without one - never guessed from the book date. */
function DueCell({ r }: { r: SalesCommissionRow }) {
  if (r.direct) return <Typography variant="caption" color="text.disabled">—</Typography>;
  if (!r.dueDate) {
    return (
      <Typography variant="caption" color="text.secondary" title="No contract date in Mango yet, so the week cannot be counted from anything">
        No contract date
      </Typography>
    );
  }
  return <Typography variant="body2" sx={{ whiteSpace: 'nowrap' }}>{dayLabel(r.dueDate)}</Typography>;
}

/**
 * Every booking behind the figures, newest first. Cancelled bookings are not here (left out, and
 * counted above); direct sales are, marked as such, with no commission.
 */
export default function MangoSalesCommissionRows({ data }: { data: SalesCommission }) {
  const pg = usePagination(data.rows, 'mango-commission-rows');
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography variant="subtitle1" fontWeight={800}>Bookings</Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
        Newest {data.countedBy.toLowerCase()} first. Due: a week after the contract date.
      </Typography>
      <TableContainer>
        <Table size="small">
          <TableHead>
            <TableRow>
              <RowNoHead />
              <TableCell>{data.countedBy}</TableCell>
              <TableCell>Project</TableCell>
              <TableCell>Unit</TableCell>
              <TableCell>Customer</TableCell>
              <TableCell>Agency</TableCell>
              <TableCell align="right">Price by contract</TableCell>
              <TableCell align="right">Rate</TableCell>
              <TableCell align="right">Commission</TableCell>
              <TableCell>Due</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {pg.pageRows.map((r, i) => (
              <TableRow key={r.id} hover>
                <RowNoCell n={pg.page * pg.pager.rowsPerPage + i + 1} />
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{dayLabel(r.day)}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.project}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {r.building ? `${r.building} · ` : ''}{r.unit}
                  {r.units > 1 && <Typography component="span" variant="caption" color="text.secondary"> ({r.units} units)</Typography>}
                </TableCell>
                <TableCell>{r.customerName ?? '—'}</TableCell>
                <TableCell sx={{ minWidth: 180 }}><AgencyCell r={r} /></TableCell>
                <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{formatMoney(r.price, 2)}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                  {r.ratePct != null
                    ? <Tooltip title={r.rateSource ? RATE_SOURCE_LABEL[r.rateSource] : ''}><span>{r.ratePct}%</span></Tooltip>
                    : <Typography component="span" variant="body2" color="text.disabled">—</Typography>}
                </TableCell>
                <TableCell align="right" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                  {r.commission != null ? formatMoney(r.commission, 2) : <Typography component="span" variant="body2" color="text.disabled">—</Typography>}
                </TableCell>
                <TableCell><DueCell r={r} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      <TablePager {...pg.pager} />
    </Paper>
  );
}
