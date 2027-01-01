import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Dialog, Box, Button, InputBase, List, ListItemButton, ListItemIcon, ListItemText,
  Typography, CircularProgress, Chip, Divider, IconButton, Tooltip, useMediaQuery, useTheme,
} from '@mui/material';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import PersonRoundedIcon from '@mui/icons-material/PersonRounded';
import HandshakeRoundedIcon from '@mui/icons-material/HandshakeRounded';
import BusinessRoundedIcon from '@mui/icons-material/BusinessRounded';
import ApartmentRoundedIcon from '@mui/icons-material/ApartmentRounded';
import BadgeRoundedIcon from '@mui/icons-material/BadgeRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import StarRoundedIcon from '@mui/icons-material/StarRounded';
import StarBorderRoundedIcon from '@mui/icons-material/StarBorderRounded';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import AutoAwesomeRoundedIcon from '@mui/icons-material/AutoAwesomeRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import WebRoundedIcon from '@mui/icons-material/WebRounded';
import ForumRoundedIcon from '@mui/icons-material/ForumRounded';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ADMIN_ROLES, can } from '../auth/roleAccess';
import { getRecent, pushRecent, getFavorites, toggleFavorite, isFavorite } from '../utils/quickAccess';
import { looksLikeQuestion, searchPages, type MenuPage, type PageHit } from '../utils/pageSections';
import AgentAnswer, { type Go } from './search/AgentAnswer';
import type { AgentReply, ChatLine, Made } from './search/agentTypes';

export interface SearchHit {
  type: 'customer' | 'deal' | 'agency' | 'project' | 'user';
  id: string; title: string; subtitle: string; link: string;
}

const ICON: Record<SearchHit['type'], JSX.Element> = {
  customer: <PersonRoundedIcon fontSize="small" />,
  deal: <HandshakeRoundedIcon fontSize="small" />,
  agency: <BusinessRoundedIcon fontSize="small" />,
  project: <ApartmentRoundedIcon fontSize="small" />,
  user: <BadgeRoundedIcon fontSize="small" />,
};
const TYPE_LABEL: Record<SearchHit['type'], string> = {
  customer: 'Customer', deal: 'Deal', agency: 'Agency', project: 'Project', user: 'Sales',
};

/** Whether this person's box offers the chat: asked once a session, and "no" if the answer does not come. */
let chatOffered: Promise<boolean> | null = null;
const offersChat = () => (chatOffered ??= api.get<{ chat: boolean }>('/search-agent/status').then((r) => !!r.data?.chat).catch(() => false));

/** The chat of this tab: kept in the browser only (no table), so Back to the box finds it, and a new tab starts empty. */
const CHAT_KEY = 'searchAgent.chat.v1';
/** Set when a card of the chat opened a page: Back to the box opens the chat, not an empty search. */
const RESUME_KEY = 'searchAgent.resume';
const readChat = (): ChatLine[] => { try { return JSON.parse(sessionStorage.getItem(CHAT_KEY) ?? '[]') as ChatLine[]; } catch { return []; } };
const writeChat = (lines: ChatLine[]) => { try { sessionStorage.setItem(CHAT_KEY, JSON.stringify(lines.slice(-40))); } catch { /* full: the chat simply is not kept */ } };
const newId = () => Math.random().toString(36).slice(2, 10);

type Row =
  | { kind: 'ask'; key: string }
  | { kind: 'chat'; key: string }
  | { kind: 'page'; key: string; page: PageHit }
  | { kind: 'hit'; key: string; hit: SearchHit };

