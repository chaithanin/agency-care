import { useState } from 'react';
import { Box, Button, Paper, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import CalendarMonthRoundedIcon from '@mui/icons-material/CalendarMonthRounded';
import ViewListRoundedIcon from '@mui/icons-material/ViewListRounded';
import ViewKanbanRoundedIcon from '@mui/icons-material/ViewKanbanRounded';
import EmptyState from '../../components/EmptyState';
import { businessToday } from '../../utils/today';
import { BIG } from './mgmt';
import MgmtSearchBar, { useMgmtSearch } from './MgmtSearchBar';
import { picksParams, type PickCounts } from './mgmtSearch';
import SalesHubSections from './SalesHubSections';
import { CalendarView, ListView, PipelineView, type Params, type ViewProps } from './TaskBoardViews';

const FILTERS = [
  { k: 'all', l: 'All tasks' }, { k: 'today', l: 'Today' }, { k: 'overdue', l: 'Overdue' },
  { k: 'waiting', l: 'Waiting for information' }, { k: 'open', l: 'Still open' },
  { k: 'awaiting', l: 'Waiting for approval' }, { k: 'done', l: 'Completed' },
];
const VIEWS = [
  { k: 'list', l: 'List', icon: <ViewListRoundedIcon /> },
  { k: 'calendar', l: 'Calendar', icon: <CalendarMonthRoundedIcon /> },
  { k: 'pipeline', l: 'Pipeline', icon: <ViewKanbanRoundedIcon /> },
] as const;

/**
 * Management › All tasks, for the sales team (owner, 2026-12-10: "make a copy of this page for the
 * sales team, in the Sales menu"). The same search, faces, filters, three views and quick buttons; the
 * tasks are every task of the sales team, whichever page made them, and whose the server decides
 * (api/src/management/task-board.service.ts `salesScope`): managers every seller's, a team leader
 * their team's, a seller their own.
 *
 * Above the tasks, the team's other shelves (owner, 2026-12-15): Files, Memo SOP, Booking, Marketing
 * materials, Meetings, Announcements, Text templates and Management request - each one an existing
 * module, offered only to whom its own page is (SalesHubSections / salesHub.ts).
 *
 * The chips under the search (owner, 2026-12-29: topic and kind) narrow the tasks on the server, as
 * on All tasks; their counts come with each answer.
 */
export default function SalesTasksPage() {
  const { sp, search, on, set } = useMgmtSearch();
  const filter = FILTERS.some((f) => f.k === sp.get('filter')) ? sp.get('filter')! : 'all';
  const view = VIEWS.find((v) => v.k === sp.get('view'))?.k ?? 'list';
  const picked = (sp.get('people') ?? '').split(',').filter(Boolean);
  const params: Params = {
    filter, ...(search.q ? { q: search.q } : {}), ...(search.from ? { from: search.from } : {}), ...(search.to ? { to: search.to } : {}),
    ...(picked.length ? { people: picked.join(',') } : {}), ...picksParams(search),
  };
  const [chipCounts, setChipCounts] = useState<PickCounts | null>(null);
  const narrowed = on || filter !== 'all' || picked.length > 0;
  const bigBtn = { minHeight: BIG.btnHeight, fontSize: BIG.body, fontWeight: 700, textTransform: 'none' as const, borderRadius: 2 };
  const shared: ViewProps = {
    base: '/management/sales-tasks', params, reload: 0, picked, onPick: (ids) => set({ people: ids.join(',') }), onCounts: setChipCounts,
    empty: (
      <Paper>
        {narrowed
          ? (
            <EmptyState title="No matching tasks" message="Nothing matches this filter or search.">
              <Button variant="outlined" sx={{ textTransform: 'none', fontWeight: 700 }} onClick={() => set({ q: null, from: null, to: null, topic: null, kind: null, filter: null, people: null })}>Show all tasks</Button>
            </EmptyState>
          )
          : <EmptyState title="No tasks yet" message="The tasks of the sales team will show here." />}
      </Paper>
    ),
  };

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Typography component="h1" sx={{ fontSize: BIG.title, fontWeight: 800 }}>Sales team tasks</Typography>
      <Typography color="text.secondary" sx={{ fontSize: 16, mb: 2 }}>
        Every task of the sales team, whichever page made it. Managers see every seller&apos;s, a team leader their team&apos;s, a seller their own.
      </Typography>

      <SalesHubSections />

      <MgmtSearchBar onTyped={() => {}} counts={chipCounts} />

      <ToggleButtonGroup exclusive value={view} aria-label="Show the tasks as" sx={{ mb: 2, width: { xs: '100%', sm: 'auto' } }}
        onChange={(_, v) => v && set({ view: v === 'list' ? null : v })}>
        {VIEWS.map((v) => (
          <ToggleButton key={v.k} value={v.k} sx={{ flex: { xs: 1, sm: 'none' }, px: { xs: 1, sm: 3 }, gap: 1, minHeight: BIG.btnHeight, textTransform: 'none', fontSize: { xs: 16, sm: BIG.body }, fontWeight: 700 }}>{v.icon}{v.l}</ToggleButton>
        ))}
      </ToggleButtonGroup>

      <Box sx={{ mb: 2, pb: 0.5, overflowX: 'auto' }}>
        <Stack direction="row" useFlexGap spacing={1.5} sx={{ minWidth: { xs: 'max-content', sm: 0 }, flexWrap: { xs: 'nowrap', sm: 'wrap' } }}>
          {FILTERS.map((f) => (
            <Button key={f.k} variant={filter === f.k ? 'contained' : 'outlined'} aria-pressed={filter === f.k} onClick={() => set({ filter: f.k === 'all' ? null : f.k })}
              sx={{ ...bigBtn, px: 3, borderWidth: 2, '&:hover': { borderWidth: 2 } }}>{f.l}</Button>
          ))}
        </Stack>
      </Box>

      {view === 'calendar' ? <CalendarView {...shared} month={sp.get('month') || (search.from || businessToday()).slice(0, 7)} onMonth={(m) => set({ month: m })} />
        : view === 'pipeline' ? <PipelineView {...shared} query={search.q} />
          : <ListView {...shared} query={search.q} page={Number(sp.get('page')) || 0} onPage={(p) => set({ page: p ? String(p) : null })} />}
    </Box>
  );
}
