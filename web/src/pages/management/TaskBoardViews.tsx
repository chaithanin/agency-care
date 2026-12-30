import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Alert, Box, Paper, Stack, Typography } from '@mui/material';
import { api, errMsg } from '../../api/client';
import LoadError from '../../components/LoadError';
import { ListSkeleton } from '../../components/Skeletons';
import TablePager from '../../components/TablePager';
import { usePref } from '../../hooks/usePref';
import { usePageState } from '../../hooks/usePageState';
import { businessToday, monthRange } from '../../utils/today';
import { BIG, type TaskRow } from './mgmt';
import type { PickCounts } from './mgmtSearch';
import TaskCalendar from './TaskCalendar';
import TaskCard from './TaskCard';
import TaskPeople, { type BoardPerson } from './TaskPeople';
import TaskPipeline, { type PipelineColumn } from './TaskPipeline';
import TaskQuick from './TaskQuick';

/**
 * The three views of a task board - list, calendar, pipeline - for Management › All tasks
 * (`/management/board`) and for its copy for the sales team (`/management/sales-tasks`). The server
 * finds, counts and cuts (api/src/management/task-board.service.ts); the page around them keeps what
 * is chosen in the address.
 *
 * `focus` comes back with every answer: the people picked beside the list and the people the search
 * names. Each card shows them first, so a task of the person asked for reads as theirs.
 *
 * `chips` too: how many tasks each chip above the page would show (owner, 2026-12-29; api
 * task-topic.rules.ts `chipCounts`). The chips picked go in `params` (`topic`, `kind`); the server
 * narrows the whole search by them, not the page shown. `onCounts` hands the counts to the page.
 */
export type Params = Record<string, string>;
export interface ViewProps {
  /** '/management/board' or '/management/sales-tasks' */
  base: string;
  params: Params; reload: number; picked: string[]; onPick: (ids: string[]) => void; empty: ReactNode;
  onCounts?: (c: PickCounts | null) => void;
}
interface Answer { focus?: string[]; people: BoardPerson[]; chips?: PickCounts }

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
/** The counts of the answer on screen go up to the chips. */
const useCounts = (data: Answer | null, onCounts?: (c: PickCounts | null) => void) => {
  useEffect(() => { onCounts?.(data?.chips ?? null); }, [data, onCounts]);
};

export function ListView({ base, params, reload, picked, onPick, empty, query, page, onPage, onCounts }: ViewProps & { query: string; page: number; onPage: (p: number) => void }) {
  const [size, setSize] = usePref<number>('management.tasks.pageSize', 25);
  const { data, error, busy, retry } = useBoard<Answer & { total: number; page: number; rows: TaskRow[] }>(
    base, { ...params, page: String(page), pageSize: String(size) }, reload);
  useCounts(data, onCounts);
  const top = useRef<HTMLDivElement>(null);
  const go = (p: number) => { onPage(p); top.current?.scrollIntoView({ block: 'start' }); };
  if (error) return <LoadError what="tasks" error={error} onRetry={retry} />;
  if (!data) return <Paper><ListSkeleton rows={5} /></Paper>;
  const focus = data.focus ?? picked;
  return (
    <Box ref={top} aria-busy={busy} sx={{ scrollMarginTop: 80, ...paler(busy) }}>
      <TaskPeople people={data.people} picked={picked} onPick={onPick} />
      {data.total === 0 ? empty : (
        <Stack spacing={1.5}>
          <Typography sx={{ fontSize: BIG.body, fontWeight: 700 }} aria-live="polite">{data.total} task{data.total === 1 ? '' : 's'}, the most delayed first</Typography>
          {data.rows.map((t) => <TaskCard key={t.id} t={t} query={query} focus={focus} extra={<TaskQuick t={t} onChanged={retry} />} onChanged={retry} />)}
          <TablePager count={data.total} page={data.page} rowsPerPage={size} onPageChange={(_, p) => go(p)}
            onRowsPerPageChange={(e) => { setSize(parseInt(e.target.value, 10)); go(0); }} />
        </Stack>
      )}
    </Box>
  );
}

export function CalendarView({ base, params, reload, picked, onPick, month, onMonth, onCounts }: ViewProps & { month: string; onMonth: (m: string) => void }) {
  const shown = /^\d{4}-\d{2}$/.test(month) ? month : businessToday().slice(0, 7);
  const days = monthRange(shown);
  const { data, error, busy, retry } = useBoard<Answer & { today: string; total: number; undated: number; rows: TaskRow[] }>(
    `${base}/calendar`, { ...params, start: days.from, end: days.to }, reload);
  useCounts(data, onCounts);
  if (error) return <LoadError what="the calendar" error={error} onRetry={retry} />;
  if (!data) return <Paper><ListSkeleton rows={6} /></Paper>;
  return (
    <Box aria-busy={busy} sx={paler(busy)}>
      <TaskPeople people={data.people} picked={picked} onPick={onPick} />
      {data.total > data.rows.length && (
        <Alert severity="warning" sx={{ mb: 2, fontSize: 16 }}>The calendar shows {data.rows.length} of the {data.total} tasks of this month. Choose a person, a filter or fewer days to see the rest.</Alert>
      )}
      <TaskCalendar month={shown} onMonth={onMonth} rows={data.rows} total={data.total} undated={data.undated} today={data.today} picked={data.focus ?? picked} onChanged={retry} />
    </Box>
  );
}

export function PipelineView({ base, params, reload, picked, onPick, empty, query, onCounts }: ViewProps & { query: string }) {
  const [each, setEach] = usePageState('taskPipeline.each', 20);
  const { data, error, busy, retry } = useBoard<Answer & { total: number; columns: PipelineColumn[] }>(
    `${base}/pipeline`, { ...params, each: String(each) }, reload);
  useCounts(data, onCounts);
  if (error) return <LoadError what="the pipeline" error={error} onRetry={retry} />;
  if (!data) return <Paper><ListSkeleton rows={6} /></Paper>;
  return (
    <Box aria-busy={busy} sx={paler(busy)}>
      <TaskPeople people={data.people} picked={picked} onPick={onPick} />
      {data.total === 0 ? empty : <TaskPipeline columns={data.columns} query={query} focus={data.focus ?? picked} onChanged={retry} onMore={each < 200 ? () => setEach((n) => Math.min(200, n + 40)) : undefined} />}
    </Box>
  );
}
