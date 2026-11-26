import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Stack, Table, TableBody, TableCell, TableHead,
  TableRow, Typography,
} from '@mui/material';
import { useNavigate } from 'react-router-dom';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import { api, errMsg } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { formatDate, formatMoney } from '../../utils/format';
import { AgencyExpense, expenseTotals } from '../../utils/agencyProfile';
import { isSalesOnly } from '../../auth/roleAccess';
import LoadError from '../LoadError';
import StaffName from '../StaffName';

const STATUS_TONE: Record<string, 'default' | 'info' | 'success' | 'error' | 'warning'> = {
  pending: 'warning', submitted: 'info', approved: 'success', paid: 'success', rejected: 'error',
};

/** What has been spent on this agency, from the expense claims already filed against it. */
export default function AgencyExpensesTab({ agencyId }: { agencyId: string }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [rows, setRows] = useState<AgencyExpense[] | null>(null);
  const [err, setErr] = useState('');

  const load = useCallback(() => {
    setErr('');
    api.get<AgencyExpense[]>('/expenses', { params: { agencyId } })
      .then((r) => setRows(Array.isArray(r.data) ? r.data : []))
      .catch((e) => setErr(errMsg(e)));
  }, [agencyId]);
  useEffect(() => { load(); }, [load]);

  if (err) return <LoadError compact what="the expenses" error={err} onRetry={load} />;
  if (!rows) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>;

  const t = expenseTotals(rows);
  // A salesperson is only shown their own claims, so their totals are not the agency's totals.
  const ownOnly = isSalesOnly(user);

  return (
    <Stack spacing={2}>
      {/* the expense form, opened with this agency chosen (2026-11-26) */}
      <Stack direction="row" justifyContent="flex-end">
        <Button size="small" variant="contained" startIcon={<AddRoundedIcon />}
          onClick={() => navigate(`/expenses?new=1&agencyId=${encodeURIComponent(agencyId)}`)}>New expense</Button>
      </Stack>
      {ownOnly && (
        <Alert severity="info">
          These are your own claims against this agency. A manager sees everyone&apos;s.
        </Alert>
      )}

      {!rows.length
        ? <Typography variant="body2" color="text.secondary">No expenses have been claimed against this agency.</Typography>
        : (
          <>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Chip size="small" color="success"
                label={`Approved ${t.currency === 'mixed' ? '' : t.currency} ${formatMoney(t.approved)}`} />
              {t.pending > 0 && <Chip size="small" color="warning" label={`Awaiting a decision ${formatMoney(t.pending)}`} />}
              <Chip size="small" variant="outlined" label={`${t.count} ${t.count === 1 ? 'claim' : 'claims'}`} />
              {t.currency === 'mixed' && <Chip size="small" color="info" label="Several currencies — totals are not added up" />}
            </Stack>

            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Date</TableCell>
                    <TableCell>Category</TableCell>
                    <TableCell>Description</TableCell>
                    <TableCell>Claimed by</TableCell>
                    <TableCell align="right">Amount</TableCell>
                    <TableCell>Status</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.id} hover>
                      <TableCell>{r.date ? formatDate(r.date) : '—'}</TableCell>
                      <TableCell>{r.category ?? '—'}</TableCell>
                      <TableCell sx={{ maxWidth: 320 }}>
                        <Typography variant="body2" sx={{ wordBreak: 'break-word' }}>{r.description ?? '—'}</Typography>
                      </TableCell>
                      {/* ExpenseReport.employee is an Employee relation - an EMPLOYEE id (expenses.service `list` selects it). */}
                      <TableCell><StaffName name={r.employee?.name} employeeId={(r.employee as { id?: string } | null | undefined)?.id} /></TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {r.currency && r.currency !== 'THB' ? `${r.currency} ` : ''}{formatMoney(r.amount)}
                      </TableCell>
                      <TableCell>
                        <Chip size="small" color={STATUS_TONE[r.status] ?? 'default'} label={r.status} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          </>
        )}
    </Stack>
  );
}
