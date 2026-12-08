import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Chip, Paper, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import CalendarMonthRoundedIcon from '@mui/icons-material/CalendarMonthRounded';
import ViewListRoundedIcon from '@mui/icons-material/ViewListRounded';
import ViewKanbanRoundedIcon from '@mui/icons-material/ViewKanbanRounded';
import { api, errMsg } from '../../api/client';
import MgmtNav from './MgmtNav';
import AssignTaskWizard from './AssignTaskWizard';
import { BIG, type TaskRow } from './mgmt';
import EmptyState from '../../components/EmptyState';
import LoadError from '../../components/LoadError';
import { ListSkeleton } from '../../components/Skeletons';
import TablePager from '../../components/TablePager';
import { usePref } from '../../hooks/usePref';
import { businessToday, monthRange } from '../../utils/today';
import { useMgmtSearch } from './MgmtSearchBar';
import StaffTasks from './StaffTasks';
import TaskCalendar from './TaskCalendar';
import TaskCard from './TaskCard';
import TaskPeople, { type BoardPerson } from './TaskPeople';
import TaskPipeline, { type PipelineColumn } from './TaskPipeline';

const FILTERS = [
  { k: 'all', l: 'All tasks' },
  // every task of each seller, whichever page made it, by period (owner, 2026-12-08) - StaffTasks.tsx
  { k: 'sellers', l: "Sellers' tasks" },
  { k: 'today', l: 'Today' }, { k: 'overdue', l: 'Overdue' },
  { k: 'waiting', l: 'Waiting for information' }, { k: 'open', l: 'Still open' },
  { k: 'awaiting', l: 'Waiting for approval' }, { k: 'done', l: 'Completed' },
  { k: 'requests', l: 'Agency requests' },
];

const VIEWS = [
  { k: 'list', l: 'List', icon: <ViewListRoundedIcon /> },
  { k: 'calendar', l: 'Calendar', icon: <CalendarMonthRoundedIcon /> },
  { k: 'pipeline', l: 'Pipeline', icon: <ViewKanbanRoundedIcon /> },
] as const;
type Params = Record<string, string>;

/**
 * All tasks, as a list, a calendar or a pipeline (owner, 2026-12-08). What is chosen - the words and
 * dates of the search, the filter, the people, the view, the month, the page - lives in the address,
 * so Back from a task returns to it. The server finds, counts and cuts (task-board.service.ts); the
 * three views are the same search.
 */
