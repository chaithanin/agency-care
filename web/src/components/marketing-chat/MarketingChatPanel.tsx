import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, CircularProgress, Divider, Drawer, IconButton, Stack, TextField, Tooltip, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import AutoAwesomeRoundedIcon from '@mui/icons-material/AutoAwesomeRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import UndoRoundedIcon from '@mui/icons-material/UndoRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import { api, errMsg } from '../../api/client';
import {
  FILL_KEYS, confirmAction, figureText, saveProvider, savedProvider, useChatStatus,
  type ChatAction, type ChatCard, type ChatLine, type ChatReply, type ChatStatus, type Done, type FillHandler, type FillValues,
  type PageContext, type ProviderId,
} from './marketingChat';

/**
 * The Marketing AI chat's conversation (owner, 2027-01-02): AI chips at the top (Gemini, ChatGPT,
 * Claude; one without its key says so and cannot be picked), the answers, and the box to type in.
 * Phone first: large type, the whole screen on a phone; on a computer a panel on the right that leaves
 * the item window beside it usable, so the fields it fills can be seen filling.
 *
 * Nothing it does writes by itself: a fill goes into the open form (Undo puts it back; Save keeps it),
 * and every other change is a card whose Confirm calls the system's own page endpoint as the person.
 */

const BIG = { minHeight: 44, fontSize: 16, fontWeight: 700, textTransform: 'none', borderRadius: 2 } as const;
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** The fields of a form the chat may read and fill, and nothing else. */
export function pickFill(form: Record<string, unknown>): FillValues {
  const out: FillValues = {};
  for (const k of FILL_KEYS) {
    const v = form[k];
    if (typeof v === 'string' || (Array.isArray(v) && v.every((x) => typeof x === 'string'))) out[k] = v as string | string[];
  }
  return out;
}

export interface MarketingChat {
  status: ChatStatus | null;
  provider: ProviderId | null;
  setProvider: (p: ProviderId) => void;
  lines: ChatLine[];
  busy: boolean;
  send: (text: string) => Promise<void>;
  canFill: boolean;
  fill: (key: string, fields: FillValues) => void;
  undo: (key: string) => void;
  filled: Set<string>;
  done: Record<string, Done | 'cancelled'>;
  setDone: (lineId: string, d: Done | 'cancelled') => void;
  clear: () => void;
}

/**
 * One conversation: kept in the browser only (no table). `storageKey` keeps it across pages in this tab
 * (the Marketing pages' button); the item window's chat lives as long as the window.
 */
export function useMarketingChat(opts: { enabled?: boolean; storageKey: string | null; context: () => PageContext; onFill?: FillHandler }): MarketingChat {
  const status = useChatStatus(opts.enabled !== false);
  const ref = useRef(opts);
  ref.current = opts;
  const [provider, setProviderRaw] = useState<ProviderId | null>(null);
  useEffect(() => { if (status) setProviderRaw((p) => p ?? savedProvider(status)); }, [status]);
  const setProvider = (p: ProviderId) => { setProviderRaw(p); saveProvider(p); };

  const read = (): { lines: ChatLine[]; done: Record<string, Done | 'cancelled'> } => {
    if (!opts.storageKey) return { lines: [], done: {} };
    try { const v = JSON.parse(sessionStorage.getItem(opts.storageKey) ?? 'null'); if (v && Array.isArray(v.lines)) return { lines: v.lines.slice(-40), done: v.done ?? {} }; } catch { /* fresh */ }
    return { lines: [], done: {} };
  };
  const [lines, setLines] = useState<ChatLine[]>(() => read().lines);
  const [done, setDoneAll] = useState<Record<string, Done | 'cancelled'>>(() => read().done);
  useEffect(() => {
    if (!opts.storageKey) return;
    try { sessionStorage.setItem(opts.storageKey, JSON.stringify({ lines: lines.slice(-40), done })); } catch { /* full */ }
  }, [lines, done, opts.storageKey]);
  const [busy, setBusy] = useState(false);
  const undos = useRef(new Map<string, () => void>());
  const [filled, setFilled] = useState<Set<string>>(new Set());

  const fill = (key: string, fields: FillValues) => {
    const onFill = ref.current.onFill;
    if (!onFill || !Object.keys(fields).length) return;
    undos.current.set(key, onFill(fields));
    setFilled((s) => new Set(s).add(key));
  };
  const undo = (key: string) => {
    const u = undos.current.get(key);
    if (!u) return;
    u(); undos.current.delete(key);
    setFilled((s) => { const n = new Set(s); n.delete(key); return n; });
  };

  const send = async (raw: string) => {
    const text = raw.trim().slice(0, 1000);
    if (text.length < 2 || busy) return;
    const history = lines.filter((l) => !l.error).slice(-12).map((l) => ({ role: l.role, text: l.text.slice(0, 1000) }));
    setLines((ls) => [...ls, { id: newId(), role: 'user', text }]);
    setBusy(true);
    try {
      const r = await api.post<ChatReply>('/marketing-chat/ask', { message: text, provider: provider ?? undefined, history, page: ref.current.context() });
      const reply = r.data;
      const id = newId();
      setLines((ls) => [...ls, { id, role: 'agent', text: reply.text, reply }]);
      // the fill goes into the open form at once, visible, with Undo; Save is still the person's
      if (reply.fill) fill(id, reply.fill.fields);
    } catch (e) {
      setLines((ls) => [...ls, { id: newId(), role: 'agent', text: errMsg(e), error: true }]);
    } finally { setBusy(false); }
  };

  return {
    status, provider, setProvider, lines, busy, send, canFill: !!opts.onFill, fill, undo, filled, done,
    setDone: (lineId, d) => setDoneAll((x) => ({ ...x, [lineId]: d })),
    clear: () => { setLines([]); setDoneAll({}); undos.current.clear(); setFilled(new Set()); },
  };
}

