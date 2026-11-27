import { Suspense, lazy } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Box, CircularProgress, Tab, Tabs, Typography } from '@mui/material';

/**
 * Marketing → Social Center (owner, 2026-11-27): the Social Media Management Center for the
 * company's personal Facebook profiles and Instagram accounts, and (phase 5) its Pages and
 * Instagram professional accounts. One page, a tab per part, each tab its own address so a link
 * opens it. Personal accounts are published by a person (guided publishing): the system prepares,
 * the person posts and confirms. It never signs in to Facebook or Instagram on anyone's behalf.
 */
const TABS = [
  { key: 'dashboard', label: 'Dashboard', page: lazy(() => import('./SocialDashboardTab')) },
  { key: 'workspace', label: 'Workspace', page: lazy(() => import('./SocialWorkspaceTab')) },
  { key: 'posts', label: 'Posts', page: lazy(() => import('./SocialPostsTab')) },
  { key: 'approvals', label: 'Approvals', page: lazy(() => import('./SocialApprovalsTab')) },
  { key: 'templates', label: 'Templates', page: lazy(() => import('./SocialTemplatesTab')) },
  { key: 'campaigns', label: 'Campaigns', page: lazy(() => import('./SocialCampaignsTab')) },
  { key: 'calendar', label: 'Calendar', page: lazy(() => import('./SocialCalendarTab')) },
  { key: 'history', label: 'History', page: lazy(() => import('./SocialHistoryTab')) },
  { key: 'reports', label: 'Reports', page: lazy(() => import('./SocialReportsTab')) },
  { key: 'accounts', label: 'Accounts', page: lazy(() => import('./SocialAccountsTab')) },
  { key: 'settings', label: 'Settings', page: lazy(() => import('./SocialSettingsTab')) },
] as const;
type Key = (typeof TABS)[number]['key'];

export default function SocialCenterPage() {
  const { tab } = useParams();
  const nav = useNavigate();
  const current = TABS.find((t) => t.key === tab);
  if (!current) return <Navigate to={`/social-center/${TABS[0].key}`} replace />;
  const Page = current.page;
  return (
    <Box>
      <Typography variant="h5" fontWeight={700}>Social Center</Typography>
      <Typography variant="body2" color="text.secondary" mb={1}>
        Personal Facebook profiles and Instagram accounts are published by a person: the post is prepared here, posted by hand and confirmed. No password or sign-in is ever kept here.
      </Typography>
      <Tabs value={current.key} onChange={(_, v: Key) => nav(`/social-center/${v}`)} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
        {TABS.map((t) => <Tab key={t.key} value={t.key} label={t.label} />)}
      </Tabs>
      <Suspense fallback={<CircularProgress size={24} />}><Page /></Suspense>
    </Box>
  );
}
