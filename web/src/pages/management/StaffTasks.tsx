import { useEffect, useRef, useState } from 'react';
import {
  Avatar, Box, Chip, Grid, Link, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import { presetRange } from '../../components/dateRangePresets';
import DrillDown from '../../components/DrillDown';
import EmptyState from '../../components/EmptyState';
import LoadError from '../../components/LoadError';
import SearchField, { NoMatchRow, useTextFilter } from '../../components/SearchField';
import { ListSkeleton } from '../../components/Skeletons';
import TablePager from '../../components/TablePager';
import { PrivateTaskChip } from '../../components/task/TaskVisibility';
import { usePagination } from '../../hooks/usePagination';
import { formatDate } from '../../utils/format';
import { businessMonth, monthRange } from '../../utils/today';
import { BIG, dueText, shownStatus } from './mgmt';

/**
 * Sellers' tasks (owner, 2026-12-08: "search they name and see how many total they have ... how many
 * pending and how many completed, as of today or this week or yesterday, or by month, or from this
 * date to this date"). Every task of a person, whichever page made it; the other filters on this page
 * hold only the work assigned in Management. Which task belongs to which days is decided on the server
 * (api/src/management/staff-tasks.rules.ts), and a number and the list it opens are the same rule.
 *
 * What is chosen lives in the address, so Back from a task returns to the same list.
 */
type Figure = 'total' | 'pending' | 'overdue' | 'completed';
type Counts = Record<Figure, number>;
interface Person extends Counts { employeeId: string; name: string; nickname?: string | null; code?: string | null; position?: string | null; photoUrl?: string | null }
interface Summary { from: string; to: string; all: Counts; people: Person[] }
interface Task {
  id: string; title: string; status: string; overdueDays: number; dueDate?: string | null; doneAt?: string | null;
  assignee?: string | null; assigneeCount?: number; assignedBy?: string | null; visibility?: string;
  agencyName?: string | null; customerName?: string | null; projectName?: string | null; unitNo?: string | null;
}

const FIGURES: { key: Figure; label: string; color: string }[] = [
  { key: 'total', label: 'Total', color: '#2563EB' },
  { key: 'pending', label: 'Pending', color: '#EA580C' },
  { key: 'overdue', label: 'Overdue', color: '#DC2626' },
  { key: 'completed', label: 'Completed', color: '#16A34A' },
];
const PERIODS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['this_week', 'This week'], ['this_month', 'This month']] as const;
const NO_TASKS: Task[] = [];
const personFields = (p: Person) => [p.name, p.nickname, p.code];
const taskFields = (t: Task) => [t.title, t.agencyName, t.customerName, t.projectName, t.unitNo, t.assignee, t.assignedBy];
const dayText = (d: string) => formatDate(d, { day: 'numeric', month: 'long', year: 'numeric' });

