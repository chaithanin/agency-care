import { useState } from 'react';
import {
  Box, Button, Paper, Stack, Typography, Table, TableHead, TableRow, TableCell, TableBody,
  Chip, LinearProgress, Alert,
} from '@mui/material';
import { api, errMsg } from '../api/client';

interface ProbeRow { path: string; method: string; status: number; ok: boolean; sample?: string }
interface ProbeResult { apiBase: string; probed: number; hits: ProbeRow[]; results: ProbeRow[] }

const statusColor = (s: number): 'success' | 'warning' | 'error' | 'default' =>
  s >= 200 && s < 300 ? 'success' : s === 0 || s === 404 ? 'default' : s === 401 || s === 403 || s === 400 ? 'warning' : 'error';

// Probe Venio for the real conversation/activity endpoint (docx 77), then share the result to build the sync
export default function VenioProbePage() {
  const [data, setData] = useState<ProbeResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  const run = async () => {
    setLoading(true); setErr(''); setData(null);
    try {
      const r = await api.get<ProbeResult>('/venio/probe-conversations');
      setData(r.data);
    } catch (e) { setErr(errMsg(e)); } finally { setLoading(false); }
  };

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1.5}>
        <Box>
          <Typography variant="h6" fontWeight={700}>Conversation Sync — endpoint discovery</Typography>
          <Typography variant="caption" color="text.secondary">
            Probes Venio for the real conversation/activity API path. Run it, then share the highlighted results so the sync can be built.
          </Typography>
        </Box>
        <Button variant="contained" onClick={run} disabled={loading}>Probe Venio</Button>
      </Stack>

      {loading && <LinearProgress />}
      {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}

      {data && (
        <>
          <Alert severity={data.hits.length ? 'success' : 'info'} sx={{ mb: 2 }}>
            Base: <b>{data.apiBase}</b> · probed {data.probed} · <b>{data.hits.length}</b> path(s) responded (non-404).
            {data.hits.length === 0 && ' No candidate matched — we may need the exact path from Venio docs/support.'}
          </Alert>

          {data.hits.length > 0 && (
            <Paper sx={{ mb: 2 }}>
              <Typography variant="subtitle2" fontWeight={700} sx={{ p: 1.5, pb: 0 }}>Hits (worth investigating)</Typography>
              <ProbeTable rows={data.hits} />
            </Paper>
          )}

          <Paper>
            <Typography variant="subtitle2" fontWeight={700} sx={{ p: 1.5, pb: 0 }}>All probes</Typography>
            <ProbeTable rows={data.results} />
          </Paper>
        </>
      )}
    </Box>
  );
}

function ProbeTable({ rows }: { rows: ProbeRow[] }) {
  return (
    <Box sx={{ overflowX: 'auto' }}>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>Path</TableCell><TableCell>Method</TableCell><TableCell>Status</TableCell><TableCell>Response sample</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((r, i) => (
            <TableRow key={i}>
              <TableCell sx={{ fontFamily: 'monospace' }}>{r.path}</TableCell>
              <TableCell>{r.method}</TableCell>
              <TableCell><Chip size="small" color={statusColor(r.status)} label={r.status || 'ERR'} sx={{ height: 20 }} /></TableCell>
              <TableCell sx={{ maxWidth: 460 }}>
                <Typography variant="caption" sx={{ fontFamily: 'monospace', whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
                  {r.sample || '—'}
                </Typography>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Box>
  );
}
