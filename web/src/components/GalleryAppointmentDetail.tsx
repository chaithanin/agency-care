import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider,
  IconButton, Stack, TextField, Typography, useMediaQuery,
} from '@mui/material';
import { Close, Edit, EventRepeat, EventBusy, PersonOff } from '@mui/icons-material';
import { api, errMsg } from '../api/client';
import { PURPOSES } from '../api/officeVisits';
import { channelLabel } from '../constants/channels';
import {
  GalleryAppointment, GalleryEvent, arrivalLabel, bkkDate, bkkTime, canArriveNow, galleryApi, meetingModeColor,
  meetingModeLabel, sourceLabel,
} from '../api/galleryAppointments';
import GalleryArrivalDialog from './GalleryArrivalDialog';
import { useAuth } from '../auth/AuthContext';
import { formatDate, formatDateTime } from '../utils/format';
import LoadError from './LoadError';
import StaffName, { StaffNames } from './StaffName';
import ReasonDialog from './ReasonDialog';
import GalleryAppointmentDialog from './GalleryAppointmentDialog';
import { toast } from './toast';
import AppointmentVisitReport from './AppointmentVisitReport';

export const GALLERY_STATUS: Record<string, { label: string; color: string; bg: string }> = {
  pending: { label: 'Upcoming', color: '#2563EB', bg: '#EFF6FF' },
  confirmed: { label: 'Upcoming', color: '#2563EB', bg: '#EFF6FF' },
  checked_in: { label: 'Arrived', color: '#15803D', bg: '#F0FDF4' },
  completed: { label: 'Arrived', color: '#15803D', bg: '#F0FDF4' },
  no_show: { label: 'No-show', color: '#6B7280', bg: '#F3F4F6' },
  cancelled: { label: 'Cancelled', color: '#475569', bg: '#F1F5F9' },
};
const OPEN = ['pending', 'confirmed'];

const FIELD_LABEL: Record<string, string> = {
  meetingMode: 'Meeting', source: 'Who is coming', agencyId: 'Agency', directChannel: 'Reached us by',
  onlineChannel: 'Online channel', leadId: 'Lead', customerName: 'Customer', contactPerson: 'Contact person',
  contactPhone: 'Phone', bringsCustomer: 'Bringing a customer', customerKind: 'New / existing',
  purposes: 'Purpose', projectIds: 'Projects', saleId: 'Salesperson', closerId: 'Closer', coSaleIds: 'Co-sales',
  notes: 'Note', apptDate: 'Date', startTime: 'Time', endTime: 'Until', status: 'Status', visitNo: 'Office visit',
};
const ACTION_LABEL: Record<string, string> = {
  created: 'Booked', updated: 'Edited', reassigned: 'Reassigned', postponed: 'Postponed',
  cancelled: 'Cancelled', no_show: 'Marked as no-show', arrived: 'Arrived', arrival_undone: 'Arrival undone',
};
const UNDO_ROLES = ['manager', 'admin', 'super_admin'];

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Stack direction="row" spacing={1.5} alignItems="baseline">
      <Typography variant="caption" color="text.secondary" sx={{ minWidth: 104, flexShrink: 0 }}>{label}</Typography>
      <Box sx={{ minWidth: 0 }}>{children}</Box>
    </Stack>
  );
}

export function GalleryStatusChip({ status }: { status: string }) {
  // The fallback used to print the raw key. It is reached by the statuses only the old U/V/C/B form
  // sets (waiting_confirmation, rescheduled), and those rows are now listed on My Day and the
  // Dashboard — so an unknown key is written out as words rather than as `waiting_confirmation`.
  const s = GALLERY_STATUS[status]
    ?? { label: status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()), color: '#6B7280', bg: '#F9FAFB' };
  return <Chip size="small" label={s.label} sx={{ bgcolor: s.bg, color: s.color, fontWeight: 600, border: `1px solid ${s.color}40` }} />;
}

