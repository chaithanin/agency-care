import { useEffect, useRef, useState } from 'react';
import {
  Avatar, Box, Button, Chip, Grid, Link, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import FileDownloadOutlinedIcon from '@mui/icons-material/FileDownloadOutlined';
import { api, errMsg } from '../../api/client';
import DepartmentSelect from '../../components/DepartmentSelect';
import DrillDown from '../../components/DrillDown';
import EmptyState from '../../components/EmptyState';
import LoadError from '../../components/LoadError';
import SearchField, { NoMatchRow, useTextFilter } from '../../components/SearchField';
import { ListSkeleton } from '../../components/Skeletons';
import TablePager from '../../components/TablePager';
import { usePagination } from '../../hooks/usePagination';
import { exportCsv } from '../../utils/csvExport';
import { formatDate } from '../../utils/format';
import { textMatches } from '../../utils/textMatch';
import { businessMonth, businessToday } from '../../utils/today';
import { BIG, taskTexts, type TaskRow } from './mgmt';
import { picksParams, staffRange, type PickCounts } from './mgmtSearch';
import { useMgmtSearch } from './MgmtSearchBar';
import TaskCard from './TaskCard';
import TaskQuick from './TaskQuick';
import StaffTasksTeams, { type TeamTasks } from './StaffTasksTeams';
import { ExportOnly } from '../../auth/exportAccess';

/**
 * Sellers' tasks (owner, 2026-12-08: "search they name and see how many total they have ... how many
 * pending and how many completed, as of today or this week or yesterday, or by month, or from this
 * date to this date"). Every task of a person, whichever page made it; the other filters on this page
 * hold only the work assigned in Management. Which task belongs to which days is decided on the server
 * (api/src/management/staff-tasks.rules.ts), and a number and the list it opens are the same rule.
 *
 * What is chosen lives in the address, so Back from a task returns to the same list. The box and the
 * dates above the page are its own too: the box finds a name, From and To are the days counted. The
 * chips under them (owner, 2026-12-29: topic and kind) keep the figures and the lists to those tasks,
 * on the server; `onCounts` hands the page their counts: of the list open, else of every figure.
 */
type Figure = 'total' | 'pending' | 'overdue' | 'completed';
type Counts = Record<Figure, number>;
interface Person extends Counts {
  employeeId: string; name: string; nickname?: string | null; code?: string | null; position?: string | null; photoUrl?: string | null;
  /** #30: their team and department; of the completed, how many were finished by the day they were first due */
  team?: string | null; department?: string | null; onTime?: number; doneLate?: number;
}
interface Summary { from: string; to: string; all: Counts; people: Person[]; punctuality?: { onTime: number; late: number }; teams?: TeamTasks[]; chips?: PickCounts }

const GROUPS = [['sellers', 'Sellers'], ['management', 'Managers'], ['all', 'Everyone']] as const;
type Group = (typeof GROUPS)[number][0];
const onTimeText = (p: { onTime?: number; doneLate?: number }) => {
  const done = (p.onTime ?? 0) + (p.doneLate ?? 0);
  return done ? `${p.onTime ?? 0} of ${done}` : '';
};

const FIGURES: { key: Figure; label: string; color: string }[] = [
  { key: 'total', label: 'Total', color: '#2563EB' },
  { key: 'pending', label: 'Pending', color: '#EA580C' },
  { key: 'overdue', label: 'Overdue', color: '#DC2626' },
  { key: 'completed', label: 'Completed', color: '#16A34A' },
];
const PERIODS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['this_week', 'This week'], ['this_month', 'This month']] as const;
const NO_TASKS: TaskRow[] = [];
const personFields = (p: Person) => [p.name, p.nickname, p.code, p.team, p.department];
const dayText = (d: string) => formatDate(d, { day: 'numeric', month: 'long', year: 'numeric' });

