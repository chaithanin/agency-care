import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Avatar, Box, Button, Chip, Paper, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import SwapHorizIcon from '@mui/icons-material/SwapHoriz';
import { api, errMsg } from '../api/client';
import { confirmAction } from '../components/confirm';
import EmptyState from '../components/EmptyState';
import FromToDates from '../components/FromToDates';
import LoadError from '../components/LoadError';
import ReasonDialog from '../components/ReasonDialog';
import NewTransferRequestDialog from '../components/NewTransferRequestDialog';
import { TableSkeleton } from '../components/Skeletons';
import StaffName from '../components/StaffName';
import { initialsOf } from '../components/PersonChip';
import { staffPhotoFor, useStaffPhotos } from '../hooks/useStaffPhotos';
import TablePager from '../components/TablePager';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import SearchField, { NoMatchRow, useTextFilter } from '../components/SearchField';
import { useAuth } from '../auth/AuthContext';
import { useRealtime } from '../realtime/realtime';
import { statusColor, statusLabel } from '../utils/status';
import { formatDateTime } from '../utils/format';
import { ADMIN_ROLES, can } from '../auth/roleAccess';
import { NO_DATES, chosenDates, datesApply, datesParams, type FromTo } from '../utils/listFilters';

interface Req {
  id: string; status: string; kind: string; reason: string | null; createdAt: string;
  decidedAt: string | null; decisionNote: string | null;
  agency: { id: string; name: string; code: string | null };
  fromName: string; toName: string; requestedByName: string; decidedByName: string | null;
}

const fmt = (d?: string | null) => formatDateTime(d);

/**
 * A from/to seller chip with the seller's face. The payload carries names only (agency-transfer.service
 * `list`), so the face is looked up by name; "Unassigned" / "—" are not people and get no face.
 */
function SellerChip({ name, color, variant }: { name: string; color?: 'primary'; variant?: 'outlined' }) {
  const photos = useStaffPhotos();
  const person = name && name !== 'Unassigned' && name !== '—';
  return (
    <Chip size="small" variant={variant} color={color} label={name}
      avatar={person ? <Avatar src={staffPhotoFor(photos, { name })} alt="">{initialsOf(name)}</Avatar> : undefined} />
  );
}

/**
 * ขอโอน/ดึง Agency (Pull Agency) — Sales ขอ, Manager อนุมัติ
 * approve แล้วระบบย้าย assignment ให้อัตโนมัติ
 */
