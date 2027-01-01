import { useCallback, useEffect, useState } from 'react';
import {
  Avatar, Box, Button, Chip, Link, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, Tooltip, Typography,
} from '@mui/material';
import AddTaskRoundedIcon from '@mui/icons-material/AddTaskRounded';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import { Link as RouterLink } from 'react-router-dom';
import { errMsg } from '../../api/client';
import { teamRequestsApi, type TeamRequest } from '../../api/teamRequests';
import { matchesTeamFilter, personStatusLabel, teamRequestFilters, teamRequestStatusLabel, type TeamRequestFilter } from '../../utils/teamRequests';
import { formatDate } from '../../utils/format';
import { statusColor } from '../../utils/status';
import TaskQuickUpdate from '../task/TaskQuickUpdate';
import { usePagination } from '../../hooks/usePagination';
import { usePageState } from '../../hooks/usePageState';
import { staffPhotoFor, useStaffPhotos } from '../../hooks/useStaffPhotos';
import { initialsOf } from '../PersonChip';
import StaffName from '../StaffName';
import EmptyState from '../EmptyState';
import LoadError from '../LoadError';
import SearchField, { NoMatchRow, useTextFilter } from '../SearchField';
import { TableSkeleton } from '../Skeletons';
import TablePager from '../TablePager';

const NONE: TeamRequest[] = [];

/** The requests you may see, for a page that also shows their number. `rows` is null while they load. */
export function useTeamRequests() {
  const [rows, setRows] = useState<TeamRequest[] | null>(null);
  const [error, setError] = useState('');
  const reload = useCallback(() => {
    setError('');
    teamRequestsApi.list().then(setRows).catch((e) => { setRows((r) => r ?? []); setError(errMsg(e)); });
  }, []);
  useEffect(reload, [reload]);
  return { rows, error, reload };
}

const COLS = ['Status', 'Request', 'Agency', 'Assigned to', 'Due', 'Asked by', 'Sent'];

/**
 * Every request about an agency sent to staff, and whether it is done (owner, 2026-12-08: "see all
 * the list of the request and see the status if it is done or pending"). One list, used by Agency
 * Approvals and Agency Requests. Status comes first, so it is on screen on a phone too. Each person
 * is shown with where their own part stands, and opens their task.
 */
