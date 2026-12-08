import { Box, MenuItem, Stack, TextField, Typography } from '@mui/material';
import type { FollowUpFormState } from '../hooks/useFollowUpForm';
import { NEXT_ACTIONS } from '../utils/nextActions';
import { tomorrow } from '../utils/followUp';

/**
 * The end of every report (owner, 2026-12-08: "the seller must choose a follow-up date next day, otherwise it
 * will not let them complete the report"): what is next, on which day and at what time. Saving the report
 * makes the next activity and its task, and the phone rings at that time.
 */
export default function FollowUpFields({ form, disabled }: { form: FollowUpFormState; disabled?: boolean }) {
  const { value, change, required, saved } = form;
  // its report is written: what comes after it is set there
  const done = saved?.state === 'done';
  const off = disabled || done;
  return (
    <Box sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 2, border: 1, borderColor: form.missing.length ? 'error.main' : 'divider' }}>
      <Typography variant="subtitle1" component="h3" fontWeight={800}>Follow-up{required ? ' *' : ' (optional)'}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        {done
          ? 'This follow-up is done. The next one is set on its own report.'
          : 'It becomes the next activity and a task, and the phone rings at this time (between 08:00 and 20:00).'}
      </Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
        <TextField select fullWidth label="Next step" required={required} disabled={off} value={value.type} onChange={(e) => change({ type: e.target.value })}>
          {NEXT_ACTIONS.map((n) => <MenuItem key={n.key} value={n.key}>{n.label}</MenuItem>)}
        </TextField>
        <Stack direction="row" spacing={1.5} useFlexGap flexWrap={{ xs: 'wrap', sm: 'nowrap' }} sx={{ flexShrink: 0 }}>
          <TextField type="date" label="Date" required={required} disabled={off} value={value.date} onChange={(e) => change({ date: e.target.value })}
            InputLabelProps={{ shrink: true }} inputProps={{ min: tomorrow() }} sx={{ flex: 1, minWidth: 150 }} />
          <TextField type="time" label="Time" required={required} disabled={off} value={value.time} onChange={(e) => change({ time: e.target.value })}
            InputLabelProps={{ shrink: true }} sx={{ flex: 1, minWidth: 118 }} />
        </Stack>
      </Stack>
    </Box>
  );
}

/** Under a Save button that is switched off: what it waits for. */
export function StillMissing({ items }: { items: string[] }) {
  if (!items.length) return null;
  return <Typography variant="body2" color="error.main" role="status">Still missing: {items.join(', ')}</Typography>;
}
