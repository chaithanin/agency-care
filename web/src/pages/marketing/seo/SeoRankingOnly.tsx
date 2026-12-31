import { useEffect, useState, type ReactNode } from 'react';
import { Box, Typography } from '@mui/material';
import TravelExploreRoundedIcon from '@mui/icons-material/TravelExploreRounded';
import { api } from '../../../api/client';
import { useAuth } from '../../../auth/AuthContext';
import { CONTENT_PLANNER_ROLES } from '../../../auth/marketingAccess';
import { can } from '../../../auth/roleAccess';

/**
 * Wraps the SEO report's route (owner, 2026-12-31: the same people as the Content Planner, marketing
 * staff and managers). Those roles go straight in. Anyone else is asked of the server once, because
 * only the server knows a person's department (a Marketing-department member whose role is `staff`
 * is let in there). Only a refusal (403) shows the note; any other failure opens the page, which
 * shows its own error.
 */
export default function SeoRankingOnly({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const byRole = can(user, CONTENT_PLANNER_ROLES);
  const [server, setServer] = useState<'asking' | 'yes' | 'no'>('asking');
  useEffect(() => {
    if (!user || byRole) return;
    let live = true;
    api.get('/seo-ranking/meta').then(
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
      <TravelExploreRoundedIcon sx={{ fontSize: 48, color: 'text.disabled' }} />
      <Typography variant="h6" fontWeight={800} mt={1}>The SEO report is for the marketing team</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ maxWidth: '52ch', mx: 'auto', mt: 0.5 }}>
        Marketing staff and managers see how the website's keywords rank on Google here. Ask a manager if you need it.
      </Typography>
    </Box>
  );
}
