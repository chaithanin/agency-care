import { useCallback, useEffect, useState } from 'react';
import { Avatar, Box, Button, ButtonBase, Grid, Paper, Stack, Typography } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import MgmtNav from './MgmtNav';
import AssignTaskWizard from './AssignTaskWizard';
import { BIG, WORKLOAD, tasksOf } from './mgmt';
import EmptyState from '../../components/EmptyState';
import LoadError from '../../components/LoadError';
import { CardSkeleton } from '../../components/Skeletons';

interface Member {
  employeeId: string; name: string; position: string;
  active: number; today: number; overdue: number; waiting: number; workload: string;
}

export default function TeamPage() {
  const [rows, setRows] = useState<Member[] | null>(null);
  const [open, setOpen] = useState(false);
  const nav = useNavigate();

  const [loadError, setLoadError] = useState('');
  const load = useCallback(() => {
    setLoadError('');
    api.get<Member[]>('/management/team').then((r) => setRows(r.data)).catch((e) => { setRows([]); setLoadError(errMsg(e)); });
  }, []);
  useEffect(() => { load(); }, [load]);

  const bigBtn = { minHeight: BIG.btnHeight, fontSize: BIG.body, fontWeight: 700, textTransform: 'none' as const, borderRadius: 2 };

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Typography sx={{ fontSize: BIG.title, fontWeight: 800, mb: 2 }}>Team</Typography>
      <MgmtNav />

      {loadError ? <LoadError what="your team" error={loadError} onRetry={load} />
        : !rows ? (
        <Grid container spacing={2}>
          {[0, 1].map((i) => <Grid item xs={12} md={6} key={i}><CardSkeleton /></Grid>)}
        </Grid>
      ) : (
        <Grid container spacing={2}>
          {rows.map((m) => {
            const w = WORKLOAD[m.workload] ?? WORKLOAD.normal;
            return (
              <Grid item xs={12} md={6} key={m.employeeId}>
                <Paper sx={{ p: 3, borderRadius: 2, borderLeft: `10px solid ${w.color}` }}>
                  <Stack direction="row" spacing={2} alignItems="center" mb={2}>
                    <Avatar src={(m as { photoUrl?: string }).photoUrl || undefined} sx={{ width: 64, height: 64, fontSize: 24 }}>{m.name.slice(0, 2).toUpperCase()}</Avatar>
                    <Box>
                      <Typography sx={{ fontSize: 22, fontWeight: 800 }}>{m.name}</Typography>
                      <Typography sx={{ fontSize: 17 }} color="text.secondary">{m.position || '—'}</Typography>
                    </Box>
                  </Stack>

                  {/* Each number opens the tasks behind it (owner, 2026-12-01) - from there a task opens
                      to update its status or add a comment. */}
                  <Stack spacing={0.3} mb={2}>
                    {([
                      ['Tasks today', m.today, 'today'],
                      ['Overdue', m.overdue, 'overdue'],
                      ['Waiting for information', m.waiting, 'waiting'],
                      ['Total in hand', m.active, 'open'],
                    ] as const).map(([k, v, f]) => (
                      <ButtonBase key={k} disabled={!v} onClick={() => nav(tasksOf(m, f))}
                        aria-label={`${k}: ${v} - open these tasks of ${m.name}`}
                        sx={{ display: 'flex', justifyContent: 'space-between', width: '100%', px: 1, py: 0.5, mx: -1,
                              borderRadius: 1.5, textAlign: 'left', '&:hover': { bgcolor: 'action.hover' } }}>
                        <Typography sx={{ fontSize: BIG.body }}>{k}</Typography>
                        <Typography sx={{ fontSize: BIG.body, fontWeight: 800,
                          ...(v ? { color: 'primary.main', textDecoration: 'underline', textUnderlineOffset: 4 } : {}) }}>{v}</Typography>
                      </ButtonBase>
                    ))}
                  </Stack>

                  <Box sx={{ display: 'inline-block', px: 2, py: 0.7, borderRadius: 2, bgcolor: w.color, color: '#fff', mb: 2 }}>
                    <Typography sx={{ fontSize: 17, fontWeight: 800 }}>{w.label}</Typography>
                  </Box>

                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                    <Button fullWidth variant="outlined" sx={{ ...bigBtn, borderWidth: 2, '&:hover': { borderWidth: 2 } }}
                      onClick={() => nav(tasksOf(m, 'all'))}>See all tasks</Button>
                    <Button fullWidth variant="contained" sx={bigBtn} onClick={() => setOpen(true)}>Assign a task</Button>
                  </Stack>
                </Paper>
              </Grid>
            );
          })}
          {rows.length === 0 && (
            <Grid item xs={12}><Paper><EmptyState title="No team members yet" message="People who report to you will appear here." /></Paper></Grid>
          )}
        </Grid>
      )}

      <AssignTaskWizard open={open} onClose={() => setOpen(false)} onDone={load} />
    </Box>
  );
}
