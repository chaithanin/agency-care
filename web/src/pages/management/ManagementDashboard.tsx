import { useCallback, useEffect, useState } from 'react';
import { Box, Button, CircularProgress, Grid, Paper, Stack, Typography } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import MgmtNav from './MgmtNav';
import AssignTaskWizard from './AssignTaskWizard';
import { BIG, LATE_TEXT, WORKLOAD, tasksOf, type TaskRow } from './mgmt';
import { formatDate } from '../../utils/format';
import { businessToday, shiftYmd } from '../../utils/today';
import LoadError from '../../components/LoadError';
import MgmtResults from './MgmtResults';
import { ChipCounts, useMgmtSearch } from './MgmtSearchBar';
import { carrySearch, pickCounts, picked, type PickCounts } from './mgmtSearch';
import TaskCard, { Face } from './TaskCard';
import TaskQuick from './TaskQuick';
import { useAuth } from '../../auth/AuthContext';
import { ADMIN_ROLES, can } from '../../auth/roleAccess';

interface Member { employeeId: string; name: string; position?: string; photoUrl?: string | null; active: number; overdue: number; workload: string }
interface Dash { date: string; kpi: { today: number; dueSoon: number; overdue: number; awaiting: number }; urgent: TaskRow[]; team: Member[] }

const KPIS = [
  { key: 'today', label: 'Due today', color: '#2563EB', filter: 'today' },
  // the days it counts: tomorrow and the day after (management.service.ts `dashboard`)
  { key: 'dueSoon', label: 'Due soon (within 2 days)', color: '#EA580C', filter: 'open', days: [1, 2] },
  { key: 'overdue', label: 'Overdue', color: '#DC2626', filter: 'overdue' },
  { key: 'awaiting', label: 'Waiting for approval', color: '#7C3AED', filter: 'awaiting' },
] as const;
const kpiLink = (k: (typeof KPIS)[number]) => `/management/tasks?${new URLSearchParams({
  filter: k.filter, ...('days' in k ? { from: shiftYmd(businessToday(), k.days[0]), to: shiftYmd(businessToday(), k.days[1]) } : {}),
})}`;
const VIEWS = [['All tasks as a list', ''], ['Calendar', '?view=calendar'], ['Pipeline', '?view=pipeline'], ["Sellers' tasks", '?filter=sellers']] as const;

/**
 * Home: where Management stands today - or, while something is searched, what was found everywhere.
 * The chips (owner, 2026-12-29) narrow the urgent tasks, and the tasks found; the four numbers and the
 * team are counted as always, and the buttons under them open All tasks with the chips still on.
 */
