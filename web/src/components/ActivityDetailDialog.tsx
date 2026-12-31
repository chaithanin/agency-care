import { useEffect, useState } from 'react';
import {
  Drawer, Box, Typography, Chip, Stack, Divider, IconButton, CircularProgress, Paper, Button, TextField,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import PlaceIcon from '@mui/icons-material/Place';
import EventIcon from '@mui/icons-material/Event';
import LoginIcon from '@mui/icons-material/Login';
import LogoutIcon from '@mui/icons-material/Logout';
import { Link as RouterLink } from 'react-router-dom';
import { api, errMsg } from '../api/client';
import { statusColor, statusLabel } from '../utils/status';
import { formatDateTime } from '../utils/format';
import LoadError from './LoadError';
import PersonChip from './PersonChip';
import { useStaffPhotos } from '../hooks/useStaffPhotos';
import TaskActivityActions from './task/TaskActivityActions';
import { CompletionReportView } from './task/CompleteTaskDialog';
import { ChannelChip } from './ActivityChannel';
import { channelOfPlan } from '../utils/activityChannel';

// "pending" on an activity means the plan hasn't been made yet — keep that wording.
const activityStatusLabel = (s: string) => (s === 'pending' ? 'Pending Plan' : s === 'pending_checkin' ? 'Pending Check-in' : statusLabel(s));

/**
 * The Activity panel the Sale Plan opens: a visit plan (`vp-`), an appointment (`ap-`) or a task.
 * A task can be acted on here (owner, 2026-12-15, item 48: not done, follow-up, reschedule, edit, send
 * to the seller again - task/TaskActivityActions.tsx). A plan and an appointment open on their own
 * screen, where their status, their day and their report are changed.
 * `onChanged`: after something was changed here, for the list behind the panel.
 */
export default function ActivityDetailDialog({ activityId, onClose, onChanged }: { activityId: string | null; onClose: () => void; onChanged?: () => void }) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [kind, setKind] = useState<'visit' | 'task' | 'appointment' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const photos = useStaffPhotos();

  useEffect(() => {
    if (!activityId) { setData(null); return; }
    const [prefix, ...rest] = activityId.split('-');
    const realId = rest.join('-');
    setLoading(true); setData(null); setError(null);
    const req = prefix === 'vp' ? { url: `/visits/plans/${realId}`, k: 'visit' as const }
      : prefix === 'ap' ? { url: `/appointments/${realId}`, k: 'appointment' as const }
      : { url: `/tasks/${realId}`, k: 'task' as const };
    setKind(req.k);
    api.get(req.url).then((r) => setData(r.data)).catch((e) => setError(errMsg(e))).finally(() => setLoading(false));
  }, [activityId, reload]);

  const open = !!activityId;
  const recordId = activityId ? activityId.split('-').slice(1).join('-') : '';
  // where a plan or an appointment is changed: its own screen (the visit page; the appointment dialog)
  const ownScreen = kind === 'visit' ? { to: `/visits/${recordId}`, label: 'Open the activity' }
    : kind === 'appointment' ? { to: `/appointments?appointment=${encodeURIComponent(recordId)}`, label: 'Open the appointment' } : null;
  // A visit plan carries `employee`, a task carries `assignedTo`; both relations are Employee, so
  // one lookup serves either. An appointment may carry neither, and then the chip shows initials.
  const staff = data?.employee ?? data?.assignedTo ?? null;
  const staffPhoto = staff?.id ? photos.byEmployee[staff.id] : undefined;
  const agency = data?.agency ?? {};
  const checkin = data?.checkin ?? {};
  const status = data?.status ?? '';
  // how it was done (owner, 2026-12-15, #29): a task's own, a plan's from its kind, an appointment is a meeting
  const channel = kind === 'task' ? data?.channel : kind === 'visit' ? channelOfPlan(data) : kind === 'appointment' ? 'meet' : null;

  return (
    <Drawer anchor="right" open={open} onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: 380 } } }}>
      <Box sx={{ p: 2 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
          <Typography variant="h6" fontWeight={800}>{data?.actionType || data?.title || 'Activity'}</Typography>
          <IconButton size="small" aria-label="Close" onClick={onClose}><CloseIcon /></IconButton>
        </Stack>
        {loading ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : error ? (
          <LoadError compact what="activity details" error={error} onRetry={() => setReload((n) => n + 1)} />
        ) : data && (
          <>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}>
              <Typography variant="body2" color="text.secondary">{agency.name ?? data.agencyName ?? ''}</Typography>
              {agency.code && <Typography variant="caption" color="primary">{agency.code}</Typography>}
            </Stack>
            <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap" sx={{ mt: 1 }}>
              {status && <Chip size="small" color={statusColor(status)} label={activityStatusLabel(status)} />}
              <ChannelChip channel={channel} showNone />
            </Stack>
            {ownScreen && (
              <Box sx={{ mt: 1.5 }}>
                <Button size="small" variant="outlined" component={RouterLink} to={ownScreen.to} endIcon={<OpenInNewIcon fontSize="small" />} sx={{ textTransform: 'none', fontWeight: 700 }}>
                  {ownScreen.label}
                </Button>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>Change its status, its day or its report there.</Typography>
              </Box>
            )}
            {kind === 'task' && recordId && (
              <TaskActivityActions taskId={recordId} onChanged={() => { setReload((n) => n + 1); onChanged?.(); }} />
            )}

            {/* Staff */}
            {staff?.name && (
              <Box sx={{ mt: 2 }}>
                <PersonChip name={staff.name} sub={data.employee?.position ?? 'Staff'}
                  photoUrl={staffPhoto} size={36} bold />
              </Box>
            )}

            {/* Description */}
            {(data.note || data.description) && (
              <Box sx={{ mt: 2 }}>
                <Typography variant="subtitle2" fontWeight={700}>Description</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-wrap' }}>{data.note ?? data.description}</Typography>
              </Box>
            )}
            {checkin.contactName && <Typography variant="body2" sx={{ mt: 1 }}>👤 {checkin.contactName}</Typography>}
            {/* a task marked done: its report (owner, 2026-12-24; one text since 2026-12-29) */}
            {kind === 'task' && <CompletionReportView report={data.report} sx={{ mt: 2 }} />}

            {/* Activity Summary timeline */}
            {kind === 'visit' && (
              <Paper variant="outlined" sx={{ mt: 2, p: 1.5, bgcolor: 'action.hover' }}>
                <Typography variant="subtitle2" fontWeight={700} gutterBottom>Activity Summary</Typography>
                <Stack spacing={1}>
                  <Stack direction="row" spacing={1} alignItems="center"><EventIcon fontSize="small" color="primary" /><Box><Typography variant="caption" fontWeight={600}>Appointment</Typography><Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{formatDateTime(data.planDate)}</Typography></Box></Stack>
                  <Stack direction="row" spacing={1} alignItems="center"><LoginIcon fontSize="small" color={checkin.checkInAt ? 'success' : 'disabled'} /><Box><Typography variant="caption" fontWeight={600}>Check-in</Typography><Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{formatDateTime(checkin.checkInAt)}</Typography></Box></Stack>
                  <Stack direction="row" spacing={1} alignItems="center"><LogoutIcon fontSize="small" color={checkin.checkOutAt ? 'success' : 'disabled'} /><Box><Typography variant="caption" fontWeight={600}>Check-out</Typography><Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{formatDateTime(checkin.checkOutAt)}</Typography></Box></Stack>
                </Stack>
                {agency.name && <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 1 }}><PlaceIcon fontSize="small" color="error" /><Typography variant="caption">{agency.name}</Typography></Stack>}
              </Paper>
            )}

            {/* Related Information */}
            <Box sx={{ mt: 2 }}>
              <Typography variant="subtitle2" fontWeight={700}>Related Information</Typography>
              <Stack spacing={1} sx={{ mt: 0.5 }}>
                <Paper variant="outlined" sx={{ p: 1.5, textAlign: 'center', color: 'text.secondary', cursor: 'pointer' }}>+ Link Deal</Paper>
                <Paper variant="outlined" sx={{ p: 1.5, textAlign: 'center', color: 'text.secondary', cursor: 'pointer' }}>+ Link Conversation</Paper>
              </Stack>
            </Box>

            {/* Attachment */}
            <Box sx={{ mt: 2 }}>
              <Typography variant="subtitle2" fontWeight={700}>Attachment</Typography>
              {(checkin.photos ?? []).length > 0 ? (
                <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                  {checkin.photos.map((p: any) => <a key={p.id} href={p.url} target="_blank" rel="noreferrer"><img src={p.url} alt="" style={{ width: 60, height: 60, objectFit: 'cover', borderRadius: 6 }} /></a>)}
                </Stack>
              ) : <Paper variant="outlined" sx={{ p: 2, textAlign: 'center', color: 'text.disabled', mt: 0.5 }}>No attachments</Paper>}
            </Box>

            {/* Timeline / comment */}
            <Box sx={{ mt: 2 }}>
              <Typography variant="subtitle2" fontWeight={700} color="warning.main">Timeline</Typography>
              <TextField size="small" fullWidth placeholder="Write a comment..." sx={{ mt: 1 }} disabled />
              <Stack direction="row" justifyContent="flex-end" sx={{ mt: 1 }}><Button size="small" variant="contained" disabled>Comment</Button></Stack>
              <Divider sx={{ my: 1 }} />
              <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                <PersonChip name={staff?.name ?? 'Staff'} photoUrl={staffPhoto} size={28} dense />
                <Box><Typography variant="caption" fontWeight={700}>{staff?.name ?? 'Staff'}</Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>Created a new plan</Typography>
                  <Typography variant="body2">{data.note ?? data.description ?? ''}</Typography></Box>
              </Stack>
            </Box>
          </>
        )}
      </Box>
    </Drawer>
  );
}
