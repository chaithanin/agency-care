import { Box, Chip, Stack, Tooltip, Typography } from '@mui/material';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import RadioButtonUncheckedRoundedIcon from '@mui/icons-material/RadioButtonUncheckedRounded';

/**
 * Where the customer stands on the way to buying, in the deal window (owner, 2026-12-10, 54.jpg).
 * Most steps are read from the visits and appointments by the server (api/src/deals/journey.rules.ts);
 * the two no record can show - still deciding, or planning to buy and waiting - wait for their column
 * (`bookings.journey_status`), which the owner has not approved yet, so there is no picker for now.
 */
export interface JourneyStep {
  key: string; label: string; reached: boolean; detail: string | null; at: string | null; manual: boolean;
}
export interface DealJourneyData {
  steps: JourneyStep[];
  current: { key: string; label: string; detail: string | null } | null;
  manual: 'deciding' | 'waiting_to_buy' | null;
}

// dealId and onSaved are kept for the picker, which comes back with its column
export default function DealJourney({ journey }: { dealId: string; journey: DealJourneyData | null | undefined; onSaved: () => void }) {
  if (!journey) return null;
  // the steps the records show; the two a person says wait for their column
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
