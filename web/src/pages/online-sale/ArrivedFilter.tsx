import { MenuItem, Stack, TextField } from '@mui/material';
import { PRESETS, presetRange, type DateRange } from '../../components/dateRangePresets';
import { presetOf } from './onlineLeads';

/**
 * From this date to this date, by the day the customer reached out. The same presets as every report,
 * in one list, and both dates always on the page. The chosen preset is read from the dates themselves,
 * so a link opens with the right one, and "Any date" is how the page starts.
 */
export default function ArrivedFilter({ value, onChange }: { value: DateRange; onChange: (r: DateRange) => void }) {
  const preset = presetOf(value);
  return (
    <Stack direction="row" gap={1} flexWrap="wrap" role="group" aria-label="Arrived" sx={{ width: { xs: '100%', sm: 'auto' } }}>
      <TextField select size="small" label="Arrived" value={preset || 'any'} sx={{ width: { xs: '100%', sm: 150 } }}
        onChange={(e) => { if (e.target.value !== 'custom') onChange(e.target.value === 'any' ? { from: '', to: '' } : presetRange(e.target.value)); }}>
        <MenuItem value="any">Any date</MenuItem>
        {PRESETS.map((p) => <MenuItem key={p.key} value={p.key}>{p.label}</MenuItem>)}
        {preset === 'custom' && <MenuItem value="custom">Own dates</MenuItem>}
      </TextField>
      <TextField size="small" type="date" label="From" value={value.from} InputLabelProps={{ shrink: true }} inputProps={{ max: value.to || undefined }}
        onChange={(e) => onChange({ ...value, from: e.target.value })} sx={{ flex: { xs: 1, sm: 'none' }, width: { sm: 150 }, minWidth: 0 }} />
      <TextField size="small" type="date" label="To" value={value.to} InputLabelProps={{ shrink: true }} inputProps={{ min: value.from || undefined }}
        onChange={(e) => onChange({ ...value, to: e.target.value })} sx={{ flex: { xs: 1, sm: 'none' }, width: { sm: 150 }, minWidth: 0 }} />
    </Stack>
  );
}
