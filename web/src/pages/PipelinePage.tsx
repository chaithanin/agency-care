import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Typography, Paper, Stack, LinearProgress, Grid, Chip } from '@mui/material';
import { api, errMsg } from '../api/client';
import LoadError from '../components/LoadError';
import { useT } from '../i18n';

interface Pipeline {
  total: number;
  stages: Record<string, number>;
  tiers: Record<string, number>;
}

const STAGE_ORDER = [
  { key: 'new', label: 'New', color: '#90a4ae' },
  { key: 'prospect', label: 'Prospect', color: '#42a5f5' },
  { key: 'onboarding', label: 'Onboarding', color: '#26a69a' },
  { key: 'active', label: 'Active', color: '#66bb6a' },
  { key: 'grade_a', label: 'Grade A', color: '#ab47bc' },
  { key: 'at_risk', label: 'At Risk', color: '#ffa726' },
  { key: 'inactive', label: 'Inactive', color: '#bdbdbd' },
];
const TIER_ORDER = [
  { key: 'platinum', label: 'Platinum', color: 'secondary' as const },
  { key: 'gold', label: 'Gold', color: 'warning' as const },
  { key: 'silver', label: 'Silver', color: 'default' as const },
  { key: 'bronze', label: 'Bronze', color: 'default' as const },
  { key: 'new', label: 'New', color: 'info' as const },
];

export default function PipelinePage() {
  const { t } = useT();
  const navigate = useNavigate();
  const [data, setData] = useState<Pipeline | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setError(null);
    api.get('/agencies/pipeline').then((r) => setData(r.data)).catch((e) => setError(errMsg(e)));
  };
  useEffect(() => { load(); }, []);

  if (error && !data) return <LoadError what="the pipeline" error={error} onRetry={load} />;
  if (!data) return <LinearProgress />;
  const max = Math.max(1, ...STAGE_ORDER.map((s) => data.stages[s.key] ?? 0));

  return (
    <Box>
      <Typography variant="h5" fontWeight={700} mb={0.5}>
        {t('page.pipeline')}
      </Typography>
      <Typography variant="caption" color="text.secondary">
        {t('pip.totalPrefix')} {data.total.toLocaleString()} {t('pip.totalUnit')} {t('pip.totalSuffix')}
      </Typography>

      <Grid container spacing={2} mt={0.5}>
        {/* funnel by stage */}
        <Grid item xs={12} md={7}>
          <Paper sx={{ p: 2 }}>
            <Typography variant="subtitle1" fontWeight={700} mb={2}>
              {t('pl.stage')}
            </Typography>
            <Stack spacing={1.5}>
              {STAGE_ORDER.map((s) => {
                const n = data.stages[s.key] ?? 0;
                return (
                  // คลิก stage → ไปหน้า agencies กรอง stage นั้น (ดูรายชื่อ + ค้นหาต่อได้)
                  <Box key={s.key} onClick={() => n && navigate(`/agencies?stage=${s.key}`)}
                    sx={{ cursor: n ? 'pointer' : 'default', '&:hover': n ? { opacity: 0.75 } : {} }}>
                    <Stack direction="row" justifyContent="space-between" mb={0.3}>
                      <Typography variant="body2" fontWeight={600}>{t('st.' + s.key)}</Typography>
                      <Typography variant="body2" color="text.secondary">{n.toLocaleString()}</Typography>
                    </Stack>
                    <Box sx={{ height: 22, bgcolor: '#f0f0f0', borderRadius: 1, overflow: 'hidden' }}>
                      <Box sx={{ height: '100%', width: `${(n / max) * 100}%`, bgcolor: s.color, borderRadius: 1, minWidth: n ? 4 : 0 }} />
                    </Box>
                  </Box>
                );
              })}
            </Stack>
          </Paper>
        </Grid>

        {/* tier distribution */}
        <Grid item xs={12} md={5}>
          <Paper sx={{ p: 2, height: '100%' }}>
            <Typography variant="subtitle1" fontWeight={700} mb={2}>
              {t('pl.tier')}
            </Typography>
            <Stack spacing={1.5}>
              {TIER_ORDER.map((t) => (
                <Stack key={t.key} direction="row" alignItems="center" justifyContent="space-between">
                  <Chip size="small" color={t.color} label={t.label} sx={{ minWidth: 90 }} />
                  <Typography variant="h6" fontWeight={700}>{(data.tiers[t.key] ?? 0).toLocaleString()}</Typography>
                </Stack>
              ))}
            </Stack>
            <Typography variant="caption" color="text.secondary" sx={{ mt: 2, display: 'block' }}>
              {t('pl.tierFreq')}
            </Typography>
          </Paper>
        </Grid>
      </Grid>
    </Box>
  );
}