/**
 * The search of the whole system (the top bar's Search, Ctrl+K, and the phone's page bar).
 *
 * Owner, 2026-12-30, a phone screenshot of this box with "Agency Report" typed and "No results.":
 * "Make the search here to be like an agent chat that help you to find data in the system pages
 * information or make action for you on the system".
 *
 *   typing        instant matches, as before, now with the pages of the person's own menu and the parts
 *                 people ask for by name ("Agency Report" is Agencies › Scores › Agency Report)
 *   asking        for everyone in the company (owner, 2027-01-01) while the agent is switched on: "Ask" sends
 *                 the words to the agent, and the box becomes a chat. It answers from what the person can
 *                 already see, with the page each figure comes from; an action it prepares is a card,
 *                 and only Confirm changes anything (components/search/AgentAnswer.tsx); what it made stays
 *                 on its line, and a tap opens it to edit and add to it
 *
 * On a phone it fills the screen, with a big box and a Back arrow; the phone's own Back closes it too
 * (Layout keeps it open as a step of the history). The chat is kept for this tab, so Back from a page
 * opened out of it comes back to the chat.
 */
export default function CommandPalette({ open, onClose, pages = [] }: { open: boolean; onClose: () => void; pages?: readonly MenuPage[] }) {
  const navigate = useNavigate();
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('md'));
  const { user } = useAuth();
  const managerUp = can(user, ADMIN_ROLES);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState<SearchHit[]>([]);
  const [favs, setFavs] = useState<SearchHit[]>([]);
  const [favTick, setFavTick] = useState(0);
  const [chat, setChat] = useState(false);
  const [lines, setLines] = useState<ChatLine[]>(readChat);
  const [chatting, setChatting] = useState(false);
  const [asking, setAsking] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const bottom = useRef<HTMLDivElement | null>(null);

  useEffect(() => { writeChat(lines); }, [lines]);

  useEffect(() => {
    if (!open) return;
    setQ(''); setHits([]); setActive(0); setRecent(getRecent() as SearchHit[]); setFavs(getFavorites() as SearchHit[]);
    const saved = readChat();
    setLines(saved);
    let resume = false;
    try { resume = sessionStorage.getItem(RESUME_KEY) === '1'; sessionStorage.removeItem(RESUME_KEY); } catch { /* no storage */ }
    setChatting(resume && saved.length > 0);
    void offersChat().then(setChat);
  }, [open]);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    const term = q.trim();
    if (chatting || term.length < 2) { setHits([]); setLoading(false); return; }
    setLoading(true);
    timer.current = setTimeout(() => {
      api.get<SearchHit[]>('/search', { params: { q: term } })
        .then((r) => { setHits(r.data ?? []); setActive(0); })
        .catch(() => setHits([]))
        .finally(() => setLoading(false));
    }, 250);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [q, chatting]);

  // the newest answer in sight
  useEffect(() => { if (chatting) bottom.current?.scrollIntoView({ block: 'end' }); }, [lines.length, asking, chatting]);

  const term = q.trim();
  const typed = term.length >= 2;
  const pageHits = useMemo(() => (typed ? searchPages(pages, term, managerUp) : []), [pages, term, typed, managerUp]);

  // What Enter opens, in order. A question goes to the agent first; a name, to what it names.
  const rows = useMemo<Row[]>(() => {
    if (!typed) {
      const favKeys = new Set(favs.map((f) => `${f.type}-${f.id}`));
      return [
        ...(chat && lines.length ? [{ kind: 'chat', key: 'chat' } as Row] : []),
        ...[...favs, ...recent.filter((r) => !favKeys.has(`${r.type}-${r.id}`))].map((hit): Row => ({ kind: 'hit', key: `${hit.type}-${hit.id}`, hit })),
      ];
    }
    const ask: Row[] = chat ? [{ kind: 'ask', key: 'ask' }] : [];
    const found: Row[] = [
      ...pageHits.map((page): Row => ({ kind: 'page', key: `page-${page.to}`, page })),
      ...hits.map((hit): Row => ({ kind: 'hit', key: `${hit.type}-${hit.id}`, hit })),
    ];
    return looksLikeQuestion(term) || !found.length ? [...ask, ...found] : [...found, ...ask];
  }, [typed, favs, recent, chat, lines.length, pageHits, hits, term]);

  const favCount = typed ? 0 : favs.length;

  const onStar = useCallback((e: React.MouseEvent, h: SearchHit) => {
    e.stopPropagation();
    toggleFavorite(h);
    setFavs(getFavorites() as SearchHit[]);
    setFavTick((t) => t + 1);
  }, []);

  const go = useCallback((hit: SearchHit) => {
    pushRecent(hit);
    onClose();
    navigate(hit.link);
  }, [navigate, onClose]);

  /** A card of the chat opens its page; Back to the box comes back to the chat. */
  const goFromChat: Go = useCallback((link, hit) => {
    if (hit) pushRecent(hit);
    try { sessionStorage.setItem(RESUME_KEY, '1'); } catch { /* no storage */ }
    onClose();
    navigate(link);
  }, [navigate, onClose]);

  const ask = useCallback(async (text: string) => {
    const message = text.trim();
    if (message.length < 2 || asking) return;
    const before = lines;
    const mine: ChatLine = { id: newId(), role: 'user', text: message };
    setLines([...before, mine]);
    setChatting(true);
    setQ('');
    setAsking(true);
    try {
      // only the person's own words go back as context: the answers hold records, and those stay here
      const history = before.filter((l) => l.role === 'user').slice(-6).map((l) => ({ role: 'user' as const, text: (l as { text: string }).text }));
      const r = await api.post<AgentReply>('/search-agent/ask', { message, history });
      setLines((ls) => [...ls, { id: newId(), role: 'agent', reply: r.data }]);
    } catch (e) {
      setLines((ls) => [...ls, { id: newId(), role: 'error', text: errMsg(e) }]);
    } finally {
      setAsking(false);
      input.current?.focus();
    }
  }, [asking, lines]);

  const settle = (id: string, done: 'confirmed' | 'cancelled', made?: Made[]) =>
    setLines((ls) => ls.map((l) => (l.id === id && l.role === 'agent' ? { ...l, done, ...(made?.length ? { made } : {}) } : l)));

  const newChat = () => { setLines([]); setChatting(false); setQ(''); input.current?.focus(); };

  const openRow = (r: Row) => {
    if (r.kind === 'ask') void ask(term);
    else if (r.kind === 'chat') setChatting(true);
    else if (r.kind === 'page') { onClose(); navigate(r.page.to); }
    else go(r.hit);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (chatting) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void ask(q); }
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, rows.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter' && rows[active]) { e.preventDefault(); openRow(rows[active]); }
  };

  const placeholder = chatting ? 'Ask a follow-up…'
    : chat ? 'Search, or ask in your own words…' : 'Search pages, customers, deals, agencies…';
  const heading = (icon: JSX.Element, text: string) => (
    <Typography variant="caption" color="text.secondary" sx={{ px: 2, pt: 1, display: 'flex', alignItems: 'center', gap: 0.5, fontWeight: 700 }}>
      {icon} {text}
    </Typography>
  );
  const rowSx = { px: 2, minHeight: phone ? 52 : 44 };

  const list = (
    <List dense={!phone} disablePadding>
      {rows.map((r, i) => {
        const first = (kind: Row['kind']) => rows.findIndex((x) => x.kind === kind) === i;
        if (r.kind === 'ask') {
          return (
            <ListItemButton key={r.key} selected={i === active} onMouseEnter={() => setActive(i)} onClick={() => openRow(r)} sx={rowSx}>
              <ListItemIcon sx={{ minWidth: 34, color: 'primary.main' }}><AutoAwesomeRoundedIcon fontSize="small" /></ListItemIcon>
              <ListItemText primary={`Ask: “${term}”`} secondary="Figures, records and pages you can see, or an action for you to confirm"
                primaryTypographyProps={{ fontWeight: 700, noWrap: true }} secondaryTypographyProps={{ variant: 'caption' }} />
            </ListItemButton>
          );
        }
        if (r.kind === 'chat') {
          return (
            <ListItemButton key={r.key} selected={i === active} onMouseEnter={() => setActive(i)} onClick={() => openRow(r)} sx={rowSx}>
              <ListItemIcon sx={{ minWidth: 34, color: 'primary.main' }}><ForumRoundedIcon fontSize="small" /></ListItemIcon>
              <ListItemText primary="Back to the chat" secondary={`${lines.filter((l) => l.role === 'user').length} question(s) so far`}
                primaryTypographyProps={{ fontWeight: 700 }} secondaryTypographyProps={{ variant: 'caption' }} />
            </ListItemButton>
          );
        }
        if (r.kind === 'page') {
          return (
            <Box key={r.key}>
              {first('page') && heading(<WebRoundedIcon sx={{ fontSize: 14 }} />, 'Pages')}
              <ListItemButton selected={i === active} onMouseEnter={() => setActive(i)} onClick={() => openRow(r)} sx={rowSx}>
                <ListItemIcon sx={{ minWidth: 34, color: 'text.secondary' }}><WebRoundedIcon fontSize="small" /></ListItemIcon>
                <ListItemText primary={r.page.label} secondary={r.page.where || 'Page'}
                  primaryTypographyProps={{ noWrap: true, fontWeight: 600 }} secondaryTypographyProps={{ noWrap: true, variant: 'caption' }} />
                <Chip size="small" variant="outlined" label="Page" sx={{ height: 20, fontSize: 10, mr: 0.5 }} />
              </ListItemButton>
            </Box>
          );
        }
        const h = r.hit;
        const fav = isFavorite(h.type, h.id); // favTick keeps this fresh
        const hitIndex = rows.filter((x) => x.kind === 'hit').indexOf(r);
        return (
          <Box key={`${r.key}-${favTick}`}>
            {!typed && hitIndex === 0 && favCount > 0 && heading(<StarRoundedIcon sx={{ fontSize: 14, color: '#F5A623' }} />, 'Favorites')}
            {!typed && hitIndex === favCount && heading(<HistoryRoundedIcon sx={{ fontSize: 14 }} />, 'Recently opened')}
            {typed && first('hit') && heading(<SearchRoundedIcon sx={{ fontSize: 14 }} />, 'Records')}
            <ListItemButton selected={i === active} onMouseEnter={() => setActive(i)} onClick={() => go(h)} sx={rowSx}>
              <ListItemIcon sx={{ minWidth: 34, color: 'text.secondary' }}>{ICON[h.type]}</ListItemIcon>
              <ListItemText primary={h.title} secondary={h.subtitle}
                primaryTypographyProps={{ noWrap: true, fontWeight: 600 }}
                secondaryTypographyProps={{ noWrap: true, variant: 'caption' }} />
              <Chip size="small" variant="outlined" label={TYPE_LABEL[h.type]} sx={{ height: 20, fontSize: 10, mr: 0.5 }} />
              <Tooltip title={fav ? 'Remove from favorites' : 'Add to favorites'}>
                <IconButton size="small" aria-label={fav ? `Remove ${h.title} from favorites` : `Add ${h.title} to favorites`} onClick={(e) => onStar(e, h)}
                  sx={{ color: fav ? '#F5A623' : 'text.disabled' }}>
                  {fav ? <StarRoundedIcon fontSize="small" /> : <StarBorderRoundedIcon fontSize="small" />}
                </IconButton>
              </Tooltip>
            </ListItemButton>
          </Box>
        );
      })}
    </List>
  );

  const conversation = (
    <Box sx={{ px: 1.5, py: 1.5, display: 'flex', flexDirection: 'column', gap: 1.5 }} aria-live="polite">
      {lines.map((l) => {
        if (l.role === 'user') {
          return (
            <Box key={l.id} sx={{ alignSelf: 'flex-end', maxWidth: '85%', px: 1.5, py: 1, borderRadius: 3, borderBottomRightRadius: 6, bgcolor: 'primary.main', color: 'primary.contrastText' }}>
              <Typography sx={{ fontSize: 16, overflowWrap: 'anywhere' }}>{l.text}</Typography>
            </Box>
          );
        }
        if (l.role === 'error') return <Alert key={l.id} severity="warning">{l.text}</Alert>;
        return (
          <Box key={l.id} sx={{ alignSelf: 'stretch' }}>
            <AgentAnswer reply={l.reply} done={l.done} made={l.made} onDone={(d, made) => settle(l.id, d, made)} go={goFromChat} />
          </Box>
        );
      })}
      {asking && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, color: 'text.secondary' }}>
          <CircularProgress size={16} /> <Typography variant="body2">Looking…</Typography>
        </Box>
      )}
      <div ref={bottom} />
    </Box>
  );

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" fullScreen={phone}
      PaperProps={{ sx: phone ? { display: 'flex', flexDirection: 'column' } : { position: 'fixed', top: 72, m: 0, borderRadius: 3, overflow: 'hidden', maxHeight: 'calc(100vh - 96px)', display: 'flex', flexDirection: 'column' } }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: phone ? 1 : 2, py: phone ? 1 : 1.25, borderBottom: '1px solid', borderColor: 'divider', flexShrink: 0 }}>
        {phone ? (
          <IconButton aria-label="Back" onClick={onClose} sx={{ width: 44, height: 44 }}><ArrowBackRoundedIcon /></IconButton>
        ) : (chatting ? <AutoAwesomeRoundedIcon color="primary" /> : <SearchRoundedIcon color="action" />)}
        <InputBase inputRef={input} autoFocus fullWidth placeholder={placeholder}
          value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKeyDown}
          sx={{ fontSize: phone ? 17 : 16, minHeight: phone ? 44 : undefined, px: phone ? 1.25 : 0, borderRadius: 999, bgcolor: phone ? 'action.hover' : undefined }}
          inputProps={{ 'aria-label': chatting ? 'Ask the search agent' : 'Search pages, customers, deals, agencies, projects and sales', enterKeyHint: chatting ? 'send' : 'search' }} />
        {(loading || asking) && <CircularProgress size={18} aria-label={asking ? 'Asking' : 'Searching'} />}
        {chatting && q.trim().length >= 2 && !asking && (
          <IconButton aria-label="Send" color="primary" onClick={() => void ask(q)} sx={{ width: 44, height: 44 }}><SendRoundedIcon /></IconButton>
        )}
        {!chatting && q && (
          <IconButton aria-label="Clear" onClick={() => { setQ(''); input.current?.focus(); }} sx={{ width: phone ? 44 : 32, height: phone ? 44 : 32 }}><CloseRoundedIcon fontSize="small" /></IconButton>
        )}
        {chatting && (
          <Button size="small" onClick={newChat} sx={{ textTransform: 'none', fontWeight: 700, flexShrink: 0 }}>New search</Button>
        )}
        {!phone && <Chip size="small" label="Esc" variant="outlined" onClick={onClose} sx={{ height: 20, fontSize: 10 }} />}
      </Box>

      <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', maxHeight: phone ? undefined : '60vh' }}>
        {chatting ? conversation : rows.length === 0 ? (
          <Box sx={{ p: 4, textAlign: 'center', color: 'text.secondary' }}>
            <Typography variant="body2">
              {!typed ? (chat ? 'Type a page, a name or a number - or ask in your own words.' : 'Type to search pages and the whole CRM.') : (loading ? 'Searching…' : 'No results.')}
            </Typography>
          </Box>
        ) : list}
      </Box>
      {!phone && (
        <>
          <Divider />
          <Box sx={{ px: 2, py: 0.75, display: 'flex', gap: 1.5, color: 'text.disabled', flexShrink: 0 }}>
            {chatting ? <Typography variant="caption">↵ ask · nothing changes until you Confirm</Typography> : (
              <>
                <Typography variant="caption">↑↓ navigate</Typography>
                <Typography variant="caption">↵ open</Typography>
                {chat && <Typography variant="caption">Ask in plain words</Typography>}
              </>
            )}
            <Typography variant="caption">⌘/Ctrl + K to toggle</Typography>
          </Box>
        </>
      )}
    </Dialog>
  );
}
