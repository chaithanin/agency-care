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
          {/*
            `max` on From and `min` on To are tied to the other bound, so the picker cannot express
            a backwards range. The server refuses one now (dayRangeFilter), but a refused request is
            a worse place to learn it than a date picker that will not offer the day: before either,
            a backwards range came back as an EMPTY report with nothing saying why.

            Only a hint, not the guard. A typed date ignores min/max in some browsers and the value
            can also arrive from a URL, which is why the rule is enforced on the server as well.
          */}
          <TextField size="small" type="date" value={value.from} onChange={(e) => onChange({ ...value, from: e.target.value })} InputLabelProps={{ shrink: true }} inputProps={{ 'aria-label': 'From date', max: value.to || undefined }} sx={{ width: 150 }} />
          <span aria-hidden="true">–</span>
          <TextField size="small" type="date" value={value.to} onChange={(e) => onChange({ ...value, to: e.target.value })} InputLabelProps={{ shrink: true }} inputProps={{ 'aria-label': 'To date', min: value.from || undefined }} sx={{ width: 150 }} />
        </Box>
      )}
    </Stack>
  );
}
