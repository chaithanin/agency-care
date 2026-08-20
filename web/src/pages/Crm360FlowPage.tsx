import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Paper, Grid, Stack, Typography, Chip, CircularProgress, Alert,
  ToggleButtonGroup, ToggleButton, IconButton, Tooltip as MuiTooltip, useTheme, Divider,
} from '@mui/material';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Cell,
  Tooltip, PieChart, Pie, LabelList,
} from 'recharts';
import { api, errMsg } from '../api/client';

/**
 * CRM 360° Flow — executive daily dashboard organised as a business flow
 * (Visitor → Agency/Customer → appointment → pipeline → project → owner → result).
 * Wired ONLY to existing aggregation endpoints; panels with no data source yet are
 * shown as honest "pending data" placeholders — never fabricated numbers.
 *   /dashboard/overview · /reports/seller-performance-dashboard
 *   /appointments/dashboard · /deals/board
 */

interface Overview {
  totals?: { agencies: number; activeAssignments: number; holdings: number; appointmentsToday: number; sellers: number };
  customers?: { today: number; week: number; month: number };
}
interface Seller { id: string; name: string; customer: number; deals: number; dealValue: number; perfScore: number }
interface PerfData { sellers?: Seller[]; totals?: { totalAgencies: number; totalDeals: number; totalDealValue: number } }
interface ApptDash { total: number; confirmed: number; pending: number; cancelled: number; completed: number; noShow: number }
interface DealCard { value: number; projects?: string[] }
interface Column { key: string; name?: string; sortOrder?: number; isWon?: boolean; count: number; value: number; deals?: DealCard[] }
interface Board { columns?: Column[]; totals?: { count: number; units: number; value: number } }

