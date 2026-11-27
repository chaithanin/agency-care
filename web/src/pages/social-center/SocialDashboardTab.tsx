import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Box, CircularProgress, Grid, Paper, Stack, Typography } from '@mui/material';
import { api, errMsg } from '../../api/client';
import LoadError from '../../components/LoadError';

/**
 * Social Center → Dashboard (2026-11-27, phase 4): the brief's headline numbers for the last 30
 * days. Every number opens the list behind it. "Completed" counts a person's confirmation for a
 * personal account and Meta's answer for a connected one - the Reports tab keeps the two apart.
 */
export interface Dash {
  from: string; to: string;
  accounts: { total: number; active: number; facebook: number; instagram: number; guided: number; official: number };
  postsAwaitingApproval: number; preparedToday: number;
  tasks: { total: number; completed: number; pending: number; needsAttention: number; cancelled: number; overdue: number; byStatus: Record<string, number> };
  byPlatform: { platform: string; total: number; completed: number; pending: number; needsAttention: number; byStatus: Record<string, number> }[];
  byStaff: { id: string; name: string; total: number; completed: number; pending: number; needsAttention: number; overdue: number; byStatus: Record<string, number> }[];
  byCampaign: { id: string; name: string; total: number; completed: number; pending: number; needsAttention: number; byStatus: Record<string, number> }[];
  completedByDay: { day: string; n: number }[];
}

/** One headline number; it always opens the list behind it. */
function NumberTile({ label, value, sub, to, tone }: { label: string; value: number; sub?: string; to: string; tone?: 'error' | 'warning' | 'success' }) {
  const nav = useNavigate();
  return (
    <Paper variant="outlined" onClick={() => nav(to)} role="link" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') nav(to); }}
      sx={{ p: 2, cursor: 'pointer', height: '100%', '&:hover': { borderColor: 'primary.main' } }}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="h5" fontWeight={700} color={tone ? `${tone}.main` : 'text.primary'}>{value.toLocaleString('en-US')}</Typography>
      {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
    </Paper>
  );
}

export default function SocialDashboardTab() {
  const [d, setD] = useState<Dash | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => { setError(''); api.get<Dash>('/social-center/dashboard').then((r) => setD(r.data)).catch((e) => setError(errMsg(e))); }, []);
  useEffect(load, [load]);
  if (error) return <LoadError what="the dashboard" error={error} onRetry={load} />;
  if (!d) return <CircularProgress size={24} />;
  return (
    <Box>
      <Typography variant="caption" color="text.secondary" display="block" mb={1}>Tasks from {d.from} to {d.to} (Bangkok), by intended time.</Typography>
      <Grid container spacing={1.5} mb={2}>
        <Grid item xs={6} md={3}><NumberTile label="Accounts registered" value={d.accounts.total} sub={`${d.accounts.active} active`} to="/social-center/accounts" /></Grid>
        <Grid item xs={6} md={3}><NumberTile label="Facebook · Instagram" value={d.accounts.facebook + d.accounts.instagram} sub={`${d.accounts.facebook} Facebook · ${d.accounts.instagram} Instagram`} to="/social-center/accounts" /></Grid>
        <Grid item xs={6} md={3}><NumberTile label="For guided publishing" value={d.accounts.guided} sub="Personal accounts, posted by a person" to="/social-center/accounts" /></Grid>
        <Grid item xs={6} md={3}><NumberTile label="Connected through Meta" value={d.accounts.official} sub="Pages and professional accounts" to="/social-center/accounts" /></Grid>
        <Grid item xs={6} md={3}><NumberTile label="Tasks prepared today" value={d.preparedToday} to="/social-center/workspace" /></Grid>
        <Grid item xs={6} md={3}><NumberTile label="Posts awaiting approval" value={d.postsAwaitingApproval} to="/social-center/approvals" tone={d.postsAwaitingApproval ? 'warning' : undefined} /></Grid>
        <Grid item xs={6} md={3}><NumberTile label="Completed" value={d.tasks.completed} sub={`of ${d.tasks.total} tasks`} to="/social-center/history" tone="success" /></Grid>
        <Grid item xs={6} md={3}><NumberTile label="Pending" value={d.tasks.pending} sub={d.tasks.overdue ? `${d.tasks.overdue} overdue` : undefined} to="/social-center/workspace" tone={d.tasks.overdue ? 'warning' : undefined} /></Grid>
        <Grid item xs={6} md={3}><NumberTile label="Failed / needs attention" value={d.tasks.needsAttention} to="/social-center/workspace" tone={d.tasks.needsAttention ? 'error' : undefined} /></Grid>
      </Grid>
      {!d.tasks.total && <Alert severity="info" sx={{ mb: 2 }}>No publishing tasks in these 30 days yet. Prepare a batch from an approved post on the Workspace tab.</Alert>}
      <Grid container spacing={2}>
        <Grid item xs={12} md={6} sx={{ minWidth: 0 }}>
          <Paper variant="outlined" sx={{ p: 2 }}>
            <Typography variant="subtitle2" fontWeight={700} mb={1}>Campaign activity</Typography>
            {!d.byCampaign.length && <Typography variant="body2" color="text.secondary">Nothing yet.</Typography>}
            {d.byCampaign.slice(0, 8).map((c) => (
              <Stack key={c.id} direction="row" justifyContent="space-between" py={0.5}><Typography variant="body2">{c.name}</Typography><Typography variant="body2" color="text.secondary">{c.completed}/{c.total} done{c.needsAttention ? ` · ${c.needsAttention} need attention` : ''}</Typography></Stack>
            ))}
          </Paper>
        </Grid>
        <Grid item xs={12} md={6} sx={{ minWidth: 0 }}>
          <Paper variant="outlined" sx={{ p: 2 }}>
            <Typography variant="subtitle2" fontWeight={700} mb={1}>Marketing staff activity</Typography>
            {!d.byStaff.length && <Typography variant="body2" color="text.secondary">Nothing yet.</Typography>}
            {d.byStaff.slice(0, 8).map((s) => (
              <Stack key={s.id} direction="row" justifyContent="space-between" py={0.5}><Typography variant="body2">{s.name}</Typography><Typography variant="body2" color="text.secondary">{s.completed}/{s.total} done{s.overdue ? ` · ${s.overdue} overdue` : ''}</Typography></Stack>
            ))}
          </Paper>
        </Grid>
      </Grid>
    </Box>
  );
}
