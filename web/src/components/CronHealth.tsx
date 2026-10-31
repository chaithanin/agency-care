import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, Paper, Table, TableBody, TableCell, TableHead, TableRow, Tooltip, Typography,
} from '@mui/material';
import { Refresh } from '@mui/icons-material';
import { api, errMsg } from '../api/client';
import { CardSkeleton } from './Skeletons';

/**
 * Scheduled jobs, and when each one last actually ran.
 *
 * Why this exists: nearly every scheduled job in this product logs only when it ACTS, so a job
 * that is quiet looks identical whether its switch is off, it had nothing to do, or it cannot act
 * at all. On 31 Oct 2026 ten of the thirty-one cron-bearing services had written nothing for a
 * month, and two of them turned out to be permanently broken — one escalation that had never
 * escalated anything, one nightly roll-over gated on a flag retired a year before. Both were found
 * by reading two weeks of logs by hand. This is that reading, done by the server.
 *
 * It is deliberately a list of facts rather than a verdict. The only claim it makes is "overdue",
 * and only where it has two runs to compare: more than three of a job's own observed intervals
 * since the last one. It never guesses from a schedule it cannot see.
 */

type JobState = 'never' | 'ok' | 'overdue' | 'unknown';

interface CronJobHealth {
  job: string;
  lastRunAt: string | null;
  prevRunAt: string | null;
  revision: string | null;
  observedEverySeconds: number | null;
  ageSeconds: number | null;
  state: JobState;
}

interface Payload {
  jobs: CronJobHealth[];
  since: string | null;
  counts: Partial<Record<JobState, number>>;
}

/** "3 days", "4 hours", "12 minutes" — one unit, because a second one is never what is being asked. */
function duration(seconds: number | null): string {
  if (seconds == null) return '—';
  const units: [number, string][] = [[86400, 'day'], [3600, 'hour'], [60, 'minute'], [1, 'second']];
  for (const [size, name] of units) {
    if (seconds >= size) {
      const n = Math.floor(seconds / size);
      return `${n} ${name}${n === 1 ? '' : 's'}`;
    }
  }
  return 'just now';
}

const STATE_STYLE: Record<JobState, { label: string; color: string; why: string }> = {
  never: {
    label: 'never run',
    color: '#C62828',
    why: 'No run has ever been recorded. Either the job cannot run, or it has not had a chance to since this tracking began.',
  },
  overdue: {
    label: 'overdue',
    color: '#EF6C00',
    why: 'More than three of this job\'s own observed intervals have passed since its last run.',
  },
  unknown: {
    label: 'one run only',
    color: '#616161',
    why: 'It has run once, so there is no interval to measure it against yet.',
  },
  ok: {
    label: 'running',
    color: '#2E7D32',
    why: 'It last ran within three of its own observed intervals.',
  },
};

export default function CronHealth() {
  const [data, setData] = useState<Payload | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    setErr('');
    api.get<Payload>('/automation/cron-health')
      .then((r) => setData(r.data))
      .catch((e) => setErr(errMsg(e)))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  if (err) return <Alert severity="error" action={<Button size="small" onClick={load}>Retry</Button>}>{err}</Alert>;
  if (!data) return <CardSkeleton count={3} height={90} />;

  const { jobs, since, counts } = data;

  return (
    <Box>
      <Paper sx={{ p: 2, mb: 2 }}>
        <Box display="flex" alignItems="center" flexWrap="wrap" gap={1} mb={1}>
          <Typography variant="subtitle1" fontWeight={700}>Scheduled jobs</Typography>
          <Box flexGrow={1} />
          {(['never', 'overdue', 'unknown', 'ok'] as JobState[]).map((s) => (
            counts[s] ? (
              <Tooltip key={s} title={STATE_STYLE[s].why}>
                <Chip
                  size="small"
                  label={`${counts[s]} ${STATE_STYLE[s].label}`}
                  sx={{ bgcolor: STATE_STYLE[s].color, color: '#fff', fontWeight: 700 }}
                />
              </Tooltip>
            ) : null
          ))}
          <Button size="small" startIcon={<Refresh />} onClick={load} disabled={loading}>Refresh</Button>
        </Box>
        <Typography variant="body2" color="text.secondary">
          Most jobs here only write to the log when they act, so a quiet job and a broken job look
          the same from outside. This is when each one last actually ran.
          {since && ` Nothing is known from before ${new Date(since).toLocaleString()}, when this tracking began.`}
        </Typography>
      </Paper>

      <Paper sx={{ overflowX: 'auto' }}>
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell>Job</TableCell>
              <TableCell>State</TableCell>
              <TableCell>Last run</TableCell>
              <TableCell>Normally every</TableCell>
              <TableCell>Ran on</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {jobs.map((j) => (
              <TableRow key={j.job} hover>
                <TableCell sx={{ fontFamily: 'monospace', whiteSpace: 'nowrap' }}>{j.job}</TableCell>
                <TableCell>
                  <Tooltip title={STATE_STYLE[j.state].why}>
                    <Chip
                      size="small"
                      label={STATE_STYLE[j.state].label}
                      sx={{ bgcolor: STATE_STYLE[j.state].color, color: '#fff', fontWeight: 700 }}
                    />
                  </Tooltip>
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {j.lastRunAt ? (
                    <Tooltip title={new Date(j.lastRunAt).toLocaleString()}>
                      <span>{duration(j.ageSeconds)} ago</span>
                    </Tooltip>
                  ) : '—'}
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{duration(j.observedEverySeconds)}</TableCell>
                <TableCell sx={{ fontFamily: 'monospace', fontSize: 12 }}>{j.revision ?? '—'}</TableCell>
              </TableRow>
            ))}
            {!jobs.length && (
              <TableRow>
                <TableCell colSpan={5}>
                  <Typography variant="body2" color="text.secondary">No scheduled jobs are registered.</Typography>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </Paper>
    </Box>
  );
}
