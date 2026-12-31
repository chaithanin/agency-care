import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Paper, Grid, Stack, Typography, Chip,
  ToggleButtonGroup, ToggleButton, IconButton, Tooltip as MuiTooltip, useTheme,
  Table, TableBody, TableCell, TableHead, TableRow,
} from '@mui/material';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Cell,
  Tooltip, PieChart, Pie, LabelList,
} from 'recharts';
import { api, errMsg } from '../api/client';
import LoadError from '../components/LoadError';
import StaffName from '../components/StaffName';
import { CardSkeleton } from '../components/Skeletons';
import { statusColor, statusLabel } from '../utils/status';
import { formatMoneyShort } from '../utils/format';
import { CROSSHAIR, motionProps } from '../components/ui/chartMotion';
import NameTick from '../components/NameTick';

/**
 * CRM 360° Analytics — executive daily command view.
 * Wired ONLY to existing aggregation endpoints (no mock data):
 *   /dashboard/overview  · /reports/seller-performance-dashboard
 *   /appointments/dashboard · /deals/board
 * Charts whose data has no backend aggregation are intentionally omitted.
 */

// ── endpoint shapes (subset we consume) ──────────────────────────────────────
interface Overview {
  totals?: { agencies: number; activeAssignments: number; holdings: number; appointmentsToday: number; sellers: number };
  customers?: { today: number; week: number; month: number };
  todayAppointments?: Array<{ id: string; time: string; seller: string; agency: string; contact: string; type: string; status: string }>;
}
interface Seller {
  id: string; name: string; customer: number; deals: number; dealValue: number;
  perfScore: number; status: 'Met' | 'Partial' | 'Missed'; visits: number; ohCount: number;
}
interface PerfData {
  sellers?: Seller[];
  totals?: { totalAgencies: number; totalDeals: number; totalDealValue: number; grandVisits: number; grandCalls: number };
}
interface ApptDash { total: number; confirmed: number; pending: number; cancelled: number; completed: number; noShow: number }
interface DealCard { value: number; projects?: string[] }
interface Column { key: string; name?: string; sortOrder?: number; isWon?: boolean; count: number; value: number; deals?: DealCard[] }
interface Board { columns?: Column[]; totals?: { count: number; units: number; value: number } }

