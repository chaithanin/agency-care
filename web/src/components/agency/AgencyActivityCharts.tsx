import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import {
  Alert, Box, Button, Chip, IconButton, LinearProgress, ListItemIcon, ListItemText, Menu, MenuItem, Paper, Stack, Tooltip, Typography,
  useMediaQuery, useTheme,
} from '@mui/material';
import AssignmentLateRoundedIcon from '@mui/icons-material/AssignmentLateRounded';
import DragIndicatorRoundedIcon from '@mui/icons-material/DragIndicatorRounded';
import MoreVertRoundedIcon from '@mui/icons-material/MoreVertRounded';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import VerticalAlignTopRoundedIcon from '@mui/icons-material/VerticalAlignTopRounded';
import VerticalAlignBottomRoundedIcon from '@mui/icons-material/VerticalAlignBottomRounded';
import RestartAltRoundedIcon from '@mui/icons-material/RestartAltRounded';
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip as ReTip, XAxis, YAxis } from 'recharts';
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
import { CHART_INFO, chartRangeOf } from '../../utils/agencyCharts';
import type { PeriodChoice } from '../../utils/agencyScores';
import { businessToday } from '../../utils/today';
import LoadError from '../LoadError';
import SearchField from '../SearchField';
import { CardSkeleton } from '../Skeletons';
import { Empty, Section, num } from '../reportBlocks';
import { motionProps } from '../ui/chartMotion';
import { ChartKeys, NotesBox, drillOf } from '../intelligence/IntelBlocks';
import { RecordsDialog } from '../intelligence/IntelRecords';
import type { Drill } from '../intelligence/intelModel';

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
 */
