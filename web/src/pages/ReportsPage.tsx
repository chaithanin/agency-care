import { useCallback, useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  Grid,
  IconButton,
  InputLabel,
  Link,
  LinearProgress,
  MenuItem,
  Paper,
  Popover,
  Select,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Tooltip,
  Typography,
  useMediaQuery,
} from '@mui/material';
import {
  Assessment,
  BarChart,
  BusinessCenter,
  CalendarMonth,
  CheckCircle,
  Close,
  Download,
  EmojiEvents,
  Groups,
  OpenInNew,
  Refresh,
  TableChart,
  TrendingUp,
  LockOutlined,
  ErrorOutline,
} from '@mui/icons-material';
import { useNavigate } from 'react-router-dom';
import { eventLabel, type TimelineEvent } from '../utils/timelineEvents';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { useT } from '../i18n';
import { exportTableToPdf } from '../utils/exportPdf';
import { businessDaysAgo, businessToday } from '../utils/today';
import { openSaleActivitySummary, openMonthlyLogReport, openAgencyPerformanceReport, openAgencyActivityReport } from '../utils/saleReports';
import { exportCsv } from '../utils/csvExport';
import SalesDashboardTab from './SalesDashboardTab';
import OneReportTab from './OneReportTab';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import PeriodSnapshot from '../components/PeriodSnapshot';
import IncompleteNotice from '../components/IncompleteNotice';
import { CardSkeleton, ListSkeleton, TableSkeleton } from '../components/Skeletons';
import PersonChip from '../components/PersonChip';
import StaffName from '../components/StaffName';
import { useStaffPhotos } from '../hooks/useStaffPhotos';
import { formatDate } from '../utils/format';
import { ADMIN_OR_CLOSER_ROLES, can } from '../auth/roleAccess';

/**
 * A comma-joined list of staff names (the server joins an agency's assignees into one string), each
 * with a face. By name only: the string carries no ids, and a name lookup finds a face only when
 * exactly one person has that name.
 */
function StaffNames({ names, variant = 'body2' }: { names?: string | null; variant?: 'body2' | 'caption' }) {
  const list = (names ?? '').split(',').map((n) => n.trim()).filter(Boolean);
  if (!list.length) return <>-</>;
  return (
    <Box component="span" sx={{ display: 'inline-flex', flexWrap: 'wrap', columnGap: 1, rowGap: 0.5, verticalAlign: 'middle' }}>
      {list.map((n, i) => <StaffName key={`${n}-${i}`} name={n} inline variant={variant} size={variant === 'caption' ? 18 : 20} />)}
    </Box>
  );
}

// ─── Types ───────────────────────────────────────────────────────────────────
interface AgActivityRow {
  id: string; code: string; name: string;
  zone?: string | null; grade?: string | null; assignedTo?: string;
  phone?: string | null; contactPerson?: string | null;
  staffCount?: number | null;
  totalVisits: number; completedVisits: number;
  lastVisitDate?: string | null; lastVisitBy?: string | null; lastReportDate?: string | null; leads: number;
  bringCustomers: string; lastSaleDate: string; hadOrientation: string;
  hasOrganicSocial: string; hasPaidSocial: string;
  websiteUrl: string;
  materials: { name: string; qty: number; unit: string }[];
  totalMaterials: number;
}
interface AgActivityData { rows: AgActivityRow[] }
interface DayVisit {
  agencyId?: string | null; agencyName: string; agencyCode: string; zone?: string | null;
  visitType?: string | null; purposes: string[]; summary?: string | null;
  interestLevel?: string | null; newLeads: number;
  checkinAt?: string | null; durationMinutes?: number | null;
}
interface DayDetail { employee: string; date: string; count: number; visits: DayVisit[] }

interface DailyRow {
  id: string; name: string; code: string; team: string | null;
  daily: Record<string, number>; total: number; target: number;
}
interface DailyTrackerData {
  year: number; month: number; half: number;
  dates: string[]; workingDays: number; dailyTarget: number; periodTarget: number;
  rows: DailyRow[];
  grand: { daily: Record<string, number>; total: number; target: number };
}

interface WeeklyRow {
  id: string; code: string; name: string;
  visit_agency: number; agency_brings_client: number;
  training: number; other: number;
  total: number; completed: number; withReport: number; leads: number;
  call: number; orientation: number; customer: number; holding: number; followupCustomer: number; overdue: number;
  walkIn: number;
  // Planned vs Actual
  planned: number; completionPct: number; missed: number; rescheduled: number; cancelled: number;
  agencyClosed: number; visitedSuccessfully: number;
}
interface BreakdownRow { key: string; label: string; planned: number; completed: number; pending: number; cancelled: number; missed: number }
interface WeeklyKpi {
  planned: number; completed: number; visitedSuccessfully: number;
  agencyClosed: number; missed: number; rescheduled: number; cancelled: number; completionPct: number;
  // #reporting-R2 — additive template lenses (visitedSuccessfully already excludes Call/Text).
  visitAgency?: number; callText?: number; completedActivities?: number;
}
interface WeeklyData {
  from: string; to: string;
  rows: WeeklyRow[];
  grand: Omit<WeeklyRow, 'id' | 'code' | 'name' | 'planned' | 'completionPct' | 'missed' | 'rescheduled' | 'cancelled' | 'agencyClosed' | 'visitedSuccessfully'>;
  breakdown?: BreakdownRow[];
  kpi?: WeeklyKpi;
  /** A source read failed, so every figure derived from it is short. Never a count of how much. */
  incomplete?: boolean;
  missing?: string[];
}

interface MonthlyEmpRow {
  id: string; code: string; name: string;
  planned: number; completed: number; withReport: number; leads: number; submissionRate: number;
}
interface MonthlyData { year: number; month: number; rows: MonthlyEmpRow[] }

interface AgRow {
  id: string; code: string; name: string;
  zone?: string | null; province?: string | null; level?: string | null; tier?: string | null;
  visits: number; completed: number; withReport: number; leads: number;
  avgInterest: number; lastVisit: string | null; score: number;
}
interface AgPerfData { from: string; to: string; rows: AgRow[] }

// ─── Helpers ─────────────────────────────────────────────────────────────────
const todayStr = () => businessToday();
const weekAgoStr = () => businessDaysAgo(6);
const firstOfMonth = () => todayStr().slice(0, 8) + '01';
const fmtDate = (d?: string | null) => formatDate(d);
const monthName = (y: number, m: number) => formatDate(new Date(y, m - 1, 1), { month: 'long', year: 'numeric' });
// Exported PDF subtitles/titles keep their original wording (export paths are out of scope for the UX pass).
const monthNameExport = (y: number, m: number) => new Date(y, m - 1, 1).toLocaleString('th-TH', { month: 'long', year: 'numeric' });
/** Loading placeholder for a report tab: a thin bar when refreshing existing data, a skeleton on first load. */
function ReportLoading({ hasData }: { hasData: boolean }) {
  return hasData ? <LinearProgress sx={{ mb: 2 }} /> : <Box sx={{ mb: 2 }}><CardSkeleton count={4} height={90} /></Box>;
}

function RateChip({ value }: { value: number }) {
  const color = value >= 80 ? 'success' : value >= 50 ? 'warning' : 'error';
  return <Chip size="small" label={`${value}%`} color={color} />;
}

function SummaryCard({ icon, label, value, sub }: { icon: React.ReactNode; label: string; value: number | string; sub?: string }) {
  return (
    <Paper sx={{ p: 2, borderRadius: 3, textAlign: 'center', flex: 1 }}>
      <Box sx={{ color: 'primary.main', mb: 0.5 }}>{icon}</Box>
      <Typography variant="h5" fontWeight={800}>{value}</Typography>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      {sub && <Typography variant="caption" color="text.disabled" display="block">{sub}</Typography>}
    </Paper>
  );
}


