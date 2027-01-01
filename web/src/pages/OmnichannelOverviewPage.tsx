import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, Grid, LinearProgress, MenuItem, Paper,
  Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import {
  Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer,
  Tooltip as RTooltip, XAxis, YAxis,
} from 'recharts';
import RefreshIcon from '@mui/icons-material/Refresh';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { Link as RouterLink } from 'react-router-dom';
import { api, errMsg } from '../api/client';
import LoadError from '../components/LoadError';
import PeriodSnapshot from '../components/PeriodSnapshot';
import DeltaChip from '../components/DeltaChip';
import { comparedRange, delta, lengthInDays, type CompareMode, type GoodDirection } from '../utils/comparePeriod';
import { CardSkeleton } from '../components/Skeletons';
import { ExportPdfButton } from '../components/ExportPdfButton';
import { useRegisterExport } from '../context/ExportContext';
import {
  DATE_PRESETS, OmniData, SERIES, TONE, agoText, fmtDateTime, humanSeconds, isoDaysAgo, isoToday,
} from '../components/omnichannel/types';
import { motionProps } from '../components/ui/chartMotion';
import DrillDown from '../components/DrillDown';
import { usePageState } from '../hooks/usePageState';
import NameTick from '../components/NameTick';
import { ExportOnly } from '../auth/exportAccess';

/**
 * Which direction is good news, per headline figure.
 *
 * The figure cannot say this itself: more conversations is good, a longer response time is not, and
 * "Active Conversations" is neither — a busy inbox is not by itself better or worse. Anything not
 * listed is left uncoloured rather than guessed at.
 */
const KPI_GOOD: Record<string, GoodDirection> = {
  newContacts: 'up',
  conversationsOpened: 'up',
  newLeads: 'up',
  reservations: 'up',
  within15: 'up',
  avgFirstResponse: 'down',
  awaiting: 'down',
  activeConversations: 'none',
};

