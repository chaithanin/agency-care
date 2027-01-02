import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Badge, Box, Button, Chip, IconButton, List, ListItemButton, ListItemText, Menu, MenuItem, Popover, Stack, Tooltip, Typography,
  useMediaQuery, useTheme,
} from '@mui/material';
import AlternateEmailRoundedIcon from '@mui/icons-material/AlternateEmailRounded';
import MarkEmailReadRoundedIcon from '@mui/icons-material/MarkEmailReadRounded';
import EventRoundedIcon from '@mui/icons-material/EventRounded';
import ArrowDropDownRoundedIcon from '@mui/icons-material/ArrowDropDownRounded';
import { api, errMsg } from '../api/client';
import { usePageState } from '../hooks/usePageState';
import { formatDate } from '../utils/format';
import { businessToday } from '../utils/today';
import {
  KIND, KINDS, WHEN, WHENS, emptyText, isKindChoice, isNarrowed, isWhen, redCounts, rowDayTag, shownRows, whenCaption,
  type KindChoice, type ToMeAnswer, type ToMeItem, type ToMeWhen,
} from '../utils/toMe';
import SearchField from './SearchField';
import StaffName from './StaffName';
import LoadError from './LoadError';
import { ListSkeleton } from './Skeletons';
import { oneLessToMe, setToMeCount, useToMeCount } from './toMeCount';

/**
 * To me (owner, 2027-01-02): where other people mention you, tag you, ask you for something, wait for
 * your approval, or answer under what you wrote — red until it is dealt with. The same list opens
 * from the bell's To me tab and from the To me button beside Activities. The rules are in
 * api/src/to-me/to-me.rules.ts; the kind, the days and the search are decided in utils/toMe.ts.
 */

/** "5m ago", "3h ago", then the day. */
export function whenText(iso: string, now = new Date()): string {
  const diff = Math.round((now.getTime() - new Date(iso).getTime()) / 60000);
  if (diff < 1) return 'just now';
  if (diff < 60) return `${diff}m ago`;
  if (diff < 1440) return `${Math.round(diff / 60)}h ago`;
  return formatDate(iso, { day: 'numeric', month: 'short' });
}

/**
 * The list itself: what waits for you first, then the notes. `onGo` closes whatever holds it.
 *
 * Above the kind chips, one row that fits a phone: a search box and the date choice (owner,
 * 2027-01-02: "search filter for today tomorrow this week this month"). The kind, the date and the
 * search stay with the page for Back and Forward (hooks/usePageState); the chips' red counts follow
 * the date and the search.
 */
