import { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import {
  Box,
  Typography,
  Paper,
  Stack,
  Chip,
  Avatar,
  Grid,
  Table,
  TableHead,
  TableRow,
  TableCell,
  TableBody,
  TextField,
  Button,
  MenuItem,
  Autocomplete,
  Link,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import DrillDown from '../components/DrillDown';
import SellerPerformanceRecords, { type CoverageSlice, type SellerFigure, type SellerRecordsOpen } from '../components/SellerPerformanceRecords';
import { businessToday } from '../utils/today';
import { usePageState } from '../hooks/usePageState';
import { PdfExportButton } from '../utils/pdf';
import { ExportPdfButton } from '../components/ExportPdfButton';
import { useT } from '../i18n';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { CardSkeleton } from '../components/Skeletons';
import PersonChip from '../components/PersonChip';
import { formatDate, formatMoneyShort } from '../utils/format';
import { statusIcon } from '../utils/status';

interface Seller {
  id: string;
  name: string;
  code: string;
  position: string;
  inTraining: boolean;
  team?: { name: string } | null;
}
interface WeekDay {
  label: string;
  date: string;
  today: boolean;
  inOffice: boolean;
  items: { name: string; status: 'done' | 'plan' | 'miss' }[];
}
interface LbRow {
  rank: number;
  employeeId: string;
  name: string;
  visitsDone: number;
  agencies: number;
  newAgencies: number;
  me: boolean;
}
/** One seller's headline figures, for the side-by-side comparison. */
interface CompareRow {
  employeeId: string; name: string; code: string; position: string; photoUrl: string | null;
  visitsDone: number; visitTarget: number; completionPct: number;
  agencies: number; newAgencies: number; newAgencyTarget: number;
}
interface Perf {
  sellers: Seller[];
  /** Empty unless sellers were picked to compare - the rest of the page is unaffected either way. */
  compare?: CompareRow[];
  selected: { id: string; name: string; position: string; inTraining: boolean; team: string | null } | null;
  kpis: { visitsDone: number; visitTarget: number; completionPct: number; agencies: number; newAgencies: number; newAgencyTarget: number };
  pipeline: { pass: number; partial: number; none: number; total: number };
  week: WeekDay[];
  leaderboard: LbRow[];
  /** The days the figures counted: the range asked for, or the month (2026-12-15, #47). */
  range?: { from: string; to: string };
  /** The agency every figure is narrowed to, when one was searched for. */
  agency?: { id: string; code: string; name: string } | null;
}
/** An agency of the register, as `/agencies/picker` gives it. */
type AgencyOption = { id: string; code: string; name: string };

const initials = (n: string) => n.slice(0, 2).toUpperCase();
const statusColor: Record<string, string> = { done: '#1C7A62', plan: '#E8C77E', miss: '#B0593E' };
// Glyph + name so visited / planned / missed is never told by the dot colour alone (UX-013).
const DOT_STATUS: Record<string, string> = { done: 'done', plan: 'scheduled', miss: 'missed' };
const DOT_TITLE: Record<string, string> = { done: 'Visited', plan: 'Planned', miss: 'Missed' };

// Insights (customer/deal statistics per seller) — deterministic, from /insights/seller/:id
interface SellerInsight {
  employee: { id: string; name: string; position: string };
  period: string;
  customers: number; closed: number; closedThisMonth: number; activePipeline: number;
  dealValueOpen: number; byStage: Record<string, number>;
  visits: { today: number; thisWeek: number; thisMonth: number };
  newCustomers: { today: number; thisWeek: number; thisMonth: number };
  todayActions: { type: 'followup' | 'task'; title: string; stage: string; agency?: string | null; due: string | null; overdue: boolean }[];
  followSchedule: { date: string; count: number }[];
  overdueCount: number;
}
const STAGE_LABEL: Record<string, string> = {
  no_stage: 'No stage', open: 'Open', first_followup: '1st Follow-up', second_followup: '2nd Follow-up',
  third_followup: '3rd Follow-up', pending: 'Pending', holding: 'Holding', waiting_money: 'Waiting money',
  sold: 'Sold', rented: 'Rented', cancelled: 'Cancelled', cancelled_holding: 'Cancelled holding',
  lost: 'Lost', other: 'Other',
};
const STAGE_COLOR: Record<string, string> = {
  sold: '#1C7A62', rented: '#2E7D5B', holding: '#E8C77E', waiting_money: '#C99A3E',
  first_followup: '#5B8DB8', second_followup: '#4A7BA8', third_followup: '#3A6998',
  open: '#8AA0B0', pending: '#B0A080', lost: '#B0593E', cancelled: '#9E9E9E', cancelled_holding: '#B0593E',
  no_stage: '#CCCCCC', other: '#BDBDBD',
};

function Kpi({ value, sub, label, color, onClick }: { value: number | string; sub?: string; label: string; color?: string; onClick?: () => void }) {
  // a figure with records behind it opens them (2026-12-15, #47); the others stay plain
  return (
    <DrillDown onClick={onClick} label={onClick ? `Open ${label}` : undefined}>
      <Paper sx={{ p: 1.5, textAlign: 'center', height: '100%' }}>
        <Typography variant="h5" fontWeight={700} color={color}>
          {value}
          {sub && <Typography component="span" variant="body2" color="text.secondary">/{sub}</Typography>}
        </Typography>
        <Typography variant="caption" color="text.secondary">{label}</Typography>
      </Paper>
    </DrillDown>
  );
}

/** A number of the tables that opens its records; a zero has none to open. */
function Num({ n, label, onClick, bold }: { n: number; label: string; onClick: () => void; bold?: boolean }) {
  if (!n) return <>{n}</>;
  return (
    <Link component="button" type="button" underline="hover" aria-label={`Open ${label}`} onClick={onClick}
      sx={{ fontWeight: bold ? 700 : 500, fontSize: 'inherit', minWidth: 24, textAlign: 'right' }}>
      {n}
    </Link>
  );
}

export default function SellerPerformancePage() {
  const { t } = useT();
  const [data, setData] = useState<Perf | null>(null);
  const [selId, setSelId] = usePageState<string | undefined>('sellerPerf.sel', undefined);
  const pdfRef = useRef<HTMLDivElement>(null);
  const [searchQuery, setSearchQuery] = usePageState('sellerPerf.q', '', { url: 'q' });
  const [startDate, setStartDate] = usePageState('sellerPerf.from', '');
  const [endDate, setEndDate] = usePageState('sellerPerf.to', '');
  // Several sellers compared at once (owner, 2026-10-02) - the most repeated ask in management's
  // document, on a page that could only ever show one. Picking none leaves the page as it was.
  const [compareIds, setCompareIds] = usePageState<string[]>('sellerPerf.compare', []);
  // One agency every figure is narrowed to (2026-12-15, #47: "a search by agency"), and the records
  // behind a figure, when one is clicked (#46 / #47).
  // Held in a box, `{ pick }`: a remembered value must have the default's shape (usePageState), and
  // an agency would not fit where `null` stands.
  const [agencyPick, setAgencyPick] = usePageState<{ pick: AgencyOption | null }>('sellerPerf.agency', { pick: null });
  const agency = agencyPick.pick;
  const setAgency = (pick: AgencyOption | null) => setAgencyPick({ pick });
  const [agencyQ, setAgencyQ] = usePageState('sellerPerf.agencyQ', '');
  const [agencyOptions, setAgencyOptions] = useState<AgencyOption[]>([]);
  // the records behind a figure: a step of the history (owner, 2026-12-26: "if we click click and then want to go back send us to the back page we been")
  const [records, setRecords] = usePageState<SellerRecordsOpen | null>('sellerPerf.records', null, { step: true });

  const [insight, setInsight] = useState<SellerInsight | null>(null);
  const [error, setError] = useState('');

  // The two date boxes used to be inert: they were never sent, so every figure stayed on the current
  // month whatever you picked (owner, 2026-10-02). Both dates must be set before the range applies.
  const load = useCallback(async (id?: string) => {
    setError('');
    try {
      const params: Record<string, string> = {};
      if (id) params.employeeId = id;
      // Each side goes as soon as it is picked: requiring both meant picking only a start date lit
      // the "filters active" badge and sent nothing, so the badge said one thing and the figures
      // another.
      if (startDate) params.from = startDate;
      if (endDate) params.to = endDate;
      // This route counts a range only when it has both ends, and the whole month otherwise
      // (scheduling.service.ts `ym`), so a lone date used to show the month (2026-12-15, #47). The
      // missing end is filled here: a start alone runs to today, an end alone starts on the 1st of
      // its month. The page then says which days it counted (`range`).
      const today = businessToday();
      if (startDate && !endDate) params.to = startDate > today ? startDate : today;
      if (endDate && !startDate) params.from = `${endDate.slice(0, 7)}-01`;
      if (agency) params.agencyId = agency.id;
      if (compareIds.length) params.employeeIds = compareIds.join(',');
      const r = await api.get('/scheduling/seller-performance', { params });
      setData(r.data);
    } catch (e) {
      setError(errMsg(e));
    }
  }, [startDate, endDate, compareIds, agency]);

  // the agency search reads the register as it is typed, a moment after the last key
  useEffect(() => {
    const t = setTimeout(() => {
      api.get<{ items: AgencyOption[] }>('/agencies/picker', { params: { q: agencyQ.trim() || undefined } })
        .then((r) => setAgencyOptions(r.data.items ?? []))
        .catch(() => setAgencyOptions([]));
    }, 250);
    return () => clearTimeout(t);
  }, [agencyQ]);

  useEffect(() => {
    load(selId);
  }, [load, selId]);

  // load customer/deal insights for the currently-selected seller
  const selectedId = data?.selected?.id;
  useEffect(() => {
    if (!selectedId) { setInsight(null); return; }
    let alive = true;
    setInsight(null);
    api.get(`/insights/seller/${selectedId}`).then((r) => { if (alive) setInsight(r.data); }).catch(() => { if (alive) setInsight(null); });
    return () => { alive = false; };
  }, [selectedId]);

  // Filter leaderboard data
  const filteredLeaderboard = useMemo(() => {
    if (!data?.leaderboard) return [];

    let result = [...data.leaderboard];

    // Text search filter
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      result = result.filter((r) => r.name.toLowerCase().includes(query));
    }

    // No date filtering here on purpose: the dates narrow the request above, so what arrives is
    // already the chosen range. The empty block and TODO that used to sit here claimed the feature
    // was unbuilt, which would have had the next person build it a second time — client-side, over
    // data that had already been narrowed.
    return result;
  }, [data?.leaderboard, searchQuery]);

  /**
   * The same query narrows the seller selector at the top of the page (FR26).
   *
   * The selected seller's own chip is always kept, even when it does not match: their figures are
   * what the rest of the page is showing, so removing the chip would leave the page describing
   * somebody who is no longer on screen anywhere.
   */
  const visibleSellers = useMemo(() => {
    const all = data?.sellers ?? [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return all;
    const selectedId = data?.selected?.id;
    return all.filter((s) => s.id === selectedId || s.name.toLowerCase().includes(q));
  }, [data?.sellers, data?.selected?.id, searchQuery]);

  const hasActiveFilters = searchQuery.trim() !== '' || startDate !== '' || endDate !== '';

  // the agency search is a filter too, for the Clear button
  const filtersOn = hasActiveFilters || !!agency;

  const handleResetFilters = () => {
    setSearchQuery('');
    setStartDate('');
    setEndDate('');
    setAgency(null);
    setAgencyQ('');
  };

  /** The records behind one figure of one seller. */
  const openRecords = (employeeId: string, name: string, figure: SellerFigure, label: string, count: number, bucket?: CoverageSlice) =>
    setRecords({ employeeId, name, figure, label, count, ...(bucket ? { bucket } : {}) });

  if (error && !data) return <LoadError what="seller performance" error={error} onRetry={() => load(selId)} />;
  if (!data) return <CardSkeleton count={4} height={90} />;
  if (!data.selected) return <EmptyState title="No salespeople yet" message={t('sp.noSeller')} />;

  const { kpis, pipeline } = data;
  const sel = data.selected;
  // a chosen range is not "this month": the labels say so when one is set
  const ranged = startDate !== '' || endDate !== '';
  const pp = pipeline.total || 1;
  const donut = `conic-gradient(#1C7A62 0 ${(pipeline.pass / pp) * 100}%, #E8C77E ${(pipeline.pass / pp) * 100}% ${((pipeline.pass + pipeline.partial) / pp) * 100}%, #E0E0E0 ${((pipeline.pass + pipeline.partial) / pp) * 100}% 100%)`;

  return (
    <Box ref={pdfRef}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" mb={0.5}>
        <Box>
          <Typography variant="h5" fontWeight={700}>{t('page.sellerPerf')}</Typography>
          <Typography variant="caption" color="text.secondary">{t('sp.sub')}</Typography>
        </Box>
        <Stack direction="row" spacing={1} alignItems="center">
          {/*
            FR26 (2026-10-12): this search used to sit roughly 200 lines down the page, below every
            KPI card, where it filtered only the comparison table. A page whose job is "find a
            seller" hid its own find. It now sits with the title and filters BOTH the selector
            below and that table, from the one piece of state.
          */}
          <TextField
            size="small"
            placeholder="Search seller name…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            inputProps={{ 'aria-label': 'Search seller name' }}
            sx={{ minWidth: { xs: 160, sm: 240 } }}
          />
          <PdfExportButton targetRef={pdfRef} filename={`seller-${data.selected?.name ?? 'performance'}.pdf`} />
        </Stack>
      </Stack>

      {/* seller selector */}
      <Stack direction="row" spacing={1} sx={{ overflowX: 'auto', py: 2 }}>
        {visibleSellers.map((s) => {
          const on = s.id === data.selected!.id;
          return (
            <Chip
              key={s.id}
              avatar={<Avatar src={(s as any).user?.photoUrl || undefined} sx={{ bgcolor: on ? 'primary.main' : 'grey.300' }}>{initials(s.name)}</Avatar>}
              label={`${s.name}${s.position === 'closer' ? ' (Closer)' : ''}${s.inTraining ? ' 🎓' : ''}`}
              color={on ? 'primary' : 'default'}
              variant={on ? 'filled' : 'outlined'}
              onClick={() => setSelId(s.id)}
              sx={{ flexShrink: 0 }}
            />
          );
        })}
      </Stack>

      {/* the days and the agency every figure below counted (2026-12-15, #47) */}
      {data.range && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }} role="status">
          Counted {data.range.from === data.range.to ? `on ${formatDate(data.range.from)}` : `from ${formatDate(data.range.from)} to ${formatDate(data.range.to)}`}
          {data.agency ? `, for ${data.agency.name}${data.agency.code ? ` (${data.agency.code})` : ''} only` : ''}. Press a figure to see the records behind it.
        </Typography>
      )}

      {/* KPI row */}
      <Grid container spacing={1.5} mb={2}>
        <Grid item xs={6} md={3}>
          <Kpi value={kpis.visitsDone} sub={String(kpis.visitTarget)} label={ranged ? 'Visits done' : t('my.visitMonth')} color="primary.main"
            onClick={kpis.visitsDone ? () => openRecords(sel.id, sel.name, 'visits', 'Visits done', kpis.visitsDone) : undefined} />
        </Grid>
        <Grid item xs={6} md={3}>
          <Kpi value={`${kpis.completionPct}%`} label={t('sp.onTarget')} color={kpis.completionPct >= 80 ? 'success.main' : 'warning.main'}
            onClick={kpis.visitsDone ? () => openRecords(sel.id, sel.name, 'visits', `Visits done, of ${kpis.visitTarget} expected`, kpis.visitsDone) : undefined} />
        </Grid>
        <Grid item xs={6} md={3}>
          <Kpi value={kpis.agencies} label={t('my.agencyDuty')}
            onClick={kpis.agencies ? () => openRecords(sel.id, sel.name, 'agencies', 'Agencies assigned', kpis.agencies) : undefined} />
        </Grid>
        <Grid item xs={6} md={3}>
          <Kpi value={kpis.newAgencies} sub={String(kpis.newAgencyTarget)} label={t('sp.newAgency')} color={kpis.newAgencies >= kpis.newAgencyTarget ? 'success.main' : 'warning.main'}
            onClick={kpis.newAgencies ? () => openRecords(sel.id, sel.name, 'new_agencies', 'New agencies added', kpis.newAgencies) : undefined} />
        </Grid>
      </Grid>

      {/* Customer & Deal Insights (statistics per seller) */}
      {insight && (
        <Paper sx={{ p: 2, mb: 2 }}>
          <Typography variant="subtitle1" fontWeight={700} mb={1.5}>
            Customer &amp; Deal Insights
            {insight.overdueCount > 0 && (
              <Chip size="small" color="error" label={`${insight.overdueCount} overdue`} sx={{ ml: 1, height: 20 }} />
            )}
          </Typography>

          {/* deal KPI row */}
          <Grid container spacing={1.5} mb={2}>
            <Grid item xs={6} md={2.4}><Kpi value={insight.customers} label="Customers" color="primary.main" /></Grid>
            <Grid item xs={6} md={2.4}><Kpi value={insight.closed} sub={insight.closedThisMonth ? `+${insight.closedThisMonth} mo` : undefined} label="Closed (sold/rent)" color="success.main" /></Grid>
            <Grid item xs={6} md={2.4}><Kpi value={insight.activePipeline} label="Active pipeline" /></Grid>
            <Grid item xs={6} md={2.4}><Kpi value={formatMoneyShort(insight.dealValueOpen)} label="Open value" color="warning.main" /></Grid>
            <Grid item xs={6} md={2.4}><Kpi value={insight.newCustomers.thisMonth} sub={`${insight.newCustomers.today} today`} label="New this month" /></Grid>
          </Grid>

          <Grid container spacing={2}>
            {/* stage distribution */}
            <Grid item xs={12} md={5}>
              <Typography variant="caption" color="text.secondary" fontWeight={700}>STAGE DISTRIBUTION</Typography>
              <Stack direction="row" flexWrap="wrap" gap={0.75} mt={1}>
                {Object.entries(insight.byStage).sort((a, b) => b[1] - a[1]).map(([st, n]) => (
                  <Chip key={st} size="small" label={`${STAGE_LABEL[st] ?? st}: ${n}`}
                    sx={{ bgcolor: STAGE_COLOR[st] ?? '#BDBDBD', color: '#fff', fontWeight: 600 }} />
                ))}
                {Object.keys(insight.byStage).length === 0 && <Typography variant="caption" color="text.disabled">No customers assigned</Typography>}
              </Stack>
              <Stack direction="row" spacing={3} mt={2}>
                <Box><Typography variant="caption" color="text.secondary">Visits (today / week / month)</Typography>
                  <Typography fontWeight={700}>{insight.visits.today} / {insight.visits.thisWeek} / {insight.visits.thisMonth}</Typography></Box>
                <Box><Typography variant="caption" color="text.secondary">New customers (today / week / month)</Typography>
                  <Typography fontWeight={700}>{insight.newCustomers.today} / {insight.newCustomers.thisWeek} / {insight.newCustomers.thisMonth}</Typography></Box>
              </Stack>
            </Grid>

            {/* today's actions */}
            <Grid item xs={12} md={4}>
              <Typography variant="caption" color="text.secondary" fontWeight={700}>WHAT TO DO TODAY ({insight.todayActions.length})</Typography>
              <Stack spacing={0.5} mt={1} sx={{ maxHeight: 190, overflowY: 'auto' }}>
                {insight.todayActions.length === 0 && <Typography variant="caption" color="text.disabled">Nothing due today 🎉</Typography>}
                {insight.todayActions.map((a, i) => (
                  <Stack key={i} direction="row" alignItems="center" spacing={1}
                    sx={{ p: 0.75, borderRadius: 1, bgcolor: a.overdue ? 'error.50' : 'grey.50', border: 1, borderColor: a.overdue ? 'error.light' : 'divider' }}>
                    <Chip size="small" label={a.type === 'followup' ? (STAGE_LABEL[a.stage] ?? a.stage) : (a.stage || 'task')}
                      sx={{ height: 18, fontSize: 10, bgcolor: a.type === 'followup' ? (STAGE_COLOR[a.stage] ?? '#5B8DB8') : '#8AA0B0', color: '#fff' }} />
                    <Typography variant="caption" noWrap title={a.title} sx={{ flex: 1 }}>{a.title}</Typography>
                    {a.overdue && <Typography variant="caption" color="error" fontWeight={700}>overdue</Typography>}
                  </Stack>
                ))}
              </Stack>
            </Grid>

            {/* follow-up schedule (next 14 days) */}
            <Grid item xs={12} md={3}>
              <Typography variant="caption" color="text.secondary" fontWeight={700}>FOLLOW-UP SCHEDULE (14d)</Typography>
              <Stack spacing={0.5} mt={1} sx={{ maxHeight: 190, overflowY: 'auto' }}>
                {insight.followSchedule.length === 0 && <Typography variant="caption" color="text.disabled">No upcoming follow-ups</Typography>}
                {insight.followSchedule.map((f) => (
                  <Stack key={f.date} direction="row" justifyContent="space-between" sx={{ px: 1, py: 0.5, borderRadius: 1, bgcolor: 'grey.50' }}>
                    <Typography variant="caption">{formatDate(f.date, { weekday: 'short', day: '2-digit', month: 'short' })}</Typography>
                    <Typography variant="caption" fontWeight={700}>{f.count}</Typography>
                  </Stack>
                ))}
              </Stack>
            </Grid>
          </Grid>
        </Paper>
      )}

      <Grid container spacing={2}>
        {/* weekly schedule */}
        <Grid item xs={12} md={8}>
          <Paper sx={{ p: 2 }}>
            <Typography variant="subtitle1" fontWeight={700} mb={1.5}>
              {t('sp.weekTable')}
            </Typography>
            <Stack direction="row" spacing={1} sx={{ overflowX: 'auto' }}>
              {data.week.map((d) => (
                <Box
                  key={d.date}
                  sx={{
                    minWidth: 120,
                    flex: 1,
                    border: 1,
                    borderColor: d.today ? 'primary.main' : 'divider',
                    bgcolor: d.today ? 'primary.50' : 'background.paper',
                    borderRadius: 2,
                    p: 1,
                  }}
                >
                  <Stack direction="row" justifyContent="space-between" sx={{ mb: 1, pb: 0.5, borderBottom: 1, borderColor: 'divider' }}>
                    <Typography variant="caption" fontWeight={700}>{d.label}</Typography>
                    <Typography variant="caption" color="text.secondary">{d.date}</Typography>
                  </Stack>
                  {d.inOffice && <Chip size="small" label={t('sp.officeDay')} sx={{ mb: 0.5, height: 18, fontSize: 10 }} color="info" />}
                  {d.items.length === 0 && !d.inOffice && (
                    <Typography variant="caption" color="text.disabled">—</Typography>
                  )}
                  {d.items.map((it, i) => (
                    <Box key={i} sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mb: 0.5 }}>
                      <Box component="span" role="img" aria-label={DOT_TITLE[it.status]} title={DOT_TITLE[it.status]}
                        sx={{ color: statusColor[it.status], fontSize: 11, fontWeight: 700, lineHeight: 1, width: 10, textAlign: 'center', flexShrink: 0 }}>
                        {statusIcon(DOT_STATUS[it.status])}
                      </Box>
                      <Typography variant="caption" noWrap title={`${it.name} · ${DOT_TITLE[it.status] ?? it.status}`}>{it.name}</Typography>
                    </Box>
                  ))}
                </Box>
              ))}
            </Stack>
            <Stack direction="row" spacing={2} mt={1.5}>
              {[['done', t('c.visited')], ['plan', t('sp.plan')], ['miss', t('sp.miss')]].map(([k, l]) => (
                <Stack key={k} direction="row" alignItems="center" spacing={0.5}>
                  <Box component="span" aria-hidden sx={{ color: statusColor[k], fontSize: 12, fontWeight: 700, lineHeight: 1 }}>{statusIcon(DOT_STATUS[k])}</Box>
                  <Typography variant="caption" color="text.secondary">{l}</Typography>
                </Stack>
              ))}
            </Stack>
          </Paper>
        </Grid>

        {/* pipeline donut */}
        <Grid item xs={12} md={4}>
          <Paper sx={{ p: 2, height: '100%' }}>
            <Typography variant="subtitle1" fontWeight={700} mb={1.5}>
              {ranged ? 'Agency Coverage' : t('sp.coverage')}
            </Typography>
            <Stack direction="row" alignItems="center" spacing={2}>
              <Box sx={{ width: 96, height: 96, borderRadius: '50%', background: donut, position: 'relative', flexShrink: 0, display: 'grid', placeItems: 'center' }}>
                <Box sx={{ width: 58, height: 58, bgcolor: 'background.paper', borderRadius: '50%', display: 'grid', placeItems: 'center' }}>
                  <Typography variant="subtitle2" fontWeight={700}>{pipeline.total}</Typography>
                </Box>
              </Box>
              <Stack spacing={0.5} flexGrow={1}>
                {([['#1C7A62', t('sp.coverPass'), pipeline.pass, 'pass'], ['#E8C77E', t('sp.coverPartial'), pipeline.partial, 'partial'], ['#E0E0E0', t('sp.coverNone'), pipeline.none, 'none']] as const).map(([c, l, v, slice]) => (
                  <Stack key={slice} direction="row" alignItems="center" spacing={1}>
                    <Box sx={{ width: 11, height: 11, borderRadius: 0.5, bgcolor: c }} />
                    <Typography variant="caption" flexGrow={1}>{l}</Typography>
                    {/* each slice opens its agencies, with the visits each had (2026-12-15, #47) */}
                    <Typography variant="caption" fontWeight={700}>
                      <Num n={v} bold label={`${l} agencies of ${sel.name}`} onClick={() => openRecords(sel.id, sel.name, 'coverage', l, v, slice)} />
                    </Typography>
                  </Stack>
                ))}
              </Stack>
            </Stack>
          </Paper>
        </Grid>
      </Grid>

      {/* leaderboard with filters */}
      <Paper sx={{ mt: 2 }}>
        <Box sx={{ p: 2, pb: 0 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2}>
            <Typography variant="subtitle1" fontWeight={700}>
              {t('sp.leaderboard')}
            </Typography>
            <Stack direction="row" spacing={1}>
              {filtersOn && (
                <Button
                  size="small"
                  variant="outlined"
                  onClick={handleResetFilters}
                >
                  Clear Filters
                </Button>
              )}
              <ExportPdfButton tableId="seller-perf-table" filename="seller-performance" title="Seller Performance" />
            </Stack>
          </Stack>

          {/* Filter controls */}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} mb={2}>
            {/* The name search moved to the page header (FR26). The date range stays here, beside
                the table it narrows. One search box, not two. */}
            <TextField
              size="small"
              type="date"
              label="Start Date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              InputLabelProps={{ shrink: true }}
              inputProps={{ max: endDate || undefined }}
              helperText={startDate && !endDate ? 'To today' : undefined}
              sx={{ minWidth: 150 }}
            />
            <TextField
              size="small"
              type="date"
              label="End Date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              InputLabelProps={{ shrink: true }}
              inputProps={{ min: startDate || undefined }}
              helperText={endDate && !startDate ? 'From the 1st of its month' : undefined}
              sx={{ minWidth: 150 }}
            />
            {/* every figure of the page for one agency (2026-12-15, #47) */}
            <Autocomplete
              size="small"
              options={agencyOptions}
              value={agency}
              onChange={(_, v) => setAgency(v)}
              inputValue={agencyQ}
              onInputChange={(_, v, reason) => { if (reason !== 'reset') setAgencyQ(v); }}
              filterOptions={(x) => x}
              getOptionLabel={(o) => `${o.name} (${o.code})`}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              sx={{ minWidth: 240 }}
              renderInput={(p) => <TextField {...p} label="Agency" placeholder="All agencies" />}
            />
            {/*
              Compare several sellers (owner, 2026-10-02). Picking nobody leaves this page exactly as
              it was: one seller's own figures below, and the leaderboard. Picking two or more adds a
              table above them with the same figures side by side.
            */}
            <TextField
              size="small"
              select
              label="Compare sellers"
              value={compareIds}
              onChange={(e) => {
                const v = e.target.value as unknown as string[];
                setCompareIds(typeof v === 'string' ? (v as string).split(',').filter(Boolean) : v);
              }}
              SelectProps={{
                multiple: true,
                renderValue: (sel) => {
                  const picked = sel as string[];
                  if (!picked.length) return 'Nobody';
                  return picked.length === 1
                    ? data.sellers.find((s) => s.id === picked[0])?.name ?? '1 seller'
                    : `${picked.length} sellers`;
                },
              }}
              sx={{ minWidth: 190 }}
              helperText={compareIds.length === 1 ? 'Pick one more to compare' : undefined}
            >
              {data.sellers.map((s) => (
                <MenuItem key={s.id} value={s.id}>{s.name} ({s.code})</MenuItem>
              ))}
            </TextField>
          </Stack>

          {/* The comparison itself. Shown only once there is something to compare. */}
          {(data.compare?.length ?? 0) >= 2 && (
            <Paper variant="outlined" sx={{ mb: 2, overflowX: 'auto' }}>
              <Stack direction="row" alignItems="center" spacing={1} sx={{ p: 1.5, pb: 0.5 }}>
                <Typography variant="subtitle2" fontWeight={700}>
                  Comparing {data.compare!.length} sellers
                </Typography>
                <Box sx={{ flexGrow: 1 }} />
                <Button size="small" onClick={() => setCompareIds([])}>Clear</Button>
              </Stack>
              <Typography variant="caption" color="text.secondary" sx={{ px: 1.5, pb: 1, display: 'block' }}>
                Same period and same targets as the single-seller figures below.
              </Typography>
              <Table size="small">
                <TableHead>
                  <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                    <TableCell>Seller</TableCell>
                    <TableCell align="right">Visits done</TableCell>
                    <TableCell align="right">Target</TableCell>
                    <TableCell align="right">Completion</TableCell>
                    <TableCell align="right">Agencies</TableCell>
                    <TableCell align="right">New agencies</TableCell>
                    <TableCell align="right">New target</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.compare!.map((c) => (
                    <TableRow key={c.employeeId} hover>
                      <TableCell><PersonChip name={c.name} sub={c.code} photoUrl={c.photoUrl} bold /></TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700 }}>
                        <Num n={c.visitsDone} bold label={`visits done by ${c.name}`} onClick={() => openRecords(c.employeeId, c.name, 'visits', 'Visits done', c.visitsDone)} />
                      </TableCell>
                      <TableCell align="right">{c.visitTarget}</TableCell>
                      <TableCell align="right">
                        <Chip size="small" variant="outlined"
                          color={c.completionPct >= 100 ? 'success' : c.completionPct >= 50 ? 'warning' : 'default'}
                          label={`${c.completionPct}%`} />
                      </TableCell>
                      <TableCell align="right">
                        <Num n={c.agencies} label={`agencies of ${c.name}`} onClick={() => openRecords(c.employeeId, c.name, 'agencies', 'Agencies assigned', c.agencies)} />
                      </TableCell>
                      <TableCell align="right">
                        <Num n={c.newAgencies} label={`new agencies of ${c.name}`} onClick={() => openRecords(c.employeeId, c.name, 'new_agencies', 'New agencies added', c.newAgencies)} />
                      </TableCell>
                      <TableCell align="right">{c.newAgencyTarget}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Paper>
          )}

          {/* Result count */}
          <Typography variant="caption" color="text.secondary" sx={{ mb: 1.5, display: 'block' }}>
            Showing {filteredLeaderboard.length} of {data.leaderboard.length} results
          </Typography>
        </Box>

        <Box sx={{ overflowX: 'auto' }}>
        <Table id="seller-perf-table" size="small">
          <TableHead>
            <TableRow>
              <TableCell>#</TableCell>
              <TableCell>{t('c.seller')}</TableCell>
              <TableCell align="right">{t('sp.visits')}</TableCell>
              <TableCell align="right">Agency</TableCell>
              <TableCell align="right">{t('sp.new')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {filteredLeaderboard.length > 0 ? (
              filteredLeaderboard.map((r) => (
                <TableRow key={r.employeeId} sx={{ bgcolor: r.me ? 'primary.50' : undefined }}>
                  <TableCell sx={{ fontWeight: 700, color: 'primary.main' }}>{r.rank}</TableCell>
                  <TableCell>
                    {/* the name shows that seller's own figures above (2026-12-15, #46) */}
                    <Stack direction="row" alignItems="center" spacing={1} component="button" type="button"
                      aria-label={`Show the figures of ${r.name}`}
                      onClick={() => { setSelId(r.employeeId); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                      sx={{ border: 0, p: 0, bgcolor: 'transparent', font: 'inherit', color: 'inherit', cursor: 'pointer', textAlign: 'left', '&:hover span': { textDecoration: 'underline' } }}>
                      <Avatar src={(r as any).user?.photoUrl || undefined} sx={{ width: 24, height: 24, fontSize: 11 }}>{initials(r.name)}</Avatar>
                      <span>{r.name}{r.me ? ` (${t('sp.you')})` : ''}</span>
                    </Stack>
                  </TableCell>
                  {/* and each number opens the records it counts (#46) */}
                  <TableCell align="right" sx={{ fontWeight: 700 }}>
                    <Num n={r.visitsDone} bold label={`visits done by ${r.name}`} onClick={() => openRecords(r.employeeId, r.name, 'visits', 'Visits done', r.visitsDone)} />
                  </TableCell>
                  <TableCell align="right">
                    <Num n={r.agencies} label={`agencies of ${r.name}`} onClick={() => openRecords(r.employeeId, r.name, 'agencies', 'Agencies assigned', r.agencies)} />
                  </TableCell>
                  <TableCell align="right">
                    <Num n={r.newAgencies} label={`new agencies of ${r.name}`} onClick={() => openRecords(r.employeeId, r.name, 'new_agencies', 'New agencies added', r.newAgencies)} />
                  </TableCell>
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell colSpan={5} sx={{ p: 0 }}>
                  {filtersOn
                    ? <EmptyState title="No matching sellers" message="Try a different name, or clear the filters." />
                    : <EmptyState title="No leaderboard data yet" message="Rankings appear once sellers complete visits this month." />}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
        </Box>
      </Paper>
      {records && (
        <SellerPerformanceRecords open={records} from={data.range?.from} to={data.range?.to} agencyId={data.agency?.id}
          onClose={() => setRecords(null)} />
      )}
    </Box>
  );
}
