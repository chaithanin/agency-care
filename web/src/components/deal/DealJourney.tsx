import { useState } from 'react';
import { Box, Chip, MenuItem, Stack, TextField, Tooltip, Typography } from '@mui/material';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import RadioButtonUncheckedRoundedIcon from '@mui/icons-material/RadioButtonUncheckedRounded';
import { api, errMsg } from '../../api/client';
import { toast } from '../toast';

/**
 * Where the customer stands on the way to buying, in the deal window (owner, 2026-12-10, 54.jpg).
 * Most steps are read from the visits and appointments by the server (api/src/deals/journey.rules.ts);
 * the two no record can show - still deciding, or planning to buy and waiting - are picked here and
 * kept on the deal.
 */
export interface JourneyStep {
  key: string; label: string; reached: boolean; detail: string | null; at: string | null; manual: boolean;
}
export interface DealJourneyData {
  steps: JourneyStep[];
  current: { key: string; label: string; detail: string | null } | null;
  manual: 'deciding' | 'waiting_to_buy' | null;
}

const PICKS: { value: '' | 'deciding' | 'waiting_to_buy'; label: string }[] = [
  { value: '', label: 'Nobody has said' },
  { value: 'deciding', label: 'Deciding, still thinking' },
  { value: 'waiting_to_buy', label: 'Plans to buy, waiting' },
];

export default function DealJourney({ dealId, journey, onSaved }: { dealId: string; journey: DealJourneyData | null | undefined; onSaved: () => void }) {
  const [saving, setSaving] = useState(false);
  if (!journey) return null;
  const pick = async (value: string) => {
    setSaving(true);
    try {
      await api.patch(`/deals/${dealId}`, { journeyStatus: value || null });
      onSaved();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setSaving(false);
    }
  };
  // the steps the records show; the two a person says are the picker
  const read = journey.steps.filter((s) => !s.manual);
  return (
    <Box sx={{ mb: 2, p: 1.25, border: '1px solid', borderColor: 'divider', borderRadius: 1 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} justifyContent="space-between">
        <Box sx={{ minWidth: 0 }}>
          <Typography fontSize={12} fontWeight={800}>Customer journey</Typography>
          <Typography fontSize={12} color="text.secondary">
            {journey.current ? `${journey.current.label}${journey.current.detail ? `: ${journey.current.detail}` : ''}` : 'Nothing recorded yet'}
          </Typography>
        </Box>
        <TextField select size="small" label="Journey" value={journey.manual ?? ''} disabled={saving}
          onChange={(e) => pick(e.target.value)} sx={{ minWidth: 210 }}
          helperText="What only you can tell">
          {PICKS.map((p) => <MenuItem key={p.value} value={p.value}>{p.value ? p.label : <em>{p.label}</em>}</MenuItem>)}
        </TextField>
      </Stack>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 1 }}>
        {read.map((s) => (
          <Tooltip key={s.key} title={s.reached ? (s.detail ?? s.label) : `Not yet: ${s.label.toLowerCase()}`}>
            <Chip size="small" variant={s.reached ? 'filled' : 'outlined'} color={s.reached ? 'success' : 'default'}
              icon={s.reached ? <CheckCircleRoundedIcon /> : <RadioButtonUncheckedRoundedIcon />}
              label={s.reached && s.detail ? `${s.label}: ${s.detail}` : s.label}
              sx={{ maxWidth: '100%', ...(s.reached ? {} : { color: 'text.secondary' }) }} />
          </Tooltip>
        ))}
      </Box>
    </Box>
  );
}
