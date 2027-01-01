import { useEffect, useMemo, useState, type PointerEvent, type ReactNode } from 'react';
import {
  Alert, Autocomplete, Box, Button, ButtonBase, Chip, LinearProgress, Paper, Popover, Stack, TextField, Tooltip, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import AssignmentLateRoundedIcon from '@mui/icons-material/AssignmentLateRounded';
import CalendarMonthRoundedIcon from '@mui/icons-material/CalendarMonthRounded';
import DragIndicatorRoundedIcon from '@mui/icons-material/DragIndicatorRounded';
import MoreVertRoundedIcon from '@mui/icons-material/MoreVertRounded';
import RestartAltRoundedIcon from '@mui/icons-material/RestartAltRounded';
import ListAltRoundedIcon from '@mui/icons-material/ListAltRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import UnfoldLessRoundedIcon from '@mui/icons-material/UnfoldLessRounded';
import UnfoldMoreRoundedIcon from '@mui/icons-material/UnfoldMoreRounded';
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip as ReTip, XAxis, YAxis } from 'recharts';
import { errMsg } from '../../api/client';
import {
  getAgencyCharts, type AgencyChart, type AgencyChartBar, type AgencyChartKey, type AgencyChartsAnswer, type ChartParts, type IntelFilters,
} from '../../api/intelligence';
import { useDebounced } from '../../hooks/useDebounced';
import { useDragOrder } from '../../hooks/useDragOrder';
import { usePageState } from '../../hooks/usePageState';
import { usePref } from '../../hooks/usePref';
import { isMoved, moveTo, savedOrder } from '../../utils/boxOrder';
import { formatMoney, formatMoneyShort } from '../../utils/format';
import {
  CHART_INFO, CHART_MAX_DAYS, TOO_LONG, UNDATED_CHARTS, barsToDraw, chartRangeOf, datesRangeOf, datesText, findKind, findOptions, firstFound,
  sameDates, type DrawnBar, type FindOption,
} from '../../utils/agencyCharts';
import type { PeriodChoice } from '../../utils/agencyScores';
import { businessToday } from '../../utils/today';
import DateRangeFilter from '../DateRangeFilter';
import { presetRange, type DateRange } from '../dateRangePresets';
import LoadError from '../LoadError';
import { MoveGrip, MoveMenu } from '../MoveHandle';
import StaffName from '../StaffName';
import { CardSkeleton } from '../Skeletons';
import { Empty, Section, num } from '../reportBlocks';
import { motionProps } from '../ui/chartMotion';
import { ChartKeys, NotesBox, drillOf } from '../intelligence/IntelBlocks';
import IntelFilterPanel, { LABELS } from '../intelligence/IntelFilterPanel';
import { RecordsDialog } from '../intelligence/IntelRecords';
import { filtersLine, type Drill } from '../intelligence/intelModel';
import NameTick from '../NameTick';

/**
 * The charts under Top performers on Agency Report & Score (owner, 2026-12-25: "add more graph same
 * style as top performer ... which agency we called ... and by which seller made the call ... visit
 * them, visit us, bring customer, see which projects ... how many sold, or holding by which project
 * and seller and price ... option to click on the figure and it will show me the report informations,
 * and i can communicate from here on the activities, and send tasks or reminder. show if report is
 * done or not").
 *
 * Owner's choices (2026-12-25): under Top performers, on the page's period, with a keyword box; one
 * colour a bar as Top performers, the sellers (and for a project the agencies) on hover; counted like
 * the Management Dashboard (GET /intelligence/agency-charts). So a bar opens the dashboard's records
 * of exactly what it counts (GET /intelligence/records), where each record shows whether its report
 * is written, and its row actions give the chat on the activity, a task or reminder for the seller, a
 * call, a visit or a note.
 *
 * Owner, 2026-12-26 (a screenshot of four of the boxes): "we can move the boxes of graph here up and
 * down, we can drag them from their location to rearrange the graph according to what we want to
 * see". Each box has a grip to drag it by (mouse, pen or finger) and a Move menu (up, down, top,
 * bottom); the order is the reader's own, kept in this browser like a table's columns, and Reset
 * order puts the boxes back. The same day the owner said activity was missing: a keyword left in the
 * search box narrows every chart without it showing, so the page now says which keyword is counted,
 * with a button to clear it.
 *
 * Owner, 2026-12-26 (a screenshot of the Calls and messages box): "search ... from this date to this
 * date for all the categories individually ... And 1 total for all or for single category ... when we
 * search it can find and bring us to where we was searching. We need to be able to search by filter".
 * Their choices: one From–To for every chart (the page's period until another is picked) and any box
 * its own, in its header; the dashboard's filters once for every chart; and Find, which marks the
 * agency or project in every chart of its kind - with its place when it is not among the ten - and
 * brings the reader to the first box it is in. The other bars stay.
 */
