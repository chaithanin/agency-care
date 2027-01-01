import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import {
  Box,
  Typography,
  Paper,
  Table,
  TableHead,
  TableRow,
  TableCell,
  TableBody,
  Stack,
  MenuItem, FormControlLabel, Switch,
  Select,
  FormControl,
  InputLabel,
  LinearProgress,
  Card,
  CardContent,
  Grid,
  Divider,
  Button,
  Chip,
  Alert,
  TextField,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  useMediaQuery,
  ToggleButton,
  ToggleButtonGroup,
  Link,
  Tooltip,
} from '@mui/material';
import MonthCalendar from '../components/MonthCalendar';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import ViewListIcon from '@mui/icons-material/ViewList';
import RefreshIcon from '@mui/icons-material/Refresh';
import DownloadIcon from '@mui/icons-material/Download';
import { openKpiReport } from '../utils/saleReports';
import { api, errMsg } from '../api/client';
import { PdfExportButton } from '../utils/pdf';
import { businessToday, monthRange } from '../utils/today';
import { useT } from '../i18n';
import { useAuth } from '../auth/AuthContext';
import { exportCsv } from '../utils/csvExport';
import { KPI_FIGURES, type KpiFigures } from '../utils/kpiFigures';
import { phoneCards } from '../utils/phoneCards';
import EmptyState from '../components/EmptyState';
import PersonChip from '../components/PersonChip';
import StaffName from '../components/StaffName';
import DeltaChip from '../components/DeltaChip';
import { shiftPeriod, type CompareMode } from '../utils/comparePeriod';
import { useStaffPhotos } from '../hooks/useStaffPhotos';
import LoadError from '../components/LoadError';
import SearchField, { NoMatchRow, useTextFilter } from '../components/SearchField';
import { usePageState } from '../hooks/usePageState';
import WrittenReport from '../components/WrittenReport';
import ReportMark, { reportMarkText, type ReportState } from '../components/ReportMark';
import { CellNumber } from '../components/reportBlocks';
import { RowNoCell, RowNoHead, RowNoText } from '../components/RowNo';
import { roomFacts, workLink, type WorkRow } from '../components/WorkList';
import PeriodSnapshot from '../components/PeriodSnapshot';
import { CardSkeleton, TableSkeleton } from '../components/Skeletons';
import { formatDate, formatMoney } from '../utils/format';
import { toast } from '../components/toast';
import { ADMIN_OR_CLOSER_ROLES, ADMIN_ROLES, can } from '../auth/roleAccess';
import CountUp from '../components/ui/CountUp';
import { Donut } from '../components/ui/chartMotion';
import { useTheme as useMuiTheme } from '@mui/material/styles';
import DrillDown from '../components/DrillDown';
import { ExportOnly } from '../auth/exportAccess';

const kpiInt = (n: number) => Math.round(n).toLocaleString('en-US');

/** "Sep 2026" for a YYYY-MM period. */
const periodLabel = (p: string) => formatDate(`${p}-01T00:00:00`, { month: 'short', year: 'numeric' });

// ─── Period helpers ───────────────────────────────────────────────────────────

// The twelve months up to this one, on the business calendar. The old version took the device's month
// and read it back as UTC, which is the previous month for the first seven hours of a Thai day.
const buildPeriods = () =>
  Array.from({ length: 12 }, (_, i) => monthRange(businessToday(), -i).from.slice(0, 7));

/**
 * The last day of a yyyy-mm, as yyyy-mm-dd.
 *
 * Day 0 of the NEXT month in UTC is the last day of this one, which is how February and the 30-day
 * months come out right without a table of lengths or a leap-year rule. Built in UTC because the
 * rest of the date handling is, and a local-time Date can land on the previous day east of UTC.
 */
