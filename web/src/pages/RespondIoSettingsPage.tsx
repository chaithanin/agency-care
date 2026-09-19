import { useEffect, useState } from 'react';
import {
  Box, Button, Chip, CircularProgress, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography, Alert,
} from '@mui/material';
import SyncRoundedIcon from '@mui/icons-material/Sync';
import { respondio, RioStatus, RioSyncRun } from '../api/respondio';
import { errMsg } from '../api/client';
import { toast } from '../components/toast';
import { formatDateTime } from '../utils/format';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';
import PageBreadcrumbs from '../components/PageBreadcrumbs';

const fmt = (s?: string | null) => formatDateTime(s);

export default function RespondIoSettingsPage() {
  const [status, setStatus] = useState<RioStatus | null>(null);
  const [runs, setRuns] = useState<RioSyncRun[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [statusErr, setStatusErr] = useState<string | null>(null);
  const [runsErr, setRunsErr] = useState<string | null>(null);
  const [runsLoading, setRunsLoading] = useState(true);

  const load = () => {
    respondio.status().then((s) => { setStatus(s); setStatusErr(null); }).catch((e) => setStatusErr(errMsg(e)));
    respondio.syncRuns()
      .then((r) => { setRuns(r); setRunsErr(null); })
      .catch((e) => setRunsErr(errMsg(e)))
      .finally(() => setRunsLoading(false));
  };
  useEffect(() => { load(); }, []);

  const doSync = async () => {
    setSyncing(true);
    try { const r = await respondio.sync(); toast.success(`Synced ${r.fetched} contacts`); load(); }
    catch (e) { toast.error(errMsg(e)); } finally { setSyncing(false); }
  };

  return (
    <Box>
      <PageBreadcrumbs items={[{ label: 'Settings', to: '/settings' }, { label: 'respond.io' }]} />
      <Typography variant="h5" fontWeight={700} mb={2}>respond.io Settings</Typography>

      <Paper sx={{ p: 2, mb: 2 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1}>
          <Box>
            <Typography variant="subtitle1" fontWeight={700}>Connection</Typography>
            {status ? (
              <Chip size="small" color={status.configured ? 'success' : 'warning'} label={status.configured ? 'Connected' : 'Not configured'} sx={{ mt: 0.5 }} />
            ) : statusErr ? null : <CircularProgress size={18} />}
          </Box>
          <Button variant="contained" startIcon={syncing ? <CircularProgress size={16} /> : <SyncRoundedIcon />}
            disabled={syncing || !status?.configured} onClick={doSync}>Sync now</Button>
        </Stack>
        {statusErr && !status && <LoadError compact what="the respond.io connection status" error={statusErr} onRetry={load} />}
        {status && !status.configured && (
          <Alert severity="info" sx={{ mt: 1.5 }}>
            Add the <code>respondio-api-token</code> secret in Secret Manager and redeploy; the module reads it at runtime. The app runs fine without it.
          </Alert>
        )}
        {status?.configured && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
            {status.contacts} contacts pulled · {status.matched} matched to a customer ·
            {status.lastSync ? ` last sync ${fmt(status.lastSync.at)} — ${status.lastSync.ok ? 'ok' : `failed (${status.lastSync.error ?? ''})`}, ${status.lastSync.fetched} fetched` : ' never synced'}
          </Typography>
        )}
      </Paper>

      <Typography variant="subtitle1" fontWeight={700} mb={1}>Sync history</Typography>
      {runsErr ? <LoadError what="sync history" error={runsErr} onRetry={load} /> : (
      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
            <TableCell>Started</TableCell><TableCell>Finished</TableCell><TableCell>Result</TableCell><TableCell align="right">Fetched</TableCell><TableCell>Error</TableCell>
          </TableRow></TableHead>
          <TableBody>
            {runsLoading && <TableSkeleton rows={3} cols={5} />}
            {runs.map((r) => (
              <TableRow key={r.id}>
                <TableCell>{fmt(r.startedAt)}</TableCell>
                <TableCell>{fmt(r.finishedAt)}</TableCell>
                <TableCell><Chip size="small" color={r.ok ? 'success' : 'error'} label={r.ok ? 'ok' : 'failed'} variant="outlined" sx={{ height: 18, fontSize: 10 }} /></TableCell>
                <TableCell align="right">{r.fetched}</TableCell>
                <TableCell><Typography variant="caption" color="error">{r.error ?? ''}</Typography></TableCell>
              </TableRow>
            ))}
            {!runsLoading && runs.length === 0 && (
              <TableRow><TableCell colSpan={5} sx={{ p: 0 }}>
                <EmptyState icon={<SyncRoundedIcon />} title="No sync runs yet"
                  message={status?.configured ? 'Run Sync now to pull contacts from respond.io.' : 'Connect respond.io first, then run a sync to pull contacts.'} />
              </TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </Paper>
      )}
    </Box>
  );
}
