import { type ReactNode, useCallback, useEffect, useState } from 'react';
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
  type CommissionBucket, type CommissionSummary,
} from '../api/commission';
import CommissionBreakdown, { monthLabel, type BreakdownKind } from '../components/CommissionBreakdown';
import { errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import DealCommissionPanel from '../components/DealCommissionPanel';
import CommissionDefaultsCard from '../components/CommissionDefaultsCard';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import TablePager from '../components/TablePager';
import { TableSkeletonBlock } from '../components/Skeletons';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import { formatDate, formatMoney } from '../utils/format';
import { statusColor, statusLabel } from '../utils/status';
import CommissionViewSwitch, { useCommissionView } from '../components/commission/CommissionViewSwitch';
import MangoSalesCommission from '../components/commission/MangoSalesCommission';

// Phase 3 — every commission entry across deals. Deleted deals and legacy imports never reach this
// list: the server filters them out before the totals are worked out, because a total that counts a
// deleted deal is worse than no total at all.

const STATUSES = ['calculated', 'pending_approval', 'approved', 'ready_for_payment', 'paid', 'on_hold', 'rejected', 'cancelled', 'reversed'];
const EMPTY: CommissionTotals = { total: 0, approved: 0, pending: 0, onHold: 0, paid: 0, byStatus: {} };

/**
 * When the agency's commission falls due (owner's rule, 2026-10-05): a week after the deal's
 * contract date. The date is worked out from the contract date rather than stored, so a corrected
 * contract date corrects this with it.
 *
 * A seller's or closer's line is left blank on purpose — payroll pays those on its own cycle, and a
 * due date beside them would be a figure somebody might act on.
 */
function dueCell(r: CommissionListRow) {
  if (r.dueState === 'not_applicable' || !r.dueState) {
    return <Typography variant="caption" color="text.disabled">—</Typography>;
  }
  if (r.dueState === 'no_contract_date') {
    return (
      <Typography variant="caption" color="text.secondary" title="The deal has no contract date, so the week cannot be counted from anything">
        No contract date
      </Typography>
    );
  }
  const when = r.dueDate ? formatDate(r.dueDate) : '—';
  if (r.dueState === 'overdue') {
    return (
      <Chip size="small" color="error" variant="outlined"
        label={`${when} · ${r.daysOverdue}d late`}
        title={`Due ${when}, a week after the contract date`} />
    );
  }
  if (r.dueState === 'due') {
    return <Chip size="small" color="warning" variant="outlined" label={`${when} · today`} />;
  }
  if (r.dueState === 'paid') {
    return <Typography variant="caption" color="text.secondary">Paid · was due {when}</Typography>;
  }
  return <Typography variant="body2">{when}</Typography>;
}

function Tile({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <Paper sx={{ p: 2, borderRadius: 2, height: '100%' }}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="h5" fontWeight={800} sx={{ color: tone ?? 'text.primary', mt: 0.5 }}>{value}</Typography>
    </Paper>
  );
}

/**
 * Two views (owner, 2026-12-11): the entries recorded on each deal, and - for management - the
 * commission worked out from the Mango sales report (components/commission/MangoSalesCommission).
 */
export default function CommissionsPage() {
  const cv = useCommissionView();
  const switcher = <CommissionViewSwitch {...cv} />;
  return cv.view === 'mango' ? <MangoSalesCommission switcher={switcher} /> : <DealCommissionEntries switcher={switcher} />;
}

function DealCommissionEntries({ switcher }: { switcher: ReactNode }) {
  const { user } = useAuth();
  const canReview = ['manager', 'admin', 'super_admin'].includes(String(user?.role));
  const canApprove = ['admin', 'super_admin'].includes(String(user?.role));
  const [params, setParams] = useSearchParams();

  const [rows, setRows] = useState<CommissionListRow[]>([]);
  const [totals, setTotals] = useState<CommissionTotals>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // Read from the address as before, and now also kept for Back, Forward and a reload (usePageState)
  const [q, setQ] = usePageState('commissions.q', '', { url: 'q' });
  const [status, setStatus] = usePageState('commissions.status', '', { url: 'status' });
  const [recipientType, setRecipientType] = usePageState('commissions.recipientType', '', { url: 'recipientType' });
  // PR 4 — the summary's filters (kept in the URL like the others, so a view can be shared)
  const [project, setProject] = usePageState('commissions.project', '', { url: 'project' });
  const [agencyId, setAgencyId] = usePageState('commissions.agencyId', '', { url: 'agencyId' });
  const [agencyType, setAgencyType] = usePageState('commissions.agencyType', '', { url: 'agencyType' });
  const [lineKind, setLineKind] = usePageState('commissions.lineKind', '', { url: 'lineKind' });
  const [from, setFrom] = usePageState('commissions.from', '', { url: 'from' });
  const [to, setTo] = usePageState('commissions.to', '', { url: 'to' });
  const [summary, setSummary] = useState<CommissionSummary | null>(null);
  const [options, setOptions] = useState<{ projects: string[]; agencies: { id: string; name: string }[] }>({ projects: [], agencies: [] });
  const [openDeal, setOpenDeal] = useState<string | null>(params.get('deal'));
  const pg = usePagination(rows, 'commissions');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const out = await commissionApi.list({
        q: q || undefined,
        status: status || undefined,
        recipientType: recipientType || undefined,
        project: project || undefined,
        agencyId: agencyId || undefined,
        agencyType: agencyType || undefined,
        lineKind: lineKind || undefined,
        from: from || undefined,
        to: to || undefined,
      });
      setRows(out.rows);
      setTotals(out.totals);
      setSummary(out.summary ?? null);
      setOptions(out.options ?? { projects: [], agencies: [] });
      setError('');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [q, status, recipientType, project, agencyId, agencyType, lineKind, from, to]);

  useEffect(() => { void load(); }, [load]);

  const filtered = !!(status || recipientType || project || agencyId || agencyType || lineKind || from || to);
  const clearFilters = () => {
    setStatus(''); setRecipientType(''); setProject(''); setAgencyId(''); setAgencyType(''); setLineKind('');
    setFrom(''); setTo(''); pg.setPage(0);
  };
  // Clicking a row in a breakdown narrows the page to it
  const pickBucket = (kind: BreakdownKind, b: CommissionBucket) => {
    pg.setPage(0);
    if (kind === 'project') setProject(b.key === '—' ? '' : b.key);
    if (kind === 'agency') setAgencyId(b.key === '—' ? '' : b.key);
    if (kind === 'agencyType') setAgencyType(b.key === '—' ? 'none' : b.key);
    if (kind === 'month' && /^\d{4}-\d{2}$/.test(b.key)) {
      const [y, m] = b.key.split('-').map(Number);
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
      setFrom(`${b.key}-01`); setTo(`${b.key}-${String(last).padStart(2, '0')}`);
    }
  };

  useEffect(() => {
    const next = new URLSearchParams(params);
    q ? next.set('q', q) : next.delete('q');
    status ? next.set('status', status) : next.delete('status');
    recipientType ? next.set('recipientType', recipientType) : next.delete('recipientType');
    for (const [k, v] of [['project', project], ['agencyId', agencyId], ['agencyType', agencyType], ['lineKind', lineKind], ['from', from], ['to', to]] as const) {
      v ? next.set(k, v) : next.delete(k);
    }
    openDeal ? next.set('deal', openDeal) : next.delete('deal');
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, status, recipientType, project, agencyId, agencyType, lineKind, from, to, openDeal]);

  return (
    <Box>
      {switcher}
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}>
        <Box>
          <Typography variant="h5" fontWeight={800}>Commission</Typography>
          <Typography variant="body2" color="text.secondary">
            Per-deal entries: the agency's commission and Cash Bonus, and the agency salesperson. Filter, then click any
            row in a breakdown to narrow the page to it.
          </Typography>
        </Box>
        <Button startIcon={<RefreshIcon />} onClick={load}>Refresh</Button>
      </Stack>

      {/* Filters — one row above everything they drive: the tiles, the breakdowns and the list */}
      <Stack direction="row" flexWrap="wrap" useFlexGap gap={1} sx={{ mb: 2 }}>
        <TextField
          size="small" placeholder="Recipient, deal or customer" value={q}
          onChange={(e) => { setQ(e.target.value); pg.setPage(0); }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> }}
          sx={{ minWidth: 240, flex: '1 1 240px' }}
        />
        <TextField select size="small" label="Project" value={project} sx={{ minWidth: 150 }}
          onChange={(e) => { setProject(e.target.value); pg.setPage(0); }}
        >
          <MenuItem value="">All</MenuItem>
          {project && !options.projects.includes(project) && <MenuItem value={project}>{project}</MenuItem>}
          {options.projects.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Agency" value={agencyId} sx={{ minWidth: 170 }}
          onChange={(e) => { setAgencyId(e.target.value); pg.setPage(0); }}
        >
          <MenuItem value="">All</MenuItem>
          {agencyId && !options.agencies.some((a) => a.id === agencyId) && <MenuItem value={agencyId}>Selected agency</MenuItem>}
          {options.agencies.map((a) => <MenuItem key={a.id} value={a.id}>{a.name}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Agency type" value={agencyType} sx={{ minWidth: 140 }}
          onChange={(e) => { setAgencyType(e.target.value); pg.setPage(0); }}
        >
          <MenuItem value="">All</MenuItem>
          <MenuItem value="company">Company</MenuItem>
          <MenuItem value="freelance">Freelance</MenuItem>
          <MenuItem value="none">Type not set</MenuItem>
        </TextField>
        <TextField select size="small" label="Commission type" value={lineKind} sx={{ minWidth: 160 }}
          onChange={(e) => { setLineKind(e.target.value); pg.setPage(0); }}
        >
          <MenuItem value="">All</MenuItem>
          <MenuItem value="commission">Commission</MenuItem>
          <MenuItem value="cash_bonus">Cash Bonus</MenuItem>
        </TextField>
        <TextField select size="small" label="Status" value={status} sx={{ minWidth: 160 }}
          onChange={(e) => { setStatus(e.target.value); pg.setPage(0); }}
        >
          <MenuItem value="">All</MenuItem>
          {STATUSES.map((s) => <MenuItem key={s} value={s}>{commissionStatusLabel(s)}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Recipient" value={recipientType} sx={{ minWidth: 150 }}
          onChange={(e) => { setRecipientType(e.target.value); pg.setPage(0); }}
        >
          <MenuItem value="">All</MenuItem>
          {Object.entries(RECIPIENT_LABEL).map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
        </TextField>
        <TextField size="small" type="date" label="From" value={from} InputLabelProps={{ shrink: true }} sx={{ width: 155 }}
          onChange={(e) => { setFrom(e.target.value); pg.setPage(0); }} />
        <TextField size="small" type="date" label="To" value={to} InputLabelProps={{ shrink: true }} sx={{ width: 155 }}
          onChange={(e) => { setTo(e.target.value); pg.setPage(0); }} />
        {filtered && <Button size="small" onClick={clearFilters}>Clear filters</Button>}
      </Stack>
      {(from || to) && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: -1.5, mb: 1.5 }}>
          Dates are when the entry was created{from && to && from.slice(0, 7) === to.slice(0, 7) ? ` — ${monthLabel(from.slice(0, 7))}` : ''}.
        </Typography>
      )}

      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        <Grid item xs={6} sm={4} md={2}><Tile label="Total Commission" value={formatMoney(totals.total)} /></Grid>
        <Grid item xs={6} sm={4} md={2}><Tile label="Pending" value={formatMoney(totals.pending)} tone="warning.main" /></Grid>
        <Grid item xs={6} sm={4} md={2}><Tile label="Approved" value={formatMoney(totals.approved)} tone="success.main" /></Grid>
        <Grid item xs={6} sm={4} md={2}><Tile label="Paid" value={formatMoney(totals.paid)} tone="success.main" /></Grid>
        <Grid item xs={6} sm={4} md={2}><Tile label="Outstanding (approved, not paid)" value={formatMoney(summary?.outstanding ?? 0)} tone="warning.main" /></Grid>
        <Grid item xs={6} sm={4} md={2}><Tile label="Cash Bonus" value={formatMoney(summary?.cashBonus ?? 0)} /></Grid>
      </Grid>

      {summary && rows.length > 0 && <CommissionBreakdown summary={summary} onPick={pickBucket} />}

      {error ? (
        <LoadError what="the commission entries" error={error} onRetry={load} />
      ) : loading ? (
        <TableSkeletonBlock rows={6} />
      ) : !rows.length ? (
        filtered || q
          ? <EmptyState title="Nothing matches these filters" message="Clear or change a filter to see more entries." />
          : <EmptyState title="No commission entries yet" message="An entry appears here once a deal has one — usually when it becomes a Sold Deal." />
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
                <TableCell>Due to agency</TableCell>
                <TableCell>Calculated</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {pg.pageRows.map((r) => (
                <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpenDeal(r.bookingId)}>
                  <TableCell>{r.bookingNo}</TableCell>
                  <TableCell>{r.customerName ?? r.dealName ?? '—'}</TableCell>
                  <TableCell>{r.recipientName}</TableCell>
                  <TableCell>
                    {RECIPIENT_LABEL[r.recipientType as RecipientType] ?? statusLabel(r.recipientType)}
                    {r.lineKind === 'cash_bonus' && <Chip size="small" variant="outlined" color="secondary" label="Cash Bonus" sx={{ ml: 0.5 }} />}
                  </TableCell>
                  <TableCell>{BASIS_LABEL[r.basisType as BasisType] ?? r.basisType}</TableCell>
                  <TableCell align="right">{r.ratePct != null ? `${r.ratePct}%` : 'fixed'}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700, color: r.amount < 0 ? 'error.main' : 'inherit' }}>
                    {formatMoney(r.amount)}
                  </TableCell>
                  <TableCell><Chip size="small" label={commissionStatusLabel(r.status)} color={statusColor(r.status)} /></TableCell>
                  <TableCell>{dueCell(r)}</TableCell>
                  <TableCell>{formatDate(r.calculatedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <TablePager {...pg.pager} />
        </Paper>
      )}

      <Box sx={{ mt: 3 }}>
        <CommissionDefaultsCard />
      </Box>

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
