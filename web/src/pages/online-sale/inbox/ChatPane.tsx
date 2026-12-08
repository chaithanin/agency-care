import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Box, Button, Chip, Collapse, Divider, IconButton, InputAdornment, Link, ListItemText, Menu, MenuItem, Skeleton, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import AddTaskRoundedIcon from '@mui/icons-material/AddTaskRounded';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import ReplayRoundedIcon from '@mui/icons-material/ReplayRounded';
import MoreVertRoundedIcon from '@mui/icons-material/MoreVertRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import KeyboardArrowUpRoundedIcon from '@mui/icons-material/KeyboardArrowUpRounded';
import KeyboardArrowDownRoundedIcon from '@mui/icons-material/KeyboardArrowDownRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { api, errMsg } from '../../../api/client';
import AddTaskDialog from '../../../components/AddTaskDialog';
import EmptyState from '../../../components/EmptyState';
import LoadError from '../../../components/LoadError';
import { confirmAction } from '../../../components/confirm';
import { toast } from '../../../components/toast';
import { formatDateTime } from '../../../utils/format';
import { businessToday } from '../../../utils/today';
import { findIn, firstOnOrAfter, stageLabel, stateOf, taskFromChat, timeline, type ChatMessage, type OpenChat, type Setup } from '../../../utils/inbox';
import ChannelAvatar from './ChannelAvatar';
import Composer from './Composer';
import LabelMenu from './LabelMenu';
import { DayRow, MessageRow, TaskRow } from './MessageRow';
import ReminderDialog from './ReminderDialog';

/** Drawn at first; the earlier ones come when they are asked for. */
const FIRST = 150;
const PICK_MAX = 50;

/**
 * One chat: who it is and what is agreed about it on top, the messages with our notes and tasks between
 * them, and the box to answer. Mounted again for each chat (key), so nothing of one shows in another.
 */
