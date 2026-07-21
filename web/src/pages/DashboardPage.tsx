import { useEffect, useMemo, useState } from 'react';
import {
  Box, Chip, LinearProgress, Paper, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, TextField, Tooltip, Typography, Grid, Card, CardContent,
  Dialog, DialogTitle, DialogContent, IconButton, InputAdornment, Avatar, Divider,
} from '@mui/material';
import {
  Search, Groups, EventNote, PeopleAlt, Close,
  CheckCircle, DoNotDisturbOn, Store,
} from '@mui/icons-material';
import { Link, useNavigate } from 'react-router-dom';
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

interface OvWeek {
  planned: number; completed: number; missed: number;
  agencyClosed: number; visitedSuccessfully: number; completionPct: number;
}
interface OvSeller {
  id: string; name: string; code: string; position: string;
  agencies: number; visitsDone: number; visitsPlanned: number; calls: number;
  customers: number; appointmentsToday: number; status: string; offReason: string | null;
  week?: OvWeek;
}
interface OvAppt { id: string; time: string; seller: string; agency: string; contact: string; type: string; status: string }
interface Overview {
  date: string;
  totals: { agencies: number; activeAssignments: number; holdings: number; appointmentsToday: number; sellers: number };
  weekPlan?: OvWeek;
  customers: { today: number; week: number; month: number };
  attendance: { working: { name: string; code: string }[]; off: { name: string; code: string; reason: string | null }[] };
  sellers: OvSeller[];
  todayAppointments: OvAppt[];
}

const todayStr = () => new Date().toISOString().slice(0, 10);

function KpiCard({ label, value, sub, color }: { label: string; value: string | number; sub?: string; color?: string }) {
  return (
    <Paper sx={{ p: 2, flex: 1, borderTop: `3px solid ${color ?? '#6366f1'}` }}>
      <Typography variant="body2" color="text.secondary">{label}</Typography>
      <Typography variant="h4" fontWeight={700}>{value}</Typography>
      {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
    </Paper>
  );
}

function WeeklyChart({ days }: { days: WeekDay[] }) {
  if (!days.length) return null;
  const maxVal = Math.max(...days.map((d) => d.planned), 1);
  const BAR_H = 100;
  const BAR_W = 32;
  const GAP = 12;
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
            const label = d.date.slice(5); // MM-DD
            return (
              <g key={d.date}>
                {/* planned bar */}
                <rect x={x} y={BAR_H - planH} width={BAR_W} height={planH} fill="#e0e7ff" rx={3} />
                {/* done bar */}
                <rect x={x} y={BAR_H - doneH} width={BAR_W} height={doneH} fill="#6366f1" rx={3} />
                {/* count label */}
                <text x={x + BAR_W / 2} y={BAR_H - planH - 4} textAnchor="middle" fontSize={10} fill="#555">
                  {d.planned > 0 ? `${d.done}/${d.planned}` : ''}
                </text>
                {/* date label */}
                <text x={x + BAR_W / 2} y={BAR_H + 14} textAnchor="middle" fontSize={10} fill="#888">
                  {label}
                </text>
              </g>
            );
          })}
        </svg>
      </Box>
      <Stack direction="row" spacing={2} mt={0.5}>
        <Stack direction="row" spacing={0.5} alignItems="center">
          <Box sx={{ width: 12, height: 12, bgcolor: '#6366f1', borderRadius: 1 }} />
          <Typography variant="caption">Done</Typography>
        </Stack>
        <Stack direction="row" spacing={0.5} alignItems="center">
          <Box sx={{ width: 12, height: 12, bgcolor: '#e0e7ff', borderRadius: 1 }} />
          <Typography variant="caption">Planned</Typography>
        </Stack>
      </Stack>
    </Paper>
  );
}

const statusColor: Record<string, 'default' | 'success' | 'warning' | 'error' | 'info' | 'primary'> = {
  pending: 'warning', confirmed: 'primary', done: 'success', cancelled: 'error',
  rescheduled: 'default', on_route: 'primary',
};

