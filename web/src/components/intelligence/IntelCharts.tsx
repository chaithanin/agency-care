import { useMemo, type ReactNode } from 'react';
import { Box, ButtonBase, Paper, Stack, Typography, alpha, useTheme } from '@mui/material';
import {
  Area, AreaChart, Bar as BarMark, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip as ReTip, XAxis, YAxis,
} from 'recharts';
import { AreaGradient, CROSSHAIR, activeDot, motionProps } from '../ui/chartMotion';
import { Empty, num } from '../reportBlocks';
import { formatMoney, formatMoneyShort } from '../../utils/format';
import { JOURNEY_LABEL, type Bar, type JourneyStep } from '../../api/intelligence';
import FaceTick, { FACE_ROOM } from '../FaceTick';
import { staffPhotoFor, useStaffPhotos } from '../../hooks/useStaffPhotos';
import { ChartKeys } from './IntelBlocks';
import { pct, share } from './intelModel';

/**
 * The charts of the Management Dashboard, drawn with the app's one chart motion (ui/chartMotion) and
 * the Top performers look: thin bars, 4px rounded ends, recessive grid. Every bar, slice and step
 * opens the records it counts - with the mouse on the mark, with the keyboard through ChartKeys -
 * and a zero opens nothing.
 */

export interface Series {
  id: string;
  label: string;
  color: string;
  get: (b: Bar) => number;
  /** Open the records of this series for one bar. */
  onPick: (b: Bar) => void;
  money?: boolean;
}

const short = (s: string, n = 22) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * Columns over time (vertical), a comparison by name (horizontal), stacked or side by side, or an
 * area for a day-by-day count. One axis only: series of one chart are always the same kind of count.
 */