function Rows({ rows }: { rows: { label: string; value: string }[] }) {
  return (
    <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: 'minmax(84px, auto) 1fr', columnGap: 1.25, rowGap: 0.5 }}>
      {rows.map((r, i) => (
        <Box key={`${r.label}-${i}`} sx={{ display: 'contents' }}>
          <Typography component="dt" sx={{ fontSize: 14, color: 'text.secondary' }}>{r.label}</Typography>
          <Typography component="dd" sx={{ m: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{r.value}</Typography>
        </Box>
      ))}
    </Box>
  );
}

function Boxed({ children }: { children: ReactNode }) {
  return <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 2, p: 1.5, mt: 1, bgcolor: 'background.paper' }}>{children}</Box>;
}

function ActionBox({ lineId, action, chat, onLink }: { lineId: string; action: ChatAction; chat: MarketingChat; onLink: (url: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const d = chat.done[lineId];
  const label = action.kind === 'send_to_social' ? 'Send to the Social Center' : action.kind === 'schedule_post' ? 'Schedule it' : 'Confirm';
  const go = async () => {
    setBusy(true); setErr('');
    try { chat.setDone(lineId, await confirmAction(action)); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Boxed>
      <Rows rows={action.summary} />
      {err && <Alert severity="error" sx={{ mt: 1, fontSize: 15 }}>{err}</Alert>}
      {d === 'cancelled' ? (
        <Typography sx={{ mt: 1, fontSize: 15, color: 'text.secondary' }}>Cancelled: nothing was changed.</Typography>
      ) : d ? (
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1, flexWrap: 'wrap' }}>
          <CheckCircleRoundedIcon color="success" />
          <Typography sx={{ fontSize: 15, fontWeight: 700, flex: 1 }}>{d.text}</Typography>
          {d.link && <Button size="small" onClick={() => onLink(d.link!)} sx={{ textTransform: 'none', fontWeight: 700 }}>Open</Button>}
        </Stack>
      ) : (
        <Stack direction="row" spacing={1} sx={{ mt: 1.25 }}>
          <Button variant="contained" onClick={() => void go()} disabled={busy} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : undefined} sx={{ ...BIG, flex: 1 }}>
            {label}
          </Button>
          <Button onClick={() => chat.setDone(lineId, 'cancelled')} disabled={busy} sx={BIG}>Cancel</Button>
        </Stack>
      )}
    </Boxed>
  );
}

