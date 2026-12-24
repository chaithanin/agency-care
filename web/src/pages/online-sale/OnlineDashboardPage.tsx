import { ReactNode, useCallback, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Grid, Link, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import InsightsRoundedIcon from '@mui/icons-material/InsightsRounded';
import { api, errMsg } from '../../api/client';
import LoadError from '../../components/LoadError';
import { CardSkeleton } from '../../components/Skeletons';
import { usePageState } from '../../hooks/usePageState';
import { businessDaysAgo, businessToday } from '../../utils/today';
import SourcesPanel from './SourcesPanel';
import TeamSection from './TeamSection';
import { dayLabel, howLong, leadsLink, originLabel, type Kind } from './onlineLeads';

/**
 * Online Sale → Online Dashboard (owner, 2026-11-27): online leads per source and day, the backlog
 * with no seller, how fast the first answer came (only leads that HAD the 1-hour target — the
 * November import is history and is not counted as late), and what the leads became.
 *
 * Leads and message contacts are counted apart (2026-12-08), by the same rule as Online Leads, and
 * every number opens that list with the same section and dates, so the two pages show the same.
 */
interface Response { withTarget: number; answered: number; onTime: number; onTimePct: number | null; medianMinutes: number | null; waitingLate: number }
interface Part {
  total: number;
  /** Null when it could not be read. */
  unassignedNow: number | null;
  response: Response;
  byOrigin: Record<string, { leads: number; assigned: number; viewing: number; deal: number }>;
  byDay: ({ day: string } & Record<string, number | string>)[];
}
interface Summary extends Part {
  capped: boolean; viewing: number; deal: number; messages: Part; olderAdded: { leads: number; messages: number } | null; incomplete: boolean; missing: string[];
}
const n = (v: number | null | undefined) => (v === null || v === undefined ? '—' : v.toLocaleString('en-US'));

/** One number; it opens the records behind it when there is a list to open. */
function NumberBox({ label, value, sub, to }: { label: string; value: string; sub?: string; to?: string }) {
  const body = (
    <Paper variant="outlined" sx={{ p: 2, height: '100%', '&:hover': to ? { borderColor: 'primary.main' } : undefined }}>
      <Typography variant="h4" fontWeight={800}>{value}</Typography>
      <Typography variant="body1" fontWeight={700}>{label}</Typography>
      {sub && <Typography variant="body2" color="text.secondary">{sub}</Typography>}
    </Paper>
  );
  return to ? <Box component={RouterLink} to={to} sx={{ textDecoration: 'none', color: 'inherit', display: 'block', height: '100%' }}>{body}</Box> : body;
}

/** The same four numbers for leads and for message contacts; only the words differ. */
function Numbers({ p, kind, days, range }: { p: Part; kind: Kind; days: number; range: { from: string; to: string } }) {
  const r = p.response;
  const decided = r.answered + r.waitingLate;
  const link = (view: string, dated: boolean) => leadsLink({ kind: kind === 'message' ? 'message' : '', view, ...(dated ? range : {}) });
  return (
    <Grid container spacing={1.5} mb={2}>
      <Grid item xs={6} md={3}><NumberBox label={kind === 'lead' ? 'Online leads' : 'Message contacts'} value={n(p.total)} sub={`arrived in the last ${days} days`} to={link('all', true)} /></Grid>
      <Grid item xs={6} md={3}><NumberBox label="No seller yet" value={n(p.unassignedNow)} sub={p.unassignedNow === null ? 'could not be read just now' : 'right now, all dates'} to={link('unassigned', false)} /></Grid>
      <Grid item xs={6} md={3}>
        <NumberBox label="Answered within 1 hour" value={r.onTimePct === null ? '—' : `${r.onTimePct}%`}
          sub={decided ? `${n(r.onTime)} of ${n(decided)} whose hour is over or who were answered${r.medianMinutes === null ? '' : ` · half of them within ${howLong(r.medianMinutes)}`}` : 'none had the 1-hour target yet'} />
      </Grid>
      <Grid item xs={6} md={3}><NumberBox label="Waiting past the hour" value={n(r.waitingLate)} sub="not answered yet; Overdue also lists late follow-ups" to={link('overdue', true)} /></Grid>
    </Grid>
  );
}

function Wide({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Paper variant="outlined" sx={{ mb: 2, overflowX: 'auto' }}>
      <Typography variant="body1" fontWeight={700} sx={{ p: 1.5, pb: 0 }}>{title}</Typography>
      {children}
    </Paper>
  );
}

const byCount = (p: Part) => Object.keys(p.byOrigin).sort((a, b) => p.byOrigin[b].leads - p.byOrigin[a].leads);

export default function OnlineDashboardPage() {
  const [days, setDays] = usePageState('onlineDash.days', 30);
  const [s, setS] = useState<Summary | null>(null);
  const [error, setError] = useState('');
  // Bangkok days, from the shared helpers (a hand-rolled +7 hours is what the date sweep forbids)
  const range = { from: businessDaysAgo(days - 1), to: businessToday() };

  const load = useCallback(() => {
    let alive = true;
    setError(''); setS(null);
    api.get<Summary>('/online-sale/summary', { params: { from: businessDaysAgo(days - 1), to: businessToday() } })
      .then((r) => { if (alive) setS(r.data); }).catch((e) => { if (alive) setError(errMsg(e)); });
    return () => { alive = false; };
  }, [days]);
  useEffect(load, [load]);

  const origins = s ? byCount(s) : [];
  const chats = s ? byCount(s.messages) : [];
  const perDay = new Map<string, { leads: Record<string, number | string>; messages: number }>();
  if (s) {
    const dayOf = (d: string) => { if (!perDay.has(d)) perDay.set(d, { leads: {}, messages: 0 }); return perDay.get(d)!; };
    for (const d of s.byDay) dayOf(d.day).leads = d;
    for (const d of s.messages.byDay) dayOf(d.day).messages = chats.reduce((a, o) => a + Number(d[o] ?? 0), 0);
  }
  const older = s?.olderAdded;

  return (
    <Box>
      <Stack direction="row" alignItems="center" gap={1} mb={0.5} flexWrap="wrap">
        <InsightsRoundedIcon color="primary" />
        <Typography variant="h5" fontWeight={800} sx={{ flex: 1 }}>Online Dashboard</Typography>
        <ToggleButtonGroup exclusive size="small" value={days} onChange={(_, v) => v && setDays(v)} aria-label="Period">
          {[7, 30, 90].map((d) => <ToggleButton key={d} value={d} sx={{ px: 2, fontWeight: 700 }}>{d} days</ToggleButton>)}
        </ToggleButtonGroup>
      </Stack>
      <Typography variant="body2" color="text.secondary" mb={2} maxWidth="90ch">
        Who arrived from {dayLabel(range.from)} to {dayLabel(range.to)}, by the day they reached out. Leads are people we can reach;
        message contacts only wrote in a chat and are counted apart. Every number opens its list. First answers count only those that had the
        1-hour target; the November Zoho import is not counted as late.
      </Typography>

      {error ? <LoadError what="the online dashboard" error={error} onRetry={load} /> : !s ? <CardSkeleton count={8} height={110} /> : (
        <>
          {s.capped && <Alert severity="warning" sx={{ mb: 1.5 }}>Only the first 20,000 records of this period are counted. Choose a shorter period.</Alert>}
          {s.incomplete && <Alert severity="warning" sx={{ mb: 1.5 }}>Could not be read just now: {s.missing.join(', ')}. Those figures are too low or missing.</Alert>}

          <Typography variant="h6" fontWeight={800} mb={1}>Leads</Typography>
          <Numbers p={s} kind="lead" days={days} range={range} />
          <Typography variant="h6" fontWeight={800} mb={1}>Messages</Typography>
          <Numbers p={s.messages} kind="message" days={days} range={range} />
          {older && older.leads + older.messages > 0 && (
            <Alert severity="info" sx={{ mb: 2 }}>
              Also added in these days: {n(older.leads)} older {older.leads === 1 ? 'lead' : 'leads'} and {n(older.messages)} older message {older.messages === 1 ? 'contact' : 'contacts'}.
              They reached out before {dayLabel(range.from)} and their records came in now, so they count in the totals of Online Leads and not in this period.
            </Alert>
          )}
        </>
      )}

      <SourcesPanel startOpen />

      {/* the online team, person by person, over days of its own (2026-12-10) */}
      <TeamSection />

      {s && !error && (
        <>
          <Wide title="Leads by where they came from">
            <Table size="small">
              <TableHead>
                <TableRow sx={{ '& th': { fontWeight: 700 } }}>
                  <TableCell>Came from</TableCell><TableCell align="right">Leads</TableCell><TableCell align="right">With a seller</TableCell>
                  <TableCell align="right">Viewing booked</TableCell><TableCell align="right">Deal</TableCell><TableCell align="right">Lead → deal</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {origins.map((o) => {
                  const r = s.byOrigin[o];
                  return (
                    <TableRow key={o} hover>
                      <TableCell><Link component={RouterLink} to={leadsLink({ view: 'all', origin: o, ...range })}>{originLabel(o)}</Link></TableCell>
                      <TableCell align="right">{n(r.leads)}</TableCell><TableCell align="right">{n(r.assigned)}</TableCell>
                      <TableCell align="right">{n(r.viewing)}</TableCell><TableCell align="right">{n(r.deal)}</TableCell>
                      <TableCell align="right">{r.leads ? `${Math.round((r.deal / r.leads) * 1000) / 10}%` : '—'}</TableCell>
                    </TableRow>
                  );
                })}
                {!origins.length && <TableRow><TableCell colSpan={6}><Typography variant="body2" color="text.secondary">No online leads in this period.</Typography></TableCell></TableRow>}
                {origins.length > 0 && (
                  <TableRow sx={{ '& td': { fontWeight: 700 } }}>
                    <TableCell>Total</TableCell><TableCell align="right">{n(s.total)}</TableCell>
                    <TableCell align="right">{n(origins.reduce((a, o) => a + s.byOrigin[o].assigned, 0))}</TableCell>
                    <TableCell align="right">{n(s.viewing)}</TableCell><TableCell align="right">{n(s.deal)}</TableCell>
                    <TableCell align="right">{s.total ? `${Math.round((s.deal / s.total) * 1000) / 10}%` : '—'}</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </Wide>

          {chats.length > 0 && (
            <Wide title="Message contacts by where they came from">
              <Table size="small">
                <TableBody>
                  {chats.map((o) => (
                    <TableRow key={o} hover>
                      <TableCell><Link component={RouterLink} to={leadsLink({ kind: 'message', view: 'all', origin: o, ...range })}>{originLabel(o)}</Link></TableCell>
                      <TableCell align="right">{n(s.messages.byOrigin[o].leads)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Wide>
          )}

          <Wide title="Per day">
            <Table size="small">
              <TableHead>
                <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                  <TableCell>Day</TableCell>
                  {origins.map((o) => <TableCell key={o} align="right">{originLabel(o)}</TableCell>)}
                  <TableCell align="right">Leads</TableCell>
                  <TableCell align="right">Message contacts</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {[...perDay].sort(([a], [b]) => b.localeCompare(a)).map(([day, d]) => (
                  <TableRow key={day} hover>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}><Link component={RouterLink} to={leadsLink({ view: 'all', from: day, to: day })}>{dayLabel(day)}</Link></TableCell>
                    {origins.map((o) => <TableCell key={o} align="right">{n(Number(d.leads[o] ?? 0))}</TableCell>)}
                    <TableCell align="right" sx={{ fontWeight: 700 }}>{n(origins.reduce((a, o) => a + Number(d.leads[o] ?? 0), 0))}</TableCell>
                    <TableCell align="right">{n(d.messages)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Wide>
        </>
      )}
    </Box>
  );
}