// ── helpers ───────────────────────────────────────────────────────────────
const iso = (d: Date) => d.toISOString().slice(0, 10);
const rangeFor = (preset: 'today' | 'month') => {
  const now = new Date();
  if (preset === 'today') return { from: iso(now), to: iso(now) };
  return { from: iso(new Date(now.getFullYear(), now.getMonth(), 1)), to: iso(now) };
};
// chart ticks / tooltips / bar labels only — on-screen KPI values use formatMoneyShort
const baht = (n: number) =>
  n >= 1_000_000 ? `฿${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `฿${(n / 1000).toFixed(0)}K` : `฿${n.toLocaleString()}`;
const nfmt = (n: number) => n.toLocaleString('en-US');

// ── KPI card ────────────────────────────────────────────────────────────────
function Kpi({ label, value, tone }: { label: string; value: string | number; tone?: string }) {
  return (
    <Paper sx={{ p: 2, borderRadius: 2, height: '100%', display: 'flex', flexDirection: 'column', gap: 0.5 }}>
      <Typography variant="h4" fontWeight={800} sx={{ color: tone ?? 'primary.main', lineHeight: 1.1 }}>{value}</Typography>
      <Typography variant="body2" fontWeight={600} color="text.secondary">{label}</Typography>
    </Paper>
  );
}

function CardBox({ title, hint, children, minH = 300 }: { title: string; hint?: string; children: React.ReactNode; minH?: number }) {
  return (
    <Paper sx={{ p: 2, borderRadius: 2, height: '100%' }}>
      <Stack direction="row" alignItems="baseline" justifyContent="space-between" spacing={1} mb={1.5}>
        <Typography variant="subtitle1" fontWeight={700}>{title}</Typography>
        {hint && <Typography variant="caption" color="text.secondary">{hint}</Typography>}
      </Stack>
      <Box sx={{ minHeight: minH }}>{children}</Box>
    </Paper>
  );
}

export default function Crm360Page() {
  const theme = useTheme();
  const C = {
    blue: theme.palette.primary.main,
    green: theme.palette.success.main,
    orange: theme.palette.warning.main,
    red: theme.palette.error.main,
    info: theme.palette.info.main,
    purple: theme.palette.secondary.main,
    grid: theme.palette.divider,
    axis: theme.palette.text.secondary,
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
    // Each source is optional — a failed endpoint hides its charts, never the whole page.
    const [ovR, perfR, apptR, boardR] = await Promise.allSettled([
      api.get<Overview>('/dashboard/overview'),
      api.get<PerfData>('/reports/seller-performance-dashboard', { params: { from, to } }),
      api.get<ApptDash>('/appointments/dashboard'),
      api.get<Board>('/deals/board'),
    ]);
    setOv(ovR.status === 'fulfilled' ? ovR.value.data : null);
    setPerf(perfR.status === 'fulfilled' ? perfR.value.data : null);
    setAppt(apptR.status === 'fulfilled' ? apptR.value.data : null);
    setBoard(boardR.status === 'fulfilled' ? boardR.value.data : null);
    if ([ovR, perfR, apptR, boardR].every((r) => r.status === 'rejected')) {
      setErr(errMsg((ovR as PromiseRejectedResult).reason));
    }
    setLoading(false);
  }, [preset]);

  useEffect(() => { load(); }, [load]);

  // ── derived chart data ────────────────────────────────────────────────────
  const stages = useMemo(() => {
    const cols = (board?.columns ?? []).slice().sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    return cols.map((c) => ({ name: c.name ?? c.key, count: c.count ?? 0, value: c.value ?? 0, won: !!c.isWon }));
  }, [board]);

  const projectOpp = useMemo(() => {
    const m = new Map<string, { value: number; count: number }>();
    for (const c of board?.columns ?? []) {
      for (const d of c.deals ?? []) {
        const proj = (d.projects && d.projects[0]) || 'Unspecified';
        const e = m.get(proj) ?? { value: 0, count: 0 };
        e.value += d.value ?? 0; e.count += 1; m.set(proj, e);
      }
    }
    return Array.from(m, ([name, v]) => ({ name, ...v })).sort((a, b) => b.value - a.value).slice(0, 6);
  }, [board]);

  const owners = useMemo(
    () => (perf?.sellers ?? []).slice().sort((a, b) => b.dealValue - a.dealValue).slice(0, 8)
      .map((s) => ({ name: s.name, customers: s.customer, deals: s.deals, value: s.dealValue, score: s.perfScore })),
    [perf],
  );

  const achievement = useMemo(() => {
    const acc = { Met: 0, Partial: 0, Missed: 0 };
    for (const s of perf?.sellers ?? []) acc[s.status] = (acc[s.status] ?? 0) + 1;
    return [
      { name: 'Met', value: acc.Met, fill: C.green },
      { name: 'Partial', value: acc.Partial, fill: C.orange },
      { name: 'Missed', value: acc.Missed, fill: C.red },
    ].filter((x) => x.value > 0);
  }, [perf, C.green, C.orange, C.red]);

  const apptPie = useMemo(() => {
    if (!appt) return [];
    return [
      { name: 'Completed', value: appt.completed, fill: C.green },
      { name: 'Confirmed', value: appt.confirmed, fill: C.blue },
      { name: 'Pending', value: appt.pending, fill: C.orange },
      { name: 'Cancelled', value: appt.cancelled, fill: theme.palette.text.disabled },
      { name: 'No-show', value: appt.noShow, fill: C.red },
    ].filter((x) => x.value > 0);
  }, [appt, C.green, C.blue, C.orange, C.red, theme.palette.text.disabled]);

  const tickStyle = { fontSize: 11, fill: C.axis };

  if (loading) {
    return <Box sx={{ pb: 4 }}><CardSkeleton count={6} height={110} /><CardSkeleton count={2} height={300} /></Box>;
  }

  return (
    <Box sx={{ pb: 4 }}>
      {/* header */}
      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1.5} mb={2}>
        <Box>
          <Typography variant="h5" fontWeight={800}>CRM 360° Analytics</Typography>
          <Typography variant="body2" color="text.secondary">
            Executive daily overview · live data from the CRM
          </Typography>
        </Box>
        <Stack direction="row" alignItems="center" spacing={1}>
          <ToggleButtonGroup size="small" exclusive value={preset} onChange={(_, v) => v && setPreset(v)}>
            <ToggleButton value="today">Today</ToggleButton>
            <ToggleButton value="month">This month</ToggleButton>
          </ToggleButtonGroup>
          <MuiTooltip title="Refresh"><span><IconButton size="small" onClick={load} aria-label="Refresh"><RefreshRoundedIcon fontSize="small" /></IconButton></span></MuiTooltip>
        </Stack>
      </Stack>

      {err && <LoadError what="CRM 360° data" error={err} onRetry={load} />}

      {/* ── KPI row ── */}
      <Grid container spacing={1.5} mb={0.5}>
        {ov?.totals && <Grid item xs={6} sm={4} md={2}><Kpi label="Agencies" value={nfmt(ov.totals.agencies)} /></Grid>}
        {ov?.customers && <Grid item xs={6} sm={4} md={2}><Kpi label="Customers today" value={nfmt(ov.customers.today)} tone="info.main" /></Grid>}
        {appt && <Grid item xs={6} sm={4} md={2}><Kpi label="Appointments today" value={nfmt(appt.total)} tone="success.main" /></Grid>}
        {ov?.totals && <Grid item xs={6} sm={4} md={2}><Kpi label="Active sellers" value={nfmt(ov.totals.sellers)} /></Grid>}
        {perf?.totals && <Grid item xs={6} sm={4} md={2}><Kpi label="Deals" value={nfmt(perf.totals.totalDeals)} tone="warning.main" /></Grid>}
        {(perf?.totals || board?.totals) && (
          <Grid item xs={6} sm={4} md={2}>
            <Kpi label="Pipeline value" value={formatMoneyShort(board?.totals?.value ?? perf?.totals?.totalDealValue ?? 0)} tone="secondary.main" />
          </Grid>
        )}
      </Grid>

      <Grid container spacing={2} mt={0.5}>
        {/* Pipeline funnel (deal stages) */}
        {stages.length > 0 && (
          <Grid item xs={12} md={7}>
            <CardBox title="Deal Pipeline — by stage" hint="count per stage">
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={stages} layout="vertical" margin={{ left: 8, right: 24 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={C.grid} horizontal={false} />
                  <XAxis type="number" tick={tickStyle} />
                  <YAxis type="category" dataKey="name" width={120} interval={0} tick={(t) => <NameTick {...t} fontSize={tickStyle.fontSize} fill={tickStyle.fill} />} />
                  <Tooltip cursor={{ fill: 'rgba(0,0,0,0.04)' }} />
                  <Bar {...motionProps(0)} dataKey="count" radius={[0, 4, 4, 0]}>
                    {stages.map((s, i) => <Cell key={i} fill={s.won ? C.green : C.blue} />)}
                    <LabelList dataKey="count" position="right" style={{ fontSize: 11, fill: C.axis }} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </CardBox>
          </Grid>
        )}

        {/* Appointment status */}
        {apptPie.length > 0 && (
          <Grid item xs={12} md={5}>
            <CardBox title="Appointments today — status">
              <Stack direction="row" alignItems="center" spacing={2}>
                <ResponsiveContainer width="55%" height={280}>
                  <PieChart>
                    <Pie {...motionProps(0)} data={apptPie} dataKey="value" nameKey="name" innerRadius={58} outerRadius={92} paddingAngle={2}>
                      {apptPie.map((e, i) => <Cell key={i} fill={e.fill} />)}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
                <Stack spacing={1} flex={1}>
                  {apptPie.map((e) => (
                    <Stack key={e.name} direction="row" alignItems="center" spacing={1}>
                      <Box sx={{ width: 11, height: 11, borderRadius: '3px', bgcolor: e.fill }} />
                      <Typography variant="body2" flex={1}>{e.name}</Typography>
                      <Typography variant="body2" fontWeight={700}>{e.value}</Typography>
                    </Stack>
                  ))}
                </Stack>
              </Stack>
            </CardBox>
          </Grid>
        )}

        {/* Pipeline value by stage */}
        {stages.some((s) => s.value > 0) && (
          <Grid item xs={12} md={7}>
            <CardBox title="Pipeline value — by stage" hint="฿ per stage">
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={stages} margin={{ left: 8, right: 8, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={C.grid} vertical={false} />
                  <XAxis dataKey="name" interval={0} angle={-15} textAnchor="end" height={54} tick={(t) => <NameTick {...t} side="bottom" fontSize={10} fill={tickStyle.fill} />} />
                  <YAxis tickFormatter={(v) => baht(Number(v))} tick={tickStyle} />
                  <Tooltip cursor={CROSSHAIR} formatter={(v) => baht(Number(v))} />
                  <Bar {...motionProps(0)} dataKey="value" fill={C.purple} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </CardBox>
          </Grid>
        )}

        {/* Seller target achievement */}
        {achievement.length > 0 && (
          <Grid item xs={12} md={5}>
            <CardBox title="Seller target achievement">
              <Stack direction="row" alignItems="center" spacing={2}>
                <ResponsiveContainer width="55%" height={280}>
                  <PieChart>
                    <Pie {...motionProps(0)} data={achievement} dataKey="value" nameKey="name" innerRadius={58} outerRadius={92} paddingAngle={2}>
                      {achievement.map((e, i) => <Cell key={i} fill={e.fill} />)}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
                <Stack spacing={1} flex={1}>
                  {achievement.map((e) => (
                    <Stack key={e.name} direction="row" alignItems="center" spacing={1}>
                      <Box sx={{ width: 11, height: 11, borderRadius: '3px', bgcolor: e.fill }} />
                      <Typography variant="body2" flex={1}>{e.name}</Typography>
                      <Typography variant="body2" fontWeight={700}>{e.value}</Typography>
                    </Stack>
                  ))}
                </Stack>
              </Stack>
            </CardBox>
          </Grid>
        )}

        {/* Opportunity by project (client-aggregated from deals) */}
        {projectOpp.length > 0 && (
          <Grid item xs={12} md={6}>
            <CardBox title="Opportunity by project" hint="pipeline value">
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={projectOpp} layout="vertical" margin={{ left: 8, right: 40 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={C.grid} horizontal={false} />
                  <XAxis type="number" tickFormatter={(v) => baht(Number(v))} tick={tickStyle} />
                  <YAxis type="category" dataKey="name" width={120} interval={0} tick={(t) => <NameTick {...t} fontSize={tickStyle.fontSize} fill={tickStyle.fill} />} />
                  <Tooltip cursor={CROSSHAIR} formatter={(v) => baht(Number(v))} />
                  <Bar {...motionProps(0)} dataKey="value" fill={C.green} radius={[0, 4, 4, 0]}>
                    <LabelList dataKey="value" position="right" formatter={(v: any) => baht(Number(v))} style={{ fontSize: 10, fill: C.axis }} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </CardBox>
          </Grid>
        )}

        {/* Sales owner performance */}
        {owners.length > 0 && (
          <Grid item xs={12} md={6}>
            <CardBox title="Sales owner performance" hint="customers · deals · value">
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={owners} margin={{ left: 8, right: 8, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={C.grid} vertical={false} />
                  <XAxis dataKey="name" interval={0} angle={-15} textAnchor="end" height={54} tick={(t) => <NameTick {...t} side="bottom" fontSize={10} fill={tickStyle.fill} />} />
                  <YAxis tick={tickStyle} />
                  <Tooltip cursor={CROSSHAIR} />
                  <Bar {...motionProps(0)} dataKey="customers" name="Customers" fill={C.blue} radius={[3, 3, 0, 0]} />
                  <Bar {...motionProps(1)} dataKey="deals" name="Deals" fill={C.orange} radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </CardBox>
          </Grid>
        )}

        {/* Today's appointments (compact table — the small allowed table) */}
        {ov?.todayAppointments && ov.todayAppointments.length > 0 && (
          <Grid item xs={12}>
            <CardBox title="Today's appointments" hint={`${ov.todayAppointments.length} scheduled`} minH={0}>
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>Time</TableCell><TableCell>Seller</TableCell><TableCell>Agency</TableCell>
                      <TableCell>Contact</TableCell><TableCell>Type</TableCell><TableCell>Status</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {ov.todayAppointments.slice(0, 12).map((a) => (
                      <TableRow key={a.id} hover>
                        <TableCell>{a.time}</TableCell>
                        <TableCell><StaffName name={a.seller} /></TableCell>
                        <TableCell>{a.agency}</TableCell>
                        <TableCell>{a.contact}</TableCell>
                        <TableCell>{a.type}</TableCell>
                        <TableCell><Chip size="small" label={statusLabel(a.status)} color={statusColor(a.status, 'plan')} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Box>
            </CardBox>
          </Grid>
        )}
      </Grid>

      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
        Live data from the CRM · charts that have no aggregation source yet are intentionally omitted.
      </Typography>
    </Box>
  );
}
