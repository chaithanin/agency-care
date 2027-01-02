import { useCallback, useEffect, useState } from 'react';
import {
  Box, Typography, Paper, Grid, Stack, Button, Chip, CircularProgress, Divider,
  List, ListItem, ListItemText, Alert, LinearProgress, Collapse, TextField, MenuItem,
  Table, TableHead, TableRow, TableCell, TableBody,
} from '@mui/material';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import ErrorRoundedIcon from '@mui/icons-material/ErrorRounded';
import WarningRoundedIcon from '@mui/icons-material/WarningRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import PictureAsPdfRoundedIcon from '@mui/icons-material/PictureAsPdfRounded';
import GridOnRoundedIcon from '@mui/icons-material/GridOnRounded';
import { api, errMsg } from '../api/client';
import { exportTableToPdf } from '../utils/exportPdf';
import { statusColor } from '../utils/status';
import { formatDateTime } from '../utils/format';
import { businessToday } from '../utils/today';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';
import { usePageState } from '../hooks/usePageState';
import { ExportOnly } from '../auth/exportAccess';

interface LineReport {
  summary: { total: number; sent: number; failed: number; skipped: number };
  rows: { id: string; at: string; notifType: string; recipient: string; code: string; role: string; status: string; message: string; error: string }[];
}

interface Health {
  token: { set: boolean; bot?: { userId?: string; basicId?: string; displayName?: string; error?: string } | null };
  quota: { enabled: boolean; type?: string; limit?: number | null; used?: number; remaining?: number | null; error?: string };
  employees: { totalActive: number; linked: number; notLinkedCount: number; linkedList: { id: string; name: string; position: string | null }[]; notLinked: { id: string; name: string; position: string | null }[]; byPositionLinked: Record<string, number> };
  agencies: { total: number; linked: number };
  friends: { checked: number; reachable: number; unreachable: { id: string; name: string }[] };
}

type State = 'ok' | 'warn' | 'bad';
const ICON: Record<State, JSX.Element> = {
  ok: <CheckCircleRoundedIcon color="success" titleAccess="Passing" />,
  warn: <WarningRoundedIcon sx={{ color: '#F59E0B' }} titleAccess="Needs attention" />,
  bad: <ErrorRoundedIcon color="error" titleAccess="Failing" />,
};