const iso = (d: Date) => d.toISOString().slice(0, 10);
const rangeFor = (p: 'today' | 'month') => {
  const n = new Date();
  return p === 'today'
    ? { from: iso(n), to: iso(n) }
    : { from: iso(new Date(n.getFullYear(), n.getMonth(), 1)), to: iso(n) };
};
const baht = (n: number) => n >= 1_000_000 ? `฿${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `฿${(n / 1000).toFixed(0)}K` : `฿${n.toLocaleString()}`;
const nfmt = (n: number) => n.toLocaleString('en-US');

function Card({ title, gno, hint, children, minH = 260 }: { title: string; gno?: string; hint?: string; children: React.ReactNode; minH?: number }) {
  return (
    <Paper sx={{ p: 2, borderRadius: 2, height: '100%' }}>
      <Stack direction="row" alignItems="baseline" spacing={1} mb={1.5} flexWrap="wrap">
        {gno && <Chip size="small" label={gno} sx={{ height: 18, fontSize: 10, fontWeight: 700, bgcolor: 'action.hover' }} />}
        <Typography variant="subtitle1" fontWeight={700}>{title}</Typography>
        {hint && <Typography variant="caption" color="text.secondary">{hint}</Typography>}
      </Stack>
      <Box sx={{ minHeight: minH }}>{children}</Box>
    </Paper>
  );
}
function Pending({ label }: { label: string }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', minHeight: 120, textAlign: 'center', px: 2 }}>
      <Typography variant="caption" color="text.disabled">{label}<br />— pending data instrumentation —</Typography>
    </Box>
  );
}
function Kpi({ label, value, tone }: { label: string; value: string | number; tone?: string }) {
  return (
    <Paper sx={{ p: 2, borderRadius: 2, height: '100%' }}>
      <Typography variant="h4" fontWeight={800} sx={{ color: tone ?? 'primary.main', lineHeight: 1.1 }}>{value}</Typography>
      <Typography variant="body2" fontWeight={600} color="text.secondary">{label}</Typography>
    </Paper>
  );
}
function BranchHead({ label, kpi, color }: { label: string; kpi: string | number; color: string }) {
  return (
    <Stack direction="row" alignItems="center" spacing={1.5} sx={{ px: 2, py: 1.25, borderRadius: 2, color: '#fff', background: color, mb: 1.5 }}>
      <Typography fontWeight={800} sx={{ letterSpacing: '.04em', flex: 1 }}>{label}</Typography>
      <Typography variant="h5" fontWeight={800}>{kpi}</Typography>
    </Stack>
  );
}

export default function Crm360FlowPage() {
  const theme = useTheme();
  const C = {
    blue: theme.palette.primary.main, green: theme.palette.success.main, orange: theme.palette.warning.main,
    red: theme.palette.error.main, info: theme.palette.info.main, purple: theme.palette.secondary.main,
    grid: theme.palette.divider, axis: theme.palette.text.secondary,
  };
  const [preset, setPreset] = useState<'today' | 'month'>('month');
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [ov, setOv] = useState<Overview | null>(null);
  const [perf, setPerf] = useState<PerfData | null>(null);
  const [appt, setAppt] = useState<ApptDash | null>(null);
  const [board, setBoard] = useState<Board | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setErr('');
    const { from, to } = rangeFor(preset);
    const [a, b, c, d] = await Promise.allSettled([
      api.get<Overview>('/dashboard/overview'),
      api.get<PerfData>('/reports/seller-performance-dashboard', { params: { from, to } }),
      api.get<ApptDash>('/appointments/dashboard'),
      api.get<Board>('/deals/board'),
    ]);
    setOv(a.status === 'fulfilled' ? a.value.data : null);
    setPerf(b.status === 'fulfilled' ? b.value.data : null);
    setAppt(c.status === 'fulfilled' ? c.value.data : null);
    setBoard(d.status === 'fulfilled' ? d.value.data : null);
    if ([a, b, c, d].every((r) => r.status === 'rejected')) setErr(errMsg((a as PromiseRejectedResult).reason));
    setLoading(false);
  }, [preset]);
  useEffect(() => { load(); }, [load]);

  const stages = useMemo(() => (board?.columns ?? []).slice().sort((x, y) => (x.sortOrder ?? 0) - (y.sortOrder ?? 0))
    .map((c) => ({ name: c.name ?? c.key, count: c.count ?? 0, value: c.value ?? 0, won: !!c.isWon })), [board]);
  const projectOpp = useMemo(() => {
    const m = new Map<string, { value: number; count: number }>();
    for (const c of board?.columns ?? []) for (const d of c.deals ?? []) {
      const p = (d.projects && d.projects[0]) || 'Unspecified';
      const e = m.get(p) ?? { value: 0, count: 0 }; e.value += d.value ?? 0; e.count += 1; m.set(p, e);
    }
    return Array.from(m, ([name, v]) => ({ name, ...v })).sort((a, b) => b.value - a.value).slice(0, 6);
  }, [board]);
  const owners = useMemo(() => (perf?.sellers ?? []).slice().sort((a, b) => b.dealValue - a.dealValue).slice(0, 8)
    .map((s) => ({ name: s.name, customers: s.customer, deals: s.deals, value: s.dealValue })), [perf]);
  const apptPie = useMemo(() => appt ? [
    { name: 'Completed', value: appt.completed, fill: C.green },
    { name: 'Confirmed', value: appt.confirmed, fill: C.blue },
    { name: 'Pending', value: appt.pending, fill: C.orange },
    { name: 'Cancelled', value: appt.cancelled, fill: theme.palette.text.disabled },
    { name: 'No-show', value: appt.noShow, fill: C.red },
  ].filter((x) => x.value > 0) : [], [appt, C.green, C.blue, C.orange, C.red, theme.palette.text.disabled]);
  const tick = { fontSize: 11, fill: C.axis };

  const topProject = projectOpp[0]?.name;
  const topOwner = owners[0]?.name;
  const pipelineVal = board?.totals?.value ?? perf?.totals?.totalDealValue ?? 0;

  if (loading) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 10 }}><CircularProgress /></Box>;

  return (
    <Box sx={{ pb: 4 }}>
      {/* 01 header */}
      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1.5} mb={2}>
        <Box>
          <Typography variant="h5" fontWeight={800}>CRM 360° Flow</Typography>
          <Typography variant="body2" color="text.secondary">Visitor → source → pipeline → project → owner → result · live data</Typography>
        </Box>
        <Stack direction="row" alignItems="center" spacing={1}>
          <ToggleButtonGroup size="small" exclusive value={preset} onChange={(_, v) => v && setPreset(v)}>
            <ToggleButton value="today">Today</ToggleButton><ToggleButton value="month">This month</ToggleButton>
          </ToggleButtonGroup>
          <MuiTooltip title="Refresh"><span><IconButton size="small" onClick={load}><RefreshRoundedIcon fontSize="small" /></IconButton></span></MuiTooltip>
        </Stack>
      </Stack>
      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      {/* 02 hero split: Agency | Customer */}
      <Paper sx={{ p: 2.5, borderRadius: 2, mb: 2, background: 'linear-gradient(135deg, rgba(30,136,229,.10), transparent)' }}>
        <Grid container spacing={2} alignItems="center">
          <Grid item xs={12} md={4} textAlign={{ md: 'center' }}>
            <Typography variant="overline" color="text.secondary">On-site today</Typography>
            <Typography variant="h2" fontWeight={800} lineHeight={1}>{nfmt((ov?.totals?.agencies ?? 0) + (ov?.customers?.today ?? 0))}</Typography>
            <Typography variant="caption" color="text.secondary">agencies + customers</Typography>
          </Grid>
          <Grid item xs={6} md={4}>
            <Paper variant="outlined" sx={{ p: 2, borderRadius: 2, textAlign: 'center' }}>
              <Typography variant="overline" color="warning.main">◆ Agency</Typography>
              <Typography variant="h3" fontWeight={800} color="warning.main">{nfmt(ov?.totals?.agencies ?? 0)}</Typography>
              <Typography variant="caption" color="text.secondary">{nfmt(ov?.totals?.activeAssignments ?? 0)} active assignments</Typography>
            </Paper>
          </Grid>
          <Grid item xs={6} md={4}>
            <Paper variant="outlined" sx={{ p: 2, borderRadius: 2, textAlign: 'center' }}>
              <Typography variant="overline" color="primary.main">◉ Customer</Typography>
              <Typography variant="h3" fontWeight={800} color="primary.main">{nfmt(ov?.customers?.today ?? 0)}</Typography>
              <Typography variant="caption" color="text.secondary">customers today</Typography>
            </Paper>
          </Grid>
        </Grid>
      </Paper>

      {/* branches */}
      <Grid container spacing={2}>
        {/* AGENCY branch */}
        <Grid item xs={12} md={6}>
          <BranchHead label="◆ AGENCY BRANCH" kpi={nfmt(ov?.totals?.agencies ?? 0)} color="linear-gradient(90deg,#8A6C34,#B08D4F)" />
          <Stack spacing={2}>
            <Card title="Appointment status today" gno="06" hint="appointment vs walk-in">
              {apptPie.length ? (
                <Stack direction="row" alignItems="center" spacing={2}>
                  <ResponsiveContainer width="52%" height={240}>
                    <PieChart><Pie data={apptPie} dataKey="value" nameKey="name" innerRadius={54} outerRadius={86} paddingAngle={2}>
                      {apptPie.map((e, i) => <Cell key={i} fill={e.fill} />)}</Pie><Tooltip /></PieChart>
                  </ResponsiveContainer>
                  <Stack spacing={0.75} flex={1}>
                    {apptPie.map((e) => (
                      <Stack key={e.name} direction="row" alignItems="center" spacing={1}>
                        <Box sx={{ width: 11, height: 11, borderRadius: '3px', bgcolor: e.fill }} />
                        <Typography variant="body2" flex={1}>{e.name}</Typography>
                        <Typography variant="body2" fontWeight={700}>{e.value}</Typography>
                      </Stack>
                    ))}
                  </Stack>
                </Stack>
              ) : <Pending label="Appointment status" />}
            </Card>
            <Card title="Agency → brought customer?" gno="07">
              <Pending label="Agency-brought-customer split" />
            </Card>
          </Stack>
        </Grid>

        {/* CUSTOMER branch */}
        <Grid item xs={12} md={6}>
          <BranchHead label="◉ CUSTOMER BRANCH" kpi={nfmt(ov?.customers?.today ?? 0)} color="linear-gradient(90deg,#2454b8,#1E88E5)" />
          <Stack spacing={2}>
            <Grid container spacing={2}>
              <Grid item xs={6}><Kpi label="Customers today" value={nfmt(ov?.customers?.today ?? 0)} tone="primary.main" /></Grid>
              <Grid item xs={6}><Kpi label="Customers this week" value={nfmt(ov?.customers?.week ?? 0)} /></Grid>
            </Grid>
            <Card title="Walk-in vs Online" gno="11">
              <Pending label="Customer source / channel split" />
            </Card>
          </Stack>
        </Grid>
      </Grid>

      <Divider sx={{ my: 2.5 }}><Chip label="CONVERGE · pipeline · project · owner" size="small" /></Divider>

      {/* converge: real pipeline/project/owner */}
      <Grid container spacing={2}>
        <Grid item xs={12} md={7}>
          <Card title="Deal pipeline — by stage" gno="15" hint="count per stage">
            {stages.length ? (
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={stages} layout="vertical" margin={{ left: 8, right: 24 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={C.grid} horizontal={false} />
                  <XAxis type="number" tick={tick} /><YAxis type="category" dataKey="name" width={120} tick={tick} />
                  <Tooltip cursor={{ fill: 'rgba(0,0,0,0.04)' }} />
                  <Bar dataKey="count" radius={[0, 4, 4, 0]}>
                    {stages.map((s, i) => <Cell key={i} fill={s.won ? C.green : C.blue} />)}
                    <LabelList dataKey="count" position="right" style={{ fontSize: 11, fill: C.axis }} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : <Pending label="Deal pipeline" />}
          </Card>
        </Grid>
        <Grid item xs={12} md={5}>
          <Card title="Pipeline value — by stage" gno="24" hint="฿ per stage">
            {stages.some((s) => s.value > 0) ? (
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={stages} margin={{ left: 8, right: 8, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={C.grid} vertical={false} />
                  <XAxis dataKey="name" tick={{ ...tick, fontSize: 10 }} interval={0} angle={-15} textAnchor="end" height={54} />
                  <YAxis tickFormatter={(v) => baht(Number(v))} tick={tick} />
                  <Tooltip formatter={(v) => baht(Number(v))} />
                  <Bar dataKey="value" fill={C.purple} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : <Pending label="Pipeline value" />}
          </Card>
        </Grid>
        <Grid item xs={12} md={6}>
          <Card title="Opportunity by project" gno="03" hint="pipeline value">
            {projectOpp.length ? (
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={projectOpp} layout="vertical" margin={{ left: 8, right: 44 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={C.grid} horizontal={false} />
                  <XAxis type="number" tickFormatter={(v) => baht(Number(v))} tick={tick} />
                  <YAxis type="category" dataKey="name" width={120} tick={tick} />
                  <Tooltip formatter={(v) => baht(Number(v))} />
                  <Bar dataKey="value" fill={C.green} radius={[0, 4, 4, 0]}>
                    <LabelList dataKey="value" position="right" formatter={(v: any) => baht(Number(v))} style={{ fontSize: 10, fill: C.axis }} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : <Pending label="Project interest" />}
          </Card>
        </Grid>
        <Grid item xs={12} md={6}>
          <Card title="Sales owner performance" gno="10" hint="customers · deals · value">
            {owners.length ? (
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={owners} margin={{ left: 8, right: 8, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={C.grid} vertical={false} />
                  <XAxis dataKey="name" tick={{ ...tick, fontSize: 10 }} interval={0} angle={-15} textAnchor="end" height={54} />
                  <YAxis tick={tick} /><Tooltip />
                  <Bar dataKey="customers" name="Customers" fill={C.blue} radius={[3, 3, 0, 0]} />
                  <Bar dataKey="deals" name="Deals" fill={C.orange} radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : <Pending label="Sales owner performance" />}
          </Card>
        </Grid>
      </Grid>

      {/* executive summary */}
      <Divider sx={{ my: 2.5 }}><Chip label="TODAY AT A GLANCE" size="small" /></Divider>
      <Grid container spacing={1.5}>
        <Grid item xs={6} sm={4} md={2}><Kpi label="Agencies" value={nfmt(ov?.totals?.agencies ?? 0)} tone="warning.main" /></Grid>
        <Grid item xs={6} sm={4} md={2}><Kpi label="Customers today" value={nfmt(ov?.customers?.today ?? 0)} tone="primary.main" /></Grid>
        <Grid item xs={6} sm={4} md={2}><Kpi label="Appointments" value={nfmt(appt?.total ?? 0)} tone="success.main" /></Grid>
        <Grid item xs={6} sm={4} md={2}><Kpi label="Deals" value={nfmt(perf?.totals?.totalDeals ?? 0)} /></Grid>
        <Grid item xs={6} sm={4} md={2}><Kpi label="Pipeline value" value={baht(pipelineVal)} tone="secondary.main" /></Grid>
        <Grid item xs={6} sm={4} md={2}>
          <Paper sx={{ p: 2, borderRadius: 2, height: '100%' }}>
            <Typography variant="caption" color="text.secondary" fontWeight={700}>Top project · owner</Typography>
            <Typography variant="subtitle1" fontWeight={800} noWrap>{topProject ?? '—'}</Typography>
            <Typography variant="body2" color="text.secondary" noWrap>{topOwner ?? '—'}</Typography>
          </Paper>
        </Grid>
      </Grid>

      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
        Live data from the CRM. Flow panels marked “pending data instrumentation” (customer source, purpose/topics,
        walk-in/online split, quota, sale/rent, holding/reservation) require backend aggregation not yet available and are intentionally not shown with placeholder numbers.
      </Typography>
    </Box>
  );
}
