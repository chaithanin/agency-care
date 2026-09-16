import { useEffect, useState } from 'react';
import {
  Box, Button, Chip, CircularProgress, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography, Alert,
} from '@mui/material';
import SyncRoundedIcon from '@mui/icons-material/Sync';
import { respondio, RioStatus, RioSyncRun } from '../api/respondio';
import { errMsg } from '../api/client';
import { toast } from '../components/toast';

const fmt = (s?: string | null) => (s ? new Date(s).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

export default function RespondIoSettingsPage() {
  const [status, setStatus] = useState<RioStatus | null>(null);
  const [runs, setRuns] = useState<RioSyncRun[]>([]);
  const [syncing, setSyncing] = useState(false);

  const load = () => {
    respondio.status().then(setStatus).catch(() => {});
    respondio.syncRuns().then(setRuns).catch(() => setRuns([]));
  };
  useEffect(() => { load(); }, []);

  const doSync = async () => {
    setSyncing(true);
    try { const r = await respondio.sync(); toast.success(`Synced ${r.fetched} contacts`); load(); }
    catch (e) { toast.error(errMsg(e)); } finally { setSyncing(false); }
  };

  return (
    <Box>
      <Typography variant="h5" fontWeight={700} mb={2}>respond.io Settings</Typography>

      <Paper sx={{ p: 2, mb: 2 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1}>
          <Box>
            <Typography variant="subtitle1" fontWeight={700}>Connection</Typography>
            {status ? (
              <Chip size="small" color={status.configured ? 'success' : 'warning'} label={status.configured ? 'Connected' : 'Not configured'} sx={{ mt: 0.5 }} />
            ) : <CircularProgress size={18} />}
          </Box>
          <Button variant="contained" startIcon={syncing ? <CircularProgress size={16} /> : <SyncRoundedIcon />}
            disabled={syncing || !status?.configured} onClick={doSync}>Sync now</Button>
        </Stack>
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
      <Paper variant="outlined">
        <Table size="small">
          <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
            <TableCell>Started</TableCell><TableCell>Finished</TableCell><TableCell>Result</TableCell><TableCell align="right">Fetched</TableCell><TableCell>Error</TableCell>
          </TableRow></TableHead>
          <TableBody>
            {runs.map((r) => (
              <TableRow key={r.id}>
                <TableCell>{fmt(r.startedAt)}</TableCell>
                <TableCell>{fmt(r.finishedAt)}</TableCell>
                <TableCell><Chip size="small" color={r.ok ? 'success' : 'error'} label={r.ok ? 'ok' : 'failed'} variant="outlined" sx={{ height: 18, fontSize: 10 }} /></TableCell>
                <TableCell align="right">{r.fetched}</TableCell>
                <TableCell><Typography variant="caption" color="error">{r.error ?? ''}</Typography></TableCell>
              </TableRow>
            ))}
            {runs.length === 0 && <TableRow><TableCell colSpan={5} align="center" sx={{ py: 3, color: 'text.secondary' }}>No sync runs yet</TableCell></TableRow>}
          </TableBody>
        </Table>
      </Paper>
    </Box>
  );
}
