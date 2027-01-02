import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid, List, ListItemButton, ListItemText,
  MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import { api, errMsg } from '../../api/client';
import LoadError from '../../components/LoadError';
import { toast } from '../../components/toast';
import { useAuth } from '../../auth/AuthContext';
import { can } from '../../auth/roleAccess';
import { ExportOnly } from '../../auth/exportAccess';
import { saveAuthedFile } from '../../utils/download';
import { exportCsv } from '../../utils/csvExport';
import { formatDateTime } from '../../utils/format';
import { usePageState } from '../../hooks/usePageState';
import GuidedTaskDrawer, { STATUS_COLOR } from './GuidedTaskDrawer';
import StaffName from '../../components/StaffName';
import type { Account } from './SocialAccountsTab';

/**
 * Social Center → Workspace (2026-11-27, phase 3). A batch = one approved post prepared for a set
 * of accounts: one task per account, each with its own status. "User-confirmed published" is the
 * person's word with the post's link; it is never shown as if Meta had checked it.
 */
interface Counts { total: number; completed: number; pending: number; needsAttention: number; cancelled: number; byStatus: Record<string, number> }
interface Batch extends Counts { id: string; title: string; postTitle: string; intendedAt: string | null; createdAt: string; createdBy: string }
interface Task {
  id: string; platform: string; mode: string; status: string; statusLabel: string; error: string | null; overdue: boolean;
  account: { id: string; name: string; type: string | null }; assignee: { id: string; name: string } | null; intendedAt: string | null;
  confirmedAt: string | null; confirmedBy: string | null; evidenceUrl: string | null;
}
const STATUSES = [['', 'All'], ['open', 'Pending'], ['ready', 'Ready for manual publishing'], ['in_progress', 'In progress'], ['confirmed', 'User-confirmed published'], ['failed', 'Failed'], ['cancelled', 'Cancelled']] as const;

