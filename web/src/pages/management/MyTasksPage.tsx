import { useCallback, useEffect, useState } from 'react';
import { Box, Button, Grid, Paper, Stack, Typography } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import AddTaskDialog from '../../components/AddTaskDialog';
import EmptyState from '../../components/EmptyState';
import LoadError from '../../components/LoadError';
import { ListSkeleton } from '../../components/Skeletons';
import { PrivateTaskChip } from '../../components/task/TaskVisibility';
import { formatDate } from '../../utils/format';
import { businessToday } from '../../utils/today';
import MgmtNav from './MgmtNav';
import { BIG, dueText, shownStatus } from './mgmt';
import { planGroups } from './taskPlan';

interface Task {
  id: string; title: string; status: string; dueDate?: string | null; overdueDays: number;
  projectName?: string | null; unitNo?: string | null; customerName?: string | null;
  agencyName?: string | null; teamRequest?: boolean; assignedBy?: string | null; visibility?: string;
}

/** ปุ่มดำเนินการหลัก "ปุ่มเดียว" ตามสถานะ */
function mainAction(status: string) {
  if (status === 'pending') return 'Start working';
  if (status === 'in_progress' || status === 'waiting') return 'Open and continue';
  return 'See the task';
}

/**
 * My task plan (owner, 2026-12-08: the box before Home on the Management row): everything the person
 * signed in still has to do, by when, and a button to add to it. Open to everybody - the server
 * answers with their own tasks only.
 */
export default function MyTasksPage() {
  const [rows, setRows] = useState<Task[] | null>(null);
  const [adding, setAdding] = useState(false);
  const nav = useNavigate();
  const [loadError, setLoadError] = useState('');
  const load = useCallback(() => {
    setLoadError('');
    api.get<Task[]>('/management/my-tasks').then((r) => setRows(r.data)).catch((e) => { setRows([]); setLoadError(errMsg(e)); });
  }, []);
  useEffect(() => { load(); }, [load]);

  const bigBtn = { minHeight: BIG.btnHeight, fontSize: BIG.body, fontWeight: 700, textTransform: 'none' as const, borderRadius: 2 };
  const today = formatDate(new Date(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} gap={2} mb={2}>
        <Box>
          <Typography component="h1" sx={{ fontSize: BIG.title, fontWeight: 800 }}>My task plan</Typography>
          <Typography sx={{ fontSize: BIG.body }} color="text.secondary">{today}</Typography>
        </Box>
        <Button variant="contained" onClick={() => setAdding(true)} sx={{ ...bigBtn, px: 4, fontSize: 20 }}>+ Add to my plan</Button>
      </Stack>

      <MgmtNav />

      {loadError ? <LoadError what="your tasks" error={loadError} onRetry={load} />
        : !rows ? <Paper><ListSkeleton rows={4} /></Paper>
          : rows.length === 0 ? (
            <Paper>
              <EmptyState title="You have no tasks left" message="Add what you plan to do, and choose who can see it."
                createLabel="Add to my plan" onCreate={() => setAdding(true)} />
            </Paper>
          ) : (
            <Stack spacing={3}>
              {planGroups(rows, businessToday()).map((g) => (
                <Box key={g.key} component="section" aria-label={g.label}>
                  <Typography component="h2" sx={{ fontSize: BIG.sub, fontWeight: 800, mb: 1, color: g.key === 'overdue' ? 'error.main' : 'text.primary' }}>
                    {g.label} ({g.tasks.length})
                  </Typography>
                  <Stack spacing={1.5}>
                    {g.tasks.map((t) => {
                      const st = shownStatus(t);
                      return (
                        <Paper key={t.id} sx={{ p: 2.5, borderLeft: `8px solid ${st.bg}`, borderRadius: 2 }}>
                          <Grid container spacing={1.5} alignItems="center">
                            <Grid item xs={12} md={6}>
                              <Typography sx={{ fontSize: BIG.body, fontWeight: 800, overflowWrap: 'anywhere' }}>{t.title}</Typography>
                              <Typography sx={{ fontSize: 16 }} color="text.secondary">
                                {[t.teamRequest ? 'Agency request' : '', t.agencyName, t.projectName, t.unitNo, t.customerName, t.assignedBy ? `from ${t.assignedBy}` : ''].filter(Boolean).join(' · ') || '—'}
                              </Typography>
                              <PrivateTaskChip visibility={t.visibility} />
                            </Grid>
                            <Grid item xs={12} md={3}>
                              <Typography sx={{ fontSize: 17, fontWeight: 700 }}>{dueText(t.dueDate, t.overdueDays)}</Typography>
                              <Box sx={{ display: 'inline-block', px: 1.25, py: 0.4, mt: 0.5, borderRadius: 1.5, bgcolor: st.bg, color: st.color }}>
                                <Typography sx={{ fontSize: 15, fontWeight: 800 }}>{st.label}</Typography>
                              </Box>
                            </Grid>
                            <Grid item xs={12} md={3}>
                              <Button fullWidth variant="outlined" sx={{ ...bigBtn, borderWidth: 2, '&:hover': { borderWidth: 2 } }} onClick={() => nav(`/management/tasks/${t.id}`)}>
                                {mainAction(t.status)}
                              </Button>
                            </Grid>
                          </Grid>
                        </Paper>
                      );
                    })}
                  </Stack>
                </Box>
              ))}
            </Stack>
          )}

      <AddTaskDialog open={adding} onClose={() => setAdding(false)} onCreated={load} originLabel="my plan" />
    </Box>
  );
}
