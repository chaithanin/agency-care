import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Grid, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead,
  TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as ReTooltip, Legend,
  ComposedChart, Line, ResponsiveContainer, Cell, LabelList,
} from 'recharts';
import { Assessment, CloudSync, Refresh } from '@mui/icons-material';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ExportPdfButton } from '../components/ExportPdfButton';
import DateRangeFilter from '../components/DateRangeFilter';
import EmptyState from '../components/EmptyState';
import StaffName from '../components/StaffName';
import LoadError from '../components/LoadError';
import { CardSkeleton, TableSkeletonBlock } from '../components/Skeletons';
import { formatDate, formatMoney, formatMoneyShort } from '../utils/format';
import { MangoFreshness, mangoReadText } from '../utils/mangoFreshness';
import { businessMonth, businessToday } from '../utils/today';
import { motionProps } from '../components/ui/chartMotion';
import { usePageState } from '../hooks/usePageState';

// ── Types ──────────────────────────────────────────────────────────────────────

interface SellerRow {
  id: string; code: string; name: string;
  visits: number; ohCount: number; calls: number;
  orientation: number; customer: number; holding: number;
  deals: number; dealValue: number; leads: number;
  agenciesBrought: string[];
  visitTarget: number; ohTarget: number; callTarget: number;
  visitAch: number; ohAch: number;
  status: 'Met' | 'Partial' | 'Missed';
  perfScore: number;
}

interface DashData {
  from: string; to: string;
  sellers: SellerRow[];
  totals: {
    totalAgencies: number; totalDeals: number; totalDealValue: number;
    grandVisits: number; grandOh: number; grandCalls: number;
  };
}

/** The sales list (owner, 2026-10-16): one row per deal closed in the period. */
interface SaleRow {
  id: string;
  bookingNo: string | null;
  closedAt: string | null;
  project: string | null;
  unit: string | null;
  roomType: string | null;
  units: number;
  customerName: string | null;
  sellerId: string | null; sellerName: string | null;
  /** The name an import carried when no account is attributed — mapped in Settings. */
  importedSellerName: string | null;
  closerId?: string | null; closerName: string | null;
  agencyName: string | null;
  dealType: 'sale' | 'rental';
  value: number;
}

interface SellerSubtotal {
  sellerId: string | null; sellerName: string;
  deals: number; units: number; salesValue: number; rentalValue: number;
}

/**
 * Who may press "Sync now". The same list as the api's `MANGO_SYNC_ROLES` and checked there too:
 * this only hides a button, it never grants anything.
 */
const MANGO_SYNC_ROLES = ['admin', 'super_admin', 'manager'];

/** Mango RE (MG1–MG4): the sales as the ERP has them (owner, 2026-10-17). */
interface MangoRow {
  maincode: string; docno: string;
  projectName: string | null; room: string | null; building: string | null; roomType: string | null;
  customerName: string | null;
  saleName: string | null; userName: string | null;
  bookDate: string | null; contractDate: string | null; transferDate: string | null;
  netAmount: number;
}

interface MangoData {
  basis: 'book' | 'contract' | 'transfer';
  from: string; to: string;
  status: {
    connected: boolean; companies: string[]; rows: number; lastSyncedAt: string | null; note: string;
    /** Each company's last good read (absent from a server older than 2026-12-10). */
    freshness?: MangoFreshness | null;
  };
  totals: {
    rooms: number; value: number; sellers: number; projects: number; companies: number;
    cancelled: number; cancelledValue: number; noDate: number;
  };
  note: string;
  bySeller: { saleName: string; userName: string | null; rooms: number; value: number; projects: string[] }[];
  byProject: { projectName: string; maincode: string; rooms: number; value: number }[];
  rows: MangoRow[];
}

interface SalesListData {
  from: string; to: string;
  rows: SaleRow[];
  bySeller: SellerSubtotal[];
  totals: {
    deals: number; units: number; salesValue: number; rentalValue: number;
    rentalDeals: number; sellers: number; projects: number;
  };
  basis: string;
}

// ── Helpers ────────────────────────────────────────────────────────────────────