export default function GalleryAppointmentDetail({
  id, onClose, onChanged,
}: {
  id: string;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const { user } = useAuth();
  const canWrite = !!user?.role && !['read_only', 'agency_user'].includes(user.role);
  const fullScreen = useMediaQuery('(max-width:600px)');
  const [a, setA] = useState<GalleryAppointment | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [postponeOpen, setPostponeOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [noShowOpen, setNoShowOpen] = useState(false);
  const [arriveOpen, setArriveOpen] = useState(false);
  const [undoOpen, setUndoOpen] = useState(false);
  const canUndo = UNDO_ROLES.includes(user?.role ?? '');
  const [names, setNames] = useState<Map<string, string>>(new Map());

  const load = useCallback(() => {
    setLoadError(null);
    galleryApi.get(id).then(setA).catch((e) => setLoadError(errMsg(e)));
  }, [id]);
  useEffect(() => { load(); }, [load]);

  // History stores ids for people and projects; resolve them for display.
  useEffect(() => {
    Promise.all([
      // names-only picker list, callable by every signed-in user (`/users` is admin-only)
      api.get<{ id: string; name: string }[]>('/users/options')
        .then((r) => (Array.isArray(r.data) ? r.data : [])).catch(() => []),
      api.get<{ id: string; name: string }[]>('/projects').then((r) => r.data ?? []).catch(() => []),
    ]).then(([us, ps]) => setNames(new Map([...us, ...ps].map((x) => [x.id, x.name]))));
  }, []);

  const changed = () => { load(); onChanged?.(); };
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try { await fn(); toast.success(done); changed(); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setBusy(false); }
  };

  const started = a ? new Date(a.startTime) <= new Date() : false;
  const isOpen = a ? OPEN.includes(a.status) : false;

  const who = useMemo(() => {
    if (!a) return '';
    if (a.identityHidden) return 'Customer hidden — not one of yours';
    if (a.source === 'agency') return a.agency?.name ?? 'Agency';
    return a.customerName ?? a.lead?.name ?? 'Direct customer';
  }, [a]);

  return (
    <>
      <Dialog open onClose={onClose} fullWidth maxWidth="sm" fullScreen={fullScreen}>
        <DialogTitle sx={{ pr: 6 }}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography component="span" fontWeight={700}>{a?.apptNo ?? 'Appointment'}</Typography>
            {a && <GalleryStatusChip status={a.status} />}
            {a && <Chip size="small" label={meetingModeLabel(a.meetingMode)} sx={{ bgcolor: meetingModeColor(a.meetingMode), color: '#fff', fontWeight: 600 }} />}
          </Stack>
          <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', right: 8, top: 8 }}><Close /></IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {!a ? (
            loadError ? <LoadError compact what="this appointment" error={loadError} onRetry={load} /> : <Box textAlign="center" py={4}><CircularProgress /></Box>
          ) : (
            <Stack spacing={2}>
              <Box>
                <Typography variant="h6" fontWeight={700} lineHeight={1.3}>{who}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {sourceLabel(a, a.onlineChannel ? channelLabel(a.onlineChannel) : undefined)}
                  {a.source === 'agency' && a.bringsCustomer === 'yes' && ` · bringing ${a.customerName ?? 'a customer'}`}
                  {a.source === 'agency' && a.bringsCustomer === 'no' && ' · no customer'}
                  {a.customerKind && ` · ${a.customerKind === 'existing' ? 'existing customer' : 'new customer'}`}
                </Typography>
              </Box>

              {a.visit && (
                <Alert severity="success" sx={{ py: 0.5 }}>
                  <strong>{arrivalLabel(a)}</strong>{a.arrivedAt ? ` at ${bkkTime(a.arrivedAt)}` : ''} · office visit {a.visit.visitNo} ·{' '}
                  {a.visit.reportDone ? 'report completed' : 'report waiting on My Day'}
                </Alert>
              )}
              {a.status === 'cancelled' && a.cancelReason && (
                <Alert severity="info" sx={{ py: 0.5 }}><strong>Cancelled:</strong> {a.cancelReason}</Alert>
              )}

              <Stack spacing={1}>
                <Row label="When">
                  <Typography variant="body2">
                    {formatDate(`${a.apptDate}T00:00:00+07:00`, { dateStyle: 'full', timeZone: 'Asia/Bangkok' })} · {bkkTime(a.startTime)}–{bkkTime(a.endTime)}
                  </Typography>
                  {a.postponeCount > 0 && (
                    <Typography variant="caption" color="warning.main">
                      Postponed {a.postponeCount}× · first booked for {a.originalStartTime ? `${bkkDate(a.originalStartTime)} ${bkkTime(a.originalStartTime)}` : '—'}
                    </Typography>
                  )}
                </Row>
                {a.projects.length > 0 && <Row label="Projects"><Typography variant="body2">{a.projects.map((p) => p.name).join(', ')}</Typography></Row>}
                <Row label="Purpose">
                  <Stack direction="row" flexWrap="wrap" useFlexGap gap={0.5}>
                    {a.purposes.map((k) => { const p = PURPOSES.find((x) => x.key === k); return <Chip key={k} size="small" variant="outlined" label={p ? `${p.emoji} ${p.label}` : k} />; })}
                  </Stack>
                </Row>
                {(a.contactPerson || a.contactPhone) && (
                  <Row label="Contact"><Typography variant="body2">{[a.contactPerson, a.contactPhone].filter(Boolean).join(' · ')}</Typography></Row>
                )}
                {/* every person here is a login (sale, closer, co-sales, booked by): their faces by user id */}
                <Row label="Salesperson"><StaffName name={a.sale?.name} userId={a.sale?.id} /></Row>
                {a.closer && <Row label="Closer"><StaffName name={a.closer.name} userId={a.closer.id} /></Row>}
                {a.coSales.length > 0 && <Row label="Co-sales"><StaffNames people={a.coSales.map((c) => ({ name: c.name, userId: c.id }))} /></Row>}
                <Row label="Booked by">
                  <Typography variant="body2" component="div"><StaffName inline name={a.createdBy.name} userId={a.createdBy.id} /> · {formatDateTime(a.createdAt)}</Typography>
                </Row>
                {a.notes && <Row label="Note"><Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{a.notes}</Typography></Row>}
              </Stack>

              {/* what the arrival's visit report says, not only that it was done (owner, 2026-12-30);
                  never for a customer who is not yours: the box has blanked who they are */}
              {a.visit && !a.identityHidden && (
                <>
                  <Divider />
                  <Box>
                    <Typography variant="subtitle2" fontWeight={700} mb={1}>Visit report</Typography>
                    <AppointmentVisitReport visitId={a.visit.id} />
                  </Box>
                </>
              )}

              <Divider />
              <Box>
                <Typography variant="subtitle2" fontWeight={700} mb={1}>History</Typography>
                <Stack spacing={1.25}>
                  {(a.events ?? []).map((e) => <HistoryItem key={e.id} e={e} names={names} />)}
                </Stack>
              </Box>
            </Stack>
          )}
        </DialogContent>
        {a && canUndo && a.status === 'checked_in' && a.visit?.undoable && (
          <DialogActions sx={{ px: 2, py: 1.5 }}>
            <Button size="small" color="warning" onClick={() => setUndoOpen(true)} disabled={busy}>Undo arrival</Button>
          </DialogActions>
        )}
        {a && canWrite && isOpen && (
          <DialogActions sx={{ flexWrap: 'wrap', gap: 0.5, px: 2, py: 1.5 }}>
            {canArriveNow(a) && (
              <Button size="small" variant="contained" color="success" onClick={() => setArriveOpen(true)} disabled={busy}>
                {arrivalLabel(a)}
              </Button>
            )}
            {!a.identityHidden && (
              <Button size="small" startIcon={<Edit />} onClick={() => setEditOpen(true)} disabled={busy}>Edit</Button>
            )}
            <Button size="small" startIcon={<EventRepeat />} onClick={() => setPostponeOpen(true)} disabled={busy}>Postpone</Button>
            {started && <Button size="small" startIcon={<PersonOff />} onClick={() => setNoShowOpen(true)} disabled={busy}>No-show</Button>}
            <Box flex={1} />
            <Button size="small" color="error" startIcon={<EventBusy />} onClick={() => setCancelOpen(true)} disabled={busy}>Cancel appointment</Button>
          </DialogActions>
        )}
      </Dialog>

      {a && (
        <GalleryAppointmentDialog open={editOpen} editing={a} onClose={() => setEditOpen(false)}
          onSaved={() => { setEditOpen(false); changed(); }} />
      )}
      {a && (
        <PostponeDialog open={postponeOpen} appt={a} onClose={() => setPostponeOpen(false)}
          onDone={() => { setPostponeOpen(false); changed(); }} />
      )}
      <ReasonDialog open={cancelOpen} title="Cancel this appointment?" label="Reason" required destructive
        description="It disappears from My Day and today's list, but still counts in the cancelled figures. If the customer still wants to come, use Postpone instead."
        confirmLabel="Cancel appointment"
        onCancel={() => setCancelOpen(false)}
        onConfirm={(reason) => { setCancelOpen(false); run(() => galleryApi.cancel(id, reason), 'Appointment cancelled'); }} />
      {arriveOpen && a && (
        <GalleryArrivalDialog appt={a} onClose={() => setArriveOpen(false)} onDone={() => { setArriveOpen(false); changed(); }} />
      )}
      <ReasonDialog open={undoOpen} title="Undo this arrival?" label="Reason" required destructive
        description={`Office visit ${a?.visit?.visitNo ?? ''} is removed from reports (kept on record with your reason) and the appointment is open again.`}
        confirmLabel="Undo arrival"
        onCancel={() => setUndoOpen(false)}
        onConfirm={(reason) => { setUndoOpen(false); run(() => galleryApi.undoArrival(id, reason), 'Arrival undone'); }} />
      <ReasonDialog open={noShowOpen} title="Mark as a no-show?" label="Note"
        description="Use this when the customer did not come. If they are only late, leave it open."
        confirmLabel="Mark as no-show"
        onCancel={() => setNoShowOpen(false)}
        onConfirm={(note) => { setNoShowOpen(false); run(() => galleryApi.noShow(id, note || undefined), 'Marked as no-show'); }} />
    </>
  );
}