// ─── Tab 1: Weekly Activity Summary ──────────────────────────────────────────
function WeeklyTab() {
  const { t } = useT();
  // Staff faces beside the names (owner, 2026-10-02). Fetched once for the whole page and shared by
  // every tab; a name with no photo falls back to initials, as it always did.
  const photos = useStaffPhotos();
  const isMobile = useMediaQuery('(max-width:600px)');
  const [from, setFrom] = useState(weekAgoStr());
  const [to, setTo] = useState(todayStr());
  const [data, setData] = useState<WeeklyData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [sellerQ, setSellerQ] = useState('');

  const exportWeeklyCsv = () => {
    if (!data) return;
    const headers = ['Employee', 'Code', 'Visit Agency', 'AG Bring Customer', 'Training', 'Other', 'Call', 'Orientation', 'Customer', 'Holding', 'Follow-up Customer', 'Walk-in/Office', 'Total', 'Completed', 'Reports', 'Leads', 'Overdue'];
    const rows = data.rows.map((r) => [r.name, r.code, r.visit_agency, r.agency_brings_client, r.training, r.other, r.call, r.orientation, r.customer, r.holding, r.followupCustomer, r.walkIn, r.total, r.completed, r.withReport, r.leads, r.overdue]);
    exportCsv(headers, rows, `weekly-activity-${from}-to-${to}.csv`);
  };

  const load = useCallback(() => {
    setLoading(true); setError('');
    api.get('/reports/weekly-activity', { params: { from, to } })
      .then((r) => setData(r.data))
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  }, [from, to]);

  useEffect(() => { load(); }, [load]);

  const cols = [
    { key: 'visit_agency', label: 'Visit Agency Office', color: 'primary.main' },
    { key: 'agency_brings_client', label: 'AG Bring Customer', color: 'success.main' },
    { key: 'training', label: 'Internal Training', color: 'secondary.main' },
    { key: 'other', label: 'Other', color: 'text.secondary' },
    { key: 'call', label: t('kpi.callCount'), color: 'info.main' },
    { key: 'orientation', label: t('kpi.orientationCount'), color: 'warning.main' },
    { key: 'customer', label: t('kpi.customerCount'), color: 'success.main' },
    { key: 'holding', label: t('kpi.holdingCount'), color: 'secondary.main' },
    { key: 'followupCustomer', label: t('kpi.followupCustomer'), color: 'primary.main' },
    { key: 'walkIn', label: 'Walk-in/Office', color: 'info.main' },
    { key: 'overdue', label: 'Overdue', color: 'error.main' },
  ];

  const grand = data?.grand;
  const filteredRows = sellerQ ? (data?.rows ?? []).filter((r) =>
    r.name.toLowerCase().includes(sellerQ.toLowerCase()) || r.code.toLowerCase().includes(sellerQ.toLowerCase())
  ) : (data?.rows ?? []);
  const totalLeads = filteredRows.reduce((s, r) => s + r.leads, 0);

  return (
    <Box>
      {/* Controls */}
      <Paper sx={{ p: 2, mb: 3, borderRadius: 3 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center" flexWrap="wrap">
          <TextField size="small" type="date" label={t('rpt.from')} value={from}
            onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
          <TextField size="small" type="date" label={t('rpt.to')} value={to}
            onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
          <Button variant="contained" onClick={load} startIcon={<Refresh />}>{t('rpt.viewReport')}</Button>
          <TextField size="small" label={t('c.searchSeller')} value={sellerQ}
            onChange={(e) => setSellerQ(e.target.value)} sx={{ width: 180 }} />
          <Typography variant="caption" color="text.secondary">
            {from && to ? `${fmtDate(from)} — ${fmtDate(to)}` : ''}
          </Typography>
        </Stack>
      </Paper>

      {/* The three figures every report carries, from the one endpoint that defines them */}
      <PeriodSnapshot from={from} to={to} />

      {loading && <ReportLoading hasData={!!data} />}
      {/* A source read that failed is swallowed so the rest of the report still draws - but the
          figures it fed are short, and they are never presented as a zero. */}
      {data?.incomplete && <IncompleteNotice missing={data.missing} onReload={load} />}
      {error && !loading && <LoadError what="the weekly activity report" error={error} onRetry={load} />}

      {/* Summary KPIs — Agency Closed แยกออกจาก Completed และ Missed เพื่อไม่ให้ KPI บิดเบือน */}
      {grand && (
        <Stack direction="row" flexWrap="wrap" gap={2} mb={3}>
          <SummaryCard icon={<Assessment />} label="Planned" value={data?.kpi?.planned ?? grand.total} />
          <SummaryCard icon={<CheckCircle />} label="Visited Successfully" value={data?.kpi?.visitedSuccessfully ?? grand.completed} />
          {/* #reporting-R2 — additive template lenses (raw workflowTemplate). Do not show internal keys. */}
          <SummaryCard icon={<CheckCircle />} label="Visit Agency" value={data?.kpi?.visitAgency ?? 0} sub="Completed physical visits" />
          <SummaryCard icon={<BarChart />} label="Call / Text" value={data?.kpi?.callText ?? 0} sub="Completed remote contacts" />
          <SummaryCard icon={<LockOutlined />} label="Agency Closed" value={data?.kpi?.agencyClosed ?? 0} sub="Went as planned, but the agency was closed" />
          <SummaryCard icon={<ErrorOutline />} label="Missed" value={data?.kpi?.missed ?? 0} />
          <SummaryCard icon={<TrendingUp />} label="Plan Completion" value={`${data?.kpi?.completionPct ?? 0}%`} sub={`${data?.kpi?.completed ?? grand.completed} ÷ ${data?.kpi?.planned ?? grand.total}`} />
          <SummaryCard icon={<BarChart />} label={t('rpt.submitted')} value={grand.withReport} sub={`${grand.completed > 0 ? Math.round((grand.withReport / grand.completed) * 100) : 0}%`} />
          <SummaryCard icon={<TrendingUp />} label={t('rpt.newLead')} value={totalLeads} />
          <SummaryCard icon={<Groups />} label={t('rpt.activeSellers')} value={data?.rows.length ?? 0} />
        </Stack>
      )}

      {/* ── Planned vs Actual (ต่อคน) ── */}
      {data && filteredRows.length > 0 && (
        <Paper sx={{ borderRadius: 3, mb: 3 }}>
          <Box sx={{ p: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Typography fontWeight={700}>Planned vs Actual Activity</Typography>
            <Typography variant="caption" color="text.secondary">
              Planned against what actually happened · Completion % = Completed ÷ Planned · Agency Closed counts as following the plan, but not as a successful visit
            </Typography>
          </Box>
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                  <TableCell>Employee</TableCell>
                  <TableCell align="right">Planned</TableCell>
                  <TableCell align="right">Actual</TableCell>
                  <TableCell align="right">Completion %</TableCell>
                  <TableCell align="right">Visited OK</TableCell>
                  <TableCell align="right">Agency Closed</TableCell>
                  <TableCell align="right">Missed</TableCell>
                  <TableCell align="right">Rescheduled</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {filteredRows.map((r) => (
                  <TableRow key={r.id} hover>
                    <TableCell>
                      <PersonChip name={r.name} sub={r.code} photoUrl={photos.byEmployee[r.id]} bold />
                    </TableCell>
                    <TableCell align="right">{r.planned}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700 }}>{r.completed}</TableCell>
                    <TableCell align="right">
                      <Chip size="small" label={`${r.completionPct}%`}
                        color={r.completionPct >= 90 ? 'success' : r.completionPct >= 75 ? 'warning' : 'error'} />
                    </TableCell>
                    <TableCell align="right">{r.visitedSuccessfully}</TableCell>
                    <TableCell align="right">{r.agencyClosed > 0 ? <Chip size="small" label={r.agencyClosed} color="info" /> : '—'}</TableCell>
                    <TableCell align="right">{r.missed > 0 ? <Typography variant="body2" color="error" fontWeight={700}>{r.missed}</Typography> : '—'}</TableCell>
                    <TableCell align="right">{r.rescheduled || '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        </Paper>
      )}

      {/* ── Activity Breakdown (ต่อประเภทกิจกรรม) ── */}
      {data?.breakdown && data.breakdown.length > 0 && (
        <Paper sx={{ borderRadius: 3, mb: 3 }}>
          <Box sx={{ p: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Typography fontWeight={700}>Activity Breakdown</Typography>
          </Box>
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                  <TableCell>Activity Type</TableCell>
                  <TableCell align="right">Planned</TableCell>
                  <TableCell align="right">Completed</TableCell>
                  <TableCell align="right">Pending</TableCell>
                  <TableCell align="right">Cancelled</TableCell>
                  <TableCell align="right">Missed</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.breakdown.map((b) => (
                  <TableRow key={b.key} hover>
                    <TableCell><Typography variant="body2" fontWeight={600}>{b.label}</Typography></TableCell>
                    <TableCell align="right">{b.planned}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700 }}>{b.completed}</TableCell>
                    <TableCell align="right">{b.pending || '—'}</TableCell>
                    <TableCell align="right">{b.cancelled || '—'}</TableCell>
                    <TableCell align="right">{b.missed > 0 ? <Typography variant="body2" color="error" fontWeight={700}>{b.missed}</Typography> : '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        </Paper>
      )}

      {/* Activity Matrix Table */}
      {data && filteredRows.length > 0 && (
        <Paper sx={{ borderRadius: 3 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ p: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Typography fontWeight={700}>Weekly Sales Activity Summary</Typography>
            <Stack direction="row" spacing={1}>
              <Button size="small" startIcon={<Download />} onClick={exportWeeklyCsv}>Export CSV</Button>
              <Button size="small" variant="contained" startIcon={<Download />} onClick={() => openSaleActivitySummary({ rows: data.rows, grand: data.grand, from, to })}>Summary PDF (Venio)</Button>
            </Stack>
          </Stack>
          {isMobile ? (
            /* ── Mobile: card per employee ── */
            <Stack spacing={1}>
              {filteredRows.map((r) => (
                <Paper key={r.id} variant="outlined" sx={{ p: 1.5 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="center" mb={0.5}>
                    <PersonChip name={r.name} sub={r.code} photoUrl={photos.byEmployee[r.id]} size={32} bold />
                    <Box textAlign="right">
                      <Typography variant="h6" fontWeight={800} lineHeight={1}>{r.total}</Typography>
                      <Typography variant="caption" color="text.secondary">{t('rpt.total')}</Typography>
                    </Box>
                  </Stack>
                  <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap mb={0.75}>
                    {cols.map((c) => {
                      const val = r[c.key as keyof WeeklyRow] as number;
                      return val > 0 ? (
                        <Chip key={c.key} size="small" label={`${c.label}: ${val}`}
                          color={c.key === 'overdue' ? 'error' : 'default'} variant="outlined" sx={{ fontSize: 11 }} />
                      ) : null;
                    })}
                  </Stack>
                  <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap alignItems="center">
                    <Typography variant="caption" color="text.secondary">{t('rpt.done')}: <b>{r.completed}</b></Typography>
                    <Typography variant="caption" color="text.secondary">{t('pl2.report')}: </Typography>
                    <RateChip value={r.completed > 0 ? Math.round((r.withReport / r.completed) * 100) : 0} />
                    {r.leads > 0 && <Chip size="small" label={`Lead ${r.leads}`} color="success" />}
                  </Stack>
                </Paper>
              ))}
              {grand && (
                <Paper variant="outlined" sx={{ p: 1.5, bgcolor: 'action.hover' }}>
                  <Stack direction="row" justifyContent="space-between">
                    <Typography variant="body2" fontWeight={800}>Grand Total</Typography>
                    <Typography variant="body2" fontWeight={800}>{grand.total} ({t('rpt.done')} {grand.completed})</Typography>
                  </Stack>
                </Paper>
              )}
            </Stack>
          ) : (
          <Box sx={{ overflowX: 'auto' }} id="weekly-table">
            <Table size="small" sx={{ minWidth: 720 }}>
              <TableHead>
                <TableRow sx={{ '& th': { fontWeight: 700, fontSize: 12 } }}>
                  <TableCell>Employee</TableCell>
                  {cols.map((c) => (
                    <TableCell key={c.key} align="center" sx={{ color: c.color }}>
                      {c.label}
                    </TableCell>
                  ))}
                  <TableCell align="center">{t('rpt.total')}</TableCell>
                  <TableCell align="center">{t('rpt.done')}</TableCell>
                  <TableCell align="center">{t('pl2.report')}</TableCell>
                  <TableCell align="center">Lead</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {filteredRows.map((r) => (
                  <TableRow key={r.id} hover>
                    <TableCell>
                      <PersonChip name={r.name} sub={r.code} photoUrl={photos.byEmployee[r.id]} bold />
                    </TableCell>
                    {cols.map((c) => {
                      const val = r[c.key as keyof WeeklyRow] as number;
                      return (
                        <TableCell key={c.key} align="center">
                          {val > 0
                            ? <Chip size="small" label={val} color={c.key === 'overdue' ? 'error' : 'default'} sx={{ fontWeight: 700, minWidth: 32 }} />
                            : <Typography variant="caption" color="text.disabled">-</Typography>}
                        </TableCell>
                      );
                    })}
                    <TableCell align="center"><Typography fontWeight={800}>{r.total}</Typography></TableCell>
                    <TableCell align="center">{r.completed}</TableCell>
                    <TableCell align="center">
                      <RateChip value={r.completed > 0 ? Math.round((r.withReport / r.completed) * 100) : 0} />
                    </TableCell>
                    <TableCell align="center">
                      {r.leads > 0 ? <Chip size="small" label={r.leads} color="success" /> : '-'}
                    </TableCell>
                  </TableRow>
                ))}
                {/* Grand Total */}
                {grand && (
                  <TableRow sx={{ bgcolor: 'action.hover', '& td': { fontWeight: 800 } }}>
                    <TableCell>Grand Total</TableCell>
                    {cols.map((c) => (
                      <TableCell key={c.key} align="center">{grand[c.key as keyof typeof grand] || '-'}</TableCell>
                    ))}
                    <TableCell align="center">{grand.total}</TableCell>
                    <TableCell align="center">{grand.completed}</TableCell>
                    <TableCell align="center">
                      <RateChip value={grand.completed > 0 ? Math.round((grand.withReport / grand.completed) * 100) : 0} />
                    </TableCell>
                    <TableCell align="center">{grand.leads || '-'}</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </Box>
          )}
        </Paper>
      )}
      {data && data.rows.length === 0 && !loading && !error && (
        <Paper sx={{ borderRadius: 3 }}>
          <EmptyState title="No activity in this period" message={`${t('rpt.noDataPeriod')}. Pick a wider date range and view the report again.`} />
        </Paper>
      )}
      {data && data.rows.length > 0 && filteredRows.length === 0 && !loading && (
        <Paper sx={{ borderRadius: 3 }}>
          <EmptyState title="No matching sellers" message="No seller matches that name or code. Clear the search to see everyone." />
        </Paper>
      )}
    </Box>
  );
}

// ─── Tab 2: Monthly Submission Log ───────────────────────────────────────────
function MonthlyTab() {
  const { t } = useT();
  const photos = useStaffPhotos();
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [data, setData] = useState<MonthlyData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setLoading(true); setError('');
    api.get('/reports/monthly-submission', { params: { year, month } })
      .then((r) => setData(r.data))
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  }, [year, month]);

  useEffect(() => { load(); }, [load]);

  const exportMonthlyCsv = () => {
    if (!data) return;
    const headers = ['Employee', 'Code', 'Planned', 'Completed', '% Completion', 'Reports Submitted', '% Submission', 'New Leads'];
    const rows = data.rows.map((r) => [r.name, r.code, r.planned, r.completed, r.planned > 0 ? Math.round((r.completed / r.planned) * 100) : 0, r.withReport, r.submissionRate, r.leads]);
    exportCsv(headers, rows, `monthly-submission-${year}-${String(month).padStart(2, '0')}.csv`);
  };

  const YEARS = Array.from({ length: 4 }, (_, i) => now.getFullYear() - i);
  const MONTHS = Array.from({ length: 12 }, (_, i) => ({ val: i + 1, label: formatDate(new Date(2000, i, 1), { month: 'long' }) }));

  const totalPlanned = data?.rows.reduce((s, r) => s + r.planned, 0) ?? 0;
  const totalCompleted = data?.rows.reduce((s, r) => s + r.completed, 0) ?? 0;
  const totalLeads = data?.rows.reduce((s, r) => s + r.leads, 0) ?? 0;
  const avgRate = data?.rows.length
    ? Math.round(data.rows.reduce((s, r) => s + r.submissionRate, 0) / data.rows.length)
    : 0;

  return (
    <Box>
      {/* Controls */}
      <Paper sx={{ p: 2, mb: 3, borderRadius: 3 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center">
          <FormControl size="small" sx={{ minWidth: 100 }}>
            <InputLabel>{t('rpt.year')}</InputLabel>
            <Select value={year} label={t('rpt.year')} onChange={(e) => setYear(Number(e.target.value))}>
              {YEARS.map((y) => <MenuItem key={y} value={y}>{y}</MenuItem>)}
            </Select>
          </FormControl>
          <FormControl size="small" sx={{ minWidth: 140 }}>
            <InputLabel>{t('rpt.month')}</InputLabel>
            <Select value={month} label={t('rpt.month')} onChange={(e) => setMonth(Number(e.target.value))}>
              {MONTHS.map((m) => <MenuItem key={m.val} value={m.val}>{m.label}</MenuItem>)}
            </Select>
          </FormControl>
          <Button variant="contained" onClick={load} startIcon={<Refresh />}>{t('rpt.viewReport')}</Button>
          {data && <Typography variant="caption" color="text.secondary">{monthName(year, month)}</Typography>}
        </Stack>
      </Paper>

      {loading && <ReportLoading hasData={!!data} />}
      {error && !loading && <LoadError what="the monthly log" error={error} onRetry={load} />}

      {/* Summary KPIs */}
      {data && (
        <Stack direction="row" flexWrap="wrap" gap={2} mb={3}>
          <SummaryCard icon={<CalendarMonth />} label={t('rpt.totalPlanned')} value={totalPlanned} />
          <SummaryCard icon={<CheckCircle />} label={t('rpt.completed')} value={totalCompleted} sub={`${totalPlanned > 0 ? Math.round((totalCompleted / totalPlanned) * 100) : 0}% completion`} />
          <SummaryCard icon={<Assessment />} label={t('rpt.submitRate')} value={`${avgRate}%`} />
          <SummaryCard icon={<TrendingUp />} label={t('rpt.totalLeads')} value={totalLeads} />
        </Stack>
      )}

      {/* Submission Table */}
      {data && data.rows.length > 0 && (
        <Paper sx={{ borderRadius: 3 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ p: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Typography fontWeight={700}>{t('svr.monthlyLog')} — {monthName(year, month)}</Typography>
            <Stack direction="row" spacing={1}>
              <Button size="small" startIcon={<Download />} onClick={exportMonthlyCsv}>Export CSV</Button>
              <Button size="small" variant="contained" startIcon={<Download />} onClick={() => openMonthlyLogReport({ rows: data.rows, subtitle: monthNameExport(year, month) })}>Summary PDF (Venio)</Button>
            </Stack>
          </Stack>
          <Box sx={{ overflowX: 'auto' }} id="monthly-table">
            <Table size="small">
              <TableHead>
                <TableRow sx={{ '& th': { fontWeight: 700 } }}>
                  <TableCell>Employee</TableCell>
                  <TableCell align="center">{t('rpt.totalPlanned')}</TableCell>
                  <TableCell align="center">{t('rpt.completed')}</TableCell>
                  <TableCell align="center">% Done</TableCell>
                  <TableCell align="center">{t('rpt.submitted')}</TableCell>
                  <TableCell align="center">{t('rpt.pctSubmit')}</TableCell>
                  <TableCell align="center">{t('rpt.newLead')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.rows.map((r) => (
                  <TableRow key={r.id} hover>
                    <TableCell>
                      <PersonChip name={r.name} sub={r.code} photoUrl={photos.byEmployee[r.id]} bold />
                    </TableCell>
                    <TableCell align="center">{r.planned}</TableCell>
                    <TableCell align="center">{r.completed}</TableCell>
                    <TableCell align="center">
                      <RateChip value={r.planned > 0 ? Math.round((r.completed / r.planned) * 100) : 0} />
                    </TableCell>
                    <TableCell align="center">{r.withReport}</TableCell>
                    <TableCell align="center"><RateChip value={r.submissionRate} /></TableCell>
                    <TableCell align="center">
                      {r.leads > 0 ? <Chip size="small" label={r.leads} color="success" /> : '-'}
                    </TableCell>
                  </TableRow>
                ))}
                {/* Grand row */}
                <TableRow sx={{ bgcolor: 'action.hover', '& td': { fontWeight: 800 } }}>
                  <TableCell>{t('rpt.totalAvg')}</TableCell>
                  <TableCell align="center">{totalPlanned}</TableCell>
                  <TableCell align="center">{totalCompleted}</TableCell>
                  <TableCell align="center">
                    <RateChip value={totalPlanned > 0 ? Math.round((totalCompleted / totalPlanned) * 100) : 0} />
                  </TableCell>
                  <TableCell align="center">{data.rows.reduce((s, r) => s + r.withReport, 0)}</TableCell>
                  <TableCell align="center"><RateChip value={avgRate} /></TableCell>
                  <TableCell align="center">{totalLeads || '-'}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </Box>
        </Paper>
      )}
      {data && data.rows.length === 0 && !loading && !error && (
        <Paper sx={{ borderRadius: 3 }}>
          <EmptyState title="No submissions this month" message={`${t('rpt.noDataMonth')}. Pick another month and view the report again.`} />
        </Paper>
      )}
    </Box>
  );
}

// ─── Tab 3: Agency Performance ────────────────────────────────────────────────
function AgencyPerfTab() {
  const { t } = useT();
  const { user } = useAuth();
  const isAdmin = can(user, ADMIN_OR_CLOSER_ROLES);
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(todayStr());
  const [data, setData] = useState<AgPerfData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setLoading(true); setError('');
    api.get('/reports/agency-performance', { params: { from, to } })
      .then((r) => setData(r.data))
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  }, [from, to]);

  useEffect(() => { if (isAdmin) load(); }, [load, isAdmin]);

  const exportAgencyCsv = () => {
    if (!data) return;
    const headers = ['Code', 'Name', 'Zone', 'Province', 'Level', 'Tier', 'Total Plans', 'Completed', 'Reports', 'Leads', 'Avg Interest', 'Last Visit', 'Score'];
    const rows = data.rows.map((r) => [r.code, r.name, r.zone ?? '', r.province ?? '', r.level ?? '', r.tier ?? '', r.visits, r.completed, r.withReport, r.leads, r.avgInterest, r.lastVisit ?? '', r.score]);
    exportCsv(headers, rows, `agency-performance-${from}-to-${to}.csv`);
  };

  if (!isAdmin) return (
    <Alert severity="info">{t('rpt.adminOnly')}</Alert>
  );

  const top3 = data?.rows.slice(0, 3) ?? [];
  const INTEREST_LABEL: Record<string, string> = { '3': t('rpt.interestHigh'), '2': t('rpt.interestMid'), '1': t('rpt.interestLow'), '0': '-' };

  return (
    <Box>
      {/* Controls */}
      <Paper sx={{ p: 2, mb: 3, borderRadius: 3 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center">
          <TextField size="small" type="date" label={t('rpt.from')} value={from}
            onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
          <TextField size="small" type="date" label={t('rpt.to')} value={to}
            onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
          <Button variant="contained" onClick={load} startIcon={<Refresh />}>{t('rpt.viewReport')}</Button>
        </Stack>
      </Paper>

      {loading && <ReportLoading hasData={!!data} />}
      {error && !loading && <LoadError what="agency performance" error={error} onRetry={load} />}

      {/* Top 3 Podium */}
      {top3.length > 0 && (
        <Stack direction="row" flexWrap="wrap" gap={2} mb={3}>
          {top3.map((a, i) => (
            <Paper key={a.id} sx={{ p: 2, flex: 1, minWidth: 180, borderRadius: 3, border: '2px solid', borderColor: i === 0 ? 'warning.main' : i === 1 ? 'grey.400' : 'warning.light' }}>
              <Stack direction="row" alignItems="center" spacing={1} mb={1}>
                <EmojiEvents sx={{ color: i === 0 ? 'warning.main' : i === 1 ? 'grey.400' : '#cd7f32' }} />
                <Typography fontWeight={800} variant="body2">#{i + 1} {a.name}</Typography>
              </Stack>
              <Typography variant="caption" color="text.secondary">{a.code} · {a.zone ?? '-'}</Typography>
              <Grid container spacing={1} mt={0.5}>
                <Grid item xs={6}><Typography variant="caption" color="text.secondary">Visits</Typography><br /><Typography variant="body2" fontWeight={700}>{a.completed}/{a.visits}</Typography></Grid>
                <Grid item xs={6}><Typography variant="caption" color="text.secondary">Lead</Typography><br /><Typography variant="body2" fontWeight={700}>{a.leads}</Typography></Grid>
              </Grid>
              <Box mt={1}>
                <Stack direction="row" justifyContent="space-between">
                  <Typography variant="caption">Score</Typography>
                  <Typography variant="caption" fontWeight={700}>{a.score}</Typography>
                </Stack>
                <LinearProgress variant="determinate" value={Math.min(100, a.score)} color="primary" sx={{ height: 6, borderRadius: 3 }} />
              </Box>
            </Paper>
          ))}
        </Stack>
      )}

      {/* Full Table */}
      {data && data.rows.length > 0 && (
        <Paper sx={{ borderRadius: 3 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ p: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Typography fontWeight={700}>Agency Performance — {fmtDate(data.from)} {t('rpt.toDate')} {fmtDate(data.to)}</Typography>
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="caption" color="text.secondary">{data.rows.length} Agency</Typography>
              <Button size="small" startIcon={<Download />} onClick={exportAgencyCsv}>Export CSV</Button>
              <Button size="small" variant="contained" startIcon={<Download />} onClick={() => openAgencyPerformanceReport({ rows: data.rows, from: data.from, to: data.to })}>Summary PDF (Venio)</Button>
            </Stack>
          </Stack>
          <Box sx={{ overflowX: 'auto' }} id="agency-perf-table">
            <Table size="small">
              <TableHead>
                <TableRow sx={{ '& th': { fontWeight: 700, fontSize: 12 } }}>
                  <TableCell>#</TableCell>
                  <TableCell>Agency</TableCell>
                  <TableCell>{t('c.zone')}</TableCell>
                  <TableCell>Level</TableCell>
                  <TableCell align="center">Visits</TableCell>
                  <TableCell align="center">{t('rpt.done')}</TableCell>
                  <TableCell align="center">{t('rpt.pctDone')}</TableCell>
                  <TableCell align="center">Lead</TableCell>
                  <TableCell align="center">{t('rpt.interest')}</TableCell>
                  <TableCell align="center">{t('rpt.lastVisit')}</TableCell>
                  <TableCell align="center">Score</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.rows.map((r, i) => {
                  const pct = r.visits > 0 ? Math.round((r.completed / r.visits) * 100) : 0;
                  return (
                    <TableRow key={r.id} hover sx={i < 3 ? { bgcolor: 'action.hover' } : {}}>
                      <TableCell>
                        {i < 3
                          ? <EmojiEvents fontSize="small" sx={{ color: i === 0 ? 'warning.main' : i === 1 ? 'grey.400' : '#cd7f32' }} />
                          : <Typography variant="caption" color="text.secondary">{i + 1}</Typography>}
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2" fontWeight={600} noWrap sx={{ maxWidth: 180 }}>{r.name}</Typography>
                        <Typography variant="caption" color="text.secondary">{r.code}</Typography>
                      </TableCell>
                      <TableCell><Typography variant="caption">{r.zone ?? '-'}</Typography></TableCell>
                      <TableCell>
                        {r.level && <Chip size="small" label={`L${r.level}`} variant="outlined" />}
                      </TableCell>
                      <TableCell align="center">{r.visits}</TableCell>
                      <TableCell align="center">{r.completed}</TableCell>
                      <TableCell align="center"><RateChip value={pct} /></TableCell>
                      <TableCell align="center">
                        {r.leads > 0 ? <Chip size="small" label={r.leads} color="success" /> : '-'}
                      </TableCell>
                      <TableCell align="center">
                        <Typography variant="caption" color="text.secondary">
                          {INTEREST_LABEL[String(Math.round(r.avgInterest))] ?? '-'}
                        </Typography>
                      </TableCell>
                      <TableCell align="center">
                        <Typography variant="caption">{fmtDate(r.lastVisit)}</Typography>
                      </TableCell>
                      <TableCell align="center">
                        <Typography fontWeight={700} color="primary.main">{r.score}</Typography>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Box>
        </Paper>
      )}
      {data && data.rows.length === 0 && !loading && !error && (
        <Paper sx={{ borderRadius: 3 }}>
          <EmptyState title="No agency activity in this period" message={`${t('rpt.noDataAgency')}. Pick a wider date range and view the report again.`} />
        </Paper>
      )}
    </Box>
  );
}

// ─── Agency Detail Dialog (click agency name → view full details + activity) ──

function AgencyDetailDialog({ agency, onClose }: { agency: AgActivityRow | null; onClose: () => void }) {
  const navigate = useNavigate();
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadErr, setLoadErr] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!agency) return;
    setLoading(true); setEvents([]); setLoadErr('');
    api.get(`/agencies/${agency.id}/timeline`)
      .then((r) => setEvents(r.data?.events ?? []))
      .catch((e) => { setEvents([]); setLoadErr(errMsg(e)); })
      .finally(() => setLoading(false));
  }, [agency, retry]);

  const yn = (v?: string) => (v === 'yes' ? 'Yes' : v === 'no' ? 'No' : '-');
  const Info = ({ label, value }: { label: string; value: ReactNode }) => (
    <Grid item xs={6} sm={4}>
      <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
      <Typography variant="body2" fontWeight={600}>{value ?? '-'}</Typography>
    </Grid>
  );

  return (
    <Dialog open={!!agency} onClose={onClose} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
      {agency && (
        <>
          <DialogTitle sx={{ pr: 6 }}>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
              <Typography variant="h6" fontWeight={800}>{agency.name}</Typography>
              {agency.grade && <Chip size="small" label={`Grade ${agency.grade}`} color="primary" />}
              {agency.zone && <Chip size="small" label={agency.zone} variant="outlined" />}
            </Stack>
            <Typography variant="caption" color="text.secondary">{agency.code}</Typography>
            <Tooltip title="Close"><IconButton onClick={onClose} aria-label="Close" sx={{ position: 'absolute', right: 8, top: 8 }}><Close /></IconButton></Tooltip>
          </DialogTitle>
          <DialogContent dividers>
            <Grid container spacing={2}>
              <Info label="Responsible" value={<StaffNames names={agency.assignedTo} />} />
              <Info label="Contact Person" value={agency.contactPerson || '-'} />
              <Info label="Phone" value={agency.phone || '-'} />
              <Info label="Total Visits" value={agency.totalVisits} />
              <Info label="Completed Visits" value={agency.completedVisits} />
              <Info label="Leads" value={agency.leads} />
              <Info label="Last Visit" value={agency.lastVisitDate ? <>{fmtDate(agency.lastVisitDate)}{agency.lastVisitBy && <> · <StaffName name={agency.lastVisitBy} inline size={20} /></>}</> : '-'} />
              <Info label="Last Report" value={agency.lastReportDate ? fmtDate(agency.lastReportDate) : '-'} />
              <Info label="Last Sale" value={agency.lastSaleDate ? fmtDate(agency.lastSaleDate) : '-'} />
              <Info label="Agency Brings Client" value={yn(agency.bringCustomers)} />
              <Info label="Orientation" value={yn(agency.hadOrientation)} />
              <Info label="Organic Social" value={yn(agency.hasOrganicSocial)} />
              <Info label="Paid Ads" value={yn(agency.hasPaidSocial)} />
              <Info label="Materials Given" value={agency.totalMaterials > 0 ? `${agency.totalMaterials} pcs` : '-'} />
              {agency.websiteUrl && (
                <Grid item xs={12} sm={4}>
                  <Typography variant="caption" color="text.secondary" display="block">Website / Social</Typography>
                  <Link href={agency.websiteUrl} target="_blank" rel="noopener" variant="body2">{agency.websiteUrl}</Link>
                </Grid>
              )}
            </Grid>

            {agency.materials.length > 0 && (
              <Box sx={{ mt: 2 }}>
                <Typography variant="caption" color="text.secondary">Materials breakdown</Typography>
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                  {agency.materials.map((m, i) => (
                    <Chip key={i} size="small" variant="outlined" label={`${m.name}: ${m.qty} ${m.unit}`} />
                  ))}
                </Stack>
              </Box>
            )}

            <Divider sx={{ my: 2 }} />
            <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
              <Typography fontWeight={700}>Recent Activity</Typography>
              <Button size="small" startIcon={<OpenInNew />} onClick={() => navigate(`/agencies/${agency.id}/form`)}>Open full profile</Button>
            </Stack>
            {loading ? (
              <ListSkeleton rows={4} />
            ) : loadErr ? (
              <LoadError what="recent activity" error={loadErr} compact onRetry={() => setRetry((n) => n + 1)} />
            ) : events.length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>No recorded activity in this agency yet.</Typography>
            ) : (
              <Stack spacing={1}>
                {events.slice(0, 40).map((e, i) => {
                  const { title, detail, color } = eventLabel(e);
                  return (
                    <Paper key={i} variant="outlined" sx={{ p: 1.25, borderLeft: `4px solid ${color}` }}>
                      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                        <Box sx={{ minWidth: 0 }}>
                          <Typography variant="body2" fontWeight={700}>{title}</Typography>
                          {detail && <Typography variant="caption" color="text.secondary">{detail}</Typography>}
                        </Box>
                        <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
                          <Typography variant="caption" color="text.secondary" display="block">{fmtDate(e.date)}</Typography>
                          {e.actor && e.actor !== 'System' && <Typography variant="caption" color="text.disabled">{e.actor}</Typography>}
                        </Box>
                      </Stack>
                    </Paper>
                  );
                })}
              </Stack>
            )}
          </DialogContent>
        </>
      )}
    </Dialog>
  );
}

// ─── Compact agency profile balloon (click an agency name anywhere → quick view) ──
function AgencyMiniDialog({ agencyId, name, onClose }: { agencyId: string | null; name: string; onClose: () => void }) {
  const navigate = useNavigate();
  const [info, setInfo] = useState<any>(null);
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadErr, setLoadErr] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!agencyId) return;
    setLoading(true); setInfo(null); setEvents([]); setLoadErr('');
    Promise.all([
      api.get(`/agencies/${agencyId}`).then((r) => setInfo(r.data)).catch((e) => setLoadErr(errMsg(e))),
      // timeline is secondary — the profile still shows if it fails
      api.get(`/agencies/${agencyId}/timeline`).then((r) => setEvents(r.data?.events ?? [])).catch(() => {}),
    ]).finally(() => setLoading(false));
  }, [agencyId, retry]);

  const owner = info?.assignments?.map((a: any) => a.employee?.name).filter(Boolean).join(', ')
    || info?.ownerName || info?.managerName || '';
  // The assignees are AgencyAssignment.employee rows — Employee ids. The fallbacks are free text.
  const assignees: { id?: string; name: string }[] = (info?.assignments ?? [])
    .map((a: any) => a.employee).filter((e: any) => e?.name);
  const Info = ({ label, value }: { label: string; value: ReactNode }) => (
    <Grid item xs={6} sm={4}>
      <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
      <Typography variant="body2" fontWeight={600}>{value ?? '-'}</Typography>
    </Grid>
  );

  return (
    <Dialog open={!!agencyId} onClose={onClose} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
      <DialogTitle sx={{ pr: 6 }}>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
          <Typography variant="h6" fontWeight={800}>{info?.name || name}</Typography>
          {info?.gradeRelationship && <Chip size="small" label={`Grade ${info.gradeRelationship}`} color="primary" />}
          {info?.zone && <Chip size="small" label={info.zone} variant="outlined" />}
        </Stack>
        {info?.code && <Typography variant="caption" color="text.secondary">{info.code}</Typography>}
        <Tooltip title="Close"><IconButton onClick={onClose} aria-label="Close" sx={{ position: 'absolute', right: 8, top: 8 }}><Close /></IconButton></Tooltip>
      </DialogTitle>
      <DialogContent dividers>
        {loading && !info ? (
          <ListSkeleton rows={4} />
        ) : loadErr && !info ? (
          <LoadError what="this agency" error={loadErr} compact onRetry={() => setRetry((n) => n + 1)} />
        ) : (
          <>
            <Grid container spacing={2}>
              <Info label="Responsible" value={assignees.length
                ? <Box component="span" sx={{ display: 'inline-flex', flexWrap: 'wrap', columnGap: 1, rowGap: 0.5 }}>
                    {assignees.map((e, i) => <StaffName key={e.id ?? i} name={e.name} employeeId={e.id} inline size={20} />)}
                  </Box>
                : (owner || '-')} />
              <Info label="Contact Person" value={info?.ownerName || info?.managerName || '-'} />
              <Info label="Phone" value={info?.phone || '-'} />
              <Info label="Email" value={info?.email || '-'} />
              <Info label="Province" value={info?.province || '-'} />
              <Info label="Tier" value={info?.tier || '-'} />
              {info?.website && (
                <Grid item xs={12} sm={4}>
                  <Typography variant="caption" color="text.secondary" display="block">Website</Typography>
                  <Link href={info.website} target="_blank" rel="noopener" variant="body2">{info.website}</Link>
                </Grid>
              )}
              {info?.remark && (
                <Grid item xs={12}>
                  <Typography variant="caption" color="text.secondary" display="block">Remark</Typography>
                  <Typography variant="body2">{info.remark}</Typography>
                </Grid>
              )}
            </Grid>

            <Divider sx={{ my: 2 }} />
            <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
              <Typography fontWeight={700}>Recent Activity</Typography>
              {agencyId && <Button size="small" startIcon={<OpenInNew />} onClick={() => navigate(`/agencies/${agencyId}/form`)}>Open full profile</Button>}
            </Stack>
            {events.length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>No recorded activity yet.</Typography>
            ) : (
              <Stack spacing={1}>
                {events.slice(0, 25).map((e, i) => {
                  const { title, detail, color } = eventLabel(e);
                  return (
                    <Paper key={i} variant="outlined" sx={{ p: 1.25, borderLeft: `4px solid ${color}` }}>
                      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                        <Box sx={{ minWidth: 0 }}>
                          <Typography variant="body2" fontWeight={700}>{title}</Typography>
                          {detail && <Typography variant="caption" color="text.secondary">{detail}</Typography>}
                        </Box>
                        <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
                          <Typography variant="caption" color="text.secondary" display="block">{fmtDate(e.date)}</Typography>
                          {e.actor && e.actor !== 'System' && <Typography variant="caption" color="text.disabled">{e.actor}</Typography>}
                        </Box>
                      </Stack>
                    </Paper>
                  );
                })}
              </Stack>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ─── Tab 4: Agency Activity Report ───────────────────────────────────────────
function AgencyActivityTab() {
  const { t } = useT();
  const now = new Date();
  const [from, setFrom] = useState(`${now.getFullYear()}-01-01`);
  const [to, setTo] = useState(todayStr());
  const [data, setData] = useState<AgActivityData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [detail, setDetail] = useState<AgActivityRow | null>(null);

  const load = useCallback(() => {
    setLoading(true); setError('');
    api.get('/reports/agency-activity', { params: { from, to } })
      .then((r) => setData({ rows: r.data }))
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  }, [from, to]);

  useEffect(() => { load(); }, [load]);

  const rows = (data?.rows ?? []).filter((r) =>
    !search || r.name.toLowerCase().includes(search.toLowerCase()) || r.code.toLowerCase().includes(search.toLowerCase())
  );

  const exportActivityCsv = () => {
    const headers = ['Agency Code', 'Agency', 'Grade', 'Zone', 'Responsible', 'Contact Person', 'Total Visits', 'Completed Visits', 'Last Visit', 'Last Report', 'Leads', 'Agency Brings Client', 'Orientation', 'Last Sale', 'Organic Social', 'Paid Social', 'Materials Given'];
    const csvRows = rows.map((r) => [r.code, r.name, r.grade ?? '', r.zone ?? '', r.assignedTo ?? '', r.contactPerson ?? '', r.totalVisits, r.completedVisits, r.lastVisitDate ?? '', r.lastReportDate ?? '', r.leads, r.bringCustomers, r.hadOrientation, r.lastSaleDate, r.hasOrganicSocial, r.hasPaidSocial, r.totalMaterials]);
    exportCsv(headers, csvRows, `agency-activity-${from}-to-${to}.csv`);
  };

  const yesNo = (v: string) => {
    if (v === 'yes') return <Chip size="small" label="Yes" color="success" variant="outlined" />;
    if (v === 'no') return <Chip size="small" label="No" color="default" variant="outlined" />;
    return <Typography variant="caption" color="text.disabled">-</Typography>;
  };

  const gradeColor = (g?: string | null) => {
    if (g === 'A') return 'success';
    if (g === 'B') return 'primary';
    if (g === 'C') return 'warning';
    if (g === 'D') return 'error';
    return 'default';
  };

  return (
    <Box>
      <Paper sx={{ p: 2, mb: 3, borderRadius: 3 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center" flexWrap="wrap">
          <TextField size="small" type="date" label={t('rpt.from')} value={from}
            onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
          <TextField size="small" type="date" label={t('rpt.to')} value={to}
            onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
          <Button variant="contained" onClick={load} startIcon={<Refresh />}>{t('rpt.load')}</Button>
          <TextField size="small" placeholder={t('rpt.searchAgency')} value={search}
            onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 200 }} />
          {data && <Typography variant="caption" color="text.secondary">{rows.length} Agency</Typography>}
        </Stack>
      </Paper>

      {loading && <ReportLoading hasData={!!data} />}
      {error && !loading && <LoadError what="the agency activity report" error={error} onRetry={load} />}

      {data && rows.length > 0 && (
        <Paper sx={{ borderRadius: 3 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center"
            sx={{ p: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Typography fontWeight={700}>Agency Activity Report</Typography>
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="caption" color="text.secondary">
                {fmtDate(from)} — {fmtDate(to)}
              </Typography>
              <Button size="small" startIcon={<Download />} onClick={exportActivityCsv}>Export CSV</Button>
              <Button size="small" variant="contained" startIcon={<Download />} onClick={() => openAgencyActivityReport({ rows: data.rows, from, to })}>Summary PDF (Venio)</Button>
            </Stack>
          </Stack>
          <Box sx={{ overflowX: 'auto' }} id="activity-table">
            <Table size="small" sx={{ minWidth: 1200 }}>
              <TableHead>
                <TableRow sx={{ '& th': { fontWeight: 700, fontSize: 11, whiteSpace: 'nowrap', bgcolor: 'grey.50' } }}>
                  <TableCell>#</TableCell>
                  <TableCell>Agency</TableCell>
                  <TableCell>Grade</TableCell>
                  <TableCell>{t('c.zone')}</TableCell>
                  <TableCell>{t('rpt.responsible')}</TableCell>
                  <TableCell>{t('rpt.contactPerson')}</TableCell>
                  <TableCell align="center">Visits (Done)</TableCell>
                  <TableCell align="center">Last Visit</TableCell>
                  <TableCell align="center">Last Report</TableCell>
                  <TableCell align="center">Lead</TableCell>
                  <TableCell align="center">Agency Brings Client</TableCell>
                  <TableCell align="center">Orientation</TableCell>
                  <TableCell align="center">Last Sale</TableCell>
                  <TableCell align="center">Social Media</TableCell>
                  <TableCell align="center">Paid Ads</TableCell>
                  <TableCell align="center">Materials Given</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r, i) => (
                  <TableRow key={r.id} hover>
                    <TableCell><Typography variant="caption" color="text.disabled">{i + 1}</Typography></TableCell>
                    <TableCell sx={{ minWidth: 160 }}>
                      <Link
                        component="button" type="button" align="left"
                        onClick={() => setDetail(r)}
                        sx={{ fontWeight: 700, fontSize: 14, textAlign: 'left', maxWidth: 160, display: 'block', cursor: 'pointer' }}
                        underline="hover"
                      >
                        {r.name}
                      </Link>
                      <Typography variant="caption" color="text.secondary">{r.code}</Typography>
                    </TableCell>
                    <TableCell>
                      {r.grade
                        ? <Chip size="small" label={r.grade} color={gradeColor(r.grade) as 'success' | 'primary' | 'warning' | 'error' | 'default'} />
                        : <Typography variant="caption" color="text.disabled">-</Typography>}
                    </TableCell>
                    <TableCell><Typography variant="caption">{r.zone ?? '-'}</Typography></TableCell>
                    <TableCell sx={{ minWidth: 100 }}>
                      <Typography variant="caption" component="div"><StaffNames names={r.assignedTo} variant="caption" /></Typography>
                    </TableCell>
                    <TableCell sx={{ minWidth: 100 }}>
                      <Typography variant="caption">{r.contactPerson ?? '-'}</Typography>
                      {r.phone && <Typography variant="caption" color="text.disabled" display="block">{r.phone}</Typography>}
                    </TableCell>
                    <TableCell align="center">
                      <Typography variant="body2" fontWeight={700}>{r.completedVisits}</Typography>
                      {r.totalVisits !== r.completedVisits && (
                        <Typography variant="caption" color="text.disabled">/{r.totalVisits}</Typography>
                      )}
                    </TableCell>
                    <TableCell align="center">
                      <Typography variant="caption">{fmtDate(r.lastVisitDate)}</Typography>
                      {r.lastVisitBy && <Typography variant="caption" color="text.secondary" display="block" noWrap><StaffName name={r.lastVisitBy} inline variant="caption" size={18} /></Typography>}
                    </TableCell>
                    <TableCell align="center">
                      <Typography variant="caption">{r.lastReportDate ? fmtDate(r.lastReportDate) : '-'}</Typography>
                    </TableCell>
                    <TableCell align="center">
                      {r.leads > 0 ? <Chip size="small" label={r.leads} color="success" /> : <Typography variant="caption" color="text.disabled">-</Typography>}
                    </TableCell>
                    <TableCell align="center">{yesNo(r.bringCustomers)}</TableCell>
                    <TableCell align="center">{yesNo(r.hadOrientation)}</TableCell>
                    <TableCell align="center">
                      <Typography variant="caption">{r.lastSaleDate ? fmtDate(r.lastSaleDate) : '-'}</Typography>
                    </TableCell>
                    <TableCell align="center">{yesNo(r.hasOrganicSocial)}</TableCell>
                    <TableCell align="center">{yesNo(r.hasPaidSocial)}</TableCell>
                    <TableCell align="center">
                      {r.totalMaterials > 0
                        ? <Tooltip title={r.materials.map((m) => `${m.name}: ${m.qty} ${m.unit}`).join(', ')}>
                            <Chip size="small" label={`${r.totalMaterials} ${t('rpt.pieces')}`} color="info" variant="outlined" />
                          </Tooltip>
                        : <Typography variant="caption" color="text.disabled">-</Typography>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        </Paper>
      )}
      {data && rows.length === 0 && !loading && !error && (
        <Paper sx={{ borderRadius: 3 }}>
          {search && (data?.rows.length ?? 0) > 0
            ? <EmptyState title="No matching agencies" message="No agency matches that name or code. Clear the search to see all agencies." />
            : <EmptyState title="No agency activity in this period" message={`${t('rpt.noDataAgencyShort')}. Pick a wider date range and load the report again.`} />}
        </Paper>
      )}

      <AgencyDetailDialog agency={detail} onClose={() => setDetail(null)} />
    </Box>
  );
}

// ─── Tab 5: Daily Visit Tracker ───────────────────────────────────────────────
function DailyTrackerTab() {
  const { t } = useT();
  const photos = useStaffPhotos();
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [half, setHalf] = useState<1 | 2>(now.getDate() <= 15 ? 1 : 2);
  const [data, setData] = useState<DailyTrackerData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Cell detail balloon (popover)
  const [pop, setPop] = useState<{ anchor: HTMLElement; empId: string; empName: string; date: string } | null>(null);
  const [popData, setPopData] = useState<DayDetail | null>(null);
  const [agencyView, setAgencyView] = useState<{ id: string; name: string } | null>(null);
  const [popLoading, setPopLoading] = useState(false);
  const [popError, setPopError] = useState('');

  const openCell = (e: MouseEvent<HTMLElement>, empId: string, empName: string, ds: string) => {
    setPop({ anchor: e.currentTarget, empId, empName, date: ds });
    setPopData(null); setPopLoading(true); setPopError('');
    api.get('/reports/daily-tracker/detail', { params: { employeeId: empId, date: ds } })
      .then((r) => setPopData(r.data))
      .catch((err) => { setPopData(null); setPopError(errMsg(err)); })
      .finally(() => setPopLoading(false));
  };

  const exportDailyCsv = () => {
    if (!data) return;
    const headers = ['Employee', 'Code', 'Team', ...data.dates, 'Total', 'Target'];
    const csvRows = data.rows.map((r) => [r.name, r.code, r.team ?? '', ...data.dates.map((ds) => r.daily[ds] ?? 0), r.total, r.target]);
    exportCsv(headers, csvRows, `daily-visit-tracker-${data.year}-${String(data.month).padStart(2, '0')}-h${data.half}.csv`);
  };

  const load = useCallback(() => {
    setLoading(true); setError('');
    api.get('/reports/daily-tracker', { params: { year, month, half } })
      .then((r) => setData(r.data))
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  }, [year, month, half]);

  useEffect(() => { load(); }, [load]);

  const YEARS = Array.from({ length: 4 }, (_, i) => now.getFullYear() - i);
  const MONTHS = Array.from({ length: 12 }, (_, i) => ({
    val: i + 1, label: formatDate(new Date(2000, i, 1), { month: 'short' }),
  }));
  // exported PDF title keeps its original wording (export path)
  const monthShortExport = (m: number) => new Date(2000, m - 1, 1).toLocaleString('th-TH', { month: 'short' });

  const achColor = (total: number, target: number) => {
    if (target === 0) return 'default';
    const pct = total / target;
    if (pct >= 1) return 'success';
    if (pct >= 0.5) return 'warning';
    return 'error';
  };

  const cellBg = (cnt: number) => {
    if (cnt === 0) return undefined;
    if (cnt >= 3) return 'success.light';
    if (cnt >= 1) return 'warning.light';
    return undefined;
  };

  const dayLabel = (ds: string) => {
    const d = new Date(ds + 'T00:00:00');
    return `${d.getDate()}`;
  };

  return (
    <Box>
      <Paper sx={{ p: 2, mb: 3, borderRadius: 3 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center" flexWrap="wrap">
          <FormControl size="small" sx={{ minWidth: 90 }}>
            <InputLabel>{t('rpt.year')}</InputLabel>
            <Select value={year} label={t('rpt.year')} onChange={(e) => setYear(Number(e.target.value))}>
              {YEARS.map((y) => <MenuItem key={y} value={y}>{y}</MenuItem>)}
            </Select>
          </FormControl>
          <FormControl size="small" sx={{ minWidth: 110 }}>
            <InputLabel>{t('rpt.month')}</InputLabel>
            <Select value={month} label={t('rpt.month')} onChange={(e) => setMonth(Number(e.target.value))}>
              {MONTHS.map((m) => <MenuItem key={m.val} value={m.val}>{m.label}</MenuItem>)}
            </Select>
          </FormControl>
          <FormControl size="small" sx={{ minWidth: 130 }}>
            <InputLabel>{t('rpt.period')}</InputLabel>
            <Select value={half} label={t('rpt.period')} onChange={(e) => setHalf(Number(e.target.value) as 1 | 2)}>
              <MenuItem value={1}>{t('rpt.firstHalf')}</MenuItem>
              <MenuItem value={2}>{t('rpt.secondHalf')}</MenuItem>
            </Select>
          </FormControl>
          <Button variant="contained" onClick={load} startIcon={<Refresh />}>{t('rpt.load')}</Button>

          {data && (
            <Stack direction="row" spacing={1} alignItems="center">
              <Chip size="small" label={`${data.workingDays} ${t('rpt.workingDays')}`} variant="outlined" />
              <Chip size="small" label={`Target ${data.periodTarget} visits`} color="primary" variant="outlined" />
            </Stack>
          )}
        </Stack>
      </Paper>

      {loading && <ReportLoading hasData={!!data} />}
      {error && !loading && <LoadError what="the daily visit tracker" error={error} onRetry={load} />}

      {/* Legend */}
      <Stack direction="row" spacing={2} mb={2} alignItems="center">
        <Typography variant="caption" color="text.secondary">{t('rpt.colorLegend')}</Typography>
        <Box sx={{ px: 1.5, py: 0.3, bgcolor: 'success.light', borderRadius: 1 }}>
          <Typography variant="caption">{t('svr.visitGeq3')}</Typography>
        </Box>
        <Box sx={{ px: 1.5, py: 0.3, bgcolor: 'warning.light', borderRadius: 1 }}>
          <Typography variant="caption">{t('svr.visit12')}</Typography>
        </Box>
        <Box sx={{ px: 1.5, py: 0.3, bgcolor: 'grey.200', borderRadius: 1 }}>
          <Typography variant="caption">{t('rpt.zeroWorkday')}</Typography>
        </Box>
      </Stack>

      {data && data.rows.length > 0 && (
        <Paper sx={{ borderRadius: 3 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center"
            sx={{ p: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Typography fontWeight={700}>
              {t('svr.dailyTracker')} — {MONTHS.find(m => m.val === data.month)?.label} {data.year}
              {' '}({data.half === 1 ? t('rpt.halfFirst') : t('rpt.halfSecond')})
            </Typography>
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="caption" color="text.secondary">
                Target {data.dailyTarget} visits/day
              </Typography>
              <Button size="small" startIcon={<Download />} onClick={exportDailyCsv}>Export CSV</Button>
              <Button size="small" startIcon={<Download />} onClick={() => exportTableToPdf('daily-tracker-table', 'daily-visit-tracker', `Daily Visit Tracker - ${monthShortExport(data.month)} ${data.year + 543}`)}>Export PDF</Button>
            </Stack>
          </Stack>
          <Box sx={{ overflowX: 'auto' }} id="daily-tracker-table">
            <Table size="small" sx={{ minWidth: 900 }}>
              <TableHead>
                <TableRow sx={{ '& th': { fontWeight: 700, fontSize: 11, textAlign: 'center', bgcolor: 'grey.50', py: 0.5 } }}>
                  <TableCell sx={{ textAlign: 'left !important', minWidth: 130 }}>Sales</TableCell>
                  <TableCell sx={{ minWidth: 70 }}>{t('c.team')}</TableCell>
                  {data.dates.map((ds) => (
                    <TableCell key={ds} sx={{ minWidth: 34, px: 0.5 }}>
                      <Box>
                        <Typography variant="caption" fontWeight={700}>{dayLabel(ds)}</Typography>
                        <Typography variant="caption" color="text.disabled" display="block" fontSize={9}>
                          {formatDate(ds + 'T00:00:00', { weekday: 'short' })}
                        </Typography>
                      </Box>
                    </TableCell>
                  ))}
                  <TableCell sx={{ minWidth: 50 }}>{t('rpt.total')}</TableCell>
                  <TableCell sx={{ minWidth: 60 }}>Target</TableCell>
                  <TableCell sx={{ minWidth: 60 }}>% Ach.</TableCell>
                  <TableCell sx={{ minWidth: 60 }}>{t('rpt.avgPerDay')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.rows.map((r) => {
                  const ach = r.target > 0 ? Math.round((r.total / r.target) * 100) : 0;
                  const avg = data.workingDays > 0 ? (r.total / data.workingDays).toFixed(1) : '0';
                  return (
                    <TableRow key={r.id} hover>
                      <TableCell>
                        <PersonChip name={r.name} sub={r.code} photoUrl={photos.byEmployee[r.id]} bold />
                      </TableCell>
                      <TableCell>
                        <Typography variant="caption" noWrap>{r.team ?? '-'}</Typography>
                      </TableCell>
                      {data.dates.map((ds) => {
                        const cnt = r.daily[ds] ?? 0;
                        return (
                          <TableCell
                            key={ds} align="center"
                            onClick={cnt > 0 ? (e) => openCell(e, r.id, r.name, ds) : undefined}
                            sx={{ px: 0.5, bgcolor: cellBg(cnt), cursor: cnt > 0 ? 'pointer' : 'default', '&:hover': cnt > 0 ? { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 } : undefined }}
                          >
                            {cnt > 0
                              ? <Typography variant="caption" fontWeight={700}>{cnt}</Typography>
                              : <Typography variant="caption" color="text.disabled" sx={{ fontSize: 10 }}>-</Typography>}
                          </TableCell>
                        );
                      })}
                      <TableCell align="center">
                        <Typography fontWeight={800} color="primary.main">{r.total}</Typography>
                      </TableCell>
                      <TableCell align="center">
                        <Typography variant="caption" color="text.secondary">{r.target}</Typography>
                      </TableCell>
                      <TableCell align="center">
                        <Chip size="small" label={`${ach}%`} color={achColor(r.total, r.target) as 'success' | 'warning' | 'error' | 'default'} />
                      </TableCell>
                      <TableCell align="center">
                        <Typography variant="caption">{avg}</Typography>
                      </TableCell>
                    </TableRow>
                  );
                })}
                {/* Grand Total */}
                <TableRow sx={{ bgcolor: 'action.hover', '& td': { fontWeight: 800 } }}>
                  <TableCell colSpan={2}>
                    <Typography fontWeight={800} variant="body2">Grand Total</Typography>
                  </TableCell>
                  {data.dates.map((ds) => {
                    const cnt = data.grand.daily[ds] ?? 0;
                    return (
                      <TableCell key={ds} align="center" sx={{ px: 0.5 }}>
                        {cnt > 0 ? <Typography variant="caption" fontWeight={800}>{cnt}</Typography>
                          : <Typography variant="caption" color="text.disabled">-</Typography>}
                      </TableCell>
                    );
                  })}
                  <TableCell align="center">{data.grand.total}</TableCell>
                  <TableCell align="center">
                    <Typography variant="caption" color="text.secondary">{data.grand.target}</Typography>
                  </TableCell>
                  <TableCell align="center">
                    <Chip size="small"
                      label={`${data.grand.target > 0 ? Math.round((data.grand.total / data.grand.target) * 100) : 0}%`}
                      color={achColor(data.grand.total, data.grand.target) as 'success' | 'warning' | 'error' | 'default'} />
                  </TableCell>
                  <TableCell align="center">
                    <Typography variant="caption">
                      {data.workingDays > 0 && data.rows.length > 0
                        ? (data.grand.total / (data.workingDays * data.rows.length)).toFixed(1)
                        : '-'}
                    </Typography>
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </Box>
        </Paper>
      )}
      {data && data.rows.length === 0 && !loading && !error && (
        <Paper sx={{ borderRadius: 3 }}>
          <EmptyState title="No visits in this period" message={`${t('rpt.noDataVisit')}. Pick another month or half and load the report again.`} />
        </Paper>
      )}

      <Popover
        open={!!pop} anchorEl={pop?.anchor ?? null} onClose={() => setPop(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        transformOrigin={{ vertical: 'top', horizontal: 'center' }}
        PaperProps={{ sx: { p: 1.5, maxWidth: 340, borderRadius: 2 } }}
      >
        {pop && (
          <Box>
            <StaffName name={pop.empName} employeeId={pop.empId} variant="subtitle2" bold />
            <Typography variant="caption" color="text.secondary">
              {fmtDate(pop.date)}{popData ? ` · ${popData.count} visit(s)` : ''}
            </Typography>
            <Divider sx={{ my: 1 }} />
            {popLoading ? (
              <ListSkeleton rows={2} />
            ) : popError ? (
              <LoadError what="visit details" error={popError} compact />
            ) : !popData || popData.visits.length === 0 ? (
              <Typography variant="body2" color="text.secondary">No visit details.</Typography>
            ) : (
              <Stack spacing={1} sx={{ maxHeight: 300, overflowY: 'auto' }}>
                {popData.visits.map((v, i) => (
                  <Box key={i} sx={{ pb: 1, borderBottom: i < popData.visits.length - 1 ? '1px dashed' : 'none', borderColor: 'divider' }}>
                    {v.agencyId ? (
                      <Link component="button" type="button" align="left" underline="hover"
                        onClick={() => setAgencyView({ id: v.agencyId as string, name: v.agencyName || v.agencyCode })}
                        sx={{ fontWeight: 700, fontSize: 14, textAlign: 'left', display: 'block', cursor: 'pointer' }}>
                        {v.agencyName || v.agencyCode}
                      </Link>
                    ) : (
                      <Typography variant="body2" fontWeight={700} noWrap>{v.agencyName || v.agencyCode}</Typography>
                    )}
                    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                      {v.visitType && <Chip size="small" variant="outlined" label={v.visitType === 'agency_brings_client' ? 'Agency brings client' : 'Site visit'} />}
                      {v.checkinAt && <Chip size="small" variant="outlined" color="success" label={`Check-in ${new Date(v.checkinAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`} />}
                      {typeof v.durationMinutes === 'number' && <Chip size="small" variant="outlined" label={`${v.durationMinutes} min`} />}
                      {v.newLeads > 0 && <Chip size="small" color="info" label={`${v.newLeads} lead(s)`} />}
                    </Stack>
                    {v.summary && <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5, display: 'block' }}>{v.summary}</Typography>}
                  </Box>
                ))}
              </Stack>
            )}
          </Box>
        )}
      </Popover>

      <AgencyMiniDialog agencyId={agencyView?.id ?? null} name={agencyView?.name ?? ''} onClose={() => setAgencyView(null)} />
    </Box>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────
interface DPCRow { name: string; position: string; planned: number; target: number; status: string }
interface DPCKpi { date: string; totalUsers: number; meetingTarget: number; belowTarget: number }
function DailyComplianceTab() {
  const [rows, setRows] = useState<DPCRow[] | null>(null);
  const [kpi, setKpi] = useState<DPCKpi | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    setErr('');
    Promise.all([api.get<DPCRow[]>('/daily-compliance/report'), api.get<DPCKpi>('/daily-compliance/kpi')])
      .then(([r, k]) => { setRows(r.data); setKpi(k.data); })
      .catch((e) => setErr(errMsg(e)));
  }, []);
  useEffect(() => { load(); }, [load]);
  if (err) return <LoadError what="daily planning compliance" error={err} onRetry={load} />;
  if (!rows || !kpi) return (
    <Paper variant="outlined">
      <Table size="small"><TableBody><TableSkeleton rows={6} cols={4} /></TableBody></Table>
    </Paper>
  );
  return (
    <Box>
      <Typography variant="h6" fontWeight={800} mb={0.5}>Daily Planning Compliance</Typography>
      <Typography variant="caption" color="text.secondary" display="block" mb={2}>Active plans for today · {formatDate(kpi.date)}</Typography>
      <Grid container spacing={1.5} mb={2}>
        {([
          ['Total Users', kpi.totalUsers, '#6366f1'],
          ['Meeting Target', kpi.meetingTarget, '#22c55e'],
          ['Below Target', kpi.belowTarget, kpi.belowTarget ? '#ef4444' : '#94a3b8'],
        ] as [string, number, string][]).map(([label, val, color]) => (
          <Grid item xs={4} sm={3} md={2} key={label}>
            <Paper variant="outlined" sx={{ p: 1.5, textAlign: 'center', borderTop: `3px solid ${color}` }}>
              <Typography variant="h5" fontWeight={800} sx={{ color }}>{val}</Typography>
              <Typography variant="caption" color="text.secondary">{label}</Typography>
            </Paper>
          </Grid>
        ))}
      </Grid>
      <Paper variant="outlined">
        <Table size="small">
          <TableHead>
            <TableRow sx={{ '& th': { fontWeight: 700 } }}>
              <TableCell>User</TableCell><TableCell align="center">Planned</TableCell>
              <TableCell align="center">Target</TableCell><TableCell align="center">Status</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.name + r.position} hover>
                <TableCell><StaffName name={r.name} sub={r.position} /></TableCell>
                <TableCell align="center">{r.planned}</TableCell>
                <TableCell align="center">{r.target}</TableCell>
                <TableCell align="center">
                  <Chip size="small" label={r.status} color={r.status === 'Compliant' ? 'success' : 'error'} variant={r.status === 'Compliant' ? 'outlined' : 'filled'} />
                </TableCell>
              </TableRow>
            ))}
            {!rows.length && <TableRow><TableCell colSpan={4} sx={{ p: 0 }}><EmptyState title="No active salespeople yet" message="No active Sales or Closer accounts were found. Active users appear here with their plans for today." /></TableCell></TableRow>}
          </TableBody>
        </Table>
      </Paper>
    </Box>
  );
}

export default function ReportsPage() {
  const { t } = useT();
  const [tab, setTab] = useState(0);

  return (
    <Box>
      <Typography variant="h5" fontWeight={800} mb={3}>Reports</Typography>

      <Paper sx={{ borderRadius: 3, mb: 3 }}>
        <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto">
          <Tab icon={<BarChart fontSize="small" />} iconPosition="start" label="Weekly Activity" />
          <Tab icon={<CalendarMonth fontSize="small" />} iconPosition="start" label="Monthly Log" />
          <Tab icon={<EmojiEvents fontSize="small" />} iconPosition="start" label="Agency Performance" />
          <Tab icon={<BusinessCenter fontSize="small" />} iconPosition="start" label="Agency Activity Report" />
          <Tab icon={<TableChart fontSize="small" />} iconPosition="start" label={t('svr.dailyTracker')} />
          <Tab icon={<TrendingUp fontSize="small" />} iconPosition="start" label="Sales Dashboard" />
          <Tab icon={<Assessment fontSize="small" />} iconPosition="start" label="OneReport" />
          <Tab icon={<Assessment fontSize="small" />} iconPosition="start" label="Daily Planning Compliance" />
        </Tabs>
      </Paper>

      <Box hidden={tab !== 0}><WeeklyTab /></Box>
      <Box hidden={tab !== 1}><MonthlyTab /></Box>
      <Box hidden={tab !== 2}><AgencyPerfTab /></Box>
      <Box hidden={tab !== 3}><AgencyActivityTab /></Box>
      <Box hidden={tab !== 4}><DailyTrackerTab /></Box>
      <Box hidden={tab !== 5}><SalesDashboardTab /></Box>
      <Box hidden={tab !== 6}><OneReportTab /></Box>
      <Box hidden={tab !== 7}><DailyComplianceTab /></Box>
    </Box>
  );
}