export default function AgencyActivityCharts({ period, periodText, handle }: { period: PeriodChoice; periodText: string; handle?: ReactNode }) {
  const today = businessToday();
  const pageRange = useMemo(() => chartRangeOf(period, today), [period, today]);
  // the page's period, while the charts can count it; else This Month, and the page says so
  const pageDates = useMemo<DateRange | null>(() => (pageRange.from === null ? null : { from: pageRange.from, to: pageRange.to }), [pageRange]);
  const defaultDates = useMemo(() => pageDates ?? presetRange('this_month'), [pageDates]);
  const [picked, setPicked] = usePageState<DateRange | null>('scoreReport.chartsDates', null);
  const allDates = picked ?? defaultDates;
  const range = useMemo(() => datesRangeOf(allDates, today), [allDates, today]);

  const [filters, setFilters] = usePageState<IntelFilters>('scoreReport.chartsFilters', {});
  const [boxDates, setBoxDates] = usePageState<Partial<Record<AgencyChartKey, DateRange>>>('scoreReport.chartsBoxDates', {});
  const [find, setFind] = usePageState('scoreReport.chartsFind', '');
  const [data, setData] = useState<{ ask: string; answer: AgencyChartsAnswer } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [again, setAgain] = useState(0);
  const [drill, setDrill] = usePageState<Drill | null>('scoreReport.chartsDrill', null, { step: true });
  const [drillDates, setDrillDates] = usePageState<DateRange | null>('scoreReport.chartsDrillDates', null);
  const [drillQ, setDrillQ] = usePageState('scoreReport.chartsDrillQ', '');
  const [drillPages, setDrillPages] = usePageState('scoreReport.chartsDrillPages', 1);
  const [narrowing, setNarrowing] = usePageState('scoreReport.chartsNarrowing', '');
  /**
   * The boxes showing every bar, not only the ten largest (owner, 2026-12-26: "add option in each
   * report graph that we could click to see more and see the full list of all time date report").
   * Kept with the page, so Back from a record opened out of one finds it still showing them all.
   */
  const [seeAll, setSeeAll] = usePageState<AgencyChartKey[]>('scoreReport.chartsAll', []);
  const showAll = (k: AgencyChartKey, on: boolean) => setSeeAll((l) => (on ? [...l.filter((x) => x !== k), k] : l.filter((x) => x !== k)));
  /** The charts the boxes counted on their own dates. */
  const [ownCharts, setOwnCharts] = useState<Partial<Record<AgencyChartKey, AgencyChart | null>>>({});
  /** The box just brought into view, outlined for a moment. */
  const [flash, setFlash] = useState<AgencyChartKey | null>(null);
  const [broughtTo, setBroughtTo] = useState('');

  // typing in Building, Unit, Customer or Search settles before the charts are read again
  const settledAsk = useDebounced(JSON.stringify(filters), 400);
  const settled = useMemo(() => JSON.parse(settledAsk) as IntelFilters, [settledAsk]);
  const keyword = (settled.q ?? '').trim();
  const base: IntelFilters | null = range.from === null ? null : { ...settled, from: range.from, to: range.to };
  const ask = base ? JSON.stringify({ base, find }) : '';
  const answer = data?.answer ?? null;
  const choices = answer?.choices ?? null;

  // the reader's order of the boxes, kept in this browser
  const [saved, setSaved] = usePref<string[]>('scoreReport.chartsOrder', []);
  const keys = useMemo(() => (answer?.charts ?? []).map((c) => c.key), [answer]);
  const order = useMemo(() => savedOrder<AgencyChartKey>(keys, saved), [keys, saved]);
  const drag = useDragOrder<AgencyChartKey>({ order, onDone: setSaved });
  const byKey = useMemo(() => new Map((answer?.charts ?? []).map((c) => [c.key, c])), [answer]);
  const moveBox = (key: AgencyChartKey, to: number) => setSaved(moveTo(order, key, to));
  /** What each box shows: the charts' answer, or the box's own when it has its own dates. */
  const shown = useMemo(
    () => new Map(keys.map((k) => [k, boxDates[k] ? ownCharts[k] ?? null : byKey.get(k) ?? null])),
    [keys, boxDates, ownCharts, byKey],
  );

  useEffect(() => {
    if (!base) { setData(null); return undefined; }
    const ctl = new AbortController();
    setLoading(true); setError('');
    getAgencyCharts(base, ctl.signal, { find })
      .then((d) => setData({ ask, answer: d }))
      .catch((e) => { if (!ctl.signal.aborted) setError(errMsg(e)); })
      .finally(() => { if (!ctl.signal.aborted) setLoading(false); });
    return () => ctl.abort();
    // `ask` is `base` and `find` in one string, so a new object with the same filters does not read again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask, again]);

  /** Scroll a box into view and outline it for a moment. */
  const bringTo = (k: AgencyChartKey) => {
    document.querySelector<HTMLElement>(`[data-drag-key="${k}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setFlash(k);
    window.setTimeout(() => setFlash((f) => (f === k ? null : f)), 2400);
  };
  // a new find brings the reader to the first box it is in, once its answer is here
  const kind = findKind(find);
  const ready = !!find && data?.ask === ask && !loading;
  useEffect(() => {
    if (!ready || broughtTo === find) return;
    setBroughtTo(find);
    const k = firstFound(drag.order, shown);
    if (k) window.setTimeout(() => bringTo(k), 50);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, find]);

  const options = useMemo(() => findOptions(choices), [choices]);
  const findOption: FindOption | null = !find ? null
    : options.find((o) => o.key === find) ?? { key: find, by: kind ?? 'agency', label: find.slice(find.indexOf(':') + 1) };

  const setPart = (part: IntelFilters) => {
    const { from, to, ...rest } = part;
    if (from !== undefined || to !== undefined) {
      const r = { from: from ?? allDates.from, to: to ?? allDates.to };
      setPicked(sameDates(r, defaultDates) ? null : r);
    }
    if (Object.keys(rest).length) setFilters((f) => ({ ...f, ...rest }));
  };
  const clearAll = () => { setFilters({}); setPicked(null); };
  const setOwnDates = (k: AgencyChartKey, r: DateRange | null) => setBoxDates((d) => {
    const next = { ...d };
    if (!r || sameDates(r, allDates)) delete next[k]; else next[k] = r;
    return next;
  });
  const onOwnChart = (k: AgencyChartKey, c: AgencyChart | null) => setOwnCharts((m) => (m[k] === c ? m : { ...m, [k]: c }));

  const datesWords = (r: DateRange) => (sameDates(r, pageDates) ? periodText : datesText(r));
  const filterWords = filtersLine({ ...settled, from: '', to: '' }, choices, LABELS);
  const open = (d: Drill, words: string, dates: DateRange) => {
    setDrillQ(''); setDrillPages(1); setNarrowing(words); setDrillDates(dates); setDrill(d);
  };
  // every list a box opens holds only what the box counts (Drill.chart), so it has the box's numbers
  const openBar = (c: AgencyChart, b: AgencyChartBar, dates: DateRange) => open(
    { ...drillOf(c.figure, `${CHART_INFO[c.key].title}: ${b.label}`, c.figureKey, c.by === 'agency' ? { agencyId: b.key } : { project: b.key }), chart: c.key },
    [`${c.by === 'agency' ? 'Agency' : 'Project'}: ${b.label}`, datesWords(dates), filterWords].filter(Boolean).join(' · '),
    dates,
  );
  // every record the box counts, with its date, time and report: the full list behind its number
  const openAll = (c: AgencyChart, dates: DateRange) => open(
    { ...drillOf(c.figure, `${CHART_INFO[c.key].title}: every record`, c.figureKey), chart: c.key },
    [datesWords(dates), filterWords].filter(Boolean).join(' · '),
    dates,
  );
  const openMissing = (c: AgencyChart, dates: DateRange) => open(
    { ...drillOf(c.figure, `${CHART_INFO[c.key].title}: report not written`, 'no_report'), chart: c.key },
    [datesWords(dates), filterWords].filter(Boolean).join(' · '),
    dates,
  );
  const drillBase: IntelFilters | null = drillDates ? { ...settled, ...drillDates } : base;

  // where the find is, box by box in the reader's order: each one brings the reader to its box
  const findBoxes = kind && ready ? drag.order.filter((k) => byKey.get(k)?.by === kind) : [];

  return (
    <Section
      handle={handle}
      title="Activity and sales by agency"
      hint={`Calls, visits, customers, sales and holds, and who did each. Every box counts the dates below, or its own: press the dates in a box to change them for it alone. Hover a bar for the sellers; press it for the records: whether the report is written, the chat on the activity, and a task or reminder for the seller.`}
      right={(
        <Autocomplete size="small" options={options} value={findOption} loading={!answer}
          groupBy={(o) => (o.by === 'agency' ? 'Agencies' : 'Projects')}
          getOptionLabel={(o) => o.label} isOptionEqualToValue={(a, b) => a.key === b.key}
          onChange={(_, o) => { setBroughtTo(''); setFind(o?.key ?? ''); }}
          sx={{ width: { xs: '100%', sm: 320 }, whiteSpace: 'normal' }}
          renderInput={(p) => (
            <TextField {...p} label="Find an agency or project" placeholder="Type a name"
              InputProps={{ ...p.InputProps, startAdornment: <><SearchRoundedIcon fontSize="small" sx={{ color: 'text.secondary', ml: 0.5 }} />{p.InputProps.startAdornment}</> }} />
          )} />
      )}
    >
      {/* the dashboard's filters, once for every chart: the dates of every box, agency, salesperson, team, project, activity, statuses and words */}
      <IntelFilterPanel key={`${defaultDates.from}|${defaultDates.to}`}
        filters={{ ...filters, from: allDates.from, to: allDates.to }} set={setPart} clear={clearAll} defaultRange={defaultDates} choices={choices} />
      {!picked && pageRange.problem && (
        <Alert severity="info" variant="outlined" sx={{ mb: 1.25, borderRadius: 2 }}>
          {pageRange.problem === TOO_LONG
            ? `The page's period, ${periodText}, is longer than these charts count (${CHART_MAX_DAYS} days at a time), so they count ${datesText(defaultDates)}.`
            : `The page's period has not started yet, so these charts count ${datesText(defaultDates)}.`}
          {' '}Pick other dates for them above.
        </Alert>
      )}
      {range.problem ? (
        <Alert severity="info" variant="outlined" sx={{ borderRadius: 2 }}>{range.problem}</Alert>
      ) : (
        <>
          {error && <LoadError what="the charts" error={error} onRetry={() => setAgain((n) => n + 1)} />}
          {keyword && (
            // a keyword narrows every chart: said where it cannot be missed, with the way back to everything
            <Alert severity="info" variant="outlined" sx={{ mb: 1.25, borderRadius: 2 }}
              action={<Button color="inherit" size="small" onClick={() => setFilters((f) => ({ ...f, q: '' }))}>Clear</Button>}>
              Only the records that mention &ldquo;{keyword}&rdquo; are counted in these charts. Clear the search to count everything in {datesWords(allDates)}.
            </Alert>
          )}
          {find && findOption && (
            <FoundLine label={findOption.label} kind={kind} boxes={findBoxes} shown={shown} ready={ready}
              onGo={bringTo} onClear={() => { setFind(''); setBroughtTo(''); }} />
          )}
          {answer && <NotesBox notes={answer.notes} />}
          {loading && answer && <LinearProgress sx={{ mb: 1 }} />}
          {!answer && loading ? <CardSkeleton count={4} height={220} /> : answer && (
            <>
              <Stack direction="row" alignItems="center" flexWrap="wrap" columnGap={1} sx={{ mb: 1 }}>
                <Typography variant="caption" color="text.secondary" sx={{ '& svg': { fontSize: 16, verticalAlign: 'text-bottom' } }}>
                  Move a box up or down by dragging its <DragIndicatorRoundedIcon aria-hidden />, or with its <MoreVertRoundedIcon aria-hidden /> menu. The order is kept in this browser.
                </Typography>
                {isMoved(keys, order) && (
                  <Button size="small" startIcon={<RestartAltRoundedIcon />} onClick={() => setSaved([])}>Reset order</Button>
                )}
                {Object.keys(boxDates).length > 0 && (
                  <Button size="small" startIcon={<CalendarMonthRoundedIcon />} onClick={() => setBoxDates({})}>Same dates in every box</Button>
                )}
              </Stack>
              <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' } }}>
                {drag.order.map((k, i) => {
                  const c = byKey.get(k);
                  return c ? (
                    <ChartBox key={k} chartKey={k} main={c} own={boxDates[k] ?? null} allDates={range.from ? { from: range.from, to: range.to } : allDates}
                      filters={settled} find={find} again={again} today={today} keyword={keyword} findKind={kind}
                      onOwnDates={(r) => setOwnDates(k, r)} onOwnChart={(oc) => onOwnChart(k, oc)}
                      onBar={openBar} onMissing={openMissing} onAllRecords={openAll} flash={flash === k}
                      all={seeAll.includes(k)} onAll={(on) => showAll(k, on)}
                      place={i} count={drag.order.length} dragging={drag.dragging === k}
                      onGrab={(e) => drag.start(k, e)} onMove={(to) => moveBox(k, to)} />
                  ) : null;
                })}
              </Box>
            </>
          )}
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.25 }}>
            Counted like the Management Dashboard, so they can read lower than Top performers and the table below: those also count the records imported from the old system (Venio and Excel), and more kinds of worked plan as visits we made.
            A call or visit is credited to every seller on it, and a sale to its seller and its closer, so the sellers of a bar can add up to more than the bar.
            The ten largest bars of each chart are shown, and the one you find after them when it ranks lower; press the line under a box (See all) to add every agency or project to it, and Open all records lists every record it counts, with its date, time and report. The filters narrow every chart.
          </Typography>
        </>
      )}

      {drillBase && (
        <RecordsDialog drill={drill} base={drillBase} search={drillQ} onSearch={setDrillQ} pages={drillPages} onPages={setDrillPages}
          narrowing={narrowing} onClose={() => setDrill(null)} onChanged={() => setAgain((n) => n + 1)} />
      )}
    </Section>
  );
}

