import { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Box, Grid, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import InsightsRoundedIcon from '@mui/icons-material/InsightsRounded';
import { api, errMsg } from '../../api/client';
import { ORIGIN_LABEL, OriginKey } from '../../utils/origin';
import LoadError from '../../components/LoadError';
import { businessDaysAgo, businessToday } from '../../utils/today';

/**
 * Online Sale → Online Dashboard (owner, 2026-11-27): online leads per source and day, the backlog
 * with no seller, how fast the first answer came (only leads that HAD the 1-hour target — the
 * November import is history and is not counted as late), and what the leads became.
 */
interface Summary {
  total: number;
  capped?: boolean;
  unassignedNow: number;
  response: { withTarget: number; answered: number; onTime: number; onTimePct: number | null; medianMinutes: number | null; waitingLate: number };
  byOrigin: Record<string, { leads: number; assigned: number; viewing: number; deal: number }>;
  byDay: ({ day: string } & Record<string, number | string>)[];
  viewing: number;
  deal: number;
}
const n = (v: number | null | undefined) => (v === null || v === undefined ? '—' : v.toLocaleString('en-US'));

/** One number; it opens the leads behind it when there is a list to open. */
function NumberBox({ label, value, sub, to }: { label: string; value: string; sub?: string; to?: string }) {
  const body = (
    <Paper variant="outlined" sx={{ p: 2, height: '100%', '&:hover': to ? { borderColor: 'primary.main' } : undefined }}>
      <Typography variant="h4" fontWeight={800}>{value}</Typography>
      <Typography variant="body2" fontWeight={700}>{label}</Typography>
      {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
    </Paper>
  );
  return to ? <Box component={RouterLink} to={to} sx={{ textDecoration: 'none', color: 'inherit', display: 'block', height: '100%' }}>{body}</Box> : body;
}

export default function OnlineDashboardPage() {
  const [days, setDays] = useState(30);
  const [s, setS] = useState<Summary | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setError(''); setS(null);
    // Bangkok days, from the shared helpers (a hand-rolled +7 hours is what the date sweep forbids)
    api.get<Summary>('/online-sale/summary', { params: { from: businessDaysAgo(days - 1), to: businessToday() } }).then((r) => setS(r.data)).catch((e) => setError(errMsg(e)));
  }, [days]);
  useEffect(load, [load]);

  const origins = s ? (Object.keys(s.byOrigin) as OriginKey[]).sort((a, b) => s.byOrigin[b].leads - s.byOrigin[a].leads) : [];

  return (
    <Box>
      <Stack direction="row" alignItems="center" gap={1} mb={0.5} flexWrap="wrap">
        <InsightsRoundedIcon color="primary" />
        <Typography variant="h5" fontWeight={800} sx={{ flex: 1 }}>Online Dashboard</Typography>
        <ToggleButtonGroup exclusive size="small" value={days} onChange={(_, v) => v && setDays(v)}>
          {[7, 30, 90].map((d) => <ToggleButton key={d} value={d} sx={{ px: 2, fontWeight: 700 }}>{d} days</ToggleButton>)}
        </ToggleButtonGroup>
      </Stack>
      <Typography variant="body2" color="text.secondary" mb={2} maxWidth="80ch">
        Online leads that arrived in the period, by where they came from. First-answer figures count only leads that had the
        1-hour target (leads arriving from now on); the November Zoho import is not counted as late.
      </Typography>

      {error ? <LoadError what="the online dashboard" error={error} onRetry={load} /> : !s ? <Typography color="text.secondary">Loading…</Typography> : (
        <>
          {s.capped && <Typography variant="caption" color="warning.main" display="block" mb={1}>Only the first 20,000 leads of this period are counted — choose a shorter period.</Typography>}
          <Grid container spacing={1.5} mb={2}>
            <Grid item xs={6} md={3}><NumberBox label="Online leads" value={n(s.total)} sub={`last ${days} days`} to="/online-sale?view=all" /></Grid>
            <Grid item xs={6} md={3}><NumberBox label="No seller yet" value={n(s.unassignedNow)} sub="right now, all time" to="/online-sale?view=unassigned" /></Grid>
            <Grid item xs={6} md={3}>
              <NumberBox label="Answered within 1 hour" value={s.response.onTimePct === null ? '—' : `${s.response.onTimePct}%`}
                sub={`${n(s.response.onTime)} of ${n(s.response.withTarget)} with a target · median ${s.response.medianMinutes === null ? '—' : `${s.response.medianMinutes} min`}`} />
            </Grid>
            <Grid item xs={6} md={3}><NumberBox label="Waiting past the target" value={n(s.response.waitingLate)} sub="not answered yet" to="/online-sale?view=overdue" /></Grid>
          </Grid>

          <Paper variant="outlined" sx={{ mb: 2, overflowX: 'auto' }}>
            <Typography fontWeight={700} sx={{ p: 1.5, pb: 0 }}>By where they came from</Typography>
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
                      <TableCell><RouterLink to={`/online-sale?view=all&origin=${o}`}>{ORIGIN_LABEL[o] ?? o}</RouterLink></TableCell>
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
          </Paper>

          <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
            <Typography fontWeight={700} sx={{ p: 1.5, pb: 0 }}>Per day</Typography>
            <Table size="small">
              <TableHead>
                <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                  <TableCell>Day</TableCell>
                  {origins.map((o) => <TableCell key={o} align="right">{ORIGIN_LABEL[o] ?? o}</TableCell>)}
                  <TableCell align="right">Total</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {[...s.byDay].reverse().map((d) => (
                  <TableRow key={d.day} hover>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{d.day}</TableCell>
                    {origins.map((o) => <TableCell key={o} align="right">{n((d[o] as number) ?? 0)}</TableCell>)}
                    <TableCell align="right" sx={{ fontWeight: 700 }}>{n(origins.reduce((a, o) => a + (((d[o] as number) ?? 0)), 0))}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Paper>
        </>
      )}
    </Box>
  );
}
