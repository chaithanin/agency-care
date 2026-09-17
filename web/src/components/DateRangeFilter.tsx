import { useState } from 'react';
import { Stack, Chip, TextField, Box } from '@mui/material';

export interface DateRange { from: string; to: string }

const iso = (d: Date) => {
  const t = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return t.toISOString().slice(0, 10);
};
const startOfWeek = (d: Date) => { const x = new Date(d); const day = (x.getDay() + 6) % 7; x.setDate(x.getDate() - day); return x; }; // Monday

// preset key → { from, to } (relative to the current date)
export function presetRange(key: string): DateRange {
  const now = new Date(); now.setHours(0, 0, 0, 0);
  const y = now.getFullYear(), m = now.getMonth();
  switch (key) {
    case 'today': return { from: iso(now), to: iso(now) };
    case 'yesterday': { const d = new Date(now); d.setDate(d.getDate() - 1); return { from: iso(d), to: iso(d) }; }
    case 'this_week': { const s = startOfWeek(now); const e = new Date(s); e.setDate(s.getDate() + 6); return { from: iso(s), to: iso(e) }; }
    case 'last_week': { const s = startOfWeek(now); s.setDate(s.getDate() - 7); const e = new Date(s); e.setDate(s.getDate() + 6); return { from: iso(s), to: iso(e) }; }
    case 'this_month': return { from: iso(new Date(y, m, 1)), to: iso(new Date(y, m + 1, 0)) };
    case 'last_month': return { from: iso(new Date(y, m - 1, 1)), to: iso(new Date(y, m, 0)) };
    case 'this_quarter': { const q = Math.floor(m / 3); return { from: iso(new Date(y, q * 3, 1)), to: iso(new Date(y, q * 3 + 3, 0)) }; }
    case 'last_quarter': { const q = Math.floor(m / 3) - 1; const yy = q < 0 ? y - 1 : y; const qq = (q + 4) % 4; return { from: iso(new Date(yy, qq * 3, 1)), to: iso(new Date(yy, qq * 3 + 3, 0)) }; }
    case 'this_year': return { from: iso(new Date(y, 0, 1)), to: iso(new Date(y, 11, 31)) };
    default: return { from: iso(now), to: iso(now) };
  }
}

const PRESETS: { key: string; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'this_week', label: 'This Week' },
  { key: 'last_week', label: 'Last Week' },
  { key: 'this_month', label: 'This Month' },
  { key: 'last_month', label: 'Last Month' },
  { key: 'this_quarter', label: 'This Quarter' },
  { key: 'last_quarter', label: 'Last Quarter' },
  { key: 'this_year', label: 'This Year' },
];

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
