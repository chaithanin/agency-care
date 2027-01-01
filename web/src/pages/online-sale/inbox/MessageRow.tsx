import { memo, useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Box, Button, ButtonBase, Checkbox, Chip, Stack, Typography } from '@mui/material';
import InsertDriveFileOutlinedIcon from '@mui/icons-material/InsertDriveFileOutlined';
import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded';
import TaskAltRoundedIcon from '@mui/icons-material/TaskAltRounded';
import { api, errMsg } from '../../../api/client';
import AuthImg from '../../../components/AuthImg';
import { MessageTaskChip } from '../../../components/MessageTask';
import { toast } from '../../../components/toast';
import { openAuthedFile, saveAuthedFile } from '../../../utils/download';
import { statusColor, statusLabel } from '../../../utils/status';
import { dayLabel, wordsOf, type ChatMessage, type ChatTask } from '../../../utils/inbox';
import TaskQuickUpdate from '../../../components/task/TaskQuickUpdate';
import { useCanExport } from '../../../auth/exportAccess';

const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });
// not a Button: the phone style gives every Button wide sides, and two would not fit beside the time
const SMALL = { px: 0.75, py: { xs: 0.5, md: 0.25 }, fontSize: 12, fontWeight: 700, borderRadius: 1, '&:hover': { textDecoration: 'underline' } } as const;
const DELIVERY: Record<string, string> = { sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Not delivered' };

/** A photo is asked for when it comes near the screen: a long chat can hold hundreds. */
function Photo({ path, name }: { path: string; name: string }) {
  const box = useRef<HTMLButtonElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!box.current) return undefined;
    const seen = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { setNear(true); seen.disconnect(); } }, { rootMargin: '300px' });
    seen.observe(box.current);
    return () => seen.disconnect();
  }, []);
  return (
    <ButtonBase ref={box} aria-label={`Open ${name}`} onClick={() => openAuthedFile(path).catch((e) => toast.error(errMsg(e)))}
      sx={{ width: 220, maxWidth: '100%', height: 165, borderRadius: 1.5, overflow: 'hidden', bgcolor: 'action.hover', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      {near && <AuthImg path={path} alt={name} sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
    </ButtonBase>
  );
}

/** A voice note or a video is fetched when somebody presses play. */
function Recording({ path, name, kind }: { path: string; name: string; kind: 'audio' | 'video' }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [unplayable, setUnplayable] = useState(false); // an older iPhone and WhatsApp's own voice notes
  const canExport = useCanExport();
  const gone = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; }; }, []);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const play = async () => {
    setBusy(true);
    try {
      const { data } = await api.get<Blob>(path, { responseType: 'blob' });
      if (!gone.current) setUrl(URL.createObjectURL(data));
    } catch (e) { if (!gone.current) toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  if (unplayable && !canExport) return <Typography variant="body2" color="text.secondary">This browser cannot play it.</Typography>;
  if (unplayable) return <Button size="small" color="inherit" variant="outlined" startIcon={<InsertDriveFileOutlinedIcon />} onClick={() => saveAuthedFile(path, name).catch((e) => toast.error(errMsg(e)))}>This browser cannot play it. Save the file</Button>;
  if (!url) return <Button size="small" color="inherit" variant="outlined" startIcon={<PlayArrowRoundedIcon />} onClick={play} disabled={busy}>{busy ? 'Loading…' : kind === 'audio' ? 'Play voice note' : 'Play video'}</Button>;
  return kind === 'audio'
    ? <Box component="audio" src={url} controls autoPlay onError={() => setUnplayable(true)} aria-label={name} sx={{ width: 260, maxWidth: '100%' }} />
    : <Box component="video" src={url} controls autoPlay onError={() => setUnplayable(true)} aria-label={name} sx={{ width: 300, maxWidth: '100%', borderRadius: 1.5 }} />;
}

/** One message, or a note of ours. Memoised: typing an answer must not draw the whole chat again. */
export const MessageRow = memo(function MessageRow({ chatId, who, message: m, selecting, selected, found, onToggle, onTask, onRemind }: {
  chatId: string; who: string; message: ChatMessage; selecting: boolean; selected: boolean; found: boolean;
  onToggle: (id: string) => void; onTask: (m: ChatMessage) => void; onRemind: (m: ChatMessage) => void;
}) {
  const note = m.direction === 'note';
  const ours = m.direction !== 'in';
  const path = `/online-sale/inbox/conversations/${chatId}/files/${m.id}`;
  const words = wordsOf(m);
  // in a LINE group the member who wrote it (2026-12-10); elsewhere the person the chat is with
  const meta = [note ? `Note by ${m.by ?? 'a colleague'}` : ours ? m.by ?? 'Us' : m.by ?? who, clock(m.sentAt), !note && ours && m.status ? DELIVERY[m.status] ?? m.status : ''].filter(Boolean).join(', ');
  const about = `${note ? 'the note' : 'the message'} of ${clock(m.sentAt)}`;
  return (
    <Stack id={`m-${m.id}`} direction="row" alignItems="flex-start" gap={0.5} onClick={selecting ? () => onToggle(m.id) : undefined}
      sx={{ px: 1.5, py: 0.5, cursor: selecting ? 'pointer' : undefined, bgcolor: selected ? 'action.selected' : undefined, scrollMarginBlock: 80 }}>
      {selecting && <Checkbox size="small" checked={selected} onClick={(e) => e.stopPropagation()} onChange={() => onToggle(m.id)} inputProps={{ 'aria-label': `Select ${about}: ${words || m.file?.name || m.type}` }} />}
      <Stack sx={{ ml: ours ? 'auto' : 0, maxWidth: { xs: '94%', md: '76%' }, minWidth: 0, alignItems: ours ? 'flex-end' : 'flex-start' }}>
        <Box sx={{
          px: 1.5, py: 1, borderRadius: 2, maxWidth: '100%', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', lineHeight: 1.45,
          ...(note ? { bgcolor: (t) => (t.palette.mode === 'dark' ? 'rgba(255,193,7,0.16)' : '#FFF4CC'), color: 'text.primary' }
            : ours ? { bgcolor: 'primary.main', color: 'primary.contrastText' } : { bgcolor: 'action.hover', color: 'text.primary' }),
          outline: found ? '3px solid' : undefined, outlineColor: 'warning.main', outlineOffset: 2,
        }}>
          {m.file && (
            <Box sx={{ mb: words ? 1 : 0 }} onClick={(e) => selecting && e.stopPropagation()}>
              {m.file.kind === 'image' ? <Photo path={path} name={m.file.name} />
                : m.file.kind === 'file' ? (
                  <Button size="small" color="inherit" variant="outlined" startIcon={<InsertDriveFileOutlinedIcon />} sx={{ textTransform: 'none', textAlign: 'left', overflowWrap: 'anywhere' }}
                    onClick={() => openAuthedFile(path).catch((e) => toast.error(errMsg(e)))}>{m.file.name}</Button>
                ) : <Recording path={path} name={m.file.name} kind={m.file.kind} />}
            </Box>
          )}
          {words}
        </Box>
        <Stack direction="row" alignItems="center" flexWrap="wrap" columnGap={0.5} justifyContent={ours ? 'flex-end' : 'flex-start'}>
          <Typography variant="caption" color={m.status === 'failed' ? 'error' : 'text.secondary'} sx={{ mr: 0.5 }}>{meta}</Typography>
          {m.task && <MessageTaskChip task={m.task} />}
          {!selecting && (
            <>
              {!m.task && <ButtonBase onClick={() => onTask(m)} aria-label={`Make a task from ${about}`} sx={SMALL}>Make a task</ButtonBase>}
              <ButtonBase onClick={() => onRemind(m)} aria-label={`Remind me about ${about}`} sx={SMALL}>Remind me</ButtonBase>
            </>
          )}
        </Stack>
      </Stack>
    </Stack>
  );
});

export function DayRow({ ymd }: { ymd: string }) {
  return (
    <Stack direction="row" alignItems="center" gap={1.5} sx={{ px: 1.5, py: 1 }}>
      <Box sx={{ flex: 1, height: '1px', bgcolor: 'divider' }} />
      <Typography variant="caption" color="text.secondary" fontWeight={700}>{dayLabel(ymd, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</Typography>
      <Box sx={{ flex: 1, height: '1px', bgcolor: 'divider' }} />
    </Stack>
  );
}

/** A task, where it was made. Only we see it: nothing here is sent to the customer. */
export function TaskRow({ task: t }: { task: ChatTask }) {
  const due = t.dueDate ? `, due ${dayLabel(t.dueDate.slice(0, 10), { day: 'numeric', month: 'short' })}${t.dueTime ? ` ${t.dueTime}` : ''}` : '';
  const from = t.messages > 1 ? `, from ${t.messages} messages` : '';
  const label = `${t.title}${t.people.length ? `, ${t.people.join(', ')}` : ''}${due}${from}`;
  return (
    <Stack direction="row" alignItems="center" justifyContent="center" gap={0.75} sx={{ px: 1.5, py: 0.75, color: 'text.secondary' }}>
      <TaskAltRoundedIcon sx={{ fontSize: 18 }} aria-hidden />
      <Typography variant="body2" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        Task:{' '}
        {t.canOpen ? <Box component={RouterLink} to={`/management/tasks/${t.id}`} sx={{ color: 'primary.main' }}>{label}</Box> : label}
      </Typography>
      <Chip size="small" variant="outlined" color={statusColor(t.status)} label={statusLabel(t.status)} sx={{ height: 22 }} />
      {t.canOpen && <TaskQuickUpdate taskId={t.id} title={t.title} />}
    </Stack>
  );
}