const todayStr = () => businessToday();
const firstOfMonth = () => `${businessMonth()}-01`;
// chart axis ticks / bar labels only — on-screen KPI values use formatMoneyShort
const fmtBaht = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M`
  : n >= 1_000 ? `${(n / 1_000).toFixed(0)}K`
  : String(n);
const shortName = (s: string) => s.replace(/\s+GTG$/i, '').trim();

const monthLabel = (from: string) => {
  if (!from) return '';
  return formatDate(new Date(from + 'T00:00:00'), { month: 'long', year: 'numeric' });
};

const BAR_COLORS = ['#1565c0', '#42a5f5', '#2e7d32', '#66bb6a', '#e65100', '#ffb74d', '#7b1fa2', '#ab47bc'];

// ── Sub-components ─────────────────────────────────────────────────────────────

function KpiBox({ label, value, color }: { label: string; value: string | number; color: string }) {
  return (
    <Paper sx={{ p: 2.5, borderRadius: 2, border: `3px solid ${color}`, textAlign: 'center', minWidth: 130, flex: 1 }}>
      <Typography variant="h3" fontWeight={900} sx={{ color, lineHeight: 1.1 }}>{value}</Typography>
      <Typography variant="body2" fontWeight={600} mt={0.5}>{label}</Typography>
    </Paper>
  );
}

function ChartCard({ title, height = 280, children }: { title: string; height?: number; children: React.ReactNode }) {
  return (
    <Paper sx={{ p: 2, borderRadius: 2, height: '100%' }}>
      <Typography fontWeight={700} fontSize={13} align="center" mb={1.5}>{title}</Typography>
      <ResponsiveContainer width="100%" height={height}>
        {children as React.ReactElement}
      </ResponsiveContainer>
    </Paper>
  );
}

function ChartTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <Paper sx={{ p: 1.5, minWidth: 150, boxShadow: 4 }}>
      <Typography variant="caption" fontWeight={700} display="block" mb={0.5}>{label}</Typography>
      {payload.map((p: any) => (
        <Typography key={p.name} variant="caption" display="block" sx={{ color: p.color ?? p.fill }}>
          {p.name}: <b>{typeof p.value === 'number' && String(p.name).includes('%') ? `${p.value}%` : typeof p.value === 'number' && p.value >= 1000 ? p.value.toLocaleString('en-US') : p.value}</b>
        </Typography>
      ))}
    </Paper>
  );
}

// ── Main Component ─────────────────────────────────────────────────────────────

export default function OneReportTab() {
  const [from, setFrom] = usePageState('oneReport.from', firstOfMonth());
  const [to, setTo] = usePageState('oneReport.to', todayStr());
  const [visitTarget, setVisitTarget] = usePageState('oneReport.visitTarget', '2');
  const [ohTarget, setOhTarget] = usePageState('oneReport.ohTarget', '2');
  const [callTarget, setCallTarget] = usePageState('oneReport.callTarget', '7');
  const [data, setData] = useState<DashData | null>(null);
  const [sales, setSales] = useState<SalesListData | null>(null);
  const [salesError, setSalesError] = useState('');
  const [mango, setMango] = useState<MangoData | null>(null);
  const [mangoError, setMangoError] = useState('');
  const [mangoBasis, setMangoBasis] = usePageState<'book' | 'contract' | 'transfer'>('oneReport.mangoBasis', 'book');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // Reading Mango is a cache refresh, so it gets its own busy flag: the rest of the page stays
  // readable while it runs, and it can take the better part of a minute across four companies.
  const [syncing, setSyncing] = useState(false);
  const [syncNote, setSyncNote] = useState('');
  const { user } = useAuth();
  const maySync = MANGO_SYNC_ROLES.includes(user?.role ?? '');

  const load = useCallback(() => {
    setLoading(true); setError('');
    api.get('/reports/seller-performance-dashboard', {
      params: { from, to, visitTarget, ohTarget, callTarget },
    })
      .then((r) => setData(r.data))
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
    // The sales list is its own request: it answers a different question from the charts, and a
    // failure on either must not blank the other.
    setSalesError('');
    api.get<SalesListData>('/reports/sales-list', { params: { from, to } })
      .then((r) => setSales(r.data))
      .catch((e) => { setSales(null); setSalesError(errMsg(e)); });
    // Mango is its own request for its own reason: it answers "what did the ERP sell" where the
    // rest of this page answers "what did our own system record". Two sources, never one total.
    setMangoError('');
    api.get<MangoData>('/mango-sales', { params: { from, to, basis: mangoBasis } })
      .then((r) => setMango(r.data))
      .catch((e) => { setMango(null); setMangoError(errMsg(e)); });
  }, [from, to, visitTarget, ohTarget, callTarget, mangoBasis]);

  useEffect(() => { load(); }, [load]);

  /**
   * Ask the server to re-read Mango, then reload. The summary is shown as it comes back, per
   * company, because "sync failed" tells nobody which books are stale.
   */
  const syncMango = useCallback(() => {
    setSyncing(true); setSyncNote(''); setMangoError('');
    api.post<{ written: number; perCompany: { maincode: string; rows: number; error?: string }[]; seconds: number }>(
      '/mango-sales/sync',
    )
      .then((r) => {
        const d = r.data;
        setSyncNote(
          `Read ${d.written} row${d.written === 1 ? '' : 's'} in ${d.seconds}s · `
          + d.perCompany.map((c) => `${c.maincode}: ${c.error ? c.error : `${c.rows} rows`}`).join(' · ')
        );
        load();
      })
      .catch((e) => setMangoError(errMsg(e)))
      .finally(() => setSyncing(false));
  }, [load]);

  const sellers = data?.sellers ?? [];
  const totals = data?.totals;

  // ── Chart datasets ──────────────────────────────────────────────────────────

  const dealValueData = [...sellers]
    .sort((a, b) => b.dealValue - a.dealValue)
    .map((s) => ({
      name: shortName(s.name),
      'Sales': s.dealValue,
    }));

  const perfPctData = sellers.map((s) => ({
    name: shortName(s.name),
    'Achieved %': Math.min(100, s.visitAch),
    'Remaining %': Math.max(0, 100 - s.visitAch),
  }));

  const ohData = sellers.map((s) => ({
    name: shortName(s.name),
    'Actual Open House': s.ohCount,
    'Open House Target': s.ohTarget,
  }));

  const customerData = sellers.map((s) => ({
    name: shortName(s.name),
    'Customers': s.customer + s.orientation,
    'Deals': s.deals,
    'Lead': s.leads,
  }));

  const visitPerfData = sellers.map((s) => ({
    name: shortName(s.name),
    'Actual': s.visits,
    'Target': s.visitTarget,
    '%Result': s.visitAch,
  }));

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <Box>
      {/* Filter */}
      <Paper sx={{ p: 2, mb: 3, borderRadius: 2 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} flexWrap="wrap" useFlexGap alignItems="center">
          <DateRangeFilter value={{ from, to }} onChange={(r) => { setFrom(r.from); setTo(r.to); }} />
          <TextField size="small" label="Visit Target/Person" type="number" value={visitTarget} inputProps={{ min: 0 }}
            onChange={(e) => setVisitTarget(e.target.value)} sx={{ width: 140 }} />
          <TextField size="small" label="Open House Target/Person" type="number" value={ohTarget} inputProps={{ min: 0 }}
            onChange={(e) => setOhTarget(e.target.value)} sx={{ width: 130 }} />
          <TextField size="small" label="Call Target/Person" type="number" value={callTarget} inputProps={{ min: 0 }}
            onChange={(e) => setCallTarget(e.target.value)} sx={{ width: 130 }} />
          <Button variant="contained" startIcon={<Refresh />} onClick={load} disabled={loading}>
            Refresh
          </Button>
          <ExportPdfButton tableId="onereport-report" filename="OneReport" title="One Report — Summary Dashboard" />
        </Stack>
      </Paper>

      {error && <LoadError what="the summary dashboard" error={error} onRetry={load} />}

      <Box id="onereport-report">
      {/* Title */}
      <Typography variant="h5" fontWeight={900} align="center" mb={3} letterSpacing={1}>
        Summary Dashboard
      </Typography>

      {loading && !data && (
        <CardSkeleton count={4} height={260} />
      )}

      {/* ── KPI Cards ── */}
      {totals && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} mb={3} flexWrap="wrap" useFlexGap>
          <KpiBox label="Total Sales" value={sellers.length} color="#1565c0" />
          <KpiBox
            label="Total Deals (Value)"
            value={`${totals.totalDeals.toLocaleString('en-US')} (${formatMoneyShort(totals.totalDealValue)})`}
            color="#e65100"
          />
          <KpiBox label="Total Agencies" value={totals.totalAgencies} color="#2e7d32" />
        </Stack>
      )}

      {sellers.length > 0 && (
        <>
          {/* ── Row 1: Sales + Performance % ── */}
          <Grid container spacing={2} mb={2}>
            <Grid item xs={12} md={6}>
              <ChartCard title="Total Sales per Sales Person">
                <BarChart data={dealValueData} margin={{ top: 20, right: 20, bottom: 20, left: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis tickFormatter={fmtBaht} tick={{ fontSize: 10 }} />
                  <ReTooltip content={<ChartTooltip />} />
                  <Bar {...motionProps(0)} dataKey="Sales" radius={[4, 4, 0, 0]}>
                    {dealValueData.map((_, i) => <Cell key={i} fill={BAR_COLORS[i % BAR_COLORS.length]} />)}
                    <LabelList dataKey="Sales" position="top" formatter={(v: any) => fmtBaht(Number(v ?? 0))} style={{ fontSize: 10, fontWeight: 700 }} />
                  </Bar>
                </BarChart>
              </ChartCard>
            </Grid>

            <Grid item xs={12} md={6}>
              <ChartCard title="Sales Performance (Achieved vs Remaining %)">
                <BarChart data={perfPctData} margin={{ top: 8, right: 20, bottom: 20, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis tickFormatter={(v) => `${v}%`} domain={[0, 100]} tick={{ fontSize: 10 }} />
                  <ReTooltip content={<ChartTooltip />} />
                  <Legend />
                  <Bar {...motionProps(1)} dataKey="Achieved %" stackId="a" fill="#1565c0">
                    <LabelList
                      dataKey="Achieved %"
                      position="inside"
                      style={{ fill: '#fff', fontSize: 11, fontWeight: 700 }}
                      formatter={(v: any) => Number(v ?? 0) > 5 ? `${v}%` : ''}
                    />
                  </Bar>
                  <Bar {...motionProps(2)} dataKey="Remaining %" stackId="a" fill="#ef9a9a" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ChartCard>
            </Grid>
          </Grid>

          {/* ── Row 2: Open House + Customers ── */}
          <Grid container spacing={2} mb={2}>
            <Grid item xs={12} md={6}>
              <ChartCard title="Agencies Bringing Customers to Open House by Sales Person" height={260}>
                <BarChart data={ohData} margin={{ top: 20, right: 20, bottom: 20, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} />
                  <ReTooltip content={<ChartTooltip />} />
                  <Legend />
                  <Bar {...motionProps(3)} dataKey="Actual Open House" fill="#1565c0" radius={[4, 4, 0, 0]}>
                    {ohData.map((_, i) => <Cell key={i} fill={BAR_COLORS[i % BAR_COLORS.length]} />)}
                    <LabelList dataKey="Actual Open House" position="top" style={{ fontSize: 12, fontWeight: 700 }} />
                  </Bar>
                  <Bar {...motionProps(4)} dataKey="Open House Target" fill="#b0bec5" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ChartCard>
            </Grid>

            <Grid item xs={12} md={6}>
              <ChartCard title={`Customers Handled by Sales Person (${monthLabel(from)})`} height={260}>
                <BarChart data={customerData} margin={{ top: 20, right: 20, bottom: 20, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} />
                  <ReTooltip content={<ChartTooltip />} />
                  <Legend />
                  <Bar {...motionProps(5)} dataKey="Customers" fill="#1565c0" radius={[4, 4, 0, 0]}>
                    <LabelList dataKey="Customers" position="top" style={{ fontSize: 11 }} />
                  </Bar>
                  <Bar {...motionProps(6)} dataKey="Deals" fill="#e65100" radius={[4, 4, 0, 0]}>
                    <LabelList dataKey="Deals" position="top" style={{ fontSize: 11 }} />
                  </Bar>
                  <Bar {...motionProps(7)} dataKey="Lead" fill="#2e7d32" radius={[4, 4, 0, 0]}>
                    <LabelList dataKey="Lead" position="top" style={{ fontSize: 11 }} />
                  </Bar>
                </BarChart>
              </ChartCard>
            </Grid>
          </Grid>

          {/* ── Row 3: Visit Performance vs Target (full width) ── */}
          <Paper sx={{ p: 2, borderRadius: 2, mb: 2 }}>
            <Typography fontWeight={700} fontSize={13} align="center" mb={1.5}>
              Agency Visit Result vs Target by Sales Person ({monthLabel(from)})
            </Typography>
            <ResponsiveContainer width="100%" height={340}>
              <ComposedChart data={visitPerfData} margin={{ top: 20, right: 50, bottom: 20, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis yAxisId="left" allowDecimals={false} />
                <YAxis yAxisId="right" orientation="right" unit="%" domain={[0, 130]} tick={{ fontSize: 10 }} />
                <ReTooltip content={<ChartTooltip />} />
                <Legend />
                <Bar {...motionProps(0)} yAxisId="left" dataKey="Actual" fill="#1565c0" radius={[4, 4, 0, 0]}>
                  {visitPerfData.map((_, i) => <Cell key={i} fill={BAR_COLORS[i % BAR_COLORS.length]} />)}
                  <LabelList dataKey="Actual" position="top" style={{ fontSize: 12, fontWeight: 700 }} />
                </Bar>
                <Bar {...motionProps(1)} yAxisId="left" dataKey="Target" fill="#b0bec5" radius={[4, 4, 0, 0]}>
                  <LabelList dataKey="Target" position="top" style={{ fontSize: 10, fill: '#555' }} />
                </Bar>
                <Line {...motionProps(2)}
                  yAxisId="right"
                  type="monotone"
                  dataKey="%Result"
                  stroke="#2e7d32"
                  strokeWidth={2.5}
                  dot={{ r: 5, fill: '#2e7d32', stroke: '#fff', strokeWidth: 2 }}
                  label={{
                    position: 'top',
                    fontSize: 11,
                    fontWeight: 700,
                    fill: '#2e7d32',
                    formatter: (v: any) => `${v ?? 0}%`,
                  }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </Paper>
        </>
      )}

      {/* ── Sales this period (owner, 2026-10-16) ──────────────────────────────
          Who sold which project, which room, for how much. Inside the export box, so it is in the
          PDF with the charts: this is the part of the page somebody reads out at a meeting. */}
      <Paper sx={{ p: 2, borderRadius: 2, mb: 2 }}>
        <Stack direction="row" alignItems="baseline" spacing={1} mb={1.5} flexWrap="wrap" useFlexGap>
          <Typography fontWeight={700} fontSize={13}>
            Sales — deals closed in {monthLabel(from)}
          </Typography>
          <Box flexGrow={1} />
          {sales && (
            <Typography variant="caption" color="text.secondary">
              {sales.totals.deals} deals · {sales.totals.units} units · {sales.totals.sellers} sellers
              {' · '}{formatMoneyShort(sales.totals.salesValue)} sales
              {sales.totals.rentalDeals > 0 && ` · ${formatMoneyShort(sales.totals.rentalValue)} rent (${sales.totals.rentalDeals})`}
            </Typography>
          )}
        </Stack>

        {salesError ? (
          <LoadError what="the sales list" error={salesError} onRetry={load} compact />
        ) : !sales ? (
          <TableSkeletonBlock rows={4} cols={8} />
        ) : sales.rows.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            No deal closed in this period.
          </Typography>
        ) : (
          <>
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    {['Closed', 'Seller', 'Closer', 'Project', 'Unit', 'Room type', 'Customer', 'Agency', 'Type', 'Value']
                      .map((h) => <TableCell key={h} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{h}</TableCell>)}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {sales.rows.map((r) => (
                    <TableRow key={r.id} hover>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.closedAt ? formatDate(r.closedAt) : '—'}</TableCell>
                      {/* The name when we have one, the id when the seller has left, and the name
                          the IMPORT carried when nobody is attributed yet — marked, because that is
                          the row an administrator maps in Settings. A dash would hide the work. */}
                      <TableCell>
                        {r.sellerName ? <StaffName name={r.sellerName} userId={r.sellerId} /> : r.sellerId ?? (r.importedSellerName ? (
                          <Tooltip title="Imported name, not yet mapped to one of our people — Settings › Imported seller names">
                            <Box component="span">
                              {r.importedSellerName}{' '}
                              <Typography component="span" variant="caption" color="warning.main">(not mapped)</Typography>
                            </Box>
                          </Tooltip>
                        ) : '—')}
                      </TableCell>
                      <TableCell><StaffName name={r.closerName} userId={r.closerId} /></TableCell>
                      <TableCell>{r.project ?? '—'}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.unit ?? '—'}</TableCell>
                      <TableCell>{r.roomType ?? '—'}</TableCell>
                      <TableCell>{r.customerName ?? '—'}</TableCell>
                      <TableCell>{r.agencyName ?? '—'}</TableCell>
                      <TableCell>{r.dealType === 'rental' ? 'Rent' : 'Sale'}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 600 }}>
                        {formatMoney(r.value)}
                      </TableCell>
                    </TableRow>
                  ))}
                  <TableRow>
                    <TableCell colSpan={9} sx={{ fontWeight: 800 }}>
                      Total — {sales.totals.deals} deals, {sales.totals.units} units
                    </TableCell>
                    <TableCell align="right" sx={{ fontWeight: 800, whiteSpace: 'nowrap' }}>
                      {formatMoney(sales.totals.salesValue)}
                      {sales.totals.rentalDeals > 0 && (
                        <Typography variant="caption" display="block" color="text.secondary">
                          + {formatMoney(sales.totals.rentalValue)} rent
                        </Typography>
                      )}
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </Box>

            {/* Per seller, biggest first — the summary a manager asks for after reading the list. */}
            {sales.bySeller.length > 1 && (
              <Box sx={{ mt: 2, overflowX: 'auto' }}>
                <Typography fontWeight={700} fontSize={12} mb={0.5}>By seller</Typography>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      {['Seller', 'Deals', 'Units', 'Sales value', 'Rent value']
                        .map((h) => <TableCell key={h} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{h}</TableCell>)}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {sales.bySeller.map((s) => (
                      <TableRow key={s.sellerId ?? s.sellerName}>
                        {/* With no name the server puts the id, an imported name or "Unassigned" here — text, no face. */}
                        <TableCell>{s.sellerId && s.sellerName !== s.sellerId ? <StaffName name={s.sellerName} userId={s.sellerId} /> : s.sellerName}</TableCell>
                        <TableCell align="right">{s.deals}</TableCell>
                        <TableCell align="right">{s.units}</TableCell>
                        <TableCell align="right">{formatMoney(s.salesValue)}</TableCell>
                        <TableCell align="right">{s.rentalValue ? formatMoney(s.rentalValue) : '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Box>
            )}

            {/* Two figures on one page that count different things get a sentence, not a shrug. */}
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>
              {sales.basis}
            </Typography>
          </>
        )}
      </Paper>

      {/* ── Mango RE (MG1–MG4) ─────────────────────────────────────────────────
          The ERP's own sales. Kept as its own section with its own total, because this answers a
          different question from the section above it: what Mango sold, not what our own system
          was told about. Adding the two together would double-count every sale that is in both. */}
      <Paper sx={{ p: 2, borderRadius: 2, mb: 2 }}>
        <Stack direction="row" alignItems="center" spacing={1} mb={1.5} flexWrap="wrap" useFlexGap>
          <Typography fontWeight={700} fontSize={13}>
            Sales in Mango — {mango?.status.companies.join(', ') ?? 'MG1–MG4'}
          </Typography>
          <TextField select size="small" value={mangoBasis} sx={{ minWidth: 190 }}
            onChange={(e) => setMangoBasis(e.target.value as 'book' | 'contract' | 'transfer')}>
            <MenuItem value="book">Counted when booked</MenuItem>
            <MenuItem value="contract">Counted when contracted</MenuItem>
            <MenuItem value="transfer">Counted when transferred</MenuItem>
          </TextField>
          {maySync && (
            <Button size="small" variant="outlined" startIcon={<CloudSync />} disabled={syncing}
              onClick={syncMango}>
              {syncing ? 'Reading Mango…' : 'Sync now'}
            </Button>
          )}
          <Box flexGrow={1} />
          {mango && (
            <Typography variant="caption" color="text.secondary">
              {mango.totals.rooms} rooms · {formatMoneyShort(mango.totals.value)} ·{' '}
              {mango.totals.sellers} sellers · {mango.totals.projects} projects
              {mango.totals.cancelled > 0 && ` · ${mango.totals.cancelled} cancelled`}
            </Typography>
          )}
        </Stack>

        {mangoError ? (
          <LoadError what="Mango sales" error={mangoError} onRetry={load} compact />
        ) : !mango ? (
          <TableSkeletonBlock rows={3} cols={6} />
        ) : !mango.status.connected ? (
          // The honest state, named: this is exactly why our own number was 10 and theirs was 69.
          <Alert severity="warning">
            {mango.status.note}
          </Alert>
        ) : (
          <>
            {mango.status.lastSyncedAt && (() => {
              // per company, so one company whose read keeps failing is named instead of hidden
              const read = mangoReadText(mango.status.freshness);
              return (
                <Typography variant="caption" color={read?.warn ? 'warning.dark' : 'text.secondary'} fontWeight={read?.warn ? 600 : 400} display="block" mb={1}>
                  {read ? read.text : `Read from Mango ${formatDate(mango.status.lastSyncedAt)}`} · {mango.status.rows.toLocaleString()} rows cached
                  {read?.warn && (maySync ? ' · press Sync now to read it again' : ' · it is read again at the next scheduled time')}
                </Typography>
              );
            })()}
            {!mango.status.lastSyncedAt && (
              <Typography variant="caption" color="text.secondary" display="block" mb={1}>
                Mango has not been read yet. It is read by itself at 06:00, 10:00, 13:00, 16:00 and 19:00 Bangkok time
                {maySync ? ', or press Sync now.' : '.'}
              </Typography>
            )}
            {syncNote && <Alert severity="success" sx={{ mb: 1 }}>{syncNote}</Alert>}

            {mango.totals.rooms === 0 ? (
              <Typography variant="body2" color="text.secondary">
                Mango has no sale on this basis in this period.
                {mango.totals.noDate > 0 && ` ${mango.totals.noDate} rows carry no date on this basis, so they fall in no month at all.`}
              </Typography>
            ) : (
              <Grid container spacing={2}>
                <Grid item xs={12} md={6}>
                  <Typography fontWeight={700} fontSize={12} mb={0.5}>By seller (Mango name → our person)</Typography>
                  <Box sx={{ overflowX: 'auto' }}>
                    <Table size="small">
                      <TableHead>
                        <TableRow>
                          {['Seller in Mango', 'Our person', 'Rooms', 'Value'].map((h) => (
                            <TableCell key={h} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{h}</TableCell>
                          ))}
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {mango.bySeller.map((s) => (
                          <TableRow key={s.saleName} hover>
                            <TableCell>{s.saleName}</TableCell>
                            <TableCell>
                              {s.userName ? <StaffName name={s.userName} /> : (
                                <Tooltip title="This Mango name is not mapped to one of our people — Settings › Imported seller names">
                                  <Typography component="span" variant="caption" color="warning.main">not mapped</Typography>
                                </Tooltip>
                              )}
                            </TableCell>
                            <TableCell align="right">{s.rooms}</TableCell>
                            <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{formatMoney(s.value)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </Box>
                </Grid>

                <Grid item xs={12} md={6}>
                  <Typography fontWeight={700} fontSize={12} mb={0.5}>By project</Typography>
                  <Box sx={{ overflowX: 'auto' }}>
                    <Table size="small">
                      <TableHead>
                        <TableRow>
                          {['Project', 'Company', 'Rooms', 'Value'].map((h) => (
                            <TableCell key={h} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{h}</TableCell>
                          ))}
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {mango.byProject.map((p) => (
                          <TableRow key={`${p.maincode}-${p.projectName}`} hover>
                            <TableCell>{p.projectName}</TableCell>
                            <TableCell>{p.maincode}</TableCell>
                            <TableCell align="right">{p.rooms}</TableCell>
                            <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{formatMoney(p.value)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </Box>
                </Grid>
              </Grid>
            )}

            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>
              {mango.note}
            </Typography>
          </>
        )}
      </Paper>

      {!loading && !error && sellers.length === 0 && (
        <Paper sx={{ borderRadius: 2 }}>
          <EmptyState icon={<Assessment />} title="No sales activity in this period"
            message="Pick a wider date range, or check that sellers have logged visits and deals." />
        </Paper>
      )}
      </Box>
    </Box>
  );
}
