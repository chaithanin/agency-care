import { useState } from 'react';
import {
  Box, Button, Paper, Stack, Typography, Table, TableHead, TableRow, TableCell, TableBody,
  Chip, LinearProgress, Alert,
} from '@mui/material';
import { api, errMsg } from '../api/client';

interface ProbeRow { path: string; method: string; status: number; ok: boolean; sample?: string }
interface ProbeResult { apiBase: string; probed: number; hits: ProbeRow[]; results: ProbeRow[] }
interface DeepRow { path: string; query: string; status: number; totalRecords?: number; sample?: string }
interface DeepResult { sampleCustomer: { customerId: number | null; customerCode: string | null }; withData: DeepRow[]; results: DeepRow[] }
interface ScanResult {
  scanned: number; nonEmptyCount: number;
  nonEmpty: { customerId: number; customerCode: string; totalRecords: number; sample: string }[];
  dealTries: { query: string; status: number; totalRecords?: number; sample?: string }[];
}

const statusColor = (s: number): 'success' | 'warning' | 'error' | 'default' =>
  s >= 200 && s < 300 ? 'success' : s === 0 || s === 404 ? 'default' : s === 401 || s === 403 || s === 400 ? 'warning' : 'error';

// Probe Venio for the real conversation/activity endpoint (docx 77), then share the result to build the sync
export default function VenioProbePage() {
  const [data, setData] = useState<ProbeResult | null>(null);
  const [deep, setDeep] = useState<DeepResult | null>(null);
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  const runScan = async () => {
    setLoading(true); setErr(''); setScan(null);
    try {
      const r = await api.get<ScanResult>('/venio/probe-conversations-scan');
      setScan(r.data);
    } catch (e) { setErr(errMsg(e)); } finally { setLoading(false); }
  };

  const run = async () => {
    setLoading(true); setErr(''); setData(null); setDeep(null);
    try {
      const r = await api.get<ProbeResult>('/venio/probe-conversations');
      setData(r.data);
    } catch (e) { setErr(errMsg(e)); } finally { setLoading(false); }
  };

  const runDeep = async () => {
    setLoading(true); setErr(''); setDeep(null);
    try {
      const r = await api.get<DeepResult>('/venio/probe-conversations-deep');
      setDeep(r.data);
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
        <Stack direction="row" spacing={1}>
          <Button variant="outlined" onClick={run} disabled={loading}>1. Probe</Button>
          <Button variant="outlined" onClick={runDeep} disabled={loading}>2. Deep probe</Button>
          <Button variant="contained" onClick={runScan} disabled={loading}>3. Scan customers</Button>
        </Stack>
      </Stack>

      {loading && <LinearProgress />}
      {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}

      {scan && (
        <>
          <Alert severity={scan.nonEmptyCount ? 'success' : 'warning'} sx={{ mb: 2 }}>
            Scanned <b>{scan.scanned}</b> customers · <b>{scan.nonEmptyCount}</b> had conversations.
            {scan.nonEmptyCount === 0 && ' None had chat data — likely no conversations in this account, or the integration lacks conversation scope (like Expense’s 204).'}
          </Alert>
          {scan.nonEmpty.length > 0 && (
            <Paper sx={{ mb: 2 }}>
              <Typography variant="subtitle2" fontWeight={700} sx={{ p: 1.5, pb: 0 }}>✅ Customers with conversations</Typography>
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead><TableRow><TableCell>customerId</TableCell><TableCell>code</TableCell><TableCell>records</TableCell><TableCell>sample</TableCell></TableRow></TableHead>
                  <TableBody>
                    {scan.nonEmpty.map((r, i) => (
                      <TableRow key={i}>
                        <TableCell>{r.customerId}</TableCell><TableCell>{r.customerCode}</TableCell><TableCell>{r.totalRecords}</TableCell>
                        <TableCell sx={{ maxWidth: 460 }}><Typography variant="caption" sx={{ fontFamily: 'monospace', whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{r.sample}</Typography></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Box>
            </Paper>
          )}
          {scan.dealTries.length > 0 && (
            <Paper sx={{ mb: 2 }}>
              <Typography variant="subtitle2" fontWeight={700} sx={{ p: 1.5, pb: 0 }}>Deal-based tries</Typography>
              <DeepTable rows={scan.dealTries.map((d) => ({ path: 'Conversations', query: d.query, status: d.status, totalRecords: d.totalRecords, sample: d.sample }))} />
            </Paper>
          )}
        </>
      )}

      {deep && (
        <>
          <Alert severity={deep.withData.length ? 'success' : 'warning'} sx={{ mb: 2 }}>
            Sample customer: id <b>{String(deep.sampleCustomer.customerId)}</b> / code <b>{deep.sampleCustomer.customerCode || '—'}</b> ·
            <b> {deep.withData.length}</b> query variant(s) returned data.
            {deep.withData.length === 0 && ' No variant returned rows — the account may have no conversations, or a different param is needed.'}
          </Alert>
          {deep.withData.length > 0 && (
            <Paper sx={{ mb: 2 }}>
              <Typography variant="subtitle2" fontWeight={700} sx={{ p: 1.5, pb: 0 }}>✅ Returned data</Typography>
              <DeepTable rows={deep.withData} />
            </Paper>
          )}
          <Paper sx={{ mb: 2 }}>
            <Typography variant="subtitle2" fontWeight={700} sx={{ p: 1.5, pb: 0 }}>All deep probes</Typography>
            <DeepTable rows={deep.results} />
          </Paper>
        </>
      )}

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

function DeepTable({ rows }: { rows: DeepRow[] }) {
  return (
    <Box sx={{ overflowX: 'auto' }}>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>Path</TableCell><TableCell>Query</TableCell><TableCell>Status</TableCell><TableCell>Records</TableCell><TableCell>Response sample</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((r, i) => (
            <TableRow key={i}>
              <TableCell sx={{ fontFamily: 'monospace' }}>{r.path}</TableCell>
              <TableCell sx={{ fontFamily: 'monospace', fontSize: 11 }}>{r.query}</TableCell>
              <TableCell><Chip size="small" color={statusColor(r.status)} label={r.status || 'ERR'} sx={{ height: 20 }} /></TableCell>
              <TableCell>{r.totalRecords ?? '—'}</TableCell>
              <TableCell sx={{ maxWidth: 420 }}>
                <Typography variant="caption" sx={{ fontFamily: 'monospace', whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{r.sample || '—'}</Typography>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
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
