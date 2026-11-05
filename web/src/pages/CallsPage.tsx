import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Typography, Paper, Grid, Stack, Button, Chip, CircularProgress, Collapse,
  Table, TableHead, TableRow, TableCell, TableBody, TablePagination, Dialog, DialogTitle, DialogContent, DialogActions,
  TextField, MenuItem, Divider, Alert,
} from '@mui/material';
import CallRoundedIcon from '@mui/icons-material/CallRounded';
import CallReceivedRoundedIcon from '@mui/icons-material/CallReceivedRounded';
import CallMadeRoundedIcon from '@mui/icons-material/CallMadeRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import AutoAwesomeRoundedIcon from '@mui/icons-material/AutoAwesomeRounded';
import SyncRoundedIcon from '@mui/icons-material/SyncRounded';
import FileDownloadRoundedIcon from '@mui/icons-material/FileDownloadRounded';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import EmptyState from '../components/EmptyState';
import { usePref } from '../hooks/usePref';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';
import { statusColor } from '../utils/status';
import { formatDateTime } from '../utils/format';
import { businessToday } from '../utils/today';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';

interface Call {
  id: string; leadId?: string | null; agencyId?: string | null; direction: string;
  fromNumber?: string | null; toNumber?: string | null; status: string;
  contactName?: string | null; deviceName?: string | null; employeeName?: string | null;
  matchedType?: 'agency' | 'lead' | null; matchedName?: string | null;
  matchedAgencyId?: string | null; matchedLeadId?: string | null;
  startedAt?: string | null; endedAt?: string | null; durationSec?: number | null;
  recordingUrl?: string | null; transcript?: string | null; summary?: string | null;
  keyPoints?: string[] | null; followUp?: string | null; actionItems?: { text: string; done?: boolean }[] | null;
  provider?: string | null; createdAt: string;
}