/** Where the agency or project looked for is: a chip per box of its kind, its place and figure, each bringing the reader to its box. */
function FoundLine({ label, kind, boxes, shown, ready, onGo, onClear }: {
  label: string; kind: 'agency' | 'project' | null; boxes: AgencyChartKey[]; shown: ReadonlyMap<AgencyChartKey, AgencyChart | null>;
  ready: boolean; onGo: (k: AgencyChartKey) => void; onClear: () => void;
}) {
  const found = boxes.filter((k) => shown.get(k)?.found);
  return (
    <Paper variant="outlined" role="status" aria-label={`Where ${label} is in the charts`}
      sx={{ p: 1.25, mb: 1.25, borderRadius: 2, borderColor: 'warning.main' }}>
      <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
        <Typography variant="body2" fontWeight={800} sx={{ mr: 0.5 }}>{label}</Typography>
        {!ready ? <Typography variant="body2" color="text.secondary">Looking for it in the charts…</Typography> : (
          <>
            {boxes.map((k) => {
              const c = shown.get(k);
              const f = c?.found;
              const info = CHART_INFO[k];
              return f ? (
                <Chip key={k} size="small" color="warning" clickable onClick={() => onGo(k)} sx={{ fontWeight: 700 }}
                  label={`${info.title}: ${num(f.bar.value)}${info.money && f.bar.amount ? ` · ${formatMoneyShort(f.bar.amount)}` : ''} · #${num(f.rank)} of ${num(c!.barsTotal)}`} />
              ) : (
                <Chip key={k} size="small" variant="outlined" clickable onClick={() => onGo(k)} label={`${info.title}: none`} />
              );
            })}
            {!found.length && (
              <Typography variant="body2" color="text.secondary">
                Nothing in these charts for these dates and filters{kind === 'project' ? ' with this project' : ''}.
              </Typography>
            )}
          </>
        )}
        <Box sx={{ flex: 1 }} />
        <Button size="small" onClick={onClear}>Clear</Button>
      </Stack>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
        {kind === 'project' ? 'Marked in the charts by project.' : 'Marked in the charts by agency.'} Press a box&apos;s name to go to it; its bar is in orange.
      </Typography>
    </Paper>
  );
}

