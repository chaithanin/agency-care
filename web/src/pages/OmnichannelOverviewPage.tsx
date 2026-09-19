import { useCallback, useEffect, useState } from 'react';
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
import { CardSkeleton } from '../components/Skeletons';
import {
  DATE_PRESETS, OmniData, SERIES, TONE, agoText, fmtDateTime, humanSeconds, isoDaysAgo, isoToday,
} from '../components/omnichannel/types';

export default function OmnichannelOverviewPage() {
  const [data, setData] = useState<OmniData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [preset, setPreset] = useState('30');
  const [channel, setChannel] = useState('');
  const [elapsed, setElapsed] = useState<number | null>(null);

  // Global filter — one request drives every box, so they can never disagree
  const load = useCallback(() => {
    setLoading(true);
    const t0 = performance.now();
    const days = Number(preset);
    api.get<OmniData>('/omnichannel', {
      params: { from: isoDaysAgo(days - 1), to: isoToday(), channel: channel || undefined },
    })
      .then((r) => { setData(r.data); setElapsed(Math.round(performance.now() - t0)); setError(''); })
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  }, [preset, channel]);

  useEffect(load, [load]);

  if (loading && !data) return <><CardSkeleton count={8} height={80} /><CardSkeleton count={2} height={260} /></>;
  if (error && !data) return <LoadError what="the omnichannel overview" error={error} onRetry={load} />;
  if (!data) return null;

  const { meta } = data;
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
        <TextField size="small" select label="Period" value={preset} onChange={(e) => setPreset(e.target.value)} sx={{ minWidth: 150 }}>
          {DATE_PRESETS.map((p) => <MenuItem key={p.key} value={p.key}>{p.label}</MenuItem>)}
        </TextField>
        <TextField size="small" select label="Channel" value={channel} onChange={(e) => setChannel(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="">All channels</MenuItem>
          {data.channels.filter((c) => c.connected).map((c) => <MenuItem key={c.key} value={c.key}>{c.label}</MenuItem>)}
        </TextField>
        <Button size="small" startIcon={<RefreshIcon />} onClick={load} disabled={loading}>Refresh</Button>
      </Stack>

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

      {/* ── KPI row — at most 8, no technical metrics ── */}
      <Grid container spacing={1.5} mb={2}>
        {data.kpis.map((k) => (
          <Grid item xs={6} sm={4} md={3} lg={1.5} key={k.key}>
            <Paper sx={{ p: 1.75, borderRadius: 3, height: '100%' }}>
              <Typography variant="h5" fontWeight={800} sx={{ color: k.tone ? TONE[k.tone] : 'text.primary' }}>
                {k.value === null ? '—' : k.unit === 'seconds' ? humanSeconds(k.value) : k.value.toLocaleString()}
                {k.unit === '%' && k.value !== null ? '%' : ''}
              </Typography>
              <Typography variant="caption" fontWeight={600} color="text.secondary">{k.label}</Typography>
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
              <Grid item xs={6} sm={3}><Metric label="Avg. First Response" value={humanSeconds(data.performance.avgFirstResponseSec)} /></Grid>
              <Grid item xs={6} sm={3}><Metric label="Avg. Response" value={humanSeconds(data.performance.avgResponseSec)} /></Grid>
              <Grid item xs={6} sm={3}><Metric label="Replies Measured" value={data.performance.firstResponseCount.toLocaleString()} /></Grid>
              <Grid item xs={6} sm={3}>
                <Metric label="Still Waiting" value={String(data.performance.awaitingReply)}
                  color={data.performance.awaitingReply > 0 ? TONE.critical : TONE.good} />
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
          <Section title="Conversation Volume" subtitle="Messages in and out per day">
            <ResponsiveContainer width="100%" height={240}>
              <LineChart data={data.trend} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,.08)" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <RTooltip contentStyle={{ background: '#111827', border: '1px solid #374151', borderRadius: 12 }} />
                <Legend />
                <Line type="monotone" dataKey="messagesIn" name="Incoming" stroke={SERIES[0]} strokeWidth={2} dot={{ r: 4 }} activeDot={{ r: 8 }} />
                <Line type="monotone" dataKey="messagesOut" name="Outgoing" stroke={SERIES[1]} strokeWidth={2} dot={{ r: 4 }} activeDot={{ r: 8 }} />
                <Line type="monotone" dataKey="conversations" name="Conversations started" stroke={SERIES[2]} strokeWidth={2} dot={{ r: 4 }} activeDot={{ r: 8 }} />
              </LineChart>
            </ResponsiveContainer>
          </Section>
        </Grid>

        <Grid item xs={12} lg={5}>
          {/* Separate chart because seconds and counts are different units */}
          <Section title="First Response Time" subtitle="Seconds — kept on its own chart, never a second y-axis">
            <ResponsiveContainer width="100%" height={240}>
              <LineChart data={data.trend} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,.08)" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <RTooltip formatter={(v) => humanSeconds(typeof v === 'number' ? v : null)}
                  contentStyle={{ background: '#111827', border: '1px solid #374151', borderRadius: 12 }} />
                <Line type="monotone" dataKey="avgFirstResponseSec" name="Avg. first response"
                  stroke={SERIES[3]} strokeWidth={2} dot={{ r: 4 }} activeDot={{ r: 8 }} connectNulls />
              </LineChart>
            </ResponsiveContainer>
          </Section>
        </Grid>

        {/* ── Channels — unconnected ones say so ── */}
        <Grid item xs={12} lg={7}>
          <Section title="Omnichannel Performance" subtitle="A channel with no connection is labelled, not shown as zero">
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
                  <TableCell>Channel</TableCell><TableCell align="right">Conversations</TableCell>
                  <TableCell align="right">In</TableCell><TableCell align="right">Out</TableCell>
                  <TableCell align="right">Avg. first reply</TableCell>
                </TableRow></TableHead>
                <TableBody>
                  {data.channels.map((c) => (
                    <TableRow key={c.key} sx={{ opacity: c.connected ? 1 : 0.55 }}>
                      <TableCell>
                        <Stack direction="row" spacing={1} alignItems="center">
                          <Typography variant="body2" fontWeight={600}>{c.label}</Typography>
                          {!c.connected && <Chip size="small" label="Not connected" sx={{ height: 18, fontSize: 10 }} />}
                        </Stack>
                      </TableCell>
                      <TableCell align="right">{c.connected ? c.conversations : '—'}</TableCell>
                      <TableCell align="right">{c.connected ? c.messagesIn : '—'}</TableCell>
                      <TableCell align="right">{c.connected ? c.messagesOut : '—'}</TableCell>
                      <TableCell align="right">{c.connected ? humanSeconds(c.avgFirstResponseSec) : '—'}</TableCell>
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
                <XAxis dataKey="label" tick={{ fontSize: 10 }} interval={0} angle={-18} textAnchor="end" height={54} />
                <YAxis tick={{ fontSize: 11 }} />
                <RTooltip contentStyle={{ background: '#111827', border: '1px solid #374151', borderRadius: 12 }} />
                <Bar dataKey="value" name="Leads" fill={SERIES[0]} radius={[4, 4, 0, 0]} />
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
                    <YAxis type="category" dataKey="project" width={130} tick={{ fontSize: 11 }} />
                    <RTooltip contentStyle={{ background: '#111827', border: '1px solid #374151', borderRadius: 12 }} />
                    <Bar dataKey="value" name="Leads" fill={SERIES[2]} radius={[0, 4, 4, 0]} />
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

function Metric({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <Box>
      <Typography variant="h6" fontWeight={800} sx={{ color: color ?? 'text.primary' }}>{value}</Typography>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
    </Box>
  );
}
