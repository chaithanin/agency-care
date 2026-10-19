import { useCallback, useEffect, useState } from 'react';
import {
  Box, Chip, CircularProgress, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography,
} from '@mui/material';
import { useNavigate } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import { formatDate } from '../../utils/format';
import { businessToday } from '../../utils/today';
import { AgencyTask, taskBuckets } from '../../utils/agencyProfile';
import LoadError from '../LoadError';

const STATUS_LABEL: Record<string, string> = {
  pending: 'To do', in_progress: 'In progress', waiting: 'Waiting on someone',
  submitted: 'Sent for approval', done: 'Done', overdue: 'Overdue', cancelled: 'Cancelled',
};

function Group({ title, rows, tone, onOpen }: {
  title: string; rows: AgencyTask[]; tone?: 'error' | 'default'; onOpen: () => void;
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
              <TableCell>Due</TableCell>
              <TableCell>Status</TableCell>
              <TableCell>Owner</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((t) => (
              <TableRow key={t.id} hover sx={{ cursor: 'pointer' }} onClick={onOpen}>
                <TableCell sx={{ maxWidth: 420 }}>
                  <Typography variant="body2" sx={{ wordBreak: 'break-word' }}>{t.title}</Typography>
                </TableCell>
                <TableCell>
                  <Typography variant="body2" color={tone === 'error' ? 'error' : undefined}>
                    {t.dueDate ? formatDate(t.dueDate) : '—'}
                  </Typography>
                </TableCell>
                <TableCell>{STATUS_LABEL[t.status] ?? t.status}</TableCell>
                <TableCell>{t.assignedTo?.name ?? '—'}</TableCell>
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
  const open = () => navigate('/tasks');

  return (
    <Stack spacing={3}>
      <Group title="Past the deadline" rows={b.overdue} tone="error" onOpen={open} />
      <Group title="Open" rows={b.open} onOpen={open} />
      <Group title="Done" rows={b.done} onOpen={open} />
      <Group title="Cancelled" rows={b.cancelled} onOpen={open} />
    </Stack>
  );
}
