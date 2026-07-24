import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Paper, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { useRealtime } from '../realtime/realtime';

interface Req {
  id: string; status: string; kind: string; reason: string | null; createdAt: string;
  decidedAt: string | null; decisionNote: string | null;
  agency: { id: string; name: string; code: string | null };
  fromName: string; toName: string; requestedByName: string; decidedByName: string | null;
}

const STATUS_COLOR: Record<string, any> = { pending: 'warning', approved: 'success', rejected: 'error', cancelled: 'default' };
const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

/**
 * ขอโอน/ดึง Agency (Pull Agency) — Sales ขอ, Manager อนุมัติ
 * approve แล้วระบบย้าย assignment ให้อัตโนมัติ
 */
export default function AgencyTransfersPage() {
  const { user } = useAuth();
  const isManager = ['manager', 'super_admin', 'admin'].includes(user?.activeRole ?? user?.role ?? '');
  const [status, setStatus] = useState('pending');
  const [rows, setRows] = useState<Req[] | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    setRows(null);
    api.get<Req[]>('/agency-transfers', { params: status ? { status } : {} })
      .then((r) => setRows(r.data)).catch((e) => { setErr(errMsg(e)); setRows([]); });
  }, [status]);
  useEffect(() => { load(); }, [load]);
  useRealtime('agency-transfers', load);

  const decide = async (id: string, action: 'approve' | 'reject' | 'cancel') => {
    setBusy(id); setErr('');
    try {
      let note: string | undefined;
      if (action === 'reject') { note = window.prompt('Reason for rejecting?') ?? undefined; }
      await api.patch(`/agency-transfers/${id}/${action}`, { note });
      load();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(null); }
  };

  return (
    <Box>
      <Typography variant="h5" fontWeight={800}>Agency Transfers</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Requests to move or share an agency between sellers. A manager approves; on approval the
        agency is reassigned automatically.
      </Typography>

      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      <ToggleButtonGroup exclusive size="small" value={status} onChange={(_, v) => v !== null && setStatus(v)} sx={{ mb: 2 }}>
        <ToggleButton value="pending" sx={{ px: 2.5, fontWeight: 700 }}>Pending</ToggleButton>
        <ToggleButton value="approved" sx={{ px: 2.5, fontWeight: 700 }}>Approved</ToggleButton>
        <ToggleButton value="rejected" sx={{ px: 2.5, fontWeight: 700 }}>Rejected</ToggleButton>
        <ToggleButton value="" sx={{ px: 2.5, fontWeight: 700 }}>All</ToggleButton>
      </ToggleButtonGroup>

      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        {!rows ? <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress /></Box> : (
          <Table size="small">
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                <TableCell>Agency</TableCell>
                <TableCell>Move</TableCell>
                <TableCell>Type</TableCell>
                <TableCell>Requested by</TableCell>
                <TableCell>Reason</TableCell>
                <TableCell>Status</TableCell>
                <TableCell align="right" />
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} hover>
                  <TableCell>
                    <Typography variant="body2" fontWeight={700}>{r.agency.name}</Typography>
                    <Typography variant="caption" color="text.secondary">{r.agency.code}</Typography>
                  </TableCell>
                  <TableCell>
                    <Stack direction="row" spacing={0.5} alignItems="center">
                      <Chip size="small" variant="outlined" label={r.fromName} />
                      <ArrowForwardIcon sx={{ fontSize: 14, color: 'text.secondary' }} />
                      <Chip size="small" color="primary" label={r.toName} />
                    </Stack>
                  </TableCell>
                  <TableCell><Chip size="small" label={r.kind === 'share' ? 'Share' : 'Transfer'} /></TableCell>
                  <TableCell>{r.requestedByName}</TableCell>
                  <TableCell sx={{ maxWidth: 200 }}>
                    <Typography variant="caption" sx={{ whiteSpace: 'normal' }}>{r.reason || '—'}</Typography>
                  </TableCell>
                  <TableCell>
                    <Chip size="small" color={STATUS_COLOR[r.status] ?? 'default'} label={r.status} />
                    {r.decidedByName && (
                      <Typography variant="caption" color="text.secondary" display="block">
                        by {r.decidedByName} · {fmt(r.decidedAt)}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell align="right">
                    {r.status === 'pending' && isManager && (
                      <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                        <Button size="small" color="success" variant="contained" disabled={busy === r.id}
                          onClick={() => decide(r.id, 'approve')}>Approve</Button>
                        <Button size="small" color="error" disabled={busy === r.id}
                          onClick={() => decide(r.id, 'reject')}>Reject</Button>
                      </Stack>
                    )}
                    {r.status === 'pending' && !isManager && r.requestedByName === user?.name && (
                      <Button size="small" disabled={busy === r.id} onClick={() => decide(r.id, 'cancel')}>Cancel</Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {rows.length === 0 && (
                <TableRow><TableCell colSpan={7}>
                  <Typography variant="body2" color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
                    No {status || ''} requests.
                  </Typography>
                </TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        )}
      </Paper>
    </Box>
  );
}
