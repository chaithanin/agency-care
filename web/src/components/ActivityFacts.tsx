import { Box, Stack, Typography, type SxProps, type Theme } from '@mui/material';
import InputIcon from '@mui/icons-material/InputRounded';
import { factsNotShown, type ActivityFact } from '../utils/activityFacts';

/**
 * Where an activity came into the system and what was keyed in on it (owner, 2026-12-26: "in every
 * activities everywhere ... we need to show what is the activities data information key in ... its
 * coming to the system from which page"). The server says both (api home/feed-facts.rules.ts for the
 * Home feed and a customer's records, agency/timeline-facts.rules.ts for an agency's History); these
 * show them the same way everywhere.
 */
export type { ActivityFact };
export { factsNotShown };

/** "From respond.io", "From Customer page › General Note": nothing when nobody can say. */
export function ActivityFrom({ from, sx }: { from?: string | null; sx?: SxProps<Theme> }) {
  if (!from) return null;
  return (
    <Stack direction="row" spacing={0.5} alignItems="flex-start" sx={{ mt: 0.25, color: 'text.secondary', minWidth: 0, ...(sx as object) }}>
      <InputIcon sx={{ fontSize: 15, mt: '2px' }} aria-hidden />
      <Typography variant="caption" sx={{ overflowWrap: 'anywhere' }}>From {from}</Typography>
    </Stack>
  );
}

/** "Label: value" in a run that wraps as the space is wide: a card's middle column is narrow on a laptop. */
export function ActivityFacts({ facts, size = 'body2', sx }: { facts?: ActivityFact[] | null; size?: 'body2' | 'caption'; sx?: SxProps<Theme> }) {
  if (!Array.isArray(facts) || !facts.length) return null;
  return (
    <Box sx={{ mt: 0.75, display: 'flex', flexWrap: 'wrap', columnGap: 1.75, rowGap: 0.25, ...(sx as object) }}>
      {facts.map((f) => (
        <Typography key={f.label} variant={size} sx={{ lineHeight: 1.45, overflowWrap: 'anywhere', maxWidth: '100%' }}>
          <Box component="span" sx={{ color: 'text.secondary' }}>{f.label}: </Box>
          <Box component="span" sx={{ fontWeight: 600 }}>{f.value}</Box>
        </Typography>
      ))}
    </Box>
  );
}