export default function TeamRequestsList({ rows, error, onRetry, onNew, onlyId, onShowAll }: {
  rows: TeamRequest[] | null;
  error: string;
  onRetry: () => void;
  /** Offered in the empty list. */
  onNew?: () => void;
  /** Show one request only: a row of the "All" list on Agency Requests opens here. */
  onlyId?: string | null;
  onShowAll?: () => void;
}) {
  const [filter, setFilter] = usePageState<TeamRequestFilter>('teamRequests.filter', 'all');
  const { query, setQuery, filter: search } = useTextFilter<TeamRequest>(
    (r) => [r.title, r.details, r.agency?.name, r.agency?.code, r.askedBy, ...r.people.map((p) => p.name)], '', 'teamRequests.q',
  );
  const all = rows ?? NONE;
  const only = onlyId ? all.find((r) => r.id === onlyId) : undefined;
  const shown = only ? [only] : search(all.filter((r) => matchesTeamFilter(r, filter)));
  const pg = usePagination(shown, 'team-requests');
  // every staff name with its face (owner, 2026-12-28: "please add profile picture of the user")
  const photos = useStaffPhotos();

  return (
    <Box>
      {error && <LoadError what="the requests" error={error} onRetry={onRetry} />}
      {only ? (
        <Chip sx={{ mb: 1.5 }} label="Showing one request" onDelete={onShowAll} />
      ) : (
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" sx={{ mb: 1.5 }}>
          <SearchField value={query} onChange={setQuery} placeholder="Search request, agency or person" width={280} />
          {teamRequestFilters(all).map((f) => (
            <Chip key={f.key} label={`${f.label} (${f.count})`} onClick={() => setFilter(f.key)} aria-pressed={filter === f.key}
              color={filter === f.key ? 'primary' : 'default'} variant={filter === f.key ? 'filled' : 'outlined'} />
          ))}
        </Stack>
      )}
      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead><TableRow>{COLS.map((h) => <TableCell key={h} sx={{ whiteSpace: 'nowrap' }}>{h}</TableCell>)}</TableRow></TableHead>
          <TableBody>
            {rows === null && <TableSkeleton rows={4} cols={COLS.length} />}
            {rows !== null && !error && all.length === 0 && (
              <TableRow><TableCell colSpan={COLS.length} sx={{ p: 0, borderBottom: 0 }}>
                <EmptyState icon={<AddTaskRoundedIcon />} title="No requests yet"
                  message="A request about an agency sent to your team appears here, with who has done theirs."
                  {...(onNew ? { createLabel: 'New request', onCreate: onNew } : {})} />
              </TableCell></TableRow>
            )}
            {all.length > 0 && shown.length === 0 && (query.trim()
              ? <NoMatchRow query={query} cols={COLS.length} what="request" onClear={() => setQuery('')} />
              : (
                <TableRow><TableCell colSpan={COLS.length} align="center" sx={{ py: 4 }}>
                  <Typography variant="body2" color="text.secondary">No request has this status.</Typography>
                  <Button size="small" onClick={() => setFilter('all')}>Show all</Button>
                </TableCell></TableRow>
              ))}
            {pg.pageRows.map((r) => {
              const openable = r.people.find((p) => p.canOpen);
              return (
                <TableRow key={r.id} hover sx={{ verticalAlign: 'top' }}>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    <Chip size="small" color={statusColor(r.status)} label={teamRequestStatusLabel(r)} />
                    {r.overdueDays > 0 && (
                      <Typography variant="caption" color="error" display="block" mt={0.5}>
                        {r.overdueDays} {r.overdueDays === 1 ? 'day' : 'days'} overdue
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell sx={{ minWidth: 200, maxWidth: 360 }}>
                    {openable
                      ? <Link component={RouterLink} to={`/management/tasks/${openable.taskId}`} underline="hover" color="inherit" fontWeight={700}>{r.title}</Link>
                      : <b>{r.title}</b>}
                    {r.details && (
                      <Typography variant="caption" color="text.secondary" sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                        {r.details}
                      </Typography>
                    )}
                    {r.fileCount > 0 && (
                      <Chip size="small" variant="outlined" icon={<AttachFileIcon />} sx={{ mt: 0.5 }}
                        label={`${r.fileCount} ${r.fileCount === 1 ? 'file' : 'files'}`} />
                    )}
                  </TableCell>
                  <TableCell sx={{ minWidth: 120 }}>
                    {r.agency ? <Link component={RouterLink} to={`/agencies/${r.agency.id}`} underline="hover">{r.agency.name}</Link> : '—'}
                  </TableCell>
                  <TableCell>
                    <Stack gap={0.5} alignItems="flex-start">
                      {r.people.map((p) => {
                        // the first person on the task wears the chip's face; the label names everyone
                        const face = p.staff?.[0] ?? { name: p.name, employeeId: null };
                        const chip = (
                          <Chip size="small" variant="outlined" color={statusColor(p.status === 'overdue' ? 'pending' : p.status)}
                            avatar={<Avatar alt="" src={staffPhotoFor(photos, { employeeId: face.employeeId, name: face.name }) || undefined}>{initialsOf(face.name)}</Avatar>}
                            label={`${p.name} · ${personStatusLabel(p.status)}`}
                            {...(p.canOpen ? { component: RouterLink, to: `/management/tasks/${p.taskId}`, clickable: true } : {})} />
                        );
                        // each person's chip is that person's own task: its Update box is theirs
                        const update = p.canOpen ? <TaskQuickUpdate taskId={p.taskId} title={`${r.title ?? 'Request'} (${p.name})`} onChanged={onRetry} /> : null;
                        return (
                          <Stack key={p.taskId} direction="row" spacing={0.5} alignItems="center">
                            {p.reason ? <Tooltip title={`Reason: ${p.reason}`}>{chip}</Tooltip> : <Box>{chip}</Box>}
                            {update}
                          </Stack>
                        );
                      })}
                    </Stack>
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.dueDate ? formatDate(r.dueDate) : '—'}</TableCell>
                  <TableCell><StaffName name={r.askedBy} employeeId={r.askedByEmployeeId} size={22} /></TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(r.createdAt)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        <TablePager {...pg.pager} />
      </Paper>
    </Box>
  );
}
