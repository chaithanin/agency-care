import { useEffect, useMemo, useState } from 'react';
import {
  Box, Chip, LinearProgress, Paper, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, TextField, Tooltip, Typography, Grid, Card, CardContent,
  Dialog, DialogTitle, DialogContent, IconButton, InputAdornment, Divider, MenuItem,
} from '@mui/material';
import {
  Search, Groups, EventNote, PeopleAlt, Close,
  CheckCircle, DoNotDisturbOn, FiberManualRecord,
} from '@mui/icons-material';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useT } from '../i18n';
import { ExportPdfButton } from '../components/ExportPdfButton';

interface Summary {
  date: string;
  agencies: { total: number; active: number; inactive: number };
  visits: { planned: number; done: number; pending: number; completionPct: number };
  employees: number;
  perEmployee: { employeeId: string; name: string; code: string; planned: number; done: number; completionPct: number }[];
}
interface WeekDay { date: string; planned: number; done: number; }
interface TodayPlan {
  id: string; status: string; planDate: string; actionType?: string | null; priority?: string;
  agency: { code: string; name: string; phone?: string | null; zone?: string | null };
  employee: { name: string; code: string };
  checkin?: { checkinAt: string; withinRadius: boolean } | null;
  report?: { id: string } | null;
}
interface OvSeller {
  id: string; name: string; code: string; position: string;
  agencies: number; visitsDone: number; visitsPlanned: number; calls: number;
  customers: number; appointmentsToday: number; active: boolean; status: string; offReason: string | null;
  week?: { planned: number; completed: number; missed: number; agencyClosed: number; visitedSuccessfully: number; unableToComplete: number; completionPct: number };
}
interface OvAppt { id: string; time: string; seller: string; agency: string; contact: string; type: string; status: string }
interface Overview {
  date: string;
  range: { from: string; to: string };
  newLeads: { total: number; byType: { walk_in: number; online: number; agency: number; unspecified: number }; platforms: { key: string; label: string; count: number }[] };
  holdings: number;
  sellersActive: number;
  weekPlan: { planned: number; visitedSuccessfully: number; unableToComplete: number; completionPct: number };
  totals: { agencies: number; activeAssignments: number; sellers: number };
  attendance: { working: { name: string; code: string }[]; off: { name: string; code: string; reason: string | null }[] };
  sellers: OvSeller[];
  todayAppointments: OvAppt[];
}
interface FilterOpts { teams: { id: string; name: string }[]; sellers: { id: string; name: string; code: string; teamId: string | null; position: string }[] }
interface ComplianceRow { name: string; position: string; planned: number; met: boolean }
interface PlanRow { id: string; date: string; agency: string; seller: string; status: string; reportComplete: boolean; reason: string }
interface PlanReport {
  id: string; planDate: string; status: string; actionType?: string | null;
  agency?: { code: string; name: string } | null; employee?: { name: string } | null;
  report?: { purposes: string[]; visitType?: string | null; summary?: string | null; conversation?: string | null; problems?: string | null; actionPlan?: string | null; interestLevel?: string | null; newLeads?: number | null; nextVisitDate?: string | null; recipientName?: string | null } | null;
}

