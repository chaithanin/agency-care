import { useEffect, useMemo, useState } from 'react';
import {
  Box, Typography, Paper, Grid, Stack, TextField, MenuItem, Button, Chip,
  Table, TableHead, TableRow, TableCell, TableBody, InputAdornment,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import { api, errMsg } from '../api/client';
import TruncatedNotice from '../components/TruncatedNotice';
import { useAuth } from '../auth/AuthContext';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import TablePager from '../components/TablePager';
import PersonChip from '../components/PersonChip';
import { TableSkeleton } from '../components/Skeletons';
import { confirmAction } from '../components/confirm';
import { toast } from '../components/toast';
import { usePagination } from '../hooks/usePagination';
import { statusColor, statusLabel } from '../utils/status';
import { formatDate, formatMoney } from '../utils/format';

interface ClosedDeal {
  id: string; bookingNo: string; dealName?: string | null; stage: string; outcome: 'won' | 'lost';
  customerName?: string | null; customerPhone?: string | null; agencyName?: string | null;
  saleName?: string | null; closerName?: string | null; projectName?: string | null;
  salePhotoUrl?: string | null; closerPhotoUrl?: string | null;
  nationality?: string | null;
  units: number; value: number; reason?: string | null; closedAt?: string | null; createdAt?: string | null;
}
// A2 — `value` is the SALES total; a closed lease is counted beside it, never inside it
interface Stats { total: number; won: number; lost: number; value: number; rentalValue: number; rentalDeals: number; units: number }

const fmtMoney = (v?: number) => formatMoney(v != null ? Number(v) : 0);
const fmtDate = (s?: string | null) => formatDate(s);
// CSV export keeps its numeric DD/MM/YYYY dates (spreadsheet-friendly)
const csvDate = (s?: string | null) => (s ? new Date(s).toLocaleDateString('en-GB') : '');

export default function ClosedDealsPage() {
  const { user } = useAuth();
  const canManage = ['admin', 'super_admin', 'manager'].includes(user?.role ?? '');
  const [items, setItems] = useState<ClosedDeal[]>([]);
  const [stats, setStats] = useState<Stats>({ total: 0, won: 0, lost: 0, value: 0, rentalValue: 0, rentalDeals: 0, units: 0 });
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [loadErr, setLoadErr] = useState<string | null>(null);
  // The list reads at most `cap` deals and the stats above are summed from THOSE
  const [capped, setCapped] = useState<{ truncated: boolean; cap: number }>({ truncated: false, cap: 3000 });
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'won' | 'lost' | 'all'>('won');
  const [project, setProject] = useState('');
  const [projectOptions, setProjectOptions] = useState<string[]>([]);
  const [from, setFrom] = useState('');
  // Nationality (owner, 2026-10-02): the field has been on the customer since September and could
  // never be searched on. Only the nationalities actually recorded are offered — the full country
  // list would be two hundred choices for about a dozen real ones.
  const [nationality, setNationality] = useState('');
  const [nationalityOptions, setNationalityOptions] = useState<string[]>([]);
  useEffect(() => {
    api.get<string[]>('/bookings/unit-projects').then((r) => setProjectOptions(r.data ?? [])).catch(() => {});
    api.get<string[]>('/deals/nationalities').then((r) => setNationalityOptions(r.data ?? [])).catch(() => {});
  }, []);
  const [to, setTo] = useState('');

  const load = () => {
    setLoading(true); setErr(''); setLoadErr(null);
    const params: Record<string, string> = { status };
    if (q.trim()) params.q = q.trim();
    if (project) params.project = project;
    if (nationality) params.nationality = nationality;
    if (from) params.from = from;
    if (to) params.to = to;
    api.get<{ items: ClosedDeal[]; stats: Stats; truncated?: boolean; cap?: number }>('/deals/closed', { params })
      .then((r) => {
        setItems(r.data.items ?? []); setStats(r.data.stats);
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
    const head = ['Booking No', 'Deal', 'Outcome', 'Customer', 'Phone', 'Nationality', 'Agency', 'Sale', 'Closer', 'Project', 'Units', 'Value', 'Closed Date'];
    const lines = shown.map((d) => [d.bookingNo, d.dealName, d.outcome, d.customerName, d.customerPhone, d.nationality, d.agencyName, d.saleName, d.closerName, d.projectName, d.units, d.value, csvDate(d.closedAt)].map(esc).join(','));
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
    <Box sx={{ p: { xs: 1.5, md: 3 } }}>
      <Typography variant="h5" fontWeight={800} sx={{ mb: 2 }}>🏆 Sold Deals</Typography>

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
        <Button variant="outlined" onClick={exportCsv} disabled={!shown.length}>Export CSV</Button>
      </Stack>

      {err && <Typography color="error" sx={{ mb: 1 }}>{err}</Typography>}

      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        {loading ? (
          <Table size="small"><TableBody><TableSkeleton cols={canManage ? 13 : 12} /></TableBody></Table>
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
                {['Booking No', 'Deal', 'Outcome', 'Customer', 'Nationality', 'Agency', 'Sale', 'Closer', 'Units', 'Value', 'Reason', 'Closed'].map((h) => <TableCell key={h}>{h}</TableCell>)}
                {canManage && <TableCell />}
              </TableRow>
            </TableHead>
            <TableBody>
              {pg.pageRows.map((d) => (
                <TableRow key={d.id} hover>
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
    </Box>
  );
}
