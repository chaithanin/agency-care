import { Component, type ErrorInfo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Avatar, Badge, Box, ButtonBase, CircularProgress, IconButton, Paper, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import RemoveRoundedIcon from '@mui/icons-material/RemoveRounded';
import OpenInFullRoundedIcon from '@mui/icons-material/OpenInFullRounded';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import AttachFileRoundedIcon from '@mui/icons-material/AttachFileRounded';
import { useNavigate } from 'react-router-dom';
import { errMsg } from '../api/client';
import {
  CONVERSATION_PAGE, fetchConversations, fetchMessages, fetchPresence, markConversationRead,
  sendTextMessage, sendTypingPing, taskMessageOf, type ChatConversation, type ChatMessage,
} from '../api/chat';
import { MakeTaskButton, MessageTaskChip, MessageTaskDialog } from './MessageTask';
import { toast } from './toast';
import type { TaskMessage } from '../utils/messageTask';
import { useAuth } from '../auth/AuthContext';
import StaffName from './StaffName';
import { useRealtime } from '../realtime/realtime';
import {
  DOCK_RIGHT_MARGIN, WINDOW_GAP, WINDOW_WIDTH, dockLayout, dockPeer, dockTitle, maxWindowsForWidth,
} from '../utils/chatDock';
import { bindChatDockOwner, chatDock, useChatDockAvailable, useChatDockState } from './chatDockStore';

/**
 * The floating chat dock (owner, 2026-11-18: "make it possible to click and pop it out as a balloon
 * on the screen, for computer screens only").
 *
 * Mounted ONCE, in the Layout, so a popped-out conversation stays on screen while the person moves
 * between pages. Conversations are popped out from the /chat page ("Pop out"). Each is a small
 * window at the bottom right, or a round balloon when minimised; at most three windows sit side by
 * side and a fourth collapses the oldest to its balloon (rules in utils/chatDock.ts).
 *
 * Loading, sending and - for the unread badge - marking read go through api/chat.ts, the same
 * module the /chat page uses, so a conversation open in both places is marked read once.
 *
 * Computers only: below the `md` breakpoint this renders nothing at all.
 */

const initials = (name = '') => name.split(/\s+/).slice(0, 2).map((x) => x[0] ?? '').join('').toUpperCase();
const shortTime = (value?: string | null) => (value ? new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');

/** A dock that throws must not take the page down with it: it disappears instead. */
class DockBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: Error, info: ErrorInfo) { console.error('Chat dock failed', e, info.componentStack); }
  render() { return this.state.failed ? null : this.props.children; }
}

export default function ChatDock() {
  const available = useChatDockAvailable();
  const { user } = useAuth();
  const userId = user?.id ?? null;
  useEffect(() => { bindChatDockOwner(userId); }, [userId]);
  if (!available || !userId) return null;
  return <DockBoundary><DockSurface myId={userId} /></DockBoundary>;
}

