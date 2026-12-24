import { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, CircularProgress, Link, Paper, Stack, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import LoadError from '../components/LoadError';
import { PlanChip } from '../components/MarketingApprovalPanel';
import { formatDateTime } from '../utils/format';
import { usePageState } from '../hooks/usePageState';

/**
 * Marketing Center → Ad Drafts (2026-11-27, Meta Ads Management Center phase 3).
 *
 * A campaign, its ad set and its ads, written here first. Each draft needs a manager (step 1) and a
 * super admin (step 2) before it can be published; publishing is phase 4, and every ad it creates
 * at Meta starts PAUSED.
 */
interface Row {
  id: string; name: string; objective: string; ads: number; dailyBudget: number | null; lifetimeBudget: number | null;
  state: string; version: number; createdBy: string; updatedAt: string; waitingStep: number | null; canDecide: boolean;
}
interface Waiting { budgets: { id: string; title: string; step: number }[]; drafts: { id: string; title: string; step: number }[] }

const TABS = [['all', 'All'], ['draft', 'Draft'], ['pending', 'Waiting'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['published', 'Published'], ['archived', 'Archived']] as const;
const OBJECTIVE: Record<string, string> = { OUTCOME_LEADS: 'Leads', OUTCOME_TRAFFIC: 'Traffic', OUTCOME_AWARENESS: 'Awareness', OUTCOME_ENGAGEMENT: 'Engagement' };
const baht = (v: number | null) => (v == null ? null : `฿${v.toLocaleString('en-US', { maximumFractionDigits: 0 })}`);

export default function AdDraftsPage() {
  const nav = useNavigate();
  const [tab, setTab] = usePageState<string>('adDrafts.state', 'all', { url: 'state' });
  const [rows, setRows] = useState<Row[] | null>(null);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setError(''); setRows(null);
    api.get<{ drafts: Row[] }>('/marketing-center/drafts', { params: { state: tab } }).then((r) => setRows(r.data.drafts)).catch((e) => setError(errMsg(e)));
    api.get<Waiting>('/marketing-center/approvals/waiting').then((r) => setWaiting(r.data)).catch(() => setWaiting(null));
  }, [tab]);
  useEffect(load, [load]);

  const mine = (waiting?.drafts.length ?? 0) + (waiting?.budgets.length ?? 0);

  return (
    <Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} gap={1} mb={2}>
        <Box>
          <Typography variant="h5" fontWeight={700}>Ad Drafts</Typography>
          <Typography variant="body2" color="text.secondary">
            Campaigns written here first. Every draft needs step 1 (a manager) and step 2 (a super admin); nothing reaches Meta from this page.
          </Typography>
        </Box>
        <Button variant="contained" onClick={() => nav('/marketing/drafts/new')}>New draft</Button>
      </Stack>

      {!!mine && (
        <Alert severity="info" sx={{ mb: 2 }}>
          <Typography variant="body2" fontWeight={600} mb={0.5}>Waiting for you</Typography>
          {waiting!.drafts.map((d) => (
            <div key={d.id}><Link component={RouterLink} to={`/marketing/drafts/${d.id}`}>{d.title}</Link> — step {d.step}</div>
          ))}
          {waiting!.budgets.map((b) => (
            <div key={b.id}><Link component={RouterLink} to="/marketing/budgets">Budget {b.title}</Link> — step {b.step}</div>
          ))}
        </Alert>
      )}

      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" sx={{ mb: 1 }}>
        {TABS.map(([v, l]) => <Tab key={v} value={v} label={l} />)}
      </Tabs>
      {error && <LoadError what="ad drafts" error={error} onRetry={load} />}
      {!rows && !error && <CircularProgress size={24} />}
      {rows && !rows.length && <Alert severity="info">No drafts here.</Alert>}
      {rows && !!rows.length && (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Campaign</TableCell>
                <TableCell>Objective</TableCell>
                <TableCell align="right">Budget</TableCell>
                <TableCell align="right">Ads</TableCell>
                <TableCell>Where it is</TableCell>
                <TableCell>Changed</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => nav(`/marketing/drafts/${r.id}`)}>
                  <TableCell>
                    <Typography variant="body2" fontWeight={600}>{r.name}</Typography>
                    <Typography variant="caption" color="text.secondary">by {r.createdBy} · v{r.version}</Typography>
                  </TableCell>
                  <TableCell>{OBJECTIVE[r.objective] ?? r.objective}</TableCell>
                  <TableCell align="right">{baht(r.dailyBudget) ? `${baht(r.dailyBudget)}/day` : baht(r.lifetimeBudget) ? `${baht(r.lifetimeBudget)} total` : '—'}</TableCell>
                  <TableCell align="right">{r.ads}</TableCell>
                  <TableCell><PlanChip state={r.state} step={r.waitingStep} /></TableCell>
                  <TableCell>{formatDateTime(r.updatedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      )}
    </Box>
  );
}
