import { useCallback, useEffect, useState } from 'react';
import {
  Box, Button, Chip, FormControl, InputLabel, MenuItem, Select,
  Grid, Paper, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  ComposedChart, Line, ResponsiveContainer, Cell, PieChart, Pie,
} from 'recharts';
import { Refresh, Download } from '@mui/icons-material';
import { api, errMsg } from '../api/client';
import { exportCsv } from '../utils/csvExport';
import { ExportPdfButton } from '../components/ExportPdfButton';
import PersonChip from '../components/PersonChip';
import StaffName from '../components/StaffName';
import { useStaffPhotos } from '../hooks/useStaffPhotos';
import DateRangeFilter from '../components/DateRangeFilter';
import PeriodSnapshot from '../components/PeriodSnapshot';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { CardSkeleton } from '../components/Skeletons';
import { statusColor, statusLabel } from '../utils/status';
import { formatDate, formatMoneyShort } from '../utils/format';
import { businessMonth, businessToday } from '../utils/today';
import { usePageState } from '../hooks/usePageState';
import CountUp from '../components/ui/CountUp';
import { CROSSHAIR, motionProps, usePrefersReducedMotion } from '../components/ui/chartMotion';
import DrillDown from '../components/DrillDown';
import NameTick from '../components/NameTick';
import { ExportOnly } from '../auth/exportAccess';
import { usePageScope } from '../components/pageBar/PageScope';

// ── Types ──────────────────────────────────────────────────────────────────

interface SellerRow {
  id: string; code: string; name: string;
  visits: number; callText?: number; ohCount: number; calls: number;
  orientation: number; customer: number; holding: number;
  // `deals`/`dealValue` are commission POSTED in the period, recorded by hand against an agency.
  // `closed*` are deals actually CLOSED, from the same rows as Closed Deals. Two questions, two
  // names — the table used to print the first pair under the heading "Deals Closed".
  deals: number; dealValue: number; leads: number;
  closedDeals?: number; closedValue?: number; closedUnits?: number;
  agencyCustomers?: number;
  agenciesBrought: string[];
  visitTarget: number; ohTarget: number; callTarget: number;
  visitAch: number; ohAch: number;
  status: 'Met' | 'Partial' | 'Missed';
  perfScore: number;
  callAnswered?: number; callNotAnswered?: number; callNotReturned?: number;
  appointmentSuccess?: number;
}

interface AgencyWithCustomer {
  agencyId: string; agencyName: string; customerCount: number; sellerName: string;
}

interface ProjectSale {
  projectId: string; projectName: string; dealCount: number; totalValue: number;
}

interface AgentBrought {
  sellerId: string; sellerName: string; agentCount: number; agents: string[];
}

interface CallPerformance {
  sellerName: string; answered: number; notAnswered: number; notReturned: number;
}

interface DashData {
  from: string; to: string;
  sellers: SellerRow[];
  totals: {
    totalAgencies: number; totalDeals: number; totalDealValue: number;
    grandVisits: number; grandOh: number; grandCalls: number;
    grandCallText?: number; // #reporting-R2
    totalAgencyCustomers?: number;
    totalClosedDeals?: number; totalClosedValue?: number; totalClosedUnits?: number;
    // the parts credited to nobody, so the cards can be reconciled with the columns beneath them
    unassignedClosedDeals?: number; unassignedClosedValue?: number;
    unpostedCommissionRows?: number; unpostedCommissionValue?: number;
  };
  basis?: {
    closedDeals: string; commission: string; agencyCustomers: string; callOutcomes: string;
  };
  agenciesWithCustomers?: AgencyWithCustomer[];
  projectSales?: ProjectSale[];
  agentsBrought?: AgentBrought[];
  callPerformance?: CallPerformance[];
  planVsActual?: Array<{ sellerName: string; plan: number; actual: number; }>;
}

// ── Helpers ─────────────────────────────────────────────────────────────────

