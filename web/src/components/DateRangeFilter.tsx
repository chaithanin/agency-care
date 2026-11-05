import { useState } from 'react';
import { Stack, Chip, TextField, Box } from '@mui/material';
import { PRESETS, presetRange, type DateRange } from './dateRangePresets';

// Re-exported so the pages that already import these from here keep working. The rules themselves
// live in dateRangePresets.ts, where a test can reach them — see the header there.
export { presetRange, type DateRange };

// Standard Date Range Filter — preset + custom (shared across all report pages)
export default function DateRangeFilter({ value, onChange }: { value: DateRange; onChange: (r: DateRange) => void }) {
  const [active, setActive] = useState('this_month');
  const [custom, setCustom] = useState(false);
  const pick = (key: string) => { setActive(key); setCustom(false); onChange(presetRange(key)); };
  return (
    <Stack direction="row" spacing={0.7} flexWrap="wrap" useFlexGap alignItems="center" role="group" aria-label="Date range">
      {PRESETS.map((p) => (
        <Chip key={p.key} label={p.label} size="small" onClick={() => pick(p.key)}
          color={active === p.key && !custom ? 'primary' : 'default'}
          variant={active === p.key && !custom ? 'filled' : 'outlined'} sx={{ fontWeight: 600 }} />
      ))}
      <Chip label="Custom" size="small" onClick={() => setCustom(true)}
        color={custom ? 'primary' : 'default'} variant={custom ? 'filled' : 'outlined'} sx={{ fontWeight: 600 }} />
      {custom && (
        <Box component="span" sx={{ display: 'inline-flex', gap: 0.7, alignItems: 'center', ml: 0.5 }}>
          <TextField size="small" type="date" value={value.from} onChange={(e) => onChange({ ...value, from: e.target.value })} InputLabelProps={{ shrink: true }} inputProps={{ 'aria-label': 'From date' }} sx={{ width: 150 }} />
          <span aria-hidden="true">–</span>
          <TextField size="small" type="date" value={value.to} onChange={(e) => onChange({ ...value, to: e.target.value })} InputLabelProps={{ shrink: true }} inputProps={{ 'aria-label': 'To date' }} sx={{ width: 150 }} />
        </Box>
      )}
    </Stack>
  );
}