function ReplyPart({ card, lineId, index, chat, onLink }: { card: ChatCard; lineId: string; index: number; chat: MarketingChat; onLink: (url: string, external?: boolean) => void }) {
  if (card.kind === 'figures') {
    return (
      <Boxed>
        <Typography sx={{ fontWeight: 800, fontSize: 15, mb: 0.75 }}>{card.title}</Typography>
        <Rows rows={card.rows.map((r) => ({ label: r.label, value: figureText(r) }))} />
        <Button size="small" onClick={() => onLink(card.link)} sx={{ mt: 1, textTransform: 'none', fontWeight: 700 }}>See the page</Button>
      </Boxed>
    );
  }
  if (card.kind === 'link') {
    return (
      <Button variant="outlined" fullWidth onClick={() => onLink(card.url, card.external)} endIcon={card.external ? <OpenInNewRoundedIcon /> : undefined} sx={{ ...BIG, mt: 1, justifyContent: 'space-between' }}>
        <span>{card.title}{card.hint ? <Typography component="span" sx={{ display: 'block', fontSize: 13, fontWeight: 400, color: 'text.secondary' }}>{card.hint}</Typography> : null}</span>
      </Button>
    );
  }
  return (
    <Boxed>
      <Typography sx={{ fontWeight: 800, fontSize: 15 }}>{card.title}</Typography>
      <Typography sx={{ fontSize: 13, color: 'text.secondary', mb: 0.5 }}>Written by {card.by}: check before it goes out</Typography>
      {card.items.map((text, i) => {
        const key = `${lineId}:${index}:${i}`;
        return (
          <Box key={key} sx={{ borderTop: i ? 1 : 0, borderColor: 'divider', pt: i ? 1 : 0, mt: i ? 1 : 0 }}>
            <Typography sx={{ fontSize: 16, whiteSpace: 'pre-wrap' }}>{text}</Typography>
            {chat.canFill && (chat.filled.has(key)
              ? <Button size="small" startIcon={<UndoRoundedIcon />} onClick={() => chat.undo(key)} sx={{ textTransform: 'none', fontWeight: 700 }}>Undo</Button>
              : <Button size="small" onClick={() => chat.fill(key, { [card.use]: text })} sx={{ textTransform: 'none', fontWeight: 700 }}>
                  Use as {card.use === 'copyText' ? 'the copy' : card.use === 'title' ? 'the title' : 'the hashtags'}
                </Button>)}
          </Box>
        );
      })}
    </Boxed>
  );
}

