import { createContext, useContext, useEffect, useState, type SyntheticEvent } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography,
} from '@mui/material';
import EditNoteRoundedIcon from '@mui/icons-material/EditNoteRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import { useNavigate } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import RecordChat from '../RecordChat';
import TaskQuick from '../../pages/management/TaskQuick';
import { shownStatus, type TaskRow } from '../../pages/management/mgmt';
import { formatDate } from '../../utils/format';

/**
 * Update a task from any list it is in (owner, 2026-12-30, on the Management Dashboard's Overdue tasks
 * box with the space beside each status ringed: "add button to easily change task status from here ...
 * if they click it open small box to insert report or tag someone and change status, easily and fast
 * option to change task status from all reports view interface").
 *
 * One small button beside the task's status. It opens one small box:
 *
 *   the task          its title, its status as the Management pages say it, when it is due, Open the task
 *   Change status     the quick buttons of the Management cards (TaskQuick): Start, Done, Done: write the
 *                     report, Approve, and Attach. GET /management/tasks/:id says which this person may
 *                     press (task-quick.rules.ts); Done asks for the completion report (CompleteTaskDialog)
 *   Write an update   the task's own chat (RecordChat): @name tags somebody and rings them
 *
 * Nothing here decides anything. Every press goes through the call the task's own page makes, and
 * somebody who may only read the task sees it and its chat with no buttons. The box loads the task
 * itself, so a list only needs the task's id: `<TaskQuickUpdate taskId={id} title={title} onChanged={reload} />`.
 * Skill: .claude/skills/quick-task-update. Guard: api/test/web/quick-task-update-everywhere.spec.ts.
 */
export interface TaskQuickUpdateProps {
  taskId: string;
  /** Shown on the button's label for screen readers before the task is loaded. */
  title?: string | null;
  /** After a status change, a report or a message: the list reloads. */
  onChanged?: () => void;
  /** `icon` keeps a narrow column narrow: the pencil alone, with the same label. */
  variant?: 'button' | 'icon';
}

const big = { minHeight: 44, fontSize: 16, fontWeight: 700, textTransform: 'none' as const, borderRadius: 2 };

/**
 * True inside the box. The box shows the task's chat, and a line in a chat can carry another task's
 * chip (MessageTaskChip) with this button on it: inside the box it is left out, so a box never opens
 * a box.
 */
const InQuickUpdate = createContext(false);

// A row that opens its record when pressed must not open it when this button is, nor when anything
// in the box is pressed or typed in: the box is in a portal, and React passes its clicks and keys up to
// the row (an Enter in the chat would open the row's task on a row that listens for Enter).
const stop = (e: SyntheticEvent) => e.stopPropagation();
const STOP = { onClick: stop, onMouseDown: stop, onTouchStart: stop, onKeyDown: stop, onKeyUp: stop } as const;

export default function TaskQuickUpdate({ taskId, title, onChanged, variant = 'button' }: TaskQuickUpdateProps) {
  const inside = useContext(InQuickUpdate);
  const [open, setOpen] = useState(false);
  if (inside || !taskId) return null;
  const label = `Update the task${title ? `: ${title}` : ''}`;
  return (
    // pdf-hide / no-print: a button means nothing on a list exported to PDF or printed
    <Box component="span" className="pdf-hide no-print" {...STOP} sx={{ display: 'inline-flex', '@media print': { display: 'none' } }}>
      <Button size="small" variant="outlined" aria-label={label} title="Change the status, write a report or tag somebody"
        startIcon={variant === 'button' ? <EditNoteRoundedIcon /> : undefined}
        onClick={() => setOpen(true)}
        sx={{ minHeight: 32, minWidth: variant === 'icon' ? 36 : undefined, px: variant === 'icon' ? 0.75 : 1.25, py: 0.25, fontWeight: 700,
          textTransform: 'none', borderRadius: 999, whiteSpace: 'nowrap', lineHeight: 1.2 }}>
        {variant === 'icon' ? <EditNoteRoundedIcon fontSize="small" /> : 'Update'}
      </Button>
      {open && (
        <InQuickUpdate.Provider value>
          <UpdateBox taskId={taskId} title={title} onClose={() => setOpen(false)} onChanged={onChanged} />
        </InQuickUpdate.Provider>
      )}
    </Box>
  );
}