export default function StaffTasks() {
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const group = sp.get('group') === 'management' ? 'management' : 'sellers';
  const period = sp.get('period') ?? 'today';
  const today = presetRange('today').from;
  const from = sp.get('from') || today;
  const to = sp.get('to') || from;
  const personId = sp.get('person') ?? '';
  const figure = FIGURES.find((f) => f.key === sp.get('show'))?.key ?? null;
  const set = (change: Record<string, string | null>) => {
    const n = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(change)) { if (v) n.set(k, v); else n.delete(k); }
    setSp(n, { replace: true });
  };
  const setRange = (p: string, r: { from: string; to: string }) => set({ period: p, from: r.from, to: r.to });

  // a preset is worked out again each time, so a page left open overnight does not keep yesterday
  const preset = PERIODS.some(([k]) => k === period);
  const range = preset ? presetRange(period) : { from, to };
  const { from: f, to: t } = range;

  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    setData(null); setError('');
    api.get<Summary>('/management/staff-tasks', { params: { group, from: f, to: t } })
      .then((r) => { if (live) setData(r.data); })
      .catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [group, f, t, reload]);

  const { query, setQuery, filter } = useTextFilter<Person>(personFields);
  const people = filter(data?.people ?? []);
  // one name left by the search is that person: their figures show without another click
  const person = data?.people.find((p) => p.employeeId === personId) ?? (query.trim() && people.length === 1 ? people[0] : null);
  const listOf = person?.employeeId ?? '';
  const show = figure ?? (person ? 'total' : null);

  const [list, setList] = useState<{ total: number; rows: Task[] } | null>(null);
  const [listError, setListError] = useState('');
  const found = useTextFilter<Task>(taskFields);
  const ready = !!data;
  useEffect(() => {
    if (!ready || !show) { setList(null); return undefined; }
    let live = true;
    setList(null); setListError('');
    api.get<{ total: number; rows: Task[] }>('/management/staff-tasks/list', { params: { group, from: f, to: t, list: show, ...(listOf ? { employeeId: listOf } : {}) } })
      .then((r) => { if (live) setList(r.data); })
      .catch((e) => { if (live) setListError(errMsg(e)); });
    return () => { live = false; };
  }, [ready, show, listOf, group, f, t]);
  const shown = list ? found.filter(list.rows) : NO_TASKS;
  const pg = usePagination(shown, 'management.staffTasks');

  const listRef = useRef<HTMLDivElement>(null);
  const open = (employeeId: string | null, key: Figure) => {
    set({ person: employeeId, show: key });
    requestAnimationFrame(() => listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  const who = group === 'sellers' ? 'sellers' : 'managers';
  const days = f === t ? dayText(f) : `${dayText(f)} to ${dayText(t)}`;
  const counts = person ?? data?.all;
  const chip = { fontWeight: 700, fontSize: 16, height: 42, px: 0.75 };

  return (
    <Stack spacing={2.5}>
      <Paper sx={{ p: 2.5, borderRadius: 2 }}>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center" role="group" aria-label="Period">
          {PERIODS.map(([k, l]) => (
            <Chip key={k} label={l} onClick={() => setRange(k, presetRange(k))} color={period === k ? 'primary' : 'default'} variant={period === k ? 'filled' : 'outlined'} sx={chip} />
          ))}
          <Chip label="Choose a month" onClick={() => setRange('month', monthRange(f))} color={period === 'month' ? 'primary' : 'default'} variant={period === 'month' ? 'filled' : 'outlined'} sx={chip} />
          <Chip label="From date to date" onClick={() => setRange('custom', range)} color={period === 'custom' ? 'primary' : 'default'} variant={period === 'custom' ? 'filled' : 'outlined'} sx={chip} />
          {period === 'month' && (
            <TextField size="small" type="month" label="Month" value={f.slice(0, 7)} InputLabelProps={{ shrink: true }} inputProps={{ max: businessMonth() }}
              onChange={(e) => e.target.value && setRange('month', monthRange(e.target.value))} />
          )}
          {period === 'custom' && (
            <Stack direction="row" spacing={1} sx={{ width: { xs: '100%', sm: 'auto' } }}>
              <TextField size="small" type="date" sx={{ flex: 1, minWidth: 0 }} label="From" value={f} InputLabelProps={{ shrink: true }}
                onChange={(e) => e.target.value && setRange('custom', { from: e.target.value, to: e.target.value > t ? e.target.value : t })} />
              <TextField size="small" type="date" sx={{ flex: 1, minWidth: 0 }} label="To" value={t} InputLabelProps={{ shrink: true }} inputProps={{ min: f }}
                onChange={(e) => e.target.value && e.target.value >= f && setRange('custom', { from: f, to: e.target.value })} />
            </Stack>
          )}
        </Stack>
        <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap alignItems="center" sx={{ mt: 2 }}>
          <ToggleButtonGroup exclusive size="small" value={group} aria-label="Whose tasks"
            onChange={(_, v) => v && set({ group: v === 'sellers' ? null : v, person: null })}>
            <ToggleButton value="sellers" sx={{ textTransform: 'none', fontSize: 16, fontWeight: 700, px: 2 }}>Sellers</ToggleButton>
            <ToggleButton value="management" sx={{ textTransform: 'none', fontSize: 16, fontWeight: 700, px: 2 }}>Managers</ToggleButton>
          </ToggleButtonGroup>
          <SearchField value={query} onChange={(v) => { setQuery(v); if (personId) set({ person: null }); }} placeholder={`Search a ${who.slice(0, -1)}'s name`} width="min(300px, 100%)" />
        </Stack>
      </Paper>

      {error ? <LoadError what="the tasks" error={error} onRetry={() => setReload((n) => n + 1)} />
        : !data || !counts ? <Paper><ListSkeleton rows={5} /></Paper> : (<>
          <Box>
            <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
              <Typography component="h2" sx={{ fontSize: BIG.sub, fontWeight: 800 }}>{person ? person.name : `All ${who}`}</Typography>
              <Typography sx={{ fontSize: BIG.body }} color="text.secondary">{days}</Typography>
              {person && <Chip label={`Show all ${who}`} onClick={() => { setQuery(''); set({ person: null, show: null }); }} />}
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
            </Typography>
          </Box>

          <TableContainer component={Paper} sx={{ borderRadius: 2 }}>
            <Table>
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontSize: 16, fontWeight: 800 }}>{group === 'sellers' ? 'Seller' : 'Manager'}</TableCell>
                  {FIGURES.map((x) => <TableCell key={x.key} align="right" sx={{ fontSize: 16, fontWeight: 800 }}>{x.label}</TableCell>)}
                </TableRow>
              </TableHead>
              <TableBody>
                {data.people.length === 0 && <TableRow><TableCell colSpan={5}><EmptyState title={`No ${who} to show`} message="Nobody active is in this group, or on your team." /></TableCell></TableRow>}
                {data.people.length > 0 && people.length === 0 && <NoMatchRow query={query} cols={5} what="name" onClear={() => setQuery('')} />}
                {people.map((p) => (
                  <TableRow key={p.employeeId} hover selected={p.employeeId === listOf}>
                    <TableCell>
                      <Stack direction="row" spacing={1.5} alignItems="center">
                        <Avatar src={p.photoUrl || undefined} sx={{ width: 40, height: 40 }}>{p.name.slice(0, 2).toUpperCase()}</Avatar>
                        <Box>
                          <Link component="button" onClick={() => open(p.employeeId, 'total')} sx={{ fontSize: 17, fontWeight: 700, textAlign: 'left' }}>{p.name}</Link>
                          <Typography variant="body2" color="text.secondary">{p.position?.replace(/_/g, ' ') ?? ''}</Typography>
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
                  <TableContainer>
                    <Table size="small">
                      <TableHead>
                        <TableRow>{['Task', 'Responsible', 'When', 'Status'].map((h) => <TableCell key={h} sx={{ fontSize: 15, fontWeight: 800 }}>{h}</TableCell>)}</TableRow>
                      </TableHead>
                      <TableBody>
                        {list.rows.length === 0 && <TableRow><TableCell colSpan={4} sx={{ py: 4, textAlign: 'center', color: 'text.secondary' }}>No tasks here for these days.</TableCell></TableRow>}
                        {list.rows.length > 0 && shown.length === 0 && <NoMatchRow query={found.query} cols={4} what="task" onClear={() => found.setQuery('')} />}
                        {pg.pageRows.map((x) => {
                          const st = shownStatus(x);
                          return (
                            <TableRow key={x.id} hover onClick={() => nav(`/management/tasks/${x.id}`)} sx={{ cursor: 'pointer' }}>
                              <TableCell sx={{ minWidth: 200, maxWidth: 460 }}>
                                <Link component="button" onClick={(e) => { e.stopPropagation(); nav(`/management/tasks/${x.id}`); }} sx={{ fontSize: 16, fontWeight: 700, textAlign: 'left', overflowWrap: 'anywhere' }}>{x.title}</Link>
                                <Typography variant="body2" color="text.secondary">{[x.agencyName, x.customerName, x.projectName, x.unitNo].filter(Boolean).join(' · ')}</Typography>
                                <PrivateTaskChip visibility={x.visibility} />
                              </TableCell>
                              <TableCell sx={{ fontSize: 16 }}>{x.assignee ?? '—'}{(x.assigneeCount ?? 1) > 1 ? ` +${(x.assigneeCount ?? 1) - 1}` : ''}</TableCell>
                              <TableCell sx={{ fontSize: 16, whiteSpace: 'nowrap' }}>{x.status === 'done' ? `Finished ${x.doneAt ? formatDate(x.doneAt) : ''}` : dueText(x.dueDate, x.overdueDays)}</TableCell>
                              <TableCell><Box component="span" sx={{ px: 1.25, py: 0.5, borderRadius: 1.5, bgcolor: st.bg, color: st.color, fontSize: 14, fontWeight: 800, whiteSpace: 'nowrap' }}>{st.label}</Box></TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </TableContainer>
                  <TablePager {...pg.pager} />
                </>)}
            </Paper>
          )}
        </>)}
    </Stack>
  );
}
