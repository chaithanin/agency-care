import { IconButton, Stack, TextField, Tooltip, Typography } from '@mui/material';
import ClearRoundedIcon from '@mui/icons-material/ClearRounded';
import type { FromTo } from '../utils/recordHistory';

/**
 * A From and a To day beside a search box, empty until somebody chooses (owner, 2026-12-15: "search
 * from this date to this date"). `DateRangeFilter` is for a page's period, which always has one;
 * this narrows a list that is already there. `utils/recordHistory.readDates` says what they mean.
 */
export default function FromToDates({ value, onChange, backwards = false, what }: {
  value: FromTo; onChange: (v: FromTo) => void;
  /** From is after To: said here, beside the boxes. */
  backwards?: boolean;
  /** Which date it is, when that is not obvious: "Last contact". */
  what?: string;
}) {
  const box = (key: 'from' | 'to', label: string) => (
    <TextField size="small" type="date" label={label} value={value[key]} error={backwards} onChange={(e) => onChange({ ...value, [key]: e.target.value })}
      InputLabelProps={{ shrink: true }} inputProps={{ 'aria-label': what ? `${what}: ${label}` : label, ...(key === 'from' ? { max: value.to || undefined } : { min: value.from || undefined }) }}
      sx={{ width: 150 }} />
  );
  return (
    <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap" useFlexGap role="group" aria-label={what ? `${what}, from and to` : 'From and to'}>
      {what && <Typography variant="body2" color="text.secondary">{what}</Typography>}
      {box('from', 'From')}
      {box('to', 'To')}
      {(value.from || value.to) && (
        <Tooltip title="Clear the dates"><IconButton size="small" aria-label="Clear the dates" onClick={() => onChange({ from: '', to: '' })}><ClearRoundedIcon fontSize="small" /></IconButton></Tooltip>
      )}
      {backwards && <Typography variant="body2" color="error" role="alert">From is after To.</Typography>}
    </Stack>
  );
}