const lastDayOf = (period: string) => {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

// ─── API response shapes ──────────────────────────────────────────────────────

interface EmployeeKpi extends Partial<KpiFigures> {
  employeeId?: string;
  period: string;
  visitTarget: number;
  visitActual: number;
  newAgencyTarget: number;
  newAgencyActual: number;
  /** Rooms sold in Mango, by book date. */
  salesActual: number | string;
  soldCount?: number;
  visitRate: number;
  newAgencyRate: number;
  overallRate: number;
  /** Everything done with an agency or a customer. */
  completedActivityActual?: number;
  employee?: { name: string; code: string; position: string };
  // closer-specific fields
  completionRate?: number;
  newAgencies?: number;
  teamSize?: number;
}

interface TeamKpiRow extends EmployeeKpi {
  employeeId: string;
}

interface OrgKpi {
  period: string;
  totalVisits: number;
  completedVisits: number;
  completionRate: number;
  totalAgencies: number;
  activeAgencies: number;
  coverageRate: number;
  totalSales: number | string;
  soldUnits?: number;
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function progressColor(pct: number): 'success' | 'warning' | 'error' {
  if (pct >= 80) return 'success';
  if (pct >= 50) return 'warning';
  return 'error';
}

function MetricCard({
  label,
  actual,
  target,
  pct,
  suffix = '',
  compare,
  to,
  onClick,
}: {
  label: string;
  actual: number | string;
  target?: number;
  pct?: number;
  suffix?: string;
  /** The same figure in the compared period, and which way is better for it. */
  compare?: { before: number | null | undefined; now: number | null | undefined; good: 'up' | 'down' | 'none'; label: string };
  /** Where this figure's rows live. Optional — see components/DrillDown.tsx. */
  to?: string;
  /** Opens the records behind the figure on this page. */
  onClick?: () => void;
}) {
  const color = pct !== undefined ? progressColor(pct) : undefined;
  return (
    <DrillDown to={to} onClick={onClick} label={to || onClick ? `Open ${label}` : undefined}>
    <Card variant="outlined" sx={{ height: '100%' }}>
      <CardContent>
        <Typography variant="caption" color="text.secondary" gutterBottom>
          {label}
        </Typography>
        <Stack direction="row" alignItems="baseline" spacing={0.5} mb={1}>
          <Typography variant="h5" fontWeight={700}>
            {typeof actual === 'number' ? actual.toLocaleString() : actual}
          </Typography>
          {target !== undefined && (
            <Typography variant="body2" color="text.secondary">
              / {target.toLocaleString()}{suffix}
            </Typography>
          )}
          {suffix && target === undefined && (
            <Typography variant="body2" color="text.secondary">
              {suffix}
            </Typography>
          )}
        </Stack>
        {compare && (
          <Box sx={{ mb: pct !== undefined ? 1 : 0 }}>
            <DeltaChip now={compare.now} before={compare.before} good={compare.good}
              comparedLabel={compare.label} />
          </Box>
        )}
        {pct !== undefined && color && (
          <Stack spacing={0.5}>
            <LinearProgress
              variant="determinate"
              value={Math.min(pct, 100)}
              color={color}
              sx={{ height: 8, borderRadius: 1 }}
            />
            <Stack direction="row" justifyContent="flex-end">
              <Chip size="small" label={`${pct}%`} color={color} />
            </Stack>
          </Stack>
        )}
      </CardContent>
    </Card>
    </DrillDown>
  );
}

// ─── Sales / Employee view ────────────────────────────────────────────────────

const moneyOf = (v: number | string | undefined) => { const n = Number(v ?? 0); return Number.isFinite(n) ? n : 0; };

function SalesKpiView({ kpi }: { kpi: EmployeeKpi }) {
  const { t } = useT();
  // A step of the history: Back from a record opened in it comes back to it, Back closes it.
  const [drill, setDrill] = usePageState<Drill | null>('kpi.drill', null, { step: true });
  const open = (n: number | undefined, type: string, label: string) =>
    (n && kpi.employeeId ? () => setDrill({ employeeId: kpi.employeeId as string, name: kpi.employee?.name ?? '', period: kpi.period, type, label }) : undefined);
  const sold = moneyOf(kpi.salesActual);

  return (
    <Stack spacing={2}>
      <Grid container spacing={2}>
        <Grid item xs={12} sm={6} md={3}>
          {/* Visits to the agency's office that were made; a call or a message is counted below. */}
          <MetricCard label={t('kpi.visited')} actual={kpi.visitActual} target={kpi.visitTarget} pct={kpi.visitRate} onClick={open(kpi.visitActual, 'visit', t('kpi.visited'))} />
        </Grid>
        <Grid item xs={12} sm={6} md={3}>
          <MetricCard label={t('kpi.newAgencyLabel')} actual={kpi.newAgencyActual} target={kpi.newAgencyTarget} pct={kpi.newAgencyRate} onClick={open(kpi.newAgencyActual, 'newAgency', t('kpi.newAgencyLabel'))} />
        </Grid>
        <Grid item xs={12} sm={6} md={3}>
          <MetricCard label="Completed Activities" actual={kpi.completedActivityActual ?? 0} />
        </Grid>
        <Grid item xs={12} sm={6} md={3}>
          <MetricCard label={t('kpi.sales')} actual={formatMoney(sold)} suffix={kpi.soldCount ? ` · ${kpi.soldCount} ${kpi.soldCount === 1 ? 'room' : 'rooms'}` : ''} onClick={open(kpi.soldCount, 'sales', t('kpi.sales'))} />
        </Grid>
      </Grid>
      {/* Activity breakdown */}
      <Paper variant="outlined" sx={{ p: 1.5 }}>
        <Typography variant="subtitle2" color="text.secondary" fontWeight={700} mb={1}>
          {t('kpi.activityBreakdown')}
        </Typography>
        <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))' }}>
          {KPI_FIGURES.map((f) => {
            const value = kpi[f.key] ?? 0;
            return (
              <DrillDown key={f.key} onClick={open(value, f.type, f.label)} label={`Open ${f.label}`}>
                <Box title={f.hint} sx={{ textAlign: 'center', p: 1, height: '100%', border: '1px solid', borderColor: f.alert && value ? 'error.main' : 'divider', borderRadius: 1 }}>
                  <Typography variant="h6" fontWeight={700} color={f.alert && value ? 'error.main' : undefined}>{value.toLocaleString('en-US')}</Typography>
                  <Typography variant="body2" color="text.secondary">{f.label}</Typography>
                </Box>
              </DrillDown>
            );
          })}
        </Box>
      </Paper>
      {drill && <SellerRecordsDialog drill={drill} onClose={() => setDrill(null)} />}
    </Stack>
  );
}

// ─── The records behind a number ──────────────────────────────────────────────

