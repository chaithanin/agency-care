import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Alert, Avatar, Box, Button, Chip, CircularProgress, IconButton, List, ListItemAvatar, ListItemButton, ListItemText,
  Paper, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import AlternateEmailRoundedIcon from '@mui/icons-material/AlternateEmailRounded';
import MarkChatReadRoundedIcon from '@mui/icons-material/MarkChatReadRounded';
import ForumRoundedIcon from '@mui/icons-material/ForumRounded';
import NotificationsActiveRoundedIcon from '@mui/icons-material/NotificationsActiveRounded';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { staffPhotoFor, useStaffPhotos } from '../hooks/useStaffPhotos';
import { subscribeRealtime } from '../realtime/realtime';
import { followUpWhen, type FollowUpView } from '../utils/followUp';
import { formatDateTime } from '../utils/format';
import { isThisChat, mentionQuery, mentionsIn, splitMentions, tagChoices } from '../utils/recordChat';
import type { MessageTask, TaskMessage } from '../utils/messageTask';
import FollowUpChip from './FollowUpChip';
import LoadError from './LoadError';
import { MakeTaskButton, MessageTaskChip, MessageTaskDialog } from './MessageTask';
import { toast } from './toast';

/**
 * The chat on a record (owner, 2026-12-08: "a communication channel on the activities, and it will show
 * to the staff on his task also", "they can tag few people and can send from chat the task").
 *
 *   <RecordChat type="visit_plan" id={plan.id} />
 *
 * An activity, its follow-ups and their tasks share one conversation (api/src/record-chat), so the same
 * lines show on each of their pages. Everybody on the record, everybody who wrote in it and everybody
 * tagged is rung about a new line; the server decides who that is and who may read it.
 *
 * On an onboarding (owner, 2026-12-10) every line by somebody other than its seller is a task of the
 * seller until they reply here and mark it answered; `waiting` says what is waiting and for whom.
 */
// marketing_content: a Content Planner item (owner, 2026-12-30)
export type ChatRecordType = 'visit_plan' | 'office_visit' | 'task' | 'agency_onboarding' | 'marketing_content';

/** An onboarding's questions waiting for its seller; null on any other chat. */
export interface ChatWaiting {
  seller: Person | null;
  questions: { taskId: string; title: string; since: string }[];
  /** The person reading is the seller, and has replied to the newest line said to them. */
  mine: boolean;
  replied: boolean;
}

interface Person { id: string; name: string | null }

interface Message {
  id: string;
  body: string;
  reminder: boolean;
  createdAt: string;
  authorId: string;
  authorName: string | null;
  mine: boolean;
  mentions: Person[];
  task: MessageTask | null;
}

export interface RecordChatData {
  /** `link` is empty for somebody who was only tagged: a tag gives the chat, not the record. */
  record: { type: ChatRecordType; id: string; title: string; subtitle: string; link: string | null };
  root: { type: string; id: string };
  followUp: FollowUpView | null;
  waiting?: ChatWaiting | null;
  more: boolean;
  messages: Message[];
}

interface Props {
  type: ChatRecordType;
  id: string;
  /** The people on the record (user ids), offered first when tagging. */
  people?: Person[];
  /** Who the box says it writes to. */
  to?: string | null;
  /** A task can also be chased: false shows the button switched off (the task is closed). */
  remind?: boolean;
  /** Off where the page already shows the follow-up beside the chat. */
  showFollowUp?: boolean;
  maxHeight?: number;
  onChanged?: () => void;
  onLoaded?: (data: RecordChatData) => void;
}

