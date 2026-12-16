import { Box, Stack, Tooltip, Typography } from '@mui/material';
import LeadSourceIcon from './LeadSourceIcon';
import type { LeadSource } from '../utils/leadSource';

/**
 * Where a lead came from, with its icon (owner, 2026-12-12; Lead Registration too since 2026-12-15):
 * the icon and its label, the kind of customer and the system in between, and the source's own words
 * when they say more. Read from `leadSourceOf` (utils/leadSource.ts), so every list says it the same way.
 */
export default function LeadSourceCell({ s }: { s: LeadSource }) {
  const sub = [s.kind !== s.label ? s.kind : null, s.via].filter(Boolean).join(' · ');
  return (
    <Stack direction="row" gap={0.75} alignItems="flex-start">
      <Box component="span" sx={{ pt: '2px', display: 'inline-flex', flexShrink: 0 }}><LeadSourceIcon source={s.key} title="Came from" /></Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="body2" fontWeight={600}>{s.label}</Typography>
        {sub && <Typography variant="caption" color="text.secondary" display="block">{sub}</Typography>}
        {s.detail && (
          <Tooltip title={s.detail}>
            <Typography variant="caption" color="text.secondary"
              sx={{ overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflowWrap: 'anywhere' }}>
              {s.detail}
            </Typography>
          </Tooltip>
        )}
      </Box>
    </Stack>
  );
}