function fmtValue(field: string, v: unknown, names: Map<string, string>): string {
  if (v == null || v === '' || (Array.isArray(v) && !v.length)) return '—';
  if (field === 'meetingMode') return meetingModeLabel(String(v)) || String(v);
  if (field === 'purposes' && Array.isArray(v)) return v.map((k) => PURPOSES.find((p) => p.key === k)?.label ?? String(k)).join(', ');
  if (['saleId', 'closerId'].includes(field)) return names.get(String(v)) ?? 'a colleague';
  if (['coSaleIds', 'projectIds'].includes(field) && Array.isArray(v)) return v.map((x) => names.get(String(x)) ?? '…').join(', ');
  if (field === 'onlineChannel') return channelLabel(String(v));
  if (field === 'agencyId' || field === 'leadId') return 'changed';
  if (field === 'bringsCustomer') return v === 'yes' ? 'Yes' : 'No';
  if (field === 'source') return v === 'agency' ? 'Agency' : 'Direct Customer';
  if (field === 'status') return GALLERY_STATUS[String(v)]?.label ?? String(v);
  return String(v);
}

function HistoryItem({ e, names }: { e: GalleryEvent; names: Map<string, string> }) {
  const lines = e.action === 'created' ? [] : Object.entries(e.changes ?? {})
    .filter(([k]) => k !== 'status')
    .map(([k, [b, af]]) => `${FIELD_LABEL[k] ?? k}: ${fmtValue(k, b, names)} → ${fmtValue(k, af, names)}`);
  return (
    <Box sx={{ pl: 1.5, borderLeft: '2px solid', borderColor: e.action === 'cancelled' ? 'error.light' : e.action === 'postponed' ? 'warning.light' : 'divider' }}>
      <Typography variant="body2"><strong>{ACTION_LABEL[e.action] ?? e.action}</strong> by {e.by.name}</Typography>
      <Typography variant="caption" color="text.secondary" display="block">{formatDateTime(e.at)}</Typography>
      {e.reason && <Typography variant="body2" sx={{ mt: 0.25 }}>“{e.reason}”</Typography>}
      {lines.map((l) => <Typography key={l} variant="caption" display="block" color="text.secondary">{l}</Typography>)}
    </Box>
  );
}