export default function DashboardPage() {
  const { t } = useT();
  const [date, setDate] = useState(todayStr());
  const [planFrom, setPlanFrom] = useState(todayStr());
  const [planTo, setPlanTo] = useState(todayStr());
  const [rangeMode, setRangeMode] = useState(false);
  const [data, setData] = useState<Summary | null>(null);
  const [weekDays, setWeekDays] = useState<WeekDay[]>([]);
  const [todayPlans, setTodayPlans] = useState<TodayPlan[]>([]);
  const [loading, setLoading] = useState(false);
  const [plansLoading, setPlansLoading] = useState(false);
  const [ov, setOv] = useState<Overview | null>(null);
  const [search, setSearch] = useState('');
  const [drill, setDrill] = useState<{ title: string; kind: 'seller' | 'appts' | 'attendance' | 'sellers'; seller?: OvSeller } | null>(null);

  const navigate = useNavigate();
  const [dpc, setDpc] = useState<{ totalUsers: number; meetingTarget: number; belowTarget: number; minSales: number } | null>(null);

  useEffect(() => {
    api.get('/dashboard/weekly').then((r) => setWeekDays(r.data.days ?? []));
    api.get<Overview>('/dashboard/overview').then((r) => setOv(r.data)).catch(() => {});
    api.get('/daily-compliance/kpi').then((r) => setDpc(r.data)).catch(() => {});
  }, []);

  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const matchWords = (hay: string) => words.every((w) => hay.toLowerCase().includes(w));
  const sellersFiltered = useMemo(() => (ov?.sellers ?? []).filter((s) => !words.length || matchWords(`${s.name} ${s.code} ${s.position}`)), [ov, search]);
  const apptsFiltered = useMemo(() => (ov?.todayAppointments ?? []).filter((a) => !words.length || matchWords(`${a.seller} ${a.agency} ${a.contact} ${a.type}`)), [ov, search]);

  useEffect(() => {
    setLoading(true);
    api.get('/dashboard/summary', { params: { date } })
      .then((r) => setData(r.data))
      .finally(() => setLoading(false));
  }, [date]);

  const loadPlans = () => {
    setPlansLoading(true);
    const params = rangeMode ? { from: planFrom, to: planTo } : { date };
    api.get('/dashboard/today-plans', { params })
      .then((r) => setTodayPlans(r.data ?? []))
      .finally(() => setPlansLoading(false));
  };

  useEffect(() => { loadPlans(); }, [date, rangeMode, planFrom, planTo]);

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
        <Typography variant="h5" fontWeight={700}>{t('dash.title')}</Typography>
        <TextField size="small" type="date" label={t('dash.selectDate')} value={date}
          onChange={(e) => setDate(e.target.value)} InputLabelProps={{ shrink: true }} />
      </Stack>

      {loading && <LinearProgress sx={{ mb: 1 }} />}

      {/* ===== Interactive Overview ===== */}
      {ov && (
        <Box mb={3}>
          {/* Global search */}
          <TextField
            fullWidth size="small" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ mb: 2 }}
            placeholder="Search everything — seller / agency / customer / numbers (multiple words at once)"
            InputProps={{ startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment> }}
          />

          {/* Clickable stat cards */}
          <Grid container spacing={2} mb={1}>
            {([
              ['Customers Today', ov.customers.today, '#4F46E5', 'appts' as const],
              ['Customers This Week', ov.customers.week, '#0ea5e9', 'appts' as const],
              ['Customers This Month', ov.customers.month, '#8b5cf6', 'appts' as const],
              ['Appointments Today', ov.totals.appointmentsToday, '#22c55e', 'appts' as const],
              ['Holding', ov.totals.holdings, '#f59e0b', 'appts' as const],
              ['Sellers Working Today', ov.attendance.working.length, '#16a34a', 'attendance' as const],
            ] as [string, number, string, 'appts' | 'attendance'][]).map(([label, val, color, kind]) => (
              <Grid item xs={6} sm={4} md={2} key={label}>
                <Card variant="outlined" sx={{ borderTop: `3px solid ${color}`, cursor: 'pointer', '&:hover': { boxShadow: 3 } }}
                  onClick={() => setDrill({ title: label, kind })}>
                  <CardContent sx={{ py: 1.5, textAlign: 'center', '&:last-child': { pb: 1.5 } }}>
                    <Typography variant="h5" fontWeight={800} sx={{ color }}>{val}</Typography>
                    <Typography variant="caption" color="text.secondary">{label}</Typography>
                  </CardContent>
                </Card>
              </Grid>
            ))}
          </Grid>

          {/* Daily Activity Compliance widget */}
          {dpc && (
            <Paper sx={{ p: 2, mb: 2 }}>
              <Stack direction="row" alignItems="center" justifyContent="space-between" mb={1.5}>
                <Typography variant="subtitle1" fontWeight={800}>Daily Activity Compliance</Typography>
                <Chip size="small" label={`Target ≥ ${dpc.minSales}`} variant="outlined" onClick={() => navigate('/reports')} sx={{ cursor: 'pointer' }} />
              </Stack>
              <Grid container spacing={2}>
                {([
                  ['Total Users', dpc.totalUsers, '#6366f1'],
                  [`Meeting Target (≥${dpc.minSales})`, dpc.meetingTarget, '#22c55e'],
                  ['Below Target', dpc.belowTarget, dpc.belowTarget ? '#ef4444' : '#94a3b8'],
                ] as [string, number, string][]).map(([label, val, color]) => (
                  <Grid item xs={4} key={label}>
                    <Card variant="outlined" sx={{ borderTop: `3px solid ${color}`, cursor: 'pointer', '&:hover': { boxShadow: 3 } }} onClick={() => navigate('/reports')}>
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

          {/* Plan vs Actual สัปดาห์นี้ — Agency Closed แยกจาก Completed และ Missed
              (Planned = Visited Successfully + Agency Closed + Missed) */}
          {ov.weekPlan && (
            <Grid container spacing={2} mb={1}>
              {([
                ['Planned', ov.weekPlan.planned, '#475569', 'This Week'],
                ['Visited Successfully', ov.weekPlan.visitedSuccessfully, '#16a34a', 'เข้าพบสำเร็จ'],
                ['Agency Closed', ov.weekPlan.agencyClosed, '#0891b2', 'ไปตามแผน แต่ agency ปิด'],
                ['Missed', ov.weekPlan.missed, '#dc2626', 'เลยกำหนด ยังไม่ปิดงาน'],
                ['Plan Completion', `${ov.weekPlan.completionPct}%`, '#7c3aed', `${ov.weekPlan.completed} ÷ ${ov.weekPlan.planned}`],
              ] as [string, number | string, string, string][]).map(([label, val, color, sub]) => (
                <Grid item xs={6} sm={4} md={2.4} key={label}>
                  <Card variant="outlined" sx={{ borderTop: `3px solid ${color}`, height: '100%' }}>
                    <CardContent sx={{ py: 1.5, textAlign: 'center', '&:last-child': { pb: 1.5 } }}>
                      <Typography variant="h5" fontWeight={800} sx={{ color }}>{val}</Typography>
                      <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
                      <Typography variant="caption" color="text.disabled" sx={{ fontSize: 10 }}>{sub}</Typography>
                    </CardContent>
                  </Card>
                </Grid>
              ))}
            </Grid>
          )}

          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '2fr 1fr' }, gap: 2 }}>
            {/* Per-seller interactive table */}
            <Paper sx={{ p: 2 }}>
              <Stack direction="row" alignItems="center" gap={1} mb={1}>
                <Groups fontSize="small" color="primary" />
                <Typography variant="subtitle1" fontWeight={700}>Seller Performance (click for details)</Typography>
              </Stack>
              <Box sx={{ maxHeight: 340, overflowY: 'auto' }}>
                <Table size="small" stickyHeader>
                  <TableHead><TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'action.hover' } }}>
                    <TableCell>Seller</TableCell><TableCell align="center">Agency</TableCell>
                    <TableCell align="center">Visits</TableCell><TableCell align="center">Calls</TableCell>
                    <TableCell align="center">Customers</TableCell><TableCell align="center">Appts Today</TableCell>
                    {/* Plan vs Actual สัปดาห์นี้ */}
                    <TableCell align="center">Planned</TableCell><TableCell align="center">Completed</TableCell>
                    <TableCell align="center">Missed</TableCell><TableCell align="center">Closed</TableCell>
                    <TableCell align="center">Completion</TableCell>
                    <TableCell align="center">Status</TableCell>
                  </TableRow></TableHead>
                  <TableBody>
                    {sellersFiltered.length === 0 ? (
                      <TableRow><TableCell colSpan={12} align="center" sx={{ py: 3, color: 'text.secondary' }}>No sellers found</TableCell></TableRow>
                    ) : sellersFiltered.map((s) => (
                      <TableRow key={s.id} hover sx={{ cursor: 'pointer' }} onClick={() => setDrill({ title: s.name, kind: 'seller', seller: s })}>
                        <TableCell><Typography variant="body2" fontWeight={600}>{s.name}</Typography><Typography variant="caption" color="text.secondary">{s.code}</Typography></TableCell>
                        <TableCell align="center">{s.agencies}</TableCell>
                        <TableCell align="center">{s.visitsDone}/{s.visitsPlanned}</TableCell>
                        <TableCell align="center">{s.calls || '—'}</TableCell>
                        <TableCell align="center">{s.customers || '—'}</TableCell>
                        <TableCell align="center">{s.appointmentsToday ? <Chip size="small" color="primary" label={s.appointmentsToday} /> : '—'}</TableCell>
                        <TableCell align="center">{s.week?.planned ?? 0}</TableCell>
                        <TableCell align="center" sx={{ fontWeight: 700 }}>{s.week?.completed ?? 0}</TableCell>
                        <TableCell align="center">
                          {s.week?.missed ? <Typography variant="body2" color="error" fontWeight={700}>{s.week.missed}</Typography> : '—'}
                        </TableCell>
                        <TableCell align="center">
                          {s.week?.agencyClosed ? <Chip size="small" color="info" label={s.week.agencyClosed} /> : '—'}
                        </TableCell>
                        <TableCell align="center">
                          {s.week?.planned
                            ? <Chip size="small" label={`${s.week.completionPct}%`}
                                color={s.week.completionPct >= 90 ? 'success' : s.week.completionPct >= 75 ? 'warning' : 'error'} />
                            : '—'}
                        </TableCell>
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

            {/* Attendance */}
            <Paper sx={{ p: 2 }}>
              <Stack direction="row" alignItems="center" gap={1} mb={1}>
                <PeopleAlt fontSize="small" color="primary" />
                <Typography variant="subtitle1" fontWeight={700}>Who's Working Today</Typography>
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

          {/* Today's appointments */}
          <Paper sx={{ p: 2, mt: 2 }}>
            <Stack direction="row" alignItems="center" gap={1} mb={1}>
              <EventNote fontSize="small" color="primary" />
              <Typography variant="subtitle1" fontWeight={700}>Today's Appointments ({apptsFiltered.length})</Typography>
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
                      <TableCell>{a.time || '—'}</TableCell>
                      <TableCell>{a.seller || '—'}</TableCell>
                      <TableCell>{a.agency}</TableCell>
                      <TableCell>{a.contact || '—'}</TableCell>
                      <TableCell><Chip size="small" label={a.type} variant="outlined" /></TableCell>
                      <TableCell><Chip size="small" label={a.status} color={statusColor[a.status] ?? 'default'} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          </Paper>
        </Box>
      )}

      {/* Drill-down modal */}
      <Dialog open={!!drill} onClose={() => setDrill(null)} maxWidth="md" fullWidth>
        <DialogTitle>
          <Stack direction="row" justifyContent="space-between" alignItems="center">
            <Typography fontWeight={700}>{drill?.title}</Typography>
            <IconButton onClick={() => setDrill(null)}><Close /></IconButton>
          </Stack>
        </DialogTitle>
        <DialogContent dividers>
          {drill?.kind === 'seller' && drill.seller && (
            <Box>
              <Stack direction="row" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
                {([['Assigned Agencies', drill.seller.agencies], ['Visits Done', `${drill.seller.visitsDone}/${drill.seller.visitsPlanned}`], ['Calls', drill.seller.calls], ['Customers', drill.seller.customers], ['Appts Today', drill.seller.appointmentsToday]] as [string, number | string][]).map(([l, v]) => (
                  <Card key={l} variant="outlined" sx={{ px: 2, py: 1, textAlign: 'center', minWidth: 90 }}>
                    <Typography variant="h6" fontWeight={800}>{v}</Typography>
                    <Typography variant="caption" color="text.secondary">{l}</Typography>
                  </Card>
                ))}
              </Stack>
              <Typography variant="subtitle2" fontWeight={700} mb={1}>{drill.seller.name}'s appointments today</Typography>
              {(ov?.todayAppointments ?? []).filter((a) => a.seller === drill.seller!.name).map((a) => (
                <Box key={a.id} sx={{ display: 'flex', gap: 1, py: 0.5, borderBottom: '1px solid #eee' }}>
                  <Typography variant="body2" sx={{ minWidth: 50 }}>{a.time}</Typography>
                  <Store fontSize="small" color="action" /><Typography variant="body2" sx={{ flex: 1 }}>{a.agency}</Typography>
                  <Chip size="small" label={a.type} variant="outlined" />
                </Box>
              ))}
              {!(ov?.todayAppointments ?? []).some((a) => a.seller === drill.seller!.name) && <Typography variant="caption" color="text.disabled">No appointments today</Typography>}
              <Box mt={2}><Typography component={Link} to="/appointments" variant="body2" sx={{ color: 'primary.main' }}>→ View full appointment calendar</Typography></Box>
            </Box>
          )}
          {drill?.kind === 'appts' && (
            <Table size="small">
              <TableHead><TableRow><TableCell>Time</TableCell><TableCell>Seller</TableCell><TableCell>Agency</TableCell><TableCell>Customer</TableCell><TableCell>Type</TableCell></TableRow></TableHead>
              <TableBody>
                {(ov?.todayAppointments ?? []).map((a) => (
                  <TableRow key={a.id}><TableCell>{a.time}</TableCell><TableCell>{a.seller}</TableCell><TableCell>{a.agency}</TableCell><TableCell>{a.contact || '—'}</TableCell><TableCell><Chip size="small" label={a.type} variant="outlined" /></TableCell></TableRow>
                ))}
                {!(ov?.todayAppointments ?? []).length && <TableRow><TableCell colSpan={5} align="center" sx={{ color: 'text.secondary', py: 3 }}>No appointments today</TableCell></TableRow>}
              </TableBody>
            </Table>
          )}
          {drill?.kind === 'attendance' && ov && (
            <Grid container spacing={2}>
              <Grid item xs={6}>
                <Typography variant="subtitle2" color="success.main" fontWeight={700} mb={1}>Working ({ov.attendance.working.length})</Typography>
                {ov.attendance.working.map((w) => <Box key={w.code} display="flex" alignItems="center" gap={1} py={0.3}><Avatar sx={{ width: 24, height: 24, fontSize: 12, bgcolor: 'success.light' }}>{w.name[0]}</Avatar><Typography variant="body2">{w.name}</Typography></Box>)}
              </Grid>
              <Grid item xs={6}>
                <Typography variant="subtitle2" color="error.main" fontWeight={700} mb={1}>Off / Leave ({ov.attendance.off.length})</Typography>
                {ov.attendance.off.length === 0 ? <Typography variant="caption" color="text.disabled">None</Typography>
                  : ov.attendance.off.map((o) => <Box key={o.code} display="flex" alignItems="center" gap={1} py={0.3}><Avatar sx={{ width: 24, height: 24, fontSize: 12, bgcolor: 'error.light' }}>{o.name[0]}</Avatar><Typography variant="body2">{o.name}</Typography><Chip size="small" label={o.reason} color="error" variant="outlined" /></Box>)}
              </Grid>
            </Grid>
          )}
        </DialogContent>
      </Dialog>

      {/* KPI cards */}
      {data && (
        <Stack direction="row" spacing={2} mb={3} flexWrap="wrap" useFlexGap>
          <KpiCard label={t('dash.totalAgencies')} value={data.agencies.total}
            sub={`Active ${data.agencies.active}`} color="#6366f1" />
          <KpiCard label={t('dash.todayPlan')} value={data.visits.planned}
            color="#0ea5e9" />
          <KpiCard label={t('dash.visited')} value={data.visits.done}
            sub={`${t('c.remaining')} ${data.visits.pending}`} color="#22c55e" />
          <KpiCard label={t('dash.completion')} value={`${data.visits.completionPct}%`}
            color={data.visits.completionPct >= 80 ? '#22c55e' : data.visits.completionPct >= 50 ? '#f59e0b' : '#ef4444'} />
        </Stack>
      )}

      {/* Weekly chart */}
      {weekDays.length > 0 && (
        <Box mb={3}>
          <WeeklyChart days={weekDays} />
        </Box>
      )}

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' }, gap: 3 }}>
        {/* Per-seller summary */}
        {data && (
          <Paper sx={{ p: 2 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1} flexWrap="wrap" gap={1}>
              <Typography variant="subtitle1" fontWeight={700}>
                {t('dash.sellerToday')} — {date}
              </Typography>
              <ExportPdfButton tableId="seller-summary-table" filename="seller-summary" title="Seller Summary" size="small" variant="outlined" />
            </Stack>
            <Table size="small" id="seller-summary-table">
              <TableHead>
                <TableRow>
                  <TableCell>{t('c.seller')}</TableCell>
                  <TableCell align="right">{t('c.plan')}</TableCell>
                  <TableCell align="right">{t('c.done')}</TableCell>
                  <TableCell align="right">%</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.perEmployee.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={4} align="center" sx={{ color: 'text.secondary' }}>
                      {t('dash.noPlan')}
                    </TableCell>
                  </TableRow>
                )}
                {data.perEmployee.map((e) => (
                  <TableRow key={e.employeeId}>
                    <TableCell>
                      {e.name} <Typography component="span" variant="caption" color="text.secondary">({e.code})</Typography>
                    </TableCell>
                    <TableCell align="right">{e.planned}</TableCell>
                    <TableCell align="right">{e.done}</TableCell>
                    <TableCell align="right">
                      <Chip size="small" label={`${e.completionPct}%`}
                        color={e.completionPct >= 80 ? 'success' : e.completionPct >= 50 ? 'warning' : 'default'} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Paper>
        )}

        {/* Today's plan detail */}
        <Paper sx={{ p: 2 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1} flexWrap="wrap" gap={1}>
            <Typography variant="subtitle1" fontWeight={700}>
              {rangeMode ? 'Visit Plan' : t('dash.todayPlanList')} ({todayPlans.length})
            </Typography>
            <Stack direction="row" spacing={1} alignItems="center">
              <ExportPdfButton tableId="today-plans-table" filename="today-plans" title="Today's Plans" size="small" variant="outlined" />
              <Chip size="small" label={rangeMode ? 'Date Range' : 'Single Day'}
                color={rangeMode ? 'primary' : 'default'} clickable onClick={() => setRangeMode((v) => !v)} />
              {rangeMode && (
                <>
                  <TextField size="small" type="date" label="From" value={planFrom}
                    onChange={(e) => setPlanFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
                  <TextField size="small" type="date" label="To" value={planTo}
                    onChange={(e) => setPlanTo(e.target.value)} InputLabelProps={{ shrink: true }} />
                </>
              )}
            </Stack>
          </Stack>
          {plansLoading && <LinearProgress sx={{ mb: 1 }} />}
          <Box sx={{ maxHeight: 400, overflowY: 'auto' }}>
            <Table size="small" stickyHeader id="today-plans-table">
              <TableHead>
                <TableRow>
                  {rangeMode && <TableCell>Date</TableCell>}
                  <TableCell>Agency</TableCell>
                  <TableCell>{t('c.seller')}</TableCell>
                  <TableCell>{t('c.status')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {todayPlans.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={rangeMode ? 4 : 3} align="center" sx={{ color: 'text.secondary' }}>
                      {t('dash.noPlan')}
                    </TableCell>
                  </TableRow>
                )}
                {todayPlans.map((p) => (
                  <TableRow key={p.id} hover>
                    {rangeMode && <TableCell><Typography variant="caption">{p.planDate?.slice(0, 10)}</Typography></TableCell>}
                    <TableCell>
                      <Tooltip title={p.agency.phone ?? ''}>
                        <Typography component={Link} to={`/visits/${p.id}`} variant="body2"
                          sx={{ textDecoration: 'none', color: 'inherit', '&:hover': { textDecoration: 'underline' } }}>
                          {p.agency.code} {p.agency.name}
                        </Typography>
                      </Tooltip>
                      {p.agency.zone && (
                        <Typography variant="caption" color="text.secondary" display="block">{p.agency.zone}</Typography>
                      )}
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