export default function ChatPane({ id, messageId, setup, tick, onBack, onChanged, onLabelsChanged, onGone }: {
  id: string; messageId: string | null; setup: Setup; tick: number; onBack?: () => void; onChanged: () => void; onLabelsChanged: () => void; onGone: () => void;
}) {
  const [open, setOpen] = useState<OpenChat | null>(null);
  const [error, setError] = useState('');
  const [missing, setMissing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [details, setDetails] = useState(false);
  const [menuAt, setMenuAt] = useState<HTMLElement | null>(null);
  const [labelsAt, setLabelsAt] = useState<HTMLElement | null>(null);
  const [finding, setFinding] = useState(false);
  const [words, setWords] = useState('');
  const [day, setDay] = useState('');
  const [found, setFound] = useState<string | null>(messageId);
  const [shown, setShown] = useState(FIRST);
  const [picked, setPicked] = useState<string[] | null>(null);
  const [taskFrom, setTaskFrom] = useState<ChatMessage[] | null>(null);
  const [remind, setRemind] = useState<ChatMessage | 'chat' | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const goTo = useRef<string | null>(messageId);
  const asked = useRef(0);
  const base = `/online-sale/inbox/conversations/${id}`;

  // the same answer again keeps the same object, so a quiet refresh draws nothing
  const take = useCallback((next: OpenChat) => setOpen((was) => (was && JSON.stringify(was) === JSON.stringify(next) ? was : next)), []);
  const load = useCallback(() => {
    const mine = ++asked.current;
    api.get<OpenChat>(base).then((r) => { if (mine === asked.current) { take(r.data); setError(''); } }).catch((e) => {
      if (mine !== asked.current) return;
      if (e?.response?.status === 404) setMissing(true); else setError(errMsg(e));
    });
  }, [base, take]);
  useEffect(load, [load, tick]);

  const messages = useMemo(() => open?.messages ?? [], [open]);
  const visible = useMemo(() => messages.slice(-shown), [messages, shown]);
  const hidden = messages.length - visible.length;
  const rows = useMemo(() => {
    const from = hidden && visible.length ? visible[0].sentAt : '';
    return timeline(visible, (open?.tasks ?? []).filter((t) => t.createdAt >= from));
  }, [visible, hidden, open]);

  const jump = useCallback((target: string | null) => {
    if (!target) return;
    const at = messages.findIndex((m) => m.id === target);
    if (at < 0) return;
    goTo.current = target;
    setFound(target);
    setShown((n) => Math.max(n, messages.length - at + 20));
  }, [messages]);
  // a link to a message further back than what is drawn at first
  const linked = useRef(false);
  useEffect(() => { if (open && !linked.current) { linked.current = true; jump(messageId); } }, [open, jump, messageId]);

  // after every drawing: to the message asked for, else stay at the end if that is where we were
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !rows.length) return;
    const target = goTo.current && document.getElementById(`m-${goTo.current}`);
    if (target) { target.scrollIntoView({ block: 'center' }); goTo.current = null; atEnd.current = false; } else if (atEnd.current) el.scrollTop = el.scrollHeight;
  }, [rows, found]);

  const hits = useMemo(() => findIn(messages, words), [messages, words]);
  const at = found ? hits.indexOf(found) : -1;
  useEffect(() => { if (hits.length && (!found || !hits.includes(found))) jump(hits[hits.length - 1]); }, [words]); // eslint-disable-line react-hooks/exhaustive-deps
  const step = (n: number) => hits.length && jump(hits[(Math.max(at, 0) + n + hits.length) % hits.length]);
  const goToDay = (ymd: string) => {
    setDay(ymd);
    if (ymd < '2000' || !messages.length) return; // still typing the year
    const target = firstOnOrAfter(messages, ymd);
    if (target) jump(target); else toast.info('No message on that day or after it');
  };
  const closeFind = () => { setFinding(false); setWords(''); setDay(''); setFound(null); };

  const save = async (change: Record<string, unknown>, done?: string) => {
    setSaving(true);
    try {
      const { data } = await api.patch<OpenChat>(base, change);
      asked.current += 1; // an answer still on its way is older than this one
      take(data);
      if (done) toast.success(done);
      onChanged();
    } catch (e) { toast.error(errMsg(e)); } finally { setSaving(false); }
  };

  const toggle = useCallback((mid: string) => setPicked((p) => {
    if (!p) return p;
    if (p.includes(mid)) return p.filter((x) => x !== mid);
    if (p.length >= PICK_MAX) { toast.info(`A task can be made from at most ${PICK_MAX} messages`); return p; }
    return [...p, mid];
  }), []);
  const makeTask = useCallback((m: ChatMessage) => setTaskFrom([m]), []);
  const remindOf = useCallback((m: ChatMessage) => setRemind(m), []);

  // worked out once, when the form opens: a message coming in meanwhile must not write over what is typed
  const seed = useMemo(() => (taskFrom && open ? taskFromChat(open.chat, taskFrom.map((m) => ({
    from: m.direction === 'in' ? open.chat.name : m.direction === 'note' ? `Note by ${m.by ?? 'a colleague'}` : m.by ?? 'Us', at: formatDateTime(m.sentAt), text: m.text ?? `[${m.type}]`,
  }))) : null), [taskFrom]); // eslint-disable-line react-hooks/exhaustive-deps

  if (missing) {
    return <Box sx={{ m: 'auto' }}><EmptyState title="This chat is not here any more" message="Somebody deleted it. It comes back if the person writes again."><Button onClick={onGone}>Back to the list</Button></EmptyState></Box>;
  }
  if (!open) {
    return (
      <Box p={2}>
        {onBack && <Button startIcon={<ArrowBackRoundedIcon />} onClick={onBack} sx={{ mb: 1 }}>Chats</Button>}
        {error ? <LoadError what="this chat" error={error} onRetry={load} /> : <Stack gap={1.5} aria-label="Loading the chat"><Skeleton variant="rounded" height={56} /><Skeleton variant="rounded" width="55%" height={48} /><Skeleton variant="rounded" width="45%" height={48} sx={{ ml: 'auto' }} /></Stack>}
      </Box>
    );
  }

  const { chat } = open;
  const state = stateOf(chat);
  const resolved = chat.status === 'resolved';
  const links = [chat.customer && { to: `/customers/${chat.customer.id}`, label: 'Open the customer' }, chat.agency && { to: `/agencies/${chat.agency.id}`, label: 'Open the agency' }].filter((x): x is { to: string; label: string } => !!x);
  const line = [chat.name === chat.contact ? null : chat.contact, chat.accountLabel, chat.customer ? stageLabel(chat.customer.stage) : null, chat.agency?.name, chat.interest && `Interested in ${chat.interest}`].filter(Boolean).join(', ');

  const files = taskFrom?.filter((m) => m.file && m.type !== 'sticker').length ?? 0;
  const taskNote = !taskFrom ? '' : [
    !taskFrom.length ? 'About the whole chat.' : taskFrom.length > 1 ? `From ${taskFrom.length} messages.` : '',
    files ? `${files > 10 ? 'The first 10 files' : files === 1 ? 'Its file' : `Their ${files} files`} ${files === 1 ? 'goes' : 'go'} with the task.` : '',
  ].filter(Boolean).join(' ');

  const settle = () => save({ status: resolved ? 'open' : 'resolved' }, resolved ? 'Chat reopened' : 'Chat resolved');
  const holder = chat.assignee;
  const holderValue = holder ? holder.id ?? 'named' : '';
  const block = async () => {
    setMenuAt(null);
    if (chat.blocked) { await save({ blocked: false }, 'Unblocked'); return; }
    if (await confirmAction({ title: `Block ${chat.name}?`, message: 'Their chat leaves the list and nothing can be sent to them. New messages are kept, and nobody is told about them. You can unblock them later under Blocked.', confirmLabel: 'Block', destructive: true })) await save({ blocked: true }, 'Blocked');
  };
  const remove = async () => {
    setMenuAt(null);
    if (!(await confirmAction({ title: `Delete the chat with ${chat.name}?`, message: 'It leaves the list for everybody. The customer and the tasks stay, and the chat comes back if they write again.', destructive: true }))) return;
    try { await api.delete(base); toast.success('Chat deleted'); onGone(); } catch (e) { toast.error(errMsg(e)); }
  };

  const agreed = (
    <Stack direction="row" gap={1.25} alignItems="center" flexWrap="wrap" pt={1.25}>
      <FollowUpField value={chat.followUpOn} disabled={saving} onSave={(v) => save({ followUpOn: v }, v ? 'Follow-up set' : 'Follow-up cleared')} />
      <TextField select size="small" label="Assigned to" value={holderValue} disabled={saving} onChange={(e) => save({ assigneeId: e.target.value || null }, 'Assigned')}
        InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }} sx={{ width: 200 }}>
        {(!holder || holder.via === 'chat') && <MenuItem value="">{holder && chat.customer ? 'The customer’s own seller' : 'Nobody'}</MenuItem>}
        {holder && !setup.people.some((p) => p.id === holder.id) && <MenuItem value={holderValue} disabled>{holder.name}</MenuItem>}
        {setup.people.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
      </TextField>
      <Button size="small" variant="outlined" startIcon={<AddTaskRoundedIcon />} onClick={() => setTaskFrom([])}>Create Task</Button>
      <Button size="small" variant="outlined" onClick={() => setPicked([])} disabled={!messages.length}>Select messages</Button>
    </Stack>
  );

  return (
    <>
      <Box sx={{ px: 1.5, py: 1.25, borderBottom: '1px solid', borderColor: 'divider' }}>
        <Stack direction="row" alignItems="center" gap={onBack ? 0.5 : 1.25}>
          {onBack && <IconButton edge="start" onClick={onBack} aria-label="Back to the chats"><ArrowBackRoundedIcon /></IconButton>}
          <ChannelAvatar name={chat.name} channel={chat.channel} pictureUrl={chat.pictureUrl} />
          <Box sx={{ flex: 1, minWidth: 0, ml: onBack ? 0.5 : 0 }}>
            <Stack direction="row" alignItems="center" gap={1}>
              <Typography variant="h6" component="h2" noWrap fontWeight={800} fontSize={17}>
                {chat.customer ? <Link component={RouterLink} to={`/customers/${chat.customer.id}`} color="inherit" underline="hover">{chat.name}</Link> : chat.name}
              </Typography>
              <Chip size="small" variant="outlined" color={state.color} label={state.label} sx={{ height: 22, display: { xs: 'none', sm: 'inline-flex' } }} />
            </Stack>
            <Typography variant="body2" color="text.secondary" noWrap title={line}>{line}</Typography>
          </Box>
          {!onBack && <Tooltip title="Find in this chat"><IconButton onClick={() => (finding ? closeFind() : setFinding(true))} aria-label="Find in this chat" aria-expanded={finding}><SearchRoundedIcon /></IconButton></Tooltip>}
          <Tooltip title="Follow-up, person, tasks"><IconButton onClick={() => setDetails((d) => !d)} aria-label="Follow-up, person, tasks" aria-expanded={details} sx={{ display: { md: 'none' } }}><TuneRoundedIcon /></IconButton></Tooltip>
          {onBack ? (
            // a phone has no room for the word beside the name
            <IconButton color={resolved ? 'primary' : 'success'} disabled={saving} onClick={settle} aria-label={resolved ? 'Reopen' : 'Resolve'}>{resolved ? <ReplayRoundedIcon /> : <CheckRoundedIcon />}</IconButton>
          ) : (
            <Button size="small" variant={resolved ? 'outlined' : 'contained'} color={resolved ? 'primary' : 'success'} disabled={saving} startIcon={resolved ? <ReplayRoundedIcon /> : <CheckRoundedIcon />} onClick={settle}>{resolved ? 'Reopen' : 'Resolve'}</Button>
          )}
          <IconButton edge="end" onClick={(e) => setMenuAt(e.currentTarget)} aria-label="More" aria-haspopup="menu"><MoreVertRoundedIcon /></IconButton>
        </Stack>
        <Box sx={{ display: { xs: 'none', md: 'block' } }}>{agreed}</Box>
        <Collapse in={details} sx={{ display: { md: 'none' } }}>{agreed}</Collapse>
        <Collapse in={finding} unmountOnExit>
          <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap" pt={1.25}>
            <TextField size="small" autoFocus value={words} onChange={(e) => setWords(e.target.value)} placeholder="Words in this chat" inputProps={{ 'aria-label': 'Find in this chat' }} sx={{ flex: '1 1 200px' }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? 1 : -1); } if (e.key === 'Escape') closeFind(); }}
              InputProps={{ endAdornment: words.trim() ? <InputAdornment position="end"><Typography variant="caption" role="status">{hits.length ? `${Math.max(at, 0) + 1} of ${hits.length}` : 'Nothing found'}</Typography></InputAdornment> : undefined }} />
            <IconButton size="small" disabled={!hits.length} onClick={() => step(-1)} aria-label="Earlier match"><KeyboardArrowUpRoundedIcon /></IconButton>
            <IconButton size="small" disabled={!hits.length} onClick={() => step(1)} aria-label="Later match"><KeyboardArrowDownRoundedIcon /></IconButton>
            <TextField size="small" type="date" label="Go to date" value={day} onChange={(e) => goToDay(e.target.value)} InputLabelProps={{ shrink: true }} inputProps={{ max: businessToday() }} sx={{ width: 160 }} />
            <IconButton size="small" onClick={closeFind} aria-label="Close find"><CloseRoundedIcon /></IconButton>
          </Stack>
        </Collapse>
      </Box>

      {error && <Box px={1.5}><LoadError what="the newest messages" error={error} onRetry={load} compact /></Box>}
      <Box ref={scroller} tabIndex={0} role="log" aria-label={`Messages with ${chat.name}`} onScroll={(e) => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}
        sx={{ flex: 1, minHeight: 0, overflowY: 'auto', py: 1, overflowAnchor: 'auto' }}>
        {open.more && !hidden && <Typography variant="caption" color="text.secondary" component="p" textAlign="center" py={1}>Only the newest 1,000 messages are shown.</Typography>}
        {hidden > 0 && <Box textAlign="center" py={1}><Button size="small" onClick={() => { const el = scroller.current; const left = el ? el.scrollHeight - el.scrollTop : 0; setShown((n) => n + FIRST); window.requestAnimationFrame(() => { if (el) el.scrollTop = el.scrollHeight - left; }); }}>Show earlier messages ({hidden.toLocaleString('en-US')})</Button></Box>}
        {!rows.length && <EmptyState title="No messages yet" message="What they write on this channel from now on appears here." />}
        {rows.map((r) => (r.kind === 'day' ? <DayRow key={r.key} ymd={r.ymd} /> : r.kind === 'task' ? <TaskRow key={r.key} task={r.task} />
          : <MessageRow key={r.key} chatId={id} who={chat.name} message={r.message} selecting={!!picked} selected={!!picked?.includes(r.message.id)} found={found === r.message.id} onToggle={toggle} onTask={makeTask} onRemind={remindOf} />))}
      </Box>

      {picked ? (
        <Stack direction="row" alignItems="center" gap={1} sx={{ p: 1.25, borderTop: '1px solid', borderColor: 'divider' }}>
          <Typography variant="body2" sx={{ flex: 1 }} role="status">{picked.length ? `${picked.length} selected` : 'Choose the messages for the task'}</Typography>
          <Button onClick={() => setPicked(null)}>Cancel</Button>
          <Button variant="contained" startIcon={<AddTaskRoundedIcon />} disabled={!picked.length} onClick={() => setTaskFrom(messages.filter((m) => picked.includes(m.id)))}>Make Task ({picked.length})</Button>
        </Stack>
      ) : <Composer open={open} setup={setup} onSent={() => { atEnd.current = true; load(); onChanged(); }} />}

      <Menu open={!!menuAt} anchorEl={menuAt} onClose={() => setMenuAt(null)}>
        {onBack && <MenuItem onClick={() => { setMenuAt(null); setFinding(true); }}>Find in this chat</MenuItem>}
        {links.map((l) => <MenuItem key={l.to} component={RouterLink} to={l.to}>{l.label}</MenuItem>)}
        <MenuItem onClick={() => { setLabelsAt(menuAt); setMenuAt(null); }}><ListItemText primary="Labels" secondary={chat.labels.join(', ') || undefined} /></MenuItem>
        <MenuItem onClick={() => { setMenuAt(null); setRemind('chat'); }}>Remind me about this chat</MenuItem>
        <Divider />
        <MenuItem onClick={block}>{chat.blocked ? 'Unblock' : 'Block'}</MenuItem>
        <MenuItem onClick={remove} sx={{ color: 'error.main' }}>Delete chat</MenuItem>
      </Menu>
      {labelsAt && <LabelMenu anchor={labelsAt} chatId={id} labels={chat.labels} known={setup.labels} onClose={() => setLabelsAt(null)} onSaved={() => { load(); onChanged(); onLabelsChanged(); }} />}
      {remind && <ReminderDialog chatId={id} name={chat.name} message={remind === 'chat' ? null : remind} onClose={() => setRemind(null)} onSaved={() => { load(); onChanged(); }} />}
      {taskFrom && seed && (
        <AddTaskDialog open onClose={() => setTaskFrom(null)} postTo={`${base}/tasks`} messageIds={taskFrom.map((m) => m.id)} note={taskNote || undefined}
          defaultTitle={seed.title} defaultDetails={seed.details} customerLeadId={chat.customer?.id} agencyId={chat.agency?.id} originLabel={`chat with ${chat.name}`}
          onCreated={(made) => {
            if (made?.filesMissing) toast.warning(`Task added. ${made.filesMissing === 1 ? '1 file' : `${made.filesMissing} files`} could not be copied to it`); else toast.success('Task added');
            setPicked(null); load(); onChanged();
          }} />
      )}
    </>
  );
}

