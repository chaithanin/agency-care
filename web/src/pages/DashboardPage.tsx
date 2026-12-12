import { useEffect, useMemo, useState } from 'react';
import {
  Avatar, Box, Chip, LinearProgress, Paper, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, TextField, Tooltip, Typography, Grid, Card, CardContent,
  Dialog, DialogTitle, DialogContent, IconButton, InputAdornment, Divider, MenuItem,
} from '@mui/material';
import {
  Search, Groups, EventNote, PeopleAlt, Close,
  CheckCircle, DoNotDisturbOn, FiberManualRecord,
} from '@mui/icons-material';
import { Link, useNavigate } from 'react-router-dom';
import { api, errMsg } from '../api/client';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { CardSkeleton } from '../components/Skeletons';
import { statusColor, statusLabel } from '../utils/status';
import { formatDate } from '../utils/format';
import { HoldingDialog, NewLeadsDialog } from './dashboard/DrillDialogs';
import { DataSyncStrip, ScopeNotice } from './dashboard/DataStatus';
import ActivityDrillDialog, { ActivityDrillConfig } from './dashboard/ActivityDrillDialog';

interface OvSeller {
  id: string; name: string; code: string; position: string;
  agencies: number; visitX: number; visitY: number; callX: number; callY: number;
  status: string; offReason: string | null;
}
interface OvAppt { id: string; time: string; seller: string; agency: string; contact: string; type: string; status: string }
interface Overview {
  date: string;
  range: { from: string; to: string };
  newLeads: { total: number; byType: { walk_in: number; online: number; agency: number; unspecified: number }; platforms: { key: string; label: string; count: number }[] };
  holdings: number;
  activity: { byKind?: { key: string; label: string; count: number }[]; visitAgency: number; callText: number; officeVisit: number; total: number };
  weekPlan: { planned: number; visitedSuccessfully: number; unableToComplete: number; completionPct: number };
  totals: { activeAgencies: number; assignedAgencies: number; activeAssignments: number; sellers: number };
  attendance: { working: { name: string; code: string }[]; off: { name: string; code: string; reason: string | null }[] };
  sellers: OvSeller[];
  todayAppointments: OvAppt[];
}
interface FilterOpts { teams: { id: string; name: string }[]; sellers: { id: string; name: string; code: string; teamId: string | null; position: string; photoUrl?: string | null }[] }
interface ComplianceRow { id?: string; name: string; position: string; planned: number; met: boolean }

