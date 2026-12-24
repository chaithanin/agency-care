import { useEffect, useState } from 'react';
import { Box, Grid, Paper, Typography, Stack, ToggleButton, ToggleButtonGroup } from '@mui/material';
import { api, errMsg } from '../../api/client';
import LoadError from '../../components/LoadError';
import { usePageState } from '../../hooks/usePageState';
import { PLATFORMS, PLATFORM_META } from './platforms';

interface Overview {
  days: number;
  totals: { impressions: number; reach: number; likes: number; comments: number; shares: number; views: number; clicks: number; publishedPosts: number };
  byPlatform: Record<string, any>;
}

export default function SocialAnalytics() {
  const [days, setDays] = usePageState('socialAnalytics.days', 30);
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    api.get<Overview>(`/social/analytics?days=${days}`)
      .then((r) => { setData(r.data); setError(null); })
      .catch((e) => setError(errMsg(e)));
  };
  useEffect(load, [days]); // eslint-disable-line react-hooks/exhaustive-deps

  const totals = data?.totals;
  const tiles = [
    { label: 'Published Posts', value: totals?.publishedPosts ?? 0 },
    { label: 'Impressions', value: totals?.impressions ?? 0 },
    { label: 'Reach', value: totals?.reach ?? 0 },
    { label: 'Views', value: totals?.views ?? 0 },
    { label: 'Likes', value: totals?.likes ?? 0 },
    { label: 'Comments', value: totals?.comments ?? 0 },
    { label: 'Shares', value: totals?.shares ?? 0 },
    { label: 'Clicks', value: totals?.clicks ?? 0 },
  ];

  return (
    <Box>
      <Stack direction="row" alignItems="center" sx={{ mb: 2 }}>
        <Typography variant="subtitle1" fontWeight={700} sx={{ flex: 1 }}>Analytics</Typography>
        <ToggleButtonGroup size="small" exclusive value={days} onChange={(_, v) => v && setDays(v)}>
          <ToggleButton value={1}>Today</ToggleButton>
          <ToggleButton value={7}>7 Days</ToggleButton>
          <ToggleButton value={30}>30 Days</ToggleButton>
        </ToggleButtonGroup>
      </Stack>

      {error && <LoadError what="social analytics" error={error} onRetry={load} />}

      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        {tiles.map((t) => (
          <Grid item xs={6} sm={3} key={t.label}>
            <Paper variant="outlined" sx={{ p: 2, borderRadius: 3, textAlign: 'center' }}>
              <Typography variant="h5" fontWeight={800}>{t.value.toLocaleString()}</Typography>
              <Typography variant="caption" color="text.secondary">{t.label}</Typography>
            </Paper>
          </Grid>
        ))}
      </Grid>

      <Typography variant="subtitle2" fontWeight={700} gutterBottom>By platform</Typography>
      <Grid container spacing={1.5}>
        {PLATFORMS.map((p) => {
          const b = data?.byPlatform?.[p];
          return (
            <Grid item xs={12} sm={6} md={3} key={p}>
              <Paper variant="outlined" sx={{ p: 2, borderRadius: 3, borderTop: `3px solid ${PLATFORM_META[p].color}` }}>
                <Typography fontWeight={700} sx={{ color: PLATFORM_META[p].color, mb: 1 }}>{PLATFORM_META[p].emoji} {PLATFORM_META[p].label}</Typography>
                {b ? (
                  <Stack spacing={0.5}>
                    <Row k="Posts" v={b.posts} /><Row k="Impressions" v={b.impressions} /><Row k="Reach" v={b.reach} />
                    <Row k="Likes" v={b.likes} /><Row k="Comments" v={b.comments} /><Row k="Views" v={b.views} />
                  </Stack>
                ) : <Typography variant="caption" color="text.secondary">No data yet.</Typography>}
              </Paper>
            </Grid>
          );
        })}
      </Grid>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
        Analytics are snapshots pulled from each platform (mock values until live credentials are connected).
      </Typography>
    </Box>
  );
}

function Row({ k, v }: { k: string; v?: number }) {
  return <Stack direction="row" justifyContent="space-between"><Typography variant="caption" color="text.secondary">{k}</Typography><Typography variant="caption" fontWeight={700}>{(v ?? 0).toLocaleString()}</Typography></Stack>;
}