export default function ManagementTasks() {
  const { sp, search, on, set } = useMgmtSearch();
  const filter = sp.get('filter') ?? 'all';
  const view = VIEWS.find((v) => v.k === sp.get('view'))?.k ?? 'list';
  // one person's tasks, from a number on the Team page (employee id + the name to show)
  const employee = sp.get('employee') ?? '';
  const who = sp.get('who') ?? '';
  const picked = (sp.get('people') ?? '').split(',').filter(Boolean);
  const [open, setOpen] = useState(false);
  const [assigned, setAssigned] = useState(0);

  const params: Params = {
    filter, ...(search.q ? { q: search.q } : {}), ...(search.from ? { from: search.from } : {}), ...(search.to ? { to: search.to } : {}),
    ...(employee ? { employeeId: employee } : {}), ...(picked.length ? { people: picked.join(',') } : {}),
  };
  const narrowed = on || filter !== 'all' || !!employee || picked.length > 0;
  const shared: ViewProps = {
    params, reload: assigned, picked, onPick: (ids) => set({ people: ids.join(',') }),
    empty: (
      <Paper>
        {narrowed
          ? (
            <EmptyState title="No matching tasks" message="Nothing matches this filter or search.">
              <Button variant="outlined" sx={{ textTransform: 'none', fontWeight: 700 }} onClick={() => set({ q: null, from: null, to: null, filter: null, employee: null, who: null, people: null })}>Show all tasks</Button>
            </EmptyState>
          )
          : <EmptyState title="No tasks yet" message="Assign a task to someone on your team to get started." createLabel="Assign a new task" onCreate={() => setOpen(true)} />}
      </Paper>
    ),
  };
  const bigBtn = { minHeight: BIG.btnHeight, fontSize: BIG.body, fontWeight: 700, textTransform: 'none' as const, borderRadius: 2 };

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} gap={2} mb={2}>
        <Typography component="h1" sx={{ fontSize: BIG.title, fontWeight: 800 }}>All tasks</Typography>
        <Button variant="contained" onClick={() => setOpen(true)} sx={{ ...bigBtn, px: 4, fontSize: 20 }}>+ Assign a new task</Button>
      </Stack>

      <MgmtNav />

      {/* Sellers' tasks is a table of people, with no calendar of its own: a view pressed there goes to all tasks */}
      <ToggleButtonGroup exclusive value={filter === 'sellers' ? null : view} aria-label="Show the tasks as" sx={{ mb: 2, width: { xs: '100%', sm: 'auto' } }}
        onChange={(_, v) => v && set({ view: v === 'list' ? null : v, ...(filter === 'sellers' ? { filter: null } : {}) })}>
        {VIEWS.map((v) => (
          <ToggleButton key={v.k} value={v.k} sx={{ flex: { xs: 1, sm: 'none' }, px: { xs: 1, sm: 3 }, gap: 1, minHeight: BIG.btnHeight, textTransform: 'none', fontSize: { xs: 16, sm: BIG.body }, fontWeight: 700 }}>{v.icon}{v.l}</ToggleButton>
        ))}
      </ToggleButtonGroup>

      {/* one row to swipe on a phone, as the menu above: the tasks come first there */}
      <Box sx={{ mb: 2, pb: 0.5, overflowX: 'auto' }}>
        <Stack direction="row" useFlexGap spacing={1.5} sx={{ minWidth: { xs: 'max-content', sm: 0 }, flexWrap: { xs: 'nowrap', sm: 'wrap' } }}>
          {FILTERS.map((f) => (
            <Button key={f.k} variant={filter === f.k ? 'contained' : 'outlined'} aria-pressed={filter === f.k} onClick={() => set({ filter: f.k })}
              sx={{ ...bigBtn, px: 3, borderWidth: 2, '&:hover': { borderWidth: 2 } }}>{f.l}</Button>
          ))}
        </Stack>
      </Box>

      {filter === 'sellers' ? <StaffTasks key={assigned} /> : (<>
        {employee && (
          <Chip color="primary" sx={{ mb: 2, fontSize: 17, height: 40, px: 1 }} label={`Tasks of ${who || 'one person'}`} onDelete={() => set({ employee: null, who: null })} />
        )}
        {view === 'calendar' ? <CalendarView {...shared} month={sp.get('month') || (search.from || businessToday()).slice(0, 7)} onMonth={(m) => set({ month: m })} />
          : view === 'pipeline' ? <PipelineView {...shared} query={search.q} />
            : <ListView {...shared} query={search.q} page={Number(sp.get('page')) || 0} onPage={(p) => set({ page: p ? String(p) : null })} />}
      </>)}

      <AssignTaskWizard open={open} onClose={() => setOpen(false)} onDone={() => setAssigned((n) => n + 1)} />
    </Box>
  );
}

interface ViewProps {
  params: Params; reload: number; picked: string[]; onPick: (ids: string[]) => void; empty: ReactNode;
}

/** What is on screen stays, paler, while the next answer is on its way: typing does not flash the page. */
function useBoard<T>(path: string, params: Params, reload: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [again, setAgain] = useState(0);
  const key = JSON.stringify(params);
  useEffect(() => {
    let live = true;
    setBusy(true); setError('');
    api.get<T>(path, { params: JSON.parse(key) })
      .then((r) => { if (live) { setData(r.data); setBusy(false); } })
      .catch((e) => { if (live) { setData(null); setError(errMsg(e)); setBusy(false); } });
    return () => { live = false; };
  }, [path, key, reload, again]);
  return { data, error, busy, retry: () => setAgain((n) => n + 1) };
}
const paler = (busy: boolean) => ({ opacity: busy ? 0.6 : 1, transition: 'opacity .15s' });

