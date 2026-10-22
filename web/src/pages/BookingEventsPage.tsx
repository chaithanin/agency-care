import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, Paper, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, Tooltip, Typography,
} from '@mui/material';
import PriceCheckIcon from '@mui/icons-material/PriceCheck';
import RefreshIcon from '@mui/icons-material/Refresh';
import ReplayIcon from '@mui/icons-material/Replay';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ADMIN_ROLES, can } from '../auth/roleAccess';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import { TableSkeleton } from '../components/Skeletons';
import TablePager from '../components/TablePager';
import { usePagination } from '../hooks/usePagination';
import { confirmAction } from '../components/confirm';
import { toast } from '../components/toast';
import { formatDateTime, formatMoney } from '../utils/format';

/**
 * Unit sales from Booking that reached no agency.
 *
 * Booking (booking.chaithanin.com) posts a webhook whenever a unit changes status, and a sale moves
 * the selling agency's figures here: units sold, recent sales, score, projects, last sale date. The
 * agency arrives as the name or code Booking holds, and when that matches nobody in our register the
 * event is parked as `unmatched` — the unit is sold, and no agency is credited for it anywhere.
 *
 * The repair has always existed on the server: a status endpoint, a list, reprocess-one and
 * reprocess-all. Not one line of the web app ever called any of it. The only trace of an uncredited
 * sale was a row in a table nobody could open, so agency scores and sales rankings were quietly
 * short and nothing said so.
 *
 * Reprocessing re-reads the agency register, so it helps only after the name or code has been
 * corrected there — pressing it before that changes nothing and says so.
 */

interface Row {
  id: string;
  status: string;
  project: string;
  roomCode: string;
  quota: string | null;
  price: string | null;
  agencyRef: string | null;
  saleName: string | null;
  bookingRef: string | null;
  fromStatus: string;
  toStatus: string;
  note: string;
  occurredAt: string;
}

interface Queue {
  received: number;
  processed: number;
  unmatched: number;
  ignored: number;
  failed: number;
  needsAttention: number;
  healthy: boolean;
  lastReceivedAt: string | null;
  configured: boolean;
}

const WHY: Record<string, string> = {
  unmatched: 'The agency name Booking sent matches no code or name in our register.',
  failed: 'Matching worked, but updating the agency failed.',
  received: 'Processing never finished — the attempt died halfway.',
};

