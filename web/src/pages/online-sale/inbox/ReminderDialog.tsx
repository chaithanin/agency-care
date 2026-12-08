import { useState } from 'react';
import { Alert, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { api, errMsg } from '../../../api/client';
import { toast } from '../../../components/toast';
import { RINGS, reminderChoices, ringsAt, type ChatMessage } from '../../../utils/inbox';
import { businessToday, shiftYmd } from '../../../utils/today';

/** "Remind me": a task for yourself at that time, which rings then and is on your calendar. */
export default function ReminderDialog({ chatId, name, message, onClose, onSaved }: {
  chatId: string; name: string; message: ChatMessage | null; onClose: () => void; onSaved: () => void;
}) {
  const [date, setDate] = useState(shiftYmd(businessToday(), 1));
  const [time, setTime] = useState('09:00');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    setSaving(true); setError('');
    try {
      await api.post(`/online-sale/inbox/conversations/${chatId}/reminders`, { messageId: message?.id, date, time });
      toast.success('Reminder set. It is in your tasks and calendar');
      onSaved();
      onClose();
    } catch (e) { setError(errMsg(e)); setSaving(false); }
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Remind me about {name}</DialogTitle>
      <DialogContent>
        <Stack gap={2} pt={0.5}>
          {error && <Alert severity="error">{error}</Alert>}
          {message?.text && <Typography variant="body2" color="text.secondary" sx={{ display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' }}>“{message.text}”</Typography>}
          <Stack direction="row" gap={0.75} flexWrap="wrap" role="group" aria-label="Quick choices">
            {reminderChoices().map((c) => (
              <Chip key={c.label} clickable label={c.label} variant={c.date === date && c.time === time ? 'filled' : 'outlined'} color={c.date === date && c.time === time ? 'primary' : 'default'}
                onClick={() => { setDate(c.date); setTime(c.time); }} />
            ))}
          </Stack>
          <Stack direction="row" gap={1.5}>
            <TextField type="date" label="Day" value={date} onChange={(e) => setDate(e.target.value)} fullWidth InputLabelProps={{ shrink: true }} inputProps={{ min: businessToday() }} />
            <TextField type="time" label="Time in Thailand" value={time} onChange={(e) => setTime(e.target.value)} fullWidth InputLabelProps={{ shrink: true }} inputProps={{ min: RINGS.from, max: RINGS.to }}
              error={!!time && !ringsAt(time)} helperText={`From ${RINGS.from} to ${RINGS.to}`} />
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving || !date || !time || !ringsAt(time)}>{saving ? 'Saving…' : 'Set reminder'}</Button>
      </DialogActions>
    </Dialog>
  );
}
