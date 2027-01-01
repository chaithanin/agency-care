import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, Collapse, Dialog, DialogContent, DialogTitle, FormControlLabel, IconButton, LinearProgress, Link, MenuItem,
  Paper, Stack, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup,
  Tooltip, Typography, useTheme,
} from '@mui/material';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import StarsRoundedIcon from '@mui/icons-material/StarsRounded';
import StarIcon from '@mui/icons-material/Star';
import StarBorderIcon from '@mui/icons-material/StarBorder';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import CalculateRoundedIcon from '@mui/icons-material/CalculateRounded';
import TipsAndUpdatesRoundedIcon from '@mui/icons-material/TipsAndUpdatesRounded';
import FilterAltOffRoundedIcon from '@mui/icons-material/FilterAltOffRounded';
import { Bar, BarChart, CartesianGrid, Cell, Legend, ResponsiveContainer, Tooltip as ReTip, XAxis, YAxis } from 'recharts';
import { api, errMsg } from '../api/client';
import HubTabs from '../components/HubTabs';
import DateRangeFilter from '../components/DateRangeFilter';
import { presetRange } from '../components/dateRangePresets';
import { RowNoCell, RowNoHead } from '../components/RowNo';
import SearchField, { NoMatchRow } from '../components/SearchField';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { CardSkeleton } from '../components/Skeletons';
import TablePager from '../components/TablePager';
import StaffName, { StaffNames } from '../components/StaffName';
import DeltaChip from '../components/DeltaChip';
import { ExportPdfButton } from '../components/ExportPdfButton';
import { CellNumber, Empty, Fig, Grid, Section, num } from '../components/reportBlocks';
import { VISITS_TOTAL_NOTE } from '../utils/agencyCharts';
import { motionProps } from '../components/ui/chartMotion';
import { toast } from '../components/toast';
import { useRegisterExport } from '../context/ExportContext';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import { formatDate, formatMoney, formatMoneyShort } from '../utils/format';
import { businessToday } from '../utils/today';
import { CategoryBoxes, QuickSearches, ReportSearchBox } from '../components/AgencyReportFilters';
import ResponsiveFilters, { countActive } from '../components/ResponsiveFilters';
import { AgenciesDialog, RecordsDialog, type RecordsOf } from '../components/AgencyScoreRecords';
import { ChartKeys } from '../components/intelligence/IntelBlocks';
import AgencyActivityCharts from '../components/agency/AgencyActivityCharts';
import MovableBlocks from '../components/MovableBlocks';
import {
  CATEGORIES, NO_FILTER, categoryChoices, isFiltered, placesOf, quickCounts, readingOf, reportRows, totalsOf, type Category, type ReportFilter,
} from '../utils/agencyReportSearch';
import {
  CONTACT_WORDS, GRADES, MEASURE_LABELS, RANKING_BY, RECORD_LABELS, REPORT_TOP_BY, TAB_ORDER,
  agencyTypeLabel, daysAgo, filterRows, fmtNum, hasActivity, measureOf, periodFromSearch, periodParams, periodSearch, rangeIsValid, rankBy,
  scoreSheet, toggleYear,
  type ActivityPart, type ActivityTag, type Finding, type Grade, type Measure, type Overview, type PeriodChoice, type RecordKind,
  type ScoreRow, type SellerPerformance,
} from '../utils/agencyScores';
import NameTick from '../components/NameTick';
import { usePageScope } from '../components/pageBar/PageScope';

/**
 * Agencies → Scores (owner, 2026-12-10, screenshots 87-89): the Agency Report, the Score Ranking and
 * the Score List, management only ("its confidential").
 *
 * One answer for all three tabs, `GET /agency-scores/overview`, for the period in the address: all
 * years, one year, several years, or a From–To range. Its figures are the Master Agency figures (the
 * agency's page and the All Agencies list give the same numbers for the same period), and its score
 * is plain arithmetic on them - no AI - with each part shown beside the figure it came from, so a
 * manager can check it by hand (the score sheet writes the sum out).
 *
 * Every number opens the records behind it (`GET /agency-scores/records`), with who did each and
 * their face - the totals at the top too (2026-12-15); every agency opens its own page.
 *
 * It replaced a page that read `/agency-scores/report`, `/leaderboard` and the stored monthly scores
 * of the old calculate button, which counted visit plans only - so SALES, GROWTH and RISK were "—"
 * and nearly every agency was a C. Saving a month's scores for AI Health and AI Risk stays in AI
 * Center, with the same rule as this page.
 */

const GRADE_COLOR: Record<Grade, string> = { A: '#16A34A', B: '#2563EB', C: '#D97706', D: '#DC2626' };

const TAG_COLOR: Record<ActivityTag, 'primary' | 'info' | 'secondary' | 'default' | 'success' | 'warning'> = {
  visit: 'primary', call: 'info', message: 'secondary', plan: 'default', brought_customer: 'success', sold: 'warning', visited_us: 'info',
};

/** What a tab needs from the page: the answer, the rows (with any focus star just set), and the two dialogs. */
interface Ctx {
  data: Overview;
  rows: ScoreRow[];
  /** The page's period, for the charts under Top performers (they count it themselves). */
  period: PeriodChoice;
  periodText: string;
  openRecords: (row: ScoreRow, kind: RecordKind) => void;
  openSheet: (row: ScoreRow) => void;
  toggleFocus: (row: ScoreRow) => void;
  /** The period box and the totals, drawn by the tab: the Agency Report lets the reader move them. */
  periodBox: (handle?: ReactNode) => ReactNode;
  totalsBox: (handle?: ReactNode) => ReactNode;
}

const money = (n: number) => (n ? formatMoney(n) : '—');

