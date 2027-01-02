import { IconButton, Stack, Typography } from '@mui/material';
import RemoveRoundedIcon from '@mui/icons-material/RemoveRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import { MAX_PLAN_COUNT } from './contentPlanner';

/**
 * − 6 + : how many pieces one card of a plan is (owner, 2027-01-02: "option to fix the amount of the
 * post, increase or decrease according to plan"). The amount is the "· N" of the plan's title.
 */
export default function PlanCount({ value, onChange, disabled, label = 'How many', max = MAX_PLAN_COUNT, what, compact }: {
  value: number; onChange: (n: number) => void; disabled?: boolean; label?: string; max?: number;
  /** On a card: the label is spoken, not shown, on a phone. */
  compact?: boolean;
  /** The plan's name, for the buttons' spoken labels. */
  what: string;
}) {
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
  return (
    <Stack direction="row" alignItems="center" spacing={0.25} onClick={stop} onKeyDown={stop} role="group" aria-label={`${label}: ${what}`}
      sx={{ flexShrink: 0, border: 1, borderColor: 'divider', borderRadius: 5, pl: 1, pr: 0.25, height: 30 }}>
      <Typography variant="caption" color="text.secondary" sx={{ mr: 0.25, whiteSpace: 'nowrap', display: compact ? { xs: 'none', sm: 'block' } : 'block' }}>{label}</Typography>
      <IconButton size="small" aria-label={`One fewer: ${what}`} disabled={disabled || value <= 1} onClick={() => onChange(value - 1)} sx={{ p: 0.25 }}>
        <RemoveRoundedIcon fontSize="small" />
      </IconButton>
      <Typography variant="body2" aria-live="polite" sx={{ fontWeight: 800, minWidth: 20, textAlign: 'center' }}>{value}</Typography>
      <IconButton size="small" aria-label={`One more: ${what}`} disabled={disabled || value >= max} onClick={() => onChange(value + 1)} sx={{ p: 0.25 }}>
        <AddRoundedIcon fontSize="small" />
      </IconButton>
    </Stack>
  );
}
