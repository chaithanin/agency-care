import { useEffect, useState } from 'react';
import { Box, Grid, Paper, Typography, Stack, Chip, Button, Divider } from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import SettingsRoundedIcon from '@mui/icons-material/SettingsRounded';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import { useRealtime } from '../../realtime/realtime';
import { PLATFORMS, PLATFORM_META, Platform } from './platforms';
import { statusColor, statusLabel } from '../../utils/status';
import { formatDateTime } from '../../utils/format';

interface Summary { total: number; byPlatform: Record<string, number>; modes: Record<string, 'live' | 'mock'> }

export default function SocialDashboard({ onCompose, onGo }: { onCompose: () => void; onGo: (t: any) => void }) {
  const navigate = useNavigate();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [posts, setPosts] = useState<any[]>([]);

  const load = () => {
    api.get<Summary>('/social/summary').then((r) => setSummary(r.data)).catch(() => {});
    api.get<any[]>('/social/posts').then((r) => setPosts(r.data ?? [])).catch(() => {});
  };
  useEffect(load, []);
  useRealtime('social', load);

  const count = (s: string) => posts.filter((p) => p.status === s).length;
  const tiles = [
    { label: 'Scheduled', value: count('scheduled'), color: '#2563EB' },
    { label: 'Published', value: count('published') + count('partially_published'), color: '#16A34A' },
    { label: 'Failed', value: count('failed'), color: '#DC2626' },
    { label: 'Drafts', value: count('draft'), color: '#6B7280' },
  ];
  const upcoming = posts.filter((p) => p.status === 'scheduled').slice(0, 5);
  const recent = posts.slice(0, 6);

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 2 }}>
        <Typography variant="subtitle1" fontWeight={700} sx={{ flex: 1 }}>Overview</Typography>
        <Button variant="outlined" startIcon={<SettingsRoundedIcon />} onClick={() => navigate('/settings/integrations/social')}>Manage Connections</Button>
        <Button variant="contained" startIcon={<AddRoundedIcon />} onClick={onCompose}>Create Post</Button>
      </Stack>

      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        <Grid item xs={12} md={5}>
          <Paper variant="outlined" sx={{ p: 2, borderRadius: 3, height: '100%' }}>
            <Typography variant="caption" color="text.secondary">Connected Accounts</Typography>
            <Typography variant="h3" fontWeight={800}>{summary?.total ?? 0}</Typography>
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
              {PLATFORMS.map((p) => (
                <Chip key={p} size="small" label={`${PLATFORM_META[p].emoji} ${PLATFORM_META[p].label}: ${summary?.byPlatform?.[p] ?? 0}`}
                  onClick={() => onGo('accounts')}
                  sx={{ cursor: 'pointer', borderLeft: `3px solid ${PLATFORM_META[p].color}` }}
                  variant="outlined" />
              ))}
            </Stack>
            <Stack direction="row" spacing={0.5} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
              {PLATFORMS.map((p) => (
                <Chip key={p} size="small" variant="outlined"
                  color={summary?.modes?.[p] === 'live' ? 'success' : 'default'}
                  label={`${PLATFORM_META[p].label}: ${summary?.modes?.[p] === 'live' ? 'LIVE' : 'MOCK'}`}
                  sx={{ height: 20, fontSize: 10 }} />
              ))}
            </Stack>
          </Paper>
        </Grid>
        <Grid item xs={12} md={7}>
          <Grid container spacing={1.5} sx={{ height: '100%' }}>
            {tiles.map((t) => (
              <Grid item xs={6} sm={3} key={t.label}>
                <Paper variant="outlined" sx={{ p: 2, borderRadius: 3, textAlign: 'center', height: '100%' }}>
                  <Typography variant="h4" fontWeight={800} sx={{ color: t.color }}>{t.value}</Typography>
                  <Typography variant="caption" color="text.secondary">{t.label}</Typography>
                </Paper>
              </Grid>
            ))}
          </Grid>
        </Grid>
      </Grid>

      <Grid container spacing={1.5}>
        <Grid item xs={12} md={6}>
          <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
            <Typography variant="subtitle2" fontWeight={700} gutterBottom>Upcoming Posts</Typography>
            {upcoming.length === 0 && <Typography variant="body2" color="text.secondary">No scheduled posts.</Typography>}
            <Stack divider={<Divider />} spacing={1}>
              {upcoming.map((p) => (
                <Stack key={p.id} direction="row" alignItems="center" spacing={1}>
                  <Chip size="small" color="info" label="Scheduled" />
                  <Typography variant="body2" noWrap sx={{ flex: 1 }}>{p.body?.slice(0, 60) || '(no text)'}</Typography>
                  <Typography variant="caption" color="text.secondary">{p.scheduledAt ? formatDateTime(p.scheduledAt) : ''}</Typography>
                </Stack>
              ))}
            </Stack>
          </Paper>
        </Grid>
        <Grid item xs={12} md={6}>
          <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
            <Typography variant="subtitle2" fontWeight={700} gutterBottom>Recent Posts</Typography>
            {recent.length === 0 && <Typography variant="body2" color="text.secondary">No posts yet — create your first one.</Typography>}
            <Stack divider={<Divider />} spacing={1}>
              {recent.map((p) => (
                <Stack key={p.id} direction="row" alignItems="center" spacing={1} sx={{ cursor: 'pointer' }} onClick={() => onGo('posts')}>
                  <Chip size="small" color={statusColor(p.status)} label={statusLabel(p.status)} />
                  <Typography variant="body2" noWrap sx={{ flex: 1 }}>{p.body?.slice(0, 60) || '(no text)'}</Typography>
                  <Stack direction="row" spacing={0.25}>
                    {[...new Set((p.targets ?? []).map((t: any) => t.platform))].map((pl: any) => (
                      <span key={pl} title={pl}>{PLATFORM_META[pl as Platform]?.emoji}</span>
                    ))}
                  </Stack>
                </Stack>
              ))}
            </Stack>
          </Paper>
        </Grid>
      </Grid>
    </Box>
  );
}