export default function AgencyScorePage() {
  const [sp, setSp] = useSearchParams();
  const thisYear = Number(businessToday().slice(0, 4));
  const period = useMemo(() => periodFromSearch((k) => sp.get(k), thisYear), [sp, thisYear]);
  const valid = period.kind !== 'range' || rangeIsValid(period.from, period.to);
  const paramsKey = JSON.stringify(periodParams(period));

  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // The boxes opened on the page are steps of the history (owner, 2026-12-26: "if we click click and
  // then want to go back send us to the back page we been"): Back closes the top one, and Back from an
  // agency opened out of one finds it open again. The agencies' list and the score sheet keep only ids,
  // read against today's rows.
  const [records, setRecords] = usePageState<RecordsOf | null>('score.records', null, { step: true });
  const [agenciesOf, setAgenciesOf] = usePageState<{ title: string; ids: string[] } | null>('score.agencies', null, { step: true });
  const [sheetId, setSheetId, setSheetHere] = usePageState<string | null>('score.sheet', null, { step: true });
  /** Focus stars set on this page since the last load. */
  const [focus, setFocus] = useState<Record<string, boolean>>({});

  const load = useCallback(() => {
    if (!valid) { setLoading(false); return () => {}; }
    let alive = true;
    setLoading(true); setError('');
    api.get<Overview>('/agency-scores/overview', { params: JSON.parse(paramsKey) })
      .then((r) => { if (alive) { setData(r.data); setFocus({}); } })
      .catch((e) => { if (alive) setError(errMsg(e)); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [paramsKey, valid]);
  useEffect(() => load(), [load]);

  // A period is a filter: it replaces the address rather than adding a step to Back.
  const setPeriod = (p: PeriodChoice) => {
    setSheetHere(null);
    setSp(periodSearch(p, sp), { replace: true });
  };
  // the Dates of the phone bar are this report's period, as From – To (owner, 2026-12-30)
  usePageScope({
    dates: {
      value: period.kind === 'range' ? { from: period.from, to: period.to } : { from: '', to: '' },
      set: (d) => setPeriod({ kind: 'range', from: d.from, to: d.to }),
    },
  });

  const rows = useMemo(
    () => (data?.agencies ?? []).map((r) => (r.id in focus ? { ...r, isFocus: focus[r.id] } : r)),
    [data, focus],
  );

  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const sheetFor = sheetId ? byId.get(sheetId) ?? null : null;
  const agenciesShown = agenciesOf ? { title: agenciesOf.title, rows: agenciesOf.ids.map((id) => byId.get(id)).filter((r): r is ScoreRow => !!r) } : null;

  const toggleFocus = (r: ScoreRow) => {
    const next = !r.isFocus;
    setFocus((f) => ({ ...f, [r.id]: next }));
    api.patch(`/agencies/${r.id}/focus`, { isFocus: next })
      .then(() => toast.success(next ? `${r.name} added to the Focus List` : `${r.name} removed from the Focus List`))
      .catch((e) => { toast.error(errMsg(e)); setFocus((f) => ({ ...f, [r.id]: !next })); });
  };

  const periodText = data?.period?.label ?? (period.kind === 'all' ? 'All years' : '');

  const years = useMemo(() => {
    const offered = data?.years?.length ? data.years : [thisYear];
    const picked = period.kind === 'years' ? period.years : [];
    return [...new Set([...offered, ...picked])].sort((a, b) => a - b);
  }, [data, period, thisYear]);

  /**
   * The period box, with what it says about the period (owner, 2026-12-26: "Make this also movable":
   * on the Agency Report it is one of the parts the reader moves, so `handle` is its grip and menu).
   */
  const periodBox = (handle?: ReactNode) => (
    <>
      <Paper variant="outlined" sx={{ p: 1.5, mb: 2, borderRadius: 2 }}>
        <Stack direction="row" alignItems="flex-start" gap={0.5}>
          {handle}
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <PeriodPicker value={period} years={years} onChange={setPeriod} />
            {data && (
              <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
                Counted over <b>{periodText || 'All years'}</b>, as of {formatDate(data.asOf)}.{' '}
                {data.previousPeriod ? `Growth is compared with ${data.previousPeriod.label}.` : 'Growth is not measured for All years: there is no period before it.'}{' '}
                Targets for {fmtNum(data.periodMonths, 2)} month{data.periodMonths === 1 ? '' : 's'}: {data.periodTargets.visits} visits, {data.periodTargets.calls} calls or texts,
                {' '}{data.periodTargets.customers} customers, {data.periodTargets.units} unit{data.periodTargets.units === 1 ? '' : 's'}.
              </Typography>
            )}
          </Box>
        </Stack>
      </Paper>

      {!valid && <Alert severity="warning" sx={{ mb: 2 }}>Choose a From day on or before the To day.</Alert>}
      {error && <LoadError what="the agency scores" error={error} onRetry={() => load()} />}
      {!!data?.undatedWonLeftOut && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {num(data.undatedWonLeftOut)} won deal{data.undatedWonLeftOut === 1 ? ' has' : 's have'} no sale date, so {data.undatedWonLeftOut === 1 ? 'it is' : 'they are'} counted under All years only.
        </Alert>
      )}
      {loading && data && <LinearProgress sx={{ mb: 1 }} />}
    </>
  );
  const totalsBox = (handle?: ReactNode) => data && (
    <Totals data={data} rows={rows} handle={handle} periodText={periodText || 'All years'}
      onRecords={(kind, label) => setRecords({ row: null, kind, label })} onAgencies={(title, list) => setAgenciesOf({ title, ids: list.map((r) => r.id) })} />
  );

  const ctx: Ctx | null = data ? {
    data, rows, period, periodText: periodText || 'All years',
    openRecords: (row, kind) => setRecords({ row, kind }),
    openSheet: (row) => setSheetId(row.id),
    toggleFocus,
    periodBox,
    totalsBox,
  } : null;

  return (
    <Box p={{ xs: 1.5, md: 3 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1} mb={2}>
        <Box>
          <Stack direction="row" alignItems="center" gap={1}>
            <StarsRoundedIcon sx={{ color: 'warning.main' }} />
            <Typography variant="h5" fontWeight={700}>Agency Report &amp; Score</Typography>
          </Stack>
          <Typography variant="body2" color="text.secondary">
            For management only. Every figure is counted for the period below, and every score is plain arithmetic on the figures beside it - no AI.
          </Typography>
          <Link component={RouterLink} to="/management-dashboard" underline="hover" variant="body2" fontWeight={600}>Open Management Dashboard</Link>
        </Box>
        <Tooltip title="Refresh">
          <span><IconButton onClick={() => load()} aria-label="Refresh" disabled={loading}><RefreshRoundedIcon /></IconButton></span>
        </Tooltip>
      </Stack>

      {/*
        The tabs come first, then each tab draws the period box and the totals: the Agency Report lets
        the reader move them among its parts (owner, 2026-12-26), the other two keep them on top.
      */}
      {!ctx ? (
        <>
          {periodBox()}
          {loading && <CardSkeleton count={4} height={90} />}
        </>
      ) : ctx.data.agencies.length === 0 ? (
        <>
          {periodBox()}
          {totalsBox()}
          <EmptyState title="No agencies to score" message="The report fills in as agencies are added and visits, calls, customers and sales are recorded with them." />
        </>
      ) : (
        <HubTabs
          param="scoreView"
          tabs={[
            { key: 'report', label: 'Agency Report', render: () => <ReportTab ctx={ctx} /> },
            { key: 'ranking', label: 'Score Ranking', render: () => <>{periodBox()}{totalsBox()}<RankingTab ctx={ctx} /></> },
            { key: 'list', label: 'Score List', render: () => <>{periodBox()}{totalsBox()}<ListTab ctx={ctx} /></> },
          ]}
        />
      )}

      {data && (
        <AgenciesDialog open={agenciesShown} tagLabels={data.tagLabels} periodText={periodText || 'All years'} onClose={() => setAgenciesOf(null)}
          onRecords={(row, kind) => setRecords({ row, kind })} />
      )}
      <RecordsDialog open={records} params={periodParams(period)} periodText={periodText || 'All years'} onClose={() => setRecords(null)} />
      {data && sheetFor && (
        <ScoreSheetDialog row={sheetFor} data={data} periodText={periodText || 'All years'} onClose={() => setSheetId(null)}
          onRecords={(kind) => { setRecords({ row: sheetFor, kind }); }} />
      )}
    </Box>
  );
}

// ── The period ──────────────────────────────────────────────────────────────

function PeriodPicker({ value, years, onChange }: { value: PeriodChoice; years: number[]; onChange: (p: PeriodChoice) => void }) {
  const latest = years[years.length - 1];
  const pickKind = (kind: PeriodChoice['kind']) => {
    if (kind === value.kind) return;
    if (kind === 'all') onChange({ kind: 'all' });
    else if (kind === 'years') onChange({ kind: 'years', years: [latest] });
    // the date filter opens on This Month, so the range starts as this month
    else onChange({ kind: 'range', ...presetRange('this_month') });
  };
  return (
    <Stack direction={{ xs: 'column', md: 'row' }} gap={1.5} alignItems={{ md: 'center' }} flexWrap="wrap">
      <ToggleButtonGroup size="small" exclusive value={value.kind} aria-label="Period" onChange={(_, k) => k && pickKind(k)}
        sx={{ '& .MuiToggleButton-root': { textTransform: 'none', px: 1.5 } }}>
        <ToggleButton value="all">All years</ToggleButton>
        <ToggleButton value="years">Years</ToggleButton>
        <ToggleButton value="range">From – To</ToggleButton>
      </ToggleButtonGroup>
      {value.kind === 'years' && (
        <Stack direction="row" gap={0.7} flexWrap="wrap" useFlexGap role="group" aria-label="Years">
          {years.map((y) => {
            const on = value.years.includes(y);
            return (
              <Chip key={y} label={y} size="small" clickable color={on ? 'primary' : 'default'} variant={on ? 'filled' : 'outlined'}
                aria-pressed={on} onClick={() => onChange({ kind: 'years', years: toggleYear(value.years, y) })} sx={{ fontWeight: 600 }} />
            );
          })}
          <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center' }}>Pick one year or several.</Typography>
        </Stack>
      )}
      {value.kind === 'range' && <DateRangeFilter value={{ from: value.from, to: value.to }} onChange={(r) => onChange({ kind: 'range', ...r })} />}
    </Stack>
  );
}

// ── Totals ──────────────────────────────────────────────────────────────────

/** Each total opens what it counted: the records of every agency, or the agencies themselves. */
function Totals({ data, rows, onRecords, onAgencies, handle, periodText }: {
  data: Overview; rows: ScoreRow[]; onRecords: (kind: RecordKind, label?: string) => void; onAgencies: (title: string, rows: ScoreRow[]) => void;
  /** Its grip and Move menu, on the Agency Report. */
  handle?: ReactNode;
  periodText: string;
}) {
  const t = data.totals;
  const sales = formatMoneyShort(t.salesValue);
  return (
    <Box sx={{ mb: 2 }}>
      {handle && (
        <Stack direction="row" alignItems="center" gap={0.5} sx={{ mb: 0.5 }}>
          {handle}
          <Typography variant="body2" fontWeight={700} color="text.secondary">Totals for {periodText}</Typography>
        </Stack>
      )}
      <Grid min={140}>
        <Fig label="Agencies" value={t.agencies} onClick={() => onAgencies('Agencies', rows)} />
        <Fig label="Did something" value={t.withActivity} onClick={() => onAgencies('Agencies that did something', rows.filter(hasActivity))} />
        <Fig label="Units sold" value={t.units} tone="warning.main" onClick={() => onRecords('units')} />
        <Fig label="Sales value" value={sales.length > 7 ? <Box component="span" sx={{ fontSize: 24 }}>{sales}</Box> : sales} onClick={t.salesValue > 0 ? () => onRecords('units', 'Sales value') : undefined} />
        <Fig label="Customers brought" value={t.customers} tone="success.main" onClick={() => onRecords('customers')} />
        {/* what it counts, beside the chart box that counts a little more (owner, 2026-12-30: "Add a short note to both") */}
        <Fig label="Visits we made" note={VISITS_TOTAL_NOTE} value={t.visits} tone="primary.main" onClick={() => onRecords('visits')} />
        <Fig label="Calls and texts" value={t.calls} tone="info.main" onClick={() => onRecords('calls')} />
        <Fig label="They visited us" value={t.visitedUs} onClick={() => onRecords('visitedUs')} />
      </Grid>
    </Box>
  );
}

// ── Cells ───────────────────────────────────────────────────────────────────

function GradeChip({ grade }: { grade: Grade }) {
  return <Chip label={grade} size="small" sx={{ bgcolor: GRADE_COLOR[grade], color: '#fff', fontWeight: 800, minWidth: 28 }} />;
}

function AgencyCell({ r, onFocus }: { r: ScoreRow; onFocus?: (r: ScoreRow) => void }) {
  const star = r.isFocus ? <StarIcon fontSize="small" /> : <StarBorderIcon fontSize="small" />;
  return (
    <Box sx={{ minWidth: 170, maxWidth: 260 }}>
      <Stack direction="row" alignItems="center" gap={0.25}>
        {onFocus ? (
          <Tooltip title={r.isFocus ? 'On the Focus List - click to take it off' : 'Add to the Focus List'}>
            <IconButton size="small" color={r.isFocus ? 'warning' : 'default'} aria-label={r.isFocus ? 'Take off the Focus List' : 'Add to the Focus List'}
              onClick={() => onFocus(r)} sx={{ ml: -0.75 }}>
              {star}
            </IconButton>
          </Tooltip>
        ) : r.isFocus && <Tooltip title="On the Focus List"><StarIcon fontSize="small" color="warning" /></Tooltip>}
        <Tooltip title="Open the agency">
          <Link component={RouterLink} to={`/agencies/${r.id}`} underline="hover" fontWeight={700} noWrap sx={{ display: 'block' }}>{r.name}</Link>
        </Tooltip>
      </Stack>
      <Typography variant="caption" color="text.secondary" component="div" noWrap>
        {[r.code, r.province || r.zone, agencyTypeLabel(r.agencyType), r.active ? null : 'inactive'].filter(Boolean).join(' · ')}
      </Typography>
    </Box>
  );
}

function SellersCell({ r }: { r: ScoreRow }) {
  if (!r.sellers.length) return <Typography variant="caption" color="text.disabled">No seller</Typography>;
  return <StaffNames people={r.sellers} />;
}

function ScoreCell({ r, onSheet }: { r: ScoreRow; onSheet: (r: ScoreRow) => void }) {
  return (
    <Stack direction="row" alignItems="center" gap={0.75}>
      <Tooltip title="How this score was worked out">
        <Link component="button" type="button" underline="hover" onClick={() => onSheet(r)} aria-label={`How the score of ${r.name} was worked out`}
          sx={{ fontWeight: 800, fontSize: 16, minWidth: 24 }}>
          {r.score.total}
        </Link>
      </Tooltip>
      <GradeChip grade={r.score.grade} />
    </Stack>
  );
}

const head = (label: string, align?: 'right' | 'center', hint?: string) => (
  <TableCell key={label} align={align} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
    {hint ? <Tooltip title={hint}><span>{label}</span></Tooltip> : label}
  </TableCell>
);

function NothingRow({ cols, query, onClear }: { cols: number; query: string; onClear: () => void }) {
  if (query.trim()) return <NoMatchRow query={query} cols={cols} what="agency" onClear={onClear} />;
  return (
    <TableRow>
      <TableCell colSpan={cols} sx={{ py: 4, textAlign: 'center', borderBottom: 'none' }}>
        <Stack alignItems="center" gap={1}>
          <FilterAltOffRoundedIcon sx={{ color: 'text.disabled' }} />
          <Typography variant="body2" color="text.secondary">No agency matches these filters.</Typography>
          <Button size="small" onClick={onClear}>Clear the filters</Button>
        </Stack>
      </TableCell>
    </TableRow>
  );
}

function Toolbar({ children, count, total, exportId, exportName, title, handle }: {
  children: ReactNode; count: number; total: number; exportId: string; exportName: string; title: string;
  /** The table's grip and Move menu, on the Agency Report. */
  handle?: ReactNode;
}) {
  return (
    <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ p: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
      {handle}
      {children}
      <Box sx={{ flex: 1 }} />
      <Typography variant="body2" color="text.secondary" role="status">{count === total ? `${num(total)} agencies` : `${num(count)} of ${num(total)} agencies`}</Typography>
      <ExportPdfButton tableId={exportId} filename={exportName} title={title} size="small" />
    </Stack>
  );
}

// ── Agency Report ───────────────────────────────────────────────────────────

/** An agency's place on a figure among all the agencies of the period, under the figure; the one the list is ranked by stands out. */
function Place({ n, main, meaning }: { n: number | undefined; main: boolean; meaning: string }) {
  if (!n) return null;
  return (
    <Typography variant="caption" component="div" title={meaning} color={main ? 'primary' : 'text.secondary'} sx={{ fontWeight: main ? 800 : 400, fontVariantNumeric: 'tabular-nums' }}>
      #{num(n)}
    </Typography>
  );
}

function ReportTab({ ctx }: { ctx: Ctx }) {
  const { data, rows } = ctx;
  const [filter, setFilter] = usePageState<ReportFilter>('scoreReport.filter', NO_FILTER);
  const [topBy, setTopBy] = usePageState<Measure>('scoreReport.topBy', TAB_ORDER.report.first);
  const set = (part: Partial<ReportFilter>) => setFilter((f) => ({ ...f, ...part }));
  const list = useMemo(() => reportRows(rows, filter, topBy, data.tagLabels), [rows, filter, topBy, data.tagLabels]);
  const choices = useMemo(() => categoryChoices(rows, filter, data.tagLabels), [rows, filter, data.tagLabels]);
  const quick = useMemo(() => quickCounts(rows, filter, data.tagLabels), [rows, filter, data.tagLabels]);
  // over every agency of the period, so a place does not change when the list is searched
  const places = useMemo(() => placesOf(rows), [rows]);
  const totals = useMemo(() => totalsOf(list), [list]);
  const filtered = isFiltered(filter);
  const reading = readingOf(filter, choices, topBy);
  const pg = usePagination(list, 'agency-scores-report');
  const firstNo = pg.pager.page * pg.pager.rowsPerPage;
  const clear = () => setFilter(NO_FILTER);
  const pick = (c: Category, values: string[]) => setFilter((f) => ({ ...f, picks: { ...f.picks, [c]: values } }));
  const place = (r: ScoreRow, m: Measure) => {
    const n = places[m].get(r.id);
    return <Place n={n} main={m === topBy} meaning={`Number ${n} of all ${num(rows.length)} agencies by ${MEASURE_LABELS[m].toLowerCase()}`} />;
  };
  const title = [`Agency Report - ${ctx.periodText}`, ...reading].join(' - ');

  useRegisterExport({
    title,
    columns: ['No.', `Place by ${MEASURE_LABELS[topBy].toLowerCase()}`, 'Agency', 'Code', 'Seller', 'Units sold', 'Sales value', 'Projects', 'Customers brought', 'Calls and texts', 'Visits we made', 'They visited us', 'Commission', 'Score', 'Grade', 'Focus', 'Last report'],
    rows: list.map((r, i) => [
      i + 1, places[topBy].get(r.id) ?? '', r.name, r.code, r.sellers.map((s) => s.name).join(', '), r.figures.units, r.figures.salesValue, r.figures.projects.join('; '),
      r.figures.customers, r.figures.calls, r.figures.visits, r.figures.visitedUs, r.commission.commission + r.commission.bonus,
      r.score.total, r.score.grade, r.isFocus ? 'Yes' : '', r.lastReport?.summary ?? '',
    ]),
  }, [list, title]);

  const COLS = 14;
  const top = (handle: ReactNode) => (
      <Section handle={handle} title="Top performers" hint={`The ten highest by ${MEASURE_LABELS[topBy].toLowerCase()} in ${ctx.periodText}, and how the grades fall${filtered ? ', among the agencies found below' : ''}.`}>
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '2fr 1fr' } }}>
          {/* a bar opens that agency's records of what the chart ranks by, as its numbers in the table do; the score opens its sheet */}
          <TopChart rows={list} measure={topBy}
            onOpen={(r) => (topBy === 'score' ? ctx.openSheet(r) : ctx.openRecords(r, topBy === 'salesValue' ? 'units' : topBy))} />
          <GradeChart grades={totals.grades} />
        </Box>
      </Section>
  );

  // owner, 2026-12-25: more charts in this style - calls, visits, customers, projects, sales and holds, by seller
  const charts = (handle: ReactNode) => <AgencyActivityCharts period={ctx.period} periodText={ctx.periodText} handle={handle} />;

  const table = (handle: ReactNode) => (
    <Box sx={{ mb: 2.5 }}>
      <Paper variant="outlined" sx={{ borderRadius: 2, overflow: 'hidden' }}>
        <Toolbar handle={handle} count={list.length} total={rows.length} exportId="agency-report-table" exportName="agency-report" title={title}>
          <ReportSearchBox query={filter.query} choices={choices} picks={filter.picks} onQuery={(query) => set({ query })}
            onPick={({ category, value }, query) => setFilter((f) => ({ ...f, query, picks: { ...f.picks, [category]: [...(f.picks[category] ?? []), value] } }))} />
          <TextField select size="small" label="Top by" value={topBy} onChange={(e) => setTopBy(e.target.value as Measure)} sx={{ minWidth: 170 }}>
            {REPORT_TOP_BY.map((m) => <MenuItem key={m} value={m}>{MEASURE_LABELS[m]}</MenuItem>)}
          </TextField>
          <FormControlLabel sx={{ ml: 0 }} control={<Switch size="small" checked={filter.activeOnly} onChange={(e) => set({ activeOnly: e.target.checked })} />}
            label={<Typography variant="body2">Only agencies that did something</Typography>} />
        </Toolbar>
        <Stack gap={1.25} sx={{ p: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
          <ResponsiveFilters activeCount={countActive(...CATEGORIES.map((c) => filter.picks[c]))} onClear={() => set({ picks: {} })}>
            <CategoryBoxes choices={choices} picks={filter.picks} onChange={pick} />
          </ResponsiveFilters>
          <QuickSearches on={filter.quick} counts={quick} hide={data.previousPeriod ? [] : ['falling']}
            onToggle={(k) => setFilter((f) => ({ ...f, quick: f.quick.includes(k) ? f.quick.filter((x) => x !== k) : [...f.quick, k] }))} />
          {filtered && (
            <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Typography variant="body2" sx={{ flex: '1 1 260px' }}>
                {reading.length > 0 && <b>{reading.join(' · ')}</b>}{reading.length > 0 && <br />}
                {num(totals.agencies)} agenc{totals.agencies === 1 ? 'y' : 'ies'}: {num(totals.units)} unit{totals.units === 1 ? '' : 's'} sold, {formatMoney(totals.salesValue)},
                {' '}{num(totals.customers)} customer{totals.customers === 1 ? '' : 's'}, {num(totals.calls)} calls and texts, {num(totals.visits)} visit{totals.visits === 1 ? '' : 's'}
              </Typography>
              <Button size="small" startIcon={<FilterAltOffRoundedIcon />} onClick={clear}>Clear all</Button>
            </Stack>
          )}
        </Stack>
        <TableContainer>
          <Table id="agency-report-table" size="small" sx={{ '& td': { verticalAlign: 'top' } }}>
            <TableHead>
              <TableRow sx={{ bgcolor: 'action.hover' }}>
                <RowNoHead />
                {head('Agency', undefined, 'The star puts it on the Focus List; the name opens the agency')}
                {head('Seller')}
                {head('Units sold', 'right', data.basis.units)}
                {head('Sales value', 'right')}
                {head('Projects')}
                {head('Customers', 'right', data.basis.customers)}
                {head('Calls', 'right', data.basis.calls)}
                {head('Visits', 'right', data.basis.visits)}
                {head('Visited us', 'right', data.basis.visitedUs)}
                {head('Commission', 'right', 'Commission and bonus paid for the period')}
                {head('Score')}
                {head('Last report', undefined, 'The latest written visit report up to the end of the period')}
                {head('Last sale')}
              </TableRow>
            </TableHead>
            <TableBody>
              {!list.length ? <NothingRow cols={COLS} query={reading.length === 1 ? filter.query : ''} onClear={clear} /> : pg.pageRows.map((r, i) => (
                <TableRow key={r.id} hover>
                  <RowNoCell n={firstNo + i + 1} />
                  <TableCell><AgencyCell r={r} onFocus={ctx.toggleFocus} /></TableCell>
                  <TableCell><SellersCell r={r} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.figures.units} label={`units sold by ${r.name}`} onClick={() => ctx.openRecords(r, 'units')} />{place(r, 'units')}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(r.figures.salesValue)}{place(r, 'salesValue')}</TableCell>
                  <TableCell sx={{ maxWidth: 180 }}>
                    {r.figures.projects.length
                      ? <Tooltip title={r.figures.projects.join(', ')}><Typography variant="caption" noWrap component="div">{r.figures.projects.join(', ')}</Typography></Tooltip>
                      : <Typography variant="caption" color="text.disabled">—</Typography>}
                  </TableCell>
                  <TableCell align="right"><CellNumber n={r.figures.customers} label={`customers brought by ${r.name}`} onClick={() => ctx.openRecords(r, 'customers')} />{place(r, 'customers')}</TableCell>
                  <TableCell align="right"><CellNumber n={r.figures.calls} label={`calls and texts with ${r.name}`} onClick={() => ctx.openRecords(r, 'calls')} />{place(r, 'calls')}</TableCell>
                  <TableCell align="right"><CellNumber n={r.figures.visits} label={`visits to ${r.name}`} onClick={() => ctx.openRecords(r, 'visits')} />{place(r, 'visits')}</TableCell>
                  <TableCell align="right"><CellNumber n={r.figures.visitedUs} label={`visits of ${r.name} to us`} onClick={() => ctx.openRecords(r, 'visitedUs')} />{place(r, 'visitedUs')}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(r.commission.commission + r.commission.bonus)}</TableCell>
                  <TableCell><ScoreCell r={r} onSheet={ctx.openSheet} />{place(r, 'score')}</TableCell>
                  <TableCell sx={{ maxWidth: 240 }}>
                    {r.lastReport ? (
                      <Tooltip title={`${r.lastReport.summary} - open the visits`}>
                        <Box role="button" tabIndex={0} aria-label={`Open the visits to ${r.name}`} sx={{ cursor: 'pointer' }}
                          onClick={() => ctx.openRecords(r, 'visits')} onKeyDown={(e) => { if (e.key === 'Enter') ctx.openRecords(r, 'visits'); }}>
                          <Typography variant="caption" noWrap component="div">{r.lastReport.summary}</Typography>
                          <Stack direction="row" gap={0.75} alignItems="center">
                            <Typography variant="caption" color="text.secondary">{formatDate(r.lastReport.date)}</Typography>
                            {r.lastReport.by && <StaffName name={r.lastReport.by.name} employeeId={r.lastReport.by.employeeId} userId={r.lastReport.by.userId} size={18} variant="caption" inline />}
                          </Stack>
                        </Box>
                      </Tooltip>
                    ) : <Typography variant="caption" color="text.disabled">—</Typography>}
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    {r.figures.lastSale ? (
                      <>
                        <Typography variant="caption" component="div">{formatDate(r.figures.lastSale.date)}</Typography>
                        <Typography variant="caption" color="text.secondary">{[r.figures.lastSale.project, r.figures.lastSale.unit].filter(Boolean).join(' · ')}</Typography>
                      </>
                    ) : <Typography variant="caption" color="text.disabled">—</Typography>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePager {...pg.pager} />
      </Paper>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
        No. counts the agencies found. The # under a figure is the agency's place on that figure among all {num(rows.length)} agencies in {ctx.periodText}, so it stays the same
        when you search or filter; a tie goes to the higher sales value, then customers, then score. Units sold sets the focus: the star puts an agency on the Focus List,
        the list sellers contact first.
      </Typography>
    </Box>
  );

  // every part of the report in the reader's own order (owner, 2026-12-26: "Make this also movable")
  return (
    <MovableBlocks pref="scoreReport.partsOrder" blocks={[
      { key: 'period', title: 'Period', render: (h) => ctx.periodBox(h) },
      { key: 'totals', title: 'Totals', render: (h) => ctx.totalsBox(h) },
      { key: 'top', title: 'Top performers', render: top },
      { key: 'charts', title: 'Activity and sales by agency', render: charts },
      { key: 'table', title: 'The agency table', render: table },
    ]} />
  );
}

function TopChart({ rows, measure, onOpen }: { rows: ScoreRow[]; measure: Measure; onOpen: (row: ScoreRow) => void }) {
  const theme = useTheme();
  const top = rankBy(rows, measure, TAB_ORDER.report.then).filter((r) => measureOf(r, measure) > 0).slice(0, 10)
    .map((r) => ({ name: r.name, value: measureOf(r, measure), row: r }));
  if (!top.length) return <Empty>None of these agencies has any {MEASURE_LABELS[measure].toLowerCase()} in this period.</Empty>;
  const fmt = (v: number) => (measure === 'salesValue' ? formatMoney(v) : num(v));
  return (
    <Box>
      <Box sx={{ height: Math.max(140, top.length * 30 + 30) }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={top} layout="vertical" margin={{ top: 0, right: 24, bottom: 0, left: 8 }}>
            <CartesianGrid strokeDasharray="3 3" horizontal={false} />
            <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} tickFormatter={(v) => (measure === 'salesValue' ? formatMoneyShort(Number(v)) : num(Number(v)))} />
            {/* every name keeps to its own row or column: lines that fit, the rest cut with "…", the full name on hover (owner, 2026-12-30) */}
            <YAxis type="category" dataKey="name" width={170} interval={0} tick={(t) => <NameTick {...t} fontSize={11} shorten />} />
            <ReTip formatter={(v) => [fmt(Number(v)), MEASURE_LABELS[measure]]} />
            <Bar {...motionProps(0)} dataKey="value" fill={theme.palette.primary.main} radius={[0, 4, 4, 0]}
              cursor="pointer" onClick={(_, i) => { const t = top[i]; if (t) onOpen(t.row); }} />
          </BarChart>
        </ResponsiveContainer>
      </Box>
      <ChartKeys label="Top performers" items={top.map((t) => ({ id: t.row.id, text: `${t.name}: ${fmt(t.value)}`, count: t.value, onClick: () => onOpen(t.row) }))} />
    </Box>
  );
}

function GradeChart({ grades }: { grades: Record<Grade, number> }) {
  const rows = GRADES.map((g) => ({ name: g, value: grades[g] ?? 0 }));
  return (
    <Box>
      <Typography variant="subtitle2" fontWeight={700}>Agencies by grade</Typography>
      <Box sx={{ height: 200 }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: -20 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="name" tick={{ fontSize: 12, fontWeight: 700 }} />
            <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
            <ReTip formatter={(v) => [num(Number(v)), 'Agencies']} />
            <Bar {...motionProps(0)} dataKey="value" radius={[4, 4, 0, 0]}>
              {rows.map((r) => <Cell key={r.name} fill={GRADE_COLOR[r.name as Grade]} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </Box>
    </Box>
  );
}

// ── Score Ranking ───────────────────────────────────────────────────────────

function RankingTab({ ctx }: { ctx: Ctx }) {
  const { data, rows } = ctx;
  const [query, setQuery] = usePageState('scoreRank.q', '');
  const [by, setBy] = usePageState<Measure>('scoreRank.by', TAB_ORDER.ranking.first);
  // the seller's id is what is remembered; their figures are this answer's
  const [sellerId, setSellerId] = usePageState<string | null>('scoreRank.seller', null);
  const seller = useMemo(() => data.sellers.find((s) => s.employeeId === sellerId) ?? null, [data.sellers, sellerId]);
  const setSeller = (s: SellerPerformance | null) => setSellerId(s ? s.employeeId : null);
  const list = useMemo(() => {
    const mine = seller ? new Set(seller.agencyIds) : null;
    const found = filterRows(mine ? rows.filter((r) => mine.has(r.id)) : rows, { query }, data.tagLabels);
    return rankBy(found, by, TAB_ORDER.ranking.then);
  }, [rows, query, by, seller, data.tagLabels]);
  const pg = usePagination(list, 'agency-scores-ranking');
  const firstNo = pg.pager.page * pg.pager.rowsPerPage;
  const clear = () => { setQuery(''); setSeller(null); };

  useRegisterExport({
    title: `Score Ranking - ${ctx.periodText}`,
    columns: ['No.', 'Agency', 'Code', 'Seller', 'Visits we made', 'Calls and texts', 'Customers brought', 'They visited us', 'Last contact', 'Score', 'Grade'],
    rows: list.map((r, i) => [
      i + 1, r.name, r.code, r.sellers.map((s) => s.name).join(', '), r.figures.visits, r.figures.calls, r.figures.customers, r.figures.visitedUs,
      r.lastContact?.date ?? 'never', r.score.total, r.score.grade,
    ]),
  }, [list]);

  const COLS = 10;
  return (
    <>
      <Section title="Findings" hint="Found by plain rules over the figures of this period; each says the rule and the numbers it was found from.">
        <Findings findings={data.findings} />
      </Section>

      <Paper variant="outlined" sx={{ borderRadius: 2, overflow: 'hidden', mb: 2.5 }}>
        <Toolbar count={list.length} total={rows.length} exportId="agency-ranking-table" exportName="agency-score-ranking" title={`Score Ranking - ${ctx.periodText}`}>
          <SearchField value={query} onChange={setQuery} placeholder="Search agency, seller, keyword" width="min(320px, 100%)" />
          <TextField select size="small" label="Rank by" value={by} onChange={(e) => setBy(e.target.value as Measure)} sx={{ minWidth: 170 }}>
            {RANKING_BY.map((m) => <MenuItem key={m} value={m}>{m === 'visits' ? 'Most visited' : MEASURE_LABELS[m]}</MenuItem>)}
          </TextField>
          {seller && <Chip label={<>Seller: <StaffName inline variant="inherit" size={20} name={seller.name} employeeId={seller.employeeId} /></>}
            onDelete={() => setSeller(null)} color="primary" variant="outlined" />}
        </Toolbar>
        <TableContainer>
          <Table id="agency-ranking-table" size="small" sx={{ '& td': { verticalAlign: 'top' } }}>
            <TableHead>
              <TableRow sx={{ bgcolor: 'action.hover' }}>
                <RowNoHead />
                {head('Agency')}
                {head('Seller')}
                {head('Visits we made', 'right', data.basis.visits)}
                {head('Calls and texts', 'right', data.basis.calls)}
                {head('Customers brought', 'right', data.basis.customers)}
                {head('They visited us', 'right', data.basis.visitedUs)}
                {head('Units sold', 'right', data.basis.units)}
                {head('Last contact', undefined, data.basis.lastContact)}
                {head('Score')}
              </TableRow>
            </TableHead>
            <TableBody>
              {!list.length ? <NothingRow cols={COLS} query={query} onClear={clear} /> : pg.pageRows.map((r, i) => (
                <TableRow key={r.id} hover>
                  <RowNoCell n={firstNo + i + 1} />
                  <TableCell><AgencyCell r={r} /></TableCell>
                  <TableCell><SellersCell r={r} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.figures.visits} label={`visits to ${r.name}`} onClick={() => ctx.openRecords(r, 'visits')} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.figures.calls} label={`calls and texts with ${r.name}`} onClick={() => ctx.openRecords(r, 'calls')} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.figures.customers} label={`customers brought by ${r.name}`} onClick={() => ctx.openRecords(r, 'customers')} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.figures.visitedUs} label={`visits of ${r.name} to us`} onClick={() => ctx.openRecords(r, 'visitedUs')} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.figures.units} label={`units sold by ${r.name}`} onClick={() => ctx.openRecords(r, 'units')} /></TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    {r.lastContact ? (
                      <>
                        <Typography variant="body2">{formatDate(r.lastContact.date)}</Typography>
                        <Typography variant="caption" color={r.daysSinceContact !== null && r.daysSinceContact >= 30 ? 'error.main' : 'text.secondary'}>
                          {daysAgo(r.daysSinceContact)}, {CONTACT_WORDS[r.lastContact.kind]}
                        </Typography>
                      </>
                    ) : <Typography variant="caption" color="error.main">No contact recorded</Typography>}
                  </TableCell>
                  <TableCell><ScoreCell r={r} onSheet={ctx.openSheet} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePager {...pg.pager} />
      </Paper>

      <SellerSection data={data} onSeller={(s) => { setSeller(s); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />
    </>
  );
}

function Findings({ findings }: { findings: Finding[] }) {
  if (!findings.length) return <Empty>Nothing stands out in this period: no agency falling or rising sharply, none gone quiet after selling, no top agency without a seller.</Empty>;
  return (
    <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: 'repeat(2, 1fr)' } }}>
      {findings.map((f) => <FindingList key={f.key} f={f} />)}
    </Box>
  );
}

function FindingList({ f }: { f: Finding }) {
  const [all, setAll] = useState(false);
  const shown = all ? f.items : f.items.slice(0, 3);
  const color = f.tone === 'warning' ? 'warning.main' : f.tone === 'success' ? 'success.main' : 'info.main';
  return (
    <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 1.5, borderLeft: '4px solid', borderLeftColor: color }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1}>
        <Stack direction="row" gap={0.75} alignItems="center">
          <TipsAndUpdatesRoundedIcon fontSize="small" sx={{ color }} />
          <Typography fontWeight={700}>{f.title}</Typography>
        </Stack>
        <Chip size="small" label={num(f.total)} sx={{ fontWeight: 700 }} />
      </Stack>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.25 }}>{f.rule}</Typography>
      <Stack spacing={0.75} sx={{ mt: 1 }}>
        {shown.map((i) => (
          <Box key={i.agencyId}>
            <Link component={RouterLink} to={`/agencies/${i.agencyId}`} underline="hover" fontWeight={600}>{i.name}</Link>
            <Typography component="span" variant="caption" color="text.secondary"> {i.code}</Typography>
            <Typography variant="body2" color="text.secondary">{i.detail}</Typography>
          </Box>
        ))}
      </Stack>
      {f.items.length > 3 && <Button size="small" onClick={() => setAll((a) => !a)} sx={{ mt: 0.5 }}>{all ? 'Show fewer' : `Show all ${f.items.length}`}</Button>}
      {f.total > f.items.length && (
        <Typography variant="caption" color="text.secondary" component="p">The first {f.items.length} of {num(f.total)} are listed; search the ranking for the rest.</Typography>
      )}
    </Paper>
  );
}