function Answer({ line, chat, onLink }: { line: ChatLine; chat: MarketingChat; onLink: (url: string, external?: boolean) => void }) {
  const r = line.reply;
  return (
    <Box sx={{ alignSelf: 'stretch' }}>
      <Typography sx={{ fontSize: 16, color: line.error ? 'error.main' : 'text.primary' }}>{line.text}</Typography>
      {r?.problems?.length ? (
        <Alert severity="warning" sx={{ mt: 1, fontSize: 15, '& ul': { m: 0, pl: 2.25 } }}>
          <ul>{r.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
        </Alert>
      ) : null}
      {r?.fill && (
        <Boxed>
          <Typography sx={{ fontWeight: 800, fontSize: 15, mb: 0.75 }}>{chat.filled.has(line.id) ? 'Filled in (not saved yet)' : 'Put back'}</Typography>
          <Rows rows={r.fill.shown} />
          {chat.canFill && (chat.filled.has(line.id)
            ? <Button startIcon={<UndoRoundedIcon />} onClick={() => chat.undo(line.id)} sx={{ ...BIG, mt: 1 }}>Undo</Button>
            : <Button onClick={() => chat.fill(line.id, r.fill!.fields)} sx={{ ...BIG, mt: 1 }}>Fill in again</Button>)}
        </Boxed>
      )}
      {r?.cards?.map((c, i) => <ReplyPart key={i} card={c} lineId={line.id} index={i} chat={chat} onLink={onLink} />)}
      {r?.action && <ActionBox lineId={line.id} action={r.action} chat={chat} onLink={(u) => onLink(u)} />}
    </Box>
  );
}

const STARTERS_FORM = ['Fill this item from my brief: ', 'Write the copy and hashtags for this', 'Attach this Canva link: ', 'Post this when it is approved'];
const STARTERS_PAGE = ['Show the ads figures for the last 30 days', 'Show this month\'s posting figures', 'Make a weekly plan: every Monday 10:00, ', 'Write 3 captions for ', 'Open Canva Content Planner'];

export default function MarketingChatPanel({ chat, onClose, title, initialText = '' }: { chat: MarketingChat; onClose: () => void; title: string; initialText?: string }) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('md'));
  const navigate = useNavigate();
  const [text, setText] = useState(initialText);
  const end = useRef<HTMLDivElement | null>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [chat.lines.length, chat.busy]);

  const onLink = (url: string, external?: boolean) => {
    if (external || /^https:\/\//.test(url)) { window.open(url, '_blank', 'noopener,noreferrer'); return; }
    if (url.startsWith('/')) { onClose(); navigate(url); }
  };
  const go = () => { const t = text.trim(); if (t.length < 2) return; setText(''); void chat.send(t); };
  const providers = chat.status?.providers ?? [];
  const off = providers.filter((p) => !p.connected);

  return (
    <Drawer
      open anchor={phone ? 'bottom' : 'right'} onClose={onClose}
      // on a computer the item window stays usable beside the panel: no backdrop, clicks pass around it
      hideBackdrop={!phone}
      ModalProps={{ disableEnforceFocus: true, disableScrollLock: !phone }}
      sx={phone ? undefined : { pointerEvents: 'none' }}
      PaperProps={{ sx: { pointerEvents: 'auto', width: phone ? '100%' : 440, height: '100%', maxHeight: '100dvh', display: 'flex', flexDirection: 'column' } }}
    >
      <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 2, pt: 1.5, pb: 1 }}>
        <AutoAwesomeRoundedIcon color="secondary" />
        <Typography sx={{ fontWeight: 800, fontSize: 18, flex: 1 }}>{title}</Typography>
        {chat.lines.length > 0 && <Button size="small" onClick={chat.clear} sx={{ textTransform: 'none' }}>New chat</Button>}
        <IconButton onClick={onClose} aria-label="Close the chat"><CloseRoundedIcon /></IconButton>
      </Stack>
      {/* the AIs: one that has no key yet cannot be picked, and says why */}
      <Box sx={{ px: 2, pb: 1 }}>
        <Stack direction="row" spacing={1} role="radiogroup" aria-label="Which AI answers" sx={{ flexWrap: 'wrap', rowGap: 1 }}>
          {providers.map((p) => (
            <Tooltip key={p.id} title={p.connected ? (p.model ?? '') : p.note ?? ''}>
              <span>
                <Chip
                  role="radio" aria-checked={chat.provider === p.id} label={p.name} disabled={!p.connected}
                  color={chat.provider === p.id ? 'secondary' : 'default'} variant={chat.provider === p.id ? 'filled' : 'outlined'}
                  onClick={p.connected ? () => chat.setProvider(p.id) : undefined}
                  sx={{ fontSize: 15, fontWeight: 700, height: 36 }}
                />
              </span>
            </Tooltip>
          ))}
        </Stack>
        {off.length > 0 && (
          <Typography sx={{ mt: 0.75, fontSize: 13, color: 'text.secondary' }}>
            {off.map((p) => `${p.name}: ${p.note ?? 'Not connected yet - add the key'}`).join(' · ')}
          </Typography>
        )}
      </Box>
      <Divider />
      <Box sx={{ flex: 1, overflowY: 'auto', px: 2, py: 1.5, display: 'flex', flexDirection: 'column', gap: 1.5 }} aria-live="polite">
        {!chat.lines.length && (
          <Box>
            <Typography sx={{ fontSize: 16, color: 'text.secondary', mb: 1 }}>
              {chat.canFill
                ? 'Tell me about this item and I fill it in: title, type of work, category, copy, dates and people. You still press Save.'
                : 'Ask for figures, captions and ideas, or to make items, plans and tasks. Nothing changes until you Confirm.'}
            </Typography>
            <Stack spacing={1}>
              {(chat.canFill ? STARTERS_FORM : STARTERS_PAGE).map((s) => (
                <Button key={s} variant="outlined" onClick={() => setText(s)} sx={{ ...BIG, fontWeight: 600, justifyContent: 'flex-start' }}>{s.trim()}</Button>
              ))}
            </Stack>
          </Box>
        )}
        {chat.lines.map((l) => (l.role === 'user'
          ? <Box key={l.id} sx={{ alignSelf: 'flex-end', maxWidth: '85%', bgcolor: 'secondary.main', color: 'secondary.contrastText', px: 1.5, py: 1, borderRadius: 2 }}>
              <Typography sx={{ fontSize: 16, whiteSpace: 'pre-wrap' }}>{l.text}</Typography>
            </Box>
          : <Answer key={l.id} line={l} chat={chat} onLink={onLink} />))}
        {chat.busy && (
          <Stack direction="row" spacing={1} alignItems="center"><CircularProgress size={18} /><Typography sx={{ fontSize: 15, color: 'text.secondary' }}>Thinking...</Typography></Stack>
        )}
        <div ref={end} />
      </Box>
      <Divider />
      <Stack direction="row" spacing={1} alignItems="flex-end" sx={{ p: 1.5, pb: 'calc(12px + env(safe-area-inset-bottom, 0px))' }}>
        <TextField
          fullWidth multiline maxRows={5} autoFocus value={text} onChange={(e) => setText(e.target.value)}
          placeholder={chat.canFill ? 'Ask AI to fill this…' : 'Ask the Marketing AI…'}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); go(); } }}
          inputProps={{ maxLength: 1000, 'aria-label': 'Message to the AI', style: { fontSize: 17 } }}
        />
        <IconButton color="secondary" onClick={go} disabled={chat.busy || text.trim().length < 2} aria-label="Send" sx={{ width: 48, height: 48 }}>
          <SendRoundedIcon />
        </IconButton>
      </Stack>
    </Drawer>
  );
}
