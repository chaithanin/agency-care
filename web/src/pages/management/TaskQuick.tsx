import { useContext, useState, type MouseEvent } from 'react';
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import AttachFileRoundedIcon from '@mui/icons-material/AttachFileRounded';
import ChatBubbleOutlineRoundedIcon from '@mui/icons-material/ChatBubbleOutlineRounded';
import { useNavigate } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import Attachments from '../../components/Attachments';
import RecordChat from '../../components/RecordChat';
import CompleteTaskDialog, { completeTask } from '../../components/task/CompleteTaskDialog';
import { toast } from '../../components/toast';
import type { QuickMove, TaskRow } from './mgmt';
import { QuickRow, ROW_BUTTON } from './quickRow';

/**
 * The quick buttons on a task's card (owner, 2026-12-10, 49.jpg: "quick status change, started or done,
 * and a quick comment"; 2026-12-15: on the cards of every Management page, with Attach). The server says
 * which ones this person may press (`t.quick`, `t.canComment`, `t.canAttach`:
 * api/src/management/task-quick.rules.ts), and each goes through the same call as the task's own page:
 *
 *   Start     POST /management/tasks/:id/start
 *   Done      PATCH /tasks/:id - the status rules of the Tasks page, with the completion report
 *             (what happened and the result) written in CompleteTaskDialog first (owner, 2026-12-24)
 *   Done      a Management-assigned task: opens its report, which is handed in and approved there
 *   Approve   POST /management/tasks/:id/approve, after a yes
 *   Comment   the task's own chat (RecordChat), which rings the people on it
 *   Attach    the task's Files (Attachments, entity "task"): the same block as on the task's page
 */
const LABEL: Record<QuickMove, string> = { start: 'Start', done: 'Done', report: 'Done: write the report', approve: 'Approve' };
const btn = { minHeight: 44, fontSize: 16, fontWeight: 700, textTransform: 'none' as const, borderRadius: 2 };

export default function TaskQuick({ t, onChanged }: { t: TaskRow; onChanged: () => void }) {
  const nav = useNavigate();
  // in a task card's bottom row (QuickRow): side by side there; stacked on the board's small cards
  const inRow = useContext(QuickRow);
  const [busy, setBusy] = useState(false);
  const [talking, setTalking] = useState(false);
  const [said, setSaid] = useState(false);
  const [approving, setApproving] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [filing, setFiling] = useState(false);
  const [filed, setFiled] = useState(false);
  const moves = t.quick ?? [];
  const canComment = t.canComment !== false;
  // only where the server said yes: a row without the answer offers no upload that would be refused
  const canAttach = t.canAttach === true;
  if (!moves.length && !canComment && !canAttach) return null;

  // the row itself opens the task: a button on it must not
  const stop = (e: MouseEvent) => e.stopPropagation();
  const run = async (move: QuickMove) => {
    if (move === 'report') { nav(`/management/tasks/${t.id}#report`); return; }
    if (move === 'approve') { setApproving(true); return; }
    if (move === 'done') { setCompleting(true); return; }
    setBusy(true);
    try {
      await api.post(`/management/tasks/${t.id}/start`, {});
      toast.success('Started.');
      onChanged();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const approve = async () => {
    setBusy(true);
    try { await api.post(`/management/tasks/${t.id}/approve`, {}); toast.success('Approved and closed.'); setApproving(false); onChanged(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const closeChat = () => { setTalking(false); if (said) { setSaid(false); onChanged(); } };
  const closeFiles = () => { setFiling(false); if (filed) { setFiled(false); onChanged(); } };

  // In the row: Start and Done half the width each on a phone (a pair on their own line), Comment and
  // Attach sharing the next line with the card's Open; all at their own width on a wide screen.
  const big = inRow ? { ...ROW_BUTTON, flex: { xs: '1 1 calc(50% - 8px)', md: '0 0 auto' }, px: 2.5 } : btn;
  const small = inRow ? { ...ROW_BUTTON, flex: { xs: '1 1 0', md: '0 0 auto' }, bgcolor: 'action.hover', color: 'text.primary' } : btn;
  const Wrap = inRow ? Box : Stack;
  return (
    <Wrap {...(inRow ? { sx: { display: 'contents' } } : { spacing: 1, sx: { mt: 1.5 } })} onClick={stop}>
      {moves.map((m) => (
        <Button key={m} fullWidth={!inRow} disabled={busy} variant={m === 'start' ? 'outlined' : 'contained'} color={m === 'start' ? 'primary' : 'success'}
          aria-label={`${LABEL[m]}: ${t.title}`} onClick={() => void run(m)} sx={big}>{LABEL[m]}</Button>
      ))}
      {canComment && (
        <Button fullWidth={!inRow} variant="text" startIcon={<ChatBubbleOutlineRoundedIcon />} aria-label={`Comment on ${t.title}`} onClick={() => setTalking(true)} sx={small}>
          Comment
        </Button>
      )}
      {canAttach && (
        <Button fullWidth={!inRow} variant="text" startIcon={<AttachFileRoundedIcon />} aria-label={`Attach a file to ${t.title}`} onClick={() => setFiling(true)} sx={small}>
          Attach
        </Button>
      )}

      <Dialog open={talking} onClose={closeChat} fullWidth maxWidth="sm" onClick={stop}>
        <DialogTitle sx={{ fontWeight: 800, pb: 1 }}>{t.title}</DialogTitle>
        <DialogContent>
          {talking && <RecordChat type="task" id={t.id} to={t.people?.map((p) => p.name).join(', ') || t.assignee} maxHeight={360} onChanged={() => setSaid(true)} />}
        </DialogContent>
        <DialogActions><Button onClick={closeChat} sx={btn}>Close</Button></DialogActions>
      </Dialog>

      <Dialog open={filing} onClose={closeFiles} fullWidth maxWidth="sm" onClick={stop}>
        <DialogTitle sx={{ fontWeight: 800, pb: 1 }}>{t.title}</DialogTitle>
        <DialogContent>
          {filing && <Attachments entity="task" id={t.id} label="Files" onChanged={() => setFiled(true)} />}
        </DialogContent>
        <DialogActions><Button onClick={closeFiles} sx={btn}>Close</Button></DialogActions>
      </Dialog>

      <CompleteTaskDialog open={completing} onClose={() => setCompleting(false)} taskIds={[t.id]} title={t.title}
        save={(c) => completeTask(t.id, c)} onDone={() => { toast.success('Marked as done.'); onChanged(); }} />

      <Dialog open={approving} onClose={() => setApproving(false)} onClick={stop}>
        <DialogTitle sx={{ fontWeight: 800 }}>Approve and close this task?</DialogTitle>
        <DialogContent>
          <Typography sx={{ fontSize: 17 }}>{t.title}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Read the report on the task first if you have not. A next follow-up date in the report becomes a new task.</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setApproving(false)} sx={btn}>Cancel</Button>
          <Button variant="contained" color="success" disabled={busy} onClick={() => void approve()} sx={btn}>Approve</Button>
        </DialogActions>
      </Dialog>
    </Wrap>
  );
}