export function Columns({ rows, series, label, horizontal = false, stacked = false, area = false, height, tick, people = false, empty, tipFor, keyOrder = false }: {
  rows: Bar[];
  series: Series[];
  /** What the chart shows, for the keyboard list and the screen reader. */
  label: string;
  horizontal?: boolean;
  stacked?: boolean;
  /** One series as an area (a count by day). Clicking a day opens it. */
  area?: boolean;
  height?: number;
  /** A bar's label on the axis; defaults to Bar.label. */
  tick?: (b: Bar) => string;
  /** The bars are our staff, keyed by employee id: each label carries the person's face. */
  people?: boolean;
  empty: string;
  /** What hovering a bar shows, in place of its numbers: e.g. who was in charge of each part (columns only). */
  tipFor?: (b: Bar) => ReactNode;
  /** The legend lists the series in their own order (bottom of the stack first), not A to Z. */
  keyOrder?: boolean;
}) {
  const theme = useTheme();
  const photos = useStaffPhotos();
  const data = useMemo(() => rows.map((b) => {
    const row: Record<string, string | number> = { name: tick ? tick(b) : b.label, __i: rows.indexOf(b) };
    for (const s of series) row[s.id] = s.get(b);
    return row;
  }), [rows, series, tick]);
  const anything = rows.some((b) => series.some((s) => s.get(b) > 0));
  if (!rows.length || !anything) return <Empty>{empty}</Empty>;

  const fmt = (v: number, s?: Series) => (s?.money ? formatMoney(v) : num(v));
  const tickFmt = (v: number) => (series.every((s) => s.money) ? formatMoneyShort(v) : num(v));
  const pick = (s: Series, i: number) => { const b = rows[i]; if (b && s.get(b) > 0) s.onPick(b); };
  const grouped = series.length > 1 && !stacked;
  const h = height ?? (horizontal ? Math.max(150, rows.length * (grouped ? 14 * series.length + 10 : 30) + 50) : 260);
  const radius = (i: number): [number, number, number, number] => {
    if (stacked && i !== series.length - 1) return [0, 0, 0, 0];
    return horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0];
  };
  const tip = (v: unknown, n: unknown) => {
    const s = series.find((x) => x.label === n);
    return [fmt(Number(v), s), String(n)] as [string, string];
  };
  const grid = theme.palette.divider;
  const axis = { fontSize: 11, fill: theme.palette.text.secondary };
  const face = (side: 'left' | 'bottom', text?: (v: string) => string) => (p: object) => (
    <FaceTick {...p} side={side} text={text} fill={axis.fill} ring={theme.palette.action.selected}
      photoOf={(i) => (rows[i] ? staffPhotoFor(photos, { employeeId: rows[i].key }) : undefined)} nameOf={(i) => rows[i]?.label ?? ''} />
  );

  return (
    <Box sx={{ position: 'relative' }}>
      <Box sx={{ height: h, '& .recharts-bar-rectangle, & .recharts-area': { cursor: 'pointer' } }} aria-label={label} role="img">
        <ResponsiveContainer width="100%" height="100%">
          {area ? (
            <AreaChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -16 }}
              onClick={(st) => { const i = Number(st?.activeTooltipIndex); if (Number.isInteger(i)) pick(series[0], i); }}>
              <AreaGradient id={`mgmt-area-${series[0].id}`} color={series[0].color} />
              <CartesianGrid stroke={grid} strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="name" tick={axis} minTickGap={16} />
              <YAxis allowDecimals={false} tick={axis} tickFormatter={(v) => tickFmt(Number(v))} />
              <ReTip cursor={CROSSHAIR} formatter={tip} />
              <Area {...motionProps(0)} type="monotone" dataKey={series[0].id} name={series[0].label} stroke={series[0].color} strokeWidth={2}
                fill={`url(#mgmt-area-${series[0].id})`} activeDot={activeDot(series[0].color)} />
            </AreaChart>
          ) : (
            <BarChart data={data} layout={horizontal ? 'vertical' : 'horizontal'} barGap={2} barCategoryGap="22%"
              margin={horizontal ? { top: 0, right: 24, bottom: 0, left: 8 } : { top: 8, right: 8, bottom: 0, left: -16 }}>
              <CartesianGrid stroke={grid} strokeDasharray="3 3" horizontal={!horizontal} vertical={horizontal} />
              {horizontal
                ? <XAxis type="number" allowDecimals={false} tick={axis} tickFormatter={(v) => tickFmt(Number(v))} />
                : <XAxis dataKey="name" tick={people ? face('bottom') : axis} interval={people ? 0 : 'preserveStartEnd'} minTickGap={8} height={people ? 30 + FACE_ROOM : undefined} />}
              {horizontal
                ? <YAxis type="category" dataKey="name" width={people ? 150 + FACE_ROOM : 150} tick={people ? face('left', (v) => short(v)) : axis} tickFormatter={(v) => short(String(v))} interval={0} />
                : <YAxis allowDecimals={false} tick={axis} tickFormatter={(v) => tickFmt(Number(v))} />}
              {tipFor ? (
                <ReTip cursor={{ fill: theme.palette.action.hover }} wrapperStyle={{ zIndex: 5, outline: 'none' }}
                  content={({ active, payload }) => {
                    const b = active && payload?.length ? rows[Number((payload[0].payload as { __i?: number }).__i)] : undefined;
                    return b ? <Paper elevation={6} sx={{ p: 1.25, borderRadius: 2, maxWidth: 'min(340px, 78vw)', bgcolor: 'background.paper' }}>{tipFor(b)}</Paper> : null;
                  }} />
              ) : <ReTip formatter={tip} cursor={{ fill: theme.palette.action.hover }} />}
              {series.length > 1 && <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" iconSize={9} {...(keyOrder ? { itemSorter: null } : {})} />}
              {series.map((s, i) => (
                <BarMark key={s.id} {...motionProps(i)} dataKey={s.id} name={s.label} fill={s.color} stackId={stacked ? 'stack' : undefined}
                  radius={radius(i)} maxBarSize={horizontal ? 20 : 34}
                  stroke={stacked ? theme.palette.background.paper : undefined} strokeWidth={stacked ? 1.5 : 0}
                  onClick={(_, idx) => pick(s, idx)} />
              ))}
            </BarChart>
          )}
        </ResponsiveContainer>
      </Box>
      <ChartKeys label={label} items={rows.flatMap((b, i) => series.map((s) => ({
        id: `${s.id}-${b.key}-${i}`, text: `${series.length > 1 ? `${s.label} · ` : ''}${String(data[i].name)}: ${fmt(s.get(b), s)}`,
        count: s.get(b), onClick: () => s.onPick(b),
      })))} />
    </Box>
  );
}

/**
 * Shares of one whole as a ring, with a legend that is also the way in: each line opens its slice.
 * For the channels (calls, LINE, WhatsApp ...) of every communication.
 */
