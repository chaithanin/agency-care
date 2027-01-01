import { useState } from 'react';
import {
  Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Stack, TextField, Typography,
} from '@mui/material';
import { useNavigate } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import { toast } from '../toast';
import CompleteTaskDialog, { type CompletionDraft } from '../task/CompleteTaskDialog';
import TaskQuickUpdate from '../task/TaskQuickUpdate';

export interface OverdueTask { id: string; title: string; customerName?: string | null; dueDate?: string | null }

/**
 * Home's Overdue Tasks (owner, 2026-12-05: "add option to clear overdue tasks, select and clear
 * some"). A row opens its task. **Select** turns the list into ticks: close the ticked ones as Done,
 * or cancel them with a reason - through the Tasks page's own bulk route, so a task this person may
 * not close is refused there and said so, not silently skipped. Done asks for the completion report
 * first (owner, 2026-12-24): one report, written on each ticked task.
 */
export default function OverdueTasksWidget({ items, onChanged, ago }: {
  items: OverdueTask[];
  onChanged: () => void;
  /** "3 days ago", from the page, so both lists word time the same way. */
  ago: (d?: string) => string;
}) {
  const navigate = useNavigate();
  const [selecting, setSelecting] = useState(false);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');
  // the ticked tasks being completed, held while the report is written
  const [completing, setCompleting] = useState<string[] | null>(null);
  // selecting shows every overdue task fetched, not only the first six
  const shown = selecting ? items : items.slice(0, 6);
  const toggle = (id: string) => setTicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const stop = () => { setSelecting(false); setTicked(new Set()); };

  /** The ids that changed. With a completion report, a refusal of the whole request goes back to its dialog. */
  const clear = async (status: 'done' | 'cancelled', why?: string, completion?: CompletionDraft, ids = [...ticked]): Promise<string[]> => {
    setBusy(true);
    try {
      const { data } = await api.post<{ changed?: number; refused?: { id: string; title: string | null; reason: string }[] }>(
        '/tasks/bulk-status', { ids, status, ...(why ? { reason: why } : {}), ...(completion ? { completion } : {}) },
      );
      const done = data?.changed ?? 0;
      const refused = data?.refused ?? [];
      if (done) toast.success(`${done} task${done === 1 ? '' : 's'} ${status === 'done' ? 'marked done' : 'cancelled'}`);
      if (refused.length) toast.error(`${refused.length} not changed: ${refused[0].title ?? 'a task'} — ${refused[0].reason}`);
      setCancelOpen(false); stop(); onChanged();
      const no = new Set(refused.map((r) => r.id));
      return ids.filter((id) => !no.has(id));
    } catch (e) {
      if (completion) throw e;
      toast.error(errMsg(e));
      return [];
    } finally { setBusy(false); }
  };

  return (
    <>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
        <Typography variant="subtitle2" fontWeight={700}>Overdue Tasks <Chip size="small" color="error" label={items.length} /></Typography>
        <Stack direction="row" spacing={0.5}>
          {items.length > 0 && (
            <Button size="small" onClick={() => (selecting ? stop() : setSelecting(true))}>{selecting ? 'Done selecting' : 'Select'}</Button>
          )}
          <Button size="small" onClick={() => navigate('/tasks?status=overdue')}>See All</Button>
        </Stack>
      </Stack>

      {selecting && (
        <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
          <Checkbox size="small" sx={{ p: 0.5 }} checked={ticked.size > 0 && ticked.size === items.length}
            indeterminate={ticked.size > 0 && ticked.size < items.length}
            onChange={() => setTicked(ticked.size === items.length ? new Set() : new Set(items.map((t) => t.id)))}
            inputProps={{ 'aria-label': 'Select all overdue tasks' }} />
          <Typography variant="caption" sx={{ mr: 'auto' }}>{ticked.size} selected</Typography>
          <Button size="small" variant="contained" color="success" disabled={busy || !ticked.size} onClick={() => setCompleting([...ticked])}>Done</Button>
          <Button size="small" variant="outlined" color="warning" disabled={busy || !ticked.size} onClick={() => { setReason(''); setCancelOpen(true); }}>Cancel…</Button>
        </Stack>
      )}

      <Stack spacing={1} sx={selecting ? { maxHeight: 420, overflowY: 'auto' } : undefined}>
        {items.length === 0 && <Typography variant="caption" color="text.secondary">No overdue tasks</Typography>}
        {shown.map((t) => (
          // opens the task: its details, conversation and history (owner, 2026-12-05)
          <Box key={t.id} role="button" tabIndex={0}
            onClick={() => (selecting ? toggle(t.id) : navigate(`/management/tasks/${t.id}`))}
            onKeyDown={(e) => { if (e.key === 'Enter') (selecting ? toggle(t.id) : navigate(`/management/tasks/${t.id}`)); }}
            sx={{ cursor: 'pointer', borderRadius: 1, '&:hover': { bgcolor: 'action.hover' } }}>
            <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={0.5}>
              {selecting && <Checkbox size="small" sx={{ p: 0.25 }} checked={ticked.has(t.id)} tabIndex={-1} inputProps={{ 'aria-label': `Select ${t.title}` }} />}
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography variant="body2" fontWeight={600} noWrap>{t.title}</Typography>
                <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{t.customerName}</Typography>
              </Box>
              <Stack alignItems="flex-end" spacing={0.5} sx={{ flexShrink: 0 }}>
                <Typography variant="caption" color="error" sx={{ whiteSpace: 'nowrap' }}>⏰ {ago(t.dueDate ?? undefined)}</Typography>
                {/* while ticking, a press ticks the row: the Update box waits until Select is over */}
                {!selecting && <TaskQuickUpdate taskId={t.id} title={t.title} onChanged={onChanged} />}
              </Stack>
            </Stack>
            <Divider sx={{ mt: 1 }} />
          </Box>
        ))}
      </Stack>

      <CompleteTaskDialog open={!!completing} onClose={() => setCompleting(null)} taskIds={completing ?? []} count={completing?.length ?? 1}
        title={completing?.length === 1 ? items.find((t) => t.id === completing[0])?.title : undefined}
        save={(c) => clear('done', undefined, c, completing ?? [])} />

      <Dialog open={cancelOpen} onClose={() => !busy && setCancelOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Cancel {ticked.size} task{ticked.size === 1 ? '' : 's'}?</DialogTitle>
        <DialogContent dividers>
          <TextField autoFocus fullWidth multiline minRows={2} label="Why (required, kept on each task)" value={reason} onChange={(e) => setReason(e.target.value)} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCancelOpen(false)} disabled={busy}>Back</Button>
          <Button color="warning" variant="contained" disabled={busy || !reason.trim()} onClick={() => clear('cancelled', reason.trim())}>Cancel them</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
