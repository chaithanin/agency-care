import type { ReactNode } from 'react';
import { Box, Typography } from '@mui/material';
import CampaignRoundedIcon from '@mui/icons-material/CampaignRounded';
import { useAuth } from './AuthContext';
import { can } from './roleAccess';

/**
 * Marketing is open to the system administrator only, for now (owner, 2026-11-27: super_admin
 * only — menu, pages and API). The server refuses everyone else on its own (RolesGuard,
 * api/src/common/marketing-preview.ts); this keeps the menu and the pages in step with it.
 * To open Marketing to more people, widen this list AND the server's twin.
 */
export const MARKETING_PREVIEW_ROLES = ['super_admin'] as const;

export function useSeesMarketing(): boolean {
  const { user } = useAuth();
  return can(user, MARKETING_PREVIEW_ROLES);
}

/** Wraps each Marketing page: someone who follows an old link sees why, not a page of errors. */
export function MarketingOnly({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (!user) return null;
  if (can(user, MARKETING_PREVIEW_ROLES)) return <>{children}</>;
  return (
    <Box sx={{ textAlign: 'center', py: 8, px: 2 }}>
      <CampaignRoundedIcon sx={{ fontSize: 48, color: 'text.disabled' }} />
      <Typography variant="h6" fontWeight={800} mt={1}>Marketing is not open yet</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ maxWidth: '52ch', mx: 'auto', mt: 0.5 }}>
        For now only the system administrator can use the Marketing pages. They will open to the team later.
      </Typography>
    </Box>
  );
}

/**
 * The Content Planner (owner, 2026-12-30: "Marketing + managers"): open to marketing staff and
 * managers, unlike the rest of Marketing above. The server's twin is CONTENT_ROLES in
 * api/src/marketing-content/marketing-content.rules.ts (which also lets in the Marketing department).
 */
export const CONTENT_PLANNER_ROLES = ['admin', 'super_admin', 'manager', 'marketing'] as const;

export function useSeesContentPlanner(): boolean {
  const { user } = useAuth();
  return can(user, CONTENT_PLANNER_ROLES);
}