export default function OmnichannelOverviewPage() {
  const [data, setData] = useState<OmniData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [preset, setPreset] = usePageState('omni.preset', '30');
  const [channel, setChannel] = usePageState('omni.channel', '');
  const [elapsed, setElapsed] = useState<number | null>(null);
  /**
   * One day picked off a chart (owner, 2026-10-06 — "make the figures clickable").
   *
   * A figure is drilled by RE-ASKING the same endpoint with a narrower range or channel, never by
   * opening some other page and hoping its number agrees. The endpoint takes from/to/channel and
   * one request fills every box, so after a drill the whole screen is about that day or that
   * channel and cannot contradict the figure that was clicked.
   */
  const [day, setDay] = usePageState<string | null>('omni.day', null);
  /**
   * Compare against an earlier period (owner, 2026-10-06 — month-over-month / year-over-year).
   *
   * The earlier figures come from THE SAME endpoint with an earlier range, for the same reason the
   * drill does: a comparison assembled from a different source could disagree with the figure it
   * sits beside. `comparedRange` decides which earlier period that is — a whole calendar month
   * compares to the previous calendar month, a rolling window to the window before it.
   */
  const [compare, setCompare] = usePageState<CompareMode | ''>('omni.compare', '');
  const [prev, setPrev] = useState<OmniData | null>(null);

  // Global filter — one request drives every box, so they can never disagree
  const load = useCallback(() => {
    setLoading(true);
    const t0 = performance.now();
    const days = Number(preset);
    const from = day ?? isoDaysAgo(days - 1);
    const to = day ?? isoToday();
    const current = api.get<OmniData>('/omnichannel', {
      params: { from, to, channel: channel || undefined },
    });
    // The compared period is fetched with the SAME channel filter, so turning compare on never
    // silently widens one half of the comparison.
    const earlier = compare
      ? (() => {
        const r = comparedRange({ from, to }, compare);
        return api.get<OmniData>('/omnichannel', {
          params: { from: r.from, to: r.to, channel: channel || undefined },
        }).then((x) => x.data).catch(() => null);
      })()
      : Promise.resolve(null);
    Promise.all([current, earlier])
      .then(([r, e]) => {
        setData(r.data);
        setPrev(e);
        setElapsed(Math.round(performance.now() - t0));
        setError('');
      })
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  }, [preset, channel, day, compare]);

  useEffect(load, [load]);

  /**
   * Everything on this page, flattened (owner, 2026-10-02). Management asked to print and export
   * this screen and there was no way to get a figure off it at all.
   *
   * A dashboard is not one table, so it is exported as Section / Item / Value rather than pretended
   * into columns. Every section is included even when empty, with the reason the system already
   * gives on screen — a reader who sees nothing under "Resolution" should be told it is not
   * available rather than left to think the number is zero. The flattening is done here, before the
   * early returns below, because hooks cannot sit after them.
   */
  const exportRows = useMemo<(string | number | null)[][]>(() => {
    if (!data) return [];
    const secs = (n: number | null | undefined) => (n == null ? 'not available' : humanSeconds(n));
    const rows: (string | number | null)[][] = [];
    rows.push(['Range', 'From', data.range.from]);
    rows.push(['Range', 'To', data.range.to]);
    rows.push(['Range', 'Channel', data.range.channel || 'All channels']);
    rows.push(['Range', 'Data as of', data.meta.computedAt ?? 'unknown']);
    rows.push(['Range', 'Last sync', data.meta.lastSyncAt ?? 'never']);
    rows.push(['Range', 'Last sync succeeded', data.meta.lastSyncOk === false ? 'no' : 'yes']);
    for (const k of data.kpis) rows.push(['Headline', k.label, k.value == null ? 'not available' : `${k.value}${k.unit ?? ''}`]);
    // The comparison goes in the file too, so the file and the screen cannot say different things
    // about the same figure. The compared range is named rather than described as "previous".
    if (prev) {
      const band = comparedRange({ from: data.range.from, to: data.range.to }, compare || 'previous');
      rows.push(['Compared period', 'From', band.from]);
      rows.push(['Compared period', 'To', band.to]);
      rows.push(['Compared period', 'Basis', band.basis === 'calendar-month' ? 'the whole previous calendar month'
        : band.basis === 'calendar-year' ? 'the same dates last year' : 'the window of the same length before this one']);
      for (const k of data.kpis) {
        const was = prev.kpis.find((x) => x.key === k.key)?.value ?? null;
        rows.push([`Compared: ${k.label}`, 'Then', was == null ? 'not available' : `${was}${k.unit ?? ''}`]);
        const d = delta(k.value, was);
        rows.push([`Compared: ${k.label}`, 'Change',
          d.change == null ? 'not comparable'
            : d.pct == null ? `${d.change >= 0 ? '+' : ''}${d.change} (no percentage: ${d.note === 'both-zero' ? 'none either period' : 'none in the compared period'})`
              : `${d.change >= 0 ? '+' : ''}${d.change} (${d.pct >= 0 ? '+' : ''}${d.pct}%)`]);
      }
    }
    rows.push(['Performance', 'Average first response', secs(data.performance.avgFirstResponseSec)]);
    rows.push(['Performance', 'Average response', secs(data.performance.avgResponseSec)]);
    rows.push(['Performance', 'Conversations with a first response', data.performance.firstResponseCount]);
    rows.push(['Performance', 'Awaiting reply', data.performance.awaitingReply]);
    rows.push(['Performance', 'Messages in', data.performance.messagesIn]);
    rows.push(['Performance', 'Messages out', data.performance.messagesOut]);
    rows.push(['Performance', 'Closed', data.closed]);
    if (!data.performance.resolution.available) {
      rows.push(['Performance', 'Resolution rate', `not available — ${data.performance.resolution.reason}`]);
    }
    for (const s of data.performance.sla) rows.push(['Response times', s.label, s.pct == null ? s.value : `${s.value} (${s.pct}%)`]);
    for (const c of data.channels) {
      const state = c.connected ? 'connected' : 'not connected';
      rows.push([`Channel: ${c.label}`, 'Status', state]);
      rows.push([`Channel: ${c.label}`, 'Conversations', c.conversations]);
      rows.push([`Channel: ${c.label}`, 'Messages in', c.messagesIn]);
      rows.push([`Channel: ${c.label}`, 'Messages out', c.messagesOut]);
      rows.push([`Channel: ${c.label}`, 'Average first response', secs(c.avgFirstResponseSec)]);
    }
    for (const p of data.trend) {
      rows.push([`Day ${p.date}`, 'Conversations', p.conversations]);
      rows.push([`Day ${p.date}`, 'Messages in', p.messagesIn]);
      rows.push([`Day ${p.date}`, 'Messages out', p.messagesOut]);
      rows.push([`Day ${p.date}`, 'Average first response', secs(p.avgFirstResponseSec)]);
    }
    if (data.audience.available) {
      rows.push(['Audience', 'Total', data.audience.total]);
      for (const g of data.audience.groups) rows.push(['Audience', g.label, g.value]);
    } else {
      rows.push(['Audience', 'Not available', data.audience.reason ?? '']);
    }
    for (const s of data.funnel.stages) rows.push(['Funnel', s.label, s.value]);
    rows.push(['Funnel', 'Missed', data.funnel.lost.missed]);
    rows.push(['Funnel', 'Cancelled', data.funnel.lost.cancelled]);
    rows.push(['Coverage', 'Contacts', data.funnel.coverage.contacts]);
    rows.push(['Coverage', 'Linked to a customer', data.funnel.coverage.linked]);
    rows.push(['Coverage', 'Not linked', data.funnel.coverage.unlinked]);
    rows.push(['Coverage', 'Unreachable', data.funnel.coverage.unreachable]);
    for (const l of data.funnel.lifecycles) {
      rows.push(['Lifecycle', l.value, l.counted ? l.count : `${l.count} (not counted in the funnel)`]);
    }
    for (const p of data.projects) rows.push(['Projects', p.project, p.value]);
    rows.push(['Broadcasts', 'Broadcasts', data.broadcasts.broadcasts]);
    rows.push(['Broadcasts', 'Sent', data.broadcasts.sent]);
    rows.push(['Broadcasts', 'Delivered', data.broadcasts.delivered]);
    rows.push(['Broadcasts', 'Failed', data.broadcasts.failed]);
    rows.push(['Broadcasts', 'Pending', data.broadcasts.pending]);
    return rows;
    // `prev` and `compare` are in here because the export now reads them: a memo that lists only
    // `data` would keep handing out a file with no comparison in it, or the previous one's.
  }, [data, prev, compare]);

  useRegisterExport(
    exportRows.length
      ? { title: 'Omnichannel Overview', columns: ['Section', 'Item', 'Value'], rows: exportRows }
      : null,
    [exportRows],
  );

  const exportCsv = () => {
    const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const csv = '﻿' + [['Section', 'Item', 'Value'], ...exportRows].map((r) => r.map(esc).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `omnichannel-${data?.range.from ?? 'range'}-to-${data?.range.to ?? ''}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  /**
   * A click anywhere on a trend chart narrows the page to that day.
   *
   * Recharts hands back `activeLabel`, which is whatever `XAxis dataKey` holds — here the ISO date
   * the endpoint itself returned, so it goes back as from/to unchanged rather than being reformatted
   * and re-parsed. A click on empty chart space gives no label; that does nothing rather than
   * clearing the drill, because a stray click should not throw away the view someone chose.
   */
  const pickDay = (e: { activeLabel?: string | number } | null) => {
    const label = e?.activeLabel;
    if (typeof label !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(label)) return;
    setDay(label);
  };

  if (loading && !data) return <><CardSkeleton count={8} height={80} /><CardSkeleton count={2} height={260} /></>;
  if (error && !data) return <LoadError what="the omnichannel overview" error={error} onRetry={load} />;
  if (!data) return null;

  const { meta } = data;
  // The range the server actually used, so the comparison is described from the same facts the
  // figures came from rather than from what the filters were set to a moment ago.
  const comparedBand = comparedRange({ from: data.range.from, to: data.range.to }, compare || 'previous');
  const lengthLabel = (() => {
    const n = lengthInDays({ from: data.range.from, to: data.range.to });
    return n === 1 ? 'day' : `${n} days`;
  })();
  /** The compared figure for a headline tile, by key — null when nothing was loaded to compare. */
  const prevKpi = (key: string) => prev?.kpis.find((k) => k.key === key)?.value ?? null;
  /**
   * The same channel in the earlier period. A channel absent from the earlier payload returns
   * undefined rather than zero, so a channel that did not exist then reads as "not measured" and
   * not as a rise from nothing.
   */
  const prevChannel = (key: string) => prev?.channels.find((c) => c.key === key);
  const staleSync = meta.lastSyncOk === false;

  return (
    <Box>
      {/* ── Header: every number says when it was last synced ── */}
      <Stack direction="row" alignItems="flex-start" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
        <Box sx={{ flex: 1, minWidth: 260 }}>
          <Typography variant="h6" fontWeight={800}>Omnichannel Overview</Typography>
          <Typography variant="caption" color="text.secondary">
            Data as of {fmtDateTime(meta.computedAt)} · synced from respond.io {agoText(meta.lastSyncAt)}
            {elapsed !== null && ` · loaded in ${elapsed} ms`}
          </Typography>
        </Box>
        <TextField size="small" select label="Period" value={preset} disabled={!!day}
          helperText={day ? 'Showing one day' : undefined}
          onChange={(e) => setPreset(e.target.value)} sx={{ minWidth: 150 }}>
          {DATE_PRESETS.map((p) => <MenuItem key={p.key} value={p.key}>{p.label}</MenuItem>)}
        </TextField>
        <TextField size="small" select label="Channel" value={channel} onChange={(e) => setChannel(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="">All channels</MenuItem>
          {data.channels.filter((c) => c.connected).map((c) => <MenuItem key={c.key} value={c.key}>{c.label}</MenuItem>)}
        </TextField>
        <TextField size="small" select label="Compare with" value={compare} sx={{ minWidth: 190 }}
          onChange={(e) => setCompare(e.target.value as CompareMode | '')}>
          <MenuItem value="">No comparison</MenuItem>
          <MenuItem value="previous">Previous period</MenuItem>
          <MenuItem value="yearAgo">Same period last year</MenuItem>
        </TextField>
        <Button size="small" startIcon={<RefreshIcon />} onClick={load} disabled={loading}>Refresh</Button>
        <ExportOnly><Button size="small" variant="outlined" onClick={exportCsv} disabled={!exportRows.length}>Export CSV</Button></ExportOnly>
        <ExportPdfButton tableId="omni-overview" filename="omnichannel-overview" title="Omnichannel Overview" />
      </Stack>

      {/* What the screen is currently about, and the way back out of it. Without this a drill is a
          dashboard that quietly shows different numbers from the ones the reader remembers. */}
      {(day || channel) && (
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
          <Typography variant="caption" color="text.secondary">Showing only:</Typography>
          {day && (
            <Chip size="small" label={`${day}`} onDelete={() => setDay(null)} color="primary" variant="outlined" />
          )}
          {channel && (
            <Chip size="small" color="primary" variant="outlined"
              label={data.channels.find((c) => c.key === channel)?.label ?? channel}
              onDelete={() => setChannel('')} />
          )}
          <Button size="small" onClick={() => { setDay(null); setChannel(''); }}>Clear</Button>
        </Stack>
      )}

      {/* The three figures every report carries, over the same window this page is showing —
          derived exactly as `load()` derives it, so the strip and the page cannot differ. */}
      <PeriodSnapshot from={day ?? isoDaysAgo(Number(preset) - 1)} to={day ?? isoToday()} />

      {error && <LoadError what="the latest figures — showing the previous result" error={error} onRetry={load} compact />}

      {/* Rule 1: a failed sync shows stale data with a warning, never zeros */}
      {staleSync && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          The last respond.io sync failed{meta.syncError ? ` (${meta.syncError})` : ''}. These figures are the last
          good data from {fmtDateTime(meta.lastGoodSyncAt)} — they are not current.
        </Alert>
      )}
      {meta.messages > 0 && meta.messagesWithTime < meta.messages && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {meta.messages - meta.messagesWithTime} of {meta.messages} messages have no timestamp yet, so they are
          excluded from the response-time figures.
        </Alert>
      )}

      {/* The compared period is named rather than implied: "previous period" means the previous
          CALENDAR month for a whole month and the preceding window otherwise, and a reader cannot
          be expected to work out which applied. */}
      {compare && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
          Compared with {comparedBand.label}
          {comparedBand.basis === 'calendar-month' && ' (the whole previous calendar month)'}
          {comparedBand.basis === 'same-length' && ` (the ${lengthLabel} before this one)`}
          {comparedBand.basis === 'calendar-year' && ' (the same dates last year)'}
          {!prev && ' — those figures could not be loaded, so no comparison is shown'}
        </Typography>
      )}

      {/* ── KPI row — at most 8, no technical metrics ── */}
      <Grid container spacing={1.5} mb={2}>
        {data.kpis.map((k) => (
          <Grid item xs={6} sm={4} md={3} lg={1.5} key={k.key}>
            <Paper sx={{ p: 1.75, borderRadius: 3, height: '100%' }}>
              <Typography variant="h5" fontWeight={800} sx={{ color: k.tone ? TONE[k.tone] : 'text.primary' }}>
                {k.value === null ? '—' : k.unit === 'seconds' ? humanSeconds(k.value) : k.value.toLocaleString()}
                {k.unit === '%' && k.value !== null ? '%' : ''}
              </Typography>
              <Typography variant="caption" fontWeight={600} color="text.secondary" display="block">{k.label}</Typography>
              {prev && (
                <DeltaChip dense now={k.value} before={prevKpi(k.key)}
                  good={KPI_GOOD[k.key] ?? 'none'}
                  comparedLabel={comparedBand.label}
                  format={k.unit === 'seconds' ? (n) => humanSeconds(n) : k.unit === '%' ? (n) => `${n} points` : undefined} />
              )}
            </Paper>
          </Grid>
        ))}
      </Grid>

      <Grid container spacing={2}>
        {/* ── Needs Your Attention — every row links somewhere you can act ── */}
        <Grid item xs={12} lg={5}>
          <Section title="Needs Your Attention" subtitle="Every row opens the page where you can fix it">
            <Stack spacing={1}>
              {data.attention.map((a) => (
                <Stack key={a.key} direction="row" spacing={1.5} alignItems="center"
                  component={RouterLink} to={a.link}
                  sx={{
                    p: 1.25, borderRadius: 2, textDecoration: 'none', color: 'inherit',
                    border: (t) => `1px solid ${t.palette.divider}`,
                    borderLeft: `4px solid ${a.value > 0 ? TONE[a.tone] ?? TONE.warning : TONE.good}`,
                    '&:hover': { bgcolor: 'action.hover' },
                  }}>
                  <Typography variant="h6" fontWeight={800}
                    sx={{ minWidth: 48, color: a.value > 0 ? TONE[a.tone] ?? TONE.warning : 'text.disabled' }}>
                    {a.value}
                  </Typography>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" fontWeight={600}>{a.label}</Typography>
                    <Typography variant="caption" color="text.secondary">{a.hint}</Typography>
                  </Box>
                  <OpenInNewIcon fontSize="small" sx={{ color: 'text.disabled' }} />
                </Stack>
              ))}
            </Stack>
          </Section>
        </Grid>

        {/* ── Response performance ── */}
        <Grid item xs={12} lg={7}>
          <Section title="Conversation Performance" subtitle="First response is measured from the first waiting message, not the last">
            <Grid container spacing={1.5} mb={1.5}>
              <Grid item xs={6} sm={3}>
                <Metric label="Avg. First Response" value={humanSeconds(data.performance.avgFirstResponseSec)} />
                {prev && <DeltaChip now={data.performance.avgFirstResponseSec} before={prev.performance.avgFirstResponseSec}
                  good="down" format={humanSeconds} comparedLabel={comparedBand.label} />}
              </Grid>
              <Grid item xs={6} sm={3}>
                <Metric label="Avg. Response" value={humanSeconds(data.performance.avgResponseSec)} />
                {prev && <DeltaChip now={data.performance.avgResponseSec} before={prev.performance.avgResponseSec}
                  good="down" format={humanSeconds} comparedLabel={comparedBand.label} />}
              </Grid>
              <Grid item xs={6} sm={3}>
                <Metric label="Replies Measured" value={data.performance.firstResponseCount.toLocaleString()} />
                {/* A count of how many replies could be measured is neither good nor bad news —
                    it rises with volume — so it is shown uncoloured. */}
                {prev && <DeltaChip now={data.performance.firstResponseCount} before={prev.performance.firstResponseCount}
                  good="none" comparedLabel={comparedBand.label} />}
              </Grid>
              <Grid item xs={6} sm={3}>
                <Metric label="Still Waiting" value={String(data.performance.awaitingReply)}
                  color={data.performance.awaitingReply > 0 ? TONE.critical : TONE.good} />
                {prev && <DeltaChip now={data.performance.awaitingReply} before={prev.performance.awaitingReply}
                  good="down" comparedLabel={comparedBand.label} />}
              </Grid>
            </Grid>
            {data.performance.sla.map((s) => (
              <Box key={s.key} sx={{ mb: 1 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography variant="caption" sx={{ flex: 1 }}>{s.label}</Typography>
                  <Typography variant="caption" fontWeight={700}>{s.value} {s.pct !== null && `· ${s.pct}%`}</Typography>
                </Stack>
                <LinearProgress variant="determinate" value={s.pct ?? 0}
                  sx={{ height: 7, borderRadius: 4, '& .MuiLinearProgress-bar': { backgroundColor: TONE[s.tone] } }} />
              </Box>
            ))}
            <Alert severity="info" sx={{ mt: 1.5, py: 0 }}>
              Avg. Resolution is not shown — {data.performance.resolution.reason}.
            </Alert>
          </Section>
        </Grid>

        {/* ── Trend: two charts, never two y-axes on one ── */}
        <Grid item xs={12} lg={7}>
          <Section title="Conversation Volume"
            subtitle={day ? `One day — click Clear above to see the trend again` : 'Click a day to narrow every figure on this page to it'}>
            {/* A one-day range returns one point, and a line chart of one point reads as broken
                rather than as narrow. The figures are shown as figures instead. */}
            {data.trend.length < 2 ? (
              <Grid container spacing={1.5}>
                <Grid item xs={6} sm={3}><Metric label="Incoming" value={(data.trend[0]?.messagesIn ?? 0).toLocaleString()} /></Grid>
                <Grid item xs={6} sm={3}><Metric label="Outgoing" value={(data.trend[0]?.messagesOut ?? 0).toLocaleString()} /></Grid>
                <Grid item xs={6} sm={3}><Metric label="Conversations started" value={(data.trend[0]?.conversations ?? 0).toLocaleString()} /></Grid>
                <Grid item xs={6} sm={3}><Metric label="Day" value={data.trend[0]?.date ?? data.range.from} /></Grid>
              </Grid>
            ) : (
            <ResponsiveContainer width="100%" height={240}>
              <LineChart data={data.trend} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
                style={{ cursor: 'pointer' }} onClick={pickDay}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,.08)" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <RTooltip contentStyle={{ background: '#111827', border: '1px solid #374151', borderRadius: 12 }} />
                <Legend />
                <Line {...motionProps(0)} type="monotone" dataKey="messagesIn" name="Incoming" stroke={SERIES[0]} strokeWidth={2} dot={{ r: 4 }} activeDot={{ r: 8 }} />
                <Line {...motionProps(1)} type="monotone" dataKey="messagesOut" name="Outgoing" stroke={SERIES[1]} strokeWidth={2} dot={{ r: 4 }} activeDot={{ r: 8 }} />
                <Line {...motionProps(2)} type="monotone" dataKey="conversations" name="Conversations started" stroke={SERIES[2]} strokeWidth={2} dot={{ r: 4 }} activeDot={{ r: 8 }} />
              </LineChart>
            </ResponsiveContainer>
            )}
          </Section>
        </Grid>

        <Grid item xs={12} lg={5}>
          {/* Separate chart because seconds and counts are different units */}
          <Section title="First Response Time"
            subtitle={day ? 'One day — click Clear above to see the trend again' : 'Seconds — kept on its own chart, never a second y-axis'}>
            {data.trend.length < 2 ? (
              <Metric label="Avg. first response"
                value={humanSeconds(data.trend[0]?.avgFirstResponseSec ?? null)} />
            ) : (
            <ResponsiveContainer width="100%" height={240}>
              <LineChart data={data.trend} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
                style={{ cursor: 'pointer' }} onClick={pickDay}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,.08)" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <RTooltip formatter={(v) => humanSeconds(typeof v === 'number' ? v : null)}
                  contentStyle={{ background: '#111827', border: '1px solid #374151', borderRadius: 12 }} />
                <Line {...motionProps(0)} type="monotone" dataKey="avgFirstResponseSec" name="Avg. first response"
                  stroke={SERIES[3]} strokeWidth={2} dot={{ r: 4 }} activeDot={{ r: 8 }} connectNulls />
              </LineChart>
            </ResponsiveContainer>
            )}
          </Section>
        </Grid>

        {/* ── Channels — unconnected ones say so ── */}
        <Grid item xs={12} lg={7}>
          <Section title="Omnichannel Performance" subtitle="Click a connected channel to narrow the whole page to it">
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
                  <TableCell>Channel</TableCell><TableCell align="right">Conversations</TableCell>
                  <TableCell align="right">In</TableCell><TableCell align="right">Out</TableCell>
                  <TableCell align="right">Avg. first reply</TableCell>
                </TableRow></TableHead>
                <TableBody>
                  {data.channels.map((c) => (
                    // Only a connected channel is clickable: narrowing to one that reports nothing
                    // would replace a labelled "Not connected" row with a screen full of zeros,
                    // which is the one thing this table was written to avoid.
                    <TableRow key={c.key} hover={c.connected}
                      selected={channel === c.key}
                      onClick={c.connected ? () => setChannel(channel === c.key ? '' : c.key) : undefined}
                      sx={{ opacity: c.connected ? 1 : 0.55, cursor: c.connected ? 'pointer' : 'default' }}>
                      <TableCell>
                        <Stack direction="row" spacing={1} alignItems="center">
                          <Typography variant="body2" fontWeight={600}>{c.label}</Typography>
                          {!c.connected && <Chip size="small" label="Not connected" sx={{ height: 18, fontSize: 10 }} />}
                          {channel === c.key && <Chip size="small" color="primary" label="Filtered" sx={{ height: 18, fontSize: 10 }} />}
                        </Stack>
                      </TableCell>
                      <TableCell align="right">
                        {c.connected ? c.conversations : '—'}
                        {c.connected && prev && <Box><DeltaChip dense good="up" comparedLabel={comparedBand.label}
                          now={c.conversations} before={prevChannel(c.key)?.conversations} /></Box>}
                      </TableCell>
                      <TableCell align="right">
                        {c.connected ? c.messagesIn : '—'}
                        {c.connected && prev && <Box><DeltaChip dense good="none" comparedLabel={comparedBand.label}
                          now={c.messagesIn} before={prevChannel(c.key)?.messagesIn} /></Box>}
                      </TableCell>
                      <TableCell align="right">
                        {c.connected ? c.messagesOut : '—'}
                        {c.connected && prev && <Box><DeltaChip dense good="none" comparedLabel={comparedBand.label}
                          now={c.messagesOut} before={prevChannel(c.key)?.messagesOut} /></Box>}
                      </TableCell>
                      <TableCell align="right">
                        {c.connected ? humanSeconds(c.avgFirstResponseSec) : '—'}
                        {c.connected && prev && <Box><DeltaChip dense good="down" format={humanSeconds}
                          comparedLabel={comparedBand.label}
                          now={c.avgFirstResponseSec} before={prevChannel(c.key)?.avgFirstResponseSec} /></Box>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          </Section>
        </Grid>

        {/* ── Audience — waits on the LINE Contacts module ── */}
        <Grid item xs={12} lg={5}>
          <Section title="Audience" subtitle="Who the people talking to us actually are">
            {data.audience.available ? (
              <Stack spacing={1}>
                {data.audience.groups.map((g, i) => (
                  <Stack key={g.key} direction="row" spacing={1.5} alignItems="center">
                    <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: SERIES[i % SERIES.length] }} />
                    <Typography variant="body2" sx={{ flex: 1 }}>{g.label}</Typography>
                    <Typography variant="body2" fontWeight={700}>{g.value.toLocaleString()}</Typography>
                  </Stack>
                ))}
              </Stack>
            ) : (
              <Alert severity="info">
                {data.audience.reason}. {data.audience.total.toLocaleString()} contacts are in respond.io, but
                nothing can split them into Customer / Agency / Sales until then — showing zeros here would be wrong.
              </Alert>
            )}
          </Section>
        </Grid>

        {/* ── Lead Journey + who falls out of it ── */}
        <Grid item xs={12} lg={7}>
          <Section title="Lead Journey" subtitle="From Agency Care deal stages — the same buckets as the Lead Status report">
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={data.funnel.stages} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,.08)" />
                <XAxis dataKey="label" interval={0} angle={-18} textAnchor="end" height={54} tick={(t) => <NameTick {...t} side="bottom" fontSize={10} />} />
                <YAxis tick={{ fontSize: 11 }} />
                <RTooltip contentStyle={{ background: '#111827', border: '1px solid #374151', borderRadius: 12 }} />
                <Bar {...motionProps(0)} dataKey="value" name="Leads" fill={SERIES[0]} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
            <Alert severity="warning" sx={{ mt: 1 }}>
              {data.funnel.coverage.unlinked.toLocaleString()} of {data.funnel.coverage.contacts.toLocaleString()} respond.io
              contacts are not linked to a lead, so they do not appear above.
              {data.funnel.coverage.unreachable > 0 &&
                ` ${data.funnel.coverage.unreachable} of them have neither a phone nor an email and can never be matched automatically.`}
            </Alert>
            <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
              Lost: {data.funnel.lost.missed} missed · {data.funnel.lost.cancelled} cancelled
            </Typography>
          </Section>
        </Grid>

        <Grid item xs={12} lg={5}>
          <Section title="Project Interest" subtitle="From the interested projects recorded on leads">
            {data.projects.length === 0
              ? <Typography variant="body2" color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>No projects recorded in this period</Typography>
              : (
                <ResponsiveContainer width="100%" height={Math.max(200, data.projects.length * 28)}>
                  <BarChart layout="vertical" data={data.projects} margin={{ top: 4, right: 16, left: 8, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,.08)" />
                    <XAxis type="number" tick={{ fontSize: 11 }} />
                    <YAxis type="category" dataKey="project" width={130} interval={0} tick={(t) => <NameTick {...t} fontSize={11} />} />
                    <RTooltip contentStyle={{ background: '#111827', border: '1px solid #374151', borderRadius: 12 }} />
                    <Bar {...motionProps(0)} dataKey="value" name="Leads" fill={SERIES[2]} radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
          </Section>
        </Grid>

        {/* ── Broadcast + Team ── */}
        <Grid item xs={12} lg={5}>
          <Section title="Broadcast" subtitle="Messages the team pushed out">
            <Grid container spacing={1.5}>
              <Grid item xs={6} sm={3}><Metric label="Broadcasts" value={String(data.broadcasts.broadcasts)} /></Grid>
              <Grid item xs={6} sm={3}><Metric label="Sent" value={String(data.broadcasts.sent)} /></Grid>
              <Grid item xs={6} sm={3}><Metric label="Delivered" value={String(data.broadcasts.delivered)} /></Grid>
              <Grid item xs={6} sm={3}>
                <Metric label="Failed" value={String(data.broadcasts.failed)} color={data.broadcasts.failed > 0 ? TONE.critical : undefined} />
              </Grid>
            </Grid>
          </Section>
        </Grid>

        <Grid item xs={12} lg={7}>
          <Section title="Team Performance"
            subtitle={data.team.scope === 'own' ? 'You can see your own row only' : 'Assignees in respond.io'}>
            {data.team.rows.length === 0 ? (
              <Alert severity="info">
                {data.team.scope === 'own'
                  ? 'None of the respond.io conversations are assigned to your account.'
                  : 'No conversations have an assignee yet.'}
              </Alert>
            ) : (
              <Table size="small">
                <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
                  <TableCell>Assignee</TableCell><TableCell align="right">Contacts</TableCell><TableCell align="right">Open</TableCell>
                </TableRow></TableHead>
                <TableBody>
                  {data.team.rows.map((t) => (
                    <TableRow key={t.assigneeId}>
                      <TableCell sx={{ fontWeight: 600 }}>{t.name}</TableCell>
                      <TableCell align="right">{t.contacts}</TableCell>
                      <TableCell align="right">{t.open}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Section>
        </Grid>

        {/* ── Lifecycle mix — shows which values are not real leads ── */}
        <Grid item xs={12}>
          <Section title="respond.io Lifecycle Mix" subtitle="The values this workspace actually uses">
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              {data.funnel.lifecycles.map((l) => (
                <Tooltip key={l.value} title={l.counted ? '' : 'Not a real lead — excluded from lead counts'}>
                  <Chip size="small" label={`${l.value} · ${l.count}`} variant={l.counted ? 'filled' : 'outlined'}
                    sx={{ opacity: l.counted ? 1 : 0.55 }} />
                </Tooltip>
              ))}
            </Stack>
          </Section>
        </Grid>
      </Grid>
    </Box>
  );
}

function Section({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <Paper sx={{ p: 2, borderRadius: 3, height: '100%' }}>
      <Typography variant="subtitle1" fontWeight={800}>{title}</Typography>
      {subtitle && <Typography variant="caption" color="text.secondary" display="block" mb={1.5}>{subtitle}</Typography>}
      {children}
    </Paper>
  );
}

/**
 * `to` is optional on purpose: a figure with nowhere honest to go renders exactly as before, with
 * no hover and no pointer. See components/DrillDown.tsx.
 */
function Metric({ label, value, color, to }: { label: string; value: string; color?: string; to?: string }) {
  return (
    <DrillDown to={to} label={to ? `Open ${label}` : undefined}>
      <Box>
        <Typography variant="h6" fontWeight={800} sx={{ color: color ?? 'text.primary' }}>{value}</Typography>
        <Typography variant="caption" color="text.secondary">{label}</Typography>
      </Box>
    </DrillDown>
  );
}