export function ShareDonut({ rows, colorOf, onPick, what, centre }: {
  rows: Bar[];
  colorOf: (b: Bar) => string;
  onPick: (b: Bar) => void;
  /** What is counted: "communications". */
  what: string;
  centre?: string;
}) {
  const theme = useTheme();
  const live = rows.filter((r) => r.value > 0);
  const total = live.reduce((n, r) => n + r.value, 0);
  if (!total) return <Empty>No {what} for these filters.</Empty>;
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '190px minmax(0, 1fr)' }, gap: 2, alignItems: 'center' }}>
      <Box sx={{ height: 190, position: 'relative', '& .recharts-sector': { cursor: 'pointer' } }} role="img" aria-label={`${what} by share`}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie {...motionProps(0)} data={live} dataKey="value" nameKey="label" innerRadius={60} outerRadius={90} paddingAngle={live.length > 1 ? 2 : 0}
              stroke={theme.palette.background.paper} strokeWidth={2} onClick={(_, i) => { const b = live[i]; if (b) onPick(b); }}>
              {live.map((b) => <Cell key={b.key} fill={colorOf(b)} />)}
            </Pie>
            <ReTip formatter={(v, n) => [`${num(Number(v))} (${pct(Number(v) / total)})`, String(n)]} />
          </PieChart>
        </ResponsiveContainer>
        <Box sx={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
          <Typography sx={{ fontSize: 26, fontWeight: 800, lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>{num(total)}</Typography>
          <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{centre ?? what}</Typography>
        </Box>
      </Box>
      <Stack spacing={0.25} role="list" aria-label={`${what} by kind`}>
        {[...live].sort((a, b) => b.value - a.value).map((b) => (
          <ButtonBase key={b.key} role="listitem" onClick={() => onPick(b)} aria-label={`Open ${what}: ${b.label}, ${num(b.value)}`}
            sx={{ display: 'flex', alignItems: 'center', gap: 1, width: '100%', px: 1, py: 0.5, borderRadius: 1.5, textAlign: 'left', '&:hover': { bgcolor: 'action.hover' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } }}>
            <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: colorOf(b), flexShrink: 0 }} />
            <Typography sx={{ flex: 1, fontSize: 13.5, fontWeight: 600 }} noWrap>{b.label}</Typography>
            <Typography sx={{ fontSize: 13.5, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{num(b.value)}</Typography>
            <Typography sx={{ fontSize: 12, color: 'text.secondary', width: 38, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{pct(b.value / total)}</Typography>
          </ButtonBase>
        ))}
      </Stack>
    </Box>
  );
}

/**
 * The customer journey as a funnel: each step's customers, and what share of the step before reached
 * it. Lost is apart, under the funnel - it is where customers leave, not a step they reach.
 */
export function JourneyFunnel({ steps, cohort, onPick }: {
  steps: (Bar & { step: JourneyStep })[];
  cohort: number;
  onPick: (s: Bar & { step: JourneyStep }) => void;
}) {
  const theme = useTheme();
  const flow = steps.filter((s) => s.step !== 'lost');
  const lost = steps.find((s) => s.step === 'lost');
  if (!flow.some((s) => s.value > 0) && !lost?.value) return <Empty>No customer started a journey with these filters.</Empty>;
  const top = Math.max(1, cohort, ...flow.map((s) => s.value));
  const line = (s: Bar & { step: JourneyStep }, i: number, prev: number | null, tone: string) => {
    const of = prev == null ? share(s.value, cohort) : share(s.value, prev);
    const text = prev == null ? `${pct(of)} of ${num(cohort)} in the journey` : `${pct(of)} of the step before`;
    return (
      <ButtonBase key={s.step} disabled={!s.value} onClick={() => onPick(s)} aria-label={`Open ${JOURNEY_LABEL[s.step]}: ${num(s.value)} customers, ${text}`}
        sx={{
          display: 'grid', gridTemplateColumns: { xs: '1fr auto', sm: 'minmax(140px, 200px) minmax(0, 1fr) 150px' }, gap: { xs: 0.5, sm: 1.5 }, alignItems: 'center',
          width: '100%', textAlign: 'left', px: 1, py: 0.75, borderRadius: 1.5,
          '&:hover': { bgcolor: 'action.hover' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' },
          '&.Mui-disabled': { opacity: 0.6 },
        }}>
        <Typography sx={{ fontSize: 14, fontWeight: 700 }}>{s.step !== 'lost' ? `${i + 1}. ` : ''}{JOURNEY_LABEL[s.step]}</Typography>
        <Box sx={{ display: { xs: 'none', sm: 'flex' }, justifyContent: 'center' }}>
          <Box sx={{
            height: 26, borderRadius: 1, bgcolor: tone, width: `${Math.max(1.5, (s.value / top) * 100)}%`,
            transition: 'width .6s cubic-bezier(.2,.8,.2,1)',
          }} />
        </Box>
        <Box sx={{ textAlign: 'right' }}>
          <Typography sx={{ fontSize: 16, fontWeight: 800, fontVariantNumeric: 'tabular-nums', lineHeight: 1.1 }}>{num(s.value)}</Typography>
          <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{text}</Typography>
        </Box>
      </ButtonBase>
    );
  };
  const main = theme.palette.primary.main;
  return (
    <Stack spacing={0.25} role="list" aria-label="Customer journey">
      {flow.map((s, i) => line(s, i, i === 0 ? null : flow[i - 1].value, alpha(main, 1 - (i / Math.max(1, flow.length)) * 0.5)))}
      {lost && (
        <Box sx={{ pt: 1, mt: 1, borderTop: '1px dashed', borderColor: 'divider' }}>
          {line(lost, -1, null, alpha(theme.palette.error.main, 0.75))}
        </Box>
      )}
    </Stack>
  );
}
