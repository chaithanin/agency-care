import { Box, Chip, IconButton, Tooltip } from '@mui/material';
import AddTaskRoundedIcon from '@mui/icons-material/AddTaskRounded';
import TaskAltRoundedIcon from '@mui/icons-material/TaskAltRounded';
import { Link as RouterLink } from 'react-router-dom';
import AddTaskDialog from './AddTaskDialog';
import TaskQuickUpdate from './task/TaskQuickUpdate';
import { statusColor, statusLabel } from '../utils/status';
import { taskDetailsFrom, taskTitleFrom, type MessageTask, type TaskMessage } from '../utils/messageTask';

/**
 * A message and its task (owner, 2026-12-07: "make a message into a task"). Used by the employee
 * chat, its popped-out windows, the WhatsApp Inbox and the customer's WhatsApp tab, so a message
 * looks and behaves the same in all four.
 */

/** "Make a task", on a message that has none yet. */
export function MakeTaskButton({ from, onClick }: { from: string; onClick: () => void }) {
  return (
    <Tooltip title="Make a task">
      <IconButton size="small" color="inherit" aria-label={`Make a task from the message from ${from}`}
        sx={{ opacity: 0.8, p: 0.5, '&:hover, &:focus-visible': { opacity: 1 } }} onClick={onClick}>
        <AddTaskRoundedIcon sx={{ fontSize: 18 }} />
      </IconButton>
    </Tooltip>
  );
}

/**
 * The task a message became. A link and its Update box (status, report, tag) for the people who may
 * open it; only a label for the others.
 */
export function MessageTaskChip({ task }: { task: MessageTask }) {
  const label = `Task · ${statusLabel(task.status)}`;
  const look = { size: 'small' as const, variant: 'outlined' as const, color: statusColor(task.status), icon: <TaskAltRoundedIcon />, label };
  return task.canOpen
    ? (
      <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }}>
        <Chip {...look} component={RouterLink} to={`/management/tasks/${task.id}`} clickable aria-label={`${label}. Open the task`} />
        <TaskQuickUpdate taskId={task.id} title="the task of this message" />
      </Box>
    )
    : <Tooltip title="Only the people on this task can open it"><Chip {...look} /></Tooltip>;
}

/** The ordinary Add task dialog, filled in from the message. Nothing shows while `message` is null. */
export function MessageTaskDialog({ message, onClose, onSaved }: {
  message: TaskMessage | null; onClose: () => void; onSaved: () => void;
}) {
  if (!message) return null;
  return (
    <AddTaskDialog open onClose={onClose} onCreated={onSaved} postTo={message.postTo}
      defaultTitle={taskTitleFrom(message)} defaultDetails={taskDetailsFrom(message)}
      customerLeadId={message.customerLeadId} originLabel={`message from ${message.from}`} />
  );
}
