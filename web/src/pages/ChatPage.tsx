import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Avatar, Badge, Box, Button, Chip, CircularProgress, Divider, Drawer, IconButton,
  InputAdornment, List, ListItem, ListItemAvatar, ListItemButton, ListItemText, Paper,
  useMediaQuery, useTheme,
  Stack, TextField, Typography, Tooltip, ToggleButton, ToggleButtonGroup,
} from '@mui/material';
import AccountTreeRoundedIcon from '@mui/icons-material/AccountTreeRounded';
import ViewListRoundedIcon from '@mui/icons-material/ViewListRounded';
import OrgChart, { type OrgGroup, type OrgNode } from '../components/chat/OrgChart';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import StarRoundedIcon from '@mui/icons-material/StarRounded';
import StarBorderRoundedIcon from '@mui/icons-material/StarBorderRounded';
import PersonRemoveRoundedIcon from '@mui/icons-material/PersonRemoveRounded';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import SmartToyRoundedIcon from '@mui/icons-material/SmartToyRounded';
import AddCommentRoundedIcon from '@mui/icons-material/AddCommentRounded';
import AttachFileRoundedIcon from '@mui/icons-material/AttachFileRounded';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import GroupAddRoundedIcon from '@mui/icons-material/GroupAddRounded';
import NotificationsActiveRoundedIcon from '@mui/icons-material/NotificationsActiveRounded';
import NotificationsOffRoundedIcon from '@mui/icons-material/NotificationsOffRounded';
import PictureInPictureAltRoundedIcon from '@mui/icons-material/PictureInPictureAltRounded';
import { api, errMsg } from '../api/client';
import { fetchConversations, fetchMessages, markConversationRead, taskMessageOf } from '../api/chat';
import { MakeTaskButton, MessageTaskChip, MessageTaskDialog } from '../components/MessageTask';
import type { MessageTask, TaskMessage } from '../utils/messageTask';
import { chatDock, useChatDockAvailable } from '../components/chatDockStore';
import AssistantPanel from '../components/AssistantPanel';
import { confirmAction } from '../components/confirm';
import { toast } from '../components/toast';
import { useAuth } from '../auth/AuthContext';
import { useRealtime } from '../realtime/realtime';
import { useNavigate, useParams } from 'react-router-dom';
import { usePageState } from '../hooks/usePageState';
import { useBackTo } from '../hooks/useBackTo';
import { useCanExport } from '../auth/exportAccess';
import { openAuthedFile } from '../utils/download';

type Person = { id: string; name: string; email: string; photoUrl?: string | null; role?: string | null };
/** A colleague on the contact list: the same person, plus what the directory knows about them. */
type Contact = Person & { online?: boolean; position?: string | null; nickname?: string | null };
type Attachment = { id: string; originalName: string; mimeType: string; sizeBytes: number };
type Message = {
  id: string; body?: string | null; senderId: string; sender: Person;
  createdAt: string; updatedAt?: string | null; deletedAt?: string | null; attachments?: Attachment[];
  replyTo?: { id: string; body?: string | null; sender: Person } | null;
  task?: MessageTask | null;
};
type Conversation = {
  id: string; type: string; title?: string | null; members: Person[];
  lastMessage?: Message | null; lastMessageAt?: string | null;
  notificationEnabled?: boolean; mutedUntil?: string | null;
  /** What you are in this conversation — MEMBER or GROUP_ADMIN. */
  myRole?: string | null;
  /** Messages somebody else sent since you last read this conversation. */
  unreadCount?: number;
};
/** A hit from the search that looks across every conversation, not only the open one. */
type SearchHit = Message & {
  conversationId: string;
  conversation: { id: string; type: string; title?: string | null; members: { user: Person }[] };
};

const initials = (name = '') => name.split(/\s+/).slice(0, 2).map((x) => x[0] ?? '').join('').toUpperCase();
const formatTime = (value?: string | null) => value ? new Date(value).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : '';