export default function StaffTasks({ onCounts }: { onCounts?: (c: PickCounts | null) => void } = {}) {
  const { sp, search, set } = useMgmtSearch();
  const query = search.q;
  const { topic, kind } = search;
  const group: Group = GROUPS.find(([k]) => k === sp.get('group'))?.[0] ?? 'sellers';
  // a department from People → Master (#30): only its people are counted
  const department = sp.get('department') ?? '';
  const personId = sp.get('person') ?? '';
  const figure = FIGURES.find((f) => f.key === sp.get('show'))?.key ?? null;
  // a period is worked out again each time, so a page left open overnight does not keep yesterday
  const { period, from: f, to: t } = staffRange(sp, businessToday());
  const setPeriod = (p: string, month: string | null = null) => set({ period: p, month, from: null, to: null });

  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    setData(null); setError('');
    api.get<Summary>('/management/staff-tasks', { params: { group, from: f, to: t, ...(department ? { department } : {}), ...picksParams({ topic, kind }) } })
      .then((r) => { if (live) setData(r.data); })
      .catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [group, department, f, t, topic, kind, reload]);

  const people = (data?.people ?? []).filter((p) => textMatches(personFields(p), query));
  // one name left by the search is that person: their figures show without another click
  const person = people.find((p) => p.employeeId === personId) ?? (query && people.length === 1 ? people[0] : null);
  const listOf = person?.employeeId ?? '';
  const show = figure ?? (person ? 'total' : null);

  const [list, setList] = useState<{ total: number; rows: TaskRow[]; chips?: PickCounts } | null>(null);
  const [listError, setListError] = useState('');
  const found = useTextFilter<TaskRow>(taskTexts, '', 'staffTasks.q');
  const ready = !!data;
  useEffect(() => {
    if (!ready || !show) { setList(null); return undefined; }
    let live = true;
    setList(null); setListError('');
    api.get<{ total: number; rows: TaskRow[]; chips?: PickCounts }>('/management/staff-tasks/list', {
      params: { group, from: f, to: t, list: show, ...(listOf ? { employeeId: listOf } : {}), ...(department ? { department } : {}), ...picksParams({ topic, kind }) },
    })
      .then((r) => { if (live) setList(r.data); })
      .catch((e) => { if (live) setListError(errMsg(e)); });
    return () => { live = false; };
  }, [ready, show, listOf, group, department, f, t, topic, kind]);
  useEffect(() => { onCounts?.(list?.chips ?? data?.chips ?? null); }, [list, data, onCounts]);
  const shown = list ? found.filter(list.rows) : NO_TASKS;
  const pg = usePagination(shown, 'management.staffTasks');

  const listRef = useRef<HTMLDivElement>(null);
  const open = (employeeId: string | null, key: Figure) => {
    set({ person: employeeId, show: key });
    requestAnimationFrame(() => listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  const who = group === 'sellers' ? 'sellers' : group === 'management' ? 'managers' : 'people';
  const days = f === t ? dayText(f) : `${dayText(f)} to ${dayText(t)}`;
  const counts = person ?? data?.all;
  const onTime = onTimeText(person ?? { onTime: data?.punctuality?.onTime, doneLate: data?.punctuality?.late });
  const chip = { fontWeight: 700, fontSize: 16, height: 42, px: 0.75 };
  /** The per-person report as a sheet: the rows on screen, with the days in the file name. */
  const download = () => exportCsv(
    ['Name', 'Code', 'Position', 'Team', 'Department', ...FIGURES.map((x) => x.label), 'Completed on time', 'Completed late'],
    people.map((p) => [p.name, p.code ?? '', p.position ?? '', p.team ?? '', p.department ?? '', ...FIGURES.map((x) => p[x.key]), p.onTime ?? 0, p.doneLate ?? 0]),
    `tasks-per-person-${f}${f === t ? '' : `-to-${t}`}.csv`,
  );

  return (
    <Stack spacing={2.5}>
      <Paper sx={{ p: 2.5, borderRadius: 2 }}>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center" role="group" aria-label="Period">
          {PERIODS.map(([k, l]) => (
            <Chip key={k} label={l} onClick={() => setPeriod(k)} color={period === k ? 'primary' : 'default'} variant={period === k ? 'filled' : 'outlined'} sx={chip} />
          ))}
          <Chip label="Choose a month" onClick={() => setPeriod('month', f.slice(0, 7))} color={period === 'month' ? 'primary' : 'default'} variant={period === 'month' ? 'filled' : 'outlined'} sx={chip} />
          {period === 'custom'
            ? <Chip label={days} color="primary" onDelete={() => set({ from: null, to: null })} sx={chip} />
            : <Typography variant="body2" color="text.secondary">Any other days: use From and To above.</Typography>}
          {period === 'month' && (
            <TextField size="small" type="month" label="Month" value={f.slice(0, 7)} InputLabelProps={{ shrink: true }} inputProps={{ max: businessMonth() }}
              onChange={(e) => e.target.value && setPeriod('month', e.target.value)} />
          )}
        </Stack>
        <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap alignItems="center" sx={{ mt: 2 }}>
          <ToggleButtonGroup exclusive size="small" value={group} aria-label="Whose tasks"
            onChange={(_, v) => v && set({ group: v === 'sellers' ? null : v, person: null })}>
            {GROUPS.map(([k, l]) => <ToggleButton key={k} value={k} sx={{ textTransform: 'none', fontSize: 16, fontWeight: 700, px: 2 }}>{l}</ToggleButton>)}
          </ToggleButtonGroup>
          <DepartmentSelect value={department} onChange={(d) => set({ department: d || null, person: null })} minWidth={220} />
        </Stack>
      </Paper>

      {error ? <LoadError what="the tasks" error={error} onRetry={() => setReload((n) => n + 1)} />
        : !data || !counts ? <Paper><ListSkeleton rows={5} /></Paper> : (<>
          <Box>
            <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
              <Typography component="h2" sx={{ fontSize: BIG.sub, fontWeight: 800 }}>{person ? person.name : `All ${who}`}</Typography>
              <Typography sx={{ fontSize: BIG.body }} color="text.secondary">{days}</Typography>
              {person && <Chip label={`Show all ${who}`} onClick={() => set({ q: null, person: null, show: null })} />}
            </Stack>
            <Grid container spacing={1.5}>
              {FIGURES.map((x) => (
                <Grid item xs={6} md={3} key={x.key}>
                  <DrillDown onClick={counts[x.key] ? () => open(listOf || null, x.key) : undefined} active={show === x.key} label={`Show ${x.label.toLowerCase()} tasks`}>
                    <Paper sx={{ p: 2, borderRadius: 2, borderTop: `6px solid ${x.color}`, height: '100%' }}>
                      <Typography sx={{ fontSize: 34, fontWeight: 900, lineHeight: 1.1 }}>{counts[x.key]}</Typography>
                      <Typography sx={{ fontSize: BIG.body, fontWeight: 700 }}>{x.label}</Typography>
                    </Paper>
                  </DrillDown>
                </Grid>
              ))}
            </Grid>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              Completed: finished in these days. Pending: not finished, and due in these days or late since before them. Overdue is part of pending.
              {!person && ' A task two people share counts for each of them, and once in the total.'}
              {onTime ? ` Completed on time (by the day each was first due): ${onTime}.` : ''}
            </Typography>
          </Box>

          {!person && <StaffTasksTeams teams={data.teams ?? []} days={days} />}

          <ExportOnly><Stack direction="row" justifyContent="flex-end" sx={{ mb: -1 }}>
            <Button size="small" startIcon={<FileDownloadOutlinedIcon />} disabled={people.length === 0} onClick={download} sx={{ textTransform: 'none', fontWeight: 700 }}>Download the per-person report (CSV)</Button>
          </Stack></ExportOnly>
          <TableContainer component={Paper} sx={{ borderRadius: 2 }}>
            <Table>
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontSize: 16, fontWeight: 800 }}>{group === 'sellers' ? 'Seller' : group === 'management' ? 'Manager' : 'Person'}</TableCell>
                  {FIGURES.map((x) => <TableCell key={x.key} align="right" sx={{ fontSize: 16, fontWeight: 800 }}>{x.label}</TableCell>)}
                  <TableCell align="right" sx={{ fontSize: 16, fontWeight: 800 }} title="Of the completed, finished by the day each was first due">On time</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.people.length === 0 && <TableRow><TableCell colSpan={6}><EmptyState title={`No ${who} to show`} message={department ? 'Nobody active of this department is in this group, or on your team.' : 'Nobody active is in this group, or on your team.'} /></TableCell></TableRow>}
                {data.people.length > 0 && people.length === 0 && <NoMatchRow query={query} cols={6} what="name" onClear={() => set({ q: null })} />}
                {people.map((p) => (
                  <TableRow key={p.employeeId} hover selected={p.employeeId === listOf}>
                    <TableCell>
                      <Stack direction="row" spacing={1.5} alignItems="center">
                        <Avatar src={p.photoUrl || undefined} sx={{ width: 40, height: 40 }}>{p.name.slice(0, 2).toUpperCase()}</Avatar>
                        <Box>
                          <Link component="button" onClick={() => open(p.employeeId, 'total')} sx={{ fontSize: 17, fontWeight: 700, textAlign: 'left' }}>{p.name}</Link>
                          <Typography variant="body2" color="text.secondary">{[p.position?.replace(/_/g, ' '), p.team, p.department].filter(Boolean).join(' · ')}</Typography>
                        </Box>
                      </Stack>
                    </TableCell>
                    {FIGURES.map((x) => (
                      <TableCell key={x.key} align="right" sx={{ fontSize: 18, fontWeight: 700 }}>
                        {p[x.key]
                          ? <Link component="button" onClick={() => open(p.employeeId, x.key)} aria-label={`${p.name}: ${p[x.key]} ${x.label.toLowerCase()}`} sx={{ fontSize: 18, fontWeight: 800, color: x.color, minWidth: 32, textAlign: 'right' }}>{p[x.key]}</Link>
                          : <Box component="span" sx={{ color: 'text.disabled' }}>0</Box>}
                      </TableCell>
                    ))}
                    <TableCell align="right" sx={{ fontSize: 16, fontWeight: 700, whiteSpace: 'nowrap' }}>{onTimeText(p) || <Box component="span" sx={{ color: 'text.disabled' }}>-</Box>}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>

          {show && (
            <Paper ref={listRef} sx={{ p: 2.5, borderRadius: 2, scrollMarginTop: 80 }}>
              <Stack direction="row" spacing={2} alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
                <Typography component="h2" sx={{ fontSize: BIG.sub, fontWeight: 800 }}>
                  {person ? person.name : `All ${who}`}: {FIGURES.find((x) => x.key === show)!.label.toLowerCase()} {list ? `(${list.total})` : ''}
                </Typography>
                <SearchField value={found.query} onChange={found.setQuery} placeholder="Search these tasks" width="min(260px, 100%)" />
              </Stack>
              {listError ? <LoadError what="these tasks" error={listError} onRetry={() => setReload((n) => n + 1)} />
                : !list ? <ListSkeleton rows={4} /> : (<>
                  {list.total > list.rows.length && (
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Showing the first {list.rows.length} of {list.total}. Choose fewer days or one person to see the rest.</Typography>
                  )}
                  {list.rows.length === 0 && <Typography sx={{ py: 4, textAlign: 'center', fontSize: BIG.body }} color="text.secondary">No tasks here for these days.</Typography>}
                  {list.rows.length > 0 && shown.length === 0 && (
                    <EmptyState title="No task matches" message={`Nothing in this list holds "${found.query}".`} />
                  )}
                  <Stack spacing={1.5}>{pg.pageRows.map((x) => <TaskCard key={x.id} t={x} query={found.query} extra={<TaskQuick t={x} onChanged={() => setReload((n) => n + 1)} />} onChanged={() => setReload((n) => n + 1)} />)}</Stack>
                  <TablePager {...pg.pager} />
                </>)}
            </Paper>
          )}
        </>)}
    </Stack>
  );
}
