import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Avatar, Box, Button, Chip, CircularProgress, IconButton, List, ListItemAvatar, ListItemButton, ListItemText,
  Paper, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import AlternateEmailRoundedIcon from '@mui/icons-material/AlternateEmailRounded';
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
  /** The people named with @ in it (owner, 2026-12-05): asked for an answer. User ids. */
  mentions?: { id: string; name: string | null }[];
}

interface Person { id: string; name: string | null }

/** The word being typed after an @, up to the caret, or null when not naming anybody. */
export function mentionQuery(text: string, caret: number): { start: number; q: string } | null {
  const upTo = text.slice(0, caret);
  const m = /(^|\s)@([^\s@]{0,30})$/.exec(upTo);
  return m ? { start: upTo.length - m[2].length - 1, q: m[2] } : null;
}

/** The body with each @Name of a person it names in bold, so a reader sees who was asked. */
function withMentions(body: string, names: string[]) {
  const list = names.filter(Boolean).sort((a, b) => b.length - a.length);
  if (!list.length) return body;
  const esc = list.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const parts = body.split(new RegExp(`(@(?:${esc.join('|')}))`, 'g'));
  return parts.map((p, i) => (i % 2 === 1
    ? <Box key={i} component="span" sx={{ fontWeight: 800, color: 'primary.main' }}>{p}</Box>
    : p));
}

const initials = (name?: string | null) =>
  (name ?? '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';

export default function TaskComments({ taskId, canRemind, assigneeName, onChanged, people = [] }: {
  taskId: string;
  /** False once the task is closed — there is nothing left to ask for. */
  canRemind: boolean;
  assigneeName?: string | null;
  onChanged?: () => void;
  /** The people on the task (user ids), offered first when naming somebody with @. */
  people?: Person[];
}) {
  const photos = useStaffPhotos();
  const [rows, setRows] = useState<TaskComment[] | null>(null);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  // @ mentions (owner, 2026-12-05): anybody can be asked on a task, and is told, and may answer
  const [staff, setStaff] = useState<Person[] | null>(null);
  const [picked, setPicked] = useState<Map<string, string>>(new Map());
  const [query, setQuery] = useState<{ start: number; q: string } | null>(null);
  useEffect(() => {
    if (query && staff === null) {
      api.get<Person[]>('/users/options').then((r) => setStaff(Array.isArray(r.data) ? r.data : [])).catch(() => setStaff([]));
    }
  }, [query, staff]);
  const suggestions: Person[] = query
    ? [...people, ...(staff ?? []).filter((s) => !people.some((p) => p.id === s.id))]
      .filter((p) => p.name && p.name.toLowerCase().includes(query.q.toLowerCase()))
      .slice(0, 6)
    : [];
  const onType = (value: string, caret: number) => { setText(value); setQuery(mentionQuery(value, caret)); };
  const choose = (p: Person) => {
    if (!query || !p.name) return;
    const before = text.slice(0, query.start);
    const after = text.slice(query.start + 1 + query.q.length);
    const next = `${before}@${p.name} ${after.replace(/^\s+/, '')}`;
    setText(next);
    setPicked((m) => new Map(m).set(p.id, p.name as string));
    setQuery(null);
    requestAnimationFrame(() => {
      const at = before.length + p.name!.length + 2;
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(at, at);
    });
  };
  const startMention = () => {
    const sep = text && !/\s$/.test(text) ? ' ' : '';
    const next = `${text}${sep}@`;
    setText(next);
    setQuery({ start: next.length - 1, q: '' });
    requestAnimationFrame(() => { inputRef.current?.focus(); inputRef.current?.setSelectionRange(next.length, next.length); });
  };
  /** The people still named in the text when it is sent: a name deleted from the text is not asked. */
  const mentionsIn = (body: string) => [...picked].filter(([, name]) => body.includes(`@${name}`)).map(([id]) => id);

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
      await api.post(`/management/tasks/${taskId}/comments`, { body, mentions: mentionsIn(body) });
      setText(''); setPicked(new Map()); setQuery(null);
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
                <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                  {withMentions(c.body, (c.mentions ?? []).map((m) => m.name ?? ''))}
                </Typography>
                {(c.mentions?.length ?? 0) > 0 && (
                  <Typography variant="caption" color="text.secondary">
                    Asked: {(c.mentions ?? []).map((m) => m.name ?? 'someone').join(', ')}
                  </Typography>
                )}
              </Box>
            </Stack>
          ))}
          <div ref={endRef} />
        </Stack>
      )}

      {suggestions.length > 0 && (
        <Paper variant="outlined" sx={{ mt: 1.5, maxWidth: 360 }}>
          <List dense disablePadding>
            {suggestions.map((p) => (
              <ListItemButton key={p.id} onMouseDown={(e) => { e.preventDefault(); choose(p); }}>
                <ListItemAvatar sx={{ minWidth: 40 }}>
                  <Avatar src={staffPhotoFor(photos, { userId: p.id, name: p.name })} sx={{ width: 28, height: 28, fontSize: 12 }}>{initials(p.name)}</Avatar>
                </ListItemAvatar>
                <ListItemText primary={p.name} secondary={people.some((x) => x.id === p.id) ? 'On this task' : undefined} />
              </ListItemButton>
            ))}
          </List>
        </Paper>
      )}

      <Stack direction="row" spacing={1} sx={{ mt: 1.5 }} alignItems="flex-end">
        <Tooltip title="Ask somebody: type @ and their name — they are told and asked to answer">
          <IconButton onClick={startMention} aria-label="Name somebody with @"><AlternateEmailRoundedIcon /></IconButton>
        </Tooltip>
        <TextField
          size="small" fullWidth multiline maxRows={4}
          inputRef={inputRef}
          placeholder={`Write to ${assigneeName ?? 'the assignee'}… (@ to ask somebody)`}
          value={text} onChange={(e) => onType(e.target.value, e.target.selectionStart ?? e.target.value.length)}
          // Enter sends, Shift+Enter makes a new line — the convention everybody already has.
          // With the @ list open, Enter picks the first name instead; Escape closes the list.
          onKeyDown={(e) => {
            if (e.key === 'Escape' && query) { setQuery(null); return; }
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (suggestions.length) choose(suggestions[0]); else void send();
            }
          }}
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
