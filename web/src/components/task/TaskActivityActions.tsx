import { useCallback, useEffect, useState } from 'react';
import {
  Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography,
} from '@mui/material';
import EventRepeatRoundedIcon from '@mui/icons-material/EventRepeatRounded';
import FlagRoundedIcon from '@mui/icons-material/FlagRounded';
import ReplayRoundedIcon from '@mui/icons-material/ReplayRounded';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import { api, errMsg } from '../../api/client';
import { formatDate } from '../../utils/format';
import { toast } from '../toast';
import { TaskQuickControls, type HubTask } from './TaskHubPanels';

/**
 * What can be done with a task from the Activity panel (owner, 2026-12-15, item 48): mark it not done
 * or a follow-up, move its day, edit it, and send it to the seller again. Each button is a call the
 * task already takes, and is offered only where the server says this person may:
 *
 *   Not done      PATCH /tasks/:id {status: 'pending'}      'pending' is one of the task's next statuses
 *   Follow-up     PATCH /tasks/:id {priority: 'follow_up'}  may edit it; the Tasks page's "Follow up"
 *   Reschedule    PATCH /tasks/:id {dueDate, dueTime}       may edit it; the server tells the people on it
 *   Edit, Done    TaskQuickControls                         the task page's own block, its own rules
 *   Send again    POST /management/tasks/:id/remind         the task page's reminder: written into the
 *                                                           task's chat and rung once to each person on it
 *
 * The task is read from GET /management/tasks/:id, the task page's own answer, so somebody that page
 * refuses gets no buttons here. Send again is pressed once per opening: a second press would ring the
 * same people for the same thing.
 */
const CLOSED = ['done', 'cancelled'];
const big = { fontWeight: 700, textTransform: 'none' as const };

export default function TaskActivityActions({ taskId, onChanged }: { taskId: string; onChanged?: () => void }) {
  const [t, setT] = useState<HubTask | null>(null);
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState(false);
  const [day, setDay] = useState('');
  const [time, setTime] = useState('');
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState('');
  const [sent, setSent] = useState(false);

  const load = useCallback(() => {
    // refused or gone: no buttons, the panel above still shows what it read
    api.get<HubTask>(`/management/tasks/${taskId}`).then((r) => setT(r.data)).catch(() => setT(null));
  }, [taskId]);
  useEffect(() => { setSent(false); load(); }, [load]);

  if (!t) return null;
  const changed = () => { load(); onChanged?.(); };
  const patch = async (body: Record<string, unknown>, done: string) => {
    setBusy(true);
    try { await api.patch(`/tasks/${t.id}`, body); toast.success(done); setMoving(false); changed(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const send = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ notified?: number }>(`/management/tasks/${t.id}/remind`, { note: note.trim() || undefined });
      const n = r.data?.notified ?? 0;
      toast.success(n ? `Sent again to ${n} ${n === 1 ? 'person' : 'people'}.` : 'Written on the task. Nobody else is on it to tell.');
      // nothing the panel shows has changed, so it is not read again (which would also forget `sent`)
      setSent(true); setSending(false); setNote('');
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  const notDone = !!t.canEdit && (t.nextStatuses ?? []).includes('pending');
  const followUp = t.priority === 'follow_up';
  const open = !CLOSED.includes(t.status);
  // "Not done" is its own button here: the block below keeps the other moves (Done, Cancel, ...)
  const rest: HubTask = { ...t, nextStatuses: (t.nextStatuses ?? []).filter((s) => s !== 'pending') };

  return (
    <Box sx={{ mt: 2 }}>
      <Typography variant="subtitle2" fontWeight={700}>Actions</Typography>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mt: 0.75, mb: 1.5 }}>
        {notDone && (
          <Button size="small" variant="outlined" startIcon={<ReplayRoundedIcon />} disabled={busy} sx={big}
            onClick={() => void patch({ status: 'pending' }, 'Marked as not done.')}>Not done</Button>
        )}
        {t.canEdit && !followUp && (
          <Button size="small" variant="outlined" color="secondary" startIcon={<FlagRoundedIcon />} disabled={busy} sx={big}
            onClick={() => void patch({ priority: 'follow_up' }, 'Marked as a follow-up.')}>Follow-up</Button>
        )}
        {followUp && <Chip size="small" color="secondary" icon={<FlagRoundedIcon />} label="Follow-up" />}
        {t.canEdit && (
          <Button size="small" variant="outlined" startIcon={<EventRepeatRoundedIcon />} disabled={busy} sx={big}
            onClick={() => { setDay(t.dueDateRaw ?? ''); setTime(t.dueTime ?? ''); setMoving(true); }}>Reschedule</Button>
        )}
        {open && (
          <Button size="small" variant="outlined" color="info" startIcon={<SendRoundedIcon />} disabled={busy || sent} sx={big}
            onClick={() => setSending(true)}>{sent ? 'Sent again' : 'Send to the seller again'}</Button>
        )}
      </Stack>
      <TaskQuickControls t={rest} onChanged={changed} />

      <Dialog open={moving} onClose={() => !busy && setMoving(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Reschedule</DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {t.title}{t.dueDateRaw ? ` · now ${formatDate(t.dueDateRaw)}${t.dueTime ? ` ${t.dueTime}` : ''}` : ' · no day yet'}
          </Typography>
          <Stack direction="row" spacing={1.5}>
            <TextField label="New day" type="date" required value={day} onChange={(e) => setDay(e.target.value)} InputLabelProps={{ shrink: true }} fullWidth />
            <TextField label="Time" type="time" value={time} onChange={(e) => setTime(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ minWidth: 130 }} />
          </Stack>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>Everybody on the task is told the new day.</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMoving(false)} disabled={busy}>Cancel</Button>
          <Button variant="contained" disabled={busy || !day} onClick={() => void patch({ dueDate: day, dueTime: time || null }, 'Rescheduled.')}>Move it</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={sending} onClose={() => !busy && setSending(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Send to the seller again?</DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {t.title} - the people on it get one notification, and it is written in the task's chat.
          </Typography>
          <TextField label="Message (optional)" placeholder="Please update this task." value={note} onChange={(e) => setNote(e.target.value)} fullWidth multiline minRows={2} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSending(false)} disabled={busy}>Cancel</Button>
          <Button variant="contained" disabled={busy} onClick={() => void send()}>Send</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
