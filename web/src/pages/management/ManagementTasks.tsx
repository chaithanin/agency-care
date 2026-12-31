import { useState } from 'react';
import { Box, Button, Chip, Paper, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import CalendarMonthRoundedIcon from '@mui/icons-material/CalendarMonthRounded';
import ViewListRoundedIcon from '@mui/icons-material/ViewListRounded';
import ViewKanbanRoundedIcon from '@mui/icons-material/ViewKanbanRounded';
import MgmtNav from './MgmtNav';
import AssignTaskWizard from './AssignTaskWizard';
import { BIG } from './mgmt';
import EmptyState from '../../components/EmptyState';
import { businessToday } from '../../utils/today';
import { ChipCounts, useMgmtSearch } from './MgmtSearchBar';
import { picksParams, type PickCounts } from './mgmtSearch';
import StaffTasks from './StaffTasks';
import { CalendarView, ListView, PipelineView, type Params, type ViewProps } from './TaskBoardViews';
import DepartmentSelect from '../../components/DepartmentSelect';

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

/**
 * All tasks, as a list, a calendar or a pipeline (owner, 2026-12-08). What is chosen - the words and
 * dates of the search, the chips (topic, kind; owner, 2026-12-29), the filter, the people, the view,
 * the month, the page - lives in the address, so Back from a task returns to it. The server finds,
 * counts and cuts (task-board.service.ts); the three views are the same search.
 */
export default function ManagementTasks() {
  const { sp, search, on, set } = useMgmtSearch();
  const filter = sp.get('filter') ?? 'all';
  const view = VIEWS.find((v) => v.k === sp.get('view'))?.k ?? 'list';
  // one person's tasks, from a number on the Team page (employee id + the name to show)
  const employee = sp.get('employee') ?? '';
  const who = sp.get('who') ?? '';
  const picked = (sp.get('people') ?? '').split(',').filter(Boolean);
  // a department from People → Master (#30): the task's own, else its lead person's
  const department = sp.get('department') ?? '';
  const [open, setOpen] = useState(false);
  const [assigned, setAssigned] = useState(0);
  // how many tasks each chip would show: from the view's answer, or from Sellers' tasks
  const [chipCounts, setChipCounts] = useState<PickCounts | null>(null);

  const params: Params = {
    filter, ...(search.q ? { q: search.q } : {}), ...(search.from ? { from: search.from } : {}), ...(search.to ? { to: search.to } : {}),
    ...(employee ? { employeeId: employee } : {}), ...(picked.length ? { people: picked.join(',') } : {}),
    ...(department ? { department } : {}),
    ...picksParams(search),
  };
  const narrowed = on || filter !== 'all' || !!employee || picked.length > 0 || !!department;
  const shared: ViewProps = {
    base: '/management/board', params, reload: assigned, picked, onPick: (ids) => set({ people: ids.join(',') }), onCounts: setChipCounts,
    empty: (
      <Paper>
        {narrowed
          ? (
            <EmptyState title="No matching tasks" message="Nothing matches this filter or search.">
              <Button variant="outlined" sx={{ textTransform: 'none', fontWeight: 700 }} onClick={() => set({ q: null, from: null, to: null, topic: null, kind: null, filter: null, employee: null, who: null, people: null, department: null })}>Show all tasks</Button>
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

      <ChipCounts.Provider value={chipCounts}><MgmtNav /></ChipCounts.Provider>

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

      {filter === 'sellers' ? <StaffTasks key={assigned} onCounts={setChipCounts} /> : (<>
        <Box sx={{ mb: 2 }}>
          <DepartmentSelect value={department} onChange={(d) => set({ department: d || null, page: null })} minWidth={240} />
        </Box>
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
