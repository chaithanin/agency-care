import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Avatar, AvatarGroup, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Link, MenuItem, Paper, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import PhoneRoundedIcon from '@mui/icons-material/PhoneRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import { Link as RouterLink } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import { useStaffPhotos } from '../../hooks/useStaffPhotos';
import { staffPhotoFor } from '../../utils/staffPhotos';
import { formatDateTime } from '../../utils/format';
import { toast } from '../toast';
import { TaskVisibilityField, type TaskVisibility } from './TaskVisibility';

/**
 * The task as one place (owner, 2026-12-05): the faces of the people on it, big; who still owes an
 * answer and how many times it was chased; the customer it is about; its details and status,
 * editable by whoever may; and everything that happened to it, with date and time.
 *
 * Every rule here is the server's: what may be edited and to which status (task-edit.rules.ts, the
 * same as the Tasks page), who owes an answer (task-conversation.rules.ts). This only shows it.
 */

export interface HubPerson { id: string; name: string | null; userId?: string | null }
export interface HubCustomer {
  kind: 'customer' | 'agency' | 'name'; id?: string; name: string; phone?: string | null; email?: string | null;
  status?: string | null; reportStatus?: string | null; source?: string | null; nationality?: string | null;
  code?: string | null; contactName?: string | null; lineId?: string | null; path?: string;
}
export interface HubTask {
  id: string; title: string; status: string; priority: string; description?: string | null;
  customerName?: string | null; dueDateRaw?: string | null; dueTime?: string | null;
  assignees?: HubPerson[]; assignedBy?: string | null; createdById?: string | null;
  followUps?: number; commentCount?: number; lastReminderAt?: string | null;
  waitingFor?: { userId: string; name: string | null; since: string }[];
  customer?: HubCustomer | null; canEdit?: boolean; nextStatuses?: string[];
  /** Who can see it, and whether this person may change that (only whoever made the task). */
  visibility?: string; canSetVisibility?: boolean;
}