interface BoxProps {
  chartKey: AgencyChartKey;
  /** The chart as the charts' dates count it. */
  main: AgencyChart;
  /** The box's own dates, or null for the charts' dates. */
  own: DateRange | null;
  allDates: DateRange;
  filters: IntelFilters;
  find: string;
  findKind: 'agency' | 'project' | null;
  again: number;
  today: string;
  keyword: string;
  onOwnDates: (r: DateRange | null) => void;
  onOwnChart: (c: AgencyChart | null) => void;
  onBar: (c: AgencyChart, b: AgencyChartBar, dates: DateRange) => void;
  onMissing: (c: AgencyChart, dates: DateRange) => void;
  /** Every record the box counts. */
  onAllRecords: (c: AgencyChart, dates: DateRange) => void;
  /** Every bar, not only the ten largest. */
  all: boolean;
  onAll: (on: boolean) => void;
  flash: boolean;
  place: number;
  count: number;
  dragging: boolean;
  onGrab: (e: PointerEvent<HTMLElement>) => void;
  onMove: (to: number) => void;
}

/** One box: the chart on the charts' dates, or read on its own when the box has its own dates. */
function ChartBox(p: BoxProps) {
  const { chartKey, main, own, filters, find, again, today } = p;
  const ownRange = useMemo(() => (own ? datesRangeOf(own, today) : null), [own, today]);
  const params: IntelFilters | null = own && ownRange?.from ? { ...filters, from: ownRange.from, to: ownRange.to } : null;
  const ask = params ? JSON.stringify({ params, find, again }) : '';
  const [res, setRes] = useState<{ ask: string; chart: AgencyChart | null; error: string } | null>(null);
  useEffect(() => {
    if (!params) return undefined;
    const ctl = new AbortController();
    getAgencyCharts(params, ctl.signal, { find, only: chartKey })
      .then((a) => setRes({ ask, chart: a.charts.find((c) => c.key === chartKey) ?? null, error: '' }))
      .catch((e) => { if (!ctl.signal.aborted) setRes({ ask, chart: null, error: errMsg(e) }); });
    return () => ctl.abort();
    // `ask` holds everything the box is read for
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask]);
  const loading = !!params && res?.ask !== ask;
  // while its own dates are read again, the box keeps what it showed
  const ownChart = own ? res?.chart ?? null : null;
  const { onOwnChart } = p;
  const settledOwn = own && !loading ? ownChart : null;
  useEffect(() => { onOwnChart(settledOwn); }, [settledOwn]); // eslint-disable-line react-hooks/exhaustive-deps
  const chart = own ? ownChart : main;
  const dates = own && ownRange?.from ? { from: ownRange.from, to: ownRange.to } : p.allDates;

  // See all: the same box read again with every bar, on the dates it counts
  const allParams: IntelFilters | null = !p.all ? null : own ? params : { ...filters, from: p.allDates.from, to: p.allDates.to };
  const allAsk = allParams ? JSON.stringify({ allParams, find, again }) : '';
  const [full, setFull] = useState<{ ask: string; chart: AgencyChart | null; error: string } | null>(null);
  useEffect(() => {
    if (!allParams) return undefined;
    const ctl = new AbortController();
    getAgencyCharts(allParams, ctl.signal, { find, only: chartKey, all: true })
      .then((a) => setFull({ ask: allAsk, chart: a.charts.find((c) => c.key === chartKey) ?? null, error: '' }))
      .catch((e) => { if (!ctl.signal.aborted) setFull({ ask: allAsk, chart: null, error: errMsg(e) }); });
    return () => ctl.abort();
    // `allAsk` holds everything the full box is read for
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allAsk]);
  const fullReady = !!allParams && full?.ask === allAsk;
  const fullChart = fullReady ? full?.chart ?? null : null;
  return (
    <ChartCard {...p} chart={fullChart ?? chart} dates={dates}
      loading={loading || (!!allParams && !fullReady)}
      error={own && res?.ask === ask ? res.error : fullReady && full?.error ? `every bar: ${full.error}` : ''}
      problem={own ? ownRange?.problem ?? null : null} />
  );
}