/** A record behind a KPI figure; `detail` is what the seller wrote, or the task's title. */
interface DrillRow {
  date: string; agency: string; code: string; detail: string; status: string; what?: string;
  customer?: string | null; project?: string | null; room?: string | null; size?: number | null; value?: number | null;
  reportState?: ReportState | null; source?: WorkRow['source']; recordId?: string; bookingId?: string | null; leadId?: string | null; agencyId?: string | null;
}
interface Drill { employeeId: string; name: string; period: string; type: string; label: string }
const drillFields = (d: DrillRow) => [
  d.agency, d.code, d.customer, d.what, d.project, d.room, d.detail, formatDate(d.date), reportMarkText({ reportState: d.reportState ?? undefined }),
];
const drillLink = (d: DrillRow) =>
  (d.source && d.recordId
    ? workLink({ source: d.source, recordId: d.recordId, bookingId: d.bookingId ?? null, leadId: d.leadId ?? null, agencyId: d.agencyId ?? null, url: null }).to
    : d.agencyId ? `/agencies/${d.agencyId}` : undefined);

function SellerRecordsDialog({ drill, onClose }: { drill: Drill; onClose: () => void }) {
  const nav = useNavigate();
  const [rows, setRows] = useState<DrillRow[] | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  // Calendar view of the records behind a KPI figure (owner, stage 2). Kept, with the search, for
  // Back from a record opened here.
  const [view, setView] = usePageState<'list' | 'calendar'>('kpiRecords.view', 'list');
  const search = useTextFilter<DrillRow>(drillFields, '', 'kpiRecords.q');
  const shown = search.filter(rows ?? []);
  const { employeeId, period, type } = drill;
  useEffect(() => {
    let alive = true;
    setRows(null); setError('');
    api.get<DrillRow[]>(`/kpi/employee/${employeeId}/activities`, { params: { period, type } })
      .then(({ data }) => { if (alive) setRows(data ?? []); })
      .catch((e) => { if (alive) setError(errMsg(e)); });
    return () => { alive = false; };
  }, [employeeId, period, type, retry]);
  const rooms = shown.some((d) => d.room || d.value);
  const cols = rooms ? 5 : 4;

  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle><StaffName name={drill.name} employeeId={employeeId} inline variant="inherit" /> — {drill.label}{rows ? ` (${rows.length})` : ''}</DialogTitle>
      <DialogContent dividers>
        {error ? (
          <LoadError what="these records" error={error} compact onRetry={() => setRetry((n) => n + 1)} />
        ) : rows && !rows.length ? (
          <EmptyState title="No records" message="Nothing was logged for this figure in the selected month." />
        ) : (
          <>
            {/*
              Calendar view (owner, stage 2). A KPI itself is four numbers for a month, so there is
              nothing to lay out by day at that level — but the records BEHIND a figure each carry a
              date, and seeing them spread across the month is what "calendar view" is useful for
              here: whether the work was steady or all crammed into three days.
            */}
            <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" sx={{ mb: 1 }}>
              <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => { if (v) setView(v); }}>
                <ToggleButton value="list" aria-label="List view"><ViewListIcon fontSize="small" /></ToggleButton>
                <ToggleButton value="calendar" aria-label="Calendar view"><CalendarMonthIcon fontSize="small" /></ToggleButton>
              </ToggleButtonGroup>
              <SearchField value={search.query} onChange={search.setQuery} placeholder="Search agency, customer, room or report" width="min(340px, 100%)" />
              {rows && (
                <Typography variant="body2" color="text.secondary" role="status">
                  {search.active ? `${shown.length} of ${rows.length} records` : `${rows.length} ${rows.length === 1 ? 'record' : 'records'}`}
                </Typography>
              )}
            </Stack>

            {view === 'calendar' ? (
              <MonthCalendar
                // The figure belongs to one month, so the calendar opens on it rather than today.
                month={period}
                onMonthChange={() => undefined}
                items={shown.map((d, i) => ({
                  id: `${d.date}-${i}`,
                  date: d.date,
                  label: d.agency || d.code || d.what || 'Record',
                  sub: d.detail || null,
                  color: d.reportState === 'missing' ? 'error' as const : 'primary' as const,
                }))}
                dense
                emptyHint="Nothing was logged on any day of this month."
              />
            ) : (
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small" sx={(th) => ({ minWidth: 680, '& td': { verticalAlign: 'top' }, [th.breakpoints.down('sm')]: phoneCards(3, cols + 1) })}>
                  <TableHead>
                    <TableRow>
                      <RowNoHead />
                      <TableCell>Date</TableCell><TableCell>Agency / customer</TableCell>
                      {rooms && <TableCell>Project and room</TableCell>}
                      <TableCell sx={{ width: '50%' }}>What the seller wrote</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {!rows && <TableSkeleton rows={5} cols={cols} />}
                    {!!rows?.length && !shown.length && <NoMatchRow query={search.query} cols={cols} what="record" onClear={() => search.setQuery('')} />}
                    {shown.map((d, i) => {
                      const to = drillLink(d);
                      return (
                        <TableRow key={d.recordId ? `${d.source}-${d.recordId}-${i}` : i} hover={!!to} onClick={to ? () => nav(to) : undefined} sx={to ? { cursor: 'pointer' } : undefined}>
                          <RowNoCell n={i + 1} />
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(d.date)}</TableCell>
                          <TableCell>
                            {to ? <Link component={RouterLink} to={to} underline="hover" onClick={(e) => e.stopPropagation()}>{d.agency || d.what || 'Open'}</Link> : (d.agency || '—')}{' '}
                            <Typography component="span" variant="caption" color="text.secondary">{d.code}</Typography>
                            {(d.customer || (type === 'report_missing' && d.what)) && (
                              <Typography variant="body2" color="text.secondary">{[type === 'report_missing' ? d.what : null, d.customer].filter(Boolean).join(' · ')}</Typography>
                            )}
                          </TableCell>
                          {rooms && (
                            <TableCell>
                              {[d.project, d.room].filter(Boolean).join(' · ') || '—'}
                              {roomFacts(d) && <Typography variant="body2" color="text.secondary">{roomFacts(d)}</Typography>}
                            </TableCell>
                          )}
                          <TableCell>
                            {d.reportState && <Box sx={{ mb: d.detail ? 0.5 : 0 }}><ReportMark reportState={d.reportState} /></Box>}
                            {(d.detail || !d.reportState) && <WrittenReport text={d.detail} query={search.query} empty="—" />}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </Box>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

// ─── Admin / team table ───────────────────────────────────────────────────────

const sellerFields = (r: TeamKpiRow) => [r.employee?.name, r.employee?.code, r.employee?.position];

function TeamKpiTable({
  rows,
  searching,
  canSetTarget,
  onSetTarget,
}: {
  /** The rows on screen: the search above the table has been applied. */
  rows: TeamKpiRow[];
  searching: boolean;
  canSetTarget?: boolean;
  onSetTarget?: (r: TeamKpiRow) => void;
}) {
  // The rows already carry `employeeId`, so the photo is a lookup rather than a change to the KPI
  // payload. The hook shares one request across every table on the page and falls back to initials.
  const photos = useStaffPhotos();
  const { t } = useT();
  const isMobile = useMediaQuery('(max-width:600px)');
  // Drill-down modal (click a number → view the actual records); a step of the history, as above
  const [drill, setDrill] = usePageState<Drill | null>('kpiTeam.drill', null, { step: true });
  const openDrill = (r: TeamKpiRow, type: string, label: string) =>
    setDrill({ employeeId: r.employeeId, name: r.employee?.name ?? '', period: r.period, type, label });
  const numCell = (r: TeamKpiRow, val: number, type: string, label: string, alert = false, text?: string) => (
    <CellNumber n={val} label={`${label}: ${r.employee?.name ?? ''}`} onClick={() => openDrill(r, type, label)}>
      <Box component="span" sx={{ color: val ? (alert ? 'error.main' : undefined) : 'text.disabled' }}>{text ?? val.toLocaleString('en-US')}</Box>
    </CellNumber>
  );
  const none = searching
    ? <EmptyState title="No matching sellers" message="Try a different name, or clear the search." />
    : <EmptyState title="No seller KPIs yet" message="Seller results for this month will show here." />;

  return (
    <>
    {isMobile ? (
      <Stack spacing={1}>
        {rows.map((r, idx) => (
          <Paper key={r.employeeId ?? idx} variant="outlined" sx={{ p: 1.5 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
              <Stack direction="row" alignItems="center" gap={0.5} sx={{ minWidth: 0 }}>
                <RowNoText n={idx + 1} />
                <PersonChip name={r.employee?.name} sub={r.employee?.code}
                  photoUrl={photos.byEmployee[r.employeeId]} size={32} bold />
              </Stack>
              {canSetTarget && <Button size="small" onClick={() => onSetTarget?.(r)}>Set target</Button>}
            </Stack>
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr auto', columnGap: 1, rowGap: 0.25, mt: 1, alignItems: 'center' }}>
              <Typography variant="body2" color="text.secondary">{t('kpi.visited')}</Typography>
              <Stack direction="row" gap={0.75} alignItems="center" justifyContent="flex-end">
                {numCell(r, r.visitActual, 'visit', t('kpi.visited'), false, `${r.visitActual}/${r.visitTarget}`)}
                <Chip size="small" label={`${r.visitRate}%`} color={progressColor(r.visitRate)} />
              </Stack>
              <Typography variant="body2" color="text.secondary">{t('kpi.newAgencyLabel')}</Typography>
              <Stack direction="row" gap={0.75} alignItems="center" justifyContent="flex-end">
                {numCell(r, r.newAgencyActual, 'newAgency', t('kpi.newAgencyLabel'), false, `${r.newAgencyActual}/${r.newAgencyTarget}`)}
                <Chip size="small" label={`${r.newAgencyRate}%`} color={progressColor(r.newAgencyRate)} />
              </Stack>
              {KPI_FIGURES.map((f) => (
                <Fragment key={f.key}>
                  <Typography variant="body2" color="text.secondary">{f.label}</Typography>
                  <Box sx={{ textAlign: 'right' }}>{numCell(r, r[f.key] ?? 0, f.type, f.label, f.alert)}</Box>
                </Fragment>
              ))}
              <Typography variant="body2" color="text.secondary">{t('kpi.sales')}</Typography>
              <Box sx={{ textAlign: 'right' }}>{numCell(r, r.soldCount ?? 0, 'sales', t('kpi.sales'), false, `${formatMoney(moneyOf(r.salesActual))}${r.soldCount ? ` (${r.soldCount})` : ''}`)}</Box>
            </Box>
          </Paper>
        ))}
        {rows.length === 0 && none}
      </Stack>
    ) : (
    <Paper id="kpi-table" variant="outlined" sx={{ overflowX: 'auto' }}>
      <Table size="small">
        <TableHead>
          <TableRow sx={{ '& th': { fontWeight: 700, verticalAlign: 'bottom', lineHeight: 1.25 } }}>
            <RowNoHead />
            <TableCell>{t('c.seller')}</TableCell>
            <TableCell align="center">{t('kpi.visited')}</TableCell>
            <TableCell align="center">{t('kpi.newAgencyLabel')}</TableCell>
            {KPI_FIGURES.map((f) => (
              <TableCell key={f.key} align="center"><Tooltip title={f.hint}><span>{f.label}</span></Tooltip></TableCell>
            ))}
            <TableCell align="right">{t('kpi.sales')}</TableCell>
            {canSetTarget && <TableCell align="center">Target</TableCell>}
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((r, idx) => (
            <TableRow key={r.employeeId ?? idx}>
              <RowNoCell n={idx + 1} />
              <TableCell>
                <PersonChip name={r.employee?.name} sub={r.employee?.code}
                  photoUrl={photos.byEmployee[r.employeeId]} bold />
              </TableCell>
              <TableCell align="center">
                <Stack spacing={0.25} alignItems="center">
                  {numCell(r, r.visitActual, 'visit', t('kpi.visited'), false, `${r.visitActual}/${r.visitTarget}`)}
                  <Chip size="small" label={`${r.visitRate}%`} color={progressColor(r.visitRate)} />
                </Stack>
              </TableCell>
              <TableCell align="center">
                <Stack spacing={0.25} alignItems="center">
                  {numCell(r, r.newAgencyActual, 'newAgency', t('kpi.newAgencyLabel'), false, `${r.newAgencyActual}/${r.newAgencyTarget}`)}
                  <Chip size="small" label={`${r.newAgencyRate}%`} color={progressColor(r.newAgencyRate)} />
                </Stack>
              </TableCell>
              {KPI_FIGURES.map((f) => <TableCell key={f.key} align="center">{numCell(r, r[f.key] ?? 0, f.type, f.label, f.alert)}</TableCell>)}
              <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                {numCell(r, r.soldCount ?? 0, 'sales', t('kpi.sales'), false, formatMoney(moneyOf(r.salesActual)))}
                {!!r.soldCount && <Typography variant="caption" color="text.secondary" display="block">{r.soldCount} {r.soldCount === 1 ? 'room' : 'rooms'}</Typography>}
              </TableCell>
              {canSetTarget && (
                <TableCell align="center">
                  <Button size="small" onClick={() => onSetTarget?.(r)}>Set</Button>
                </TableCell>
              )}
            </TableRow>
          ))}
          {rows.length === 0 && <TableRow><TableCell colSpan={KPI_FIGURES.length + (canSetTarget ? 6 : 5)} sx={{ p: 0 }}>{none}</TableCell></TableRow>}
        </TableBody>
      </Table>
    </Paper>
    )}
    {drill && <SellerRecordsDialog drill={drill} onClose={() => setDrill(null)} />}
    </>
  );
}

// ─── Org summary cards ────────────────────────────────────────────────────────

function OrgSummarySection({ org, prevOrg, comparedLabel }: {
  org: OrgKpi;
  /** The same org figures for the compared period, or null when no comparison is on. */
  prevOrg?: OrgKpi | null;
  comparedLabel?: string;
}) {
  const { t } = useT();
  const totalSalesNum =
    typeof org.totalSales === 'string' ? parseFloat(org.totalSales) : org.totalSales;

  return (
    <Box>
      <Typography variant="subtitle1" fontWeight={600} mb={1}>
        {t('kpi.orgSummaryTitle')}
      </Typography>
      <Grid container spacing={2}>
        <Grid item xs={12} sm={6} md={4}>
          <MetricCard
            label={t('kpi.completion')}
            actual={org.completedVisits}
            target={org.totalVisits}
            pct={org.completionRate}
            compare={prevOrg ? { now: org.completedVisits, before: prevOrg.completedVisits, good: 'up', label: comparedLabel ?? '' } : undefined}
          />
        </Grid>
        <Grid item xs={12} sm={6} md={4}>
          <MetricCard
            label={t('kpi.activeAgenciesLabel')}
            actual={org.activeAgencies}
            target={org.totalAgencies}
            pct={org.coverageRate}
            compare={prevOrg ? { now: org.activeAgencies, before: prevOrg.activeAgencies, good: 'up', label: comparedLabel ?? '' } : undefined}
          />
        </Grid>
        <Grid item xs={12} sm={6} md={4}>
          <MetricCard
            label={t('kpi.sales')}
            actual={formatMoney(isNaN(totalSalesNum) ? 0 : totalSalesNum)}
            suffix={org.soldUnits ? ` · ${org.soldUnits} ${org.soldUnits === 1 ? 'room' : 'rooms'}` : ''}
            compare={prevOrg ? {
              now: isNaN(totalSalesNum) ? null : totalSalesNum,
              before: (() => { const v = typeof prevOrg.totalSales === 'string' ? parseFloat(prevOrg.totalSales) : prevOrg.totalSales; return isNaN(v as number) ? null : v; })(),
              good: 'up',
              label: comparedLabel ?? '',
            } : undefined}
          />
        </Grid>
      </Grid>
    </Box>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function KpiPage() {
  const { t } = useT();
  const { user } = useAuth();
  // The ring reads its colours from the palette, so it follows light/dark with everything else
  // instead of carrying its own hex values.
  const theme = useMuiTheme();
  const pdfRef = useRef<HTMLDivElement>(null);

  const periods = buildPeriods();
  const [period, setPeriod] = usePageState<string>('kpi.period', periods[0]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sellers = useTextFilter<TeamKpiRow>(sellerFields, '', 'kpi.sellerQ');
  /**
   * Compare this month against an earlier one (owner, 2026-10-06).
   *
   * This report is addressed by a yyyy-mm period rather than a date range, so the earlier period is
   * a month shift, not a range shift: the previous month is -1 and the same month last year is -12.
   * The earlier figures come from the same /kpi/org endpoint with that period.
   */
  const [compare, setCompare] = usePageState<CompareMode | ''>('kpi.compare', '');
  const [prevOrg, setPrevOrg] = useState<OrgKpi | null>(null);

  // Data states
  const [myKpi, setMyKpi] = useState<EmployeeKpi | null>(null);
  const [teamKpi, setTeamKpi] = useState<TeamKpiRow[]>([]);
  const [orgKpi, setOrgKpi] = useState<OrgKpi | null>(null);

  const teamShown = sellers.filter(teamKpi);

  const activeRole = user?.activeRole;
  const canSetTarget = can(user, ADMIN_OR_CLOSER_ROLES);
  const [targetFor, setTargetFor] = useState<TeamKpiRow | null>(null);
  const employeeId = user?.employee?.id ?? '';

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    setMyKpi(null);
    setTeamKpi([]);
    setOrgKpi(null);
    setPrevOrg(null);
    try {
      if (activeRole === 'sales') {
        const res = await api.get('/kpi/me', { params: { period } });
        setMyKpi(res.data);
      } else if (activeRole === 'closer') {
        const [closerRes, orgRes] = await Promise.all([
          api.get(`/kpi/closer/${employeeId}`, { params: { period } }),
          api.get('/kpi/org', { params: { period } }),
        ]);
        setMyKpi(closerRes.data);
        setOrgKpi(orgRes.data);
      } else {
        // admin / super_admin: load org + full team
        const [orgRes, teamRes] = await Promise.all([
          api.get('/kpi/org', { params: { period } }),
          api.get('/kpi/team', { params: { period } }),
        ]);
        setOrgKpi(orgRes.data);
        setTeamKpi(Array.isArray(teamRes.data) ? teamRes.data : []);
      }
      // A failed comparison leaves the report intact and shows no deltas, rather than failing the
      // whole screen over a secondary figure.
      if (compare) {
        const earlier = shiftPeriod(period, compare === 'yearAgo' ? -12 : -1);
        const res = await api.get('/kpi/org', { params: { period: earlier } }).catch(() => null);
        setPrevOrg(res?.data ?? null);
      } else {
        setPrevOrg(null);
      }
    } catch (e: unknown) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [period, activeRole, employeeId, compare]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  return (
    <Box ref={pdfRef}>
      {/* Header */}
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
        <Typography variant="h5" fontWeight={700}>
          {t('page.kpi')}
        </Typography>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
          <FormControl size="small" sx={{ minWidth: 140 }}>
            <InputLabel>{t('kpi.monthLabel')}</InputLabel>
            <Select
              value={period}
              label={t('kpi.monthLabel')}
              onChange={(e) => setPeriod(e.target.value)}
            >
              {periods.map((p) => (
                <MenuItem key={p} value={p}>
                  {periodLabel(p)}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          <FormControl size="small" sx={{ minWidth: 185 }}>
            <InputLabel>Compare with</InputLabel>
            <Select value={compare} label="Compare with"
              onChange={(e) => setCompare(e.target.value as CompareMode | '')}>
              <MenuItem value="">No comparison</MenuItem>
              <MenuItem value="previous">Previous month</MenuItem>
              <MenuItem value="yearAgo">Same month last year</MenuItem>
            </Select>
          </FormControl>
          <Button
            size="small"
            variant="outlined"
            startIcon={<RefreshIcon />}
            onClick={loadData}
            disabled={loading}
          >
            {t('kpi.refresh')}
          </Button>
          <PdfExportButton targetRef={pdfRef} filename={`kpi-${period}.pdf`} />
        </Stack>
      </Stack>

      {/* The three figures every report carries. This report is addressed by a yyyy-mm period, so
          the strip is given that whole month — the first to the last day, computed rather than
          assumed to be 30, or February would lose two days of customers. */}
      <PeriodSnapshot from={`${period}-01`} to={lastDayOf(period)} />

      {/* Loading */}
      {loading && <CardSkeleton count={3} height={130} />}

      {/* Error */}
      {error && !loading && <LoadError what="KPI data" error={error} onRetry={loadData} />}

      {/* Sales view: 4 personal KPI metric cards */}
      {activeRole === 'sales' && myKpi && !loading && (
        <SalesKpiView kpi={myKpi} />
      )}

      {/* Closer view: closer team summary + org overview */}
      {activeRole === 'closer' && !loading && (
        <Stack spacing={3}>
          {myKpi && (
            <Box>
              <Typography variant="subtitle1" fontWeight={600} mb={1}>
                {t('kpi.teamSummaryTitle')}
              </Typography>
              <Grid container spacing={2}>
                <Grid item xs={12} sm={4}>
                  <Card variant="outlined">
                    <CardContent>
                      <Typography variant="caption" color="text.secondary">
                        {t('kpi.completion')}
                      </Typography>
                      {/*
                        A ring rather than a bar — the same number and the same cap at 100%, in the
                        shape the reference uses for progress against a target. The figure sits in
                        the middle of it, which is the point: the number and the proportion are one
                        object instead of two things to read in sequence.
                      */}
                      <Box sx={{ display: 'flex', justifyContent: 'center', mt: 0.5 }}>
                        <Donut
                          value={Math.min(myKpi.completionRate ?? 0, 100)}
                          max={100}
                          size={132}
                          thickness={13}
                          color={theme.palette[progressColor(myKpi.completionRate ?? 0)].main}
                          track={theme.palette.action.disabledBackground}
                        >
                          <Typography variant="h5" fontWeight={700}>
                            <CountUp value={myKpi.completionRate ?? 0} format={(n) => `${Math.round(n)}%`} />
                          </Typography>
                        </Donut>
                      </Box>
                    </CardContent>
                  </Card>
                </Grid>
                <Grid item xs={12} sm={4}>
                  <Card variant="outlined">
                    <CardContent>
                      <Typography variant="caption" color="text.secondary">
                        {t('kpi.newAgencyLabel')}
                      </Typography>
                      <Typography variant="h5" fontWeight={700}>
                        <CountUp value={myKpi.newAgencies ?? 0} format={kpiInt} index={1} />
                      </Typography>
                    </CardContent>
                  </Card>
                </Grid>
                <Grid item xs={12} sm={4}>
                  <Card variant="outlined">
                    <CardContent>
                      <Typography variant="caption" color="text.secondary">
                        {t('kpi.teamSize')}
                      </Typography>
                      <Typography variant="h5" fontWeight={700}>
                        <CountUp value={myKpi.teamSize ?? 0} format={kpiInt} index={2} />
                      </Typography>
                    </CardContent>
                  </Card>
                </Grid>
              </Grid>
            </Box>
          )}
          {orgKpi && (
            <>
              <Divider />
              <OrgSummarySection org={orgKpi} prevOrg={prevOrg} comparedLabel={periodLabel(shiftPeriod(period, compare === 'yearAgo' ? -12 : -1))} />
            </>
          )}
        </Stack>
      )}

      {/* Admin / super_admin view: org summary + full team table */}
      {can(user, ADMIN_ROLES) && !loading && (
        <Stack spacing={3}>
          {orgKpi && <OrgSummarySection org={orgKpi} prevOrg={prevOrg} comparedLabel={periodLabel(shiftPeriod(period, compare === 'yearAgo' ? -12 : -1))} />}

          {teamKpi.length > 0 && (
            <>
              <Divider />
              <Box>
                <Typography variant="subtitle1" fontWeight={600} mb={2}>
                  {t('kpi.individualTitle')}
                </Typography>

                <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                  What each seller did in {periodLabel(period)}, from their reports, the phone log, the office visits, the deal board, Booking and Mango. Press a number to open its records.
                </Typography>
                <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} gap={1} mb={2}>
                  <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
                    <SearchField value={sellers.query} onChange={sellers.setQuery} placeholder="Search seller name or code" />
                    {sellers.active && <Typography variant="body2" color="text.secondary" role="status">{teamShown.length} of {teamKpi.length}</Typography>}
                  </Stack>
                  <ExportOnly><Stack direction="row" spacing={1}>
                    <Button
                      size="small"
                      variant="outlined"
                      onClick={() => exportCsv(
                        ['Name', 'Code', 'Period', 'Visits', 'Visit target', 'Visit %', 'New agencies', 'New agency target', ...KPI_FIGURES.map((f) => f.label), 'Rooms sold', 'Sales (THB)'],
                        teamShown.map((r) => [
                          r.employee?.name ?? '', r.employee?.code ?? '', r.period, r.visitActual, r.visitTarget, r.visitRate, r.newAgencyActual, r.newAgencyTarget,
                          ...KPI_FIGURES.map((f) => r[f.key] ?? 0), r.soldCount ?? 0, moneyOf(r.salesActual),
                        ]),
                        `kpi-team-${period}.csv`,
                      )}
                    >
                      Export CSV
                    </Button>
                    <Button
                      size="small"
                      variant="contained"
                      startIcon={<DownloadIcon />}
                      onClick={() => openKpiReport({ rows: teamShown, subtitle: `Period: ${periodLabel(period)}` })}
                    >
                      Export PDF (landscape)
                    </Button>
                  </Stack></ExportOnly>
                </Stack>

                <TeamKpiTable
                  rows={teamShown}
                  searching={sellers.active}
                  canSetTarget={canSetTarget}
                  onSetTarget={(r) => setTargetFor(r)}
                />
              </Box>
            </>
          )}
        </Stack>
      )}

      {/* Empty state */}
      {!loading && !error && !myKpi && teamKpi.length === 0 && !orgKpi && (
        <EmptyState title="No KPI data for this month" message="Pick another month, or set KPI targets for your team to start tracking." />
      )}

      {targetFor && (
        <SetTargetDialog row={targetFor} everyone={teamKpi} period={period}
          onClose={() => setTargetFor(null)}
          onSaved={() => { setTargetFor(null); loadData(); }} />
      )}
    </Box>
  );
}

/** ตั้งเป้า KPI ให้ seller — visit / new agency / follow-up / ยอดขาย */
/** The target topics the KPI form had no box for until 2026-12-27; the Manager Report counts them (Set targets there too). */
const TOPIC_KEYS = ['visitedUsTarget', 'customerTarget', 'callTarget'] as const;
type TopicKey = (typeof TOPIC_KEYS)[number];
const TOPIC_LABELS: Record<TopicKey, string> = { visitedUsTarget: 'Agency visits us target', customerTarget: 'Bring customer target', callTarget: 'Call target' };

/**
 * Set a target for one salesperson, or for several at once (owner, 2026-10-02 — management asked to
 * "assign it to one or several sellers"). The server has taken several since the KPI module was
 * built; nothing on screen reached it, so it could only ever be done one person at a time.
 *
 * `row` = the one person whose Set button was clicked. `everyone` = the rows on screen, which the
 * dialog offers as a multi-select once you switch it to several.
 */
function SetTargetDialog({ row, everyone, period, onClose, onSaved }: {
  row: TeamKpiRow; everyone: TeamKpiRow[]; period: string; onClose: () => void; onSaved: () => void;
}) {
  const [f, setF] = useState({
    visitTarget: row.visitTarget ?? 0,
    newAgencyTarget: row.newAgencyTarget ?? 0,
    followupTarget: (row as any).followupTarget ?? 0,
    salesTarget: (row as any).salesTarget ?? 0,
  });
  // The other target topics of the Manager Report (owner, 2026-12-27: agency visits office, agency visits us,
  // bring customer, sale, call). Empty means no target: a box left empty is not sent, so setting several
  // salespeople at once keeps the numbers each already has; emptying one person's box clears theirs.
  const had = { callTarget: (row as any).callTarget ?? null, visitedUsTarget: (row as any).visitedUsTarget ?? null, customerTarget: (row as any).customerTarget ?? null } as Record<TopicKey, number | null>;
  const [topics, setTopics] = useState<Record<TopicKey, string>>(() => ({
    callTarget: had.callTarget === null ? '' : String(had.callTarget),
    visitedUsTarget: had.visitedUsTarget === null ? '' : String(had.visitedUsTarget),
    customerTarget: had.customerTarget === null ? '' : String(had.customerTarget),
  }));
  const [many, setMany] = useState(false);
  const [ids, setIds] = useState<string[]>([row.employeeId].filter(Boolean) as string[]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const upd = (k: string, v: string) => setF((p) => ({ ...p, [k]: Number(v) }));

  const people = everyone.filter((r) => r.employeeId);
  const nameOf = (id: string) => people.find((r) => r.employeeId === id)?.employee?.name ?? id;

  const LABELS: Record<string, string> = { visitTarget: 'Visit target', newAgencyTarget: 'New agency target', followupTarget: 'Follow-up target', salesTarget: 'Sales target', ...TOPIC_LABELS };
  const save = async () => {
    const bad = Object.entries(f).find(([, v]) => !Number.isFinite(v) || v < 0);
    if (bad) { setErr(`${LABELS[bad[0]] ?? bad[0]} must be 0 or more.`); return; }
    const extra: Partial<Record<TopicKey, number | null>> = {};
    for (const k of TOPIC_KEYS) {
      const t = topics[k].trim();
      if (t === '') { if (!many && had[k] !== null) extra[k] = null; continue; }
      const n = Number(t);
      if (!Number.isFinite(n) || n < 0) { setErr(`${LABELS[k]} must be 0 or more.`); return; }
      extra[k] = Math.round(n);
    }
    if (many && !ids.length) { setErr('Choose at least one salesperson.'); return; }
    setBusy(true); setErr('');
    try {
      if (many) {
        // One call sets the same four figures for everyone chosen; the server reports how many it wrote.
        const { data } = await api.post<{ updated: number }>('/kpi/target-bulk', { employeeIds: ids, ...f, ...extra }, { params: { period } });
        toast.success(`Target set for ${data?.updated ?? ids.length} salespeople`);
      } else {
        await api.post(`/kpi/target/${row.employeeId}`, { ...f, ...extra }, { params: { period } });
      }
      onSaved();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{many ? 'Set KPI Target — several salespeople' : `Set KPI Target — ${row.employee?.name}`}</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
        <Typography variant="caption" color="text.secondary" display="block" mb={1.5}>Period: {periodLabel(period)}</Typography>
        <Stack spacing={2}>
          <FormControlLabel
            control={<Switch size="small" checked={many} onChange={(e) => {
              setMany(e.target.checked);
              if (e.target.checked && !ids.length && row.employeeId) setIds([row.employeeId]);
            }} />}
            label={<Typography variant="body2">Set the same target for several salespeople</Typography>}
          />
          {many && (
            <TextField
              select size="small" fullWidth label="Salespeople"
              SelectProps={{
                multiple: true,
                value: ids,
                onChange: (e) => setIds(typeof e.target.value === 'string' ? e.target.value.split(',') : (e.target.value as string[])),
                renderValue: (sel) => `${(sel as string[]).length} chosen`,
              }}
              helperText={ids.length ? ids.map(nameOf).join(', ') : 'Nobody chosen yet'}
            >
              {people.map((r) => (
                <MenuItem key={r.employeeId!} value={r.employeeId!}>{r.employee?.name ?? r.employeeId}</MenuItem>
              ))}
            </TextField>
          )}
          <TextField size="small" fullWidth type="number" label="Visit target" value={f.visitTarget} inputProps={{ min: 0 }} onChange={(e) => upd('visitTarget', e.target.value)} />
          <TextField size="small" fullWidth type="number" label="New agency target" value={f.newAgencyTarget} inputProps={{ min: 0 }} onChange={(e) => upd('newAgencyTarget', e.target.value)} />
          <TextField size="small" fullWidth type="number" label="Follow-up target" value={f.followupTarget} inputProps={{ min: 0 }} onChange={(e) => upd('followupTarget', e.target.value)} />
          <TextField size="small" fullWidth type="number" label="Sales target (THB)" value={f.salesTarget} inputProps={{ min: 0 }} onChange={(e) => upd('salesTarget', e.target.value)} />
          {TOPIC_KEYS.map((k) => (
            <TextField key={k} size="small" fullWidth type="number" label={LABELS[k]} value={topics[k]} inputProps={{ min: 0 }} placeholder="No target"
              onChange={(e) => setTopics((p) => ({ ...p, [k]: e.target.value }))}
              helperText={many ? 'Leave empty to keep what each one has' : undefined} />
          ))}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy}>
          {many ? `Save for ${ids.length || 0}` : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