const todayStr = () => new Date().toISOString().slice(0, 10);
const addDays = (s: string, n: number) => { const d = new Date(s); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const fmtDate = (s: string) => formatDate(s);
const fmtShort = (s: string) => formatDate(s, { day: '2-digit', month: 'short' });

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

export default function DashboardPage() {
  // ── Master date-range (single source of truth) + Team/Seller filters ──
  const [from, setFrom] = useState(todayStr());
  const [to, setTo] = useState(todayStr());
  const [team, setTeam] = useState('');
  const [seller, setSeller] = useState('');
  const [opts, setOpts] = useState<FilterOpts>({ teams: [], sellers: [] });
  const [search, setSearch] = useState('');

  const [ov, setOv] = useState<Overview | null>(null);
  const [dpc, setDpc] = useState<{ totalUsers: number; meetingTarget: number; belowTarget: number; target: number; rows: ComplianceRow[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  // drill state
  const [compDrill, setCompDrill] = useState<{ title: string; rows: ComplianceRow[]; showMet: boolean } | null>(null);
  // New Lead drill (list + inline detail)
  const [nlOpen, setNlOpen] = useState(false);
  // Holding drill (list + inline detail)
  const [holdOpen, setHoldOpen] = useState(false);
  // Activity breakdown drill
  const [actDrill, setActDrill] = useState(false);
  // Shared activity drill-down (one dialog behind every activity-style number)
  const [drill, setDrill] = useState<ActivityDrillConfig | null>(null);
  const navigate = useNavigate();
  const [sellerQ, setSellerQ] = useState('');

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
    setError('');
    Promise.all([
      api.get<Overview>(`/dashboard/overview?${q()}`).then((r) => setOv(r.data)).catch((e) => { setOv(null); setError(errMsg(e)); }),
      // compliance panel is secondary — if it fails the panel just stays hidden
      api.get(`/daily-compliance/kpi?${scopeQ()}`).then((r) => setDpc(r.data)).catch(() => {}),
    ]).finally(() => setLoading(false));
  }, [from, to, team, seller, reloadKey]); // eslint-disable-line

  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const matchWords = (hay: string) => words.every((w) => hay.toLowerCase().includes(w));
  const sellersFiltered = useMemo(() => (ov?.sellers ?? []).filter((s) => (!words.length || matchWords(`${s.name} ${s.code} ${s.position}`)) && sellerQ.toLowerCase().split(/\s+/).filter(Boolean).every((w) => `${s.name} ${s.code} ${s.position}`.toLowerCase().includes(w))), [ov, search, sellerQ]); // eslint-disable-line
  const apptsFiltered = useMemo(() => (ov?.todayAppointments ?? []).filter((a) => !words.length || matchWords(`${a.seller} ${a.agency} ${a.contact} ${a.type}`)), [ov, search]); // eslint-disable-line

  const openNewLeads = () => setNlOpen(true);
  const openHolding = () => setHoldOpen(true);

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

      <ScopeNotice team={opts.teams.find((x) => x.id === team)?.name} seller={opts.sellers.find((x) => x.id === seller)?.name} onClear={() => { setTeam(''); setSeller(''); }} />

      {error && !loading && <LoadError what="the dashboard overview" error={error} onRetry={() => setReloadKey((k) => k + 1)} />}
      {loading && !ov && !error && <CardSkeleton count={3} />}

      {ov && (
        <Box mb={3}>
          {/* Stat cards: New Lead Registered (range) · Holding (live) · Sellers Active Today (live) */}
          <Grid container spacing={2} mb={1}>
            <Grid item xs={12} sm={6} md={4}>
              <Card variant="outlined" onClick={openNewLeads} sx={{ borderTop: '3px solid #4F46E5', height: '100%', cursor: 'pointer', '&:hover': { boxShadow: 3 } }}>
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
              <Card variant="outlined" onClick={openHolding} sx={{ borderTop: '3px solid #f59e0b', height: '100%', cursor: 'pointer', '&:hover': { boxShadow: 3 } }}>
                <CardContent sx={{ py: 1.75, textAlign: 'center', '&:last-child': { pb: 1.75 } }}>
                  <Stack direction="row" justifyContent="center" alignItems="center" gap={0.75} mb={0.25}><LivePill /></Stack>
                  <Typography variant="h4" fontWeight={800} sx={{ color: '#f59e0b', lineHeight: 1.1 }}>{ov.holdings}</Typography>
                  <Typography variant="caption" color="text.secondary">Holding</Typography>
                  <Typography variant="caption" color="text.disabled" display="block" sx={{ fontSize: 10 }}>deals in the Holding stage now</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={6} sm={3} md={4}>
              <Card variant="outlined" onClick={() => setActDrill(true)} sx={{ borderTop: '3px solid #16a34a', height: '100%', cursor: 'pointer', '&:hover': { boxShadow: 3 } }}>
                <CardContent sx={{ py: 1.75, textAlign: 'center', '&:last-child': { pb: 1.75 } }}>
                  <Stack direction="row" justifyContent="center" alignItems="center" gap={0.75} mb={0.25}><LivePill /></Stack>
                  <Typography variant="h4" fontWeight={800} sx={{ color: '#16a34a', lineHeight: 1.1 }}>{ov.activity.total}</Typography>
                  <Typography variant="caption" color="text.secondary">Total Salespeople Activity Today</Typography>
                  <Typography variant="caption" color="text.disabled" display="block" sx={{ fontSize: 10 }}>visit agency + call/text + office visit</Typography>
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
                  ['Salespeople who meet planning target', dpc.meetingTarget, '#22c55e', 'meeting'],
                  ['Salespeople who don\'t meet planning target', dpc.belowTarget, dpc.belowTarget ? '#ef4444' : '#94a3b8', 'below'],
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
              {/* Agencies (far-left) — Assigned (scoped) | Active (global). Live counts. */}
              <Grid item xs={12} sm={2.4}>
                <Card variant="outlined" sx={{ borderTop: '3px solid #0891b2', height: '100%' }}>
                  <CardContent sx={{ py: 1.5, textAlign: 'center', '&:last-child': { pb: 1.5 } }}>
                    <Stack direction="row" divider={<Divider orientation="vertical" flexItem />} spacing={1.5} justifyContent="center">
                      <Box onClick={() => navigate(`/agencies?assigned=1${seller ? `&seller=${seller}` : ''}`)} sx={{ cursor: 'pointer', '&:hover': { opacity: 0.75 } }}>
                        <Typography variant="h5" fontWeight={800} sx={{ color: '#0891b2' }}>{ov.totals.assignedAgencies}</Typography>
                        <Typography variant="caption" color="text.secondary" display="block" sx={{ fontSize: 10.5, lineHeight: 1.2 }}>Total Assigned<br />Agencies</Typography>
                      </Box>
                      <Box onClick={() => navigate('/agencies?status=active')} sx={{ cursor: 'pointer', '&:hover': { opacity: 0.75 } }}>
                        <Typography variant="h5" fontWeight={800} sx={{ color: '#0e7490' }}>{ov.totals.activeAgencies}</Typography>
                        <Typography variant="caption" color="text.secondary" display="block" sx={{ fontSize: 10.5, lineHeight: 1.2 }}>Total Active<br />Agencies</Typography>
                      </Box>
                    </Stack>
                  </CardContent>
                </Card>
              </Grid>
              {([
                ['Planned', ov.weekPlan.planned, '#475569', 'All plans this week', 'planned'],
                ['Visited Successfully', ov.weekPlan.visitedSuccessfully, '#16a34a', 'Completed successfully', 'visited'],
                ['Unable to Complete Visit / Call', ov.weekPlan.unableToComplete, '#dc2626', 'Cancelled / couldn’t complete', 'unable'],
                ['Plan Completion', `${ov.weekPlan.completionPct}%`, '#7c3aed', `${ov.weekPlan.completionPct}% of planned executed`, ''],
              ] as [string, number | string, string, string, string][]).map(([label, val, color, sub, bucket]) => (
                <Grid item xs={6} sm={2.4} key={label}>
                  <Card variant="outlined" sx={{ borderTop: `3px solid ${color}`, height: '100%', cursor: bucket ? 'pointer' : 'default', '&:hover': bucket ? { boxShadow: 3 } : undefined }}
                    onClick={bucket ? () => setDrill({ title: label, metric: bucket === 'planned' ? 'plan_all' : bucket === 'visited' ? 'plan_visited' : 'plan_unable' }) : undefined}>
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
                <Box sx={{ flex: 1 }} />
                <TextField size="small" type="date" label="From" value={from} onChange={(e) => { const v = e.target.value; setFrom(v); if (v > to) setTo(v); }} InputLabelProps={{ shrink: true }} sx={{ width: 140 }} />
                <TextField size="small" type="date" label="To" value={to} onChange={(e) => { const v = e.target.value; setTo(v); if (v < from) setFrom(v); }} InputLabelProps={{ shrink: true }} sx={{ width: 140 }} />
                <TextField size="small" placeholder="Search seller, agency, notes…" value={sellerQ} onChange={(e) => setSellerQ(e.target.value)} sx={{ width: 220 }}
                  InputProps={{ startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment> }} />
              </Stack>
              <Box sx={{ maxHeight: 340, overflowY: 'auto', overflowX: 'auto' }}>
                <Table size="small" stickyHeader>
                  <TableHead><TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'action.hover' } }}>
                    <TableCell>Salesperson</TableCell><TableCell align="center">Agency</TableCell>
                    <TableCell align="center">Visit</TableCell><TableCell align="center">Calls</TableCell>
                    <TableCell align="center">Status</TableCell>
                  </TableRow></TableHead>
                  <TableBody>
                    {sellersFiltered.length === 0 ? (
                      <TableRow><TableCell colSpan={5} sx={{ p: 0 }}>
                        {words.length
                          ? <EmptyState title="No matching salespeople" message="Try different search words, or clear the search." />
                          : <EmptyState title="No salespeople yet" message="Salespeople in the selected team appear here." />}
                      </TableCell></TableRow>
                    ) : sellersFiltered.map((s) => (
                      <TableRow key={s.id} hover>
                        <TableCell>
                          <Stack direction="row" spacing={1} alignItems="center">
                            <Avatar src={opts.sellers.find((o) => o.id === s.id)?.photoUrl || undefined} sx={{ width: 28, height: 28, fontSize: 11, bgcolor: 'primary.main' }}>{s.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</Avatar>
                            <Box><Typography variant="body2" fontWeight={600} component={Link} to={`/employees/${s.id}/file`} sx={{ color: 'inherit', textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}>{s.name}</Typography><Typography variant="caption" color="text.secondary" display="block">{s.code}</Typography></Box>
                          </Stack>
                        </TableCell>
                        <TableCell align="center"><Box component="span" onClick={() => navigate(`/agencies?assigned=1&seller=${s.id}`)} sx={{ cursor: 'pointer', color: 'primary.main', fontWeight: 700 }}>{s.agencies}</Box></TableCell>
                        <TableCell align="center"><Box component="span" onClick={() => setDrill({ title: `Visits · ${s.name}`, metric: 'plan_visit', employeeId: s.id, from, to })} sx={{ cursor: 'pointer', color: 'primary.main', fontWeight: 700 }}>{s.visitX}/{s.visitY}</Box></TableCell>
                        <TableCell align="center"><Box component="span" onClick={() => setDrill({ title: `Calls / Texts · ${s.name}`, metric: 'plan_call', employeeId: s.id, from, to })} sx={{ cursor: 'pointer', color: 'primary.main', fontWeight: 700 }}>{s.callX}/{s.callY}</Box></TableCell>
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
              <Chip size="small" label="Under Development" sx={{ height: 20, fontSize: 10.5, fontWeight: 700, color: '#b3731a', bgcolor: 'rgba(217,119,6,.12)' }} />
            </Stack>
            <Box sx={{ maxHeight: 300, overflowY: 'auto', overflowX: 'auto' }}>
              <Table size="small" stickyHeader>
                <TableHead><TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'action.hover' } }}>
                  <TableCell>Time</TableCell><TableCell>Seller</TableCell><TableCell>Agency</TableCell><TableCell>Customer</TableCell><TableCell>Type</TableCell><TableCell>Status</TableCell>
                </TableRow></TableHead>
                <TableBody>
                  {apptsFiltered.length === 0 ? (
                    <TableRow><TableCell colSpan={6} sx={{ p: 0 }}>
                      {words.length
                        ? <EmptyState title="No matching appointments" message="Try different search words, or clear the search." />
                        : <EmptyState title="No appointments today" message="Appointments booked for today will show here." />}
                    </TableCell></TableRow>
                  ) : apptsFiltered.map((a) => (
                    <TableRow key={a.id} hover component={Link} to={`/appointments`} sx={{ textDecoration: 'none', cursor: 'pointer' }}>
                      <TableCell>{a.time || '—'}</TableCell><TableCell>{a.seller || '—'}</TableCell><TableCell>{a.agency}</TableCell>
                      <TableCell>{a.contact || '—'}</TableCell><TableCell><Chip size="small" label={a.type} variant="outlined" /></TableCell>
                      <TableCell><Chip size="small" label={statusLabel(a.status)} color={statusColor(a.status, 'plan')} /></TableCell>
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
        <DialogTitle><Stack direction="row" justifyContent="space-between" alignItems="center"><Typography fontWeight={700}>{compDrill?.title} ({compDrill?.rows.length ?? 0})</Typography><Tooltip title="Close"><IconButton onClick={() => setCompDrill(null)} aria-label="Close"><Close /></IconButton></Tooltip></Stack></DialogTitle>
        <DialogContent dividers>
          <Table size="small">
            <TableHead><TableRow><TableCell>Name</TableCell><TableCell align="right">Plans Today</TableCell>{compDrill?.showMet && <TableCell align="center">Met</TableCell>}</TableRow></TableHead>
            <TableBody>
              {(compDrill?.rows ?? []).map((r, i) => (
                <TableRow key={i}>
                  <TableCell>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Avatar src={opts.sellers.find((o) => o.id === r.id)?.photoUrl || undefined} sx={{ width: 26, height: 26, fontSize: 10, bgcolor: 'primary.main' }}>{r.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</Avatar>
                      <span>{r.name} <Typography component="span" variant="caption" color="text.secondary">({r.position})</Typography></span>
                    </Stack>
                  </TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700, color: r.met ? 'success.main' : 'error.main', cursor: r.id ? 'pointer' : 'default', textDecoration: r.id ? 'underline' : 'none' }}
                    onClick={() => { if (r.id) { setDrill({ title: `Plans today · ${r.name}`, metric: 'plan_today', employeeId: r.id, from: todayStr(), to: todayStr() }); setCompDrill(null); } }}>{r.planned}</TableCell>
                  {compDrill?.showMet && <TableCell align="center">{r.met ? <CheckCircle titleAccess="Met" sx={{ fontSize: 16, color: 'success.main' }} /> : <DoNotDisturbOn titleAccess="Not met" sx={{ fontSize: 16, color: 'error.main' }} />}</TableCell>}
                </TableRow>
              ))}
              {(compDrill?.rows.length ?? 0) === 0 && <TableRow><TableCell colSpan={3} align="center" sx={{ color: 'text.secondary', py: 3 }}>No one here</TableCell></TableRow>}
            </TableBody>
          </Table>
        </DialogContent>
      </Dialog>

      <ActivityDrillDialog config={drill} onClose={() => setDrill(null)} team={team} seller={seller} sellers={opts.sellers} titleExtra={<LivePill />} />

      {ov && <DataSyncStrip reloadKey={reloadKey} />}

      <NewLeadsDialog open={nlOpen} onClose={() => setNlOpen(false)} initialFrom={from} initialTo={to} query={{ team, seller }} />
      <HoldingDialog open={holdOpen} onClose={() => setHoldOpen(false)} query={{ team, seller }} titleExtra={<LivePill />} />

      {/* ── Activity breakdown drill ── */}
      <Dialog open={actDrill} onClose={() => setActDrill(false)} maxWidth="xs" fullWidth>
        <DialogTitle><Stack direction="row" justifyContent="space-between" alignItems="center"><Typography fontWeight={700}>Total Salespeople Activity Today<LivePill /></Typography><Tooltip title="Close"><IconButton onClick={() => setActDrill(false)} aria-label="Close"><Close /></IconButton></Tooltip></Stack></DialogTitle>
        <DialogContent dividers>
          {ov && (
            <Stack spacing={1}>
              {([
                ['Visit Agency', ov.activity.visitAgency, 'check-ins logged'],
                ['Call / Text', ov.activity.callText, 'calls & texts logged'],
                ['Office Visit', ov.activity.officeVisit, 'office visits logged'],
              ] as [string, number, string][]).map(([lab, n, sub]) => (
                <Stack key={lab} direction="row" justifyContent="space-between" alignItems="center" sx={{ py: 0.75, borderBottom: '1px solid', borderColor: 'divider' }}>
                  <Box><Typography variant="body2" fontWeight={700}>{lab}</Typography><Typography variant="caption" color="text.disabled">{sub}</Typography></Box>
                  <Typography variant="h6" fontWeight={800} sx={{ color: '#16a34a', cursor: 'pointer', textDecoration: 'underline' }}
                    onClick={() => { setActDrill(false); setDrill({ title: lab, metric: lab === 'Visit Agency' ? 'checkin' : lab === 'Call / Text' ? 'call' : 'office' }); }}>{n}</Typography>
                </Stack>
              ))}
              {!!ov.activity.byKind?.length && (
                <Box sx={{ pt: 0.5 }}>
                  <Typography variant="caption" color="text.secondary" fontWeight={700}>Completed today by activity type</Typography>
                  {ov.activity.byKind.map((k) => (
                    <Stack key={k.key} direction="row" justifyContent="space-between" sx={{ py: 0.25 }}>
                      <Typography variant="body2">{k.label}</Typography>
                      <Typography variant="body2" fontWeight={700}>{k.count}</Typography>
                    </Stack>
                  ))}
                </Box>
              )}
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ pt: 0.75 }}>
                <Typography variant="body2" fontWeight={800}>Total activities</Typography>
                <Typography variant="h5" fontWeight={800} sx={{ color: '#16a34a' }}>{ov.activity.total}</Typography>
              </Stack>
            </Stack>
          )}
        </DialogContent>
      </Dialog>

    </Box>
  );
}