const fmtDur = (s?: number | null) => (s == null ? '—' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
const fmtDT = (s?: string | null) => formatDateTime(s);

export default function CallsPage() {
  const [calls, setCalls] = useState<Call[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [msg, setMsg] = useState('');
  const { user } = useAuth();
  const isMgr = ['manager', 'super_admin', 'admin'].includes(user?.role ?? '');

  // filters — from/to are server-side (bound the dataset); the rest filter the loaded set live
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [fDir, setFDir] = useState('');
  const [fStatus, setFStatus] = useState('');
  const [fPerson, setFPerson] = useState(''); // device or employee name
  const [q, setQ] = useState(''); // number / contact / matched name
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = usePref('calls.pageSize', 100); // #16 persists across sessions

  const load = useCallback(() => {
    setLoading(true);
    setLoadErr(null);
    const params: Record<string, string> = { limit: '5000' };
    if (from) params.from = from;
    if (to) params.to = to;
    api.get<Call[]>('/calls', { params })
      .then((r) => setCalls(r.data ?? [])).catch((e) => setLoadErr(errMsg(e))).finally(() => setLoading(false));
  }, [from, to]);
  useEffect(() => { load(); }, [load]);

  /**
   * Whether SureMDM is refusing the credentials this instance holds.
   *
   * The server has answered this at `/calls/suremdm/status` since it was built, and this page has
   * never asked. The hourly sync stops after the first refusal, so the only sign on screen was
   * that call history quietly stopped growing — and pressing Sync produced a generic failure with
   * a hint ("check that SUREMDM_* env vars are set") that is wrong in exactly this case: the
   * variables ARE set, the password behind one of them is expired. On 21 October that is what
   * happened, and the only place it said so was the Cloud Run log.
   */
  const [sure, setSure] = useState<{ credentialsRejected?: boolean; credentialsRejectedSince?: string | null; credentialsRejectedMessage?: string | null } | null>(null);
  const loadSureStatus = useCallback(() => {
    api.get('/calls/suremdm/status').then((r) => setSure(r.data)).catch(() => setSure(null));
  }, []);
  useEffect(() => { loadSureStatus(); }, [loadSureStatus]);

  const otherNum = (c: Call) => (c.direction === 'inbound' ? c.fromNumber : c.toNumber) || '';
  const whoLabel = (c: Call) => c.matchedName || c.contactName || '';

  // people/device options for the filter dropdown
  const people = useMemo(
    () => [...new Set(calls.map((c) => c.deviceName || c.employeeName || '').filter(Boolean))].sort(),
    [calls],
  );

  const filtered = useMemo(() => calls.filter((c) => {
    if (fDir && c.direction !== fDir) return false;
    if (fStatus && c.status !== fStatus) return false;
    if (fPerson && (c.deviceName || c.employeeName || '') !== fPerson) return false;
    if (q) {
      const s = q.trim().toLowerCase();
      const hay = `${otherNum(c)} ${whoLabel(c)} ${c.employeeName ?? ''}`.toLowerCase();
      if (!hay.includes(s)) return false;
    }
    return true;
  }), [calls, fDir, fStatus, fPerson, q]);

  // reset to first page whenever the result set changes
  useEffect(() => { setPage(0); }, [fDir, fStatus, fPerson, q, from, to, calls]);
  const paged = useMemo(() => filtered.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage), [filtered, page, rowsPerPage]);

  const syncSure = async () => {
    setSyncing(true); setErr(''); setMsg('');
    try {
      const r = await api.post<{ devices: number; total: number; created: number; updated: number }>('/calls/suremdm/sync');
      const d = r.data;
      setMsg(`SureMDM sync: ${d.created} new, ${d.updated} updated from ${d.devices} device(s) (${d.total} logs scanned).`);
      load();
      loadSureStatus();
    } catch (e) {
      // The server's own message names the remedy when the credentials are the problem; the old
      // fallback guessed at unset variables, which is the one thing it is not.
      setErr(errMsg(e) || 'SureMDM sync failed.');
      loadSureStatus();
    } finally {
      setSyncing(false);
    }
  };

  const totalSec = filtered.reduce((n, c) => n + (c.durationSec || 0), 0);
  const withAi = filtered.filter((c) => c.summary || c.transcript).length;

  const exportCsv = () => {
    const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const head = ['When', 'Direction', 'Number', 'Matched To', 'Match Type', 'Contact (device)', 'Duration (sec)', 'Status', 'Device', 'Handled By'];
    const lines = filtered.map((c) => [
      c.startedAt || c.createdAt ? new Date(c.startedAt || c.createdAt).toLocaleString('en-GB') : '',
      c.direction, otherNum(c), c.matchedName ?? '', c.matchedType ?? '',
      c.contactName ?? '', c.durationSec ?? '', c.status, c.deviceName ?? '', c.employeeName ?? '',
    ].map(esc).join(','));
    const csv = '﻿' + [head.join(','), ...lines].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    a.download = `call-log-${businessToday()}.csv`;
    a.click(); URL.revokeObjectURL(a.href);
  };

  const Stat = ({ label, value, color }: { label: string; value: string; color: string }) => (
    <Grid item xs={6} md={3}>
      <Paper variant="outlined" sx={{ p: 1.5, borderLeft: `4px solid ${color}` }}>
        <Typography variant="h5" fontWeight={800}>{value}</Typography>
        <Typography variant="caption" color="text.secondary">{label}</Typography>
      </Paper>
    </Grid>
  );

  return (
    <Box sx={{ p: { xs: 1.5, md: 3 }, width: '100%', maxWidth: '100%' }}>
      <Stack direction="row" alignItems="center" sx={{ mb: 2 }}>
        <Typography variant="h5" fontWeight={800}>📞 Call Log</Typography>
        <Box flexGrow={1} />
        {isMgr && (
          <Button variant="outlined" startIcon={syncing ? <CircularProgress size={16} /> : <SyncRoundedIcon />}
            onClick={syncSure} disabled={syncing} sx={{ mr: 1 }}>
            {syncing ? 'Syncing…' : 'Sync from SureMDM'}
          </Button>
        )}
        <Button variant="outlined" startIcon={<FileDownloadRoundedIcon />} onClick={exportCsv} disabled={!filtered.length} sx={{ mr: 1 }}>
          Export ({filtered.length})
        </Button>
        <Button variant="contained" startIcon={<CallRoundedIcon />} onClick={() => setLogOpen(true)}>Log a call</Button>
      </Stack>

      {msg && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setMsg('')}>{msg}</Alert>}

      {/* Not dismissible on purpose: it is true until somebody deploys, and a banner people can
          wave away is how a stopped sync goes unnoticed for another week. */}
      {sure?.credentialsRejected && (
        <Alert severity="error" sx={{ mb: 2 }}>
          <b>Call history has stopped syncing.</b>{' '}
          {sure.credentialsRejectedMessage}
          {sure.credentialsRejectedSince && (
            <> — refused since {new Date(sure.credentialsRejectedSince).toLocaleString()}.</>
          )}
        </Alert>
      )}

      {/* Filters */}
      <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
        <Grid container spacing={1.5} alignItems="center">
          <Grid item xs={6} md={2}>
            <TextField label="From" type="date" size="small" fullWidth InputLabelProps={{ shrink: true }}
              value={from} onChange={(e) => setFrom(e.target.value)} />
          </Grid>
          <Grid item xs={6} md={2}>
            <TextField label="To" type="date" size="small" fullWidth InputLabelProps={{ shrink: true }}
              value={to} onChange={(e) => setTo(e.target.value)} />
          </Grid>
          <Grid item xs={6} md={2}>
            <TextField label="Direction" select size="small" fullWidth value={fDir} onChange={(e) => setFDir(e.target.value)}>
              <MenuItem value="">All</MenuItem>
              <MenuItem value="inbound">Inbound</MenuItem>
              <MenuItem value="outbound">Outbound</MenuItem>
            </TextField>
          </Grid>
          <Grid item xs={6} md={2}>
            <TextField label="Status" select size="small" fullWidth value={fStatus} onChange={(e) => setFStatus(e.target.value)}>
              <MenuItem value="">All</MenuItem>
              <MenuItem value="completed">Completed</MenuItem>
              <MenuItem value="missed">Missed</MenuItem>
              <MenuItem value="rejected">Rejected</MenuItem>
            </TextField>
          </Grid>
          <Grid item xs={6} md={2}>
            <TextField label="Person / Device" select size="small" fullWidth value={fPerson} onChange={(e) => setFPerson(e.target.value)}>
              <MenuItem value="">Everyone</MenuItem>
              {people.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={6} md={2}>
            <TextField label="Search number / name" size="small" fullWidth value={q} onChange={(e) => setQ(e.target.value)} />
          </Grid>
        </Grid>
      </Paper>

      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        <Stat label="Calls (filtered)" value={String(filtered.length)} color="#0369A1" />
        <Stat label="Total talk time" value={fmtDur(totalSec)} color="#7E57C2" />
        <Stat label="With AI summary" value={String(withAi)} color="#22C55E" />
        <Stat label="Missed / rejected" value={String(filtered.filter((c) => ['missed', 'rejected', 'failed'].includes(c.status)).length)} color="#EF4444" />
      </Grid>

      <Paper variant="outlined" sx={{ p: 1, mb: 2, bgcolor: 'action.hover' }}>
        <Typography variant="caption" color="text.secondary">
          <AutoAwesomeRoundedIcon sx={{ fontSize: 14, verticalAlign: 'middle', mr: 0.5 }} />
          Call logs auto-sync from SureMDM every hour, 08:00–16:00 (Bangkok), daily — or press “Sync from SureMDM” anytime. Recording + AI (transcript, summary, action items) fill in automatically once the AI pipeline is connected.
        </Typography>
      </Paper>

      {err && <Typography color="error" sx={{ mb: 1 }}>{err}</Typography>}

      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        {loading ? (
          <Table size="small" sx={{ width: '100%', minWidth: 900 }}><TableBody><TableSkeleton cols={8} /></TableBody></Table>
        ) : loadErr ? (
          <Box sx={{ px: 1 }}><LoadError what="calls" error={loadErr} onRetry={load} /></Box>
        ) : calls.length === 0 ? (
          <EmptyState icon={<CallRoundedIcon />} title="No calls logged yet"
            message="Log a call manually, or press “Sync from SureMDM” to import your call history."
            onCreate={() => setLogOpen(true)} createLabel="Log a call" />
        ) : filtered.length === 0 ? (
          <EmptyState icon={<AutoAwesomeRoundedIcon />} title="No calls match the filters"
            message="Try widening the date range or clearing a filter." />
        ) : (
          <Table size="small" sx={{ width: '100%', minWidth: 900 }}>
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                {['', 'When', 'Direction', 'Number', 'Matched To', 'Duration', 'Status', 'Device'].map((h) => <TableCell key={h}>{h}</TableCell>)}
              </TableRow>
            </TableHead>
            <TableBody>
              {paged.map((c) => {
                const open = expanded === c.id;
                const hasAi = !!(c.summary || c.transcript || (c.keyPoints?.length ?? 0) || (c.actionItems?.length ?? 0));
                return (
                  <>
                    <TableRow key={c.id} hover sx={{ cursor: 'pointer' }} onClick={() => setExpanded(open ? null : c.id)}>
                      <TableCell><ExpandMoreRoundedIcon sx={{ transform: open ? 'none' : 'rotate(-90deg)', transition: '0.2s' }} fontSize="small" /></TableCell>
                      <TableCell>{fmtDT(c.startedAt || c.createdAt)}</TableCell>
                      <TableCell>
                        <Chip size="small" variant="outlined"
                          color={c.direction === 'inbound' ? 'success' : 'info'}
                          icon={c.direction === 'inbound' ? <CallReceivedRoundedIcon /> : <CallMadeRoundedIcon />}
                          label={c.direction} sx={{ textTransform: 'capitalize' }} />
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        {otherNum(c) || '—'}
                        {c.contactName && <Typography variant="caption" color="text.secondary" display="block">{c.contactName}</Typography>}
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        {c.matchedName ? (
                          <Chip size="small" color={c.matchedType === 'agency' ? 'primary' : 'info'} variant="outlined"
                            label={`${c.matchedType === 'agency' ? '🏢' : '👤'} ${c.matchedName}`} />
                        ) : <Typography variant="caption" color="text.disabled">—</Typography>}
                      </TableCell>
                      <TableCell>{fmtDur(c.durationSec)}</TableCell>
                      <TableCell><Chip size="small" color={statusColor(c.status)} label={c.status} sx={{ textTransform: 'capitalize' }} /></TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap', color: 'text.secondary', fontSize: 12 }}>{c.deviceName || '—'}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell colSpan={8} sx={{ py: 0, borderBottom: open ? undefined : 'none' }}>
                        <Collapse in={open}>
                          <Box sx={{ p: 2 }}>
                            {c.recordingUrl && (
                              <Box sx={{ mb: 1.5 }}>
                                <Typography variant="caption" color="text.secondary">Recording</Typography>
                                <audio controls src={c.recordingUrl} style={{ display: 'block', width: '100%', maxWidth: 420 }} />
                              </Box>
                            )}
                            {!hasAi && !c.recordingUrl && <Typography variant="body2" color="text.secondary">No recording or AI results yet.</Typography>}
                            {c.summary && (<><Typography variant="subtitle2">📝 Summary</Typography><Typography variant="body2" sx={{ mb: 1 }}>{c.summary}</Typography></>)}
                            {(c.keyPoints?.length ?? 0) > 0 && (
                              <><Typography variant="subtitle2">🔑 Key points</Typography>
                                <ul style={{ margin: '4px 0 8px', paddingLeft: 18 }}>{c.keyPoints!.map((k, i) => <li key={i}><Typography variant="body2" component="span">{k}</Typography></li>)}</ul></>
                            )}
                            {c.followUp && (<><Typography variant="subtitle2">🔁 Follow-up</Typography><Typography variant="body2" sx={{ mb: 1 }}>{c.followUp}</Typography></>)}
                            {(c.actionItems?.length ?? 0) > 0 && (
                              <><Typography variant="subtitle2">✅ Action items</Typography>
                                <Stack sx={{ mb: 1 }}>{c.actionItems!.map((a, i) => <Typography key={i} variant="body2">• {a.text}{a.done ? ' ✓' : ''}</Typography>)}</Stack></>
                            )}
                            {c.transcript && (<><Divider sx={{ my: 1 }} /><Typography variant="subtitle2">🗒 Transcript</Typography>
                              <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', color: 'text.secondary', maxHeight: 200, overflow: 'auto' }}>{c.transcript}</Typography></>)}
                          </Box>
                        </Collapse>
                      </TableCell>
                    </TableRow>
                  </>
                );
              })}
            </TableBody>
          </Table>
        )}
        {filtered.length > 0 && (
          <TablePagination
            component="div"
            count={filtered.length}
            page={page}
            onPageChange={(_, p) => setPage(p)}
            rowsPerPage={rowsPerPage}
            onRowsPerPageChange={(e) => { setRowsPerPage(parseInt(e.target.value, 10)); setPage(0); }}
            rowsPerPageOptions={[100, 200, 500]}
            labelRowsPerPage="Rows per page"
          />
        )}
      </Paper>

      {logOpen && <LogCallDialog onClose={() => setLogOpen(false)} onSaved={() => { setLogOpen(false); load(); }} />}
    </Box>
  );
}

function LogCallDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ direction: 'outbound', toNumber: '', fromNumber: '', status: 'completed', durationSec: '', note: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const upd = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }));
  const guard = useUnsavedGuard(!!(f.toNumber || f.fromNumber || f.durationSec || f.note || f.direction !== 'outbound' || f.status !== 'completed'));
  const save = async () => {
    setBusy(true); setErr('');
    try { await api.post('/calls', { ...f, durationSec: f.durationSec ? Number(f.durationSec) : undefined, provider: 'manual' }); onSaved(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={guard(onClose)} maxWidth="xs" fullWidth>
      <DialogTitle>Log a call</DialogTitle>
      <DialogContent dividers>
        {err && <Typography color="error" sx={{ mb: 1 }}>{err}</Typography>}
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <TextField select size="small" label="Direction" value={f.direction} onChange={(e) => upd('direction', e.target.value)}>
            <MenuItem value="outbound">Outbound</MenuItem>
            <MenuItem value="inbound">Inbound</MenuItem>
          </TextField>
          <TextField size="small" label={f.direction === 'inbound' ? 'From number' : 'To number'}
            value={f.direction === 'inbound' ? f.fromNumber : f.toNumber}
            onChange={(e) => upd(f.direction === 'inbound' ? 'fromNumber' : 'toNumber', e.target.value)} />
          <Stack direction="row" spacing={2}>
            <TextField select size="small" fullWidth label="Status" value={f.status} onChange={(e) => upd('status', e.target.value)}>
              {['completed', 'missed', 'failed'].map((s) => <MenuItem key={s} value={s} sx={{ textTransform: 'capitalize' }}>{s}</MenuItem>)}
            </TextField>
            <TextField size="small" fullWidth label="Duration (sec)" type="number" inputProps={{ min: 0 }} value={f.durationSec} onChange={(e) => upd('durationSec', e.target.value)} />
          </Stack>
          <TextField size="small" label="Note" multiline minRows={2} value={f.note} onChange={(e) => upd('note', e.target.value)} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={guard(onClose)} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}
