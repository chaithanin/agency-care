import { useCallback, useEffect, useRef, useState, useMemo } from 'react';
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
} from '@mui/material';
import MonthCalendar from '../components/MonthCalendar';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import ViewListIcon from '@mui/icons-material/ViewList';
import RefreshIcon from '@mui/icons-material/Refresh';
import DownloadIcon from '@mui/icons-material/Download';
import { openKpiReport } from '../utils/saleReports';
import { api, errMsg } from '../api/client';
import { PdfExportButton } from '../utils/pdf';
import { businessMonth, businessToday, monthRange } from '../utils/today';
import { useT } from '../i18n';
import { useAuth } from '../auth/AuthContext';
import { ddmmyy } from '../utils/exportName';
import EmptyState from '../components/EmptyState';
import PersonChip from '../components/PersonChip';
import StaffName from '../components/StaffName';
import DeltaChip from '../components/DeltaChip';
import { shiftPeriod, type CompareMode } from '../utils/comparePeriod';
import { useStaffPhotos } from '../hooks/useStaffPhotos';
import LoadError from '../components/LoadError';
import SearchField, { NoMatchRow, useTextFilter } from '../components/SearchField';
import WrittenReport from '../components/WrittenReport';
import PeriodSnapshot from '../components/PeriodSnapshot';
import { CardSkeleton, TableSkeleton } from '../components/Skeletons';
import { formatDate, formatMoney } from '../utils/format';
import { toast } from '../components/toast';
import { ADMIN_OR_CLOSER_ROLES, ADMIN_ROLES, can } from '../auth/roleAccess';
import CountUp from '../components/ui/CountUp';
import { Donut } from '../components/ui/chartMotion';
import { useTheme as useMuiTheme } from '@mui/material/styles';
import DrillDown from '../components/DrillDown';

const kpiInt = (n: number) => Math.round(n).toLocaleString('en-US');

/** "Sep 2026" for a YYYY-MM period. */
const periodLabel = (p: string) => formatDate(`${p}-01T00:00:00`, { month: 'short', year: 'numeric' });

// ─── Period helpers ───────────────────────────────────────────────────────────

// The six months up to this one, on the business calendar. The old version took the device's month
// and read it back as UTC, which is the previous month for the first seven hours of a Thai day.
const buildPeriods = () =>
  Array.from({ length: 6 }, (_, i) => monthRange(businessToday(), -i).from.slice(0, 7));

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