export default function LineHealthPage() {
  const [h, setH] = useState<Health | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState('');
  const [testTo, setTestTo] = useState('');
  const [showNotLinked, setShowNotLinked] = usePageState('lineHealth.notLinked', false);
  const [showUnreachable, setShowUnreachable] = usePageState('lineHealth.unreachable', false);
  // sending report
  const [rep, setRep] = useState<LineReport | null>(null);
  const [from, setFrom] = usePageState('lineHealth.from', '');
  const [to, setTo] = usePageState('lineHealth.to', '');
  const [repErr, setRepErr] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true); setErr('');
    api.get<Health>('/notifications/line-health')
      .then((r) => setH(r.data)).catch((e) => setErr(errMsg(e))).finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  const loadReport = useCallback(() => {
    const params: Record<string, string> = { limit: '2000' };
    if (from) params.from = from;
    if (to) params.to = to;
    setRepErr(null);
    api.get<LineReport>('/notifications/line-report', { params }).then((r) => setRep(r.data)).catch((e) => { setRep(null); setRepErr(errMsg(e)); });
  }, [from, to]);
  useEffect(() => { loadReport(); }, [loadReport]);

  const fmtDT = (s: string) => formatDateTime(s);
  // CSV export keeps its original machine-friendly timestamp format.
  const csvDT = (s: string) => (s ? new Date(s).toLocaleString('en-GB') : '—');

  const exportCsv = () => {
    if (!rep) return;
    const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const head = ['Date/Time', 'Type', 'Recipient', 'Code', 'Role', 'Status', 'Message', 'Error'];
    const lines = rep.rows.map((r) => [csvDT(r.at), r.notifType, r.recipient, r.code, r.role, r.status, r.message, r.error].map(esc).join(','));
    const csv = '﻿' + [head.join(','), ...lines].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    a.download = `line-report-${businessToday()}.csv`;
    a.click(); URL.revokeObjectURL(a.href);
  };

  const exportPdf = () => exportTableToPdf('line-report-table', 'line-report', 'LINE Message Sending Report');

  const sendTest = async () => {
    setTesting(true); setTestMsg('');
    try {
      // send to the chosen linked staff if picked, else to my own linked LINE
      const r = testTo
        ? await api.post<{ ok: boolean; message: string }>('/notifications/line-test', { employeeId: testTo })
        : await api.post<{ ok: boolean; message: string }>('/notifications/line-test-self');
      setTestMsg(r.data.message);
    } catch (e) { setTestMsg(errMsg(e)); } finally { setTesting(false); }
  };

  // ── derive condition states ──
  const tokenState: State = h ? (h.token.set && h.token.bot && !h.token.bot.error ? 'ok' : 'bad') : 'warn';
  const quotaState: State = !h ? 'warn'
    : h.quota.error ? 'warn'
      : h.quota.remaining == null ? 'ok'
        : h.quota.remaining <= 0 ? 'bad' : h.quota.remaining < 20 ? 'warn' : 'ok';
  const linkedState: State = !h ? 'warn' : h.employees.linked === 0 ? 'bad' : h.employees.notLinkedCount > 0 ? 'warn' : 'ok';
  const friendState: State = !h ? 'warn'
    : h.friends.checked === 0 ? 'warn'
      : h.friends.reachable === 0 ? 'bad' : h.friends.unreachable.length > 0 ? 'warn' : 'ok';

  const Line = ({ state, label, detail }: { state: State; label: string; detail: string }) => (
    <Stack direction="row" spacing={1.5} alignItems="center" sx={{ py: 0.75 }}>
      {ICON[state]}
      <Box>
        <Typography variant="body2" fontWeight={700}>{label}</Typography>
        <Typography variant="caption" color="text.secondary">{detail}</Typography>
      </Box>
    </Stack>
  );

  const bot = h?.token.bot;
  const q = h?.quota;

  return (
    <Box sx={{ p: { xs: 1.5, md: 3 }, width: '100%', maxWidth: 1000, mx: 'auto' }}>
      <Stack direction="row" alignItems="center" sx={{ mb: 2 }} flexWrap="wrap" gap={1}>
        <Typography variant="h5" fontWeight={800}>🟢 LINE Checker</Typography>
        <Box flexGrow={1} />
        <TextField select size="small" label="Send test to" value={testTo} onChange={(e) => setTestTo(e.target.value)} sx={{ minWidth: 200 }}>
          <MenuItem value="">Myself (my linked LINE)</MenuItem>
          {(h?.employees.linkedList ?? []).map((e) => (
            <MenuItem key={e.id} value={e.id}>{e.name}{e.position ? ` · ${e.position}` : ''}</MenuItem>
          ))}
        </TextField>
        <Button variant="outlined" startIcon={testing ? <CircularProgress size={16} /> : <SendRoundedIcon />} onClick={sendTest} disabled={testing}>
          Send test
        </Button>
        <Button variant="contained" startIcon={loading ? <CircularProgress size={16} color="inherit" /> : <RefreshRoundedIcon />} onClick={load} disabled={loading}>
          Run check
        </Button>
      </Stack>

      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Every condition a LINE report must pass before it can be delivered. Fix anything ⚠️/❌ below.
      </Typography>

      {testMsg && <Alert severity={/sent/i.test(testMsg) ? 'success' : 'warning'} sx={{ mb: 2 }} onClose={() => setTestMsg('')}>{testMsg}</Alert>}
      {err && <LoadError what="the LINE health check" error={err} onRetry={load} />}

      {loading && !h ? (
        <Box sx={{ p: 5, textAlign: 'center' }}><CircularProgress /></Box>
      ) : h && (
        <>
          {/* ── Checklist summary ── */}
          <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
            <Line state={tokenState} label="1. LINE token & Official Account"
              detail={h.token.set ? (bot?.error ? `Token set but error: ${bot.error}` : `Connected — ${bot?.displayName ?? ''} ${bot?.basicId ?? ''}`) : 'LINE_CHANNEL_ACCESS_TOKEN not set'} />
            <Divider />
            <Line state={quotaState} label="2. Monthly push quota"
              detail={q?.error ? `Could not read quota: ${q.error}`
                : q?.remaining == null ? 'Unlimited (paid plan)'
                  : `${q.remaining} of ${q.limit} left this month (used ${q.used})`} />
            <Divider />
            <Line state={linkedState} label="3. Staff linked their LINE"
              detail={`${h.employees.linked} of ${h.employees.totalActive} active staff linked — ${h.employees.notLinkedCount} not linked`} />
            <Divider />
            <Line state={friendState} label="4. Staff added the OA as friend (reachable)"
              detail={h.friends.checked === 0 ? 'No linked staff to check'
                : `${h.friends.reachable} of ${h.friends.checked} reachable — ${h.friends.unreachable.length} haven't added the OA / blocked`} />
          </Paper>

          <Grid container spacing={2}>
            {/* Token / Bot */}
            <Grid item xs={12} md={6}>
              <Paper variant="outlined" sx={{ p: 2, height: '100%' }}>
                <Typography variant="subtitle2" fontWeight={800} gutterBottom>Official Account</Typography>
                {h.token.set && bot && !bot.error ? (
                  <Stack spacing={0.5}>
                    <Row label="Display name" value={bot.displayName ?? '—'} />
                    <Row label="Basic ID" value={bot.basicId ?? '—'} />
                    <Chip size="small" color="success" label="Token valid" sx={{ mt: 1, alignSelf: 'flex-start' }} />
                  </Stack>
                ) : (
                  <Alert severity="error">Token not working — {bot?.error ?? 'set LINE_CHANNEL_ACCESS_TOKEN in Cloud Run'}</Alert>
                )}
              </Paper>
            </Grid>

            {/* Quota */}
            <Grid item xs={12} md={6}>
              <Paper variant="outlined" sx={{ p: 2, height: '100%' }}>
                <Typography variant="subtitle2" fontWeight={800} gutterBottom>Monthly quota</Typography>
                {q?.error ? <Alert severity="warning">{q.error}</Alert>
                  : q?.remaining == null ? <Chip size="small" color="success" label="Unlimited (paid)" />
                    : (
                      <>
                        <Typography variant="h5" fontWeight={800}>{q?.remaining} <Typography component="span" variant="body2" color="text.secondary">left</Typography></Typography>
                        <LinearProgress variant="determinate" sx={{ my: 1, height: 8, borderRadius: 1 }}
                          value={q && q.limit ? Math.min(100, ((q.used ?? 0) / q.limit) * 100) : 0}
                          color={quotaState === 'bad' ? 'error' : quotaState === 'warn' ? 'warning' : 'success'} />
                        <Typography variant="caption" color="text.secondary">Used {q?.used} of {q?.limit} this month (free plan = 200/mo)</Typography>
                      </>
                    )}
              </Paper>
            </Grid>

            {/* Staff linkage */}
            <Grid item xs={12} md={6}>
              <Paper variant="outlined" sx={{ p: 2, height: '100%' }}>
                <Typography variant="subtitle2" fontWeight={800} gutterBottom>Staff LINE linkage</Typography>
                <Typography variant="h5" fontWeight={800}>{h.employees.linked}<Typography component="span" variant="body2" color="text.secondary"> / {h.employees.totalActive} linked</Typography></Typography>
                <Stack direction="row" spacing={0.5} flexWrap="wrap" sx={{ my: 1 }}>
                  {Object.entries(h.employees.byPositionLinked).map(([p, n]) => <Chip key={p} size="small" variant="outlined" label={`${p}: ${n}`} />)}
                </Stack>
                {h.employees.notLinkedCount > 0 && (
                  <>
                    <Button size="small" endIcon={<ExpandMoreRoundedIcon sx={{ transform: showNotLinked ? 'rotate(180deg)' : 'none', transition: '0.2s' }} />}
                      onClick={() => setShowNotLinked((v) => !v)}>{h.employees.notLinkedCount} not linked</Button>
                    <Collapse in={showNotLinked}>
                      <List dense>
                        {h.employees.notLinked.map((e) => (
                          <ListItem key={e.id} disablePadding><ListItemText primary={e.name} secondary={e.position ?? undefined} /></ListItem>
                        ))}
                      </List>
                    </Collapse>
                  </>
                )}
              </Paper>
            </Grid>

            {/* Friend / reachable */}
            <Grid item xs={12} md={6}>
              <Paper variant="outlined" sx={{ p: 2, height: '100%' }}>
                <Typography variant="subtitle2" fontWeight={800} gutterBottom>Reachable (added OA as friend)</Typography>
                <Typography variant="h5" fontWeight={800}>{h.friends.reachable}<Typography component="span" variant="body2" color="text.secondary"> / {h.friends.checked} reachable</Typography></Typography>
                {h.friends.unreachable.length > 0 ? (
                  <>
                    <Button size="small" color="warning" endIcon={<ExpandMoreRoundedIcon sx={{ transform: showUnreachable ? 'rotate(180deg)' : 'none', transition: '0.2s' }} />}
                      onClick={() => setShowUnreachable((v) => !v)}>{h.friends.unreachable.length} unreachable</Button>
                    <Collapse in={showUnreachable}>
                      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.5 }}>
                        Linked but LINE can't push — they haven't added the OA, or blocked it.
                      </Typography>
                      <List dense>
                        {h.friends.unreachable.map((e) => (
                          <ListItem key={e.id} disablePadding><ListItemText primary={e.name} /></ListItem>
                        ))}
                      </List>
                    </Collapse>
                  </>
                ) : h.friends.checked > 0 && <Chip size="small" color="success" label="All reachable" sx={{ mt: 1 }} />}
                <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
                  Agencies linked: {h.agencies.linked} / {h.agencies.total}
                </Typography>
              </Paper>
            </Grid>
          </Grid>

          {/* ── Message-sending report ── */}
          <Paper variant="outlined" sx={{ p: 2, mt: 2 }}>
            <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1} sx={{ mb: 1.5 }}>
              <Typography variant="subtitle1" fontWeight={800}>📄 Message Sending Report</Typography>
              {rep && <>
                <Chip size="small" color="success" label={`Sent ${rep.summary.sent}`} />
                <Chip size="small" color="error" label={`Failed ${rep.summary.failed}`} />
                <Chip size="small" variant="outlined" label={`Total ${rep.summary.total}`} />
              </>}
              <Box flexGrow={1} />
              <TextField label="From" type="date" size="small" InputLabelProps={{ shrink: true }} value={from} onChange={(e) => setFrom(e.target.value)} />
              <TextField label="To" type="date" size="small" InputLabelProps={{ shrink: true }} value={to} onChange={(e) => setTo(e.target.value)} />
              <ExportOnly><Button variant="outlined" startIcon={<GridOnRoundedIcon />} onClick={exportCsv} disabled={!rep?.rows.length}>Excel</Button>
              <Button variant="outlined" color="error" startIcon={<PictureAsPdfRoundedIcon />} onClick={exportPdf} disabled={!rep?.rows.length}>PDF</Button></ExportOnly>
            </Stack>

            <Box id="line-report-table" sx={{ overflowX: 'auto' }}>
              {repErr ? <LoadError compact what="the sending report" error={repErr} onRetry={loadReport} />
                : !rep ? <Table size="small"><TableBody><TableSkeleton rows={4} cols={6} /></TableBody></Table>
                : rep.rows.length === 0 ? (
                  <EmptyState title={from || to ? 'No LINE messages in this period' : 'No LINE messages sent yet'}
                    message={from || to ? 'Nothing was sent between these dates. Widen or clear the date range.' : 'Messages sent through the LINE OA will be listed here with their delivery status.'} />
                )
                  : (
                    <Table size="small" sx={{ minWidth: 760 }}>
                      <TableHead>
                        <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                          {['Date/Time', 'Type', 'Recipient', 'Role', 'Status', 'Message / Error'].map((c) => <TableCell key={c}>{c}</TableCell>)}
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {rep.rows.map((r) => (
                          <TableRow key={r.id} hover>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDT(r.at)}</TableCell>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.notifType}</TableCell>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.recipient}{r.code ? ` (${r.code})` : ''}</TableCell>
                            <TableCell>{r.role}</TableCell>
                            <TableCell>
                              <Chip size="small" color={statusColor(r.status)} label={r.status} />
                            </TableCell>
                            <TableCell sx={{ maxWidth: 320 }}>
                              <Typography variant="body2" noWrap title={r.message}>{r.message}</Typography>
                              {r.error && <Typography variant="caption" color="error" noWrap title={r.error}>{r.error}</Typography>}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
            </Box>
          </Paper>
        </>
      )}
    </Box>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <Stack direction="row" justifyContent="space-between">
      <Typography variant="body2" color="text.secondary">{label}</Typography>
      <Typography variant="body2" fontWeight={600}>{value}</Typography>
    </Stack>
  );
}
