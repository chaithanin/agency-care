import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Box, Button, Chip, Drawer, Grid, IconButton, InputAdornment, MenuItem, Paper, Stack, Table,
  TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import RefreshIcon from '@mui/icons-material/Refresh';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import { paymentsApi, type OutstandingDeal } from '../api/payments';
import { errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { useIsManagement } from '../auth/managementAccess';
import DealPaymentsPanel from '../components/DealPaymentsPanel';
import EmptyState from '../components/EmptyState';
import FromToDates from '../components/FromToDates';
import PeopleFilterSelect from '../components/PeopleFilterSelect';
import LoadError from '../components/LoadError';
import TablePager from '../components/TablePager';
import { TableSkeletonBlock } from '../components/Skeletons';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import { usePageScope } from '../components/pageBar/PageScope';
import { formatDate, formatMoney } from '../utils/format';
import { NO_DATES, byPeople, chosenDates, datesApply, onDates, peopleOf, projectsOf, type FromTo } from '../utils/listFilters';
import { statusColor, statusLabel } from '../utils/status';

// Phase 2 — Payments: every deal that still owes money, worst first. Opening one shows the same
// panel the deal page shows, so there is one schedule and one set of figures, not two.

const STATUSES = ['overdue', 'partial', 'pending', 'upcoming', 'future', 'paid', 'refunded'];

function Tile({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <Paper sx={{ p: 2, borderRadius: 2, height: '100%' }}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="h5" fontWeight={800} sx={{ color: tone ?? 'text.primary', mt: 0.5 }}>{value}</Typography>
    </Paper>
  );
}

export default function PaymentsPage() {
  const { user } = useAuth();
  const canEdit = ['manager', 'admin', 'super_admin'].includes(String(user?.role));
  const [params, setParams] = useSearchParams();

  const [rows, setRows] = useState<OutstandingDeal[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [q, setQ] = usePageState('payments.q', '', { url: 'q' });
  const [status, setStatus] = usePageState('payments.status', '', { url: 'status' });
  const [openDeal, setOpenDeal] = useState<string | null>(params.get('deal'));
  // #40: the next due day From–To, a project and, for management, the sellers. Every deal with a
  // schedule is already here, so they narrow in the browser; empty, they narrow nothing.
  const management = useIsManagement();
  const [dates, setDates] = usePageState<FromTo>('payments.dates', NO_DATES);
  const [project, setProject] = usePageState('payments.project', '', { url: 'project' });
  const [sellers, setSellers] = usePageState<string[]>('payments.sellers', []);
  const range = useMemo(() => chosenDates(dates), [dates]);
  const projects = useMemo(() => projectsOf(rows, (r) => r.projectName), [rows]);
  const sellerOptions = useMemo(() => peopleOf(rows, (r) => ({ id: r.sellerId, name: r.sellerName })), [rows]);
  // the Dates and Seller of the phone bar are this page's (owner, 2026-12-30)
  usePageScope({
    dates: { value: dates, set: setDates },
    seller: management ? { people: sellerOptions, current: sellers, set: (id) => setSellers(id ? [id] : []) } : undefined,
  });
  const shown = useMemo(() => rows.filter((r) => onDates(r.nextDue?.dueDate, range)
    && (!project || r.projectName === project)
    && byPeople(r.sellerId, management ? sellers : [])), [rows, range, project, sellers, management]);
  const narrowed = datesApply(range) || !!project || (management && sellers.length > 0);
  const clearNarrowing = () => { setDates(NO_DATES); setProject(''); setSellers([]); pg.setPage(0); };
  const pg = usePagination(shown, 'payments');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await paymentsApi.outstanding({ q: q || undefined, status: status || undefined }));
      setError('');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [q, status]);

  useEffect(() => { void load(); }, [load]);

  // ?q= and ?status= are written by their usePageState
  useEffect(() => {
    const next = new URLSearchParams(params);
    openDeal ? next.set('deal', openDeal) : next.delete('deal');
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openDeal]);

  const totals = useMemo(() => shown.reduce(
    (a, r) => ({
      total: a.total + r.total,
      paid: a.paid + r.paid,
      outstanding: a.outstanding + r.outstanding,
      overdue: a.overdue + r.overdue,
    }),
    { total: 0, paid: 0, outstanding: 0, overdue: 0 },
  ), [shown]);

  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}>
        <Box>
          <Typography variant="h5" fontWeight={800}>Payments</Typography>
          <Typography variant="body2" color="text.secondary">
            Customer payment schedules. Agency deposits stay on Deposit Tracking.
          </Typography>
        </Box>
        <Button startIcon={<RefreshIcon />} onClick={load}>Refresh</Button>
      </Stack>

      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        <Grid item xs={6} md={3}><Tile label="Scheduled" value={formatMoney(totals.total)} /></Grid>
        <Grid item xs={6} md={3}><Tile label="Paid" value={formatMoney(totals.paid)} tone="success.main" /></Grid>
        <Grid item xs={6} md={3}><Tile label="Outstanding" value={formatMoney(totals.outstanding)} /></Grid>
        <Grid item xs={6} md={3}><Tile label="Overdue" value={formatMoney(totals.overdue)} tone={totals.overdue ? 'error.main' : undefined} /></Grid>
      </Grid>

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mb: 1.5 }}>
        <TextField
          size="small" placeholder="Deal, customer or number" value={q}
          onChange={(e) => { setQ(e.target.value); pg.setPage(0); }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> }}
          sx={{ minWidth: 260 }}
        />
        <TextField
          select size="small" label="Payment status" value={status}
          onChange={(e) => { setStatus(e.target.value); pg.setPage(0); }}
          sx={{ minWidth: 180 }}
        >
          <MenuItem value="">All</MenuItem>
          {STATUSES.map((s) => <MenuItem key={s} value={s}>{statusLabel(s)}</MenuItem>)}
        </TextField>
        <TextField
          select size="small" label="Project" value={project}
          onChange={(e) => { setProject(e.target.value); pg.setPage(0); }}
          sx={{ minWidth: 160 }}
        >
          <MenuItem value="">All</MenuItem>
          {projects.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
        </TextField>
        {management && (
          <PeopleFilterSelect label="Seller" allLabel="All sellers" noun="seller" people={sellerOptions}
            value={sellers} onChange={(v) => { setSellers(v); pg.setPage(0); }} />
        )}
      </Stack>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
        <FromToDates what="Next due" value={dates} onChange={(v) => { setDates(v); pg.setPage(0); }} backwards={range === 'backwards'} />
        {narrowed && !loading && (
          <Typography variant="body2" color="text.secondary" role="status">{shown.length} of {rows.length} deals</Typography>
        )}
      </Stack>

      {error ? (
        <LoadError what="the payment list" error={error} onRetry={load} />
      ) : loading ? (
        <TableSkeletonBlock rows={6} />
      ) : !rows.length ? (
        <EmptyState title="No payment schedules yet" message="A deal appears here once it has a payment schedule." />
      ) : !shown.length ? (
        <EmptyState title="No deal matches these filters" message="Nothing is due on these dates, or for this project or seller."
          onCreate={clearNarrowing} createLabel="Clear the filters" />
      ) : (
        <Paper variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Deal</TableCell>
                <TableCell>Customer</TableCell>
                <TableCell>Project</TableCell>
                <TableCell>Next due</TableCell>
                <TableCell align="right">Scheduled</TableCell>
                <TableCell align="right">Paid</TableCell>
                <TableCell align="right">Outstanding</TableCell>
                <TableCell align="right">Overdue</TableCell>
                <TableCell>Status</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {pg.pageRows.map((r) => (
                <TableRow
                  key={r.dealId} hover sx={{ cursor: 'pointer' }}
                  onClick={() => setOpenDeal(r.dealId)}
                >
                  <TableCell>{r.bookingNo}</TableCell>
                  <TableCell>{r.customerName ?? r.dealName ?? '—'}</TableCell>
                  <TableCell>{r.projectName ?? '—'}</TableCell>
                  <TableCell>
                    {r.nextDue
                      ? `${r.nextDue.label}${r.nextDue.dueDate ? ` · ${formatDate(r.nextDue.dueDate)}` : ''}`
                      : '—'}
                  </TableCell>
                  <TableCell align="right">{formatMoney(r.total)}</TableCell>
                  <TableCell align="right">{formatMoney(r.paid)}</TableCell>
                  <TableCell align="right">{formatMoney(r.outstanding)}</TableCell>
                  <TableCell align="right" sx={{ color: r.overdue ? 'error.main' : 'inherit', fontWeight: r.overdue ? 700 : 400 }}>
                    {r.overdue ? formatMoney(r.overdue) : '—'}
                  </TableCell>
                  <TableCell>
                    <Chip size="small" label={statusLabel(r.status)} color={statusColor(r.status)} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <TablePager {...pg.pager} />
        </Paper>
      )}

      <Drawer
        anchor="right" open={!!openDeal} onClose={() => setOpenDeal(null)}
        PaperProps={{ sx: { width: { xs: '100%', md: 860 }, p: 2 } }}
      >
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
          <Typography variant="h6" fontWeight={800}>Payment schedule</Typography>
          <IconButton onClick={() => setOpenDeal(null)} aria-label="Close"><CloseRoundedIcon /></IconButton>
        </Stack>
        {openDeal && <DealPaymentsPanel dealId={openDeal} canEdit={canEdit} showHeader />}
      </Drawer>
    </Box>
  );
}