function ChartCard({
  chartKey, chart, own, dates, allDates, loading, error, problem, keyword, findKind: kind, onOwnDates, onBar, onMissing, onAllRecords, flash,
  all, onAll, place, count, dragging, onGrab, onMove,
}: BoxProps & { chart: AgencyChart | null; dates: DateRange; loading: boolean; error: string; problem: string | null }) {
  const theme = useTheme();
  // on a phone the names get less room, so the bars still have some
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const info = CHART_INFO[chartKey];
  const money = !!info.money;
  const fmt = (b: AgencyChartBar) => (money && b.amount ? `${num(b.value)} · ${formatMoneyShort(b.amount)}` : num(b.value));
  const found = chart?.found ?? null;
  // `tag` is the label at the end of the bar: the count, and the money where the chart counts money;
  // the bar looked for, below the ten, is named with its place
  const rows = chart ? barsToDraw(chart).map((b) => ({ ...b, name: b.rank > chart.bars.length ? `#${b.rank} ${b.label}` : b.label, tag: fmt(b) })) : [];
  const isFound = (b: DrawnBar) => !!found && b.key === found.bar.key;
  const things = chart?.by === 'project' ? 'projects' : 'agencies';
  const undated = UNDATED_CHARTS.includes(chartKey);
  return (
    <Paper variant="outlined" data-drag-key={chartKey}
      sx={{
        p: 1.5, borderRadius: 2, minWidth: 0, scrollMarginTop: 90, transition: 'box-shadow .15s, outline-color .15s',
        ...(flash ? { outline: `3px solid ${theme.palette.warning.main}`, outlineOffset: 2 } : {}),
        // the held box is solid, so what it passes over does not show through it
        ...(dragging ? {
          outline: `2px solid ${theme.palette.primary.main}`, boxShadow: theme.shadows[8], position: 'relative', zIndex: 2,
          bgcolor: 'background.paper', backdropFilter: 'none',
        } : {}),
      }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1} sx={{ mb: 0.75 }}>
        <MoveGrip label={info.title} place={place} count={count} dragging={dragging} onGrab={onGrab} onMove={onMove} sx={{ ml: -0.75, mt: -0.25 }} />
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography component="h3" sx={{ fontSize: 17, fontWeight: 800, lineHeight: 1.25 }}>{info.title}</Typography>
          <Typography variant="caption" color="text.secondary" component="p">{info.hint}</Typography>
        </Box>
        <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
          {chart && chart.total > 0 ? (
            // the number opens what it counts, as a figure on the dashboard does
            <Tooltip title="Open every record this box counts">
              <ButtonBase onClick={() => onAllRecords(chart, dates)} aria-label={`Open all ${num(chart.total)} records of ${info.title}`}
                sx={{ fontSize: 20, fontWeight: 800, lineHeight: 1.1, borderRadius: 1, px: 0.5, '&:hover': { color: 'primary.main', textDecoration: 'underline' } }}>
                {num(chart.total)}
              </ButtonBase>
            </Tooltip>
          ) : <Typography sx={{ fontSize: 20, fontWeight: 800, lineHeight: 1.1 }}>{chart ? num(chart.total) : '—'}</Typography>}
          {money && chart?.amount != null && <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{formatMoney(chart.amount)}</Typography>}
        </Box>
        <MoveMenu label={info.title} place={place} count={count} onMove={onMove} sx={{ mr: -0.75, mt: -0.25 }} />
      </Stack>
      <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
        {undated
          ? <Chip size="small" variant="outlined" icon={<CalendarMonthRoundedIcon />} label="On the deal board now" />
          : <BoxDates title={info.title} own={own} dates={dates} allDates={allDates} onChange={onOwnDates} />}
        {!!chart?.reportsMissing && (
          <Chip size="small" color="warning" variant="outlined" icon={<AssignmentLateRoundedIcon />} clickable onClick={() => onMissing(chart, dates)} sx={{ fontWeight: 600 }}
            label={`${num(chart.reportsMissing)} report${chart.reportsMissing === 1 ? '' : 's'} not written yet`} />
        )}
      </Stack>
      {loading && <LinearProgress sx={{ mb: 1 }} />}
      {problem ? <Alert severity="info" variant="outlined" sx={{ borderRadius: 2 }}>{problem}</Alert>
        : error ? (
          // a See all that could not be read can always go back to the ten
          <Alert severity="error" variant="outlined" sx={{ borderRadius: 2 }}
            action={all ? <Button size="small" color="inherit" onClick={() => onAll(false)}>Show the 10 largest</Button> : undefined}>
            The box could not be counted: {error}
          </Alert>
        )
        : !chart ? <CardSkeleton count={1} height={140} />
        : !rows.length ? <Empty>Nothing in these dates{chart.by === 'project' ? ' with a project' : ''}{keyword ? ` that mentions “${keyword}”` : ''}.</Empty> : (
        <>
          <Box sx={all && rows.length > 16 ? { maxHeight: 560, overflowY: 'auto', overscrollBehavior: 'contain', pr: 0.5 } : undefined}>
          <Box sx={{ height: Math.max(140, rows.length * 30 + 30) }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rows} layout="vertical" margin={{ top: 0, right: money ? (phone ? 64 : 72) : 30, bottom: 0, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} tickFormatter={(v) => num(Number(v))} />
                {/* two lines at most a name, cut with "…" - recharts' own wrapping ran long names into the next bar's (owner, 2026-12-30) */}
                <YAxis type="category" dataKey="name" width={phone ? 104 : 150} interval={0}
                  tick={(t) => <NameTick {...t} maxWidth={phone ? 96 : 142} fontSize={phone ? 10 : 11} fill={theme.palette.text.secondary} fontFamily={String(theme.typography.fontFamily ?? '')} shorten />} />
                <ReTip cursor={{ fill: theme.palette.action.hover }} content={<BarTip chart={chart} />} />
                <Bar {...motionProps(0)} dataKey="value" fill={theme.palette.primary.main} radius={[0, 4, 4, 0]}
                  cursor="pointer" onClick={(_, i) => { const b = rows[i]; if (b) onBar(chart, b, dates); }}>
                  {/* one colour a bar, as Top performers - but the one looked for stands out */}
                  {rows.map((b) => <Cell key={b.key} fill={isFound(b) ? theme.palette.warning.main : theme.palette.primary.main} />)}
                  <LabelList dataKey="tag" position="right" style={{ fontSize: 11, fill: theme.palette.text.secondary }} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </Box>
          </Box>
          <ChartKeys label={info.title} items={rows.map((b) => ({ id: b.key, text: `${b.name}: ${fmt(b)}`, count: b.value, onClick: () => onBar(chart, b, dates) }))} />
          <Stack direction="row" alignItems="center" columnGap={1} rowGap={0.25} flexWrap="wrap" sx={{ mt: 0.5 }}>
            {all || chart.barsTotal > chart.bars.length ? (
              // the line itself opens every agency in the box, and closes it to the ten again (owner, pointing at it
              // on a phone, 2026-12-29: "if we click on this we can see more and the data will add to this report view";
              // 2026-12-30: "when you click here you can see more data all data or close it again")
              <ButtonBase onClick={() => onAll(!all)} aria-expanded={all}
                aria-label={all ? `${info.title}: show the ten largest` : `${info.title}: see all ${num(chart.barsTotal)} ${things}`}
                sx={{
                  flex: '1 1 200px', justifyContent: 'flex-start', textAlign: 'left', gap: 0.5, minHeight: 36, px: 0.5, mx: -0.5, borderRadius: 1,
                  color: 'primary.main', '&:hover .see-all, &:focus-visible .see-all': { textDecoration: 'underline' },
                }}>
                {all ? <UnfoldLessRoundedIcon fontSize="small" /> : <UnfoldMoreRoundedIcon fontSize="small" />}
                <Typography variant="caption" component="span" sx={{ color: 'text.secondary', lineHeight: 1.35 }}>
                  {!all
                    ? `The ${num(chart.bars.length)} largest of ${num(chart.barsTotal)} ${things}${found && found.rank > chart.bars.length ? `, and ${found.bar.label} at #${num(found.rank)}` : ''}.`
                    : chart.bars.length >= chart.barsTotal ? `All ${num(chart.barsTotal)} ${things}, largest first.` : `Reading all ${num(chart.barsTotal)} ${things}…`}{' '}
                  <Box component="span" className="see-all" sx={{ color: 'primary.main', fontWeight: 700, whiteSpace: 'nowrap' }}>
                    {all ? 'Show the 10 largest' : `See all ${num(chart.barsTotal)}`}
                  </Box>
                </Typography>
              </ButtonBase>
            ) : (
              <Typography variant="caption" color="text.secondary" component="p" sx={{ flex: '1 1 200px' }}>
                {`${num(chart.barsTotal)} ${chart.barsTotal === 1 ? things.replace(/ies$/, 'y').replace(/s$/, '') : things}.`}
              </Typography>
            )}
            <Button size="small" startIcon={<ListAltRoundedIcon />} onClick={() => onAllRecords(chart, dates)}
              aria-label={`${info.title}: open all ${num(chart.total)} records`}>
              Open all records
            </Button>
          </Stack>
        </>
      )}
      {chart && kind === chart.by && !found && !problem && (
        <Typography variant="caption" color="warning.main" component="p" fontWeight={600} sx={{ mt: 0.5 }}>
          The {kind === 'agency' ? 'agency' : 'project'} you are looking for has nothing in this box for these dates.
        </Typography>
      )}
    </Paper>
  );
}

/** The dates a box counts: the charts' (outlined), or its own (filled), changed for this box alone. */
function BoxDates({ title, own, dates, allDates, onChange }: {
  title: string; own: DateRange | null; dates: DateRange; allDates: DateRange; onChange: (r: DateRange | null) => void;
}) {
  const [at, setAt] = useState<HTMLElement | null>(null);
  return (
    <>
      <Chip size="small" icon={<CalendarMonthRoundedIcon />} clickable onClick={(e) => setAt(e.currentTarget)}
        color={own ? 'primary' : 'default'} variant={own ? 'filled' : 'outlined'} sx={{ fontWeight: 600 }}
        label={own ? `Own dates: ${datesText(own)}` : datesText(dates)} aria-label={`${title} counts ${datesText(own ?? dates)}. Change the dates of this box`} />
      {/* solid, not the theme's glass: the bars behind it would show through the dates */}
      <Popover open={!!at} anchorEl={at} onClose={() => setAt(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        slotProps={{ paper: { sx: { bgcolor: 'background.paper', backdropFilter: 'none', WebkitBackdropFilter: 'none' } } }}>
        <Box sx={{ p: 1.5, maxWidth: 440 }}>
          <Typography variant="subtitle2" fontWeight={800}>Dates of {title}</Typography>
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 1 }}>
            For this box alone; the other boxes keep {datesText(allDates)}.
          </Typography>
          <DateRangeFilter value={own ?? dates} onChange={(r) => onChange(r)} />
          <Stack direction="row" gap={1} sx={{ mt: 1.25 }}>
            {own && <Button size="small" startIcon={<RestartAltRoundedIcon />} onClick={() => { onChange(null); setAt(null); }}>Same dates as the other boxes</Button>}
            <Box sx={{ flex: 1 }} />
            <Button size="small" variant="contained" onClick={() => setAt(null)}>Done</Button>
          </Stack>
        </Box>
      </Popover>
    </>
  );
}

/** Who is behind a bar: its sellers, and for a project its agencies, with the count and the money. */
function BarTip({ chart, active, payload }: { chart: AgencyChart; active?: boolean; payload?: { payload?: AgencyChartBar }[] }) {
  const b = payload?.[0]?.payload;
  if (!active || !b) return null;
  const info = CHART_INFO[chart.key];
  const split = (info.extra ?? []).filter(([k]) => (b.extra[k] ?? 0) > 0).map(([k, w]) => `${w} ${num(b.extra[k])}`).join(' · ');
  return (
    // solid, not the theme's glass: the axis names behind it would show through the words
    <Paper elevation={6} sx={{ p: 1.25, maxWidth: 320, borderRadius: 1.5, bgcolor: 'background.paper', backdropFilter: 'none', WebkitBackdropFilter: 'none' }}>
      <Typography variant="subtitle2" fontWeight={800} sx={{ overflowWrap: 'anywhere' }}>{b.label}</Typography>
      <Typography variant="body2" color="primary.main" fontWeight={700}>{info.measure}: {num(b.value)}</Typography>
      {split && <Typography variant="caption" color="text.secondary" component="p">{split}</Typography>}
      {info.money && b.amount != null && <Typography variant="body2">{info.money}: {formatMoney(b.amount)}</Typography>}
      {b.reportsMissing != null && (
        <Typography variant="caption" component="p" color={b.reportsMissing ? 'warning.main' : 'success.main'} fontWeight={600}>
          {b.reportsMissing ? `Report not written: ${num(b.reportsMissing)}` : 'Every report written'}
        </Typography>
      )}
      <PartList title="Sellers" parts={b.sellers} money={!!info.money} people />
      {b.agencies && <PartList title="Agencies" parts={b.agencies} money={!!info.money} />}
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>Press the bar for the records.</Typography>
    </Paper>
  );
}

/** The sellers (each with their face, keyed by employee id) or the agencies inside one bar. */
function PartList({ title, parts, money, people = false }: { title: string; parts: ChartParts; money: boolean; people?: boolean }) {
  if (!parts.parts.length) return null;
  return (
    <Box sx={{ mt: 0.75 }}>
      <Typography variant="caption" fontWeight={700} color="text.secondary">{title}</Typography>
      {parts.parts.map((p) => (
        <Stack key={p.id} direction="row" justifyContent="space-between" alignItems="center" gap={2} sx={people ? { py: 0.15 } : undefined}>
          {people
            ? <StaffName name={p.label} employeeId={p.id} size={18} variant="caption" />
            : <Typography variant="caption" sx={{ overflowWrap: 'anywhere' }}>{p.label}</Typography>}
          <Typography variant="caption" fontWeight={700} sx={{ whiteSpace: 'nowrap' }}>
            {num(p.value)}{money && p.amount ? ` · ${formatMoneyShort(p.amount)}` : ''}
          </Typography>
        </Stack>
      ))}
      {parts.more && <Typography variant="caption" color="text.secondary">and {num(parts.more.count)} more ({num(parts.more.value)})</Typography>}
    </Box>
  );
}