function PostponeDialog({ open, appt, onClose, onDone }: { open: boolean; appt: GalleryAppointment; onClose: () => void; onDone: () => void }) {
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [until, setUntil] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) { setDate(appt.apptDate); setTime(bkkTime(appt.startTime)); setUntil(''); setReason(''); setError(''); } }, [open, appt]);

  const save = async () => {
    if (!date || !time) { setError('Choose the new date and time.'); return; }
    if (!reason.trim()) { setError('Give a reason for the postponement.'); return; }
    setSaving(true); setError('');
    try {
      await galleryApi.postpone(appt.id, { apptDate: date, startTime: time, endTime: until || null, reason: reason.trim() });
      toast.success('Appointment postponed');
      onDone();
    } catch (e) { setError(errMsg(e)); }
    finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle fontWeight={700}>Postpone appointment</DialogTitle>
      <DialogContent>
        <Stack spacing={2} mt={1}>
          {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
          <Typography variant="body2" color="text.secondary">
            Now: {appt.apptDate} · {bkkTime(appt.startTime)}. No new date yet? Cancel it instead and book again later.
          </Typography>
          <TextField size="small" type="date" label="New date *" value={date} onChange={(e) => setDate(e.target.value)}
            InputLabelProps={{ shrink: true }} inputProps={{ min: bkkDate() }} />
          <Stack direction="row" spacing={1.5}>
            <TextField size="small" fullWidth type="time" label="New time *" value={time} onChange={(e) => setTime(e.target.value)} InputLabelProps={{ shrink: true }} inputProps={{ step: 300 }} />
            <TextField size="small" fullWidth type="time" label="Until" value={until} onChange={(e) => setUntil(e.target.value)} InputLabelProps={{ shrink: true }} inputProps={{ step: 300 }} helperText="Blank = same length" />
          </Stack>
          <TextField size="small" multiline minRows={3} label="Reason *" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose}>Back</Button>
        <Button variant="contained" onClick={save} disabled={saving}>{saving ? <CircularProgress size={20} /> : 'Postpone'}</Button>
      </DialogActions>
    </Dialog>
  );
}
