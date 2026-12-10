import { useState, type MouseEvent } from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import ChatBubbleOutlineRoundedIcon from '@mui/icons-material/ChatBubbleOutlineRounded';
import { useNavigate } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import RecordChat from '../../components/RecordChat';
import { toast } from '../../components/toast';
import type { QuickMove, TaskRow } from './mgmt';

/**
 * The quick buttons on a task's row (owner, 2026-12-10, 49.jpg: "quick status change, started or done,
 * and a quick comment"). The server says which ones this person may press (`t.quick`,
 * api/src/management/task-quick.rules.ts), and each goes through the same call as the task's own page:
 *
 *   Start     POST /management/tasks/:id/start
 *   Done      PATCH /tasks/:id - the status rules of the Tasks page
 *   Done      a Management-assigned task: opens its report, which is handed in and approved there
 *   Approve   POST /management/tasks/:id/approve, after a yes
 *   Comment   the task's own chat (RecordChat), which rings the people on it
 */
const LABEL: Record<QuickMove, string> = { start: 'Start', done: 'Done', report: 'Done: write the report', approve: 'Approve' };
const btn = { minHeight: 44, fontSize: 16, fontWeight: 700, textTransform: 'none' as const, borderRadius: 2 };

export default function TaskQuick({ t, onChanged }: { t: TaskRow; onChanged: () => void }) {
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const [talking, setTalking] = useState(false);
  const [said, setSaid] = useState(false);
  const [approving, setApproving] = useState(false);
  const moves = t.quick ?? [];
  const canComment = t.canComment !== false;
  if (!moves.length && !canComment) return null;

  // the row itself opens the task: a button on it must not
  const stop = (e: MouseEvent) => e.stopPropagation();
  const run = async (move: QuickMove) => {
    if (move === 'report') { nav(`/management/tasks/${t.id}#report`); return; }
    if (move === 'approve') { setApproving(true); return; }
    setBusy(true);
    try {
      if (move === 'start') await api.post(`/management/tasks/${t.id}/start`, {});
      else await api.patch(`/tasks/${t.id}`, { status: 'done' });
      toast.success(move === 'start' ? 'Started.' : 'Marked as done.');
      onChanged();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const approve = async () => {
    setBusy(true);
    try { await api.post(`/management/tasks/${t.id}/approve`, {}); toast.success('Approved and closed.'); setApproving(false); onChanged(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const closeChat = () => { setTalking(false); if (said) { setSaid(false); onChanged(); } };

  return (
    <Stack spacing={1} sx={{ mt: 1.5 }} onClick={stop}>
      {moves.map((m) => (
        <Button key={m} fullWidth disabled={busy} variant={m === 'start' ? 'outlined' : 'contained'} color={m === 'start' ? 'primary' : 'success'}
          aria-label={`${LABEL[m]}: ${t.title}`} onClick={() => void run(m)} sx={btn}>{LABEL[m]}</Button>
      ))}
      {canComment && (
        <Button fullWidth variant="text" startIcon={<ChatBubbleOutlineRoundedIcon />} aria-label={`Comment on ${t.title}`} onClick={() => setTalking(true)} sx={btn}>
          Comment
        </Button>
      )}

      <Dialog open={talking} onClose={closeChat} fullWidth maxWidth="sm" onClick={stop}>
        <DialogTitle sx={{ fontWeight: 800, pb: 1 }}>{t.title}</DialogTitle>
        <DialogContent>
          {talking && <RecordChat type="task" id={t.id} to={t.people?.map((p) => p.name).join(', ') || t.assignee} maxHeight={360} onChanged={() => setSaid(true)} />}
        </DialogContent>
        <DialogActions><Button onClick={closeChat} sx={btn}>Close</Button></DialogActions>
      </Dialog>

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
    </Stack>
  );
}