export function ToMeList({ onGo }: { onGo?: () => void }) {
  const navigate = useNavigate();
  const [answer, setAnswer] = useState<ToMeAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [kindKept, setKind] = usePageState<string>('toMe.kind', 'all');
  const [whenKept, setWhen] = usePageState<string>('toMe.when', 'any');
  const [q, setQ] = usePageState('toMe.q', '');
  const kind: KindChoice = isKindChoice(kindKept) ? kindKept : 'all';
  const when: ToMeWhen = isWhen(whenKept) ? whenKept : 'any';
  const [dayMenu, setDayMenu] = useState<HTMLElement | null>(null);
  // a phone's box is narrow: fewer words, so the hint is not cut in the middle of one
  const theme = useTheme();
  const roomy = useMediaQuery(theme.breakpoints.up('sm'));

  const load = useCallback(() => {
    setError(null);
    api.get<ToMeAnswer>('/to-me')
      .then((r) => { setAnswer(r.data); setToMeCount({ toMe: r.data.count, waiting: r.data.waitingCount }); })
      .catch((e) => setError(errMsg(e)));
  }, []);
  useEffect(() => { load(); }, [load]);

  // the day is read when the list comes in, so a list left open past midnight moves with its next load
  const now = useMemo(() => new Date(), [answer]); // eslint-disable-line react-hooks/exhaustive-deps
  const today = businessToday(now);
  const all = useMemo(() => [...(answer?.waiting ?? []), ...(answer?.notes ?? [])], [answer]);
  const reds = useMemo(() => redCounts(all, { when, q }, now), [all, when, q, now]);
  const choice = { kind, when, q };
  const shown = (rows: ToMeItem[]) => shownRows(rows, choice, now);
  const narrowed = isNarrowed(choice);
  const clear = () => { setWhen('any'); setQ(''); };

  const open = async (it: ToMeItem) => {
    // a note is dealt with once it is opened; a waiting item only when it is decided
    if (it.noticeId && it.pending) {
      await api.patch(`/notifications/my/${it.noticeId}/read`).catch(() => {});
      setAnswer((a) => a && { ...a, notes: a.notes.map((n) => (n.id === it.id ? { ...n, pending: false } : n)) });
      oneLessToMe();
    }
    onGo?.();
    if (it.link) navigate(it.link);
  };

  if (error) return <Box sx={{ px: 1.5 }}><LoadError compact what="To me" error={error} onRetry={load} /></Box>;
  if (!answer) return <ListSkeleton rows={3} />;

  const waiting = shown(answer.waiting);
  const notes = shown(answer.notes);

  return (
    <Box>
      {/* search + the date choice: one row, so it fits a phone above the chips */}
      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ px: 1.5, pt: 1 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <SearchField value={q} onChange={setQ} placeholder={roomy ? 'Search title, project, person' : 'Search title, person'} width="100%" />
        </Box>
        <Button size="small" aria-haspopup="menu" aria-label={`Day: ${WHEN[when].label}`}
          variant={when === 'any' ? 'outlined' : 'contained'} onClick={(e) => setDayMenu(e.currentTarget)}
          startIcon={<EventRoundedIcon fontSize="small" />} endIcon={<ArrowDropDownRoundedIcon />}
          sx={{ flexShrink: 0, minHeight: 40, whiteSpace: 'nowrap', textTransform: 'none', fontWeight: 700, px: 1, '& .MuiButton-startIcon': { mr: 0.5 }, '& .MuiButton-endIcon': { ml: 0 } }}>
          {WHEN[when].label}
        </Button>
        <Menu anchorEl={dayMenu} open={!!dayMenu} onClose={() => setDayMenu(null)}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
          {WHENS.map((w) => (
            <MenuItem key={w.key} selected={w.key === when} dense onClick={() => { setWhen(w.key); setDayMenu(null); }}>
              <ListItemText primary={w.label} secondary={whenCaption(w.key, now)} />
            </MenuItem>
          ))}
        </Menu>
      </Stack>
      {narrowed && (
        <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 2, pt: 0.5 }}>
          <Typography variant="caption" color="text.secondary" sx={{ flex: 1, minWidth: 0 }}>
            Showing {waiting.length + notes.length} of {all.length}{when !== 'any' && ` · ${whenCaption(when, now)}`}
          </Typography>
          <Button size="small" onClick={clear} sx={{ flexShrink: 0, minWidth: 0, textTransform: 'none' }}>Clear</Button>
        </Stack>
      )}
      <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap" sx={{ px: 1.5, py: 1 }}>
        {[{ key: 'all' as const, many: 'All' }, ...KINDS].map((k) => {
          const n = reds[k.key];
          return (
            <Chip key={k.key} size="small" clickable
              color={kind === k.key ? 'primary' : 'default'} variant={kind === k.key ? 'filled' : 'outlined'}
              onClick={() => setKind(k.key)}
              label={<>{k.many}{n > 0 && <Box component="span" sx={{ ml: 0.5, px: 0.6, borderRadius: 1, bgcolor: 'error.main', color: 'error.contrastText', fontWeight: 800 }}>{n}</Box>}</>} />
          );
        })}
      </Stack>

      {waiting.length === 0 && notes.length === 0 ? (
        <Box sx={{ p: 4, textAlign: 'center', color: 'text.secondary' }}>
          <MarkEmailReadRoundedIcon sx={{ fontSize: 40, opacity: 0.35 }} />
          <Typography variant="body2" sx={{ mt: 1 }}>{emptyText(choice)}</Typography>
          {narrowed && <Button size="small" onClick={clear} sx={{ mt: 1 }}>Clear the search and day</Button>}
        </Box>
      ) : (
        <List dense disablePadding sx={{ maxHeight: '60vh', overflowY: 'auto' }}>
          {waiting.length > 0 && <Heading text="Waiting for you" sub="Red until it is decided or answered" />}
          {waiting.map((it) => <Row key={it.id} it={it} today={today} onOpen={open} />)}
          {notes.length > 0 && <Heading text="Mentions, tags and replies" sub="Red until you open it" />}
          {notes.map((it) => <Row key={it.id} it={it} today={today} onOpen={open} />)}
        </List>
      )}
    </Box>
  );
}

function Heading({ text, sub }: { text: string; sub: string }) {
  return (
    <Box sx={{ px: 2, pt: 1.25, pb: 0.5, bgcolor: 'background.paper', position: 'sticky', top: 0, zIndex: 1 }}>
      <Typography variant="overline" sx={{ fontWeight: 800, lineHeight: 1.4 }}>{text}</Typography>
      <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>{sub}</Typography>
    </Box>
  );
}

