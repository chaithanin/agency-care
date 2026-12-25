import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Chip, LinearProgress, Paper, Stack, Typography, useMediaQuery, useTheme } from '@mui/material';
import AssignmentLateRoundedIcon from '@mui/icons-material/AssignmentLateRounded';
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip as ReTip, XAxis, YAxis } from 'recharts';
import { errMsg } from '../../api/client';
import {
  getAgencyCharts, type AgencyChart, type AgencyChartBar, type AgencyChartsAnswer, type ChartParts, type IntelFilters,
} from '../../api/intelligence';
import { useDebounced } from '../../hooks/useDebounced';
import { usePageState } from '../../hooks/usePageState';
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

  const base: IntelFilters | null = range.from === null ? null : { from: range.from, to: range.to, q: q.trim() };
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
    `${c.by === 'agency' ? 'Agency' : 'Project'}: ${b.label} · ${periodText}${q.trim() ? ` · "${q.trim()}"` : ''}`,
  );
  const openMissing = (c: AgencyChart) => open(
    drillOf(c.figure, `${CHART_INFO[c.key].title}: report not written`, 'no_report'),
    `${periodText}${q.trim() ? ` · "${q.trim()}"` : ''}`,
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
          {data && <NotesBox notes={data.notes} />}
          {loading && data && <LinearProgress sx={{ mb: 1 }} />}
          {!data && loading ? <CardSkeleton count={4} height={220} /> : data && (
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' } }}>
              {data.charts.map((c) => <ChartCard key={c.key} chart={c} onBar={(b) => openBar(c, b)} onMissing={() => openMissing(c)} />)}
            </Box>
          )}
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.25 }}>
            Counted like the Management Dashboard, so they can differ a little from the table below, which also counts records kept from the old system.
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

function ChartCard({ chart, onBar, onMissing }: { chart: AgencyChart; onBar: (b: AgencyChartBar) => void; onMissing: () => void }) {
  const theme = useTheme();
  // on a phone the names get less room, so the bars still have some
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const info = CHART_INFO[chart.key];
  const money = !!info.money;
  const fmt = (b: AgencyChartBar) => (money && b.amount ? `${num(b.value)} · ${formatMoneyShort(b.amount)}` : num(b.value));
  // `tag` is the label at the end of the bar: the count, and the money where the chart counts money
  const rows = chart.bars.filter((b) => b.value > 0).map((b) => ({ ...b, name: b.label, tag: fmt(b) }));
  const things = chart.by === 'agency' ? 'agencies' : 'projects';
  return (
    <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2, minWidth: 0 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1} sx={{ mb: 0.75 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h3" sx={{ fontSize: 17, fontWeight: 800, lineHeight: 1.25 }}>{info.title}</Typography>
          <Typography variant="caption" color="text.secondary" component="p">{info.hint}</Typography>
        </Box>
        <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
          <Typography sx={{ fontSize: 20, fontWeight: 800, lineHeight: 1.1 }}>{num(chart.total)}</Typography>
          {money && chart.amount != null && <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{formatMoney(chart.amount)}</Typography>}
        </Box>
      </Stack>
      {!!chart.reportsMissing && (
        <Chip size="small" color="warning" variant="outlined" icon={<AssignmentLateRoundedIcon />} clickable onClick={onMissing} sx={{ mb: 1, fontWeight: 600 }}
          label={`${num(chart.reportsMissing)} report${chart.reportsMissing === 1 ? '' : 's'} not written yet`} />
      )}
      {!rows.length ? <Empty>Nothing in this period{chart.by === 'project' ? ' with a project' : ''}.</Empty> : (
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