const todayStr = () => businessToday();
const firstOfMonth = () => `${businessMonth()}-01`;
const fmt = (n: number) => n.toLocaleString('en-US');
// chart tooltip only — on-screen values use formatMoneyShort
const fmtBaht = (n: number) => n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(0)}K` : String(n);

// Row tint for target attainment (Met / Partial / Missed); chip colours come from statusColor(s, 'target').
const STATUS_BG: Record<string, string> = {
  Met: '#e8f5e9', Partial: '#fff8e1', Missed: '#ffebee',
};

// ── KPI Card ────────────────────────────────────────────────────────────────

/**
 * `value` is the RAW number and `format` says how it reads — it used to take an already-formatted
 * string, which is why these tiles could never animate: a string cannot be interpolated. `index`
 * is the tile's place in the row, so the seven of them arrive as a run rather than a block.
 */
/** `to` optional — a card with nowhere honest to go keeps its old, unclickable look. */
function KpiCard({ label, value, sub, format = fmt, index = 0, to }: {
  label: string; value: number; sub?: string; format?: (n: number) => string; index?: number; to?: string;
}) {
  return (
    <DrillDown to={to} label={to ? `Open ${label}` : undefined}>
      <Paper sx={{ p: 2, textAlign: 'center', borderRadius: 2, height: '100%' }}>
        <Typography variant="h4" fontWeight={800} color="primary.main">
          <CountUp value={value} format={format} index={index} />
        </Typography>
        <Typography variant="body2" fontWeight={600} mt={0.5}>{label}</Typography>
        {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
      </Paper>
    </DrillDown>
  );
}

// ── Custom Tooltip ───────────────────────────────────────────────────────────

function CustomTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <Paper sx={{ p: 1.5, minWidth: 160, boxShadow: 3 }}>
      <Typography variant="caption" fontWeight={700} display="block" mb={0.5}>{label}</Typography>
      {payload.map((p: any) => (
        <Typography key={p.name} variant="caption" display="block" color={p.color}>
          {p.name}: <b>{p.value}</b>
        </Typography>
      ))}
    </Paper>
  );
}

// ── Main Component ───────────────────────────────────────────────────────────

export default function SalesDashboardTab() {
  // `s.id` is the EMPLOYEE id — the service seeds sellerMap from salesEmployees — so byEmployee is
  // the right map. byUser here would silently produce no photo and fall back to initials, which is
  // exactly the kind of wrong that looks fine.
  const photos = useStaffPhotos();
  // One subscription for all eight charts on this page, rather than one per series.
  const reduced = usePrefersReducedMotion();
  const [from, setFrom] = usePageState('salesDash.from', firstOfMonth);
  const [to, setTo] = usePageState('salesDash.to', todayStr);
  const [visitTarget, setVisitTarget] = usePageState('salesDash.visitTarget', '2');
  const [ohTarget, setOhTarget] = usePageState('salesDash.ohTarget', '2');
  const [callTarget, setCallTarget] = usePageState('salesDash.callTarget', '7');
  const [data, setData] = useState<DashData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [filterSeller, setFilterSeller] = usePageState('salesDash.seller', '');
  const [filterAgency, setFilterAgency] = usePageState('salesDash.agency', '');

  const load = useCallback(() => {
    setLoading(true); setError('');
    api.get('/reports/seller-performance-dashboard', {
      params: { from, to, visitTarget, ohTarget, callTarget },
    })
      .then((r) => setData(r.data))
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  }, [from, to, visitTarget, ohTarget, callTarget]);

  useEffect(() => { load(); }, [load]);
  // the Dates and Seller of the phone bar are this page's (owner, 2026-12-30)
  // its Seller filter is by name: the chosen seller is found by name
  usePageScope({
    dates: { value: { from, to }, set: (d) => { setFrom(d.from); setTo(d.to); } },
    seller: {
      people: (data?.sellers ?? []).map((s) => ({ id: s.name, name: s.name })), current: filterSeller || null,
      set: (_id, who) => setFilterSeller(who?.name ?? ''),
    },
  });

  const exportSalesCsv = () => {
    if (!data) return;
    // the two money questions are exported under their own names, same as on screen
    const headers = ['Code', 'Seller', 'Visits', 'Visit Target', 'Visit %', 'Office Hours', 'OH Target', 'Calls', 'Call Target', 'Orientation', 'Customer', 'Agency Customers', 'Holding', 'Deals Closed', 'Units', 'Closed Value', 'Commission Posted', 'Leads', 'Agencies Brought', 'Perf Score', 'Status'];
    const csvRows = sellers.map((s) => [s.code, s.name, s.visits, s.visitTarget, s.visitAch, s.ohCount, s.ohTarget, s.calls, s.callTarget, s.orientation, s.customer, s.agencyCustomers ?? 0, s.holding, s.closedDeals ?? 0, s.closedUnits ?? 0, s.closedValue ?? 0, s.dealValue, s.leads, s.agenciesBrought.join('; '), s.perfScore, s.status]);
    exportCsv(headers, csvRows, `sales-dashboard-${data.from}-to-${data.to}.csv`);
  };

  if (!data && loading) return <CardSkeleton count={6} height={100} />;

  // the Seller / Agency dropdowns now actually filter what is shown (they used to do nothing):
  // one source of truth for the tables, the charts and the CSV export
  const allSellers = data?.sellers ?? [];
  const sellers = allSellers.filter((s) => (!filterSeller || s.name === filterSeller)
    && (!filterAgency || (s.agenciesBrought ?? []).includes(filterAgency)));
  const filtered = !!filterSeller || !!filterAgency;
  const totals = data?.totals;

  // Chart data — dataKey strings are also legend labels in recharts
  const visitChartData = sellers.map((s) => ({
    name: s.name.replace(' GTG', '').replace(/\s+/g, ' '),
    'Actual Visits': s.visits,
    'Visit Target': s.visitTarget,
    'Actual Orientation': s.ohCount,
    'Orientation Target': s.ohTarget,
    '% Achievement': s.visitAch,
  }));

  const callChartData = sellers.map((s) => ({
    name: s.name.replace(' GTG', '').replace(/\s+/g, ' '),
    'Actual Calls': s.calls,
    'Call Target': s.callTarget,
  }));

  // "Customers Assisted" must mean the same thing here as in the table below, where it is the
  // customer column alone — this chart used to add orientation into it under the same label, so the
  // bar and the cell disagreed by however many orientations the seller had done. Orientation has its
  // own column and its own bar; it is not folded into anything.
  // "Deals Closed" is now deals actually closed, not commission rows posted (see the table).
  const customerChartData = sellers.map((s) => ({
    name: s.name.replace(' GTG', '').replace(/\s+/g, ' '),
    'Customers Assisted': s.customer,
    'Orientation': s.orientation,
    'Deals Closed': s.closedDeals ?? 0,
  }));

  const perfChartData = sellers.map((s) => ({
    name: s.name.replace(' GTG', '').replace(/\s+/g, ' '),
    'Actual Visits': s.visits,
    'Target': s.visitTarget,
    '% Overall': s.visitAch,
  }));

  const BAR_COLORS = ['#1565c0', '#90caf9', '#2e7d32', '#a5d6a7', '#e65100', '#ffcc02'];
  const PIE_COLORS = ['#1565c0', '#2e7d32', '#e65100', '#f57c00', '#c62828', '#6a1b9a', '#0277bd', '#00796b'];

  const uniqueSellers = Array.from(new Set((data?.sellers ?? []).map((s) => s.name)));
  const uniqueAgencies = Array.from(new Set((data?.agenciesWithCustomers ?? []).map((a) => a.agencyName)));

  // Calculate statistics
  // with a filter on, the headline numbers are recomputed from what is actually shown
  const agencyRows = (data?.agenciesWithCustomers ?? []).filter((a) => !filterAgency || a.agencyName === filterAgency);
  // With a SELLER filter on, the agency rows are the wrong basis — they are grouped by agency and
  // know nothing about who the filter picked, so summing them showed every agency's customers under
  // one seller's name. Each seller carries their own count; use it when the filter is a person.
  const totalAgencyCustomers = filterSeller
    ? sellers.reduce((n, s) => n + (s.agencyCustomers ?? 0), 0)
    : filtered
      ? agencyRows.reduce((n, a) => n + (a.customerCount ?? 0), 0)
      : data?.totals?.totalAgencyCustomers ?? 0;
  // Deals actually closed, filter-aware like the rest. With no filter the server's total is used,
  // because it includes the sales credited to nobody — summing the visible rows would quietly leave
  // those out and make the card smaller than the truth.
  const closedDeals = filtered
    ? sellers.reduce((n, s) => n + (s.closedDeals ?? 0), 0)
    : data?.totals?.totalClosedDeals ?? 0;
  const closedValue = filtered
    ? sellers.reduce((n, s) => n + (s.closedValue ?? 0), 0)
    : data?.totals?.totalClosedValue ?? 0;
  const closedUnits = filtered
    ? sellers.reduce((n, s) => n + (s.closedUnits ?? 0), 0)
    : data?.totals?.totalClosedUnits ?? 0;
  const commissionValue = filtered
    ? sellers.reduce((n, s) => n + (s.dealValue ?? 0), 0)
    : data?.totals?.totalDealValue ?? 0;
  // "Seller Sales Amount" means what each seller sold, so it is ranked and drawn on closed value.
  // It used to be ranked on commission posted, which put a seller whose paperwork was filed first
  // above a seller who had sold twice as much.
  const sellersSorted = [...sellers].sort((a, b) => (b.closedValue ?? 0) - (a.closedValue ?? 0));

  return (
    <Box>
      {/* ── Enhanced Filter Bar with Dropdowns ── */}
      <Paper sx={{ p: 2, mb: 3, borderRadius: 2 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} flexWrap="wrap" useFlexGap alignItems="center">
          <DateRangeFilter value={{ from, to }} onChange={(r) => { setFrom(r.from); setTo(r.to); }} />
          <TextField size="small" label="Visit Target/Person" type="number" value={visitTarget} inputProps={{ min: 0 }}
            onChange={(e) => setVisitTarget(e.target.value)} sx={{ width: 140 }} />
          <TextField size="small" label="Orientation (OH) Target/Person" type="number" value={ohTarget} inputProps={{ min: 0 }}
            onChange={(e) => setOhTarget(e.target.value)} sx={{ width: 130 }} />
          <TextField size="small" label="Call Target/Person" type="number" value={callTarget} inputProps={{ min: 0 }}
            onChange={(e) => setCallTarget(e.target.value)} sx={{ width: 130 }} />

          {/* Seller Filter */}
          <FormControl size="small" sx={{ minWidth: 150 }}>
            <InputLabel>Filter Seller</InputLabel>
            <Select value={filterSeller} label="Filter Seller" onChange={(e) => setFilterSeller(e.target.value)}>
              <MenuItem value="">All Sellers</MenuItem>
              {uniqueSellers.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
            </Select>
          </FormControl>

          {/* Agency Filter */}
          <FormControl size="small" sx={{ minWidth: 150 }}>
            <InputLabel>Filter Agency</InputLabel>
            <Select value={filterAgency} label="Filter Agency" onChange={(e) => setFilterAgency(e.target.value)}>
              <MenuItem value="">All Agencies</MenuItem>
              {uniqueAgencies.map((a) => <MenuItem key={a} value={a}>{a}</MenuItem>)}
            </Select>
          </FormControl>

          <Button variant="contained" startIcon={<Refresh />} onClick={load} disabled={loading}>
            Refresh
          </Button>
          <ExportOnly><Button variant="outlined" size="small" startIcon={<Download />} onClick={exportSalesCsv} disabled={!data}>Export CSV</Button></ExportOnly>
          <ExportPdfButton tableId="sales-dashboard-report" filename="SalesDashboard" title="Sales Dashboard" />
        </Stack>
      </Paper>

      {error && <LoadError what="the sales dashboard" error={error} onRetry={load} />}

      <Box id="sales-dashboard-report">
        {/* The three figures every report carries, from the one endpoint that defines them */}
        <PeriodSnapshot from={from} to={to} />
      {/* ── Page 1 (KPIs + main table + visit charts) ── */}
      <Box data-report-page>
      {/* ── Enhanced KPI Cards (6 + 2 new metrics) ── */}
      {totals && (
        <Grid container spacing={2} mb={3}>
          <Grid item xs={6} sm={4} lg={2}>
            <KpiCard label="Total Agencies" value={totals.totalAgencies} index={0} />
          </Grid>
          <Grid item xs={6} sm={4} lg={2}>
            {/* This card counts commission ROWS posted in the period, which is not the number of
                deals closed — it never was. Both figures are on this page now, each named for the
                question it answers, the same distinction the sales list already prints. */}
            <KpiCard label="Commission Posted" value={totals.totalDeals} index={1} sub={`Value: ${formatMoneyShort(commissionValue)}`} />
          </Grid>
          <Grid item xs={6} sm={4} lg={2}>
            {/* #reporting-R2 — physical visits only (Call/Text excluded, legacy preserved). */}
            <KpiCard label="Total Visits" value={totals.grandVisits} index={2} sub="Physical visits (excl. Call / Text)" />
          </Grid>
          <Grid item xs={6} sm={4} lg={2}>
            {/* #reporting-R2 — separate Call/Text total; never counts toward the visit target/score. */}
            <KpiCard label="Call / Text" value={totals.grandCallText ?? 0} index={3} sub="Completed remote contacts" />
          </Grid>
          <Grid item xs={6} sm={4} lg={2}>
            <KpiCard label="Open House" value={totals.grandOh} index={4} sub="Agencies brought" />
          </Grid>
          {/* New Metrics: #6 & #7 */}
          <Grid item xs={6} sm={4} lg={2}>
            <KpiCard label="Agency Bring Customers" value={totalAgencyCustomers} index={5} sub="Total customers" />
          </Grid>
          <Grid item xs={6} sm={4} lg={2}>
            <KpiCard
              label="Deals Closed"
              value={closedDeals}
              index={6}
              sub={`${formatMoneyShort(closedValue)} · ${fmt(closedUnits)} unit${closedUnits === 1 ? '' : 's'}`}
            />
          </Grid>
        </Grid>
      )}

      {/* ── Sales Performance Table ── */}
      <Paper sx={{ mb: 3, borderRadius: 2, overflow: 'hidden' }}>
        <Box sx={{ p: 2, borderBottom: '1px solid', borderColor: 'divider', background: 'linear-gradient(90deg, #1565c0 0%, #1976d2 100%)' }}>
          <Typography fontWeight={700} color="#fff">
            Agency Visit Results &amp; Open House Count by Sales
            {data && ` — ${formatDate(data.from)} to ${formatDate(data.to)}`}
          </Typography>
        </Box>
        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead sx={{ bgcolor: '#f5f5f5' }}>
              <TableRow>
                <TableCell sx={{ fontWeight: 700, minWidth: 130 }}>Sales Name</TableCell>
                <TableCell align="center" sx={{ fontWeight: 700 }}>Visits</TableCell>
                <TableCell align="center" sx={{ fontWeight: 700 }}>Orientation</TableCell>
                <TableCell align="center" sx={{ fontWeight: 700 }}>Visit Target</TableCell>
                <TableCell align="center" sx={{ fontWeight: 700 }}>Orient. Target</TableCell>
                <TableCell align="center" sx={{ fontWeight: 700 }}>% Visits</TableCell>
                <TableCell align="center" sx={{ fontWeight: 700 }}>% Orient.</TableCell>
                <TableCell align="center" sx={{ fontWeight: 700 }}>Status</TableCell>
                <TableCell align="center" sx={{ fontWeight: 700 }}>Score</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {sellers.map((s) => (
                <TableRow key={s.id} sx={{ bgcolor: STATUS_BG[s.status] }}>
                  <TableCell>
                    <PersonChip name={s.name} photoUrl={photos.byEmployee[s.id]} bold />
                  </TableCell>
                  <TableCell align="center">{s.visits}</TableCell>
                  <TableCell align="center">{s.ohCount}</TableCell>
                  <TableCell align="center">{s.visitTarget}</TableCell>
                  <TableCell align="center">{s.ohTarget}</TableCell>
                  <TableCell align="center">{s.visitAch}%</TableCell>
                  <TableCell align="center">{s.ohAch}%</TableCell>
                  <TableCell align="center">
                    <Chip label={statusLabel(s.status)} size="small" color={statusColor(s.status, 'target')} />
                  </TableCell>
                  <TableCell align="center" sx={{ fontWeight: 700 }}>{s.perfScore.toFixed(2)}</TableCell>
                </TableRow>
              ))}
              {sellers.length === 0 && !error && (
                <TableRow>
                  <TableCell colSpan={9} sx={loading ? { color: 'text.secondary', py: 4, textAlign: 'center' } : { p: 0 }}>
                    {loading ? 'Loading...' : (
                      <EmptyState title="No sales activity in this period" message="Pick a wider date range, or check that sellers have logged visits and calls." />
                    )}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </Box>
      </Paper>

      {/* ── Chart Row 1: Visit Results + Status Summary ── */}
      {sellers.length > 0 && (
        <Grid container spacing={2} mb={3}>
          {/* Visit results vs target chart */}
          <Grid item xs={12} lg={7}>
            <Paper sx={{ p: 2, borderRadius: 2 }}>
              <Typography fontWeight={700} mb={2}>Agency Visit Results vs Target by Sales</Typography>
              <ResponsiveContainer width="100%" height={280}>
                <ComposedChart data={perfChartData} margin={{ top: 8, right: 30, bottom: 20, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis yAxisId="left" />
                  <YAxis yAxisId="right" orientation="right" unit="%" domain={[0, 120]} />
                  <Tooltip cursor={CROSSHAIR} content={<CustomTooltip />} />
                  <Legend />
                  <Bar {...motionProps(0, reduced)} yAxisId="left" dataKey="Actual Visits" fill="#1565c0" radius={[3, 3, 0, 0]} />
                  <Bar {...motionProps(1, reduced)} yAxisId="left" dataKey="Target" fill="#90caf9" radius={[3, 3, 0, 0]} />
                  <Line {...motionProps(2, reduced)} yAxisId="right" type="monotone" dataKey="% Overall" stroke="#2e7d32" strokeWidth={2} dot={{ r: 4, fill: '#2e7d32' }} label={{ position: 'top', fontSize: 10, fill: '#2e7d32' }} />
                </ComposedChart>
              </ResponsiveContainer>
            </Paper>
          </Grid>

          {/* Target status summary */}
          <Grid item xs={12} lg={5}>
            <Paper sx={{ p: 2, borderRadius: 2, height: '100%' }}>
              <Typography fontWeight={700} mb={2}>Sales Target Status Summary</Typography>
              <Table size="small">
                <TableHead sx={{ bgcolor: '#f5f5f5' }}>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 700 }}>Status</TableCell>
                    <TableCell align="center" sx={{ fontWeight: 700 }}>Count</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {(['Met', 'Partial', 'Missed'] as const).map((st) => {
                    const count = sellers.filter((s) => s.status === st).length;
                    return (
                      <TableRow key={st} sx={{ bgcolor: STATUS_BG[st] }}>
                        <TableCell><Chip label={statusLabel(st)} size="small" color={statusColor(st, 'target')} /></TableCell>
                        <TableCell align="center" sx={{ fontWeight: 700 }}>{count}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>

              <Typography fontWeight={700} mt={3} mb={1}>Agency Visit Count by Sales</Typography>
              <Table size="small">
                <TableHead sx={{ bgcolor: '#f5f5f5' }}>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 700 }}>Sales</TableCell>
                    <TableCell align="center" sx={{ fontWeight: 700 }}>Achieved</TableCell>
                    <TableCell align="center" sx={{ fontWeight: 700 }}>Target</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {sellers.map((s) => (
                    <TableRow key={s.id} hover>
                      <TableCell>
                        <PersonChip name={s.name} photoUrl={photos.byEmployee[s.id]} />
                      </TableCell>
                      <TableCell align="center" sx={{ color: s.visits >= s.visitTarget ? 'success.main' : 'error.main', fontWeight: 700 }}>{s.visits}</TableCell>
                      <TableCell align="center">{s.visitTarget}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Paper>
          </Grid>
        </Grid>
      )}
      </Box>
      {/* ── Page 2 (calls, customers, open house, summary, seller amount) ── */}
      <Box data-report-page>

      {/* ── Chart Row 2: Calls + Customers vs Deals ── */}
      {sellers.length > 0 && (
        <Grid container spacing={2} mb={3}>
          {/* Call results */}
          <Grid item xs={12} md={6}>
            <Paper sx={{ p: 2, borderRadius: 2 }}>
              <Typography fontWeight={700} mb={2}>Call Results vs Target by Sales</Typography>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={callChartData} layout="vertical" margin={{ top: 0, right: 30, bottom: 0, left: 60 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" />
                  <YAxis type="category" dataKey="name" width={80} interval={0} tick={(t) => <NameTick {...t} fontSize={11} />} />
                  <Tooltip cursor={CROSSHAIR} content={<CustomTooltip />} />
                  <Legend />
                  <Bar {...motionProps(0, reduced)} dataKey="Actual Calls" fill="#1565c0" radius={[0, 3, 3, 0]} />
                  <Bar {...motionProps(1, reduced)} dataKey="Call Target" fill="#b0bec5" radius={[0, 3, 3, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </Paper>
          </Grid>

          {/* Customers assisted vs deals closed */}
          <Grid item xs={12} md={6}>
            <Paper sx={{ p: 2, borderRadius: 2 }}>
              <Typography fontWeight={700} mb={2}>Customers Assisted vs Deals Closed</Typography>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={customerChartData} margin={{ top: 8, right: 20, bottom: 20, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis />
                  <Tooltip cursor={CROSSHAIR} content={<CustomTooltip />} />
                  <Legend />
                  <Bar {...motionProps(0, reduced)} dataKey="Customers Assisted" fill="#1565c0" radius={[3, 3, 0, 0]} />
                  <Bar {...motionProps(1, reduced)} dataKey="Orientation" fill="#90caf9" radius={[3, 3, 0, 0]} />
                  <Bar {...motionProps(2, reduced)} dataKey="Deals Closed" fill="#e65100" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </Paper>
          </Grid>
        </Grid>
      )}

      {/* ── Chart Row 3: Open House + Agency List ── */}
      {sellers.length > 0 && (
        <Grid container spacing={2} mb={3}>
          {/* Agencies brought to Open House by sales */}
          <Grid item xs={12} md={7}>
            <Paper sx={{ p: 2, borderRadius: 2 }}>
              <Typography fontWeight={700} mb={2}>Agencies Brought to Open House by Sales</Typography>
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={visitChartData} margin={{ top: 8, right: 20, bottom: 20, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis />
                  <Tooltip cursor={CROSSHAIR} content={<CustomTooltip />} />
                  <Legend />
                  <Bar {...motionProps(0, reduced)} dataKey="Actual Orientation" fill="#1565c0" radius={[3, 3, 0, 0]}>
                    {visitChartData.map((_, i) => <Cell key={i} fill={BAR_COLORS[i % BAR_COLORS.length]} />)}
                  </Bar>
                  <Bar {...motionProps(1, reduced)} dataKey="Orientation Target" fill="#b0bec5" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </Paper>
          </Grid>

          {/* Agency list brought by sales */}
          <Grid item xs={12} md={5}>
            <Paper sx={{ p: 2, borderRadius: 2 }}>
              <Typography fontWeight={700} mb={1}>Agencies Brought to Open House</Typography>
              <Table size="small">
                <TableHead sx={{ bgcolor: '#f5f5f5' }}>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 700 }}>Sales</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Agency</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {sellers.filter((s) => s.agenciesBrought.length > 0).map((s) => (
                    <TableRow key={s.id} hover>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        <PersonChip name={s.name} photoUrl={photos.byEmployee[s.id]} bold />
                      </TableCell>
                      <TableCell sx={{ fontSize: 12 }}>{s.agenciesBrought.join(', ')}</TableCell>
                    </TableRow>
                  ))}
                  {sellers.every((s) => s.agenciesBrought.length === 0) && (
                    <TableRow>
                      <TableCell colSpan={2} align="center" sx={{ color: 'text.secondary' }}>No data yet</TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </Paper>
          </Grid>
        </Grid>
      )}

      {/* ── Customer & Deal Summary Table ── */}
      {sellers.length > 0 && (
        <Paper sx={{ mb: 3, borderRadius: 2 }}>
          <Box sx={{ p: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Typography fontWeight={700}>Customers Assisted vs Deals Summary by Sales</Typography>
          </Box>
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead sx={{ bgcolor: '#f5f5f5' }}>
                <TableRow>
                  <TableCell sx={{ fontWeight: 700 }}>Sales</TableCell>
                  <TableCell align="center" sx={{ fontWeight: 700 }}>Customers Assisted</TableCell>
                  <TableCell align="center" sx={{ fontWeight: 700 }}>Orientation</TableCell>
                  <TableCell align="center" sx={{ fontWeight: 700 }}>Holding</TableCell>
                  <TableCell align="center" sx={{ fontWeight: 700 }}>Deals Closed</TableCell>
                  <TableCell align="center" sx={{ fontWeight: 700 }}>Units</TableCell>
                  <TableCell align="center" sx={{ fontWeight: 700 }}>Closed Value</TableCell>
                  <TableCell align="center" sx={{ fontWeight: 700 }}>Commission Posted</TableCell>
                  <TableCell align="center" sx={{ fontWeight: 700 }}>Leads</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {sellers.map((s) => (
                  <TableRow key={s.id} hover>
                    <TableCell>
                      <PersonChip name={s.name} photoUrl={photos.byEmployee[s.id]} bold />
                    </TableCell>
                    <TableCell align="center">{s.customer}</TableCell>
                    <TableCell align="center">{s.orientation}</TableCell>
                    <TableCell align="center">{s.holding}</TableCell>
                    <TableCell align="center" sx={{ fontWeight: 700, color: (s.closedDeals ?? 0) > 0 ? 'success.main' : undefined }}>{s.closedDeals ?? 0}</TableCell>
                    <TableCell align="center">{s.closedUnits ?? 0}</TableCell>
                    <TableCell align="center">{(s.closedValue ?? 0) > 0 ? formatMoneyShort(s.closedValue!) : '-'}</TableCell>
                    <TableCell align="center">{s.dealValue > 0 ? formatMoneyShort(s.dealValue) : '-'}</TableCell>
                    <TableCell align="center">{s.leads}</TableCell>
                  </TableRow>
                ))}
                {/* Money that belongs to nobody on the list. It used to be counted in the cards
                    above and in no column here, so the two could not be reconciled and nothing on
                    screen said why. A sale with no seller recorded is the row a manager most needs. */}
                {!filtered && ((totals?.unassignedClosedDeals ?? 0) > 0 || (totals?.unpostedCommissionValue ?? 0) > 0) && (
                  <TableRow sx={{ bgcolor: '#fff8e1' }}>
                    <TableCell sx={{ fontStyle: 'italic' }}>Not credited to anyone</TableCell>
                    <TableCell align="center">-</TableCell>
                    <TableCell align="center">-</TableCell>
                    <TableCell align="center">-</TableCell>
                    <TableCell align="center">{totals?.unassignedClosedDeals ?? 0}</TableCell>
                    <TableCell align="center">-</TableCell>
                    <TableCell align="center">{(totals?.unassignedClosedValue ?? 0) > 0 ? formatMoneyShort(totals!.unassignedClosedValue!) : '-'}</TableCell>
                    <TableCell align="center">{(totals?.unpostedCommissionValue ?? 0) > 0 ? formatMoneyShort(totals!.unpostedCommissionValue!) : '-'}</TableCell>
                    <TableCell align="center">-</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </Box>
          {data?.basis && (
            <Box sx={{ px: 2, py: 1.5, borderTop: '1px solid', borderColor: 'divider' }}>
              <Typography variant="caption" color="text.secondary" display="block">
                <b>Deals Closed / Closed Value</b> — {data.basis.closedDeals}
              </Typography>
              <Typography variant="caption" color="text.secondary" display="block" mt={0.5}>
                <b>Commission Posted</b> — {data.basis.commission}
              </Typography>
            </Box>
          )}
        </Paper>
      )}

      {/* ── NEW CHARTS: Row 1 ── */}
      {sellers.length > 0 && (
        <Grid container spacing={2} mb={3}>
          {/* Chart 1: Agency Bring Customer (by agency) */}
          {(data?.agenciesWithCustomers ?? []).length > 0 && (
            <Grid item xs={12} md={6}>
              <Paper sx={{ p: 2, borderRadius: 2 }}>
                <Typography fontWeight={700} mb={2}>1. Agency Bring Customer</Typography>
                <ResponsiveContainer width="100%" height={280}>
                  <BarChart data={(data?.agenciesWithCustomers ?? []).slice(0, 15)} margin={{ top: 8, right: 20, bottom: 60, left: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="agencyName" angle={-45} textAnchor="end" height={80} interval={0} tick={(t) => <NameTick {...t} side="bottom" fontSize={10} shorten />} />
                    <YAxis />
                    <Tooltip cursor={CROSSHAIR} content={<CustomTooltip />} />
                    <Bar {...motionProps(0, reduced)} dataKey="customerCount" fill="#1565c0" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </Paper>
            </Grid>
          )}

          {/* Chart 2: Seller Sales Amount */}
          {sellersSorted.length > 0 && (
            <Grid item xs={12} md={6}>
              <Paper sx={{ p: 2, borderRadius: 2 }}>
                <Typography fontWeight={700} mb={2}>2. Seller Sales Amount</Typography>
                <ResponsiveContainer width="100%" height={280}>
                  <BarChart data={sellersSorted.slice(0, 10)} margin={{ top: 8, right: 20, bottom: 60, left: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="name" angle={-45} textAnchor="end" height={80} interval={0} tick={(t) => <NameTick {...t} side="bottom" fontSize={10} />} />
                    <YAxis />
                    <Tooltip cursor={CROSSHAIR} content={<CustomTooltip />} formatter={(v) => fmtBaht(v as number)} />
                    <Bar {...motionProps(0, reduced)} dataKey="closedValue" name="Closed value" fill="#2e7d32" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </Paper>
            </Grid>
          )}
        </Grid>
      )}

      {/* ── NEW CHARTS: Row 2 ── */}
      {sellers.length > 0 && (
        <Grid container spacing={2} mb={3}>
          {/* Chart 3: Project Sales */}
          {(data?.projectSales ?? []).length > 0 && (
            <Grid item xs={12} md={6}>
              <Paper sx={{ p: 2, borderRadius: 2 }}>
                <Typography fontWeight={700} mb={2}>3. Project Sales Distribution</Typography>
                <ResponsiveContainer width="100%" height={280}>
                  <PieChart>
                    <Pie {...motionProps(0, reduced)}
                      data={(data?.projectSales ?? []).slice(0, 10)}
                      dataKey="dealCount"
                      nameKey="projectName"
                      cx="50%"
                      cy="50%"
                      outerRadius={80}
                      label={(entry: any) => `${String(entry.projectName ?? '').substring(0, 10)}: ${entry.dealCount}`}
                    >
                      {(data?.projectSales ?? []).map((_, i) => (
                        <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(v) => String(v)} />
                  </PieChart>
                </ResponsiveContainer>
              </Paper>
            </Grid>
          )}

          {/* Chart 4: Agents Seller Brought */}
          {(data?.agentsBrought ?? []).length > 0 && (
            <Grid item xs={12} md={6}>
              <Paper sx={{ p: 2, borderRadius: 2 }}>
                <Typography fontWeight={700} mb={2}>4. Agents Seller Brought</Typography>
                <ResponsiveContainer width="100%" height={280}>
                  <BarChart data={data?.agentsBrought ?? []} layout="vertical" margin={{ top: 0, right: 30, bottom: 0, left: 120 }}>
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                    <XAxis type="number" />
                    <YAxis type="category" dataKey="sellerName" width={120} interval={0} tick={(t) => <NameTick {...t} fontSize={10} />} />
                    <Tooltip cursor={CROSSHAIR} content={<CustomTooltip />} />
                    <Bar {...motionProps(0, reduced)} dataKey="agentCount" fill="#f57c00" radius={[0, 3, 3, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </Paper>
            </Grid>
          )}
        </Grid>
      )}

      {/* ── NEW CHARTS: Row 3 ── */}
      {sellers.length > 0 && (
        <Grid container spacing={2} mb={3}>
          {/* Chart 5: Call Performance by Agency */}
          {(data?.callPerformance ?? []).length > 0 && (
            <Grid item xs={12} md={6}>
              <Paper sx={{ p: 2, borderRadius: 2 }}>
                <Typography fontWeight={700} mb={2}>5. Call Performance (Answered vs Not Answered)</Typography>
                <ResponsiveContainer width="100%" height={280}>
                  <BarChart data={data?.callPerformance ?? []} margin={{ top: 8, right: 20, bottom: 60, left: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="sellerName" angle={-45} textAnchor="end" height={80} interval={0} tick={(t) => <NameTick {...t} side="bottom" fontSize={10} />} />
                    <YAxis />
                    <Tooltip cursor={CROSSHAIR} content={<CustomTooltip />} />
                    <Legend />
                    <Bar {...motionProps(0, reduced)} dataKey="answered" fill="#2e7d32" radius={[3, 3, 0, 0]} name="Answered" />
                    <Bar {...motionProps(1, reduced)} dataKey="notAnswered" fill="#e65100" radius={[3, 3, 0, 0]} name="Not Answered" />
                    <Bar {...motionProps(2, reduced)} dataKey="notReturned" fill="#c62828" radius={[3, 3, 0, 0]} name="Not Returned" />
                  </BarChart>
                </ResponsiveContainer>
              </Paper>
            </Grid>
          )}

          {/* Chart 6: Plan vs Actual Results */}
          {(data?.planVsActual ?? []).length > 0 && (
            <Grid item xs={12} md={6}>
              <Paper sx={{ p: 2, borderRadius: 2 }}>
                <Typography fontWeight={700} mb={2}>6. Plan vs Actual Results by Seller</Typography>
                <ResponsiveContainer width="100%" height={280}>
                  <BarChart data={data?.planVsActual ?? []} margin={{ top: 8, right: 20, bottom: 60, left: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="sellerName" angle={-45} textAnchor="end" height={80} interval={0} tick={(t) => <NameTick {...t} side="bottom" fontSize={10} />} />
                    <YAxis />
                    <Tooltip cursor={CROSSHAIR} content={<CustomTooltip />} />
                    <Legend />
                    <Bar {...motionProps(0, reduced)} dataKey="plan" fill="#90caf9" radius={[3, 3, 0, 0]} name="Plan" />
                    <Bar {...motionProps(1, reduced)} dataKey="actual" fill="#1565c0" radius={[3, 3, 0, 0]} name="Actual" />
                  </BarChart>
                </ResponsiveContainer>
              </Paper>
            </Grid>
          )}
        </Grid>
      )}

      {/* ── Agencies to Office Details Table ── */}
      {(data?.agenciesWithCustomers ?? []).length > 0 && (
        <Paper sx={{ mb: 3, borderRadius: 2 }}>
          <Box sx={{ p: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Typography fontWeight={700}>Agency Brought to Office (with Success Rate)</Typography>
          </Box>
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead sx={{ bgcolor: '#f5f5f5' }}>
                <TableRow>
                  <TableCell sx={{ fontWeight: 700 }}>Agency Name</TableCell>
                  <TableCell align="center" sx={{ fontWeight: 700 }}>Seller</TableCell>
                  <TableCell align="center" sx={{ fontWeight: 700 }}>Customers Brought</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {(data?.agenciesWithCustomers ?? []).map((a, i) => (
                  <TableRow key={i} hover>
                    <TableCell sx={{ fontWeight: 600 }}>{a.agencyName}</TableCell>
                    {/* One comma-joined string of every seller on the agency's visits, or "—" — one face each. */}
                    <TableCell align="center">
                      <Stack spacing={0.5} alignItems="center">
                        {a.sellerName.split(',').map((x) => x.trim()).filter((x) => x && x !== '—')
                          .map((x, j) => <StaffName key={`${x}-${j}`} name={x} />)}
                        {!a.sellerName.split(',').some((x) => x.trim() && x.trim() !== '—') && '—'}
                      </Stack>
                    </TableCell>
                    <TableCell align="center">
                      <Chip label={`${a.customerCount} customers`} size="small" color="primary" variant="outlined" />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        </Paper>
      )}

      {/* ── Agents Brought Details Table ── */}
      {(data?.agentsBrought ?? []).length > 0 && (
        <Paper sx={{ mb: 3, borderRadius: 2 }}>
          <Box sx={{ p: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Typography fontWeight={700}>Agents Brought by Seller</Typography>
          </Box>
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead sx={{ bgcolor: '#f5f5f5' }}>
                <TableRow>
                  <TableCell sx={{ fontWeight: 700 }}>Seller</TableCell>
                  <TableCell align="center" sx={{ fontWeight: 700 }}>Total Agents</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Agents List</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {(data?.agentsBrought ?? []).map((a, i) => (
                  <TableRow key={i} hover>
                    <TableCell><StaffName name={a.sellerName} employeeId={a.sellerId} bold /></TableCell>
                    <TableCell align="center">
                      <Chip label={a.agentCount} size="small" color="info" variant="outlined" />
                    </TableCell>
                    <TableCell sx={{ fontSize: 12 }}>{a.agents.join(', ')}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        </Paper>
      )}

      {/* ── Projects Sold Details Table ── */}
      {(data?.projectSales ?? []).length > 0 && (
        <Paper sx={{ mb: 3, borderRadius: 2 }}>
          <Box sx={{ p: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Typography fontWeight={700}>Project Sales Details</Typography>
          </Box>
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead sx={{ bgcolor: '#f5f5f5' }}>
                <TableRow>
                  <TableCell sx={{ fontWeight: 700 }}>Project Name</TableCell>
                  <TableCell align="center" sx={{ fontWeight: 700 }}>Deals Closed</TableCell>
                  <TableCell align="center" sx={{ fontWeight: 700 }}>Total Value</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {(data?.projectSales ?? []).map((p, i) => (
                  <TableRow key={i} hover>
                    <TableCell sx={{ fontWeight: 600 }}>{p.projectName}</TableCell>
                    <TableCell align="center">
                      <Chip label={p.dealCount} size="small" color="success" variant="outlined" />
                    </TableCell>
                    <TableCell align="center" sx={{ fontWeight: 700 }}>{formatMoneyShort(p.totalValue)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        </Paper>
      )}
      </Box>
      </Box>
    </Box>
  );
}