type SellerBy = 'units' | 'customers' | 'visits' | 'calls' | 'avgScore';
const SELLER_BY: Record<SellerBy, string> = { units: 'Units sold', customers: 'Customers brought', visits: 'Visits we made', calls: 'Calls and texts', avgScore: 'Average score' };

function SellerSection({ data, onSeller }: { data: Overview; onSeller: (s: SellerPerformance) => void }) {
  const theme = useTheme();
  const [by, setBy] = usePageState<SellerBy>('scoreSellers.by', 'units');
  const sellers = useMemo(() => [...data.sellers].sort((a, b) => b[by] - a[by] || b.units - a.units || b.visits - a.visits || a.name.localeCompare(b.name)), [data.sellers, by]);
  const chart = sellers.slice(0, 8).map((s) => ({ name: s.name, visits: s.visits, calls: s.calls, customers: s.customers, units: s.units }));
  const series: { key: ActivityPart; label: string; color: string }[] = [
    { key: 'visits', label: 'Visits we made', color: theme.palette.primary.main },
    { key: 'calls', label: 'Calls and texts', color: '#7C3AED' },
    { key: 'customers', label: 'Customers brought', color: theme.palette.success.main },
    { key: 'units', label: 'Units sold', color: theme.palette.warning.main },
  ];
  return (
    <Section title="Seller performance" hint={data.basis.sellers}
      right={(
        <TextField select size="small" label="Rank by" value={by} onChange={(e) => setBy(e.target.value as SellerBy)} sx={{ minWidth: 170 }}>
          {(Object.keys(SELLER_BY) as SellerBy[]).map((k) => <MenuItem key={k} value={k}>{SELLER_BY[k]}</MenuItem>)}
        </TextField>
      )}>
      {!sellers.length ? <Empty>No agency is assigned to a seller.</Empty> : (
        <>
          <Box sx={{ height: 260, mb: 2 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chart} margin={{ top: 8, right: 8, bottom: 0, left: -20 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" interval={0} height={56} tick={(t) => <NameTick {...t} side="bottom" fontSize={11} />} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <ReTip />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                {series.map((s, i) => <Bar key={s.key} {...motionProps(i)} dataKey={s.key} name={s.label} fill={s.color} radius={[3, 3, 0, 0]} />)}
              </BarChart>
            </ResponsiveContainer>
          </Box>
          <TableContainer sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1.5 }}>
            <Table size="small">
              <TableHead>
                <TableRow sx={{ bgcolor: 'action.hover' }}>
                  <RowNoHead />
                  {head('Seller')}
                  {head('Agencies', 'right', 'Click to see their agencies in the ranking above')}
                  {head('Visits we made', 'right')}
                  {head('Calls and texts', 'right')}
                  {head('Customers brought', 'right')}
                  {head('Units sold', 'right')}
                  {head('Sales value', 'right')}
                  {head('Average score', 'right')}
                  {head('Grades')}
                  {head('No contact 30+ days', 'right', 'Their agencies with no contact of any kind for 30 days or more, or never')}
                </TableRow>
              </TableHead>
              <TableBody>
                {sellers.map((s, i) => (
                  <TableRow key={s.employeeId} hover>
                    <RowNoCell n={i + 1} />
                    <TableCell><StaffName name={s.name} employeeId={s.employeeId} userId={s.userId} bold /></TableCell>
                    <TableCell align="right"><CellNumber n={s.agencies} label={`the agencies of ${s.name}`} onClick={() => onSeller(s)} /></TableCell>
                    <TableCell align="right">{num(s.visits)}</TableCell>
                    <TableCell align="right">{num(s.calls)}</TableCell>
                    <TableCell align="right">{num(s.customers)}</TableCell>
                    <TableCell align="right">{num(s.units)}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(s.salesValue)}</TableCell>
                    <TableCell align="right">{s.avgScore}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {GRADES.filter((g) => s.grades[g]).map((g) => (
                        <Chip key={g} size="small" label={`${g} ${s.grades[g]}`} sx={{ mr: 0.5, bgcolor: GRADE_COLOR[g], color: '#fff', fontWeight: 700, height: 20 }} />
                      ))}
                    </TableCell>
                    <TableCell align="right" sx={{ color: s.quiet ? 'error.main' : undefined }}>{num(s.quiet)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          {data.unassignedAgencies > 0 && (
            <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
              {num(data.unassignedAgencies)} agenc{data.unassignedAgencies === 1 ? 'y has' : 'ies have'} no seller assigned and {data.unassignedAgencies === 1 ? 'is' : 'are'} in nobody's row.
            </Typography>
          )}
        </>
      )}
    </Section>
  );
}

// ── Score List ──────────────────────────────────────────────────────────────

const TAG_FILTERS: ActivityTag[] = ['call', 'message', 'brought_customer', 'sold', 'plan', 'visit', 'visited_us'];

function ListTab({ ctx }: { ctx: Ctx }) {
  const { data, rows } = ctx;
  const [query, setQuery] = usePageState('scoreList.q', '');
  const [tags, setTags] = usePageState<ActivityTag[]>('scoreList.tags', []);
  const [grades, setGrades] = usePageState<Grade[]>('scoreList.grades', []);
  const [howOpen, setHowOpen] = usePageState('scoreList.howOpen', false);
  const list = useMemo(
    () => rankBy(filterRows(rows, { query, tags, grades }, data.tagLabels), TAB_ORDER.list.first, TAB_ORDER.list.then),
    [rows, query, tags, grades, data.tagLabels],
  );
  const pg = usePagination(list, 'agency-scores-list');
  const firstNo = pg.pager.page * pg.pager.rowsPerPage;
  const clear = () => { setQuery(''); setTags([]); setGrades([]); };
  const flip = <T,>(xs: T[], x: T) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);
  const w = data.explained.weights;

  useRegisterExport({
    title: `Score List - ${ctx.periodText}`,
    columns: ['No.', 'Agency', 'Code', 'Activity', 'Visits', 'Visit points', 'Calls', 'Call points', 'Customers', 'Customer points', 'Units', 'Unit points', 'Growth points', 'Risk', 'Risk points', 'Score', 'Grade'],
    rows: list.map((r, i) => [
      i + 1, r.name, r.code, r.tags.map((t) => data.tagLabels[t] ?? t).join(', '),
      r.figures.visits, r.score.parts.visits ?? 0, r.figures.calls, r.score.parts.calls ?? 0, r.figures.customers, r.score.parts.customers ?? 0,
      r.figures.units, r.score.parts.units ?? 0, r.score.parts.growth ?? 'not measured', `${r.score.risk.label} ${r.score.risk.level}`, r.score.parts.risk ?? 0,
      r.score.total, r.score.grade,
    ]),
  }, [list]);

  const part = (r: ScoreRow, p: ActivityPart, kind: RecordKind) => (
    <TableCell align="right">
      <CellNumber n={r.figures[p]} label={`${RECORD_LABELS[kind].toLowerCase()} of ${r.name}`} onClick={() => ctx.openRecords(r, kind)} />
      <Typography variant="caption" color="text.secondary" component="div" sx={{ whiteSpace: 'nowrap' }}>{fmtNum(r.score.parts[p] ?? 0)} / {w[p]}</Typography>
    </TableCell>
  );

  const COLS = 11;
  return (
    <>
      <Box sx={{ mb: 2 }}>
        <Grid min={130}>
          {GRADES.map((g) => (
            <Fig key={g} label={`Grade ${g}`} value={data.totals.grades[g] ?? 0} tone={GRADE_COLOR[g]} active={grades.includes(g)}
              onClick={() => setGrades((xs) => flip(xs, g))} />
          ))}
        </Grid>
      </Box>

      <Paper variant="outlined" sx={{ p: 1.5, mb: 2, borderRadius: 2 }}>
        <Button size="small" startIcon={<CalculateRoundedIcon />} onClick={() => setHowOpen((o) => !o)} aria-expanded={howOpen}>
          {howOpen ? 'Hide how the score is worked out' : 'How the score is worked out'}
        </Button>
        <Collapse in={howOpen}>
          <Box component="ul" sx={{ m: 0, mt: 1, pl: 3 }}>
            {data.explained.lines.map((l) => <Typography component="li" variant="body2" key={l} sx={{ mb: 0.5 }}>{l}</Typography>)}
          </Box>
          <Typography variant="body2" sx={{ mt: 1 }}>
            For {ctx.periodText} ({fmtNum(data.periodMonths, 2)} month{data.periodMonths === 1 ? '' : 's'}) the targets are {data.periodTargets.visits} visits,
            {' '}{data.periodTargets.calls} calls or texts, {data.periodTargets.customers} customers and {data.periodTargets.units} unit{data.periodTargets.units === 1 ? '' : 's'}.
            Click a score to see its sum.
          </Typography>
        </Collapse>
      </Paper>

      <Paper variant="outlined" sx={{ borderRadius: 2, overflow: 'hidden' }}>
        <Toolbar count={list.length} total={rows.length} exportId="agency-score-table" exportName="agency-score-list" title={`Score List - ${ctx.periodText}`}>
          <SearchField value={query} onChange={setQuery} placeholder="Search agency name or keywords" width="min(320px, 100%)" />
          <Stack direction="row" gap={0.5} flexWrap="wrap" useFlexGap role="group" aria-label="Activity">
            {TAG_FILTERS.map((t) => {
              const on = tags.includes(t);
              return (
                <Chip key={t} size="small" clickable label={data.tagLabels[t] ?? t} color={on ? TAG_COLOR[t] : 'default'} variant={on ? 'filled' : 'outlined'}
                  aria-pressed={on} onClick={() => setTags((xs) => flip(xs, t))} />
              );
            })}
          </Stack>
          {(tags.length > 0 || grades.length > 0) && <Button size="small" onClick={() => { setTags([]); setGrades([]); }}>Clear filters</Button>}
        </Toolbar>
        <TableContainer>
          <Table id="agency-score-table" size="small" sx={{ '& td': { verticalAlign: 'top' } }}>
            <TableHead>
              <TableRow sx={{ bgcolor: 'action.hover' }}>
                <RowNoHead />
                {head('Agency')}
                {head('Activity', undefined, 'From the sellers\' records in the period: a visit, a call, a message, an open plan, a customer brought, a sale, a visit to us')}
                {head(`Visits (${w.visits})`, 'right', data.basis.visits)}
                {head(`Calls (${w.calls})`, 'right', data.basis.calls)}
                {head(`Customers (${w.customers})`, 'right', data.basis.customers)}
                {head(`Units (${w.units})`, 'right', data.basis.units)}
                {head(data.previousPeriod ? `Growth (${w.growth})` : 'Growth', undefined, data.previousPeriod ? `Against ${data.previousPeriod.label}` : 'Not measured for All years')}
                {head(`Risk (${w.risk})`)}
                {head('Score')}
                {head('Seller')}
              </TableRow>
            </TableHead>
            <TableBody>
              {!list.length ? <NothingRow cols={COLS} query={query} onClear={clear} /> : pg.pageRows.map((r, i) => (
                <TableRow key={r.id} hover>
                  <RowNoCell n={firstNo + i + 1} />
                  <TableCell><AgencyCell r={r} /></TableCell>
                  <TableCell sx={{ maxWidth: 220 }}>
                    {r.tags.length ? (
                      <Stack direction="row" gap={0.5} flexWrap="wrap" useFlexGap>
                        {r.tags.map((t) => <Chip key={t} size="small" label={data.tagLabels[t] ?? t} color={TAG_COLOR[t]} variant="outlined" sx={{ height: 20 }} />)}
                      </Stack>
                    ) : <Typography variant="caption" color="text.disabled">Nothing in the period</Typography>}
                  </TableCell>
                  {part(r, 'visits', 'visits')}
                  {part(r, 'calls', 'calls')}
                  {part(r, 'customers', 'customers')}
                  {part(r, 'units', 'units')}
                  <TableCell>
                    {r.score.growth.status === 'not_measured'
                      ? <Typography variant="caption" color="text.secondary">Not measured</Typography>
                      : <DeltaChip now={r.score.growth.current} before={r.score.growth.previous} good="up" comparedLabel={data.previousPeriod?.label} dense />}
                    <Typography variant="caption" color="text.secondary" component="div">
                      {r.score.parts.growth === null ? 'left out' : `${fmtNum(r.score.parts.growth)} / ${w.growth}`}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Tooltip title={r.score.risk.reasons.length ? r.score.risk.reasons.map((x) => `${x.text} (+${x.points})`).join(' · ') : 'Nothing raised the risk'}>
                      <Chip size="small" variant="outlined" label={`${r.score.risk.label} ${r.score.risk.level}`}
                        color={r.score.risk.label === 'High' ? 'error' : r.score.risk.label === 'Medium' ? 'warning' : 'success'} />
                    </Tooltip>
                    <Typography variant="caption" color="text.secondary" component="div">{fmtNum(r.score.parts.risk ?? 0)} / {w.risk}</Typography>
                  </TableCell>
                  <TableCell><ScoreCell r={r} onSheet={ctx.openSheet} /></TableCell>
                  <TableCell><SellersCell r={r} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePager {...pg.pager} />
      </Paper>
    </>
  );
}

// ── The score, worked out ───────────────────────────────────────────────────

function ScoreSheetDialog({ row, data, periodText, onClose, onRecords }: {
  row: ScoreRow; data: Overview; periodText: string; onClose: () => void; onRecords: (kind: RecordKind) => void;
}) {
  const s = scoreSheet(row, data);
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ pr: 6 }}>
        {row.name}: score {s.total}, grade {s.grade}
        <Typography variant="body2" color="text.secondary">{periodText}. Each part is worked out from the figure beside it; a figure opens its records.</Typography>
        <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                {head('Part')}
                {head('Figure')}
                {head('Working')}
                {head('Points', 'right')}
              </TableRow>
            </TableHead>
            <TableBody>
              {s.lines.map((l) => (
                <TableRow key={l.part}>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    <Typography variant="body2" fontWeight={600}>{l.label}</Typography>
                    <Typography variant="caption" color="text.secondary">up to {l.weight}</Typography>
                  </TableCell>
                  <TableCell>
                    {l.kind && l.count
                      ? <Link component="button" type="button" underline="hover" onClick={() => onRecords(l.kind as RecordKind)} sx={{ textAlign: 'left' }}>{l.figure}</Link>
                      : <Typography variant="body2">{l.figure}</Typography>}
                  </TableCell>
                  <TableCell><Typography variant="body2" sx={{ fontFamily: 'monospace', fontSize: 13 }}>{l.working}</Typography></TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 700 }}>{l.points === null ? 'left out' : `${fmtNum(l.points)} / ${l.weight}`}</TableCell>
                </TableRow>
              ))}
              <TableRow sx={{ bgcolor: 'action.hover' }}>
                <TableCell><Typography variant="body2" fontWeight={800}>Score</Typography></TableCell>
                <TableCell />
                <TableCell><Typography variant="body2" sx={{ fontFamily: 'monospace', fontSize: 13 }}>{s.totalWorking}</Typography></TableCell>
                <TableCell align="right" sx={{ fontWeight: 800, fontSize: 18 }}>{s.total}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell><Typography variant="body2" fontWeight={800}>Grade</Typography></TableCell>
                <TableCell />
                <TableCell><Typography variant="body2" sx={{ fontFamily: 'monospace', fontSize: 13 }}>{s.gradeWorking}</Typography></TableCell>
                <TableCell align="right"><GradeChip grade={s.grade} /></TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </TableContainer>
      </DialogContent>
    </Dialog>
  );
}