function useWindowWidth() {
  const [width, setWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1280));
  useEffect(() => {
    const on = () => setWidth(window.innerWidth);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return width;
}

function DockSurface({ myId }: { myId: string }) {
  const theme = useTheme();
  const dock = useChatDockState();
  const width = useWindowWidth();
  const [convs, setConvs] = useState<Record<string, ChatConversation>>({});
  const [online, setOnline] = useState<string[]>([]);
  const has = dock.entries.length > 0;
  const entryKey = dock.entries.map((e) => e.id).join(',');
  const entryIds = useRef<string[]>([]);
  entryIds.current = dock.entries.map((e) => e.id);

  /**
   * Titles, faces and the balloons' unread counts come from the conversation list. Conversations
   * the person is no longer in are dropped - but only ones that were already docked when the
   * request left, so a chat popped out a moment ago is never dropped by an answer older than it.
   */
  const loadList = useCallback(async () => {
    if (!entryIds.current.length) return;
    const before = new Set(entryIds.current);
    try {
      const list = await fetchConversations();
      setConvs(Object.fromEntries(list.map((c) => [c.id, c])));
      const known = new Set(list.map((c) => c.id));
      entryIds.current.forEach((id) => { if (!before.has(id)) known.add(id); });
      chatDock.prune(known, list.length < CONVERSATION_PAGE);
    } catch { /* keep what is shown; the next change retries */ }
  }, []);

  // A conversation popped out that the dock has not seen yet: fetch the list once for its title.
  useEffect(() => {
    if (entryIds.current.some((id) => !convs[id])) void loadList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryKey, loadList]);
  useRealtime('chat', () => { void loadList(); });

  // Presence, the same source and rhythm as the /chat page - only while something is docked.
  useEffect(() => {
    if (!has) return;
    const run = () => { fetchPresence().then(setOnline).catch(() => {}); };
    run();
    const id = window.setInterval(run, 30000);
    return () => window.clearInterval(id);
  }, [has]);

  const { windows, balloons } = useMemo(() => dockLayout(dock, maxWindowsForWidth(width)), [dock, width]);
  if (!has) return null;

  return (
    <Box
      component="section"
      aria-label="Popped-out chats"
      sx={{
        // on the phone page bar at the bottom (--page-bar-bottom-h, 0px on a computer)
        position: 'fixed', right: DOCK_RIGHT_MARGIN, bottom: 'var(--page-bar-bottom-h, 0px)',
        // Above the page, below every drawer, dialog, menu and snackbar.
        zIndex: theme.zIndex.appBar + 1,
        display: 'flex', alignItems: 'flex-end', gap: `${WINDOW_GAP}px`,
        pointerEvents: 'none', // the gaps between windows stay clickable on the page beneath
      }}
    >
      {/* Oldest on the left, newest beside the balloons. */}
      {[...windows].reverse().map((e) => (
        <DockWindow key={e.id} id={e.id} conv={convs[e.id] ?? null} myId={myId} online={online} />
      ))}
      {balloons.length > 0 && (
        <Stack spacing={1.5} sx={{ pb: 2, pointerEvents: 'auto', alignItems: 'center' }}>
          {balloons.map((e) => <DockBalloon key={e.id} id={e.id} conv={convs[e.id] ?? null} myId={myId} online={online} />)}
        </Stack>
      )}
    </Box>
  );
}

type FaceProps = { conv: ChatConversation | null; myId: string; online: string[]; size: number };

/** The person's face (or a group icon) with the green "connected now" dot the /chat page shows. */
function Face({ conv, myId, online, size }: FaceProps) {
  const peer = dockPeer(conv, myId);
  const isGroup = conv?.type === 'GROUP';
  return (
    <Badge color="success" variant="dot" overlap="circular" anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      invisible={isGroup || !peer || !online.includes(peer.id)}>
      <Avatar src={peer?.photoUrl ?? undefined} sx={{ width: size, height: size, fontSize: size * 0.38 }}>
        {isGroup ? <GroupsRoundedIcon fontSize="small" /> : initials(dockTitle(conv, myId))}
      </Avatar>
    </Badge>
  );
}

function DockBalloon({ id, conv, myId, online }: { id: string; conv: ChatConversation | null; myId: string; online: string[] }) {
  const title = dockTitle(conv, myId);
  const unread = conv?.unreadCount ?? 0;
  return (
    <Box sx={{ position: 'relative', '&:hover .dock-balloon-close, &:focus-within .dock-balloon-close': { opacity: 1 } }}>
      <Tooltip title={title} placement="left">
        <Badge color="error" badgeContent={unread} max={99} overlap="circular">
          <ButtonBase
            aria-label={unread ? `Open chat with ${title}, ${unread} unread` : `Open chat with ${title}`}
            onClick={() => chatDock.open(id)}
            sx={{ borderRadius: '50%', boxShadow: 6, '&:focus-visible': { outline: '3px solid', outlineColor: 'primary.main' } }}
          >
            <Face conv={conv} myId={myId} online={online} size={52} />
          </ButtonBase>
        </Badge>
      </Tooltip>
      <IconButton
        className="dock-balloon-close"
        size="small"
        aria-label={`Close chat with ${title}`}
        onClick={() => chatDock.close(id)}
        sx={{
          position: 'absolute', top: -6, left: -6, width: 22, height: 22, opacity: 0,
          bgcolor: 'background.paper', boxShadow: 2, '&:hover': { bgcolor: 'background.paper' },
          '&:focus-visible': { opacity: 1 },
        }}
      >
        <CloseRoundedIcon sx={{ fontSize: 14 }} />
      </IconButton>
    </Box>
  );
}

function DockWindow({ id, conv, myId, online }: { id: string; conv: ChatConversation | null; myId: string; online: string[] }) {
  const navigate = useNavigate();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [compose, setCompose] = useState('');
  const [busy, setBusy] = useState(false);
  const [taskFrom, setTaskFrom] = useState<TaskMessage | null>(null);
  const [typing, setTyping] = useState<Record<string, { name: string; until: number }>>({});
  const listRef = useRef<HTMLDivElement | null>(null);
  const lastTypingSent = useRef(0);
  const request = useRef(0);
  const title = dockTitle(conv, myId);
  const peer = dockPeer(conv, myId);
  const isGroup = conv?.type === 'GROUP';

  /** Load the newest messages and mark them read - the same calls the /chat page makes. */
  const load = useCallback(async () => {
    const ticket = ++request.current;
    try {
      const list = await fetchMessages(id);
      if (ticket !== request.current) return; // a newer load already answered
      setMessages(list); setError('');
      const last = list[list.length - 1];
      await markConversationRead(id, last?.id, last?.createdAt);
    } catch (e) {
      if (ticket === request.current) setError(errMsg(e));
    } finally {
      if (ticket === request.current) setLoading(false);
    }
  }, [id]);

  useEffect(() => { void load(); }, [load]);
  useRealtime('chat', () => { void load(); });

  useRealtime('@chat:typing', (meta) => {
    const p = meta as { conversationId?: string; userId?: string; name?: string; ttl?: number } | undefined;
    if (!p?.userId || p.conversationId !== id || p.userId === myId) return;
    setTyping((old) => ({ ...old, [p.userId!]: { name: p.name ?? '', until: Date.now() + (p.ttl ?? 6000) } }));
  });
  useEffect(() => {
    const sweep = window.setInterval(() => {
      setTyping((old) => {
        const now = Date.now();
        const next = Object.fromEntries(Object.entries(old).filter(([, v]) => v.until > now));
        return Object.keys(next).length === Object.keys(old).length ? old : next;
      });
    }, 1000);
    return () => window.clearInterval(sweep);
  }, []);
  const typingNames = Object.values(typing).map((t) => t.name).filter(Boolean);

  // Newest at the bottom, and kept in view as messages arrive.
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, typingNames.length]);

  const send = async () => {
    const text = compose.trim();
    if (!text || busy) return;
    setBusy(true); setError('');
    try {
      await sendTextMessage(id, text);
      setCompose('');
      await load();
    } catch (e) { setError(errMsg(e)); }
    finally { setBusy(false); }
  };

  /** At most one "typing" signal every two seconds, like the /chat page. */
  const pingTyping = () => {
    const now = Date.now();
    if (now - lastTypingSent.current < 2000) return;
    lastTypingSent.current = now;
    sendTypingPing(id);
  };

  const openFull = () => navigate(`/chat/${id}`);

  return (
    <>
    <Paper
      elevation={10}
      role="region"
      aria-label={`Chat with ${title}`}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); chatDock.close(id); } }}
      sx={{
        width: WINDOW_WIDTH, height: 440, maxHeight: 'calc(100vh - 96px)',
        display: 'flex', flexDirection: 'column', overflow: 'hidden',
        borderRadius: '12px 12px 0 0', pointerEvents: 'auto',
      }}
    >
      <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 1, py: 0.75, bgcolor: 'primary.main', color: 'primary.contrastText' }}>
        <Face conv={conv} myId={myId} online={online} size={32} />
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography variant="subtitle2" fontWeight={800} noWrap>{title}</Typography>
          {!isGroup && peer && online.includes(peer.id) && (
            <Typography variant="caption" sx={{ opacity: 0.85, display: 'block', lineHeight: 1.1 }}>Online</Typography>
          )}
          {isGroup && conv && (
            <Typography variant="caption" sx={{ opacity: 0.85, display: 'block', lineHeight: 1.1 }}>{conv.members.length} members</Typography>
          )}
        </Box>
        <Tooltip title="Minimise">
          <IconButton size="small" color="inherit" aria-label={`Minimise chat with ${title}`} onClick={() => chatDock.minimize(id)}>
            <RemoveRoundedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <Tooltip title="Open in full chat">
          <IconButton size="small" color="inherit" aria-label={`Open chat with ${title} in the full chat page`} onClick={openFull}>
            <OpenInFullRoundedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <Tooltip title="Close">
          <IconButton size="small" color="inherit" aria-label={`Close chat with ${title}`} onClick={() => chatDock.close(id)}>
            <CloseRoundedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Stack>

      <Box ref={listRef} sx={{ flex: 1, minHeight: 0, overflowY: 'auto', p: 1.25, display: 'flex', flexDirection: 'column', gap: 0.75, bgcolor: 'action.hover' }}>
        {loading && messages.length === 0 && (
          <Box sx={{ m: 'auto' }}><CircularProgress size={22} aria-label="Loading messages" /></Box>
        )}
        {!loading && messages.length === 0 && !error && (
          <Typography variant="body2" color="text.secondary" sx={{ m: 'auto', textAlign: 'center' }}>No messages yet. Say hello.</Typography>
        )}
        {messages.map((m) => {
          const mine = m.senderId === myId;
          return (
            <Box key={m.id} sx={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '85%' }}>
              {/* In a group, who said it - with their face, like every staff name in the app. */}
              {!mine && isGroup && (
                <Box sx={{ ml: 0.5, mb: 0.25 }}>
                  <StaffName name={m.sender?.name} userId={m.senderId} photoUrl={m.sender?.photoUrl} size={18} variant="caption" inline />
                </Box>
              )}
              <Paper elevation={0} sx={{
                px: 1.25, py: 0.75, overflowWrap: 'anywhere',
                borderRadius: mine ? '14px 14px 4px 14px' : '14px 14px 14px 4px',
                bgcolor: mine ? 'primary.main' : 'background.paper', color: mine ? 'primary.contrastText' : 'text.primary',
                border: mine ? 0 : 1, borderColor: 'divider',
              }}>
                {m.deletedAt
                  ? <Typography variant="body2" fontStyle="italic">Message deleted</Typography>
                  : m.body && <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{m.body}</Typography>}
                {!m.deletedAt && m.attachments?.map((a) => (
                  <ButtonBase key={a.id} onClick={openFull} aria-label={`${a.originalName} - open the full chat to download`}
                    sx={{ display: 'flex', gap: 0.5, mt: 0.25, maxWidth: '100%', justifyContent: 'flex-start', textDecoration: 'underline' }}>
                    <AttachFileRoundedIcon sx={{ fontSize: 14 }} />
                    <Typography variant="caption" noWrap>{a.originalName}</Typography>
                  </ButtonBase>
                ))}
                <Stack direction="row" spacing={0.25} alignItems="center" justifyContent="flex-end">
                  <Typography variant="caption" sx={{ opacity: 0.7, fontSize: 10 }}>{shortTime(m.createdAt)}</Typography>
                  {!m.deletedAt && !m.task && <MakeTaskButton from={mine ? 'you' : m.sender?.name ?? 'a colleague'} onClick={() => setTaskFrom(taskMessageOf(m))} />}
                </Stack>
              </Paper>
              {m.task && <Box sx={{ mt: 0.5, textAlign: mine ? 'right' : 'left' }}><MessageTaskChip task={m.task} /></Box>}
            </Box>
          );
        })}
        {typingNames.length > 0 && (
          <Typography variant="caption" color="text.secondary" sx={{ fontStyle: 'italic', px: 0.5 }}>
            {typingNames.join(', ')} {typingNames.length === 1 ? 'is' : 'are'} typing…
          </Typography>
        )}
      </Box>

      {error && (
        <Typography role="alert" variant="caption" color="error" sx={{ px: 1.25, pt: 0.5 }}>{error}</Typography>
      )}
      <Stack direction="row" spacing={0.5} alignItems="flex-end" sx={{ p: 1, borderTop: 1, borderColor: 'divider' }}>
        <TextField
          fullWidth multiline maxRows={4} size="small" placeholder="Write a message…" value={compose}
          inputProps={{ 'aria-label': `Message to ${title}` }}
          onChange={(e) => { setCompose(e.target.value); pingTyping(); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }}
        />
        <Tooltip title="Attach a file in the full chat">
          <IconButton size="small" aria-label="Attach a file in the full chat page" onClick={openFull}>
            <AttachFileRoundedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <IconButton color="primary" aria-label="Send message" disabled={busy || !compose.trim()} onClick={() => void send()}>
          {busy ? <CircularProgress size={18} /> : <SendRoundedIcon fontSize="small" />}
        </IconButton>
      </Stack>
    </Paper>
    {/* beside the window, not in it: Escape in the dialog must not close the chat as well */}
    <MessageTaskDialog message={taskFrom} onClose={() => { setTaskFrom(null); void load(); }} onSaved={() => toast.success('Task added')} />
    </>
  );
}
