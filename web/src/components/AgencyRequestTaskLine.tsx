import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Button, Chip, Link, Stack, Typography } from '@mui/material';
import { api, errMsg } from '../api/client';
import { statusLabel } from '../utils/status';
import TaskQuickUpdate from './task/TaskQuickUpdate';

/** The Management task an agency request opened, as the request's GET returns it. */
export interface AgencyRequestTask { id: string; title: string; status: string }

const TASK_STATUS_TEXT: Record<string, string> = {
  pending: 'Not started', in_progress: 'In progress', waiting: 'Waiting for info',
  submitted: 'Pending approval', done: 'Completed', overdue: 'Overdue', cancelled: 'Cancelled',
};

/**
 * The request's Management task (owner, 2026-11-30): a link to it, or - for a request submitted
 * before tasks were, still waiting on somebody - a "Create task" button for its requester or for
 * whoever acts on it now (the server decides `canCreate` and checks it again).
 *
 * `base` is the request's API path: `/advertising-requests/<id>` or `/material-requests/<id>`.
 */
export default function AgencyRequestTaskLine({ base, task, canCreate, onCreated }: {
  base: string; task?: AgencyRequestTask | null; canCreate?: boolean; onCreated?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (task) {
    return (
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }}>
        <Typography variant="body2" color="text.secondary">Management task:</Typography>
        <Link component={RouterLink} to={`/management/tasks/${task.id}`} variant="body2" fontWeight={700}>{task.title}</Link>
        <Chip size="small" variant="outlined" label={TASK_STATUS_TEXT[task.status] ?? statusLabel(task.status)} />
        <TaskQuickUpdate taskId={task.id} title={task.title} onChanged={onCreated} />
      </Stack>
    );
  }
  if (!canCreate) return null;
  const create = async () => {
    setBusy(true); setErr('');
    try { await api.post(`${base}/task`); onCreated?.(); }
    catch (e) { setErr(errMsg(e)); }
    setBusy(false);
  };
  return (
    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }}>
      <Typography variant="body2" color="text.secondary">No management task yet.</Typography>
      <Button size="small" variant="outlined" disabled={busy} onClick={create}>Create task</Button>
      {err && <Typography variant="caption" color="error">{err}</Typography>}
    </Stack>
  );
}