export default function ChatPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const backToChat = useBackTo('/chat');
  const params = useParams();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(params.conversationId ?? null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [query, setQuery] = usePageState('chat.q', '');
  const [messageSearch, setMessageSearch] = usePageState('chat.messageQ', '');
  const [compose, setCompose] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  /** The message being made into a task (owner, 2026-12-07). */
  const [taskFrom, setTaskFrom] = useState<TaskMessage | null>(null);
  /** userId → when their typing signal expires. A signal, never a stored fact. */
  const [typing, setTyping] = useState<Record<string, { name: string; until: number }>>({});
  const [online, setOnline] = useState<string[]>([]);
  const [contacts, setContacts] = useState<{ online: Contact[]; offline: Contact[] }>({ online: [], offline: [] });
  const [contactsErr, setContactsErr] = useState('');
  /**
   * The people pane as an organisation chart by department, or as the online / offline list
   * (owner, 2026-12-13). The chart is the default; the choice is remembered on this browser.
   */
  const [peopleView, setPeopleView] = useState<'chart' | 'list'>(() => {
    try { return localStorage.getItem('chat.peopleView') === 'list' ? 'list' : 'chart'; } catch { return 'chart'; }
  });
  const [orgChart, setOrgChart] = useState<OrgGroup[] | null>(null);
  const [orgErr, setOrgErr] = useState('');
  const canSetDepartments = ['manager', 'super_admin', 'admin'].includes(String(user?.activeRole ?? user?.role ?? ''));
  const [membersOpen, setMembersOpen] = useState(false);
  const [addQuery, setAddQuery] = useState('');
  const lastTypingSent = useRef(0);
  const [peopleQuery, setPeopleQuery] = useState('');
  const [people, setPeople] = useState<Person[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [groupMode, setGroupMode] = useState(false);
  const [groupTitle, setGroupTitle] = useState('');
  const [groupMembers, setGroupMembers] = useState<string[]>([]);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const active = useMemo(() => conversations.find((c) => c.id === selectedId) ?? null, [conversations, selectedId]);
  /** Muted means: notifications switched off for it, or muted until a time still ahead. */
  const muted = !!active && (active.notificationEnabled === false
    || (!!active.mutedUntil && new Date(active.mutedUntil) > new Date()));
  const onlineHere = useMemo(
    () => (active?.members ?? []).filter((m) => m.id !== user?.id && online.includes(m.id)).length,
    [active, online, user?.id],
  );
  /** A message still inside its fifteen minutes, which is the same window as deleting. */
  const canStillChange = (m: Message) => Date.now() - new Date(m.createdAt).getTime() <= 15 * 60 * 1000;
  const edited = (m: Message) => !!m.updatedAt && new Date(m.updatedAt).getTime() - new Date(m.createdAt).getTime() > 1000;

  // The URL is the one that says which conversation is open, so Back and Forward work and a link
  // to /chat/:id opens that conversation wherever it is pasted.
  useEffect(() => { setSelectedId(params.conversationId ?? null); }, [params.conversationId]);

  /**
   * Loading the list does NOT open a conversation.
   *
   * It used to open the first one the moment there was one — so from the day somebody had a single
   * chat, /chat jumped straight into it and the contact list, which is the only place to start a
   * new conversation, could never be seen again. It also made Back on a phone useless: it cleared
   * the selection and the next load put it straight back.
   *
   * A conversation opens when a person picks one, or when the URL names one. That is the whole rule.
   */
  const loadConversations = useCallback(async () => {
    try {
      setConversations(await fetchConversations<Conversation>());
    } catch (e) { setError(errMsg(e)); }
    finally { setLoading(false); }
  }, []);

  const loadMessages = useCallback(async () => {
    if (!selectedId) { setMessages([]); return; }
    try {
      // Loaded and marked read through api/chat.ts, shared with the floating chat dock: a
      // conversation open here AND popped out is marked read once, not by both, and a list
      // filtered by the search box never moves the read cursor back to an older message.
      const list = await fetchMessages<Message>(selectedId, { limit: 50, search: messageSearch });
      setMessages(list);
      const last = list[list.length - 1];
      await markConversationRead(selectedId, last?.id, last?.createdAt);
    } catch (e) { setError(errMsg(e)); }
  }, [selectedId, messageSearch]);

  useEffect(() => { void loadConversations(); }, [loadConversations]);
  useEffect(() => { void loadMessages(); }, [loadMessages]);
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages.length, selectedId]);

  useRealtime('chat', () => { void loadConversations(); void loadMessages(); });

  /**
   * "Someone is typing" arrives on its own socket event and is never stored anywhere — it expires
   * on a timer, so a browser closed mid-word cannot leave somebody typing for ever.
   */
  useRealtime('@chat:typing', (meta) => {
    const p = meta as { conversationId?: string; userId?: string; name?: string; ttl?: number } | undefined;
    if (!p?.userId || p.conversationId !== selectedId || p.userId === user?.id) return;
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

  // Who of the people you already chat with is connected. Online now only — nothing is stored.
  const loadPresence = useCallback(() => {
    api.get('/chat/presence').then((r) => setOnline(r.data?.online ?? [])).catch(() => {});
  }, []);
  /** The contact list, which carries its own online/offline split from the same source. */
  const loadContacts = useCallback(() => {
    api.get('/chat/contacts')
      .then((r) => { setContacts({ online: r.data?.online ?? [], offline: r.data?.offline ?? [] }); setContactsErr(''); })
      .catch((e) => setContactsErr(errMsg(e)));
  }, []);
  /** The chart, read only while it is the one on screen; it carries its own online dots. */
  const loadOrgChart = useCallback(() => {
    if (peopleView !== 'chart') return;
    api.get('/chat/org-chart')
      .then((r) => { setOrgChart(r.data?.groups ?? []); setOrgErr(''); })
      .catch((e) => setOrgErr(errMsg(e)));
  }, [peopleView]);
  useEffect(() => {
    loadPresence(); loadContacts(); loadOrgChart();
    const id = window.setInterval(() => { loadPresence(); loadContacts(); loadOrgChart(); }, 30000);
    return () => window.clearInterval(id);
  }, [loadPresence, loadContacts, loadOrgChart]);
  const choosePeopleView = (v: 'chart' | 'list' | null) => {
    if (!v) return;
    setPeopleView(v);
    try { localStorage.setItem('chat.peopleView', v); } catch { /* private mode: the choice lasts this visit */ }
  };

  /**
   * Back after the live connection dropped (2026-12-13): nothing that happened meanwhile was pushed,
   * so read it all again rather than wait for the next message to notice.
   */
  useRealtime('@realtime:reconnected', () => {
    void loadConversations(); void loadMessages(); loadPresence(); loadContacts(); loadOrgChart();
  });

  /**
   * Colleagues matching the one search box, minus the ones already in a direct conversation —
   * those are in the list above, and offering the same person twice is two answers to one question.
   */
  const matchingPeople = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [] as Contact[];
    const already = new Set(conversations.filter((c) => c.type !== 'GROUP')
      .flatMap((c) => c.members.map((m) => m.id)));
    return [...contacts.online, ...contacts.offline]
      .filter((p) => !already.has(p.id))
      .filter((p) => `${p.name} ${p.nickname ?? ''} ${p.email}`.toLowerCase().includes(q))
      .slice(0, 8);
  }, [query, contacts, conversations]);

  /** Whether you run this group — the controls that change it are yours only if you do. */
  const iAmGroupAdmin = !!active && active.type === 'GROUP' && active.myRole === 'GROUP_ADMIN';
  /** Colleagues who are not in this group yet, matching what is typed in the drawer. */
  const addable = useMemo(() => {
    const q = addQuery.trim().toLowerCase();
    if (q.length < 2 || !active) return [] as Contact[];
    const inside = new Set(active.members.map((m) => m.id));
    return [...contacts.online, ...contacts.offline]
      .filter((p) => !inside.has(p.id))
      .filter((p) => `${p.name} ${p.nickname ?? ''} ${p.email}`.toLowerCase().includes(q))
      .slice(0, 8);
  }, [addQuery, contacts, active]);

  const typingNames = useMemo(
    () => Object.values(typing).filter((t) => t.until > Date.now()).map((t) => t.name).filter(Boolean),
    [typing],
  );

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (peopleQuery.trim().length < 2) { setPeople([]); return; }
      try {
        const { data } = await api.get('/chat/users', { params: { search: peopleQuery.trim() } });
        if (!cancelled) setPeople(data);
      } catch (e) { if (!cancelled) setError(errMsg(e)); }
    };
    const id = window.setTimeout(run, 250);
    return () => { cancelled = true; window.clearTimeout(id); };
  }, [peopleQuery]);

  // The same box that filters the conversation list also searches what was said in them.
  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (query.trim().length < 2) { setHits([]); return; }
      try {
        const { data } = await api.get('/chat/search', { params: { q: query.trim(), limit: 20 } });
        if (!cancelled) setHits(data?.results ?? []);
      } catch { if (!cancelled) setHits([]); }
    };
    const id = window.setTimeout(run, 300);
    return () => { cancelled = true; window.clearTimeout(id); };
  }, [query]);

  const startDirect = async (person: Person) => {
    setBusy(true);
    try {
      const { data } = await api.post('/chat/conversations/direct', { targetUserId: person.id });
      setSelectedId(data.id); setPeopleQuery(''); setPeople([]); setGroupMode(false);
      await loadConversations();
      navigate(`/chat/${data.id}`);
    } catch (e) { setError(errMsg(e)); }
    finally { setBusy(false); }
  };

  const createGroup = async () => {
    if (!groupTitle.trim() || groupMembers.length < 2) return;
    setBusy(true);
    try {
      const { data } = await api.post('/chat/conversations/group', { title: groupTitle.trim(), memberIds: groupMembers });
      setSelectedId(data.id); setGroupMode(false); setGroupTitle(''); setGroupMembers([]); setPeopleQuery('');
      await loadConversations(); navigate(`/chat/${data.id}`);
    } catch (e) { setError(errMsg(e)); }
    finally { setBusy(false); }
  };

  const send = async () => {
    if ((!compose.trim() && !file) || !selectedId || busy) return;
    setBusy(true); setError('');
    try {
      const form = new FormData();
      if (compose.trim()) form.append('body', compose.trim());
      if (file) form.append('file', file);
      form.append('clientRequestId', crypto.randomUUID());
      await api.post(`/chat/conversations/${selectedId}/messages`, form, { headers: { 'Content-Type': 'multipart/form-data' } });
      setCompose(''); setFile(null);
      await loadMessages(); await loadConversations();
    } catch (e) { setError(errMsg(e)); }
    finally { setBusy(false); }
  };

  /**
   * Managing a group from the screen.
   *
   * The API could add a member, remove one, hand over admin and let somebody leave since the day
   * it was written. None of it had a control: a group could be created and then never changed,
   * and the rule that the last admin may not leave had no way out on screen — the way out is
   * making somebody else an admin, which nothing offered.
   */
  const groupAction = async (fn: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(true); setError('');
    try { await fn(); toast.success(done); await loadConversations(); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setBusy(false); }
  };

  const addToGroup = (ids: string[]) => groupAction(
    () => api.post(`/chat/conversations/${selectedId}/members`, { memberIds: ids }),
    ids.length === 1 ? 'Added to the group' : `${ids.length} people added`,
  );

  const setRole = (memberId: string, role: string) => groupAction(
    () => api.patch(`/chat/conversations/${selectedId}/members/${memberId}/role`, { role }),
    role === 'GROUP_ADMIN' ? 'They can run the group now' : 'They are an ordinary member now',
  );

  const removeFromGroup = async (member: Person) => {
    const leaving = member.id === user?.id;
    const ok = await confirmAction({
      title: leaving ? 'Leave this group?' : `Remove ${member.name}?`,
      message: leaving
        ? 'You will stop receiving its messages. Somebody in the group can add you back.'
        : 'They stop receiving its messages. You can add them back later.',
      confirmLabel: leaving ? 'Leave' : 'Remove',
      destructive: true,
    });
    if (!ok) return;
    await groupAction(
      () => api.delete(`/chat/conversations/${selectedId}/members/${member.id}`),
      leaving ? 'You have left the group' : `${member.name} was removed`,
    );
    if (leaving) { setMembersOpen(false); setSelectedId(null); navigate('/chat'); }
  };

  /** Correct your own message, for as long as you could have deleted it. */
  const saveEdit = async (messageId: string) => {
    if (!editDraft.trim() || busy) return;
    setBusy(true); setError('');
    try {
      await api.patch(`/chat/messages/${messageId}`, { body: editDraft.trim() });
      setEditingId(null); setEditDraft('');
      await loadMessages(); await loadConversations();
    } catch (e) { setError(errMsg(e)); }
    finally { setBusy(false); }
  };

  /** Mute or unmute, for yourself only. The administrator's switch is a separate thing. */
  const toggleMute = async () => {
    if (!selectedId || busy) return;
    setBusy(true); setError('');
    try {
      await api.patch(`/chat/conversations/${selectedId}/mute`, muted ? { notificationEnabled: true } : {});
      await loadConversations();
    } catch (e) { setError(errMsg(e)); }
    finally { setBusy(false); }
  };

  /**
   * Tell the others you are typing, at most once every two seconds. The signal is not worth a
   * request per keystroke, and the app refuses more than a hundred a minute anyway.
   */
  const pingTyping = () => {
    if (!selectedId) return;
    const now = Date.now();
    if (now - lastTypingSent.current < 2000) return;
    lastTypingSent.current = now;
    api.post(`/chat/conversations/${selectedId}/typing`).catch(() => {});
  };

  const canExport = useCanExport();
  const openAttachment = async (attachment: Attachment) => {
    try {
      // only an export account saves the file; everyone else opens it on screen (owner, 2027-01-01)
      if (!canExport) { await openAuthedFile(`/chat/attachments/${attachment.id}`); return; }
      const response = await api.get(`/chat/attachments/${attachment.id}`, { responseType: 'blob' });
      const url = URL.createObjectURL(response.data);
      const a = document.createElement('a'); a.href = url; a.download = attachment.originalName; a.click();
      URL.revokeObjectURL(url);
    } catch (e) { setError(errMsg(e)); }
  };

  /** The other person in a direct conversation — whose name and face it carries. */
  const peerOf = (c: Conversation) => (c.type === 'GROUP' ? null : c.members.find((m) => m.id !== user?.id) ?? null);
  const titleFor = (c: Conversation) => c.type === 'GROUP'
    ? (c.title || 'Group chat')
    : (peerOf(c)?.name ?? 'Direct message');

  /**
   * The contact list. It is the chat's first screen on a computer, and on a phone it is the
   * only place it can go: the right-hand pane has no room there, so it was rendered into zero
   * pixels and the whole directory was unreachable on the device most people carry.
   */
  const contactList = (
    <Box sx={{ flex: 1, overflowY: 'auto', p: { xs: 2, sm: 3 } }}>
      <Stack direction="row" alignItems="center" spacing={1} mb={1} useFlexGap flexWrap="wrap">
        <Typography variant="h6" fontWeight={800}>Who you can talk to</Typography>
        <Box flexGrow={1} />
        <ToggleButtonGroup size="small" exclusive value={peopleView} onChange={(_e, v) => choosePeopleView(v)} aria-label="How to show people">
          <ToggleButton value="chart" aria-label="Organisation chart"><AccountTreeRoundedIcon fontSize="small" sx={{ mr: 0.5 }} />Org chart</ToggleButton>
          <ToggleButton value="list" aria-label="List"><ViewListRoundedIcon fontSize="small" sx={{ mr: 0.5 }} />List</ToggleButton>
        </ToggleButtonGroup>
        <TextField size="small" placeholder="Find a colleague" value={peopleQuery}
          onChange={(e) => setPeopleQuery(e.target.value)} sx={{ width: { xs: 160, sm: 240 } }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> }} />
      </Stack>
      {/* The chart, unless somebody is being looked for by name: then the matching list answers faster. */}
      {peopleView === 'chart' && !peopleQuery.trim() && (
        <>
          <Typography variant="body2" color="text.secondary" mb={1.5}>By department. Press a photo to send that person a message.</Typography>
          {orgErr && <Alert severity="warning" sx={{ mb: 2 }}>{orgErr}</Alert>}
          {orgChart === null && !orgErr
            ? <Box sx={{ textAlign: 'center', p: 4 }}><CircularProgress size={28} /></Box>
            : <OrgChart groups={orgChart ?? []} disabled={busy} canSetDepartments={canSetDepartments}
                onMessage={(n: OrgNode) => void startDirect({ id: n.userId, name: n.name, email: '', photoUrl: n.photoUrl })} />}
        </>
      )}
      {(peopleView === 'list' || !!peopleQuery.trim()) && contactsErr && <Alert severity="warning" sx={{ mb: 2 }}>{contactsErr}</Alert>}
      {(peopleView === 'list' || !!peopleQuery.trim()) && ([['Online', contacts.online], ['Offline', contacts.offline]] as const).map(([label, list]) => {
        const shown = list.filter((p) => !peopleQuery.trim()
          || `${p.name} ${p.nickname ?? ''} ${p.email}`.toLowerCase().includes(peopleQuery.trim().toLowerCase()));
        if (!shown.length) return null;
        return (
          <Box key={label} sx={{ mb: 2 }}>
            <Typography variant="overline" color="text.secondary">
              {label} ({shown.length})
            </Typography>
            <List dense disablePadding>
              {shown.map((p) => (
                <ListItemButton key={p.id} onClick={() => void startDirect(p)} sx={{ borderRadius: 2 }}>
                  <ListItemAvatar>
                    <Badge color={label === 'Online' ? 'success' : 'default'} variant="dot" overlap="circular"
                      anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} invisible={label !== 'Online'}>
                      <Avatar src={p.photoUrl ?? undefined} sx={{ opacity: label === 'Online' ? 1 : .55 }}>{initials(p.name)}</Avatar>
                    </Badge>
                  </ListItemAvatar>
                  <ListItemText
                    primary={<Typography fontWeight={label === 'Online' ? 700 : 500}>{p.name}{p.nickname ? ` (${p.nickname})` : ''}</Typography>}
                    secondary={<Typography variant="caption" color="text.secondary">{p.position || p.email}</Typography>}
                  />
                </ListItemButton>
              ))}
            </List>
          </Box>
        );
      })}
      {(peopleView === 'list' || !!peopleQuery.trim()) && !contactsErr && contacts.online.length + contacts.offline.length === 0 && (
        <Box sx={{ textAlign: 'center', p: 4 }}>
          <Avatar sx={{ width: 64, height: 64, mx: 'auto', mb: 2 }}><AddCommentRoundedIcon /></Avatar>
          <Typography variant="h6">Nobody else yet</Typography>
          <Typography color="text.secondary" variant="body2">You are the only active account on the staff list.</Typography>
        </Box>
      )}
    </Box>
  );

  // The assistant takes over the conversation pane while it is open; picking a person closes it.
  const [aiQuery, setAiQuery] = useState('');
  const [aiAsked, setAiAsked] = useState<string | null>(null);
  // The bar competes for a short screen on a phone, so it shrinks there. Same breakpoint the
  // rest of this page uses for the single-pane layout.
  const isPhone = useMediaQuery(useTheme().breakpoints.down('sm'));
  // "Pop out" opens a conversation in the floating dock the Layout mounts. Computers only - the
  // same rule the dock itself uses, so a button is never offered for a dock that is not drawn.
  const canPopOut = useChatDockAvailable();
  const openAi = (q: string) => { const t = q.trim(); if (t) { setAiAsked(t); setAiQuery(''); } };
  // Opening a conversation puts the assistant away. Without this it would sit on top of the person
  // you just chose, which looks like the click did nothing.
  useEffect(() => { if (selectedId) setAiAsked(null); }, [selectedId]);

  return (
    // on a phone it also ends above the page bar at the bottom of the screen (--page-bar-bottom-h)
    <Box sx={{ height: { xs: 'calc(100dvh - 120px - var(--page-bar-bottom-h, 0px))', md: 'calc(100dvh - 145px)' }, minHeight: 520, display: 'flex', flexDirection: 'column', gap: 1.5, overflow: 'hidden' }}>
      {/* Ask AI, at the top of the page (owner, 2026-10-27: "ทำช่องไว้ข้างบนด้วยเพื่อใช้งาน AI").
          It sits above both panes because it is not a conversation with one person - it is the one
          thing you can always ask, whoever you happen to have open. Asking opens the assistant in
          the conversation pane, so it behaves like every other thread on this page. */}
      {/* On a phone this bar is competing for a screen that is already short — the page gets
          `100dvh - 120px` and the list below needs every pixel of it. So on xs the robot icon goes,
          the padding halves, the placeholder becomes three words and the button becomes its icon.
          The full version returns at sm. */}
      <Paper variant="outlined" sx={{ p: { xs: 0.5, sm: 1 }, borderRadius: 3, flexShrink: 0 }}>
        <Stack direction="row" spacing={{ xs: 0.5, sm: 1 }} alignItems="center">
          <SmartToyRoundedIcon color="primary" sx={{ ml: 0.5, display: { xs: 'none', sm: 'block' } }} />
          <TextField
            fullWidth size="small" value={aiQuery}
            placeholder={isPhone ? 'Ask AI' : 'Ask AI about your work — how a screen works, where to find something'}
            inputProps={{ maxLength: 500 }}
            onChange={(e) => setAiQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && aiQuery.trim()) { e.preventDefault(); openAi(aiQuery); } }}
          />
          {isPhone
            ? (
              <IconButton color="primary" size="small" aria-label="Ask AI" disabled={!aiQuery.trim()} onClick={() => openAi(aiQuery)}>
                <SmartToyRoundedIcon />
              </IconButton>
            )
            : <Button variant="contained" disabled={!aiQuery.trim()} onClick={() => openAi(aiQuery)}>Ask AI</Button>}
        </Stack>
      </Paper>

    <Box sx={{ flex: 1, minHeight: 0, display: 'flex', gap: 2, overflow: 'hidden' }}>
      <Paper variant="outlined" sx={{ width: { xs: selectedId ? 0 : '100%', md: 330 }, flexShrink: 0, display: { xs: selectedId ? 'none' : 'flex', md: 'flex' }, flexDirection: 'column', overflow: 'hidden', borderRadius: 3 }}>
        <Box sx={{ p: { xs: 1.25, sm: 2 } }}>
          <Stack direction="row" alignItems="center" justifyContent="space-between" mb={1}>
            {/* The subtitle is a nicety on a desktop and a stolen line on a phone, where the list
                below it is what people came for. Heading drops a size there too. */}
            <Box>
              <Typography variant={isPhone ? 'h6' : 'h5'} fontWeight={800}>Employee Chat</Typography>
              {!isPhone && <Typography variant="body2" color="text.secondary">Private conversations and teams</Typography>}
            </Box>
            <Tooltip title="Start a group"><IconButton onClick={() => { setGroupMode((v) => !v); setPeopleQuery(''); }}><GroupAddRoundedIcon /></IconButton></Tooltip>
          </Stack>
          {/* One box, three kinds of answer: a conversation, a colleague, something that was said.
              The old placeholder named two of them and the box searched neither. */}
          <TextField fullWidth size="small" placeholder="Search people or messages" value={query} onChange={(e) => setQuery(e.target.value)} InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> }} />
        </Box>
        {groupMode && <Box sx={{ px: 2, pb: 2 }}>
          <TextField size="small" fullWidth label="Group name" value={groupTitle} onChange={(e) => setGroupTitle(e.target.value)} sx={{ mb: 1 }} />
          <TextField size="small" fullWidth label="Find group members" value={peopleQuery} onChange={(e) => setPeopleQuery(e.target.value)} />
          {people.map((p) => <ListItemButton key={p.id} dense selected={groupMembers.includes(p.id)} onClick={() => setGroupMembers((old) => old.includes(p.id) ? old.filter((id) => id !== p.id) : [...old, p.id])}><ListItemAvatar><Avatar src={p.photoUrl ?? undefined}>{initials(p.name)}</Avatar></ListItemAvatar><ListItemText primary={p.name} secondary={p.email} /></ListItemButton>)}
          <Typography variant="caption" color="text.secondary">{groupMembers.length} member(s) selected, plus you</Typography>
          <Button fullWidth sx={{ mt: 1 }} variant="contained" disabled={busy || groupMembers.length < 2 || !groupTitle.trim()} onClick={createGroup}>Create group</Button>
        </Box>}
        {/*
          People matching the box above, to start a one-to-one chat with.

          This used to be shown only while NOT in group mode, while the only box bound to the
          search was inside the group builder — two conditions that cannot both be true, so there
          was no way to start a direct conversation from the screen at all. It now reads the same
          box as everything else, which is what its placeholder always promised.
        */}
        {!groupMode && matchingPeople.length > 0 && <>
          <Divider />
          <Box sx={{ px: 2, pt: 1 }}><Typography variant="overline" color="text.secondary">People</Typography></Box>
          <List dense sx={{ px: 1 }}>
            {matchingPeople.map((p) => (
              <ListItemButton key={p.id} onClick={() => void startDirect(p)} sx={{ borderRadius: 2 }}>
                <ListItemAvatar>
                  <Badge color="success" variant="dot" overlap="circular" anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} invisible={!online.includes(p.id)}>
                    <Avatar src={p.photoUrl ?? undefined}>{initials(p.name)}</Avatar>
                  </Badge>
                </ListItemAvatar>
                <ListItemText primary={p.name} secondary={p.position || p.email} />
              </ListItemButton>
            ))}
          </List>
        </>}
        {/* Searching history: somebody remembers a sentence, not where they read it. The server
            only searches conversations this person belongs to. */}
        {hits.length > 0 && <>
          <Divider />
          <Box sx={{ px: 2, pt: 1 }}><Typography variant="overline" color="text.secondary">In past messages</Typography></Box>
          <List dense sx={{ px: 1, maxHeight: 220, overflowY: 'auto' }}>
            {hits.map((h) => (
              <ListItemButton key={h.id} onClick={() => { setSelectedId(h.conversationId); navigate(`/chat/${h.conversationId}`); }} sx={{ borderRadius: 2 }}>
                <ListItemAvatar sx={{ minWidth: 40 }}>
                  <Avatar src={h.sender?.photoUrl ?? undefined} sx={{ width: 28, height: 28, fontSize: 12 }}>{initials(h.sender?.name ?? '')}</Avatar>
                </ListItemAvatar>
                <ListItemText
                  primary={<Typography variant="body2" noWrap>{h.body}</Typography>}
                  secondary={<Typography variant="caption" color="text.secondary" noWrap>{h.sender?.name} · {h.conversation?.title || (h.conversation?.members ?? []).map((m) => m.user.name).filter((n) => n !== user?.name).join(', ')} · {formatTime(h.createdAt)}</Typography>}
                />
              </ListItemButton>
            ))}
          </List>
        </>}
        <Divider />
        <Box sx={{ px: 2, pt: 1 }}><Typography variant="overline" color="text.secondary">Recent conversations</Typography></Box>
        <List sx={{ overflowY: 'auto', flex: 1, px: 1 }}>
          {loading && <Box sx={{ display: 'grid', placeItems: 'center', p: 3 }}><CircularProgress size={24} /></Box>}
          {conversations.filter((c) => `${titleFor(c)} ${c.lastMessage?.body ?? ''}`.toLowerCase().includes(query.toLowerCase())).map((c) => (
            <ListItemButton key={c.id} selected={selectedId === c.id} onClick={() => { setSelectedId(c.id); navigate(`/chat/${c.id}`); }}
              sx={{ borderRadius: 2, my: .3, py: 1, '& .chat-popout': { opacity: 0 }, '&:hover .chat-popout, & .chat-popout:focus-visible': { opacity: 1 } }}>
              {/* The badge used to show on every conversation that had ever had a message, which
                  made it a decoration rather than an indicator. It now carries the real count. */}
              <ListItemAvatar>
                <Badge color="primary" badgeContent={c.unreadCount ?? 0} max={99}>
                  {/* the green dot is "connected right now" — nothing is stored about where
                      anybody was, which is a decision for the business, not a field */}
                  <Badge color="success" variant="dot" overlap="circular" anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                    invisible={c.type === 'GROUP' || !c.members.some((m) => m.id !== user?.id && online.includes(m.id))}>
                    {/* the person's own face, the same one the contact list shows — a row of
                        initials is how you lose track of who you were talking to */}
                    <Avatar src={peerOf(c)?.photoUrl ?? undefined}>
                      {c.type === 'GROUP' ? <GroupsRoundedIcon /> : initials(titleFor(c))}
                    </Avatar>
                  </Badge>
                </Badge>
              </ListItemAvatar>
              <ListItemText
                primary={<Typography fontWeight={c.unreadCount ? 800 : 700} noWrap>{titleFor(c)}</Typography>}
                secondary={<Typography variant="body2" color={c.unreadCount ? 'text.primary' : 'text.secondary'} fontWeight={c.unreadCount ? 600 : 400} noWrap>{c.lastMessage?.body || c.lastMessage?.attachments?.[0]?.originalName || 'Start the conversation'}</Typography>}
              />
              {c.type === 'GROUP' && <Chip size="small" label={c.members.length} />}
              {/* Shown on hover (or keyboard focus): pop this conversation out without opening it here. */}
              {canPopOut && (
                <Tooltip title="Pop out">
                  <IconButton className="chat-popout" size="small" aria-label={`Pop out ${titleFor(c)}`}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => { e.stopPropagation(); chatDock.open(c.id); }}>
                    <PictureInPictureAltRoundedIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}
            </ListItemButton>
          ))}
          {!loading && conversations.length === 0 && (
            <Box sx={{ px: 2, py: 1 }}>
              <Typography variant="body2" color="text.secondary">No chats yet — pick somebody below.</Typography>
            </Box>
          )}
        </List>
        {/*
          On a phone this pane IS the screen, so the contact list has to live here: the right-hand
          pane is squeezed to nothing while no conversation is open, which is where the whole
          directory used to disappear to. On a computer it stays on the right, where there is room.
        */}
        {!selectedId && (
          <Box sx={{ display: { xs: 'flex', md: 'none' }, flexDirection: 'column', flex: 1, minHeight: 0, borderTop: 1, borderColor: 'divider' }}>
            {contactList}
          </Box>
        )}
      </Paper>

      {/* On a phone this pane only exists once a conversation is open — otherwise it took the
          width and showed nothing, which is how the contact list vanished on mobile. */}
      <Paper variant="outlined" sx={{ flex: 1, minWidth: 0, display: { xs: (selectedId || aiAsked) ? 'flex' : 'none', md: 'flex' }, flexDirection: 'column', borderRadius: 3, overflow: 'hidden' }}>
        {aiAsked ? (
          <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', p: { xs: 2, sm: 3 } }}>
            <AssistantPanel initialQuestion={aiAsked} onClose={() => setAiAsked(null)} />
          </Box>
        ) : (<>
        {active ? <>
          <Stack direction="row" alignItems="center" spacing={1.5} sx={{ p: 2, borderBottom: 1, borderColor: 'divider' }}>
            <IconButton sx={{ display: { xs: 'inline-flex', md: 'none' } }} onClick={() => { setSelectedId(null); backToChat(); }}><ArrowBackRoundedIcon /></IconButton>
            <Badge color="success" variant="dot" overlap="circular" anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
              invisible={active.type === 'GROUP' || !peerOf(active) || !online.includes(peerOf(active)!.id)}>
              <Avatar src={peerOf(active)?.photoUrl ?? undefined}>
                {active.type === 'GROUP' ? <GroupsRoundedIcon /> : initials(titleFor(active))}
              </Avatar>
            </Badge>
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Typography fontWeight={800} noWrap>{titleFor(active)}</Typography>
              <Typography variant="caption" color="text.secondary">
                {active.members.length} participant(s)
                {onlineHere > 0 && <> · <Box component="span" sx={{ color: 'success.main', fontWeight: 700 }}>{onlineHere} online</Box></>}
              </Typography>
            </Box>
            {/* The member's own switch, separate from the administrator's. Silencing one
                conversation is not the same decision as silencing chat for the company. */}
            {canPopOut && (
              <Tooltip title="Pop out - keep this chat open on other pages">
                <IconButton aria-label="Pop out this conversation" onClick={() => chatDock.open(active.id)}>
                  <PictureInPictureAltRoundedIcon />
                </IconButton>
              </Tooltip>
            )}
            {active.type === 'GROUP' && (
              <Tooltip title="Members of this group">
                <IconButton onClick={() => { setMembersOpen(true); setAddQuery(''); }}><GroupsRoundedIcon /></IconButton>
              </Tooltip>
            )}
            <Tooltip title={muted ? 'Notifications are off for this conversation' : 'Mute this conversation'}>
              <IconButton onClick={() => void toggleMute()} disabled={busy} color={muted ? 'default' : 'primary'}>
                {muted ? <NotificationsOffRoundedIcon /> : <NotificationsActiveRoundedIcon />}
              </IconButton>
            </Tooltip>
            <TextField size="small" placeholder="Search messages" value={messageSearch} onChange={(e) => setMessageSearch(e.target.value)} sx={{ width: { xs: 125, sm: 220 } }} InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> }} />
          </Stack>
          <Box sx={{ flex: 1, overflowY: 'auto', p: { xs: 1.5, sm: 3 }, display: 'flex', flexDirection: 'column', gap: 1.5, bgcolor: 'action.hover' }}>
            {messages.map((m) => {
              const mine = m.senderId === user?.id;
              /*
               * A message carries its sender's face. Without it a conversation is two columns of
               * coloured boxes, and in a group it is impossible to follow at a glance who said
               * what — the name alone was printed in small grey text above the bubble.
               *
               * Only on the other person's messages: yours are the ones on the right, and nobody
               * needs reminding what they look like.
               */
              return <Stack key={m.id} direction="row" spacing={1} alignItems="flex-end"
                sx={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: { xs: '92%', sm: '78%' } }}>
                {!mine && (
                  <Avatar src={m.sender.photoUrl ?? undefined} sx={{ width: 28, height: 28, fontSize: 12, mb: .5 }}>
                    {initials(m.sender.name)}
                  </Avatar>
                )}
                <Box sx={{ minWidth: 0 }}>
                {!mine && <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>{m.sender.name}</Typography>}
                <Paper elevation={0} sx={{ p: 1.5, borderRadius: mine ? '16px 16px 4px 16px' : '16px 16px 16px 4px', bgcolor: mine ? 'primary.main' : 'background.paper', color: mine ? 'primary.contrastText' : 'text.primary', border: mine ? 0 : 1, borderColor: 'divider', overflowWrap: 'anywhere' }}>
                  {m.replyTo && <Box sx={{ mb: 1, pl: 1, borderLeft: 2, borderColor: 'divider', opacity: .8 }}><Typography variant="caption">Reply to {m.replyTo.sender.name}</Typography><Typography variant="body2" noWrap>{m.replyTo.body}</Typography></Box>}
                  {m.deletedAt
                    ? <Typography variant="body2" fontStyle="italic">Message deleted</Typography>
                    : editingId === m.id
                      ? <Stack spacing={1}>
                        <TextField autoFocus fullWidth multiline maxRows={6} size="small" value={editDraft} onChange={(e) => setEditDraft(e.target.value)} />
                        <Stack direction="row" spacing={1} justifyContent="flex-end">
                          <Button size="small" color="inherit" onClick={() => setEditingId(null)}>Cancel</Button>
                          <Button size="small" variant="contained" disabled={busy || !editDraft.trim()} onClick={() => void saveEdit(m.id)}>Save</Button>
                        </Stack>
                      </Stack>
                      : m.body && <Typography sx={{ whiteSpace: 'pre-wrap' }}>{m.body}</Typography>}
                  {m.attachments?.map((a) => <Button key={a.id} size="small" color={mine ? 'inherit' : 'primary'} startIcon={<AttachFileRoundedIcon />} onClick={() => void openAttachment(a)} sx={{ mt: .5, display: 'flex', maxWidth: '100%', justifyContent: 'flex-start', textTransform: 'none' }}>{a.originalName} · {(a.sizeBytes / 1024).toFixed(0)} KB</Button>)}
                  <Stack direction="row" spacing={.5} alignItems="center" justifyContent="flex-end" sx={{ mt: .5 }}>
                    {/* An edited message says so. One that changes silently after somebody has
                        read it is worse than one that cannot change at all. */}
                    {edited(m) && <Typography variant="caption" sx={{ opacity: .7 }}>edited</Typography>}
                    <Typography variant="caption" sx={{ opacity: .7 }}>{formatTime(m.createdAt)}</Typography>
                    {mine && !m.deletedAt && editingId !== m.id && canStillChange(m) && (
                      <Tooltip title="Edit (within 15 minutes)">
                        <IconButton size="small" color="inherit" sx={{ opacity: .8, p: .25 }} onClick={() => { setEditingId(m.id); setEditDraft(m.body ?? ''); }}>
                          <EditRoundedIcon sx={{ fontSize: 14 }} />
                        </IconButton>
                      </Tooltip>
                    )}
                    {!m.deletedAt && !m.task && editingId !== m.id && (
                      <MakeTaskButton from={mine ? 'you' : m.sender.name} onClick={() => setTaskFrom(taskMessageOf(m))} />
                    )}
                  </Stack>
                </Paper>
                {m.task && <Box sx={{ mt: .5, textAlign: mine ? 'right' : 'left' }}><MessageTaskChip task={m.task} /></Box>}
                </Box>
              </Stack>;
            })}
            {typingNames.length > 0 && (
              <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'flex-start', fontStyle: 'italic', px: 1 }}>
                {typingNames.join(', ')} {typingNames.length === 1 ? 'is' : 'are'} typing…
              </Typography>
            )}
            {messages.length === 0 && <Box sx={{ m: 'auto', textAlign: 'center', maxWidth: 300 }}><Avatar sx={{ mx: 'auto', mb: 2, width: 56, height: 56 }}><AddCommentRoundedIcon /></Avatar><Typography variant="h6">Your conversation starts here</Typography><Typography color="text.secondary" variant="body2">Send a message or share a document with your team.</Typography></Box>}
            <div ref={bottomRef} />
          </Box>
          <Box sx={{ p: 2, borderTop: 1, borderColor: 'divider' }}>
            {file && <Chip sx={{ mb: 1, maxWidth: '100%' }} icon={<AttachFileRoundedIcon />} label={file.name} onDelete={() => setFile(null)} />}
            <Stack direction="row" spacing={1} alignItems="flex-end">
              <input ref={fileRef} type="file" hidden onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <Tooltip title="Attach a file (max 10 MB)"><IconButton onClick={() => fileRef.current?.click()} disabled={busy}><AttachFileRoundedIcon /></IconButton></Tooltip>
              <TextField fullWidth multiline maxRows={5} placeholder="Write a message…" value={compose} onChange={(e) => { setCompose(e.target.value); pingTyping(); }} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }} />
              <Button variant="contained" onClick={() => void send()} disabled={busy || (!compose.trim() && !file)} sx={{ minWidth: 48, height: 48 }} aria-label="Send message">{busy ? <CircularProgress size={20} color="inherit" /> : <SendRoundedIcon />}</Button>
            </Stack>
            <Typography variant="caption" color="text.secondary">Enter to send · Shift+Enter for a new line · Attachments up to 10 MB</Typography>
          </Box>
        </> : (
          /*
           * The first screen is the contact list, the way a messenger has always opened: everyone
           * you can write to, whoever is connected at the top, click a name and you are talking.
           *
           * What was here before was an empty state telling people to "search for a colleague" —
           * with no box to search in that did it (the only one belonged to the group builder). The
           * directory is small enough to read, so finding somebody should not need searching at all.
           */
          <Box sx={{ display: { xs: 'none', md: 'flex' }, flex: 1, minWidth: 0 }}>{contactList}</Box>
        )}
        </>)}
      </Paper>
      <MessageTaskDialog message={taskFrom} onClose={() => { setTaskFrom(null); void loadMessages(); }} onSaved={() => toast.success('Task added')} />
      {error && <Alert severity="error" onClose={() => setError('')} sx={{ position: 'fixed', bottom: 'calc(24px + var(--page-bar-bottom-h, 0px))', right: 24, zIndex: 1500 }}>{error}</Alert>}

      {/*
        Who is in this group, and the controls that go with it. Everything here already existed in
        the API and had no way to be reached: a group could be created and then never changed.
      */}
      <Drawer anchor="right" open={membersOpen && !!active} onClose={() => setMembersOpen(false)}
        PaperProps={{ sx: { width: { xs: '100%', sm: 380 }, p: 2 } }}>
        <Stack direction="row" alignItems="center" spacing={1} mb={1}>
          <Typography variant="h6" fontWeight={800} sx={{ flex: 1 }}>{active ? titleFor(active) : ''}</Typography>
          <IconButton onClick={() => setMembersOpen(false)}><CloseRoundedIcon /></IconButton>
        </Stack>
        <Typography variant="caption" color="text.secondary">
          {active?.members.length} member(s){iAmGroupAdmin ? ' · you run this group' : ''}
        </Typography>

        <List dense sx={{ mt: 1 }}>
          {(active?.members ?? []).map((m) => {
            const isMe = m.id === user?.id;
            const isAdmin = m.role === 'GROUP_ADMIN';
            return (
              <ListItem key={m.id} disableGutters
                secondaryAction={(iAmGroupAdmin || isMe) && (
                  <Stack direction="row" spacing={.5}>
                    {iAmGroupAdmin && !isMe && (
                      <Tooltip title={isAdmin ? 'Make an ordinary member' : 'Make an admin'}>
                        <IconButton size="small" disabled={busy}
                          onClick={() => void setRole(m.id, isAdmin ? 'MEMBER' : 'GROUP_ADMIN')}>
                          {isAdmin ? <StarRoundedIcon fontSize="small" color="warning" /> : <StarBorderRoundedIcon fontSize="small" />}
                        </IconButton>
                      </Tooltip>
                    )}
                    <Tooltip title={isMe ? 'Leave this group' : 'Remove from the group'}>
                      <IconButton size="small" disabled={busy} onClick={() => void removeFromGroup(m)}>
                        <PersonRemoveRoundedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </Stack>
                )}
              >
                <ListItemAvatar>
                  <Badge color="success" variant="dot" overlap="circular" anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                    invisible={isMe || !online.includes(m.id)}>
                    <Avatar src={m.photoUrl ?? undefined}>{initials(m.name)}</Avatar>
                  </Badge>
                </ListItemAvatar>
                <ListItemText
                  primary={<Typography fontWeight={600}>{m.name}{isMe ? ' (you)' : ''}</Typography>}
                  secondary={isAdmin
                    ? <Typography variant="caption" color="warning.main" fontWeight={700}>Group admin</Typography>
                    : <Typography variant="caption" color="text.secondary">{m.email}</Typography>}
                />
              </ListItem>
            );
          })}
        </List>

        {iAmGroupAdmin && <>
          <Divider sx={{ my: 1 }} />
          <Typography variant="overline" color="text.secondary">Add somebody</Typography>
          <TextField size="small" fullWidth placeholder="Find a colleague" value={addQuery}
            onChange={(e) => setAddQuery(e.target.value)} sx={{ mt: .5 }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> }} />
          <List dense>
            {addable.map((p) => (
              <ListItemButton key={p.id} disabled={busy} onClick={() => void addToGroup([p.id])} sx={{ borderRadius: 2 }}>
                <ListItemAvatar><Avatar src={p.photoUrl ?? undefined}>{initials(p.name)}</Avatar></ListItemAvatar>
                <ListItemText primary={p.name} secondary={p.position || p.email} />
              </ListItemButton>
            ))}
            {addQuery.trim().length >= 2 && addable.length === 0 && (
              <Typography variant="caption" color="text.secondary" sx={{ px: 2 }}>Nobody left to add by that name.</Typography>
            )}
          </List>
        </>}
      </Drawer>
    </Box>
    </Box>
  );
}
