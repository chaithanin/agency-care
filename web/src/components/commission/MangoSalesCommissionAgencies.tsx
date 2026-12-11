import { Link as RouterLink } from 'react-router-dom';
import {
  Button, Chip, Link, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tooltip, Typography,
} from '@mui/material';
import type { SalesCommissionAgency } from '../../api/salesCommission';
import { RowNoCell, RowNoHead } from '../RowNo';
import TablePager from '../TablePager';
import { usePagination } from '../../hooks/usePagination';
import { formatMoney } from '../../utils/format';
import { PROBLEM_HINT, PROBLEM_LABEL, n } from './mangoCommissionFormat';

/** Where a Mango agent is linked to a register agency. */
export const AGENCY_SALES_PATH = '/agencies?section=sales';

/**
 * Per agency: a register agency (one agency can be several Mango agents), or a Mango agent that
 * has no agency yet. The name opens the agency's page; an agent with no agency points to Agency
 * Sales, where links are made. "Show bookings" narrows the page to it.
 */
export default function MangoSalesCommissionAgencies({ agencies, onShow }: {
  agencies: SalesCommissionAgency[];
  onShow: (a: SalesCommissionAgency) => void;
}) {
  const pg = usePagination(agencies, 'mango-commission-agencies');
  return (
    <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
      <Typography variant="subtitle1" fontWeight={800}>By agency</Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
        Highest commission first. Direct sales (no agent in Mango) are not an agency and are not listed here.
      </Typography>
      <TableContainer>
        <Table size="small">
          <TableHead>
            <TableRow>
              <RowNoHead />
              <TableCell>Agency</TableCell>
              <TableCell>Mango agent</TableCell>
              <TableCell align="right">Rate</TableCell>
              <TableCell align="right">Bookings</TableCell>
              <TableCell align="right">Units</TableCell>
              <TableCell align="right">Sales value</TableCell>
              <TableCell align="right">Commission</TableCell>
              <TableCell />
            </TableRow>
          </TableHead>
          <TableBody>
            {pg.pageRows.map((a, i) => (
              <TableRow key={a.key} hover>
                <RowNoCell n={pg.page * pg.pager.rowsPerPage + i + 1} />
                <TableCell sx={{ minWidth: 200 }}>
                  <Stack direction="row" alignItems="center" flexWrap="wrap" gap={0.75}>
                    {a.agencyId
                      ? <Link component={RouterLink} to={`/agencies/${a.agencyId}`} fontWeight={600}>{a.name}</Link>
                      : <Typography variant="body2" fontWeight={600}>{a.name}</Typography>}
                    {a.linkedBy === 'hand' && <Chip size="small" variant="outlined" color="primary" label="Linked by hand" />}
                    {a.problem && (
                      <Tooltip title={PROBLEM_HINT[a.problem]}>
                        <Chip
                          size="small" variant="outlined" color="warning" clickable component={RouterLink}
                          // no type: the agency's own page, where it is set; no link: Agency Sales, where links are made
                          to={a.problem === 'type_not_set' && a.agencyId ? `/agencies/${a.agencyId}` : AGENCY_SALES_PATH}
                          label={a.problem === 'name_shared' && a.sharedBy ? `${a.sharedBy} agencies share this name` : PROBLEM_LABEL[a.problem]}
                        />
                      </Tooltip>
                    )}
                  </Stack>
                </TableCell>
                <TableCell sx={{ color: 'text.secondary', whiteSpace: 'nowrap' }}>{a.agentCodes.join(', ')}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{a.rates.length ? a.rates.map((r) => `${r}%`).join(' / ') : '—'}</TableCell>
                <TableCell align="right">{n(a.rows)}</TableCell>
                <TableCell align="right">{n(a.units)}</TableCell>
                <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{formatMoney(a.value, 2)}</TableCell>
                <TableCell align="right" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                  {a.unpriced === a.rows ? <Typography component="span" variant="body2" color="text.disabled">—</Typography> : formatMoney(a.commission, 2)}
                  {a.unpriced > 0 && a.unpriced < a.rows && (
                    <Typography variant="caption" color="warning.main" sx={{ display: 'block' }}>{n(a.unpriced)} with no rate</Typography>
                  )}
                </TableCell>
                <TableCell align="right">
                  <Button size="small" onClick={() => onShow(a)} sx={{ whiteSpace: 'nowrap' }}>Show bookings</Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      <TablePager {...pg.pager} />
    </Paper>
  );
}