export default function BookingEventsPage() {
  const { user } = useAuth();
  const isAdmin = can(user, ADMIN_ROLES);
  const [status, setStatus] = useState<Queue | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setRows(null);
    setLoadError('');
    Promise.all([
      api.get<Queue>('/integrations/booking/status'),
      api.get<Row[]>('/integrations/booking/events/attention'),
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

  const pg = usePagination(rows ?? [], 'booking.attention');

  const run = async (ids?: string[]) => {
    setBusy(true);
    try {
      const r = await api.post<{ scanned: number; processed: number; skipped: number }>(
        '/integrations/booking/reprocess-unmatched', ids?.length ? { ids } : {},
      );
      if (r.data.processed > 0) {
        toast.success(`${r.data.processed} of ${r.data.scanned} now credited to an agency`);
      } else {
        toast.info(
          `Nothing changed — ${r.data.scanned} tried, still no match. Correct the agency's code or `
          + 'name so it matches what Booking sends, then try again.',
        );
      }
      load();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const retryAll = async () => {
    const n = rows?.length ?? 0;
    const ok = await confirmAction({
      title: `Try to match ${n} event${n === 1 ? '' : 's'} again?`,
      message:
        'Each one is matched against the agency register as it stands now. Any that still match '
        + 'nobody stay on this page.',
      confirmLabel: `Yes, try ${n}`,
    });
    if (!ok) return;
    run();
  };

  const q = status;

  return (
    <Box>
      <PageBreadcrumbs items={[{ label: 'Settings', to: '/settings' }, { label: 'Booking Events' }]} />

      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1} mb={1}>
        <Typography variant="h5" fontWeight={800}>Booking Events</Typography>
        <Stack direction="row" gap={1}>
          <Button size="small" startIcon={<RefreshIcon />} onClick={load}>Refresh</Button>
          {isAdmin && (
            <Button
              size="small"
              variant="contained"
              color="warning"
              startIcon={<ReplayIcon />}
              disabled={busy || !rows?.length}
              onClick={retryAll}
            >
              Match all again
            </Button>
          )}
        </Stack>
      </Stack>

      <Typography variant="body2" color="text.secondary" mb={2} maxWidth="68ch">
        Booking tells us each time a unit is sold or a sale is reversed, and the selling agency&apos;s
        units, score and last sale date follow from it. An event whose agency we cannot identify
        stops here instead of being dropped.
      </Typography>

      {q && !q.configured && (
        <Alert severity="info" sx={{ mb: 2 }}>
          <b>The Booking connection is not configured.</b> Nothing is arriving, so this list only
          shows what came in before.
        </Alert>
      )}

      {q && !q.healthy && (
        <Alert severity="error" icon={<PriceCheckIcon />} sx={{ mb: 2 }}>
          <b>
            {q.needsAttention} unit sale{q.needsAttention === 1 ? '' : 's'} from Booking
            {q.needsAttention === 1 ? ' is' : ' are'} credited to no agency.
          </b>
          {' '}
          Those units are missing from the agency&apos;s sales figures, score and ranking until the
          name is matched.
        </Alert>
      )}

      {q && (
        <Stack direction="row" gap={1} flexWrap="wrap" mb={2}>
          <Chip label={`${q.processed} credited`} size="small" color={q.processed ? 'success' : 'default'} />
          <Tooltip title="The agency name Booking sent matches no code or name in our register.">
            <Chip label={`${q.unmatched} no agency matched`} size="small" color={q.unmatched ? 'error' : 'default'} />
          </Tooltip>
          <Tooltip title="Matched an agency, but updating its figures failed.">
            <Chip label={`${q.failed} update failed`} size="small" color={q.failed ? 'error' : 'default'} />
          </Tooltip>
          <Tooltip title="Written down but never processed — the first attempt died halfway.">
            <Chip label={`${q.received} unfinished`} size="small" color={q.received ? 'warning' : 'default'} />
          </Tooltip>
          <Tooltip title="A status change with no effect on sales, such as a hold expiring.">
            <Chip label={`${q.ignored} no sales impact`} size="small" />
          </Tooltip>
          {q.lastReceivedAt && (
            <Chip label={`last event ${formatDateTime(q.lastReceivedAt)}`} size="small" variant="outlined" />
          )}
        </Stack>
      )}

      {loadError && <LoadError what="the booking events" error={loadError} onRetry={load} />}

      {rows === null ? (
        <Paper variant="outlined"><Table size="small"><TableBody>
          <TableSkeleton rows={4} cols={6} />
        </TableBody></Table></Paper>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<PriceCheckIcon />}
          title="Every sale has an agency"
          message="Nothing from Booking is waiting to be matched."
        />
      ) : (
        <Paper variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Unit</TableCell>
                <TableCell>Agency Booking sent</TableCell>
                <TableCell>Change</TableCell>
                <TableCell align="right">Price</TableCell>
                <TableCell>Why it stopped</TableCell>
                <TableCell>When</TableCell>
                {isAdmin && <TableCell align="right">Action</TableCell>}
              </TableRow>
            </TableHead>
            <TableBody>
              {pg.pageRows.map((r) => (
                <TableRow key={r.id} hover>
                  <TableCell>
                    <b>{r.roomCode || '—'}</b>
                    {r.project ? <Typography variant="caption" display="block" color="text.secondary">{r.project}</Typography> : null}
                  </TableCell>
                  <TableCell>
                    {r.agencyRef ? <b>{r.agencyRef}</b> : <i>none sent</i>}
                    {r.saleName ? <Typography variant="caption" display="block" color="text.secondary">sale: {r.saleName}</Typography> : null}
                  </TableCell>
                  <TableCell>
                    <Typography variant="caption">{r.fromStatus || '—'} → {r.toStatus || '—'}</Typography>
                  </TableCell>
                  <TableCell align="right">{r.price ? formatMoney(r.price) : '—'}</TableCell>
                  <TableCell sx={{ maxWidth: 360, whiteSpace: 'normal' }}>
                    <Typography variant="body2">{WHY[r.status] ?? r.status}</Typography>
                    <Typography variant="caption" color="text.secondary">{r.note}</Typography>
                  </TableCell>
                  <TableCell>{formatDateTime(r.occurredAt)}</TableCell>
                  {isAdmin && (
                    <TableCell align="right">
                      <Button size="small" disabled={busy} onClick={() => run([r.id])}>
                        Match again
                      </Button>
                    </TableCell>
                  )}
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
