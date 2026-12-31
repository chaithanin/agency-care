import { useCallback, useEffect, useState } from 'react';
import {
  Box, Chip, CircularProgress, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography,
} from '@mui/material';
import { useNavigate } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import { formatDate, formatDateTime } from '../../utils/format';
import { businessToday } from '../../utils/today';
import { AgencyTask, taskBuckets } from '../../utils/agencyProfile';
import LoadError from '../LoadError';
import StaffName from '../StaffName';
import TaskQuickUpdate from '../task/TaskQuickUpdate';

const STATUS_LABEL: Record<string, string> = {
  pending: 'To do', in_progress: 'In progress', waiting: 'Waiting on someone',
  submitted: 'Sent for approval', done: 'Done', overdue: 'Overdue', cancelled: 'Cancelled',
};

function Group({ title, rows, tone, onOpen, onChanged }: {
  title: string; rows: AgencyTask[]; tone?: 'error' | 'default'; onOpen: (taskId: string) => void; onChanged: () => void;
}) {
  if (!rows.length) return null;
  return (
    <Box>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75 }}>
        <Typography variant="subtitle2" fontWeight={700}>{title}</Typography>
        <Chip size="small" color={tone === 'error' ? 'error' : 'default'} label={rows.length} />
      </Stack>
      <Box sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Task</TableCell>
              <TableCell>What to do</TableCell>
              <TableCell>About</TableCell>
              <TableCell>Due</TableCell>
              <TableCell>Raised</TableCell>
              <TableCell>Status</TableCell>
              <TableCell>Owner</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((t) => (
              <TableRow key={t.id} hover sx={{ cursor: 'pointer' }} onClick={() => onOpen(t.id)}>
                <TableCell sx={{ maxWidth: 260 }}>
                  <Typography variant="body2" fontWeight={600} sx={{ wordBreak: 'break-word' }}>{t.title}</Typography>
                  {t.priority && t.priority !== 'medium' && (
                    <Chip size="small" label={t.priority} color={t.priority === 'high' || t.priority === 'urgent' ? 'error' : 'default'}
                      sx={{ height: 16, fontSize: 10, mt: 0.3 }} />
                  )}
                </TableCell>
                {/* The task's own words. Truncated to two lines rather than cut mid-sentence by
                    the cell, and the full text is on the title attribute. */}
                <TableCell sx={{ maxWidth: 320 }}>
                  {t.description ? (
                    <Typography variant="caption" color="text.secondary" title={t.description}
                      sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                      {t.description}
                    </Typography>
                  ) : <Typography variant="caption" color="text.disabled">—</Typography>}
                </TableCell>
                {/* Who the task is about, which is not the same as who it is for. */}
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {t.customerName
                    ? <Typography variant="body2">{t.customerName}</Typography>
                    : <Typography variant="caption" color="text.disabled">—</Typography>}
                  {t.tag && <Chip size="small" variant="outlined" label={t.tag} sx={{ height: 16, fontSize: 10, ml: 0.5 }} />}
                </TableCell>
                <TableCell>
                  <Typography variant="body2" color={tone === 'error' ? 'error' : undefined}>
                    {t.dueDate ? formatDate(t.dueDate) : '—'}
                  </Typography>
                </TableCell>
                {/* A task has a due DATE and no time of day - `dueDate` is a date-only column. So
                    the only clock on a task is when it was raised, and that is what this says
                    rather than inventing a time the record does not have. */}
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  <Typography variant="caption" color="text.secondary">
                    {t.createdAt ? formatDateTime(t.createdAt) : '—'}
                  </Typography>
                </TableCell>
                <TableCell>
                  <Stack direction="row" spacing={0.75} alignItems="center" useFlexGap flexWrap="wrap">
                    <span>{STATUS_LABEL[t.status] ?? t.status}</span>
                    <TaskQuickUpdate taskId={t.id} title={t.title} onChanged={onChanged} />
                  </Stack>
                </TableCell>
                {/* Task.assignedTo is an Employee relation - an EMPLOYEE id (task.service selects it). */}
                <TableCell><StaffName name={t.assignedTo?.name} employeeId={(t.assignedTo as { id?: string } | null | undefined)?.id} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Box>
    </Box>
  );
}

/**
 * The tasks that belong to this agency.
 *
 * The list is the server's — a salesperson sees the tasks they are on, a manager sees them
 * all — so this page never widens what someone can read.
 */
export default function AgencyTasksTab({ agencyId }: { agencyId: string }) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<AgencyTask[] | null>(null);
  const [err, setErr] = useState('');

  const load = useCallback(() => {
    setErr('');
    api.get<AgencyTask[]>('/tasks', { params: { agencyId } })
      .then((r) => setRows(Array.isArray(r.data) ? r.data : []))
      .catch((e) => setErr(errMsg(e)));
  }, [agencyId]);
  useEffect(() => { load(); }, [load]);

  if (err) return <LoadError compact what="the tasks" error={err} onRetry={load} />;
  if (!rows) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>;
  if (!rows.length) return <Typography variant="body2" color="text.secondary">No tasks for this agency.</Typography>;

  const b = taskBuckets(rows, businessToday());
  // Opens THAT task, not the list of every task in the company (owner, 2026-11-17). The detail
  // route finds any task by id - the tag filter that makes /management a manager's view applies
  // to its lists and KPIs, never to `get`.
  const open = (taskId: string) => navigate(`/management/tasks/${taskId}`);

  return (
    <Stack spacing={3}>
      <Group title="Past the deadline" rows={b.overdue} tone="error" onOpen={open} onChanged={load} />
      <Group title="Open" rows={b.open} onOpen={open} onChanged={load} />
      <Group title="Done" rows={b.done} onOpen={open} onChanged={load} />
      <Group title="Cancelled" rows={b.cancelled} onOpen={open} onChanged={load} />
    </Stack>
  );
}
