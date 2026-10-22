import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, Paper, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, Tooltip, Typography,
} from '@mui/material';
import SyncProblemIcon from '@mui/icons-material/SyncProblem';
import RefreshIcon from '@mui/icons-material/Refresh';
import ReplayIcon from '@mui/icons-material/Replay';
import { api, errMsg } from '../api/client';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import { TableSkeleton } from '../components/Skeletons';
import TablePager from '../components/TablePager';
import { usePagination } from '../hooks/usePagination';
import { confirmAction } from '../components/confirm';
import { toast } from '../components/toast';
import { formatDate } from '../utils/format';

/**
 * Agency changes that gave up reaching CTN Booking.
 *
 * Every change to an agency is queued rather than posted inline, so an agency write never fails
 * because CTN is slow. A delivery that keeps failing backs off, and after eight attempts — or on
 * any permanent 4xx — the event is parked. The code called that "parked for an operator", but
 * there was no operator view, no endpoint and no way to send one again: a parked event sat in the
 * table permanently and nobody was told. The only record was the Cloud Run log.
 *
 * This is that view. Retrying starts an event's attempts over, because somebody presses it when
 * something outside the queue changed — CTN came back, a secret was fixed — and the attempt count
 * from the old outage says nothing about the new one.
 *
 * Retry only moves the queue. The scheduled sweep does the sending, so this cannot deliver
 * anything the configuration would not otherwise allow, and a retry of an event CTN rejects
 * permanently will simply come back here.
 */

interface Stuck {
  id: string;
  eventType: string;
  attempts: number;
  lastError: string;
  createdAt: string;
  agencyId: string | null;
}

interface Queue {
  pending: number;
  failed: number;
  deadLetter: number;
  healthy: boolean;
  oldestStuckAt: string | null;
  lastError: string | null;
}

interface Status {
  outbound: boolean;
  inbound: boolean;
  sso: boolean;
  queue: Queue;
}

export default function CtnDeliveryPage() {
  const [status, setStatus] = useState<Status | null>(null);
  const [rows, setRows] = useState<Stuck[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setRows(null);
    setLoadError('');
    Promise.all([
      api.get<Status>('/integration/ctn/status'),
      api.get<Stuck[]>('/integration/ctn/outbox/stuck'),
    ])
      .then(([s, r]) => {
        setStatus(s.data);
        setRows(r.data);
      })
      .catch((e) => {
        setRows([]);
        setLoadError(errMsg(e));
      });
  }, []);

  useEffect(load, [load]);

  const pg = usePagination(rows ?? [], 'ctn.stuck');

  const retryAll = async () => {
    const n = rows?.length ?? 0;
    const ok = await confirmAction({
      title: `Queue ${n} event${n === 1 ? '' : 's'} again?`,
      message:
        'Each one starts its attempts over and the next sweep picks it up, within about thirty '
        + 'seconds. If CTN still refuses them, they come back to this page.',
      confirmLabel: `Yes, retry ${n}`,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await api.post<{ retried: number; skipped: number }>(
        '/integration/ctn/outbox/retry', {},
      );
      toast.success(`${r.data.retried} event${r.data.retried === 1 ? '' : 's'} queued again`);
      load();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const q = status?.queue;

  return (
    <Box>
      <PageBreadcrumbs items={[{ label: 'Settings', to: '/settings' }, { label: 'CTN Delivery' }]} />

      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1} mb={1}>
        <Typography variant="h5" fontWeight={800}>CTN Delivery</Typography>
        <Stack direction="row" gap={1}>
          <Button size="small" startIcon={<RefreshIcon />} onClick={load}>Refresh</Button>
          <Button
            size="small"
            variant="contained"
            color="warning"
            startIcon={<ReplayIcon />}
            disabled={busy || !rows?.length}
            onClick={retryAll}
          >
            Retry all
          </Button>
        </Stack>
      </Stack>

      <Typography variant="body2" color="text.secondary" mb={2} maxWidth="68ch">
        Changes to an agency are queued and delivered to CTN Booking in the background. An event
        that runs out of attempts stops here instead of being dropped, and waits for someone to
        send it again.
      </Typography>

      {status && !status.outbound && (
        <Alert severity="info" sx={{ mb: 2 }}>
          <b>Outbound delivery is not configured.</b> Events are still recorded, so nothing is lost
          the moment the connection is turned on — but none are being sent.
        </Alert>
      )}

      {q && !q.healthy && (
        <Alert severity="error" icon={<SyncProblemIcon />} sx={{ mb: 2 }}>
          <b>
            {q.deadLetter} agency change{q.deadLetter === 1 ? '' : 's'} stopped trying to reach CTN.
          </b>
          {q.lastError ? <> Last error: {q.lastError}.</> : null}
          {q.oldestStuckAt ? <> The oldest has been waiting since {formatDate(q.oldestStuckAt)}.</> : null}
        </Alert>
      )}

      {q && (
        <Stack direction="row" gap={1} flexWrap="wrap" mb={2}>
          <Chip label={`${q.pending} waiting to send`} size="small" />
          <Tooltip title="Failed once or more and still retrying on backoff — not a fault on its own.">
            <Chip label={`${q.failed} retrying`} size="small" color={q.failed ? 'warning' : 'default'} />
          </Tooltip>
          <Chip
            label={`${q.deadLetter} gave up`}
            size="small"
            color={q.deadLetter ? 'error' : 'success'}
          />
        </Stack>
      )}

      {loadError && <LoadError what="the CTN delivery queue" error={loadError} onRetry={load} />}

      {rows === null ? (
        <Paper variant="outlined"><Table size="small"><TableBody>
          <TableSkeleton rows={4} cols={5} />
        </TableBody></Table></Paper>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<SyncProblemIcon />}
          title="Nothing has given up"
          message="Every agency change has either reached CTN or is still being retried."
        />
      ) : (
        <Paper variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Event</TableCell>
                <TableCell>Agency</TableCell>
                <TableCell align="right">Attempts</TableCell>
                <TableCell>Last error</TableCell>
                <TableCell>Queued</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {pg.pageRows.map((r) => (
                <TableRow key={r.id} hover>
                  <TableCell><b>{r.eventType}</b></TableCell>
                  <TableCell>{r.agencyId ?? '—'}</TableCell>
                  <TableCell align="right">{r.attempts}</TableCell>
                  <TableCell sx={{ maxWidth: 420, whiteSpace: 'normal' }}>{r.lastError}</TableCell>
                  <TableCell>{formatDate(r.createdAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <TablePager {...pg.pager} />
        </Paper>
      )}
    </Box>
  );
}