function UpdateBox({ taskId, title, onClose, onChanged }: {
  taskId: string; title?: string | null; onClose: () => void; onChanged?: () => void;
}) {
  const nav = useNavigate();
  const [task, setTask] = useState<TaskRow | null>(null);
  const [error, setError] = useState('');
  const [again, setAgain] = useState(0);
  const [changed, setChanged] = useState(false);

  useEffect(() => {
    let live = true;
    setError('');
    api.get<TaskRow>(`/management/tasks/${encodeURIComponent(taskId)}`)
      .then((r) => { if (live) setTask(r.data); })
      .catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [taskId, again]);

  const moved = () => { setChanged(true); setAgain((n) => n + 1); };
  const close = () => { onClose(); if (changed) onChanged?.(); };
  const status = task ? shownStatus(task) : null;
  // the chat sits in the box itself, so TaskQuick's own Comment button would open a second copy of it
  const buttons = task ? { ...task, canComment: false } : null;
  const closed = task?.status === 'done' || task?.status === 'cancelled';

  return (
    <Dialog open onClose={close} fullWidth maxWidth="sm" aria-labelledby={`update-${taskId}`}>
      <DialogTitle id={`update-${taskId}`} sx={{ fontWeight: 800, pb: 0.5 }}>Update task</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {!task && !error && <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>}
        {task && status && (
          <Stack spacing={2}>
            <Box>
              <Typography sx={{ fontSize: 17, fontWeight: 700, overflowWrap: 'anywhere' }}>{task.title || title}</Typography>
              <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap" sx={{ mt: 0.75 }}>
                <Chip size="small" label={status.label} sx={{ bgcolor: status.bg, color: status.color, fontWeight: 700 }} />
                {task.dueDate && <Typography variant="body2" color="text.secondary">Due {formatDate(task.dueDate)}</Typography>}
                {task.assignee && <Typography variant="body2" color="text.secondary">· {task.assignee}</Typography>}
              </Stack>
            </Box>

            <Box>
              <Typography variant="overline" color="text.secondary" sx={{ fontWeight: 800 }}>Change status</Typography>
              {closed && (
                <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
                  This task is {task.status === 'done' ? 'done' : 'cancelled'}. Its report and messages stay on it.
                </Typography>
              )}
              {buttons && ((buttons.quick?.length ?? 0) > 0 || buttons.canAttach)
                ? <TaskQuick t={buttons} onChanged={moved} />
                : !closed && (
                  <Typography variant="body2" color="text.secondary">
                    You may read this task. Its status is changed by the people on it, or on the task page.
                  </Typography>
                )}
            </Box>

            {task.canComment !== false && (
              <Box>
                <Typography variant="overline" color="text.secondary" sx={{ fontWeight: 800 }}>Write an update or tag somebody (@name)</Typography>
                {/* no `people`: the chat tags by login, and a task's people are staff records; it offers everybody */}
                <RecordChat type="task" id={task.id}
                  to={task.people?.map((p) => p.name).join(', ') || task.assignee} maxHeight={260} showFollowUp={false}
                  remind={!closed} onChanged={() => setChanged(true)} />
              </Box>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2, gap: 1, flexWrap: 'wrap' }}>
        <Button startIcon={<OpenInNewRoundedIcon />} onClick={() => { close(); nav(`/management/tasks/${encodeURIComponent(taskId)}`); }} sx={big}>
          Open the task
        </Button>
        <Box sx={{ flex: 1 }} />
        <Button variant="contained" onClick={close} sx={big}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
