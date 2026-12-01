import { useCallback, useEffect, useState } from 'react';
import { Box, Button, CircularProgress, Grid, Paper, Stack, Typography } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import MgmtNav from './MgmtNav';
import AssignTaskWizard from './AssignTaskWizard';
import { BIG, WORKLOAD, shownStatus, tasksOf } from './mgmt';
import { formatDate } from '../../utils/format';
import LoadError from '../../components/LoadError';

interface Task { id: string; title: string; status: string; assignee?: string | null; dueDate?: string | null; overdueDays: number; unitNo?: string | null; projectName?: string | null }
interface Member { employeeId: string; name: string; active: number; overdue: number; workload: string }
interface Dash { date: string; kpi: { today: number; dueSoon: number; overdue: number; awaiting: number }; urgent: Task[]; team: Member[] }

const KPIS = [
  { key: 'today', label: 'Due today', color: '#2563EB', filter: 'today' },
  { key: 'dueSoon', label: 'Due soon (within 2 days)', color: '#EA580C', filter: 'all' },
  { key: 'overdue', label: 'Overdue', color: '#DC2626', filter: 'overdue' },
  { key: 'awaiting', label: 'Waiting for approval', color: '#7C3AED', filter: 'awaiting' },
] as const;

export default function ManagementDashboard() {
  const [d, setD] = useState<Dash | null>(null);
  const [open, setOpen] = useState(false);
  const nav = useNavigate();

  const [loadError, setLoadError] = useState('');
  const load = useCallback(() => {
    setLoadError('');
    api.get<Dash>('/management/dashboard').then((r) => setD(r.data)).catch((e) => setLoadError(errMsg(e)));
  }, []);
  useEffect(() => { load(); }, [load]);

  const today = formatDate(new Date(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const bigBtn = { minHeight: BIG.btnHeight, fontSize: BIG.body, fontWeight: 700, textTransform: 'none' as const, borderRadius: 2 };

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} gap={2} mb={2}>
        <Box>
          <Typography sx={{ fontSize: BIG.title, fontWeight: 800 }}>Management</Typography>
          <Typography sx={{ fontSize: BIG.body }} color="text.secondary">{today}</Typography>
        </Box>
        <Button variant="contained" onClick={() => setOpen(true)} sx={{ ...bigBtn, px: 4, fontSize: 20 }}>
          + Assign a new task
        </Button>
      </Stack>

      <MgmtNav />

      {loadError && !d ? <LoadError what="the management dashboard" error={loadError} onRetry={load} />
        : !d ? <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}><CircularProgress /></Box> : (
        <>
          {/* 4 กล่องใหญ่ */}
          <Grid container spacing={2} mb={4}>
            {KPIS.map((k) => (
              <Grid item xs={12} sm={6} md={3} key={k.key}>
                <Paper
                  onClick={() => nav(`/management/tasks?filter=${k.filter}`)}
                  sx={{ p: 3, textAlign: 'center', cursor: 'pointer', borderTop: `8px solid ${k.color}`, borderRadius: 2,
                        '&:hover': { boxShadow: 6 } }}>
                  <Typography sx={{ fontSize: 52, fontWeight: 900, color: k.color, lineHeight: 1.1 }}>
                    {d.kpi[k.key as keyof typeof d.kpi]}
                  </Typography>
                  <Typography sx={{ fontSize: BIG.body, fontWeight: 700, mt: 0.5 }}>{k.label}</Typography>
                </Paper>
              </Grid>
            ))}
          </Grid>

          <Grid container spacing={3}>
            {/* งานที่ต้องจัดการด่วน */}
            <Grid item xs={12} md={7}>
              <Typography sx={{ fontSize: BIG.sub, fontWeight: 800, mb: 1.5 }}>Needs your attention</Typography>
              <Stack spacing={1.5}>
                {d.urgent.length === 0 && (
                  <Paper sx={{ p: 3 }}><Typography sx={{ fontSize: BIG.body }} color="text.secondary">Nothing urgent right now.</Typography></Paper>
                )}
                {d.urgent.map((t) => {
                  const st = shownStatus(t);
                  return (
                    <Paper key={t.id} sx={{ p: 2.5, borderLeft: `8px solid ${st.bg}`, borderRadius: 2 }}>
                      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={1.5} alignItems={{ sm: 'center' }}>
                        <Box sx={{ minWidth: 0 }}>
                          <Typography sx={{ fontSize: BIG.body, fontWeight: 800 }}>
                            {t.title}{t.unitNo ? ` — ${t.unitNo}` : ''}
                          </Typography>
                          <Typography sx={{ fontSize: 16 }} color="text.secondary">
                            Responsible: {t.assignee ?? '—'}
                          </Typography>
                          <Box sx={{ display: 'inline-block', mt: 0.75, px: 1.5, py: 0.4, borderRadius: 1.5, bgcolor: st.bg, color: st.color }}>
                            <Typography sx={{ fontSize: 15, fontWeight: 800 }}>
                              {st.label}{t.overdueDays > 0 ? ` — ${t.overdueDays} day${t.overdueDays > 1 ? 's' : ''}` : ''}
                            </Typography>
                          </Box>
                        </Box>
                        <Button variant="contained" onClick={() => nav(`/management/tasks/${t.id}`)}
                          sx={{ ...bigBtn, flexShrink: 0, px: 3 }}>
                          {t.status === 'submitted' ? 'Review the work' : 'Open the task'}
                        </Button>
                      </Stack>
                    </Paper>
                  );
                })}
              </Stack>
            </Grid>

            {/* สถานะทีมวันนี้ */}
            <Grid item xs={12} md={5}>
              <Typography sx={{ fontSize: BIG.sub, fontWeight: 800, mb: 1.5 }}>Team today</Typography>
              <Paper sx={{ p: 1 }}>
                <Stack divider={<Box sx={{ borderBottom: '1px solid', borderColor: 'divider' }} />}>
                  {d.team.map((m) => {
                    const w = WORKLOAD[m.workload] ?? WORKLOAD.normal;
                    return (
                      <Box key={m.employeeId} role="button" tabIndex={0} onClick={() => nav(tasksOf(m, 'open'))}
                        onKeyDown={(e) => { if (e.key === 'Enter') nav(tasksOf(m, 'open')); }}
                        sx={{ p: 2, cursor: 'pointer', borderRadius: 1.5, '&:hover': { bgcolor: 'action.hover' } }}>
                        <Typography sx={{ fontSize: BIG.body, fontWeight: 800 }}>{m.name}</Typography>
                        <Typography sx={{ fontSize: 16 }}>
                          {m.active} task(s) in hand{m.overdue > 0 ? ` · ${m.overdue} overdue` : ' · nothing overdue'}
                        </Typography>
                        <Typography sx={{ fontSize: 16, fontWeight: 800, color: w.color }}>{w.label}</Typography>
                      </Box>
                    );
                  })}
                  {d.team.length === 0 && <Box sx={{ p: 2 }}><Typography sx={{ fontSize: BIG.body }} color="text.secondary">No team members found.</Typography></Box>}
                </Stack>
              </Paper>
            </Grid>
          </Grid>
        </>
      )}

      <AssignTaskWizard open={open} onClose={() => setOpen(false)} onDone={load} />
    </Box>
  );
}