interface EmployeeKpi {
  period: string;
  visitTarget: number;
  visitActual: number;
  newAgencyTarget: number;
  newAgencyActual: number;
  followupActual: number;
  salesActual: number | string;
  visitRate: number;
  newAgencyRate: number;
  overallRate: number;
  callCount?: number;
  orientationCount?: number;
  customerCount?: number;
  holdingCount?: number;
  followupCustomerCount?: number;
  // #reporting-R2 — additive metrics. `visitActual` ("Visited") is now physical-visit-only
  // (Call/Text carved out, legacy null preserved); these two are separate, additive figures.
  callTextActual?: number;        // done AND workflowTemplate='call_appointment'
  completedActivityActual?: number; // any done VisitPlan (umbrella)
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
}) {
  const color = pct !== undefined ? progressColor(pct) : undefined;
  return (
    <DrillDown to={to} label={to ? `Open ${label}` : undefined}>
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

function SalesKpiView({ kpi }: { kpi: EmployeeKpi }) {
  const { t } = useT();
  const salesNum =
    typeof kpi.salesActual === 'string'
      ? parseFloat(kpi.salesActual)
      : kpi.salesActual;

  return (
    <Stack spacing={2}>
      <Grid container spacing={2}>
        <Grid item xs={12} sm={6} md={3}>
          {/* #reporting-R2 — "Visited" is physical-visit-only (Call/Text excluded, legacy preserved). */}
          <MetricCard label={t('kpi.visited')} actual={kpi.visitActual} target={kpi.visitTarget} pct={kpi.visitRate} />
        </Grid>
        <Grid item xs={12} sm={6} md={3}>
          {/* #reporting-R2 — separate Call/Text metric (not merged into the Task-based Calls KPI). */}
          <MetricCard label="Call / Text" actual={kpi.callTextActual ?? 0} />
        </Grid>
        <Grid item xs={12} sm={6} md={3}>
          {/* #reporting-R2 — generic Completed Activities umbrella (any done VisitPlan). */}
          <MetricCard label="Completed Activities" actual={kpi.completedActivityActual ?? 0} />
        </Grid>
        <Grid item xs={12} sm={6} md={3}>
          <MetricCard label={t('c.agency')} actual={kpi.newAgencyActual} target={kpi.newAgencyTarget} pct={kpi.newAgencyRate} />
        </Grid>
        <Grid item xs={12} sm={6} md={3}>
          <MetricCard label={t('kpi.followup')} actual={kpi.followupActual} />
        </Grid>
        <Grid item xs={12} sm={6} md={3}>
          <MetricCard label={t('kpi.sales')} actual={formatMoney(isNaN(salesNum) ? 0 : salesNum)} />
        </Grid>
      </Grid>
      {/* Activity breakdown */}
      <Paper variant="outlined" sx={{ p: 1.5 }}>
        <Typography variant="caption" color="text.secondary" fontWeight={600} display="block" mb={1}>
          {t('kpi.activityBreakdown')}
        </Typography>
        <Grid container spacing={1}>
          {[
            { label: t('kpi.callCount'), value: kpi.callCount ?? 0 },
            { label: t('kpi.orientationCount'), value: kpi.orientationCount ?? 0 },
            { label: t('kpi.customerCount'), value: kpi.customerCount ?? 0 },
            { label: t('kpi.holdingCount'), value: kpi.holdingCount ?? 0 },
            { label: t('kpi.followupCustomer'), value: kpi.followupCustomerCount ?? 0 },
          ].map(({ label, value }) => (
            <Grid item xs={6} sm={4} md={2} key={label}>
              <Box sx={{ textAlign: 'center', p: 1, border: '1px solid', borderColor: 'divider', borderRadius: 1 }}>
                <Typography variant="h6" fontWeight={700}>{value}</Typography>
                <Typography variant="caption" color="text.secondary">{label}</Typography>
              </Box>
            </Grid>
          ))}
        </Grid>
      </Paper>
    </Stack>
  );
}

// ─── Admin / team table ───────────────────────────────────────────────────────

/** A record behind a KPI figure; `detail` is what the seller wrote, or the task's title. */
interface DrillRow { date: string; agency: string; code: string; detail: string; status: string }
const drillFields = (d: DrillRow) => [d.agency, d.code, d.detail, formatDate(d.date)];

function TeamKpiTable({
  rows,
  searchQ,
  dateRangeStart,
  dateRangeEnd,
  canSetTarget,
  onSetTarget,
}: {
  rows: TeamKpiRow[];
  searchQ: string;
  dateRangeStart?: string;
  dateRangeEnd?: string;
  canSetTarget?: boolean;
  onSetTarget?: (r: TeamKpiRow) => void;
}) {
  // The rows already carry `employeeId`, so the photo is a lookup rather than a change to the KPI
  // payload. The hook shares one request across every table on the page and falls back to initials.
  const photos = useStaffPhotos();
  const { t } = useT();
  const isMobile = useMediaQuery('(max-width:600px)');
  // Drill-down modal (click a number → view the actual records)
  const [drill, setDrill] = useState<{ name: string; label: string } | null>(null);
  const [drillRows, setDrillRows] = useState<DrillRow[]>([]);
  const drillSearch = useTextFilter<DrillRow>(drillFields);
  const drillShown = drillSearch.filter(drillRows);
  // Calendar view of the records behind a KPI figure (owner, stage 2).
  const [drillView, setDrillView] = useState<'list' | 'calendar'>('list');
  const [drillLoading, setDrillLoading] = useState(false);
  const [drillError, setDrillError] = useState('');
  const [drillArgs, setDrillArgs] = useState<{ r: TeamKpiRow; type: string; label: string } | null>(null);
  const openDrill = async (r: TeamKpiRow, type: string, label: string) => {
    if (!r.employeeId || !r.period) return;
    setDrill({ name: r.employee?.name ?? '', label }); setDrillRows([]); setDrillLoading(true); setDrillError(''); drillSearch.setQuery('');
    setDrillArgs({ r, type, label });
    try {
      const { data } = await api.get<DrillRow[]>(`/kpi/employee/${r.employeeId}/activities`, { params: { period: r.period, type } });
      setDrillRows(data ?? []);
    } catch (e) { setDrillRows([]); setDrillError(errMsg(e)); }
    setDrillLoading(false);
  };
  const hasFilters = !!(searchQ || dateRangeStart || dateRangeEnd);
  const numCell = (r: TeamKpiRow, val: number, type: string, label: string) => (
    <Typography variant="body2" onClick={() => val > 0 && openDrill(r, type, label)}
      sx={{ cursor: val > 0 ? 'pointer' : 'default', color: val > 0 ? 'primary.main' : 'text.disabled', fontWeight: val > 0 ? 700 : 400, textDecoration: val > 0 ? 'underline' : 'none' }}>
      {val}
    </Typography>
  );
  const filtered = useMemo(() => {
    let result = rows;

    // Filter by search query
    if (searchQ) {
      result = result.filter((r) =>
        (r.employee?.name ?? '').toLowerCase().includes(searchQ.toLowerCase()) ||
        (r.employee?.code ?? '').toLowerCase().includes(searchQ.toLowerCase())
      );
    }

    // Filter by date range (period)
    if (dateRangeStart || dateRangeEnd) {
      result = result.filter((r) => {
        const rPeriod = r.period;
        if (dateRangeStart && rPeriod < dateRangeStart) return false;
        if (dateRangeEnd && rPeriod > dateRangeEnd) return false;
        return true;
      });
    }

    return result;
  }, [rows, searchQ, dateRangeStart, dateRangeEnd]);

  return (
    <>
    {isMobile ? (
      <Stack spacing={1}>
        {filtered.map((r, idx) => {
          const visitColor = progressColor(r.visitRate);
          const agColor = progressColor(r.newAgencyRate);
          const salesNum = typeof r.salesActual === 'string' ? parseFloat(r.salesActual) : r.salesActual;
          return (
            <Paper key={r.employeeId ?? idx} variant="outlined" sx={{ p: 1.5 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                <PersonChip name={r.employee?.name} sub={r.employee?.code}
                  photoUrl={photos.byEmployee[r.employeeId]} size={32} bold />
                <Chip size="small" label={`${r.visitRate}%`} color={visitColor} />
              </Stack>
              <Stack spacing={0.5} mt={1}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Typography variant="caption" color="text.secondary">{t('kpi.visited')}:</Typography>
                  <Typography variant="caption" color="text.primary">{r.visitActual}/{r.visitTarget}</Typography>
                  <Chip size="small" label={`${r.visitRate}%`} color={visitColor} />
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Typography variant="caption" color="text.secondary">{t('c.agency')}:</Typography>
                  <Typography variant="caption" color="text.primary">{r.newAgencyActual}/{r.newAgencyTarget}</Typography>
                  <Chip size="small" label={`${r.newAgencyRate}%`} color={agColor} />
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Typography variant="caption" color="text.secondary">{t('kpi.callCount')}:</Typography>
                  {numCell(r, r.callCount ?? 0, 'call', t('kpi.callCount'))}
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Typography variant="caption" color="text.secondary">{t('kpi.orientationCount')}:</Typography>
                  {numCell(r, r.orientationCount ?? 0, 'orientation', t('kpi.orientationCount'))}
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Typography variant="caption" color="text.secondary">{t('kpi.customerCount')}:</Typography>
                  {numCell(r, r.customerCount ?? 0, 'customer', t('kpi.customerCount'))}
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Typography variant="caption" color="text.secondary">{t('kpi.holdingCount')}:</Typography>
                  {numCell(r, r.holdingCount ?? 0, 'followup_hold', t('kpi.holdingCount'))}
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Typography variant="caption" color="text.secondary">{t('kpi.followup')}:</Typography>
                  {numCell(r, r.followupActual, 'followup', t('kpi.followup'))}
                </Box>
                <Typography variant="caption" color="text.secondary">
                  {t('kpi.sales')}: <Typography component="span" variant="caption" color="text.primary" fontWeight={700}>{formatMoney(isNaN(salesNum) ? 0 : salesNum)}</Typography>
                </Typography>
              </Stack>
            </Paper>
          );
        })}
        {filtered.length === 0 && (
          hasFilters
            ? <EmptyState title="No matching sellers" message="Try a different name or month range, or clear the filters." />
            : <EmptyState title="No seller KPIs yet" message="Seller results for this month will show here." />
        )}
      </Stack>
    ) : (
    <Paper id="kpi-table" variant="outlined" sx={{ overflowX: 'auto' }}>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>{t('c.seller')}</TableCell>
            <TableCell align="center">{t('kpi.visited')}</TableCell>
            <TableCell align="center">{t('c.agency')}</TableCell>
            <TableCell align="center">{t('kpi.callCount')}</TableCell>
            <TableCell align="center">{t('kpi.orientationCount')}</TableCell>
            <TableCell align="center">{t('kpi.customerCount')}</TableCell>
            <TableCell align="center">{t('kpi.holdingCount')}</TableCell>
            <TableCell align="center">{t('kpi.followup')}</TableCell>
            <TableCell align="right">{t('kpi.sales')}</TableCell>
            {canSetTarget && <TableCell align="center">Target</TableCell>}
          </TableRow>
        </TableHead>
        <TableBody>
          {filtered.map((r, idx) => {
            const visitColor = progressColor(r.visitRate);
            const agColor = progressColor(r.newAgencyRate);
            const salesNum = typeof r.salesActual === 'string' ? parseFloat(r.salesActual) : r.salesActual;
            return (
              <TableRow key={r.employeeId ?? idx}>
                <TableCell>
                  <PersonChip name={r.employee?.name} sub={r.employee?.code}
                    photoUrl={photos.byEmployee[r.employeeId]} bold />
                </TableCell>
                <TableCell align="center">
                  <Stack spacing={0.25} alignItems="center">
                    <Typography variant="body2">{r.visitActual}/{r.visitTarget}</Typography>
                    <Chip size="small" label={`${r.visitRate}%`} color={visitColor} />
                  </Stack>
                </TableCell>
                <TableCell align="center">
                  <Stack spacing={0.25} alignItems="center">
                    <Typography variant="body2">{r.newAgencyActual}/{r.newAgencyTarget}</Typography>
                    <Chip size="small" label={`${r.newAgencyRate}%`} color={agColor} />
                  </Stack>
                </TableCell>
                <TableCell align="center">{numCell(r, r.callCount ?? 0, 'call', t('kpi.callCount'))}</TableCell>
                <TableCell align="center">{numCell(r, r.orientationCount ?? 0, 'orientation', t('kpi.orientationCount'))}</TableCell>
                <TableCell align="center">{numCell(r, r.customerCount ?? 0, 'customer', t('kpi.customerCount'))}</TableCell>
                <TableCell align="center">{numCell(r, r.holdingCount ?? 0, 'followup_hold', t('kpi.holdingCount'))}</TableCell>
                <TableCell align="center">{numCell(r, r.followupActual, 'followup', t('kpi.followup'))}</TableCell>
                <TableCell align="right">{formatMoney(isNaN(salesNum) ? 0 : salesNum)}</TableCell>
                {canSetTarget && (
                  <TableCell align="center">
                    <Button size="small" onClick={() => onSetTarget?.(r)}>Set</Button>
                  </TableCell>
                )}
              </TableRow>
            );
          })}
          {filtered.length === 0 && (
            <TableRow>
              <TableCell colSpan={canSetTarget ? 10 : 9} sx={{ p: 0 }}>
                {hasFilters
                  ? <EmptyState title="No matching sellers" message="Try a different name or month range, or clear the filters." />
                  : <EmptyState title="No seller KPIs yet" message="Seller results for this month will show here." />}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </Paper>
    )}

    <Dialog open={!!drill} onClose={() => setDrill(null)} maxWidth="md" fullWidth>
      <DialogTitle><StaffName name={drill?.name} employeeId={drillArgs?.r.employeeId} inline variant="inherit" /> — {drill?.label} ({drillRows.length})</DialogTitle>
      <DialogContent dividers>
        {drillError && !drillLoading ? (
          <LoadError what="these records" error={drillError} compact onRetry={() => drillArgs && openDrill(drillArgs.r, drillArgs.type, drillArgs.label)} />
        ) : !drillLoading && drillRows.length === 0 ? (
          <EmptyState title="No records" message="Nothing was logged for this figure in the selected month." />
        ) : (
          <>
            {/*
              Calendar view (owner, stage 2). A KPI itself is four numbers for a month, so there is
              nothing to lay out by day at that level — but the records BEHIND a figure each carry a
              date, and seeing them spread across the month is what "calendar view" is useful for
              here: whether the work was steady or all crammed into three days.
            */}
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
              <ToggleButtonGroup size="small" exclusive value={drillView} onChange={(_, v) => { if (v) setDrillView(v); }}>
                <ToggleButton value="list" aria-label="List view"><ViewListIcon fontSize="small" /></ToggleButton>
                <ToggleButton value="calendar" aria-label="Calendar view"><CalendarMonthIcon fontSize="small" /></ToggleButton>
              </ToggleButtonGroup>
              <Typography variant="caption" color="text.secondary">
                {drillView === 'calendar' ? 'The same records, by day' : drillSearch.active ? `${drillShown.length} of ${drillRows.length} records` : `${drillRows.length} records`}
              </Typography>
              <SearchField value={drillSearch.query} onChange={drillSearch.setQuery} placeholder="Search agency or report" width="min(240px, 100%)" />
            </Stack>

            {drillView === 'calendar' ? (
              <MonthCalendar
                // The figure belongs to one month, so the calendar opens on it rather than today.
                month={drillArgs?.r.period ?? businessMonth()}
                onMonthChange={() => undefined}
                items={drillShown.map((d, i) => ({
                  id: `${d.date}-${i}`,
                  date: d.date,
                  label: d.agency || d.code || 'Record',
                  sub: d.detail || null,
                  color: 'primary' as const,
                }))}
                dense
                emptyHint="Nothing was logged on any day of this month."
              />
            ) : (
              <Table size="small">
                <TableHead><TableRow><TableCell>Date</TableCell><TableCell>Agency</TableCell><TableCell>Details</TableCell></TableRow></TableHead>
                <TableBody>
                  {drillLoading && <TableSkeleton rows={5} cols={3} />}
                  {!drillLoading && drillRows.length > 0 && !drillShown.length && <NoMatchRow query={drillSearch.query} cols={3} what="record" onClear={() => drillSearch.setQuery('')} />}
                  {drillShown.map((d, i) => (
                    <TableRow key={i}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(d.date)}</TableCell>
                      <TableCell>{d.agency} <Typography component="span" variant="caption" color="text.secondary">{d.code}</Typography></TableCell>
                      <TableCell sx={{ width: '55%' }}><WrittenReport text={d.detail} query={drillSearch.query} empty="—" /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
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
  const [period, setPeriod] = useState<string>(periods[0]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sellerSearch, setSellerSearch] = useState('');
  /**
   * Compare this month against an earlier one (owner, 2026-10-06).
   *
   * This report is addressed by a yyyy-mm period rather than a date range, so the earlier period is
   * a month shift, not a range shift: the previous month is -1 and the same month last year is -12.
   * The earlier figures come from the same /kpi/org endpoint with that period.
   */
  const [compare, setCompare] = useState<CompareMode | ''>('');
  const [prevOrg, setPrevOrg] = useState<OrgKpi | null>(null);

  // Data states
  const [myKpi, setMyKpi] = useState<EmployeeKpi | null>(null);
  const [teamKpi, setTeamKpi] = useState<TeamKpiRow[]>([]);
  const [orgKpi, setOrgKpi] = useState<OrgKpi | null>(null);

  // Filter states
  const [dateRangeStart, setDateRangeStart] = useState<string>('');
  const [dateRangeEnd, setDateRangeEnd] = useState<string>('');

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

  // Reset filters when data changes
  useEffect(() => {
    setDateRangeStart('');
    setDateRangeEnd('');
  }, [period]);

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

                {/* Filter Section */}
                <Paper
                  variant="outlined"
                  sx={{
                    p: 2,
                    mb: 2,
                    backgroundColor: 'background.default',
                    borderRadius: 1,
                  }}
                >
                  <Stack spacing={2}>
                    <Typography variant="subtitle2" fontWeight={600}>
                      {t('c.filters')} / {t('c.search')}
                    </Typography>

                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="flex-end">
                      {/* Text search */}
                      <TextField
                        size="small"
                        label={t('c.searchSeller')}
                        placeholder="Name or code"
                        value={sellerSearch}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSellerSearch(e.target.value)}
                        sx={{ width: { xs: '100%', sm: 200 } }}
                      />

                      {/* Date range start */}
                      <TextField
                        size="small"
                        type="month"
                        label="From (YYYY-MM)"
                        value={dateRangeStart}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDateRangeStart(e.target.value)}
                        InputLabelProps={{ shrink: true }}
                        sx={{ width: { xs: '100%', sm: 160 } }}
                      />

                      {/* Date range end */}
                      <TextField
                        size="small"
                        type="month"
                        label="To (YYYY-MM)"
                        value={dateRangeEnd}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDateRangeEnd(e.target.value)}
                        InputLabelProps={{ shrink: true }}
                        sx={{ width: { xs: '100%', sm: 160 } }}
                      />

                      {/* Reset filters button */}
                      {(sellerSearch || dateRangeStart || dateRangeEnd) && (
                        <Button
                          size="small"
                          variant="text"
                          onClick={() => {
                            setSellerSearch('');
                            setDateRangeStart('');
                            setDateRangeEnd('');
                          }}
                        >
                          {t('c.clearFilters') || 'Clear Filters'}
                        </Button>
                      )}
                    </Stack>

                    {/* Result count */}
                    <Typography variant="caption" color="text.secondary">
                      Showing{' '}
                      {teamKpi
                        .filter((r) =>
                          (!sellerSearch ||
                            (r.employee?.name ?? '').toLowerCase().includes(sellerSearch.toLowerCase()) ||
                            (r.employee?.code ?? '').toLowerCase().includes(sellerSearch.toLowerCase())) &&
                          (!dateRangeStart || r.period >= dateRangeStart) &&
                          (!dateRangeEnd || r.period <= dateRangeEnd)
                        )
                        .length.toLocaleString()}{' '}
                      of {teamKpi.length.toLocaleString()} records
                    </Typography>
                  </Stack>
                </Paper>

                {/* Action buttons and table */}
                <Stack direction="row" justifyContent="flex-end" spacing={1} mb={2}>
                  <Button
                    size="small"
                    variant="outlined"
                    onClick={() => {
                      const headers = ['Name', 'Code', 'Period', 'Visits', 'Target', '%', 'Agency', 'Call', 'Orientation', 'Customer', 'Holding', 'Follow-up', 'Sales'];
                      const rows2 = teamKpi
                        .filter(
                          (r) =>
                            (!sellerSearch ||
                              (r.employee?.name ?? '').toLowerCase().includes(sellerSearch.toLowerCase()) ||
                              (r.employee?.code ?? '').toLowerCase().includes(sellerSearch.toLowerCase())) &&
                            (!dateRangeStart || r.period >= dateRangeStart) &&
                            (!dateRangeEnd || r.period <= dateRangeEnd)
                        )
                        .map((r) => [
                          r.employee?.name ?? '',
                          r.employee?.code ?? '',
                          r.period,
                          r.visitActual,
                          r.visitTarget,
                          r.visitRate,
                          r.newAgencyActual,
                          r.callCount ?? 0,
                          r.orientationCount ?? 0,
                          r.customerCount ?? 0,
                          r.holdingCount ?? 0,
                          r.followupActual,
                          r.salesActual,
                        ]);
                      const lines = [headers, ...rows2].map((row) =>
                        row
                          .map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`)
                          .join(',')
                      );
                      const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `kpi-team-${period}-${ddmmyy()}.csv`;
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                  >
                    Export CSV
                  </Button>
                  <Button
                    size="small"
                    variant="contained"
                    startIcon={<DownloadIcon />}
                    onClick={() => openKpiReport({ rows: teamKpi, subtitle: `Period: ${period}` })}
                  >
                    Export PDF (landscape)
                  </Button>
                </Stack>

                <TeamKpiTable
                  rows={teamKpi}
                  searchQ={sellerSearch}
                  dateRangeStart={dateRangeStart}
                  dateRangeEnd={dateRangeEnd}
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
  const [many, setMany] = useState(false);
  const [ids, setIds] = useState<string[]>([row.employeeId].filter(Boolean) as string[]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const upd = (k: string, v: string) => setF((p) => ({ ...p, [k]: Number(v) }));

  const people = everyone.filter((r) => r.employeeId);
  const nameOf = (id: string) => people.find((r) => r.employeeId === id)?.employee?.name ?? id;

  const LABELS: Record<string, string> = { visitTarget: 'Visit target', newAgencyTarget: 'New agency target', followupTarget: 'Follow-up target', salesTarget: 'Sales target' };
  const save = async () => {
    const bad = Object.entries(f).find(([, v]) => !Number.isFinite(v) || v < 0);
    if (bad) { setErr(`${LABELS[bad[0]] ?? bad[0]} must be 0 or more.`); return; }
    if (many && !ids.length) { setErr('Choose at least one salesperson.'); return; }
    setBusy(true); setErr('');
    try {
      if (many) {
        // One call sets the same four figures for everyone chosen; the server reports how many it wrote.
        const { data } = await api.post<{ updated: number }>('/kpi/target-bulk', { employeeIds: ids, ...f }, { params: { period } });
        toast.success(`Target set for ${data?.updated ?? ids.length} salespeople`);
      } else {
        await api.post(`/kpi/target/${row.employeeId}`, f, { params: { period } });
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
