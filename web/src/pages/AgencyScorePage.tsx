import { useEffect, useMemo, useState } from 'react';
import {
  Box, Typography, Paper, Grid, Card, CardContent, Chip, Table, TableHead,
  TableRow, TableCell, TableBody, Button, TextField, Select, MenuItem,
  FormControl, InputLabel, Alert, IconButton, LinearProgress,
  Tooltip, InputAdornment,
} from '@mui/material';
import { Refresh, Stars, TrendingUp, Search, Groups } from '@mui/icons-material';
import { api, errMsg } from '../api/client';
import AgencyCard from '../components/AgencyCard';
import { RowNoCell, RowNoHead } from '../components/RowNo';
import EmptyState from '../components/EmptyState';
import { ExportPdfButton } from '../components/ExportPdfButton';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';
import { useRegisterExport } from '../context/ExportContext';
import { formatDate, formatMoney } from '../utils/format';

const GRADE_COLOR: Record<string, string> = { A: '#16A34A', B: '#2563EB', C: '#D97706', D: '#DC2626' };

interface Score {
  id: string; month: number; year: number; grade?: string;
  visitScore?: number; salesScore?: number; growthScore?: number; riskScore?: number; overallScore?: number;
  notes?: string; agency: { id: string; name: string; code: string; level?: string }; createdBy: { name: string };
}
interface AgencyReport {
  id: string; code: string; name: string; nationality: string;
  level?: string; tier?: string; province: string; zone: string;
  assignedSellers: string[]; agencyManager: string; owner: string;
  phone: string; email: string; website: string;
  weVisited: number; agencyVisitedUs: number; customersBrought: number;
  projectsSold: string[]; paidAds: boolean; sellsOurProjects: boolean; advertisesOurProjects: boolean;
  commissionTotal: number; dealValue: number; dealCount: number; tags: string; lastReport: string; lastReportDate: string | null;
}

