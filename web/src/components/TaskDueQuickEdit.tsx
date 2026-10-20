import { useState } from 'react';
import { Button, Stack, TextField, Typography } from '@mui/material';
import EventRepeatRoundedIcon from '@mui/icons-material/EventRepeatRounded';
import { api, errMsg } from '../api/client';
import { toast } from './toast';

/**
 * Move a task's due date from the notification about it (#36).
 *
 * The ask was to act on a reminder without leaving it. It appears ONLY on a notification that
 * refers to exactly one task — `refType: 'task'` with a `refId`. A digest ("7 overdue tasks") and
 * the agency-agreement reminder, which is typed `task_due` but is not a task at all, both carry no
 * reference and therefore get no control. That is the right outcome rather than a gap: there is no
 * single task for "7 overdue tasks" to reschedule.
 *
 * Notifications sent before this existed have no reference either, so they keep the old behaviour.
 * Nothing was backfilled — a guess would attach the wrong task to someone's reminder.
 *
 * Permission is the server's: PATCH /tasks/:id already refuses a task that is not yours when your
 * active role is sales. The refusal is shown as it arrives rather than the control being hidden on a
 * rule the browser would have to duplicate and could get wrong.
 */
export default function TaskDueQuickEdit({ taskId, onDone }: {
  taskId: string;
  /** Called after a successful save, so the list can refresh. */
  onDone?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState('');

  const save = async () => {
    if (!date || busy) return;
    setBusy(true); setErr('');
    try {
      await api.patch(`/tasks/${taskId}`, { dueDate: date });
      setSaved(date);
      setOpen(false);
      toast.success('Due date moved');
      onDone?.();
    } catch (e) {
      // Shown in place: the person is standing in their notifications, not on the task page, and a
      // toast that disappears would leave them unsure whether it saved.
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  if (saved && !open) {
    return (
      <Typography variant="caption" color="success.main" sx={{ display: 'block', mt: 0.5 }}>
        Due {saved}
      </Typography>
    );
  }

  if (!open) {
    return (
      <Button size="small" startIcon={<EventRepeatRoundedIcon />} sx={{ mt: 0.5 }}
        onClick={(e) => { e.stopPropagation(); setOpen(true); }}>
        Change due date
      </Button>
    );
  }

  return (
    // The row itself navigates on click, so every control here stops the click from reaching it.
    <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ mt: 0.75 }} flexWrap="wrap" useFlexGap
      onClick={(e) => e.stopPropagation()}>
      <TextField size="small" type="date" label="New due date" InputLabelProps={{ shrink: true }}
        value={date} onChange={(e) => setDate(e.target.value)} sx={{ minWidth: 170 }}
        error={!!err} helperText={err || undefined} />
      <Button size="small" variant="contained" disabled={!date || busy} onClick={save}>Save</Button>
      <Button size="small" disabled={busy} onClick={() => { setOpen(false); setErr(''); }}>Cancel</Button>
    </Stack>
  );
}