export default function AgencyActivityCharts({ period, periodText }: { period: PeriodChoice; periodText: string }) {
  const range = useMemo(() => chartRangeOf(period, businessToday()), [period]);
  const [search, setSearch] = usePageState('scoreReport.chartsQ', '');
  const q = useDebounced(search, 400);
  const [data, setData] = useState<AgencyChartsAnswer | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [again, setAgain] = useState(0);
  const [drill, setDrill] = usePageState<Drill | null>('scoreReport.chartsDrill', null);
  const [drillQ, setDrillQ] = usePageState('scoreReport.chartsDrillQ', '');
  const [drillPages, setDrillPages] = usePageState('scoreReport.chartsDrillPages', 1);
  const [narrowing, setNarrowing] = usePageState('scoreReport.chartsNarrowing', '');

  const keyword = q.trim();
  const base: IntelFilters | null = range.from === null ? null : { from: range.from, to: range.to, q: keyword };

  // the reader's order of the boxes, kept in this browser
  const [saved, setSaved] = usePref<string[]>('scoreReport.chartsOrder', []);
  const keys = useMemo(() => (data?.charts ?? []).map((c) => c.key), [data]);
  const order = useMemo(() => savedOrder<AgencyChartKey>(keys, saved), [keys, saved]);
  const drag = useDragOrder<AgencyChartKey>({ order, onDone: setSaved });
  const byKey = useMemo(() => new Map((data?.charts ?? []).map((c) => [c.key, c])), [data]);
  const moveBox = (key: AgencyChartKey, to: number) => setSaved(moveTo(order, key, to));
  const ask = JSON.stringify(base);

  useEffect(() => {
    if (!base) { setData(null); return undefined; }
    const ctl = new AbortController();
    setLoading(true); setError('');
    getAgencyCharts(base, ctl.signal)
      .then((d) => setData(d))
      .catch((e) => { if (!ctl.signal.aborted) setError(errMsg(e)); })
      .finally(() => { if (!ctl.signal.aborted) setLoading(false); });
    return () => ctl.abort();
    // `ask` is `base` in one string, so a new object with the same filters does not read again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask, again]);

  const open = (d: Drill, words: string) => { setDrillQ(''); setDrillPages(1); setNarrowing(words); setDrill(d); };
  const openBar = (c: AgencyChart, b: AgencyChartBar) => open(
    drillOf(c.figure, `${CHART_INFO[c.key].title}: ${b.label}`, c.figureKey, c.by === 'agency' ? { agencyId: b.key } : { project: b.key }),
    `${c.by === 'agency' ? 'Agency' : 'Project'}: ${b.label} · ${periodText}${keyword ? ` · "${keyword}"` : ''}`,
  );
  const openMissing = (c: AgencyChart) => open(
    drillOf(c.figure, `${CHART_INFO[c.key].title}: report not written`, 'no_report'),
    `${periodText}${keyword ? ` · "${keyword}"` : ''}`,
  );

  return (
    <Section
      title="Activity and sales by agency"
      hint={`Calls, visits, customers, sales and holds in ${periodText}, and who did each. Hover a bar for the sellers; press it for the records: whether the report is written, the chat on the activity, and a task or reminder for the seller.`}
      right={<SearchField value={search} onChange={setSearch} placeholder="Search: agency, seller, project, customer, unit" width={300} />}
    >
      {range.problem ? (
        <Alert severity="info" variant="outlined" sx={{ borderRadius: 2 }}>{range.problem}</Alert>
      ) : (
        <>
          {error && <LoadError what="the charts" error={error} onRetry={() => setAgain((n) => n + 1)} />}
          {keyword && (
            // a keyword narrows every chart: said where it cannot be missed, with the way back to everything
            <Alert severity="info" variant="outlined" sx={{ mb: 1.25, borderRadius: 2 }}
              action={<Button color="inherit" size="small" onClick={() => setSearch('')}>Clear</Button>}>
              Only the records that mention &ldquo;{keyword}&rdquo; are counted in these charts. Clear the search to count everything in {periodText}.
            </Alert>
          )}
          {data && <NotesBox notes={data.notes} />}
          {loading && data && <LinearProgress sx={{ mb: 1 }} />}
          {!data && loading ? <CardSkeleton count={4} height={220} /> : data && (
            <>
              <Stack direction="row" alignItems="center" flexWrap="wrap" columnGap={1} sx={{ mb: 1 }}>
                <Typography variant="caption" color="text.secondary" sx={{ '& svg': { fontSize: 16, verticalAlign: 'text-bottom' } }}>
                  Move a box up or down by dragging its <DragIndicatorRoundedIcon aria-hidden />, or with its <MoreVertRoundedIcon aria-hidden /> menu. The order is kept in this browser.
                </Typography>
                {isMoved(keys, order) && (
                  <Button size="small" startIcon={<RestartAltRoundedIcon />} onClick={() => setSaved([])}>Reset order</Button>
                )}
              </Stack>
              <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' } }}>
                {drag.order.map((k, i) => {
                  const c = byKey.get(k);
                  return c ? (
                    <ChartCard key={c.key} chart={c} keyword={keyword} onBar={(b) => openBar(c, b)} onMissing={() => openMissing(c)}
                      place={i} count={drag.order.length} dragging={drag.dragging === c.key}
                      onGrab={(e) => drag.start(c.key, e)} onMove={(to) => moveBox(c.key, to)} />
                  ) : null;
                })}
              </Box>
            </>
          )}
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.25 }}>
            Counted like the Management Dashboard, so they can read lower than Top performers and the table below: those also count the records imported from the old system (Venio and Excel), and more kinds of worked plan as visits we made.
            A call or visit is credited to every seller on it, and a sale to its seller and its closer, so the sellers of a bar can add up to more than the bar.
            The ten largest bars of each chart are shown; the search narrows every chart.
          </Typography>
        </>
      )}

      {base && (
        <RecordsDialog drill={drill} base={base} search={drillQ} onSearch={setDrillQ} pages={drillPages} onPages={setDrillPages}
          narrowing={narrowing} onClose={() => setDrill(null)} onChanged={() => setAgain((n) => n + 1)} />
      )}
    </Section>
  );
}

