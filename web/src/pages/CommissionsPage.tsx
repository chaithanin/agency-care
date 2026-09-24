import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Box, Button, Chip, Drawer, Grid, IconButton, InputAdornment, MenuItem, Paper, Stack, Table,
  TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import RefreshIcon from '@mui/icons-material/Refresh';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import {
  BASIS_LABEL, RECIPIENT_LABEL, commissionApi, commissionStatusLabel,
  type BasisType, type CommissionListRow, type CommissionTotals, type RecipientType,
} from '../api/commission';
import { errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import DealCommissionPanel from '../components/DealCommissionPanel';
import CommissionDefaultsCard from '../components/CommissionDefaultsCard';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import TablePager from '../components/TablePager';
import { TableSkeleton } from '../components/Skeletons';
import { usePagination } from '../hooks/usePagination';
import { formatDate, formatMoney } from '../utils/format';
import { statusColor, statusLabel } from '../utils/status';

// Phase 3 — every commission entry across deals. Deleted deals and legacy imports never reach this
// list: the server filters them out before the totals are worked out, because a total that counts a
// deleted deal is worse than no total at all.

const STATUSES = ['calculated', 'pending_approval', 'approved', 'ready_for_payment', 'paid', 'on_hold', 'rejected', 'cancelled', 'reversed'];
const EMPTY: CommissionTotals = { total: 0, approved: 0, pending: 0, onHold: 0, paid: 0, byStatus: {} };

function Tile({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <Paper sx={{ p: 2, borderRadius: 2, height: '100%' }}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="h5" fontWeight={800} sx={{ color: tone ?? 'text.primary', mt: 0.5 }}>{value}</Typography>
    </Paper>
  );
}

export default function CommissionsPage() {
  const { user } = useAuth();
  const canReview = ['manager', 'admin', 'super_admin'].includes(String(user?.role));
  const canApprove = ['admin', 'super_admin'].includes(String(user?.role));
  const [params, setParams] = useSearchParams();

  const [rows, setRows] = useState<CommissionListRow[]>([]);
  const [totals, setTotals] = useState<CommissionTotals>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [q, setQ] = useState(params.get('q') ?? '');
  const [status, setStatus] = useState(params.get('status') ?? '');
  const [recipientType, setRecipientType] = useState(params.get('recipientType') ?? '');
  const [openDeal, setOpenDeal] = useState<string | null>(params.get('deal'));
  const pg = usePagination(rows, 'commissions');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const out = await commissionApi.list({
        q: q || undefined,
        status: status || undefined,
        recipientType: recipientType || undefined,
      });
      setRows(out.rows);
      setTotals(out.totals);
      setError('');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [q, status, recipientType]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const next = new URLSearchParams(params);
    q ? next.set('q', q) : next.delete('q');
    status ? next.set('status', status) : next.delete('status');
    recipientType ? next.set('recipientType', recipientType) : next.delete('recipientType');
    openDeal ? next.set('deal', openDeal) : next.delete('deal');
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, status, recipientType, openDeal]);

  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}>
        <Box>
          <Typography variant="h5" fontWeight={800}>Commission</Typography>
          <Typography variant="body2" color="text.secondary">
            Per-deal entries: agency, seller, closer and agent. The monthly agency totals stay on the agency page.
          </Typography>
        </Box>
        <Button startIcon={<RefreshIcon />} onClick={load}>Refresh</Button>
      </Stack>

      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        <Grid item xs={6} md={3}><Tile label="Total Commission" value={formatMoney(totals.total)} /></Grid>
        <Grid item xs={6} md={3}><Tile label="Approved" value={formatMoney(totals.approved)} tone="success.main" /></Grid>
        <Grid item xs={6} md={3}><Tile label="Pending" value={formatMoney(totals.pending)} tone="warning.main" /></Grid>
        <Grid item xs={6} md={3}><Tile label="Paid" value={formatMoney(totals.paid)} tone="success.main" /></Grid>
      </Grid>

      <CommissionDefaultsCard />

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mb: 1.5 }}>
        <TextField
          size="small" placeholder="Recipient, deal or customer" value={q}
          onChange={(e) => { setQ(e.target.value); pg.setPage(0); }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> }}
          sx={{ minWidth: 260 }}
        />
        <TextField select size="small" label="Status" value={status} sx={{ minWidth: 180 }}
          onChange={(e) => { setStatus(e.target.value); pg.setPage(0); }}
        >
          <MenuItem value="">All</MenuItem>
          {STATUSES.map((s) => <MenuItem key={s} value={s}>{commissionStatusLabel(s)}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Recipient" value={recipientType} sx={{ minWidth: 160 }}
          onChange={(e) => { setRecipientType(e.target.value); pg.setPage(0); }}
        >
          <MenuItem value="">All</MenuItem>
          {Object.entries(RECIPIENT_LABEL).map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
        </TextField>
      </Stack>

      {error ? (
        <LoadError what="the commission entries" error={error} onRetry={load} />
      ) : loading ? (
        <TableSkeleton rows={6} />
      ) : !rows.length ? (
        <EmptyState title="No commission entries yet" message="An entry appears here once a deal has one — usually when it becomes a Sold Deal." />
      ) : (
        <Paper variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Deal</TableCell>
                <TableCell>Customer</TableCell>
                <TableCell>Recipient</TableCell>
                <TableCell>Type</TableCell>
                <TableCell>Basis</TableCell>
                <TableCell align="right">Rate</TableCell>
                <TableCell align="right">Amount</TableCell>
                <TableCell>Status</TableCell>
                <TableCell>Calculated</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {pg.pageRows.map((r) => (
                <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpenDeal(r.bookingId)}>
                  <TableCell>{r.bookingNo}</TableCell>
                  <TableCell>{r.customerName ?? r.dealName ?? '—'}</TableCell>
                  <TableCell>{r.recipientName}</TableCell>
                  <TableCell>{RECIPIENT_LABEL[r.recipientType as RecipientType] ?? statusLabel(r.recipientType)}</TableCell>
                  <TableCell>{BASIS_LABEL[r.basisType as BasisType] ?? r.basisType}</TableCell>
                  <TableCell align="right">{r.ratePct != null ? `${r.ratePct}%` : 'fixed'}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700, color: r.amount < 0 ? 'error.main' : 'inherit' }}>
                    {formatMoney(r.amount)}
                  </TableCell>
                  <TableCell><Chip size="small" label={commissionStatusLabel(r.status)} color={statusColor(r.status)} /></TableCell>
                  <TableCell>{formatDate(r.calculatedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <TablePager {...pg.pager} />
        </Paper>
      )}

      <Drawer
        anchor="right" open={!!openDeal} onClose={() => setOpenDeal(null)}
        PaperProps={{ sx: { width: { xs: '100%', md: 900 }, p: 2 } }}
      >
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
          <Typography variant="h6" fontWeight={800}>Commission</Typography>
          <IconButton onClick={() => setOpenDeal(null)} aria-label="Close"><CloseRoundedIcon /></IconButton>
        </Stack>
        {openDeal && <DealCommissionPanel dealId={openDeal} canReview={canReview} canApprove={canApprove} showHeader />}
      </Drawer>
    </Box>
  );
}
