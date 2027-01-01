import { useCallback, useEffect, useState } from 'react';
import { Box, Button, Chip, Link, Paper, Stack, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import { Link as RouterLink } from 'react-router-dom';
import { api, errMsg } from '../api/client';
import { formatDate } from '../utils/format';
import { statusColor, statusLabel } from '../utils/status';
import { ListSkeleton } from './Skeletons';
import LoadError from './LoadError';
import EmptyState from './EmptyState';
import CustomerRecords from './CustomerRecords';
import TaskQuickUpdate from './task/TaskQuickUpdate';

/**
 * The customer's tasks (2026-12-07). This tab used to keep a list of its own: what was added here
 * never reached My Day & Tasks, the calendar or anybody's notifications, and a task added with
 * "Follow-up task" at the top of the page never showed here. Now it is the same tasks everybody
 * works from. Entries written in the old list stay below, where they can still be read and edited.
 */
interface CustomerTask {
  id: string; title: string; status: string; dueDate: string | null; dueTime: string | null;
  people: string[]; canOpen: boolean;
}

export default function CustomerTasksTab({ customerId, olderCount, reloadKey, onAdd }: {
  customerId: string; olderCount: number; reloadKey: number; onAdd: () => void;
}) {
  const [rows, setRows] = useState<CustomerTask[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    setError('');
    api.get<CustomerTask[]>(`/customer-leads/${customerId}/tasks`)
      .then((r) => setRows(r.data ?? [])).catch((e) => setError(errMsg(e)));
  }, [customerId]);
  useEffect(load, [load, reloadKey]);

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
        <Typography variant="subtitle2" fontWeight={700}>Tasks{rows ? ` (${rows.length})` : ''}</Typography>
        <Button size="small" startIcon={<AddIcon />} variant="contained" onClick={onAdd}>Add task</Button>
      </Stack>
      {error ? <LoadError compact what="this customer's tasks" error={error} onRetry={load} />
        : !rows ? <ListSkeleton rows={3} />
          : !rows.length ? <EmptyState title="No tasks for this customer" message="A task added here also shows on My Day & Tasks for everybody on it." onCreate={onAdd} createLabel="Add task" />
            : (
              <Stack spacing={1}>
                {rows.map((t) => (
                  <Paper key={t.id} variant="outlined" sx={{ p: 1.5 }}>
                    <Stack direction="row" spacing={1} alignItems="flex-start" justifyContent="space-between">
                      <Box sx={{ minWidth: 0 }}>
                        {t.canOpen
                          ? <Link component={RouterLink} to={`/management/tasks/${t.id}`} variant="body2" fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{t.title}</Link>
                          : <Typography variant="body2" fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{t.title}</Typography>}
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                          {t.people.join(', ') || 'Nobody'} · {t.dueDate ? `due ${formatDate(t.dueDate)}${t.dueTime ? ` ${t.dueTime}` : ''}` : 'no due date'}
                        </Typography>
                      </Box>
                      {/* a task this person may not open has no Update either: the box would be refused */}
                      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ flexShrink: 0 }}>
                        <Chip size="small" label={statusLabel(t.status)} color={statusColor(t.status)} />
                        {t.canOpen && <TaskQuickUpdate taskId={t.id} title={t.title} onChanged={load} />}
                      </Stack>
                    </Stack>
                  </Paper>
                ))}
              </Stack>
            )}
      {olderCount > 0 && (
        <Box sx={{ mt: 3 }}>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
            Older entries, kept on this page only. They are not on anybody's task list.
          </Typography>
          <CustomerRecords customerId={customerId} kind="task" canAdd={false} />
        </Box>
      )}
    </Box>
  );
}