const todayStr = () => new Date().toISOString().slice(0, 10);
const addDays = (s: string, n: number) => { const d = new Date(s); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const fmtDate = (s: string) => new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const fmtShort = (s: string) => new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/** Title whose leading word tracks the selected date range. */
function rangeTitle(from: string, to: string): string {
  const t = todayStr();
  if (from === to) {
    if (from === t) return "Today's Overview";
    if (from === addDays(t, -1)) return "Yesterday's Overview";
    return `Overview · ${fmtDate(from)}`;
  }
  return `Overview · ${fmtShort(from)} – ${fmtDate(to)}`;
}

/** Small "live now — ignores the date range" marker. */
function LivePill() {
  return (
    <Tooltip title="Live now — a current snapshot, not affected by the date range">
      <Chip size="small" icon={<FiberManualRecord sx={{ fontSize: 10, color: '#16a34a !important' }} />} label="LIVE"
        sx={{ height: 18, fontSize: 10, fontWeight: 700, letterSpacing: '.05em', color: '#16a34a', bgcolor: 'rgba(22,163,74,.12)' }} />
    </Tooltip>
  );
}

const statusColor: Record<string, 'default' | 'success' | 'warning' | 'error' | 'info' | 'primary'> = {
  pending: 'warning', confirmed: 'primary', done: 'success', cancelled: 'error',
  rescheduled: 'default', on_route: 'primary',
};

function WeeklyChart({ days }: { days: WeekDay[] }) {
  if (!days.length) return null;
  const maxVal = Math.max(...days.map((d) => d.planned), 1);
  const BAR_H = 100, BAR_W = 32, GAP = 12;
  const total_w = days.length * (BAR_W + GAP) + 40;
  return (
    <Paper sx={{ p: 2 }}>
      <Typography variant="subtitle2" fontWeight={700} mb={1}>7-Day Visit Overview</Typography>
      <Box sx={{ overflowX: 'auto' }}>
        <svg width={total_w} height={BAR_H + 40} style={{ display: 'block' }}>
          {days.map((d, i) => {
            const x = 20 + i * (BAR_W + GAP);
            const planH = Math.round((d.planned / maxVal) * BAR_H);
            const doneH = Math.round((d.done / maxVal) * BAR_H);
            return (
              <g key={d.date}>
                <rect x={x} y={BAR_H - planH} width={BAR_W} height={planH} fill="#e0e7ff" rx={3} />
                <rect x={x} y={BAR_H - doneH} width={BAR_W} height={doneH} fill="#6366f1" rx={3} />
                <text x={x + BAR_W / 2} y={BAR_H - planH - 4} textAnchor="middle" fontSize={10} fill="#888">{d.planned > 0 ? `${d.done}/${d.planned}` : ''}</text>
                <text x={x + BAR_W / 2} y={BAR_H + 14} textAnchor="middle" fontSize={10} fill="#888">{d.date.slice(5)}</text>
              </g>
            );
          })}
        </svg>
      </Box>
    </Paper>
  );
}

export default function DashboardPage() {
  const { t } = useT();

  // ── Master date-range (single source of truth) + Team/Seller filters ──
  const [from, setFrom] = useState(todayStr());
  const [to, setTo] = useState(todayStr());
  const [team, setTeam] = useState('');
  const [seller, setSeller] = useState('');
  const [opts, setOpts] = useState<FilterOpts>({ teams: [], sellers: [] });
  const [search, setSearch] = useState('');

  const [ov, setOv] = useState<Overview | null>(null);
  const [dpc, setDpc] = useState<{ totalUsers: number; meetingTarget: number; belowTarget: number; target: number; rows: ComplianceRow[] } | null>(null);
  const [data, setData] = useState<Summary | null>(null);
  const [weekDays, setWeekDays] = useState<WeekDay[]>([]);
  const [todayPlans, setTodayPlans] = useState<TodayPlan[]>([]);
  const [loading, setLoading] = useState(false);

  // drill state
  const [compDrill, setCompDrill] = useState<{ title: string; rows: ComplianceRow[]; showMet: boolean } | null>(null);
  const [planDrill, setPlanDrill] = useState<{ title: string; rows: PlanRow[] } | null>(null);
  const [report, setReport] = useState<PlanReport | null>(null);

  const q = () => { const p = new URLSearchParams(); p.set('from', from); p.set('to', to); if (team) p.set('team', team); if (seller) p.set('seller', seller); return p.toString(); };
  const scopeQ = () => { const p = new URLSearchParams(); if (team) p.set('team', team); if (seller) p.set('seller', seller); return p.toString(); };

  useEffect(() => {
    api.get<FilterOpts>('/dashboard/filters').then((r) => setOpts(r.data)).catch(() => {});
  }, []);

  // seller options cascade from the selected team
  const sellerOpts = useMemo(() => opts.sellers.filter((s) => !team || s.teamId === team), [opts.sellers, team]);
  // reset seller if it falls outside the chosen team
  useEffect(() => { if (seller && !sellerOpts.some((s) => s.id === seller)) setSeller(''); }, [team]); // eslint-disable-line

  useEffect(() => {
    setLoading(true);
    Promise.all([
      api.get<Overview>(`/dashboard/overview?${q()}`).then((r) => setOv(r.data)).catch(() => {}),
      api.get(`/daily-compliance/kpi?${scopeQ()}`).then((r) => setDpc(r.data)).catch(() => {}),
      api.get('/dashboard/summary', { params: { date: from } }).then((r) => setData(r.data)).catch(() => {}),
      api.get('/dashboard/weekly').then((r) => setWeekDays(r.data.days ?? [])).catch(() => {}),
      api.get('/dashboard/today-plans', { params: { from, to } }).then((r) => setTodayPlans(r.data ?? [])).catch(() => {}),
    ]).finally(() => setLoading(false));
  }, [from, to, team, seller]); // eslint-disable-line

  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const matchWords = (hay: string) => words.every((w) => hay.toLowerCase().includes(w));
  const sellersFiltered = useMemo(() => (ov?.sellers ?? []).filter((s) => !words.length || matchWords(`${s.name} ${s.code} ${s.position}`)), [ov, search]); // eslint-disable-line
  const apptsFiltered = useMemo(() => (ov?.todayAppointments ?? []).filter((a) => !words.length || matchWords(`${a.seller} ${a.agency} ${a.contact} ${a.type}`)), [ov, search]); // eslint-disable-line

  const openPlanDrill = async (bucket: string, title: string) => {
    setPlanDrill({ title, rows: [] });
    try { const r = await api.get<PlanRow[]>(`/dashboard/plan-list?bucket=${bucket}&${scopeQ()}`); setPlanDrill({ title, rows: r.data ?? [] }); }
    catch { setPlanDrill({ title, rows: [] }); }
  };
  const openReport = async (planId: string) => {
    try { const r = await api.get<PlanReport>(`/dashboard/plan/${planId}/report`); setReport(r.data); } catch { /* ignore */ }
  };

  const nl = ov?.newLeads;
  const breakdown = nl ? [
    ['Walk-in', nl.byType.walk_in], ['Online', nl.byType.online], ['Agency', nl.byType.agency],
    ...(nl.byType.unspecified ? [['Unspecified', nl.byType.unspecified] as [string, number]] : []),
  ] as [string, number][] : [];

  return (
    <Box>
      {/* Header — dynamic title + master date-range */}
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
        <Typography variant="h5" fontWeight={700}>{rangeTitle(from, to)}</Typography>
        <Stack direction="row" spacing={1} alignItems="center">
          <TextField size="small" type="date" label="From" value={from} onChange={(e) => { const v = e.target.value; setFrom(v); if (v > to) setTo(v); }} InputLabelProps={{ shrink: true }} />
          <TextField size="small" type="date" label="To" value={to} onChange={(e) => { const v = e.target.value; setTo(v); if (v < from) setFrom(v); }} InputLabelProps={{ shrink: true }} />
        </Stack>
      </Stack>

      {loading && <LinearProgress sx={{ mb: 1 }} />}

      {/* Search + Team + Seller */}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} mb={2}>
        <TextField fullWidth size="small" value={search} onChange={(e) => setSearch(e.target.value)}
          placeholder="Search everything — seller / agency / customer / numbers (multiple words at once)"
          InputProps={{ startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment> }} />
        <TextField select size="small" label="Team" value={team} onChange={(e) => setTeam(e.target.value)} sx={{ minWidth: 180 }}>
          <MenuItem value=""><em>All Teams</em></MenuItem>
          {opts.teams.map((tm) => <MenuItem key={tm.id} value={tm.id}>{tm.name}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Seller" value={seller} onChange={(e) => setSeller(e.target.value)} sx={{ minWidth: 200 }}>
          <MenuItem value=""><em>All Sellers</em></MenuItem>
          {sellerOpts.map((s) => <MenuItem key={s.id} value={s.id}>{s.name} ({s.code})</MenuItem>)}
        </TextField>
      </Stack>

      {ov && (
        <Box mb={3}>
          {/* Stat cards: New Lead Registered (range) · Holding (live) · Sellers Active Today (live) */}
          <Grid container spacing={2} mb={1}>
            <Grid item xs={12} sm={6} md={4}>
              <Card variant="outlined" sx={{ borderTop: '3px solid #4F46E5', height: '100%' }}>
                <CardContent sx={{ py: 1.75 }}>
                  <Typography variant="caption" color="text.secondary">New Lead Registered</Typography>
                  <Typography variant="h4" fontWeight={800} sx={{ color: '#4F46E5', lineHeight: 1.1 }}>{nl?.total ?? 0}</Typography>
                  <Typography variant="caption" color="text.disabled" sx={{ fontSize: 10 }}>{from === to ? fmtDate(from) : `${fmtShort(from)} – ${fmtDate(to)}`}</Typography>
                  <Box sx={{ mt: 1, display: 'flex', flexWrap: 'wrap', gap: 0.75, alignItems: 'center' }}>
                    {breakdown.map(([lab, n], i) => (
                      <Typography key={lab} variant="caption" sx={{ fontSize: 11.5 }}>
                        {i > 0 && <Box component="span" sx={{ color: 'text.disabled', mx: 0.4 }}>·</Box>}
                        <b>{lab}</b> {n}
                      </Typography>
                    ))}
                  </Box>
                  {nl && nl.byType.online > 0 && nl.platforms.length > 0 && (
                    <Typography variant="caption" color="text.disabled" sx={{ display: 'block', mt: 0.5, fontSize: 10.5 }}>
                      Online: {nl.platforms.map((p) => `${p.label} ${p.count}`).join(' · ')}
                    </Typography>
                  )}
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={6} sm={3} md={4}>
              <Card variant="outlined" sx={{ borderTop: '3px solid #f59e0b', height: '100%' }}>
                <CardContent sx={{ py: 1.75, textAlign: 'center', '&:last-child': { pb: 1.75 } }}>
                  <Stack direction="row" justifyContent="center" alignItems="center" gap={0.75} mb={0.25}><LivePill /></Stack>
                  <Typography variant="h4" fontWeight={800} sx={{ color: '#f59e0b', lineHeight: 1.1 }}>{ov.holdings}</Typography>
                  <Typography variant="caption" color="text.secondary">Holding</Typography>
                  <Typography variant="caption" color="text.disabled" display="block" sx={{ fontSize: 10 }}>deals in the Holding stage now</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={6} sm={3} md={4}>
              <Card variant="outlined" sx={{ borderTop: '3px solid #16a34a', height: '100%' }}>
                <CardContent sx={{ py: 1.75, textAlign: 'center', '&:last-child': { pb: 1.75 } }}>
                  <Stack direction="row" justifyContent="center" alignItems="center" gap={0.75} mb={0.25}><LivePill /></Stack>
                  <Typography variant="h4" fontWeight={800} sx={{ color: '#16a34a', lineHeight: 1.1 }}>{ov.sellersActive}</Typography>
                  <Typography variant="caption" color="text.secondary">Sellers Active Today</Typography>
                  <Typography variant="caption" color="text.disabled" display="block" sx={{ fontSize: 10 }}>did a visit / call / office visit / task</Typography>
                </CardContent>
              </Card>
            </Grid>
          </Grid>

          {/* Daily Activity Compliance — live; three clickable boxes */}
          {dpc && (
            <Paper sx={{ p: 2, mb: 2 }}>
              <Stack direction="row" alignItems="center" justifyContent="space-between" mb={1.5}>
                <Stack direction="row" alignItems="center" gap={1}>
                  <Typography variant="subtitle1" fontWeight={800}>Daily Activity Compliance</Typography>
                  <LivePill />
                </Stack>
                <Chip size="small" label={`Target ≥ ${dpc.target}`} variant="outlined" />
              </Stack>
              <Grid container spacing={2}>
                {([
                  ['Total Users', dpc.totalUsers, '#6366f1', 'total'],
                  ['Meeting Target', dpc.meetingTarget, '#22c55e', 'meeting'],
                  ['Below Target', dpc.belowTarget, dpc.belowTarget ? '#ef4444' : '#94a3b8', 'below'],
                ] as [string, number, string, string][]).map(([label, val, color, kind]) => (
                  <Grid item xs={4} key={label}>
                    <Card variant="outlined" sx={{ borderTop: `3px solid ${color}`, cursor: 'pointer', '&:hover': { boxShadow: 3 } }}
                      onClick={() => {
                        const rows = kind === 'meeting' ? dpc.rows.filter((r) => r.met) : kind === 'below' ? dpc.rows.filter((r) => !r.met) : dpc.rows;
                        setCompDrill({ title: label, rows, showMet: kind === 'total' });
                      }}>
                      <CardContent sx={{ py: 1.5, textAlign: 'center', '&:last-child': { pb: 1.5 } }}>
                        <Typography variant="h5" fontWeight={800} sx={{ color }}>{val}</Typography>
                        <Typography variant="caption" color="text.secondary">{label}</Typography>
                      </CardContent>
                    </Card>
                  </Grid>
                ))}
              </Grid>
            </Paper>
          )}

          {/* Plan vs Actual — live this week */}
          <Paper sx={{ p: 2, mb: 2 }}>
            <Stack direction="row" alignItems="center" gap={1} mb={1.5}>
              <Typography variant="subtitle1" fontWeight={800}>Plan vs Actual</Typography>
              <LivePill />
              <Typography variant="caption" color="text.disabled">this week</Typography>
            </Stack>
            <Grid container spacing={2}>
              {([
                ['Planned', ov.weekPlan.planned, '#475569', 'All plans this week', 'planned'],
                ['Visited Successfully', ov.weekPlan.visitedSuccessfully, '#16a34a', 'Completed successfully', 'visited'],
                ['Unable to Complete Visit / Call', ov.weekPlan.unableToComplete, '#dc2626', 'Cancelled / couldn’t complete', 'unable'],
                ['Plan Completion', `${ov.weekPlan.completionPct}%`, '#7c3aed', `${ov.weekPlan.completionPct}% of planned executed`, ''],
              ] as [string, number | string, string, string, string][]).map(([label, val, color, sub, bucket]) => (
                <Grid item xs={6} sm={3} key={label}>
                  <Card variant="outlined" sx={{ borderTop: `3px solid ${color}`, height: '100%', cursor: bucket ? 'pointer' : 'default', '&:hover': bucket ? { boxShadow: 3 } : undefined }}
                    onClick={bucket ? () => openPlanDrill(bucket, label) : undefined}>
                    <CardContent sx={{ py: 1.5, textAlign: 'center', '&:last-child': { pb: 1.5 } }}>
                      <Typography variant="h5" fontWeight={800} sx={{ color }}>{val}</Typography>
                      <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
                      <Typography variant="caption" color="text.disabled" sx={{ fontSize: 10 }}>{sub}</Typography>
                    </CardContent>
                  </Card>
                </Grid>
              ))}
            </Grid>
          </Paper>

          {/* Seller table + attendance (boxes 6 / 7) */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '2fr 1fr' }, gap: 2 }}>
            <Paper sx={{ p: 2 }}>
              <Stack direction="row" alignItems="center" gap={1} mb={1}>
                <Groups fontSize="small" color="primary" />
                <Typography variant="subtitle1" fontWeight={700}>Seller Performance</Typography>
              </Stack>
              <Box sx={{ maxHeight: 340, overflowY: 'auto' }}>
                <Table size="small" stickyHeader>
                  <TableHead><TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'action.hover' } }}>
                    <TableCell>Seller</TableCell><TableCell align="center">Agency</TableCell>
                    <TableCell align="center">Visits</TableCell><TableCell align="center">Calls</TableCell>
                    <TableCell align="center">Customers</TableCell><TableCell align="center">Active</TableCell>
                    <TableCell align="center">Status</TableCell>
                  </TableRow></TableHead>
                  <TableBody>
                    {sellersFiltered.length === 0 ? (
                      <TableRow><TableCell colSpan={7} align="center" sx={{ py: 3, color: 'text.secondary' }}>No sellers found</TableCell></TableRow>
                    ) : sellersFiltered.map((s) => (
                      <TableRow key={s.id} hover>
                        <TableCell><Typography variant="body2" fontWeight={600}>{s.name}</Typography><Typography variant="caption" color="text.secondary">{s.code}</Typography></TableCell>
                        <TableCell align="center">{s.agencies}</TableCell>
                        <TableCell align="center">{s.visitsDone}/{s.visitsPlanned}</TableCell>
                        <TableCell align="center">{s.calls || '—'}</TableCell>
                        <TableCell align="center">{s.customers || '—'}</TableCell>
                        <TableCell align="center">{s.active ? <CheckCircle sx={{ fontSize: 16, color: 'success.main' }} /> : '—'}</TableCell>
                        <TableCell align="center">
                          {s.status === 'off'
                            ? <Chip size="small" color="error" icon={<DoNotDisturbOn />} label={s.offReason || 'off'} />
                            : <Chip size="small" color="success" icon={<CheckCircle />} label="Working" />}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Box>
            </Paper>

            <Paper sx={{ p: 2 }}>
              <Stack direction="row" alignItems="center" gap={1} mb={1}>
                <PeopleAlt fontSize="small" color="primary" />
                <Typography variant="subtitle1" fontWeight={700}>Who&apos;s Working Today</Typography>
              </Stack>
              <Typography variant="caption" color="success.main" fontWeight={700}>Working ({ov.attendance.working.length})</Typography>
              <Box display="flex" flexWrap="wrap" gap={0.5} mb={1.5} mt={0.5}>
                {ov.attendance.working.map((w) => <Chip key={w.code} size="small" label={w.name} color="success" variant="outlined" />)}
              </Box>
              <Divider />
              <Typography variant="caption" color="error.main" fontWeight={700} sx={{ mt: 1, display: 'block' }}>Off / Leave ({ov.attendance.off.length})</Typography>
              <Box display="flex" flexWrap="wrap" gap={0.5} mt={0.5}>
                {ov.attendance.off.length === 0 ? <Typography variant="caption" color="text.disabled">— None —</Typography>
                  : ov.attendance.off.map((o) => <Chip key={o.code} size="small" label={`${o.name} (${o.reason})`} color="error" variant="outlined" />)}
              </Box>
            </Paper>
          </Box>

          {/* Today's appointments (box 8) */}
          <Paper sx={{ p: 2, mt: 2 }}>
            <Stack direction="row" alignItems="center" gap={1} mb={1}>
              <EventNote fontSize="small" color="primary" />
              <Typography variant="subtitle1" fontWeight={700}>Today&apos;s Appointments ({apptsFiltered.length})</Typography>
            </Stack>
            <Box sx={{ maxHeight: 300, overflowY: 'auto' }}>
              <Table size="small" stickyHeader>
                <TableHead><TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'action.hover' } }}>
                  <TableCell>Time</TableCell><TableCell>Seller</TableCell><TableCell>Agency</TableCell><TableCell>Customer</TableCell><TableCell>Type</TableCell><TableCell>Status</TableCell>
                </TableRow></TableHead>
                <TableBody>
                  {apptsFiltered.length === 0 ? (
                    <TableRow><TableCell colSpan={6} align="center" sx={{ py: 3, color: 'text.secondary' }}>No appointments today</TableCell></TableRow>
                  ) : apptsFiltered.map((a) => (
                    <TableRow key={a.id} hover component={Link} to={`/appointments`} sx={{ textDecoration: 'none', cursor: 'pointer' }}>
                      <TableCell>{a.time || '—'}</TableCell><TableCell>{a.seller || '—'}</TableCell><TableCell>{a.agency}</TableCell>
                      <TableCell>{a.contact || '—'}</TableCell><TableCell><Chip size="small" label={a.type} variant="outlined" /></TableCell>
                      <TableCell><Chip size="small" label={a.status} color={statusColor[a.status] ?? 'default'} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          </Paper>
        </Box>
      )}

      {/* ── Compliance drill dialog ── */}
      <Dialog open={!!compDrill} onClose={() => setCompDrill(null)} maxWidth="sm" fullWidth>
        <DialogTitle><Stack direction="row" justifyContent="space-between" alignItems="center"><Typography fontWeight={700}>{compDrill?.title} ({compDrill?.rows.length ?? 0})</Typography><IconButton onClick={() => setCompDrill(null)}><Close /></IconButton></Stack></DialogTitle>
        <DialogContent dividers>
          <Table size="small">
            <TableHead><TableRow><TableCell>Name</TableCell><TableCell align="right">Plans Today</TableCell>{compDrill?.showMet && <TableCell align="center">Met</TableCell>}</TableRow></TableHead>
            <TableBody>
              {(compDrill?.rows ?? []).map((r, i) => (
                <TableRow key={i}>
                  <TableCell>{r.name} <Typography component="span" variant="caption" color="text.secondary">({r.position})</Typography></TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700, color: r.met ? 'success.main' : 'error.main' }}>{r.planned}</TableCell>
                  {compDrill?.showMet && <TableCell align="center">{r.met ? <CheckCircle sx={{ fontSize: 16, color: 'success.main' }} /> : <DoNotDisturbOn sx={{ fontSize: 16, color: 'error.main' }} />}</TableCell>}
                </TableRow>
              ))}
              {(compDrill?.rows.length ?? 0) === 0 && <TableRow><TableCell colSpan={3} align="center" sx={{ color: 'text.secondary', py: 3 }}>No one here</TableCell></TableRow>}
            </TableBody>
          </Table>
        </DialogContent>
      </Dialog>

      {/* ── Plan vs Actual drill dialog ── */}
      <Dialog open={!!planDrill} onClose={() => setPlanDrill(null)} maxWidth="md" fullWidth>
        <DialogTitle><Stack direction="row" justifyContent="space-between" alignItems="center"><Typography fontWeight={700}>{planDrill?.title} ({planDrill?.rows.length ?? 0})</Typography><IconButton onClick={() => setPlanDrill(null)}><Close /></IconButton></Stack></DialogTitle>
        <DialogContent dividers>
          <Table size="small" stickyHeader>
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}><TableCell>Date</TableCell><TableCell>Agency</TableCell><TableCell>Seller</TableCell><TableCell>Report</TableCell><TableCell>Reason</TableCell></TableRow></TableHead>
            <TableBody>
              {(planDrill?.rows ?? []).map((r) => (
                <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => openReport(r.id)}>
                  <TableCell>{fmtShort(r.date)}</TableCell>
                  <TableCell>{r.agency}</TableCell>
                  <TableCell>{r.seller}</TableCell>
                  <TableCell><Chip size="small" label={r.reportComplete ? '✓ Completed' : 'Pending'} color={r.reportComplete ? 'success' : 'warning'} variant="outlined" /></TableCell>
                  <TableCell><Typography variant="caption" color="text.secondary">{r.reason || '—'}</Typography></TableCell>
                </TableRow>
              ))}
              {(planDrill?.rows.length ?? 0) === 0 && <TableRow><TableCell colSpan={5} align="center" sx={{ color: 'text.secondary', py: 3 }}>No plans</TableCell></TableRow>}
            </TableBody>
          </Table>
          <Typography variant="caption" color="text.disabled" sx={{ mt: 1, display: 'block' }}>Click a row to see the report the sales person filled in.</Typography>
        </DialogContent>
      </Dialog>

      {/* ── Report summary modal ── */}
      <Dialog open={!!report} onClose={() => setReport(null)} maxWidth="sm" fullWidth>
        <DialogTitle><Stack direction="row" justifyContent="space-between" alignItems="center"><Typography fontWeight={700}>Visit Report</Typography><IconButton onClick={() => setReport(null)}><Close /></IconButton></Stack></DialogTitle>
        <DialogContent dividers>
          {report && (
            <Box>
              <Typography variant="body2" fontWeight={700}>{report.agency?.code} {report.agency?.name}</Typography>
              <Typography variant="caption" color="text.secondary">{fmtDate(report.planDate)} · {report.employee?.name} · <Chip size="small" label={report.status} color={statusColor[report.status] ?? 'default'} sx={{ height: 18 }} /></Typography>
              {!report.report ? (
                <Typography variant="body2" color="text.disabled" sx={{ mt: 2 }}>No report was filled in for this plan yet.</Typography>
              ) : (
                <Stack spacing={1.25} sx={{ mt: 2 }}>
                  {([['Meeting Summary', report.report.summary], ['Conversation', report.report.conversation], ['Problems', report.report.problems], ['Next Action', report.report.actionPlan], ['Interest Level', report.report.interestLevel], ['Recipient', report.report.recipientName]] as [string, string | null | undefined][])
                    .filter(([, v]) => v && String(v).trim())
                    .map(([lab, v]) => (
                      <Box key={lab}><Typography variant="caption" color="text.secondary" fontWeight={700} display="block">{lab}</Typography><Typography variant="body2">{v}</Typography></Box>
                    ))}
                  {report.report.newLeads ? <Box><Typography variant="caption" color="text.secondary" fontWeight={700} display="block">New Leads</Typography><Typography variant="body2">{report.report.newLeads}</Typography></Box> : null}
                </Stack>
              )}
            </Box>
          )}
        </DialogContent>
      </Dialog>

      {/* ── Lower section (boxes 9–12): summary KPIs · weekly · per-seller · plan list ── */}
      {data && (
        <Stack direction="row" spacing={2} mb={3} mt={3} flexWrap="wrap" useFlexGap>
          <Paper sx={{ p: 2, flex: 1, minWidth: 160, borderTop: '3px solid #6366f1' }}>
            <Typography variant="body2" color="text.secondary">{t('dash.totalAgencies')}</Typography>
            <Typography variant="h4" fontWeight={700}>{data.agencies.total}</Typography>
            <Typography variant="caption" color="text.secondary">Active {data.agencies.active}</Typography>
          </Paper>
          <Paper sx={{ p: 2, flex: 1, minWidth: 160, borderTop: '3px solid #0ea5e9' }}>
            <Typography variant="body2" color="text.secondary">{t('dash.todayPlan')}</Typography>
            <Typography variant="h4" fontWeight={700}>{data.visits.planned}</Typography>
          </Paper>
          <Paper sx={{ p: 2, flex: 1, minWidth: 160, borderTop: '3px solid #22c55e' }}>
            <Typography variant="body2" color="text.secondary">{t('dash.visited')}</Typography>
            <Typography variant="h4" fontWeight={700}>{data.visits.done}</Typography>
            <Typography variant="caption" color="text.secondary">{t('c.remaining')} {data.visits.pending}</Typography>
          </Paper>
          <Paper sx={{ p: 2, flex: 1, minWidth: 160, borderTop: `3px solid ${data.visits.completionPct >= 80 ? '#22c55e' : data.visits.completionPct >= 50 ? '#f59e0b' : '#ef4444'}` }}>
            <Typography variant="body2" color="text.secondary">{t('dash.completion')}</Typography>
            <Typography variant="h4" fontWeight={700}>{data.visits.completionPct}%</Typography>
          </Paper>
        </Stack>
      )}

      {weekDays.length > 0 && <Box mb={3}><WeeklyChart days={weekDays} /></Box>}

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' }, gap: 3 }}>
        {data && (
          <Paper sx={{ p: 2 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1} flexWrap="wrap" gap={1}>
              <Typography variant="subtitle1" fontWeight={700}>{t('dash.sellerToday')} — {from}</Typography>
              <ExportPdfButton tableId="seller-summary-table" filename="seller-summary" title="Seller Summary" size="small" variant="outlined" />
            </Stack>
            <Table size="small" id="seller-summary-table">
              <TableHead><TableRow><TableCell>{t('c.seller')}</TableCell><TableCell align="right">{t('c.plan')}</TableCell><TableCell align="right">{t('c.done')}</TableCell><TableCell align="right">%</TableCell></TableRow></TableHead>
              <TableBody>
                {data.perEmployee.length === 0 && <TableRow><TableCell colSpan={4} align="center" sx={{ color: 'text.secondary' }}>{t('dash.noPlan')}</TableCell></TableRow>}
                {data.perEmployee.map((e) => (
                  <TableRow key={e.employeeId}>
                    <TableCell>{e.name} <Typography component="span" variant="caption" color="text.secondary">({e.code})</Typography></TableCell>
                    <TableCell align="right">{e.planned}</TableCell>
                    <TableCell align="right">{e.done}</TableCell>
                    <TableCell align="right"><Chip size="small" label={`${e.completionPct}%`} color={e.completionPct >= 80 ? 'success' : e.completionPct >= 50 ? 'warning' : 'default'} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Paper>
        )}

        <Paper sx={{ p: 2 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1} flexWrap="wrap" gap={1}>
            <Typography variant="subtitle1" fontWeight={700}>Visit Plan ({todayPlans.length})</Typography>
            <ExportPdfButton tableId="today-plans-table" filename="today-plans" title="Plans" size="small" variant="outlined" />
          </Stack>
          <Box sx={{ maxHeight: 400, overflowY: 'auto' }}>
            <Table size="small" stickyHeader id="today-plans-table">
              <TableHead><TableRow><TableCell>Date</TableCell><TableCell>Agency</TableCell><TableCell>{t('c.seller')}</TableCell><TableCell>{t('c.status')}</TableCell></TableRow></TableHead>
              <TableBody>
                {todayPlans.length === 0 && <TableRow><TableCell colSpan={4} align="center" sx={{ color: 'text.secondary' }}>{t('dash.noPlan')}</TableCell></TableRow>}
                {todayPlans.map((p) => (
                  <TableRow key={p.id} hover>
                    <TableCell><Typography variant="caption">{p.planDate?.slice(0, 10)}</Typography></TableCell>
                    <TableCell>
                      <Tooltip title={p.agency.phone ?? ''}>
                        <Typography component={Link} to={`/visits/${p.id}`} variant="body2" sx={{ textDecoration: 'none', color: 'inherit', '&:hover': { textDecoration: 'underline' } }}>{p.agency.code} {p.agency.name}</Typography>
                      </Tooltip>
                      {p.agency.zone && <Typography variant="caption" color="text.secondary" display="block">{p.agency.zone}</Typography>}
                    </TableCell>
                    <TableCell><Typography variant="caption">{p.employee.name}</Typography></TableCell>
                    <TableCell>
                      <Stack spacing={0.3}>
                        <Chip size="small" label={p.status} color={statusColor[p.status] ?? 'default'} />
                        {p.checkin && <Chip size="small" label="✓ Check-in" color="success" variant="outlined" />}
                        {p.report && <Chip size="small" label="✓ Report" color="info" variant="outlined" />}
                      </Stack>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        </Paper>
      </Box>
    </Box>
  );
}