function ListView({ params, reload, picked, onPick, empty, query, page, onPage }: ViewProps & { query: string; page: number; onPage: (p: number) => void }) {
  const [size, setSize] = usePref<number>('management.tasks.pageSize', 25);
  const { data, error, busy, retry } = useBoard<{ total: number; page: number; people: BoardPerson[]; rows: TaskRow[] }>(
    '/management/board', { ...params, page: String(page), pageSize: String(size) }, reload);
  const top = useRef<HTMLDivElement>(null);
  const go = (p: number) => { onPage(p); top.current?.scrollIntoView({ block: 'start' }); };
  if (error) return <LoadError what="tasks" error={error} onRetry={retry} />;
  if (!data) return <Paper><ListSkeleton rows={5} /></Paper>;
  return (
    <Box ref={top} aria-busy={busy} sx={{ scrollMarginTop: 80, ...paler(busy) }}>
      <TaskPeople people={data.people} picked={picked} onPick={onPick} />
      {data.total === 0 ? empty : (
        <Stack spacing={1.5}>
          <Typography sx={{ fontSize: BIG.body, fontWeight: 700 }} aria-live="polite">{data.total} task{data.total === 1 ? '' : 's'}, the most delayed first</Typography>
          {data.rows.map((t) => <TaskCard key={t.id} t={t} query={query} />)}
          <TablePager count={data.total} page={data.page} rowsPerPage={size} onPageChange={(_, p) => go(p)}
            onRowsPerPageChange={(e) => { setSize(parseInt(e.target.value, 10)); go(0); }} />
        </Stack>
      )}
    </Box>
  );
}

function CalendarView({ params, reload, picked, onPick, month, onMonth }: ViewProps & { month: string; onMonth: (m: string) => void }) {
  const shown = /^\d{4}-\d{2}$/.test(month) ? month : businessToday().slice(0, 7);
  const days = monthRange(shown);
  const { data, error, busy, retry } = useBoard<{ today: string; total: number; undated: number; people: BoardPerson[]; rows: TaskRow[] }>(
    '/management/board/calendar', { ...params, start: days.from, end: days.to }, reload);
  if (error) return <LoadError what="the calendar" error={error} onRetry={retry} />;
  if (!data) return <Paper><ListSkeleton rows={6} /></Paper>;
  return (
    <Box aria-busy={busy} sx={paler(busy)}>
      <TaskPeople people={data.people} picked={picked} onPick={onPick} />
      {data.total > data.rows.length && (
        <Alert severity="warning" sx={{ mb: 2, fontSize: 16 }}>The calendar shows {data.rows.length} of the {data.total} tasks of this month. Choose a person, a filter or fewer days to see the rest.</Alert>
      )}
      <TaskCalendar month={shown} onMonth={onMonth} rows={data.rows} total={data.total} undated={data.undated} today={data.today} picked={picked} />
    </Box>
  );
}

function PipelineView({ params, reload, picked, onPick, empty, query }: ViewProps & { query: string }) {
  const [each, setEach] = useState(20);
  const { data, error, busy, retry } = useBoard<{ total: number; people: BoardPerson[]; columns: PipelineColumn[] }>(
    '/management/board/pipeline', { ...params, each: String(each) }, reload);
  if (error) return <LoadError what="the pipeline" error={error} onRetry={retry} />;
  if (!data) return <Paper><ListSkeleton rows={6} /></Paper>;
  return (
    <Box aria-busy={busy} sx={paler(busy)}>
      <TaskPeople people={data.people} picked={picked} onPick={onPick} />
      {data.total === 0 ? empty : <TaskPipeline columns={data.columns} query={query} onMore={each < 200 ? () => setEach((n) => Math.min(200, n + 40)) : undefined} />}
    </Box>
  );
}
