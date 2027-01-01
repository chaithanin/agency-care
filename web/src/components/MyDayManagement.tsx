import { Paper, Typography, List, ListItemButton, ListItemText, Chip, Stack } from '@mui/material';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { useNavigate } from 'react-router-dom';
import EmptyState from './EmptyState';
import { formatDate } from '../utils/format';
import { statusColor, statusLabel } from '../utils/status';
import TaskQuickUpdate from './task/TaskQuickUpdate';

/**
 * My Day for management (owner, 2026-12-04): Lennie's My Day was empty because a person who runs the
 * business has no visit plans. For management (role manager / admin / super_admin, or position
 * Businessman / Agency Support Manager - the server decides, see api scheduling/my-day-management.rules.ts)
 * My Day also lists their Management tasks and their meetings in the chosen range.
 */
export interface MyDayTask {
  id: string;
  title: string;
  status: string;
  priority?: string | null;
  dueDate: string | null;
  overdueDays: number;
  customerName?: string | null;
  projectName?: string | null;
}
export interface MyDayMeeting {
  id: string;
  type: string;
  title: string;
  meetingDate: string;
  startTime?: string | null;
}
export interface MyDayManagementWork {
  /** null when you may not open this person's tasks: only they and managers can. */
  tasks: MyDayTask[] | null;
  meetings: MyDayMeeting[];
}

const MEETING_TYPE: Record<string, string> = { morning: 'Morning meeting', weekly: 'Weekly meeting', other: 'Meeting' };

/**
 * `management` false: the day of somebody who is not management, opened by someone else (a manager
 * picking a salesperson, 2027-01-01) - their tasks of any kind, not only the Management board's.
 */
export default function MyDayManagement({ work, onChanged, management = true }: { work: MyDayManagementWork; onChanged?: () => void; management?: boolean }) {
  const nav = useNavigate();
  const tasks = work.tasks;
  return (
    <>
      {tasks && (
        <Paper sx={{ mb: 2, scrollMarginTop: 80 }} id="my-day-tasks">
          <Typography variant="subtitle1" fontWeight={700} sx={{ p: 2, pb: 1 }}>
            Tasks ({tasks.length}) — open work due in this range, late first, and work finished in it
          </Typography>
          {tasks.length === 0 ? (
            <EmptyState title="No tasks" message={management ? 'Management tasks due in this date range will appear here.' : 'Tasks given to this person and due in this date range will appear here.'} />
          ) : (
            <List>
              {tasks.map((t) => (
                <ListItemButton key={t.id} divider onClick={() => nav(`/management/tasks/${t.id}`)}>
                  <ListItemText
                    primary={<span><b>{t.dueDate ? formatDate(t.dueDate) : 'No due date'}</b> &nbsp; {t.title}</span>}
                    secondary={[t.customerName, t.projectName].filter(Boolean).join(' · ') || undefined}
                  />
                  <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mr: 1, flexShrink: 0 }}>
                    {t.overdueDays > 0 && (
                      <Chip size="small" color="error" variant="outlined" label={`${t.overdueDays} day${t.overdueDays === 1 ? '' : 's'} late`} />
                    )}
                    {t.priority === 'urgent' && <Chip size="small" color="warning" variant="outlined" label="Urgent" />}
                    <Chip size="small" color={statusColor(t.status)} label={statusLabel(t.status)} />
                    <TaskQuickUpdate taskId={t.id} title={t.title} onChanged={onChanged} />
                  </Stack>
                  <ChevronRightIcon color="action" />
                </ListItemButton>
              ))}
            </List>
          )}
        </Paper>
      )}

      <Paper sx={{ mb: 2, scrollMarginTop: 80 }} id="my-day-meetings">
        <Typography variant="subtitle1" fontWeight={700} sx={{ p: 2, pb: 1 }}>
          Meetings ({work.meetings.length})
        </Typography>
        {work.meetings.length === 0 ? (
          <EmptyState title="No meetings" message={management ? 'Meetings you attend or recorded in this date range will appear here.' : 'Meetings this person attends or recorded in this date range will appear here.'} />
        ) : (
          <List>
            {work.meetings.map((m) => (
              <ListItemButton key={m.id} divider onClick={() => nav(`/management/meetings/${m.id}`)}>
                <ListItemText
                  primary={<span><b>{formatDate(m.meetingDate)}{m.startTime ? ` ${m.startTime}` : ''}</b> &nbsp; {m.title}</span>}
                  secondary={MEETING_TYPE[m.type] ?? 'Meeting'}
                />
                <ChevronRightIcon color="action" />
              </ListItemButton>
            ))}
          </List>
        )}
      </Paper>
    </>
  );
}