interface CardProps {
  chart: AgencyChart;
  keyword: string;
  onBar: (b: AgencyChartBar) => void;
  onMissing: () => void;
  /** Where the box stands among `count`, and how to move it there. */
  place: number;
  count: number;
  dragging: boolean;
  onGrab: (e: PointerEvent<HTMLElement>) => void;
  onMove: (to: number) => void;
}

function ChartCard({ chart, keyword, onBar, onMissing, place, count, dragging, onGrab, onMove }: CardProps) {
  const theme = useTheme();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const grip = useRef<HTMLButtonElement>(null);
  // on a phone the names get less room, so the bars still have some
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const info = CHART_INFO[chart.key];
  const money = !!info.money;
  const fmt = (b: AgencyChartBar) => (money && b.amount ? `${num(b.value)} · ${formatMoneyShort(b.amount)}` : num(b.value));
  // `tag` is the label at the end of the bar: the count, and the money where the chart counts money
  const rows = chart.bars.filter((b) => b.value > 0).map((b) => ({ ...b, name: b.label, tag: fmt(b) }));
  const things = chart.by === 'agency' ? 'agencies' : 'projects';
  const last = count - 1;
  // the grip moves the box with the arrow keys too, for a keyboard
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    const to = { ArrowUp: place - 1, ArrowLeft: place - 1, ArrowDown: place + 1, ArrowRight: place + 1, Home: 0, End: last }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    if (to < 0 || to > last || to === place) return;
    onMove(to);
    // the box was moved on the page: the grip keeps the keyboard, so the next arrow moves it again
    setTimeout(() => grip.current?.focus(), 0);
  };
  const go = (to: number) => { setMenu(null); onMove(to); };
  return (
    <Paper variant="outlined" data-drag-key={chart.key}
      sx={{
        p: 1.5, borderRadius: 2, minWidth: 0, transition: 'box-shadow .15s, outline-color .15s',
        // the held box is solid, so what it passes over does not show through it
        ...(dragging ? {
          outline: `2px solid ${theme.palette.primary.main}`, boxShadow: theme.shadows[8], position: 'relative', zIndex: 2,
          bgcolor: 'background.paper', backdropFilter: 'none',
        } : {}),
      }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1} sx={{ mb: 0.75 }}>
        <Tooltip title="Drag to move this box (or press the arrow keys)">
          <IconButton ref={grip} size="small" aria-label={`Move ${info.title}: drag it, or press the arrow keys`}
            onPointerDown={onGrab} onKeyDown={onKey}
            sx={{ cursor: dragging ? 'grabbing' : 'grab', touchAction: 'none', ml: -0.75, mt: -0.25, color: 'text.secondary' }}>
            <DragIndicatorRoundedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography component="h3" sx={{ fontSize: 17, fontWeight: 800, lineHeight: 1.25 }}>{info.title}</Typography>
          <Typography variant="caption" color="text.secondary" component="p">{info.hint}</Typography>
        </Box>
        <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
          <Typography sx={{ fontSize: 20, fontWeight: 800, lineHeight: 1.1 }}>{num(chart.total)}</Typography>
          {money && chart.amount != null && <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{formatMoney(chart.amount)}</Typography>}
        </Box>
        <IconButton size="small" aria-label={`Move ${info.title}`} aria-haspopup="menu" onClick={(e) => setMenu(e.currentTarget)}
          sx={{ mr: -0.75, mt: -0.25, color: 'text.secondary' }}>
          <MoreVertRoundedIcon fontSize="small" />
        </IconButton>
        <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)}>
          <MenuItem disabled={place === 0} onClick={() => go(place - 1)}>
            <ListItemIcon><ArrowUpwardRoundedIcon fontSize="small" /></ListItemIcon><ListItemText>Move up</ListItemText>
          </MenuItem>
          <MenuItem disabled={place === last} onClick={() => go(place + 1)}>
            <ListItemIcon><ArrowDownwardRoundedIcon fontSize="small" /></ListItemIcon><ListItemText>Move down</ListItemText>
          </MenuItem>
          <MenuItem disabled={place === 0} onClick={() => go(0)}>
            <ListItemIcon><VerticalAlignTopRoundedIcon fontSize="small" /></ListItemIcon><ListItemText>Move to the top</ListItemText>
          </MenuItem>
          <MenuItem disabled={place === last} onClick={() => go(last)}>
            <ListItemIcon><VerticalAlignBottomRoundedIcon fontSize="small" /></ListItemIcon><ListItemText>Move to the bottom</ListItemText>
          </MenuItem>
        </Menu>
      </Stack>
      {!!chart.reportsMissing && (
        <Chip size="small" color="warning" variant="outlined" icon={<AssignmentLateRoundedIcon />} clickable onClick={onMissing} sx={{ mb: 1, fontWeight: 600 }}
          label={`${num(chart.reportsMissing)} report${chart.reportsMissing === 1 ? '' : 's'} not written yet`} />
      )}
      {!rows.length ? <Empty>Nothing in this period{chart.by === 'project' ? ' with a project' : ''}{keyword ? ` that mentions “${keyword}”` : ''}.</Empty> : (
        <>
          <Box sx={{ height: Math.max(140, rows.length * 30 + 30) }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rows} layout="vertical" margin={{ top: 0, right: money ? (phone ? 64 : 72) : 30, bottom: 0, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} tickFormatter={(v) => num(Number(v))} />
                <YAxis type="category" dataKey="name" width={phone ? 96 : 150} tick={{ fontSize: phone ? 10 : 11 }} />
                <ReTip cursor={{ fill: theme.palette.action.hover }} content={<BarTip chart={chart} />} />
                <Bar {...motionProps(0)} dataKey="value" fill={theme.palette.primary.main} radius={[0, 4, 4, 0]}
                  cursor="pointer" onClick={(_, i) => { const b = rows[i]; if (b) onBar(b); }}>
                  <LabelList dataKey="tag" position="right" style={{ fontSize: 11, fill: theme.palette.text.secondary }} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </Box>
          <ChartKeys label={info.title} items={rows.map((b) => ({ id: b.key, text: `${b.label}: ${fmt(b)}`, count: b.value, onClick: () => onBar(b) }))} />
          {chart.barsTotal > rows.length && (
            <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
              The {rows.length} largest of {num(chart.barsTotal)} {things}.
            </Typography>
          )}
        </>
      )}
    </Paper>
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
      <PartList title="Sellers" parts={b.sellers} money={!!info.money} />
      {b.agencies && <PartList title="Agencies" parts={b.agencies} money={!!info.money} />}
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>Press the bar for the records.</Typography>
    </Paper>
  );
}

function PartList({ title, parts, money }: { title: string; parts: ChartParts; money: boolean }) {
  if (!parts.parts.length) return null;
  return (
    <Box sx={{ mt: 0.75 }}>
      <Typography variant="caption" fontWeight={700} color="text.secondary">{title}</Typography>
      {parts.parts.map((p) => (
        <Stack key={p.id} direction="row" justifyContent="space-between" gap={2}>
          <Typography variant="caption" sx={{ overflowWrap: 'anywhere' }}>{p.label}</Typography>
          <Typography variant="caption" fontWeight={700} sx={{ whiteSpace: 'nowrap' }}>
            {num(p.value)}{money && p.amount ? ` · ${formatMoneyShort(p.amount)}` : ''}
          </Typography>
        </Stack>
      ))}
      {parts.more && <Typography variant="caption" color="text.secondary">and {num(parts.more.count)} more ({num(parts.more.value)})</Typography>}
    </Box>
  );
}
