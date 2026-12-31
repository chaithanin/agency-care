import { useEffect, useState, type ReactNode } from 'react';
import { Box, Typography } from '@mui/material';
import CampaignRoundedIcon from '@mui/icons-material/CampaignRounded';
import EditCalendarRoundedIcon from '@mui/icons-material/EditCalendarRounded';
import { api } from '../api/client';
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

/**
 * Wraps the Content Planner's route, as MarketingOnly wraps the rest: someone who follows an old
 * link sees why, not a page of errors. The roles above go straight in. Anyone else is asked of the
 * server once, because only the server knows a person's department: a Marketing-department member
 * whose role is `staff` is let in there (RolesGuard's DEPARTMENT_GRANTS), and must be here too.
 * Only a refusal (403) shows the note; any other failure opens the page, which shows its own error.
 */
export function ContentPlannerOnly({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const byRole = can(user, CONTENT_PLANNER_ROLES);
  const [server, setServer] = useState<'asking' | 'yes' | 'no'>('asking');
  useEffect(() => {
    if (!user || byRole) return;
    let live = true;
    api.get('/marketing-content/meta').then(
      () => { if (live) setServer('yes'); },
      (e: { response?: { status?: number } }) => { if (live) setServer(e?.response?.status === 403 ? 'no' : 'yes'); },
    );
    return () => { live = false; };
  }, [user, byRole]);
  if (!user) return null;
  if (byRole || server === 'yes') return <>{children}</>;
  if (server === 'asking') return null;
  return (
    <Box sx={{ textAlign: 'center', py: 8, px: 2 }}>
      <EditCalendarRoundedIcon sx={{ fontSize: 48, color: 'text.disabled' }} />
      <Typography variant="h6" fontWeight={800} mt={1}>The Content Planner is for the marketing team</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ maxWidth: '52ch', mx: 'auto', mt: 0.5 }}>
        Marketing staff and managers plan, write, design and approve content here. Ask a manager if you need to see an item.
      </Typography>
    </Box>
  );
}