const initials = (name?: string | null) =>
  (name ?? '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';

const STATUS_WORDS: Record<string, string> = {
  pending: 'Assigned', in_progress: 'Working on it', waiting: 'Waiting', done: 'Done', cancelled: 'Cancelled',
};
const STATUS_COLOR: Record<string, 'primary' | 'success' | 'warning' | 'error' | 'inherit'> = {
  in_progress: 'primary', done: 'success', waiting: 'warning', cancelled: 'error', pending: 'inherit',
};

/** The people on the task, big enough to recognise, and where the conversation stands. */
export function TaskPeopleBanner({ t }: { t: HubTask }) {
  const photos = useStaffPhotos();
  const people = t.assignees ?? [];
  const waiting = t.waitingFor ?? [];
  return (
    <Paper sx={{ p: 2.5, borderRadius: 2, mb: 3 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={3} alignItems={{ xs: 'flex-start', sm: 'center' }} flexWrap="wrap" useFlexGap>
        {people.map((p, i) => (
          <Stack key={p.id} alignItems="center" spacing={0.75} sx={{ minWidth: 110 }}>
            <Avatar src={staffPhotoFor(photos, { employeeId: p.id, userId: p.userId, name: p.name })}
              alt={p.name ?? ''} sx={{ width: 96, height: 96, fontSize: 32, border: '3px solid', borderColor: i === 0 ? 'primary.main' : 'divider' }}>
              {initials(p.name)}
            </Avatar>
            <Typography fontWeight={800} textAlign="center">{p.name ?? '—'}</Typography>
            <Typography variant="caption" color="text.secondary">{i === 0 ? 'Responsible' : 'Together with'}</Typography>
          </Stack>
        ))}
        {t.assignedBy && (
          <Stack alignItems="center" spacing={0.75} sx={{ minWidth: 110 }}>
            <Avatar src={staffPhotoFor(photos, { userId: t.createdById, name: t.assignedBy })}
              alt={t.assignedBy} sx={{ width: 64, height: 64, fontSize: 22 }}>
              {initials(t.assignedBy)}
            </Avatar>
            <Typography fontWeight={700} textAlign="center">{t.assignedBy}</Typography>
            <Typography variant="caption" color="text.secondary">Gave the task</Typography>
          </Stack>
        )}
        <Box sx={{ flex: 1 }} />
        <Stack spacing={1} sx={{ minWidth: 220 }}>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Chip color={(t.followUps ?? 0) > 0 ? 'warning' : 'default'}
              label={`Followed up ${t.followUps ?? 0} time${t.followUps === 1 ? '' : 's'}`} />
            <Chip variant="outlined" label={`${t.commentCount ?? 0} message${t.commentCount === 1 ? '' : 's'}`} />
          </Stack>
          {t.lastReminderAt && (
            <Typography variant="caption" color="text.secondary">Last reminder {formatDateTime(t.lastReminderAt)}</Typography>
          )}
          {waiting.length > 0 ? (
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="body2" fontWeight={700} color="error.main">Waiting for an answer from</Typography>
              <AvatarGroup max={5} sx={{ '& .MuiAvatar-root': { width: 30, height: 30, fontSize: 12 } }}>
                {waiting.map((w) => (
                  <Tooltip key={w.userId} title={`${w.name ?? 'Someone'} — since ${formatDateTime(w.since)}`}>
                    <Avatar src={staffPhotoFor(photos, { userId: w.userId, name: w.name })}>{initials(w.name)}</Avatar>
                  </Tooltip>
                ))}
              </AvatarGroup>
            </Stack>
          ) : (
            (t.commentCount ?? 0) > 0 && <Typography variant="body2" color="success.main" fontWeight={700}>Nobody is waiting for an answer</Typography>
          )}
        </Stack>
      </Stack>
    </Paper>
  );
}

/** Who the task is about, with what is needed to call them. */
export function TaskCustomerPanel({ c }: { c: HubCustomer | null | undefined }) {
  if (!c) return null;
  const facts: [string, string | null | undefined][] = c.kind === 'agency'
    ? [['Code', c.code], ['Contact', c.contactName], ['LINE', c.lineId], ['Email', c.email]]
    : [['Status', c.reportStatus?.replace(/_/g, ' ') ?? c.status], ['Source', c.source], ['Nationality', c.nationality], ['Email', c.email]];
  return (
    <Paper sx={{ p: 2.5, borderRadius: 2, mb: 3 }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
        <Typography fontWeight={800} fontSize={18}>{c.kind === 'agency' ? 'Agency' : 'Customer'}</Typography>
        {c.path
          ? <Link component={RouterLink} to={c.path} fontWeight={800} fontSize={18}>{c.name}</Link>
          : <Typography fontWeight={800} fontSize={18}>{c.name}</Typography>}
      </Stack>
      <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap alignItems="center">
        {c.phone && (
          <Button size="small" variant="outlined" startIcon={<PhoneRoundedIcon />} href={`tel:${c.phone}`}>{c.phone}</Button>
        )}
        {facts.filter(([, v]) => v).map(([k, v]) => (
          <Typography key={k} variant="body2"><Box component="span" color="text.secondary">{k}: </Box><b>{v}</b></Typography>
        ))}
        {c.kind === 'name' && <Typography variant="body2" color="text.secondary">Not linked to a customer record</Typography>}
      </Stack>
    </Paper>
  );
}

/**
 * Change the task's details and move its status. The statuses offered are the ones the server
 * says this task may go to; a task run on its Management page (start, submit, approve) gets none
 * here and keeps its own buttons.
 */
export function TaskQuickControls({ t, onChanged }: { t: HubTask; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [form, setForm] = useState({ title: '', description: '', dueDate: '', dueTime: '', priority: 'medium', customerName: '', visibility: 'managers' as TaskVisibility });
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');
  // Done asks for an optional completion note (kept in the history), so it is one click + Enter
  const [doneOpen, setDoneOpen] = useState(false);
  const [doneNote, setDoneNote] = useState('');
  const next = t.nextStatuses ?? [];

  const edit = () => {
    setErr('');
    setForm({
      title: t.title ?? '', description: t.description ?? '', dueDate: t.dueDateRaw ?? '', dueTime: t.dueTime ?? '',
      priority: t.priority ?? 'medium', customerName: t.customerName ?? '', visibility: t.visibility === 'private' ? 'private' : 'managers',
    });
    setOpen(true);
  };
  const save = async () => {
    setBusy(true); setErr('');
    try {
      await api.patch(`/tasks/${t.id}`, {
        title: form.title.trim(), description: form.description, priority: form.priority,
        customerName: form.customerName, ...(form.dueDate ? { dueDate: form.dueDate } : {}),
        dueTime: form.dueTime || null, ...(t.canSetVisibility ? { visibility: form.visibility } : {}),
      });
      toast.success('Task updated');
      setOpen(false); onChanged();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const move = async (status: string, why?: string) => {
    setBusy(true);
    try {
      await api.patch(`/tasks/${t.id}`, { status, ...(why ? { reason: why } : {}) });
      toast.success(`Status: ${STATUS_WORDS[status] ?? status}`);
      setCancelOpen(false); setDoneOpen(false); setDoneNote(''); onChanged();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  if (!t.canEdit) return null;
  return (
    <Paper sx={{ p: 2.5, borderRadius: 2, mb: 3 }}>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Button variant="outlined" startIcon={<EditRoundedIcon />} onClick={edit} sx={{ fontWeight: 800 }}>Edit details</Button>
        {next.length > 0 && <Typography sx={{ ml: 1 }} color="text.secondary" fontWeight={700}>Move to:</Typography>}
        {next.map((s) => (
          <Button key={s} variant={s === 'done' ? 'contained' : 'outlined'} color={STATUS_COLOR[s] ?? 'inherit'} disabled={busy}
            onClick={() => (s === 'cancelled' ? (setReason(''), setCancelOpen(true)) : s === 'done' ? (setDoneNote(''), setDoneOpen(true)) : move(s))} sx={{ fontWeight: 800 }}>
            {s === 'done' ? 'Complete / Done' : STATUS_WORDS[s] ?? s}
          </Button>
        ))}
      </Stack>

      <Dialog open={doneOpen} onClose={() => !busy && setDoneOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Complete this task?</DialogTitle>
        <DialogContent dividers>
          <TextField autoFocus fullWidth multiline minRows={2} label="Completion note (optional)" value={doneNote}
            onChange={(e) => setDoneNote(e.target.value)} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDoneOpen(false)} disabled={busy}>Back</Button>
          <Button color="success" variant="contained" disabled={busy} onClick={() => move('done', doneNote.trim() || undefined)}>Mark as done</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={open} onClose={() => !busy && setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Edit the task</DialogTitle>
        <DialogContent dividers>
          {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
          <Stack spacing={2}>
            <TextField label="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} fullWidth required />
            <TextField label="Details" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} fullWidth multiline minRows={3} />
            <Stack direction="row" spacing={2}>
              <TextField label="Due date" type="date" InputLabelProps={{ shrink: true }} value={form.dueDate}
                onChange={(e) => setForm({ ...form, dueDate: e.target.value })} fullWidth />
              <TextField label="Time" type="time" InputLabelProps={{ shrink: true }} value={form.dueTime}
                onChange={(e) => setForm({ ...form, dueTime: e.target.value })} sx={{ minWidth: 130 }} />
              <TextField select label="Priority" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} fullWidth>
                {[['urgent', 'Urgent'], ['high', 'High'], ['medium', 'Regular'], ['follow_up', 'Follow up'], ['low', 'Low']].map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
              </TextField>
            </Stack>
            <TextField label="Customer" value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} fullWidth />
            {t.canSetVisibility && <TaskVisibilityField value={form.visibility} onChange={(visibility) => setForm({ ...form, visibility })} />}
            <Typography variant="caption" color="text.secondary">Moving the due date tells everybody on the task. Every change is kept in the history below.</Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={busy || !form.title.trim()}>Save</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={cancelOpen} onClose={() => !busy && setCancelOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Why can it not be done?</DialogTitle>
        <DialogContent dividers>
          <TextField autoFocus fullWidth multiline minRows={2} label="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCancelOpen(false)} disabled={busy}>Back</Button>
          <Button color="error" variant="contained" disabled={busy || !reason.trim()} onClick={() => move('cancelled', reason.trim())}>Cancel the task</Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
}

interface HistoryRow { id: string; at: string; userId: string | null; who: string | null; what: string }

/** Everything that happened to the task, newest first, with the face, the date and the time. */
export function TaskHistory({ taskId, reloadKey }: { taskId: string; reloadKey?: unknown }) {
  const photos = useStaffPhotos();
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    setErr('');
    api.get<HistoryRow[]>(`/management/tasks/${taskId}/history`)
      .then((r) => setRows(Array.isArray(r.data) ? r.data : []))
      .catch((e) => { setRows([]); setErr(errMsg(e)); });
  }, [taskId]);
  useEffect(() => { load(); }, [load, reloadKey]);
  const list = [...(rows ?? [])].reverse();
  return (
    <Paper sx={{ p: 2.5, borderRadius: 2, mt: 3 }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
        <HistoryRoundedIcon color="action" />
        <Typography fontWeight={800} fontSize={18}>History</Typography>
        {rows ? <Chip size="small" label={rows.length} /> : <CircularProgress size={14} />}
      </Stack>
      {err && <Alert severity="error" sx={{ mb: 1 }}>Couldn't load the history. {err}</Alert>}
      {rows && rows.length === 0 && !err && <Typography variant="body2" color="text.secondary">Nothing recorded yet.</Typography>}
      <Stack spacing={1.25} sx={{ maxHeight: 420, overflowY: 'auto' }}>
        {list.map((r) => (
          <Stack key={r.id} direction="row" spacing={1.25} alignItems="flex-start">
            <Avatar src={staffPhotoFor(photos, { userId: r.userId, name: r.who })} sx={{ width: 32, height: 32, fontSize: 12 }}>{initials(r.who)}</Avatar>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="body2"><b>{r.who ?? 'System'}</b> — {r.what}</Typography>
              <Typography variant="caption" color="text.secondary">{formatDateTime(r.at)}</Typography>
            </Box>
          </Stack>
        ))}
      </Stack>
    </Paper>
  );
}
