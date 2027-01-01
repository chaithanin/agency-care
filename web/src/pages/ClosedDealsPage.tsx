import { useEffect, useMemo, useState } from 'react';
import {
  Box, Typography, Paper, Grid, Stack, TextField, MenuItem, Button, Chip, Tooltip,
  Table, TableHead, TableRow, TableCell, TableBody, InputAdornment,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import { api, errMsg } from '../api/client';
import TruncatedNotice from '../components/TruncatedNotice';
import { RowNoCell, RowNoHead } from '../components/RowNo';
import { useAuth } from '../auth/AuthContext';
import { useIsManagement } from '../auth/managementAccess';
import SoldReport from '../components/booking/SoldReport';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import TablePager from '../components/TablePager';
import PersonChip from '../components/PersonChip';
import StaffName from '../components/StaffName';
import { TableSkeleton } from '../components/Skeletons';
import { confirmAction } from '../components/confirm';
import { toast } from '../components/toast';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import { statusColor, statusLabel } from '../utils/status';
import { formatDate, formatMoney } from '../utils/format';
import { ExportOnly } from '../auth/exportAccess';

interface ClosedDeal {
  id: string; bookingNo: string; dealName?: string | null; stage: string; outcome: 'won' | 'lost';
  customerName?: string | null; customerPhone?: string | null; agencyName?: string | null;
  saleName?: string | null; closerName?: string | null; projectName?: string | null;
  salePhotoUrl?: string | null; closerPhotoUrl?: string | null;
  nationality?: string | null;
  units: number; value: number; reason?: string | null; closedAt?: string | null; createdAt?: string | null;
  unit?: string | null;
  /** What Mango holds for this deal (owner, 2026-10-26). See `mangoStatusLabel` for each state. */
  mango?: MangoMatch;
}

type MatchStatus = 'matched' | 'cancelled_in_mango' | 'amount_differs' | 'not_in_mango' | 'mango_unavailable';

interface MangoMatch {
  status: MatchStatus;
  on: 'contract_number' | 'project_and_unit' | 'unit_only' | null;
  docno: string | null;
  contractNumber: string | null;
  mangoNetAmount: number | null;
  mangoSaleName: string | null;
  contractDate: string | null;
  transferDate: string | null;
  amountDiff: number | null;
}

interface MangoSide {
  connected: boolean;
  rows: number;
  lastSyncedAt?: string | null;
  summary: Record<MatchStatus, number> & { mangoOnly: number };
  only: {
    maincode: string; docno: string; contractNumber: string | null; projectName: string | null;
    room: string | null; customerName: string | null; saleName: string | null;
    netAmount: number | null; contractDate: string | null; transferDate: string | null;
  }[];
  onlyTruncated: boolean;
  basis: string;
  onlyBasis?: string;
}

/**
 * `mango_unavailable` says nothing about the deal — it says Mango has no rows to compare against.
 * Keeping it a separate state from `not_in_mango` is the whole point: otherwise one broken
 * integration reads as a finding on every line.
 */
const MANGO_LABEL: Record<MatchStatus, { label: string; color: 'success' | 'error' | 'warning' | 'default' }> = {
  matched: { label: 'In Mango', color: 'success' },
  cancelled_in_mango: { label: 'Cancelled in Mango', color: 'error' },
  amount_differs: { label: 'Amount differs', color: 'warning' },
  not_in_mango: { label: 'Not in Mango', color: 'warning' },
  mango_unavailable: { label: 'Mango unavailable', color: 'default' },
};

const MATCHED_ON_LABEL: Record<string, string> = {
  contract_number: 'matched on contract/booking number',
  project_and_unit: 'matched on project + unit',
  unit_only: 'matched on unit alone — only one Mango row carries it',
};
// A2 — `value` is the SALES total; a closed lease is counted beside it, never inside it
interface Stats { total: number; won: number; lost: number; value: number; rentalValue: number; rentalDeals: number; units: number }

const fmtMoney = (v?: number) => formatMoney(v != null ? Number(v) : 0);
const fmtDate = (s?: string | null) => formatDate(s);
// CSV export keeps its numeric DD/MM/YYYY dates (spreadsheet-friendly)
const csvDate = (s?: string | null) => (s ? new Date(s).toLocaleDateString('en-GB') : '');

/** `embedded`: shown as the Sold Deals tab of Booking, which owns the page title. */
export default function ClosedDealsPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { user } = useAuth();
  const canManage = ['admin', 'super_admin', 'manager'].includes(user?.role ?? '');
  // #37: the sales report is management's; a seller on this tab sees their own deals below it
  const management = useIsManagement();
  const [items, setItems] = useState<ClosedDeal[]>([]);
  const [stats, setStats] = useState<Stats>({ total: 0, won: 0, lost: 0, value: 0, rentalValue: 0, rentalDeals: 0, units: 0 });
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [loadErr, setLoadErr] = useState<string | null>(null);
  // The list reads at most `cap` deals and the stats above are summed from THOSE
  const [capped, setCapped] = useState<{ truncated: boolean; cap: number }>({ truncated: false, cap: 3000 });
  const [mango, setMango] = useState<MangoSide | null>(null);
  const [q, setQ] = usePageState('closedDeals.q', '');
  const [status, setStatus] = usePageState<'won' | 'lost' | 'all'>('closedDeals.status', 'won');
  const [project, setProject] = usePageState('closedDeals.project', '');
  const [projectOptions, setProjectOptions] = useState<string[]>([]);
  const [from, setFrom] = usePageState('closedDeals.from', '');
  // Nationality (owner, 2026-10-02): the field has been on the customer since September and could
  // never be searched on. Only the nationalities actually recorded are offered — the full country
  // list would be two hundred choices for about a dozen real ones.
  const [nationality, setNationality] = usePageState('closedDeals.nationality', '');
  const [nationalityOptions, setNationalityOptions] = useState<string[]>([]);
  useEffect(() => {
    api.get<string[]>('/bookings/unit-projects').then((r) => setProjectOptions(r.data ?? [])).catch(() => {});
    api.get<string[]>('/deals/nationalities').then((r) => setNationalityOptions(r.data ?? [])).catch(() => {});
  }, []);
  const [to, setTo] = usePageState('closedDeals.to', '');

  const load = () => {
    setLoading(true); setErr(''); setLoadErr(null);
    const params: Record<string, string> = { status };
    if (q.trim()) params.q = q.trim();
    if (project) params.project = project;
    if (nationality) params.nationality = nationality;
    if (from) params.from = from;
    if (to) params.to = to;
    api.get<{ items: ClosedDeal[]; stats: Stats; mango?: MangoSide; truncated?: boolean; cap?: number }>('/deals/closed', { params })
      .then((r) => {
        setItems(r.data.items ?? []); setStats(r.data.stats);
        setMango(r.data.mango ?? null);
        setCapped({ truncated: !!r.data.truncated, cap: r.data.cap ?? 3000 });
      })
      .catch((e) => setLoadErr(errMsg(e)))
      .finally(() => setLoading(false));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  // Every filter that the server applies has to be listed here. `project` was sent to the server
  // from the day it was added and was missing from this list, so changing it refetched nothing and
  // nothing filtered it on this side either: the Project filter simply did nothing until some other
  // filter happened to change. Found 2026-10-02 while adding nationality beside it.
  useEffect(() => { load(); }, [status, from, to, project, nationality]);

  const restore = async (d: ClosedDeal) => {
    if (!(await confirmAction({ title: `Restore "${d.dealName ?? d.bookingNo}"?`, message: 'The deal moves back into the pipeline as Open.', confirmLabel: 'Restore' }))) return;
    try { await api.post(`/deals/closed/${d.id}/restore`); load(); }
    catch (e) { toast.error(errMsg(e)); }
  };

  const shown = useMemo(() => {
    const w = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!w.length) return items;
    return items.filter((d) => w.every((t) => `${d.dealName ?? ''} ${d.customerName ?? ''} ${d.bookingNo} ${d.agencyName ?? ''} ${d.saleName ?? ''} ${d.nationality ?? ''}`.toLowerCase().includes(t)));
  }, [items, q]);
  const pg = usePagination(shown, 'closed-deals');
  // Drives which empty state is shown, so it has to name every filter — otherwise a search that
  // found nothing because of the project reads as "no closed deals yet".
  const filtersActive = !!(q.trim() || from || to || project || nationality || status !== 'won');

  const exportCsv = () => {
    const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    // The Mango columns are exported too: a reconciliation nobody can take into a spreadsheet is a
    // reconciliation that gets re-done by hand.
    const head = ['Booking No', 'Deal', 'Outcome', 'Customer', 'Phone', 'Nationality', 'Agency', 'Sale', 'Closer', 'Project', 'Unit', 'Units', 'Value', 'Mango Status', 'Mango Contract', 'Mango Net', 'Mango Transferred', 'Closed Date'];
    const lines = shown.map((d) => [
      d.bookingNo, d.dealName, d.outcome, d.customerName, d.customerPhone, d.nationality,
      d.agencyName, d.saleName, d.closerName, d.projectName, d.unit, d.units, d.value,
      d.mango ? MANGO_LABEL[d.mango.status].label : '',
      d.mango?.contractNumber ?? '', d.mango?.mangoNetAmount ?? '', csvDate(d.mango?.transferDate),
      csvDate(d.closedAt),
    ].map(esc).join(','));
    const csv = '﻿' + [head.join(','), ...lines].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a'); a.href = url; a.download = 'closed-deals.csv'; a.click(); URL.revokeObjectURL(url);
  };

  const Stat = ({ label, value, color }: { label: string; value: string; color: string }) => (
    <Grid item xs={6} md={3}>
      <Paper variant="outlined" sx={{ p: 1.5, borderLeft: `4px solid ${color}` }}>
        <Typography variant="h5" fontWeight={800}>{value}</Typography>
        <Typography variant="caption" color="text.secondary">{label}</Typography>
      </Paper>
    </Grid>
  );

  return (
    <Box sx={{ p: embedded ? 0 : { xs: 1.5, md: 3 } }}>
      {!embedded && <Typography variant="h5" fontWeight={800} sx={{ mb: 2 }}>🏆 Sold Deals</Typography>}

      {management && <SoldReport />}

      {capped.truncated && <TruncatedNotice cap={capped.cap} what="closed deals" />}

      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        <Stat label="Won deals" value={String(stats.won)} color="#22C55E" />
        <Stat label="Sales value (won)" value={fmtMoney(stats.value)} color="#0369A1" />
        <Stat label="Units (won)" value={String(stats.units)} color="#7E57C2" />
        <Stat label="Lost / Cancelled" value={String(stats.lost)} color="#EF4444" />
        {/* A2 — only appears when there are rentals, so nothing changes for a company with none */}
        {!!stats.rentalDeals && (
          <Stat label={`Rental value (${stats.rentalDeals} won)`} value={fmtMoney(stats.rentalValue)} color="#0891B2" />
        )}
      </Grid>

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mb: 2 }} alignItems={{ sm: 'center' }}>
        <TextField size="small" placeholder="Search deal / customer / phone / email / unit / tag…" value={q} onChange={(e) => setQ(e.target.value)}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} sx={{ minWidth: 240 }} />
        <TextField size="small" select label="Outcome" value={status} onChange={(e) => setStatus(e.target.value as any)} sx={{ minWidth: 140 }}>
          <MenuItem value="won">Won</MenuItem>
          <MenuItem value="lost">Lost / Cancelled</MenuItem>
          <MenuItem value="all">All closed</MenuItem>
        </TextField>
        <TextField size="small" select label="Project" value={project} onChange={(e) => setProject(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="">All projects</MenuItem>
          {projectOptions.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
        </TextField>
        <TextField size="small" select label="Nationality" value={nationality} onChange={(e) => setNationality(e.target.value)} sx={{ minWidth: 160 }}
          helperText={nationalityOptions.length ? undefined : 'None recorded yet'}>
          <MenuItem value="">All nationalities</MenuItem>
          {nationalityOptions.map((n) => <MenuItem key={n} value={n}>{n}</MenuItem>)}
        </TextField>
        <TextField size="small" type="date" label="Closed from" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
        <TextField size="small" type="date" label="to" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
        <Box flexGrow={1} />
        <ExportOnly><Button variant="outlined" onClick={exportCsv} disabled={!shown.length}>Export CSV</Button></ExportOnly>
      </Stack>

      {err && <Typography color="error" sx={{ mb: 1 }}>{err}</Typography>}

      {/* Mango's own health, said plainly. Without this, "Not in Mango" on every line looks like a
          hundred reconciliation findings when it is in fact one broken integration. */}
      {mango && (mango.rows === 0 || !mango.connected) && (
        <Paper variant="outlined" sx={{ p: 1.5, mb: 1.5, borderLeft: '4px solid', borderColor: 'warning.main' }}>
          <Typography variant="body2" fontWeight={700}>Mango figures are not available</Typography>
          <Typography variant="caption" color="text.secondary">
            {!mango.connected
              ? 'Mango credentials are not set on this service, so no Mango figure can appear here.'
              : 'Mango is connected but the cached table is empty — the nightly read has not delivered any rows yet.'}
            {' '}The Mango column below says “unavailable” rather than claiming these deals are missing from Mango.
          </Typography>
        </Paper>
      )}
      {mango && mango.rows > 0 && (
        <Paper variant="outlined" sx={{ p: 1.5, mb: 1.5 }}>
          <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">
            <Typography variant="body2" fontWeight={700}>Against Mango:</Typography>
            <Chip size="small" color="success" variant="outlined" label={`${mango.summary.matched} in Mango`} />
            {mango.summary.amount_differs > 0 && <Chip size="small" color="warning" label={`${mango.summary.amount_differs} amount differs`} />}
            {mango.summary.cancelled_in_mango > 0 && <Chip size="small" color="error" label={`${mango.summary.cancelled_in_mango} cancelled in Mango`} />}
            {mango.summary.not_in_mango > 0 && <Chip size="small" color="warning" variant="outlined" label={`${mango.summary.not_in_mango} not in Mango`} />}
            {mango.summary.mangoOnly > 0 && <Chip size="small" color="error" variant="outlined" label={`${mango.summary.mangoOnly} in Mango with no deal here`} />}
            <Box sx={{ flex: 1 }} />
            <Typography variant="caption" color="text.secondary">
              {mango.rows.toLocaleString('en-US')} Mango rows
              {mango.lastSyncedAt ? ` · read ${fmtDate(mango.lastSyncedAt)}` : ' · never read'}
            </Typography>
          </Stack>
          <Typography variant="caption" color="text.secondary" display="block" mt={0.75}>{mango.basis}</Typography>
        </Paper>
      )}

      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        {/* the number, 14 headers now that Mango is two of them, plus the Restore column for managers */}
        {loading ? (
          <Table size="small"><TableBody><TableSkeleton cols={canManage ? 16 : 15} /></TableBody></Table>
        ) : loadErr ? (
          <Box sx={{ px: 1.5 }}><LoadError what="closed deals" error={loadErr} onRetry={load} /></Box>
        ) : shown.length === 0 ? (
          filtersActive ? (
            <EmptyState title="No matching closed deals" message="Try a wider date range, another outcome, or clear the search." />
          ) : (
            <EmptyState title="No closed deals yet" message="Deals appear here once they are won or lost in the pipeline." />
          )
        ) : (<>
          <Table size="small">
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                <RowNoHead />
                {['Booking No', 'Deal', 'Outcome', 'Customer', 'Nationality', 'Agency', 'Sale', 'Closer', 'Units', 'Value', 'Mango', 'Mango value', 'Reason', 'Closed'].map((h) => <TableCell key={h}>{h}</TableCell>)}
                {canManage && <TableCell />}
              </TableRow>
            </TableHead>
            <TableBody>
              {/* numbered over the whole list, not from 1 on each page — the last number is the count found */}
              {pg.pageRows.map((d, i) => (
                <TableRow key={d.id} hover>
                  <RowNoCell n={pg.pager.page * pg.pager.rowsPerPage + i + 1} />
                  <TableCell>{d.bookingNo}</TableCell>
                  <TableCell>{d.dealName ?? '—'}</TableCell>
                  <TableCell><Chip size="small" label={statusLabel(d.outcome)} color={statusColor(d.outcome)} variant="outlined" /></TableCell>
                  <TableCell>{d.customerName ?? '—'}</TableCell>
                  <TableCell>
                    {d.nationality
                      ? <Chip size="small" label={d.nationality} variant="outlined" />
                      : <Typography variant="caption" color="text.disabled">Not set</Typography>}
                  </TableCell>
                  <TableCell>{d.agencyName ?? '—'}</TableCell>
                  <TableCell><PersonChip name={d.saleName} photoUrl={d.salePhotoUrl} /></TableCell>
                  <TableCell><PersonChip name={d.closerName} photoUrl={d.closerPhotoUrl} /></TableCell>
                  <TableCell align="right">{d.units}</TableCell>
                  <TableCell align="right">{fmtMoney(d.value)}</TableCell>
                  {/* How this matched is on the tooltip, not hidden: a match on a unit number
                      alone is weaker evidence than a contract number, and a reader deciding
                      whether to trust the row deserves to know which it was. */}
                  <TableCell>
                    {d.mango ? (
                      <Tooltip title={[
                        d.mango.on ? MATCHED_ON_LABEL[d.mango.on] : '',
                        d.mango.contractNumber ? `Mango contract ${d.mango.contractNumber}` : '',
                        d.mango.docno ? `doc ${d.mango.docno}` : '',
                        d.mango.mangoSaleName ? `Mango seller: ${d.mango.mangoSaleName}` : '',
                        d.mango.transferDate ? `transferred ${fmtDate(d.mango.transferDate)}` : '',
                      ].filter(Boolean).join(' · ') || MANGO_LABEL[d.mango.status].label}>
                        <Chip size="small" variant="outlined"
                          color={MANGO_LABEL[d.mango.status].color}
                          label={MANGO_LABEL[d.mango.status].label} />
                      </Tooltip>
                    ) : '—'}
                  </TableCell>
                  <TableCell align="right">
                    {d.mango?.mangoNetAmount != null ? (
                      <>
                        {fmtMoney(d.mango.mangoNetAmount)}
                        {d.mango.status === 'amount_differs' && d.mango.amountDiff != null && (
                          <Typography variant="caption" color="warning.main" display="block">
                            {d.mango.amountDiff > 0 ? '+' : ''}{fmtMoney(d.mango.amountDiff)} here
                          </Typography>
                        )}
                      </>
                    ) : '—'}
                  </TableCell>
                  <TableCell><Typography variant="caption" color="text.secondary">{d.reason ?? '—'}</Typography></TableCell>
                  <TableCell>{fmtDate(d.closedAt)}</TableCell>
                  {canManage && <TableCell><Button size="small" onClick={() => restore(d)}>Restore</Button></TableCell>}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <TablePager {...pg.pager} />
        </>)}
      </Paper>

      {/* Sold in Mango with no deal here to claim it. The same shape as an unmatched booking event:
          money taken with nobody credited. Cancelled Mango rows are excluded — a cancelled sale we
          never recorded is not a missed sale, it is a sale that did not happen. */}
      {mango && mango.only.length > 0 && (
        <Paper variant="outlined" sx={{ mt: 2, overflowX: 'auto' }}>
          <Box sx={{ p: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Typography fontWeight={700}>In Mango, with no deal here ({mango.summary.mangoOnly})</Typography>
            {/* The caption has to say what Mango IS, or this list reads as an accusation: most of
                these are ordinary direct sales Agency Care was never asked to track. */}
            <Typography variant="caption" color="text.secondary">
              {mango.onlyBasis ?? 'Mango sales from around this period that nothing on this page matches.'}
              {mango.onlyTruncated ? ' Showing the first 200.' : ''}
            </Typography>
          </Box>
          <Table size="small">
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                {['Company', 'Contract', 'Project', 'Room', 'Customer', 'Mango seller', 'Net amount', 'Contract date', 'Transferred'].map((h) => <TableCell key={h}>{h}</TableCell>)}
              </TableRow>
            </TableHead>
            <TableBody>
              {mango.only.map((r) => (
                <TableRow key={`${r.maincode}/${r.docno}`} hover>
                  <TableCell>{r.maincode}</TableCell>
                  <TableCell>{r.contractNumber ?? '—'}</TableCell>
                  <TableCell>{r.projectName ?? '—'}</TableCell>
                  <TableCell>{r.room ?? '—'}</TableCell>
                  <TableCell>{r.customerName ?? '—'}</TableCell>
                  {/* Mango's own seller name - no Agency Care id, so name only. */}
                  <TableCell><StaffName name={r.saleName} /></TableCell>
                  <TableCell align="right">{r.netAmount != null ? fmtMoney(r.netAmount) : '—'}</TableCell>
                  <TableCell>{fmtDate(r.contractDate)}</TableCell>
                  <TableCell>{fmtDate(r.transferDate)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      )}
    </Box>
  );
}