function Row({ it, today, onOpen }: { it: ToMeItem; today: string; onOpen: (it: ToMeItem) => void }) {
  const k = KIND[it.kind];
  // the work's own day on the right (a publish day, a due date), red when it has gone by
  const day = rowDayTag(it, today);
  return (
    <ListItemButton onClick={() => onOpen(it)}
      sx={{ px: 2, alignItems: 'flex-start', bgcolor: it.pending ? 'rgba(211, 47, 47, 0.06)' : 'transparent' }}>
      <Box sx={{ width: 10, display: 'flex', justifyContent: 'center', pt: 0.9, mr: 1 }}>
        {it.pending && <Box role="img" aria-label="Waiting" title="Not dealt with yet" sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: 'error.main' }} />}
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" spacing={0.75} useFlexGap alignItems="center" sx={{ mb: 0.25 }}>
          <Chip size="small" color={k.color} label={k.label} sx={{ height: 18, fontSize: 10, fontWeight: 700, flexShrink: 0 }} />
          <Typography variant="caption" color="text.secondary" noWrap sx={{ minWidth: 0 }}>
            {it.from} · {whenText(it.at)}
          </Typography>
          {day && (
            <Typography variant="caption" noWrap title={day.late ? 'Its day has gone by' : 'The day this work is for'}
              sx={{ ml: 'auto', flexShrink: 0, color: day.late ? 'error.main' : 'text.secondary', fontWeight: day.late ? 800 : 600 }}>
              {day.text}
            </Typography>
          )}
        </Stack>
        {it.who && <StaffName name={it.who.name} userId={it.who.userId} employeeId={it.who.employeeId} size={22} bold />}
        <Typography sx={{ fontWeight: it.pending ? 700 : 500, fontSize: 14, mt: 0.25 }}>{it.title}</Typography>
        {it.body && <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{it.body}</Typography>}
      </Box>
    </ListItemButton>
  );
}

/**
 * The To me button. `inBar` is the page bar's, beside the page's Activities button (labelled, icon
 * only on a phone); without it, the top bar's, labelled where there is room — both like Activities.
 * For everybody, not only the roles that see Activities.
 */
export function ToMeButton({ inBar = false }: { inBar?: boolean }) {
  const theme = useTheme();
  const labelled = useMediaQuery(theme.breakpoints.up(inBar ? 'sm' : 'lg'));
  const count = useToMeCount();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const tip = count > 0 ? `To me: ${count} waiting for you` : 'To me - for approval, requests, mentions, tags and replies';
  const icon = (
    <Badge badgeContent={count > 0 ? count : undefined} color="error" max={99}>
      <AlternateEmailRoundedIcon fontSize="small" />
    </Badge>
  );
  const aria = count > 0 ? `To me, ${count} waiting` : 'To me';

  return (
    <>
      <Tooltip title={tip}>
        {labelled ? (
          <Button aria-label={aria} onClick={(e) => setAnchor(e.currentTarget)} startIcon={icon}
            variant={inBar ? 'outlined' : 'text'} size={inBar ? 'small' : 'medium'}
            color={count > 0 ? 'error' : inBar ? 'primary' : 'inherit'}
            sx={inBar
              ? { whiteSpace: 'nowrap', flexShrink: 0, '& .MuiBadge-badge': { right: -2 } }
              : { color: count > 0 ? 'error.main' : 'text.secondary', border: '1px solid', borderColor: count > 0 ? 'error.main' : 'divider', borderRadius: 2.5, px: 1.25, textTransform: 'none', fontWeight: 700 }}>
            To me
          </Button>
        ) : (
          <IconButton aria-label={aria} onClick={(e) => setAnchor(e.currentTarget)}
            sx={{ color: count > 0 ? 'error.main' : 'text.secondary', border: '1px solid', borderColor: count > 0 ? 'error.main' : 'divider', borderRadius: inBar ? 2 : 2.5, px: 1, flexShrink: 0 }}>
            {icon}
          </IconButton>
        )}
      </Tooltip>
      <Popover open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        PaperProps={{ sx: { width: 400, maxWidth: '94vw', borderRadius: 3, mt: 0.5 } }}>
        <Stack direction="row" alignItems="center" sx={{ px: 2, pt: 1.25 }}>
          <Typography variant="subtitle2" fontWeight={800}>
            To me{count > 0 && <Chip size="small" color="error" label={count} sx={{ ml: 1, height: 18 }} />}
          </Typography>
        </Stack>
        <ToMeList onGo={() => setAnchor(null)} />
      </Popover>
    </>
  );
}