export default function AgencyScorePage() {
  const [cardFor, setCardFor] = useState<string | null>(null);
  const [report, setReport] = useState<AgencyReport[]>([]);
  const [scores, setScores] = useState<Score[]>([]);
  const [leaderboard, setLeaderboard] = useState<Score[]>([]);
  const [loading, setLoading] = useState(true);
  const [calcLoading, setCalcLoading] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [success, setSuccess] = useState('');
  const [month, setMonth] = useState(new Date().getMonth() + 1);
  const [year, setYear] = useState(new Date().getFullYear());
  const [tab, setTab] = useState<'report' | 'leaderboard' | 'list'>('report');
  const [search, setSearch] = useState('');

  const load = async () => {
    setLoading(true); setLoadError(null);
    try {
      const [rpRes, lbRes, scRes] = await Promise.all([
        api.get<AgencyReport[]>('/agency-scores/report'),
        api.get<Score[]>(`/agency-scores/leaderboard?year=${year}&month=${month}`),
        api.get<Score[]>(`/agency-scores?year=${year}&month=${month}`),
      ]);
      setReport(rpRes.data ?? []);
      setLeaderboard(lbRes.data ?? []);
      setScores(scRes.data ?? []);
    } catch (e) { setLoadError(errMsg(e)); }
    setLoading(false);
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [month, year]);

  const calcBulk = async () => {
    setCalcLoading(true); setError('');
    try {
      const res = await api.post<{ calculated: number }>('/agency-scores/bulk-calculate', { month, year });
      setSuccess(`Calculation complete — ${res.data.calculated} Agencies`);
      load();
    } catch (e) { setError(errMsg(e)); }
    setCalcLoading(false);
    setTimeout(() => setSuccess(''), 4000);
  };

  // ── Multi-word search (every word must match in the row = AND) ──
  const filtered = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return report;
    return report.filter((r) => {
      const hay = [
        r.code, r.name, r.nationality, r.province, r.zone, r.agencyManager, r.owner,
        r.level, r.tier, r.tags, r.lastReport, r.phone, r.email,
        ...r.assignedSellers, ...(r.projectsSold ?? []),
        r.paidAds ? 'paid ads' : '', r.sellsOurProjects ? 'sold' : '',
        r.advertisesOurProjects ? 'advertises' : '',
      ].join(' ').toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [report, search]);

  useRegisterExport({
    title: 'Agency Report',
    columns: ['Code', 'Agency', 'Nationality', 'Seller (Assigned)', 'Agency Manager', 'We Visited', 'Agency Visited Us', 'Customers Brought', 'Projects', 'Paid Ads', 'Commission', 'Venio Deal Value', 'Venio Deal Count', 'Last Report'],
    rows: filtered.map((r) => [
      r.code, r.name, r.nationality, r.assignedSellers.join(', '), r.agencyManager,
      r.weVisited, r.agencyVisitedUs, r.customersBrought, (r.projectsSold ?? []).join('; '),
      r.paidAds ? 'Yes' : 'No', r.commissionTotal, r.dealValue, r.dealCount, r.lastReport,
    ]),
  }, [filtered]);

  const byGrade = (g: string) => leaderboard.filter((s) => s.grade === g).length;
  const money = (n: number) => n ? formatMoney(n) : '—';

  return (
    <Box p={3}>
      <Box display="flex" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
        <Box>
          <Box display="flex" alignItems="center" gap={1}><Stars sx={{ color: '#D97706' }} /><Typography variant="h5" fontWeight={700}>Agency Report & Score</Typography></Box>
          <Typography variant="body2" color="text.secondary">Visits · Customers brought · Assigned seller · Nationality · Projects · Paid ads · Commission</Typography>
        </Box>
        <Box display="flex" gap={1} alignItems="center" flexWrap="wrap">
          {tab !== 'report' && (
            <>
              <FormControl size="small" sx={{ minWidth: 80 }}>
                <InputLabel>Month</InputLabel>
                <Select value={month} label="Month" onChange={e => setMonth(Number(e.target.value))}>
                  {Array.from({ length: 12 }, (_, i) => <MenuItem key={i + 1} value={i + 1}>{i + 1}</MenuItem>)}
                </Select>
              </FormControl>
              <TextField size="small" label="Year" type="number" value={year} onChange={e => setYear(Number(e.target.value))} sx={{ width: 90 }} />
              <Button variant="contained" onClick={calcBulk} disabled={calcLoading} startIcon={<TrendingUp />}>{calcLoading ? '...' : 'AI Calculate'}</Button>
            </>
          )}
          <ExportPdfButton tableId="agency-score-table" filename="agency-report" title="Agency Report" size="small" />
          <Tooltip title="Refresh">
            <IconButton onClick={load} aria-label="Refresh"><Refresh /></IconButton>
          </Tooltip>
        </Box>
      </Box>

      {success && <Alert severity="success" sx={{ mb: 2 }}>{success}</Alert>}
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}

      {/* Tabs */}
      <Box display="flex" gap={1} mb={2} flexWrap="wrap">
        <Button variant={tab === 'report' ? 'contained' : 'outlined'} size="small" onClick={() => setTab('report')} startIcon={<Groups />}>Agency Report</Button>
        <Button variant={tab === 'leaderboard' ? 'contained' : 'outlined'} size="small" onClick={() => setTab('leaderboard')}>Score Ranking</Button>
        <Button variant={tab === 'list' ? 'contained' : 'outlined'} size="small" onClick={() => setTab('list')}>Score List</Button>
      </Box>

      {/* ===== REPORT TAB ===== */}
      {tab === 'report' && (
        <>
          <Grid container spacing={2} mb={2}>
            {([
              ['Agencies', report.length, '#4F46E5'],
              ['Customers Brought (Total)', report.reduce((s, r) => s + r.customersBrought, 0), '#16A34A'],
              ['Paid Ads', report.filter(r => r.paidAds).length, '#DC2626'],
              ['Sell Our Projects', report.filter(r => r.sellsOurProjects).length, '#2563EB'],
            ] as [string, number, string][]).map(([l, v, c]) => (
              <Grid item xs={6} sm={3} key={l}>
                <Card variant="outlined" sx={{ borderTop: `3px solid ${c}`, textAlign: 'center' }}>
                  <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                    <Typography variant="h5" fontWeight={800} sx={{ color: c }}>{v}</Typography>
                    <Typography variant="caption" color="text.secondary">{l}</Typography>
                  </CardContent>
                </Card>
              </Grid>
            ))}
          </Grid>

          <Paper sx={{ p: 2, mb: 2 }}>
            <TextField
              fullWidth size="small" value={search} onChange={e => setSearch(e.target.value)}
              placeholder="Search everything — type multiple words at once, e.g.: russian pattaya paid  |  seller name project"
              InputProps={{ startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment> }}
            />
            <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
              Showing {filtered.length} of {report.length} agencies{search && ' (filtered — all words must match)'}
            </Typography>
          </Paper>

          <Paper sx={{ overflowX: 'auto' }}>
            {loadError ? <Box px={2}><LoadError what="the agency report" error={loadError} onRetry={load} /></Box> : (
              <Table id="agency-score-table" size="small">
                <TableHead><TableRow sx={{ bgcolor: 'action.hover' }}>
                  <RowNoHead />
                  {['Agency', 'Nationality', 'Seller (Assigned)', 'Agency Manager', 'We Visited', 'They Visited', 'Customers Brought', 'Projects', 'Paid Ads', 'Commission', 'Venio Deals', 'Last Report'].map(h =>
                    <TableCell key={h} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{h}</TableCell>)}
                </TableRow></TableHead>
                <TableBody>
                  {loading ? <TableSkeleton cols={13} /> : filtered.length === 0 ? (
                    <TableRow><TableCell colSpan={13} sx={{ p: 0 }}>
                      {report.length === 0
                        ? <EmptyState title="No agency data yet" message="The report fills in as agencies are added and visits, reports and deals are recorded." />
                        : <EmptyState title="No matching agencies" message="Try fewer words or clear the search box." />}
                    </TableCell></TableRow>
                  ) : filtered.slice(0, 500).map((r, i) => (
                    <TableRow key={r.id} hover>
                      <RowNoCell n={i + 1} />
                      <TableCell sx={{ maxWidth: 200 }}>
                        <Typography variant="body2" fontWeight={700} noWrap onClick={() => setCardFor(r.id)}
                          sx={{ cursor: 'pointer', color: 'primary.main', '&:hover': { textDecoration: 'underline' } }}>{r.name}</Typography>
                        <Typography variant="caption" color="text.secondary">{r.code} · {r.province || r.zone || '—'} · <Chip component="span" label={r.level ?? '—'} size="small" sx={{ height: 16, fontSize: 9 }} /></Typography>
                      </TableCell>
                      <TableCell>{r.nationality || '—'}</TableCell>
                      <TableCell>
                        {r.assignedSellers.length
                          ? r.assignedSellers.map(s => <Chip key={s} label={s} size="small" color="primary" variant="outlined" sx={{ mr: 0.3, mb: 0.3, height: 20 }} />)
                          : <Typography variant="caption" color="text.disabled">—</Typography>}
                      </TableCell>
                      <TableCell><Typography variant="body2">{r.agencyManager || '—'}</Typography></TableCell>
                      <TableCell align="center">{r.weVisited || '—'}</TableCell>
                      <TableCell align="center">{r.agencyVisitedUs || '—'}</TableCell>
                      <TableCell align="center">{r.customersBrought ? <Chip size="small" color="success" label={r.customersBrought} /> : '—'}</TableCell>
                      <TableCell sx={{ maxWidth: 160 }}>
                        {(r.projectsSold ?? []).length
                          ? <Tooltip title={(r.projectsSold ?? []).join(', ')}><Typography variant="caption" noWrap sx={{ display: 'block', maxWidth: 150 }}>{(r.projectsSold ?? []).join(', ')}</Typography></Tooltip>
                          : '—'}
                      </TableCell>
                      <TableCell align="center">{r.paidAds ? <Chip size="small" color="error" label="Paid" /> : <Typography variant="caption" color="text.disabled">—</Typography>}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(r.commissionTotal)}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        {r.dealValue ? <Box><Typography variant="body2" fontWeight={600}>{money(r.dealValue)}</Typography><Typography variant="caption" color="text.secondary">{r.dealCount} deal</Typography></Box> : '—'}
                      </TableCell>
                      <TableCell sx={{ maxWidth: 220 }}>
                        {r.lastReport
                          ? <Tooltip title={r.lastReport}><Box><Typography variant="caption" noWrap sx={{ display: 'block', maxWidth: 210 }}>{r.lastReport}</Typography>{r.lastReportDate && <Typography variant="caption" color="text.disabled">{formatDate(r.lastReportDate)}</Typography>}</Box></Tooltip>
                          : <Typography variant="caption" color="text.disabled">—</Typography>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Paper>
          {filtered.length > 500 && <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>Showing the first 500 rows — use the search box to narrow down</Typography>}
        </>
      )}

      {/* ===== SCORE TABS ===== */}
      {tab !== 'report' && (
        <>
          <Grid container spacing={2} mb={2}>
            {['A', 'B', 'C', 'D'].map(g => (
              <Grid item xs={6} sm={3} key={g}>
                <Card variant="outlined" sx={{ borderTop: `4px solid ${GRADE_COLOR[g]}`, textAlign: 'center' }}>
                  <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                    <Typography variant="h4" fontWeight={900} sx={{ color: GRADE_COLOR[g] }}>{g}</Typography>
                    <Typography variant="h6" fontWeight={700}>{byGrade(g)}</Typography>
                  </CardContent>
                </Card>
              </Grid>
            ))}
          </Grid>
          <Paper sx={{ overflowX: 'auto' }}>
            {loadError ? <Box px={2}><LoadError what="agency scores" error={loadError} onRetry={load} /></Box> : (
              <Table size="small">
                <TableHead><TableRow sx={{ bgcolor: 'action.hover' }}>
                  {(tab === 'leaderboard'
                    ? ['#', 'Agency', 'Level', 'Visits', 'Sales', 'Growth', 'Risk', 'Total', 'Grade']
                    : ['No.', 'Agency', 'Level', 'Month', 'Visits', 'Sales', 'Growth', 'Risk', 'Total', 'Grade', 'Notes']
                  ).map(h => <TableCell key={h} sx={{ fontWeight: 700 }}>{h}</TableCell>)}
                </TableRow></TableHead>
                <TableBody>
                  {loading ? <TableSkeleton cols={tab === 'leaderboard' ? 9 : 11} /> : (tab === 'leaderboard' ? leaderboard : scores).length === 0 ? (
                    <TableRow><TableCell colSpan={11} sx={{ p: 0 }}>
                      <EmptyState title="No scores for this month yet" message="Run AI Calculate to score every agency for the selected month."
                        onCreate={calcLoading ? undefined : calcBulk} createLabel="AI Calculate" />
                    </TableCell></TableRow>
                  ) :(tab === 'leaderboard' ? leaderboard : scores).map((s, idx) => (
                    <TableRow key={s.id} hover>
                      {tab === 'leaderboard' && <TableCell><Typography fontWeight={700}>#{idx + 1}</Typography></TableCell>}
                      {tab === 'list' && <RowNoCell n={idx + 1} />}
                      <TableCell><Typography variant="body2" fontWeight={700}>{s.agency.name}</Typography><Typography variant="caption" color="text.secondary">{s.agency.code}</Typography></TableCell>
                      <TableCell><Chip label={s.agency.level ?? '—'} size="small" /></TableCell>
                      {tab === 'list' && <TableCell>{formatDate(new Date(s.year, s.month - 1, 1), { month: 'short', year: 'numeric' })}</TableCell>}
                      {[s.visitScore, s.salesScore, s.growthScore, s.riskScore].map((v, i) => (
                        <TableCell key={i}>{v != null ? <Box><Typography variant="body2">{v}</Typography><LinearProgress variant="determinate" value={v} sx={{ height: 4, borderRadius: 2 }} /></Box> : '—'}</TableCell>
                      ))}
                      <TableCell><Typography fontWeight={700} variant="body2">{s.overallScore ?? '—'}</Typography></TableCell>
                      <TableCell><Chip label={s.grade ?? '—'} size="small" sx={{ bgcolor: GRADE_COLOR[s.grade ?? ''] ?? '#E2E8F0', color: GRADE_COLOR[s.grade ?? ''] ? '#fff' : 'inherit', fontWeight: 700 }} /></TableCell>
                      {tab === 'list' && <TableCell>{s.notes ?? '—'}</TableCell>}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Paper>
        </>
      )}
      <AgencyCard agencyId={cardFor} onClose={() => setCardFor(null)} />
    </Box>
  );
}