const initials = (name?: string | null) =>
  (name ?? '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';

/** A fresh chat for every record, so words typed on one are never sent on the next. */
export default function RecordChat(props: Props) {
  return <Chat key={`${props.type}-${props.id}`} {...props} />;
}

function Chat({ type, id, people = [], to, remind, showFollowUp = true, maxHeight = 440, onChanged, onLoaded }: Props) {
  const photos = useStaffPhotos();
  const { user } = useAuth();
  const { hash, key: visit } = useLocation();
  const [data, setData] = useState<RecordChatData | null>(null);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [taskFrom, setTaskFrom] = useState<TaskMessage | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  // ── Tagging ────────────────────────────────────────────────────────────────
  const [staff, setStaff] = useState<Person[] | null>(null);
  const [picked, setPicked] = useState<Map<string, string>>(new Map());
  const [query, setQuery] = useState<{ start: number; q: string } | null>(null);
  useEffect(() => {
    if (query && staff === null) {
      api.get<Person[]>('/users/options').then((r) => setStaff(Array.isArray(r.data) ? r.data : [])).catch(() => setStaff([]));
    }
  }, [query, staff]);
  const tagged = mentionsIn(text, picked);
  const suggestions: Person[] = query ? tagChoices(query.q, people, staff ?? [], [...tagged, ...(user ? [user.id] : [])]) : [];
  const choose = (p: Person) => {
    if (!query || !p.name) return;
    const before = text.slice(0, query.start);
    const after = text.slice(query.start + 1 + query.q.length);
    setText(`${before}@${p.name} ${after.replace(/^\s+/, '')}`);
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
  const untag = (name: string) => setText((t) => t.split(`@${name}`).join(name));

  // ── Reading ────────────────────────────────────────────────────────────────
  const loaded = useRef(onLoaded);
  loaded.current = onLoaded;
  const asked = useRef(0);
  const load = useCallback(() => {
    const mine = ++asked.current;
    api.get<RecordChatData>(`/record-chat/${type}/${id}`)
      .then((r) => { if (mine === asked.current) { setError(''); setData(r.data); loaded.current?.(r.data); } })
      // Said, not swallowed: an empty chat and a failed read look the same. What was read before stays.
      .catch((e) => { if (mine === asked.current) setError(errMsg(e)); });
  }, [type, id]);
  useEffect(() => { load(); }, [load]);

  // a line written by somebody else, and whatever was missed while the phone was asleep
  const root = data?.root;
  useEffect(() => subscribeRealtime('record_chat', (meta) => { if (isThisChat(meta, root)) load(); }), [root, load]);
  useEffect(() => {
    const back = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [load]);

  // the newest line, by scrolling the list itself: scrollIntoView would drag the whole page down
  const count = data?.messages.length ?? 0;
  useEffect(() => { if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight; }, [count]);
  // a notification about a line links to #chat
  const ready = !!data;
  useEffect(() => { if (ready && hash === '#chat') boxRef.current?.scrollIntoView({ block: 'start' }); }, [ready, hash, visit]);

  // ── Writing ────────────────────────────────────────────────────────────────
  const post = async (call: () => Promise<{ data?: { notified?: number } }>, said: (told: number) => string | null) => {
    if (busy) return;
    setBusy(true);
    try {
      const { data: sent } = await call();
      setText(''); setPicked(new Map()); setQuery(null);
      const words = said(sent?.notified ?? 0);
      if (words) toast.success(words);
      load();
      onChanged?.();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const peopleCount = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;
  const send = (answered = false) => {
    const body = text.trim();
    if (!body) return;
    void post(() => api.post(`/record-chat/${type}/${id}`, { body, mentions: mentionsIn(body, picked), ...(answered ? { answered: true } : {}) }),
      (n) => (answered ? 'Sent and marked answered' : n ? `Sent. ${peopleCount(n)} notified.` : null));
  };
  // the seller of an onboarding closes the questions waiting for them, once they have replied
  // (what is typed in the box stays there)
  const markAnswered = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api.post(`/record-chat/${type}/${id}/answered`);
      toast.success('Marked answered');
      load();
      onChanged?.();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const waiting = data?.waiting ?? null;
  const awaited = !!waiting?.questions.length;
  const sellerName = waiting?.seller?.name ?? 'the seller';
  // whatever is typed goes with the nudge, so "any update?" arrives as the reminder itself
  const chase = () => void post(
    () => api.post(`/management/tasks/${id}/remind`, { note: text.trim() || undefined }),
    (n) => (n ? `Reminder sent to ${peopleCount(n)}` : 'Reminder posted'),
  );

  const followUp = showFollowUp ? data?.followUp : null;
  return (
    <Paper ref={boxRef} id="chat" variant="outlined" sx={{ p: 2, borderRadius: 2, scrollMarginTop: 72 }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        <ForumRoundedIcon color="primary" />
        <Typography variant="h6" component="h2" fontWeight={800}>Chat</Typography>
        {data && count > 0 && <Chip size="small" label={data.more ? `${count}+` : count} />}
        {!data && !error && <CircularProgress size={16} />}
      </Stack>

      {followUp && (
        <Alert severity={followUp.state === 'pending' ? 'error' : 'info'} icon={false} sx={{ mb: 1.5 }}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <FollowUpChip state={followUp.state} size="small" />
            <Typography variant="body2" fontWeight={700}>{followUp.label} · {followUpWhen(followUp)}</Typography>
          </Stack>
        </Alert>
      )}

      {waiting && awaited && (waiting.mine ? (
        <Alert severity="warning" sx={{ mb: 1.5 }}
          action={(
            <Tooltip title={waiting.replied ? 'Close the questions waiting for you' : 'Reply in the chat first'}>
              <span>
                <Button color="inherit" size="small" startIcon={<MarkChatReadRoundedIcon />} disabled={!waiting.replied || busy} onClick={() => void markAnswered()}>
                  Mark answered
                </Button>
              </span>
            </Tooltip>
          )}>
          Your answer is needed{waiting.questions.length > 1 ? ` (${waiting.questions.length} questions)` : ''}, since {formatDateTime(waiting.questions[0].since)}.
          Reply here, then mark it answered. It stays in your tasks until you do.
        </Alert>
      ) : (
        <Alert severity="info" sx={{ mb: 1.5 }}>
          Waiting for {sellerName}&apos;s answer since {formatDateTime(waiting.questions[0].since)}. It is a task of theirs until they reply here and mark it answered.
        </Alert>
      ))}
      {waiting && !waiting.seller && (
        <Alert severity="info" sx={{ mb: 1.5 }}>Nobody is assigned to this onboarding yet, so a message here is nobody&apos;s task.</Alert>
      )}

      {error && <LoadError compact what="the chat" error={error} onRetry={load} />}

      {data && count === 0 && !error && (
        <Typography variant="body2" color="text.secondary">
          Nothing said yet. Write here and {to ?? 'the people on this record'} will be rung.
        </Typography>
      )}
      {data?.more && <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>The newest {count} messages are shown.</Typography>}

      {data && count > 0 && (
        <Stack ref={listRef} spacing={1.75} sx={{ maxHeight, overflowY: 'auto', pr: 0.5 }}>
          {data.messages.map((m) => (
            <Stack key={m.id} direction="row" spacing={1.25} alignItems="flex-start">
              <Avatar src={m.reminder ? undefined : staffPhotoFor(photos, { userId: m.authorId, name: m.authorName })}
                sx={{ width: 34, height: 34, fontSize: 13, bgcolor: m.reminder ? 'warning.main' : 'primary.main' }}>
                {m.reminder ? '!' : initials(m.authorName)}
              </Avatar>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Stack direction="row" columnGap={0.75} alignItems="center" flexWrap="wrap">
                  <Typography variant="body2" fontWeight={800}>{m.mine ? 'You' : m.authorName ?? 'Someone'}</Typography>
                  {m.reminder && <Chip size="small" color="warning" label="Reminder" />}
                  <Typography variant="caption" color="text.secondary">{formatDateTime(m.createdAt)}</Typography>
                </Stack>
                <Typography variant="body1" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                  {splitMentions(m.body, m.mentions.map((p) => p.name ?? '')).map((part, i) => (part.tag
                    ? <Box key={i} component="span" sx={{ fontWeight: 800, color: 'primary.main' }}>{part.text}</Box>
                    : part.text))}
                </Typography>
                {m.task && <Box sx={{ mt: 0.5 }}><MessageTaskChip task={m.task} /></Box>}
              </Box>
              {!m.task && (
                <MakeTaskButton from={m.authorName ?? 'this person'}
                  onClick={() => setTaskFrom({
                    postTo: `/record-chat/${type}/${id}/messages/${m.id}/task`,
                    text: m.body, from: m.authorName ?? 'Someone', at: formatDateTime(m.createdAt),
                  })} />
              )}
            </Stack>
          ))}
        </Stack>
      )}

      {query && suggestions.length > 0 && (
        <Paper variant="outlined" sx={{ mt: 1.5, maxHeight: 264, overflowY: 'auto' }}>
          <List dense disablePadding aria-label="People to tag">
            {suggestions.map((p, i) => (
              // the box keeps its focus, so the next @ can be typed straight away; the first is the one Enter takes
              <ListItemButton key={p.id} selected={i === 0} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(p)}>
                <ListItemAvatar sx={{ minWidth: 44 }}>
                  <Avatar src={staffPhotoFor(photos, { userId: p.id, name: p.name })} sx={{ width: 30, height: 30, fontSize: 12 }}>{initials(p.name)}</Avatar>
                </ListItemAvatar>
                <ListItemText primary={p.name} secondary={people.some((x) => x.id === p.id) ? 'On this record' : undefined} />
              </ListItemButton>
            ))}
          </List>
        </Paper>
      )}

      {/* Tagging several people: who will be rung by name, and a way to take one out again */}
      {tagged.length > 0 && (
        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }}>
          <Typography variant="body2" color="text.secondary">Tagged:</Typography>
          {tagged.map((uid) => {
            const name = picked.get(uid) ?? '';
            return <Chip key={uid} size="small" color="primary" variant="outlined" label={name} onDelete={() => untag(name)} />;
          })}
        </Stack>
      )}

      <TextField
        fullWidth multiline minRows={2} maxRows={6} sx={{ mt: 1.5 }}
        inputRef={inputRef}
        inputProps={{ 'aria-label': 'Message', maxLength: 4000 }}
        placeholder={waiting?.seller && !waiting.mine
          ? `Write to ${sellerName}. It becomes a task for them until they answer. Type @ to tag.`
          : `Write to ${to ?? 'the people on this record'}. Type @ to tag.`}
        value={text}
        onChange={(e) => { setText(e.target.value); setQuery(mentionQuery(e.target.value, e.target.selectionStart ?? e.target.value.length)); }}
        // Enter sends, Shift+Enter makes a new line. With the @ list open, Enter picks the first name.
        onKeyDown={(e) => {
          if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery(null); return; }
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (query && suggestions.length) choose(suggestions[0]); else send(false);
          }
        }}
      />
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
        <Tooltip title="Tag one or more people. Each of them is rung.">
          <IconButton onClick={startMention} aria-label="Tag a person"><AlternateEmailRoundedIcon /></IconButton>
        </Tooltip>
        <Box sx={{ flex: 1 }} />
        {remind !== undefined && (
          <Tooltip title={remind ? 'Post this as a reminder and ring them' : 'This task is closed. There is nothing left to remind about.'}>
            <span>
              <Button variant="outlined" color="warning" disabled={!remind || busy} startIcon={<NotificationsActiveRoundedIcon />} onClick={chase}>Remind</Button>
            </span>
          </Tooltip>
        )}
        {waiting?.mine && awaited && (
          <Tooltip title="Send this reply and close the questions waiting for you">
            <span>
              <Button variant="outlined" disabled={busy || !text.trim()} onClick={() => send(true)} startIcon={<MarkChatReadRoundedIcon />}>Send &amp; mark answered</Button>
            </span>
          </Tooltip>
        )}
        <Button variant="contained" disabled={busy || !text.trim()} onClick={() => send(false)} startIcon={<SendRoundedIcon />}>Send</Button>
      </Stack>

      <MessageTaskDialog message={taskFrom} onClose={() => setTaskFrom(null)}
        onSaved={() => { setTaskFrom(null); toast.success('Task made'); load(); onChanged?.(); }} />
    </Paper>
  );
}