export default function ManagementDashboard() {
  const [d, setD] = useState<Dash | null>(null);
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const { search, searching } = useMgmtSearch();
  // the counts of the tasks found by a search, from the server (MgmtResults)
  const [foundChips, setFoundChips] = useState<PickCounts | null>(null);
  const { user } = useAuth();

  const [loadError, setLoadError] = useState('');
  const load = useCallback(() => {
    setLoadError('');
    api.get<Dash>('/management/dashboard').then((r) => setD(r.data)).catch((e) => setLoadError(errMsg(e)));
  }, []);
  useEffect(() => { load(); }, [load]);

  const today = formatDate(new Date(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const bigBtn = { minHeight: BIG.btnHeight, fontSize: BIG.body, fontWeight: 700, textTransform: 'none' as const, borderRadius: 2 };
  // the urgent tasks are all here already: the chips narrow and count them in the page
  const urgent = d ? picked(d.urgent, search) : [];
  const chipCounts = searching ? foundChips : d ? pickCounts(d.urgent, search) : null;

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} gap={2} mb={2}>
        <Box>
          <Typography component="h1" sx={{ fontSize: BIG.title, fontWeight: 800 }}>Management</Typography>
          <Typography sx={{ fontSize: BIG.body }} color="text.secondary">{today}</Typography>
        </Box>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
          {/* the managers' day, printable (owner, 2026-12-10); the report reads every manager's tasks and calls, so management only */}
          {can(user, ADMIN_ROLES) && (
            <Button variant="outlined" onClick={() => nav('/management/daily-report')} sx={{ ...bigBtn, px: 4, fontSize: 20, borderWidth: 2, '&:hover': { borderWidth: 2 } }}>
              Make report
            </Button>
          )}
          <Button variant="contained" onClick={() => setOpen(true)} sx={{ ...bigBtn, px: 4, fontSize: 20 }}>
            + Assign a new task
          </Button>
        </Stack>
      </Stack>

      <ChipCounts.Provider value={chipCounts}><MgmtNav /></ChipCounts.Provider>

      {searching ? <MgmtResults search={search} onCounts={setFoundChips} /> : loadError && !d ? <LoadError what="the management dashboard" error={loadError} onRetry={load} />
        : !d ? <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}><CircularProgress /></Box> : (
        <>
          <Grid container spacing={2} mb={2}>
            {KPIS.map((k) => (
              <Grid item xs={6} md={3} key={k.key}>
                <Paper
                  component="button" type="button" onClick={() => nav(kpiLink(k))} aria-label={`${k.label}: ${d.kpi[k.key]}. Open these tasks`}
                  sx={{ p: { xs: 2, sm: 3 }, textAlign: 'center', cursor: 'pointer', width: '100%', height: '100%', font: 'inherit', color: 'inherit', border: 'none', borderTop: `8px solid ${k.color}`, borderRadius: 2,
                        '&:hover': { boxShadow: 6 }, '&:focus-visible': { outline: '3px solid', outlineColor: 'primary.main' } }}>
                  <Typography sx={{ fontSize: 52, fontWeight: 900, color: k.color, lineHeight: 1.1 }}>
                    {d.kpi[k.key as keyof typeof d.kpi]}
                  </Typography>
                  <Typography sx={{ fontSize: BIG.body, fontWeight: 700, mt: 0.5 }}>{k.label}</Typography>
                </Paper>
              </Grid>
            ))}
          </Grid>

          <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center" mb={4}>
            <Typography sx={{ fontSize: BIG.body, fontWeight: 700 }}>See the tasks as</Typography>
            {VIEWS.map(([label, query]) => (
              <Button key={label} variant="outlined" onClick={() => nav(carrySearch(`/management/tasks${query}`, search))} sx={{ ...bigBtn, px: 2.5, borderWidth: 2, '&:hover': { borderWidth: 2 } }}>{label}</Button>
            ))}
          </Stack>

          <Grid container spacing={3}>
            {/* งานที่ต้องจัดการด่วน */}
            <Grid item xs={12} lg={8}>
              <Typography sx={{ fontSize: BIG.sub, fontWeight: 800, mb: 1.5 }}>Needs your attention</Typography>
              <Stack spacing={1.5}>
                {d.urgent.length === 0 && (
                  <Paper sx={{ p: 3 }}><Typography sx={{ fontSize: BIG.body }} color="text.secondary">Nothing urgent right now.</Typography></Paper>
                )}
                {d.urgent.length > 0 && urgent.length === 0 && (
                  <Paper sx={{ p: 3 }}>
                    <Typography sx={{ fontSize: BIG.body }} color="text.secondary">
                      {d.urgent.length} urgent task{d.urgent.length === 1 ? '' : 's'}, none of the topic and kind picked.
                    </Typography>
                  </Paper>
                )}
                {urgent.map((t) => <TaskCard key={t.id} t={t} action={t.status === 'submitted' ? 'Review' : 'Open'} extra={<TaskQuick t={t} onChanged={load} />} onChanged={load} />)}
              </Stack>
            </Grid>

            {/* สถานะทีมวันนี้ */}
            <Grid item xs={12} lg={4}>
              <Typography sx={{ fontSize: BIG.sub, fontWeight: 800, mb: 1.5 }}>Team today</Typography>
              <Paper sx={{ p: 1 }}>
                <Stack divider={<Box sx={{ borderBottom: '1px solid', borderColor: 'divider' }} />}>
                  {d.team.map((m) => {
                    const w = WORKLOAD[m.workload] ?? WORKLOAD.normal;
                    return (
                      <Box key={m.employeeId} role="button" tabIndex={0} onClick={() => nav(tasksOf(m, 'open'))}
                        onKeyDown={(e) => { if (e.key === 'Enter') nav(tasksOf(m, 'open')); }}
                        sx={{ p: 2, cursor: 'pointer', borderRadius: 1.5, display: 'flex', gap: 1.5, alignItems: 'center', '&:hover': { bgcolor: 'action.hover' } }}>
                        <Face name={m.name} photoUrl={m.photoUrl} size={56} />
                        <Box sx={{ minWidth: 0 }}>
                          <Typography sx={{ fontSize: BIG.body, fontWeight: 800 }}>{m.name}</Typography>
                          <Typography sx={{ fontSize: 16 }}>
                            {m.active} task{m.active === 1 ? '' : 's'} in hand
                            {m.overdue > 0 ? <Box component="span" sx={{ color: LATE_TEXT, fontWeight: 800 }}> · {m.overdue} delayed</Box> : ' · nothing delayed'}
                          </Typography>
                          <Typography sx={{ fontSize: 16, fontWeight: 800, color: w.color }}>{w.label}</Typography>
                        </Box>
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