export default function SocialWorkspaceTab() {
  const { user } = useAuth();
  const manager = can(user, ['admin', 'super_admin', 'manager']);
  const [view, setView] = usePageState<'batches' | 'mine'>('socialWorkspace.view', manager ? 'batches' : 'mine');
  const [batches, setBatches] = useState<Batch[] | null>(null);
  const [current, setCurrent] = usePageState<string | null>('socialWorkspace.batch', null);
  const [tasks, setTasks] = useState<(Counts & { tasks: Task[] }) | null>(null);
  const [f, setF] = usePageState('socialWorkspace.filters', { status: '', platform: '' });
  const [error, setError] = useState('');
  const [openTask, setOpenTask] = useState<string | null>(null);
  const [prep, setPrep] = useState<{ postId: string; accounts: Account[]; groupIds: string[]; intendedAt: string; assigneeId: string } | null>(null);
  const [posts, setPosts] = useState<{ id: string; title: string; platforms: string[] }[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [groups, setGroups] = useState<{ id: string; name: string; accounts: number }[]>([]);
  const [staff, setStaff] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);

  const loadBatches = useCallback(() => {
    setError('');
    api.get<{ batches: Batch[] }>('/social-center/batches').then((r) => { setBatches(r.data.batches); setCurrent((c) => c ?? r.data.batches[0]?.id ?? null); }).catch((e) => setError(errMsg(e)));
  }, []);
  const loadTasks = useCallback(() => {
    if (view === 'batches' && !current) { setTasks(null); return; }
    const params: Record<string, string> = { ...(view === 'mine' ? { mine: 'true' } : { batchId: current! }) };
    if (f.status) params.status = f.status;
    if (f.platform) params.platform = f.platform;
    api.get('/social-center/tasks', { params }).then((r) => setTasks(r.data)).catch((e) => setError(errMsg(e)));
  }, [view, current, f]);
  useEffect(loadBatches, [loadBatches]);
  useEffect(loadTasks, [loadTasks]);
  const refresh = () => { loadBatches(); loadTasks(); };

  const openPrep = () => {
    setPrep({ postId: '', accounts: [], groupIds: [], intendedAt: '', assigneeId: '' });
    api.get('/social-center/approved-posts').then((r) => setPosts(r.data.posts)).catch(() => setPosts([]));
    api.get('/social-center/accounts', { params: { status: 'active' } }).then((r) => setAccounts(r.data.accounts)).catch(() => setAccounts([]));
    api.get('/social-center/groups').then((r) => setGroups(r.data.groups.filter((g: any) => !g.archived))).catch(() => setGroups([]));
    api.get('/social-center/staff').then((r) => setStaff(r.data.staff)).catch(() => setStaff([]));
  };
  const chosenPost = posts.find((p) => p.id === prep?.postId);
  const prepare = async () => {
    if (!prep) return;
    setBusy(true);
    try {
      const r = await api.post('/social-center/batches', {
        postId: prep.postId, accountIds: prep.accounts.map((a) => a.id), groupIds: prep.groupIds,
        intendedAt: prep.intendedAt ? new Date(`${prep.intendedAt}:00+07:00`).toISOString() : null, assigneeId: prep.assigneeId || null,
      });
      toast.success(`${r.data.tasks} tasks prepared: ${r.data.ready} ready, ${r.data.failed} need attention`);
      setPrep(null); setView('batches'); setCurrent(r.data.id); loadBatches();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const batch = batches?.find((b) => b.id === current);
  const csv = () => tasks && exportCsv(
    ['Account', 'Platform', 'Assigned to', 'Intended', 'Status', 'Confirmed by', 'Confirmed at', 'Post link', 'Problem'],
    tasks.tasks.map((t) => [t.account.name, t.platform, t.assignee?.name ?? '', t.intendedAt ? formatDateTime(t.intendedAt) : '', t.statusLabel, t.confirmedBy ?? '', t.confirmedAt ? formatDateTime(t.confirmedAt) : '', t.evidenceUrl ?? '', t.error ?? '']),
    'social-tasks',
  );
  const counts = useMemo(() => tasks && [
    ['Prepared', tasks.total, 'default'], ['Completed', tasks.completed, 'success'], ['Pending', tasks.pending, 'info'], ['Needs attention', tasks.needsAttention, 'error'], ['Cancelled', tasks.cancelled, 'default'],
  ] as const, [tasks]);

  return (
    <Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} mb={2} alignItems={{ sm: 'center' }}>
        <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)}>
          <ToggleButton value="mine">My tasks</ToggleButton>
          <ToggleButton value="batches">Batches</ToggleButton>
        </ToggleButtonGroup>
        <Box flex={1} />
        <Button variant="contained" onClick={openPrep}>Prepare a batch</Button>
      </Stack>
      {error && <LoadError what="the workspace" error={error} onRetry={refresh} />}

      <Grid container spacing={2}>
        {view === 'batches' && (
          <Grid item xs={12} md={4} sx={{ minWidth: 0 }}>
            <Paper variant="outlined">
              {!batches && <Box p={2}><CircularProgress size={22} /></Box>}
              {batches && !batches.length && <Box p={2}><Typography variant="body2" color="text.secondary">No batches yet.</Typography></Box>}
              <List dense disablePadding>
                {batches?.map((b) => (
                  <ListItemButton key={b.id} selected={b.id === current} onClick={() => setCurrent(b.id)}>
                    <ListItemText primary={b.title} secondary={`${b.completed}/${b.total} done${b.needsAttention ? ` · ${b.needsAttention} need attention` : ''} · ${formatDateTime(b.createdAt)}`} />
                  </ListItemButton>
                ))}
              </List>
            </Paper>
          </Grid>
        )}
        <Grid item xs={12} md={view === 'batches' ? 8 : 12} sx={{ minWidth: 0 }}>
          {view === 'batches' && batch && (
            <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1} flexWrap="wrap" gap={1}>
              <Box>
                <Typography variant="subtitle1" fontWeight={700}>{batch.title}</Typography>
                <Typography variant="caption" color="text.secondary">Post: {batch.postTitle} · by {batch.createdBy}{batch.intendedAt ? ` · for ${formatDateTime(batch.intendedAt)}` : ''}</Typography>
              </Box>
              <Stack direction="row" gap={0.5}>
                {!!batch.needsAttention && <Button size="small" disabled={busy} onClick={() => { setBusy(true); api.post(`/social-center/batches/${batch.id}/retry`).then((r) => { toast.success(`${r.data.fixed} of ${r.data.checked} ready now`); refresh(); }).catch((e) => toast.error(errMsg(e))).finally(() => setBusy(false)); }}>Retry failed</Button>}
                <ExportOnly>
                <Button size="small" onClick={csv}>CSV</Button>
                <Button size="small" onClick={() => saveAuthedFile(`/social-center/batches/${batch.id}/export.xlsx`, `social-batch-${batch.createdAt.slice(0, 10)}.xlsx`).catch((e) => toast.error(errMsg(e)))}>Excel</Button>
                </ExportOnly>
              </Stack>
            </Stack>
          )}
          {counts && <Stack direction="row" gap={1} mb={1.5} flexWrap="wrap">{counts.map(([l, n, c]) => <Chip key={l} color={c} variant={n ? 'filled' : 'outlined'} label={`${l} ${n}`} />)}</Stack>}
          <Stack direction="row" gap={1} mb={1.5} flexWrap="wrap">
            <TextField size="small" select label="Status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} sx={{ minWidth: 220 }}>
              {STATUSES.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
            </TextField>
            <TextField size="small" select label="Platform" value={f.platform} onChange={(e) => setF({ ...f, platform: e.target.value })} sx={{ minWidth: 140 }}>
              <MenuItem value="">All</MenuItem><MenuItem value="facebook">Facebook</MenuItem><MenuItem value="instagram">Instagram</MenuItem>
            </TextField>
          </Stack>
          {tasks && !tasks.tasks.length && <Alert severity="info">{view === 'mine' ? 'Nothing assigned to you here.' : 'No tasks match.'}</Alert>}
          {tasks && !!tasks.tasks.length && (
            <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead><TableRow><TableCell>Account</TableCell><TableCell>Platform</TableCell><TableCell>Assigned to</TableCell><TableCell>Intended</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                <TableBody>
                  {tasks.tasks.map((t) => (
                    <TableRow key={t.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpenTask(t.id)}>
                      <TableCell><Typography variant="body2" fontWeight={600}>{t.account.name}</Typography>{t.error && <Typography variant="caption" color="error">{t.error}</Typography>}</TableCell>
                      <TableCell>{t.platform === 'instagram' ? 'Instagram' : 'Facebook'}</TableCell>
                      <TableCell>{t.assignee ? <StaffName name={t.assignee.name} userId={t.assignee.id} inline variant="body2" /> : '—'}</TableCell>
                      <TableCell>{t.intendedAt ? formatDateTime(t.intendedAt) : '—'}{t.overdue && <Chip size="small" color="error" variant="outlined" label="Overdue" sx={{ ml: 0.5 }} />}</TableCell>
                      <TableCell><Chip size="small" color={STATUS_COLOR[t.status] ?? 'default'} label={t.statusLabel} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Paper>
          )}
        </Grid>
      </Grid>

      <GuidedTaskDrawer taskId={openTask} onClose={() => setOpenTask(null)} onChanged={refresh} />

      <Dialog open={!!prep} onClose={() => setPrep(null)} fullWidth maxWidth="sm">
        <DialogTitle>Prepare a batch</DialogTitle>
        <DialogContent>
          {prep && (
            <Stack gap={2} mt={1}>
              <TextField size="small" select label="Approved post" value={prep.postId} onChange={(e) => setPrep({ ...prep, postId: e.target.value })}
                helperText={!posts.length ? 'No post is approved yet. A post needs both approval steps first.' : undefined}>
                {posts.map((p) => <MenuItem key={p.id} value={p.id}>{p.title} ({p.platforms.join(', ')})</MenuItem>)}
              </TextField>
              <TextField size="small" select label="Groups" SelectProps={{ multiple: true }} value={prep.groupIds} onChange={(e) => setPrep({ ...prep, groupIds: e.target.value as unknown as string[] })}>
                {groups.map((g) => <MenuItem key={g.id} value={g.id}>{g.name} ({g.accounts})</MenuItem>)}
              </TextField>
              <Autocomplete multiple size="small" options={accounts.filter((a) => !chosenPost || chosenPost.platforms.includes(a.platform))} value={prep.accounts}
                getOptionLabel={(a) => `${a.platform === 'instagram' ? 'IG' : 'FB'} · ${a.name}${a.connectionType === 'meta' ? ' (through Meta)' : ''}`} isOptionEqualToValue={(a, b) => a.id === b.id}
                onChange={(_, v) => setPrep({ ...prep, accounts: v })} renderInput={(params) => <TextField {...params} label="And/or single accounts" />} />
              <Stack direction="row" gap={1}>
                <Button size="small" onClick={() => setPrep({ ...prep, accounts: accounts.filter((a) => !chosenPost || chosenPost.platforms.includes(a.platform)) })}>Select every account</Button>
                <Button size="small" onClick={() => setPrep({ ...prep, accounts: [] })}>Clear</Button>
              </Stack>
              <TextField size="small" type="datetime-local" label="Intended time (Bangkok, optional)" InputLabelProps={{ shrink: true }} value={prep.intendedAt} onChange={(e) => setPrep({ ...prep, intendedAt: e.target.value })} />
              <TextField size="small" select label="Assign every task to (optional)" value={prep.assigneeId} onChange={(e) => setPrep({ ...prep, assigneeId: e.target.value })}
                helperText="Empty: each account's own assignee.">
                <MenuItem value="">Each account's assignee</MenuItem>{staff.map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
              </TextField>
              <Alert severity="info">Each account gets its own task. A personal account is published by hand by the person assigned, who confirms with the post's link. A Page or professional account connected through Meta is queued and published by Meta at the intended time.</Alert>
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPrep(null)}>Cancel</Button>
          <Button variant="contained" disabled={busy || !prep?.postId || !(prep.accounts.length || prep.groupIds.length)} onClick={prepare}>Prepare</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