/**
 * The follow-up day. A day still to come is saved as soon as it is whole: while a year is typed the box
 * holds year 2, then 20, then 202. Clearing has its own button, since an unfinished date also reads as empty.
 */
function FollowUpField({ value, disabled, onSave }: { value: string | null; disabled: boolean; onSave: (v: string | null) => void }) {
  const [v, setV] = useState(value ?? '');
  useEffect(() => setV(value ?? ''), [value]);
  const today = businessToday();
  return (
    <TextField size="small" type="date" label="Follow up on" value={v} disabled={disabled} error={!!value && value < today} InputLabelProps={{ shrink: true }} inputProps={{ min: today, max: '2099-12-31' }} sx={{ width: value ? 196 : 160 }}
      onChange={(e) => { const d = e.target.value; setV(d); if (d >= today && d <= '2099-12-31' && d !== value) onSave(d); }}
      onBlur={() => setV(value ?? '')}
      InputProps={{ endAdornment: value ? <InputAdornment position="end"><Tooltip title="Clear the follow-up"><IconButton size="small" edge="end" disabled={disabled} aria-label="Clear the follow-up" onClick={() => onSave(null)}><CloseRoundedIcon sx={{ fontSize: 18 }} /></IconButton></Tooltip></InputAdornment> : undefined }} />
  );
}
