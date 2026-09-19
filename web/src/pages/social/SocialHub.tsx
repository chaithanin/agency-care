import { useState } from 'react';
import { Box, Tabs, Tab, Typography, Stack } from '@mui/material';
import { useSearchParams } from 'react-router-dom';
import SocialDashboard from './SocialDashboard';
import SocialAccounts from './SocialAccounts';
import SocialCompose from './SocialCompose';
import SocialPosts from './SocialPosts';
import SocialAnalytics from './SocialAnalytics';

const TABS = ['dashboard', 'accounts', 'compose', 'posts', 'analytics'] as const;
type TabKey = typeof TABS[number];
const LABEL: Record<TabKey, string> = {
  dashboard: 'Dashboard', accounts: 'Accounts', compose: 'Create Post', posts: 'Posts', analytics: 'Analytics',
};

export default function SocialHub() {
  const [sp, setSp] = useSearchParams();
  const initial = (TABS.includes(sp.get('tab') as TabKey) ? sp.get('tab') : 'dashboard') as TabKey;
  const [tab, setTab] = useState<TabKey>(initial);
  const go = (t: TabKey) => { setTab(t); const q = new URLSearchParams(sp); q.set('tab', t); setSp(q, { replace: true }); };

  return (
    <Box sx={{ p: { xs: 1.5, md: 2 } }}>
      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mb: 1 }}>
        <Typography variant="h5" fontWeight={800}>Social Media</Typography>
      </Stack>
      <Tabs value={tab} onChange={(_, v) => go(v)} variant="scrollable" scrollButtons="auto" sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
        {TABS.map((t) => <Tab key={t} value={t} label={LABEL[t]} />)}
      </Tabs>
      {tab === 'dashboard' && <SocialDashboard onCompose={() => go('compose')} onGo={go} />}
      {tab === 'accounts' && <SocialAccounts />}
      {tab === 'compose' && <SocialCompose onDone={() => go('posts')} />}
      {tab === 'posts' && <SocialPosts />}
      {tab === 'analytics' && <SocialAnalytics />}
    </Box>
  );
}
