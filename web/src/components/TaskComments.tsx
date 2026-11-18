import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Avatar, Box, Button, Chip, CircularProgress, Paper, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import NotificationsActiveRoundedIcon from '@mui/icons-material/NotificationsActiveRounded';
import { api, errMsg } from '../api/client';
import { formatDateTime } from '../utils/format';
import LoadError from './LoadError';
import { toast } from './toast';
import { staffPhotoFor, useStaffPhotos } from '../hooks/useStaffPhotos';

/**
 * Talking about a task (owner, 2026-11-17: "allow me to communicate with seller on his task and
 * send reminder to him").
 *
 * A task could be assigned, started, submitted, approved and sent back, and at no point could the
 * two people involved say anything to each other about it. The only words a task carried were a
 * rejection reason and a single `report.managerComment` — so a manager asking "where is this?" had
 * to leave the system to ask, and the answer came back somewhere nobody else could see it.
 *
 * ── Why a reminder is written into the thread ──
 *
 * A nudge that is only sent is invisible afterwards. The next person who wonders sends another
 * one, and the assignee has no way to show they already answered. So Remind writes a line here,
 * marked as a reminder, and notifies — one action, one visible record.
 */

export interface TaskComment {
  id: string;
  body: string;
  reminder: boolean;
  createdAt: string;
  authorId: string;
  authorName?: string | null;
  mine?: boolean;
}

const initials = (name?: string | null) =>
  (name ?? '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';

export default function TaskComments({ taskId, canRemind, assigneeName, onChanged }: {
  taskId: string;
  /** False once the task is closed — there is nothing left to ask for. */
  canRemind: boolean;
  assigneeName?: string | null;
  onChanged?: () => void;
}) {
  const photos = useStaffPhotos();
  const [rows, setRows] = useState<TaskComment[] | null>(null);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(() => {
    setError('');
    api.get<TaskComment[]>(`/management/tasks/${taskId}/comments`)
      .then((r) => setRows(Array.isArray(r.data) ? r.data : []))
      // Reported, not swallowed: an empty thread and a failed fetch look identical, and the first
      // reads as "nobody has said anything".
      .catch((e) => { setRows([]); setError(errMsg(e)); });
  }, [taskId]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'nearest' }); }, [rows?.length]);

  const send = async () => {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    try {
      await api.post(`/management/tasks/${taskId}/comments`, { body });
      setText('');
      load();
      onChanged?.();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  const remind = async () => {
    if (busy) return;
    setBusy(true);
    try {
      // Whatever is typed goes with the nudge, so "any update on this?" arrives as the reminder
      // rather than as a separate message the assignee has to piece together.
      const { data } = await api.post<{ notified?: number }>(`/management/tasks/${taskId}/remind`, { note: text.trim() || undefined });
      setText('');
      toast.success(data?.notified ? `Reminder sent to ${data.notified} ${data.notified === 1 ? 'person' : 'people'}` : 'Reminder posted');
      load();
      onChanged?.();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
        <Typography variant="subtitle2" fontWeight={700}>Conversation</Typography>
        {rows && <Chip size="small" label={rows.length} />}
        {!rows && <CircularProgress size={14} />}
      </Stack>

      {error && <LoadError compact what="the conversation" error={error} onRetry={load} />}

      {rows && rows.length === 0 && !error && (
        <Typography variant="caption" color="text.secondary">
          Nothing said yet. Ask a question here and {assigneeName ?? 'the assignee'} is told about it.
        </Typography>
      )}

      {rows && rows.length > 0 && (
        <Stack spacing={1.25} sx={{ maxHeight: 360, overflowY: 'auto', pr: 0.5 }}>
          {rows.map((c) => (
            <Stack key={c.id} direction="row" spacing={1.25} alignItems="flex-start">
              <Avatar src={c.reminder ? undefined : staffPhotoFor(photos, { userId: c.authorId, name: c.authorName })}
                sx={{ width: 28, height: 28, fontSize: 12, bgcolor: c.reminder ? 'warning.main' : 'primary.main' }}>
                {c.reminder ? '!' : initials(c.authorName)}
              </Avatar>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Stack direction="row" spacing={0.75} alignItems="baseline" flexWrap="wrap">
                  <Typography variant="caption" fontWeight={700}>{c.authorName ?? 'Someone'}</Typography>
                  {c.reminder && <Chip size="small" color="warning" label="Reminder" sx={{ height: 16, fontSize: 10 }} />}
                  <Typography variant="caption" color="text.secondary">{formatDateTime(c.createdAt)}</Typography>
                </Stack>
                <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{c.body}</Typography>
              </Box>
            </Stack>
          ))}
          <div ref={endRef} />
        </Stack>
      )}

      <Stack direction="row" spacing={1} sx={{ mt: 1.5 }} alignItems="flex-end">
        <TextField
          size="small" fullWidth multiline maxRows={4}
          placeholder={`Write to ${assigneeName ?? 'the assignee'}…`}
          value={text} onChange={(e) => setText(e.target.value)}
          // Enter sends, Shift+Enter makes a new line — the convention everybody already has.
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }}
        />
        <Tooltip title={canRemind ? 'Post this as a reminder and notify them' : 'This task is closed — nothing left to remind about'}>
          <span>
            <Button variant="outlined" color="warning" disabled={!canRemind || busy}
              startIcon={<NotificationsActiveRoundedIcon fontSize="small" />} onClick={remind}>
              Remind
            </Button>
          </span>
        </Tooltip>
        <Button variant="contained" disabled={busy || !text.trim()} onClick={send} startIcon={<SendRoundedIcon fontSize="small" />}>
          Send
        </Button>
      </Stack>
    </Paper>
  );
}
