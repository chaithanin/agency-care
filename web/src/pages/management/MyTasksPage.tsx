import { useCallback, useEffect, useState } from 'react';
import { Box, Button, Paper, Stack, Typography } from '@mui/material';
import { api, errMsg } from '../../api/client';
import AddTaskDialog from '../../components/AddTaskDialog';
import EmptyState from '../../components/EmptyState';
import LoadError from '../../components/LoadError';
import { ListSkeleton } from '../../components/Skeletons';
import { formatDate } from '../../utils/format';
import { textMatches } from '../../utils/textMatch';
import { businessToday } from '../../utils/today';
import MgmtNav from './MgmtNav';
import { BIG, taskTexts, type TaskRow } from './mgmt';
import { inDates, pickCounts, picked, picksOn } from './mgmtSearch';
import { ChipCounts, useMgmtSearch } from './MgmtSearchBar';
import TaskCard from './TaskCard';
import TaskQuick from './TaskQuick';
import { planGroups } from './taskPlan';

/** ปุ่มดำเนินการหลัก "ปุ่มเดียว" ตามสถานะ */
function mainAction(status: string, quick: TaskRow['quick'] = []) {
  // with its own Start button beside it on the card, this one only opens the task (owner, 2026-12-29:
  // "Start" and "Start working" side by side read as two different things)
  if (status === 'pending') return quick?.includes('start') ? 'Open' : 'Start working';
  if (status === 'in_progress' || status === 'waiting') return 'Continue';
  return 'Open';
}

/**
 * My task plan (owner, 2026-12-08: the box before Home on the Management row): everything the person
 * signed in still has to do, by when, and a button to add to it. Open to everybody - the server
 * answers with their own tasks only.
 */
export default function MyTasksPage() {
  const [rows, setRows] = useState<TaskRow[] | null>(null);
  const [adding, setAdding] = useState(false);
  const { search, on, searching, clear } = useMgmtSearch();
  const [loadError, setLoadError] = useState('');
  const load = useCallback(() => {
    setLoadError('');
    api.get<TaskRow[]>('/management/my-tasks').then((r) => setRows(r.data)).catch((e) => { setRows([]); setLoadError(errMsg(e)); });
  }, []);
  useEffect(() => { load(); }, [load]);

  const bigBtn = { minHeight: BIG.btnHeight, fontSize: BIG.body, fontWeight: 700, textTransform: 'none' as const, borderRadius: 2 };
  // all of the person's open tasks are here already, so the search narrows them without asking again;
  // the chips too (owner, 2026-12-29), each counted over what the words and dates found
  const searched = (rows ?? []).filter((t) => textMatches(taskTexts(t), search.q) && inDates(t.firstDue, search));
  const found = picked(searched, search);
  const counts = rows ? pickCounts(searched, search) : null;
  const why = [searching && 'has all these words in these days', picksOn(search) && 'is of the topic and kind picked'].filter(Boolean).join(' and ');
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

      <ChipCounts.Provider value={counts}><MgmtNav /></ChipCounts.Provider>

      {loadError ? <LoadError what="your tasks" error={loadError} onRetry={load} />
        : !rows ? <Paper><ListSkeleton rows={4} /></Paper>
          : rows.length === 0 ? (
            <Paper>
              <EmptyState title="You have no tasks left" message="Add what you plan to do, and choose who can see it."
                createLabel="Add to my plan" onCreate={() => setAdding(true)} />
            </Paper>
          ) : found.length === 0 ? (
            <Paper>
              <EmptyState title="None of your tasks match" message={`You have ${rows.length} open task${rows.length === 1 ? '' : 's'}; none ${why}.`}>
                <Button variant="outlined" onClick={clear} sx={{ textTransform: 'none', fontWeight: 700 }}>{picksOn(search) ? 'Clear the search and filters' : 'Clear the search'}</Button>
              </EmptyState>
            </Paper>
          ) : (
            <Stack spacing={3}>
              {on && <Typography sx={{ fontSize: BIG.body }} aria-live="polite">{found.length} of your {rows.length} open tasks</Typography>}
              {planGroups(found, businessToday()).map((g) => (
                <Box key={g.key} component="section" aria-label={g.label}>
                  <Typography component="h2" sx={{ fontSize: BIG.sub, fontWeight: 800, mb: 1, color: g.key === 'overdue' ? 'error.main' : 'text.primary' }}>
                    {g.label} ({g.tasks.length})
                  </Typography>
                  <Stack spacing={1.5}>
                    {g.tasks.map((t) => <TaskCard key={t.id} t={t} query={search.q} action={mainAction(t.status, t.quick)} extra={<TaskQuick t={t} onChanged={load} />} onChanged={load} />)}
                  </Stack>
                </Box>
              ))}
            </Stack>
          )}

      <AddTaskDialog open={adding} onClose={() => setAdding(false)} onCreated={load} originLabel="my plan" />
    </Box>
  );
}