export default function AgencyTransfersPage() {
  const { user } = useAuth();
  const isManager = can(user, ADMIN_ROLES);
  const [status, setStatus] = usePageState('agencyTransfers.status', 'pending', { url: 'status' });
  const [rows, setRows] = useState<Req[] | null>(null);
  const [err, setErr] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Search (owner, stage 2). Filtering happens before paging, so it looks through every request
  // rather than only the page on screen.
  const { query, setQuery, filter, active: searching } = useTextFilter<Req>(
    (r) => [r.agency.name, r.agency.code, r.fromName, r.toName, r.requestedByName, r.reason, r.status, r.kind], '', 'agencyTransfers.q',
  );
  const shown = filter(rows ?? []);
  const pg = usePagination(shown, 'agency-transfers');

  // #40: the day a request was made, From–To. The list is the newest 200, so the server narrows it.
  const [dates, setDates] = usePageState<FromTo>('agencyTransfers.dates', NO_DATES);
  const range = chosenDates(dates);
  const daysKey = JSON.stringify(datesParams(range));

  const load = useCallback(() => {
    setRows(null); setLoadError(null);
    api.get<Req[]>('/agency-transfers', { params: { ...(status ? { status } : {}), ...JSON.parse(daysKey) } })
      .then((r) => setRows(r.data)).catch((e) => { setLoadError(errMsg(e)); setRows([]); });
  }, [status, daysKey]);
  useEffect(() => { load(); }, [load]);
  useRealtime('agency-transfers', load);

  const [rejectId, setRejectId] = useState<string | null>(null);
  // FR04: the page had no way to RAISE a request, only to approve one.
  const [newOpen, setNewOpen] = useState(false);

  const run = async (id: string, action: 'approve' | 'reject' | 'cancel', note?: string) => {
    setBusy(id); setErr('');
    try {
      await api.patch(`/agency-transfers/${id}/${action}`, { note });
      load();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(null); }
  };

  const decide = async (id: string, action: 'approve' | 'reject' | 'cancel') => {
    if (action === 'cancel' && !(await confirmAction({
      title: 'Cancel this request?',
      message: 'The transfer request will be withdrawn. You can send a new one later.',
      confirmLabel: 'Cancel request',
      cancelLabel: 'Keep request',
      destructive: true,
    }))) return;
    // Rejecting asks for a note first; the dialog's Cancel leaves the request untouched.
    if (action === 'reject') { setRejectId(id); return; }
    await run(id, action);
  };

  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap>
        <Typography variant="h5" fontWeight={800}>Agency Transfers</Typography>
        <Button variant="contained" startIcon={<SwapHorizIcon />} onClick={() => setNewOpen(true)}>
          New request
        </Button>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Requests to move or share an agency between sellers. A manager approves; on approval the
        agency is reassigned automatically.
      </Typography>

      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
        <SearchField value={query} onChange={setQuery}
          placeholder="Search agency, seller, reason or status" width={320} />
        <FromToDates what="Requested" value={dates} onChange={setDates} backwards={range === 'backwards'} />
        {searching && (
          <Typography variant="caption" color="text.secondary">
            {shown.length} of {(rows ?? []).length}
          </Typography>
        )}
      </Stack>

      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      <ToggleButtonGroup exclusive size="small" value={status} onChange={(_, v) => v !== null && setStatus(v)} sx={{ mb: 2 }}>
        <ToggleButton value="pending" sx={{ px: 2.5, fontWeight: 700 }}>Pending</ToggleButton>
        <ToggleButton value="approved" sx={{ px: 2.5, fontWeight: 700 }}>Approved</ToggleButton>
        <ToggleButton value="rejected" sx={{ px: 2.5, fontWeight: 700 }}>Rejected</ToggleButton>
        <ToggleButton value="" sx={{ px: 2.5, fontWeight: 700 }}>All</ToggleButton>
      </ToggleButtonGroup>

      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        {loadError ? (
          <Box sx={{ px: 2 }}><LoadError what="transfer requests" error={loadError} onRetry={load} /></Box>
        ) : rows && rows.length === 0 ? (
          datesApply(range)
            ? <EmptyState icon={<SwapHorizIcon />} title="No requests on these dates" message="None was made between these dates. Choose other dates, All, or clear the dates." />
            : status
            ? <EmptyState icon={<SwapHorizIcon />} title={`No ${status} requests`} message="Choose All to see every transfer request." />
            : <EmptyState icon={<SwapHorizIcon />} title="No transfer requests yet" message="Requests appear here when a seller asks to take over or share an agency." />
        ) : (<>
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
              {!rows && <TableSkeleton cols={7} />}
              {rows && rows.length > 0 && shown.length === 0 && (
                <NoMatchRow query={query} cols={7} what="request" onClear={() => setQuery('')} />
              )}
              {pg.pageRows.map((r) => (
                <TableRow key={r.id} hover>
                  <TableCell>
                    <Typography variant="body2" fontWeight={700}>{r.agency.name}</Typography>
                    <Typography variant="caption" color="text.secondary">{r.agency.code}</Typography>
                  </TableCell>
                  <TableCell>
                    <Stack direction="row" spacing={0.5} alignItems="center">
                      <SellerChip variant="outlined" name={r.fromName} />
                      <ArrowForwardIcon sx={{ fontSize: 14, color: 'text.secondary' }} />
                      <SellerChip color="primary" name={r.toName} />
                    </Stack>
                  </TableCell>
                  <TableCell><Chip size="small" label={r.kind === 'share' ? 'Share' : 'Transfer'} /></TableCell>
                  <TableCell>
                    <StaffName name={r.requestedByName === '—' ? null : r.requestedByName} />
                    <Typography variant="caption" color="text.secondary" display="block">{fmt(r.createdAt)}</Typography>
                  </TableCell>
                  <TableCell sx={{ maxWidth: 200 }}>
                    <Typography variant="caption" sx={{ whiteSpace: 'normal' }}>{r.reason || '—'}</Typography>
                  </TableCell>
                  <TableCell>
                    <Chip size="small" color={statusColor(r.status)} label={statusLabel(r.status)} />
                    {r.decidedByName && (
                      <Typography variant="caption" color="text.secondary" display="block">
                        by <StaffName name={r.decidedByName === '—' ? null : r.decidedByName} inline variant="caption" size={16} color="text.secondary" /> · {fmt(r.decidedAt)}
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
            </TableBody>
          </Table>
          <TablePager {...pg.pager} />
        </>)}
      </Paper>

      <NewTransferRequestDialog
        open={newOpen}
        onClose={() => setNewOpen(false)}
        onCreated={load}
      />

      <ReasonDialog
        open={!!rejectId}
        title="Reject this request?"
        label="Reason for rejecting"
        description="The requester sees this note next to the decision."
        confirmLabel="Reject"
        destructive
        onCancel={() => setRejectId(null)}
        onConfirm={(note) => { const id = rejectId; setRejectId(null); if (id) run(id, 'reject', note || undefined); }}
      />
    </Box>
  );
}
