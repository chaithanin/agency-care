import { useEffect, useMemo, useState } from 'react';
import {
  Box, Alert, Button, Stack, Typography, IconButton, Collapse, Paper, Chip, Tooltip,
} from '@mui/material';
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActive';
import CloseIcon from '@mui/icons-material/Close';
import CheckIcon from '@mui/icons-material/Check';
import DoneAllIcon from '@mui/icons-material/DoneAll';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { useLocation, useNavigate } from 'react-router-dom';
import { api, hasCredentials } from '../api/client';
import { isSessionOver, onSessionOver } from '../api/sessionState';
import { pushSupported, isPushEnabled, enablePush, serverPushReady } from '../push';
import { useAuth } from '../auth/AuthContext';
import { openBriefForToday, rememberBriefReturn, isBriefReturn, forgetBriefReturn } from '../utils/dailyBrief';
import DailyBriefDialog from './DailyBriefDialog';

interface Notif { id: string; title: string; body: string; type: string; read: boolean; link?: string; createdAt: string }

const TWO_DAYS = 2 * 24 * 60 * 60 * 1000;
const MAX_COLLAPSED = 3;

type Severity = 'error' | 'warning' | 'info';
const SEV_COLOR: Record<Severity, string> = { error: '#DC2626', warning: '#D97706', info: '#2563EB' };
const SEV_LABEL: Record<Severity, string> = { error: 'Urgent', warning: 'Needs attention', info: 'Information' };

/** อีโมจินำหน้าหัวข้อ = ระดับความเร่งด่วน — ดึงออกมาแสดงเป็นแถบสีแทนการปนอยู่ในข้อความ */
function splitTitle(raw: string): { emoji: string; text: string; severity: Severity } {
  // ต้องกิน variation selector (U+FE0F) / ZWJ / skin tone ด้วย ไม่งั้นเหลือขยะค้างหน้าข้อความ
  const m = raw.match(/^(?:[\p{Extended_Pictographic}\p{Emoji_Modifier}️‍⃣]+)\s*/u);
  const emoji = (m?.[0] ?? '').trim();
  const text = raw.slice(m?.[0].length ?? 0).trim() || raw;
  const lower = raw.toLowerCase();
  const severity: Severity =
    /🔴|🚨|❗|overdue|sla|urgent|late/.test(lower) ? 'error'
      : /📢|announce|news|promotion/.test(lower) ? 'info'
        : 'warning';
  return { emoji, text, severity };
}

interface Group { key: string; emoji: string; text: string; severity: Severity; items: Notif[] }

export default function PushBanner() {
  const navigate = useNavigate();
  const location = useLocation();
  // This history entry, as the brief remembers it - see utils/dailyBrief.ts rememberBriefReturn.
  const here = { key: location.key, path: `${location.pathname}${location.search}` };
  const [items, setItems] = useState<Notif[]>([]);
  // Separates "not fetched yet" from "fetched, nothing waiting". The brief needs the
  // difference, because somebody with nothing waiting may still need to link LINE.
  const [loaded, setLoaded] = useState(false);
  const [pushOn, setPushOn] = useState(true); // assume on until checked (hide prompt)
  const [promptDismissed, setPromptDismissed] = useState(() => localStorage.getItem('pushPromptDismissed') === '1');
  const [pushReady, setPushReady] = useState(false);
  const [msg, setMsg] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  /**
   * First visit of the business day: the same list, once, as a popup (2026-10-10).
   *
   * It lives here rather than in its own component so there is ONE request and ONE idea of what is
   * unread — a second fetch could show a popup that disagreed with the banner under it.
   * `briefDecided` makes the decision happen once per mount: the poller refreshes `items` every 60
   * seconds, and without it a notification arriving mid-afternoon would reopen the popup.
   */
  const [briefOpen, setBriefOpen] = useState(false);
  const [briefDecided, setBriefDecided] = useState(false);
  const { user } = useAuth();

  const load = async () => {
    // Once the session is over, or with no token to send, this can only ever be refused — so do
    // not ask (2026-10-08; the credential half 2026-10-31). See client.ts hasCredentials.
    if (isSessionOver() || !hasCredentials()) return;
    try {
      const { data } = await api.get<Notif[]>('/notifications/my?limit=50');
      const now = Date.now();
      // unacknowledged (unread) + within the last 2 days = shown at entrance
      setItems((data ?? []).filter(n => !n.read && now - new Date(n.createdAt).getTime() < TWO_DAYS));
      setLoaded(true);
    } catch { /* ignore */ }
  };

  useEffect(() => {
    load();
    if (pushSupported()) isPushEnabled().then(v => setPushOn(v));
    else setPushOn(true); // unsupported → don't nag
    serverPushReady().then(setPushReady);
    const t = setInterval(load, 60000);
    // The other half of the pair in the logs: this poller 401'd in lockstep with the bell's,
    // because both were only ever stopped by a navigation that a guard could hold (2026-10-08).
    const unsubSession = onSessionOver(() => clearInterval(t));
    return () => { unsubSession(); clearInterval(t); };
  }, []);

  // รวมแจ้งเตือนหัวข้อเดียวกันเป็นบรรทัดเดียว — ไม่งั้น "Reports over SLA" โผล่ซ้ำ 4 บรรทัด
  const groups = useMemo<Group[]>(() => {
    const map = new Map<string, Group>();
    for (const n of items) {
      const { emoji, text, severity } = splitTitle(n.title);
      const g = map.get(text);
      if (g) g.items.push(n);
      else map.set(text, { key: text, emoji, text, severity, items: [n] });
    }
    // เร่งด่วนก่อน แล้วเรียงตามจำนวน
    const rank = { error: 0, warning: 1, info: 2 };
    return [...map.values()].sort((a, b) => rank[a.severity] - rank[b.severity] || b.items.length - a.items.length);
  }, [items]);

  /**
   * Nobody is told they are missing their notifications (2026-10-13).
   *
   * Eight staff were found holding no LINE id at all, so every LINE message the system sends goes
   * nowhere for them and nothing on screen ever said so. `/line-connection` has existed all along
   * and links in one tap; what was missing was anybody being told to go there.
   *
   * Only shown when the person HAS an employee record - an account with none has nothing to link -
   * and only while the id is empty, so it stops the moment they link.
   */
  const needsLineLink = !!user?.employee?.id && !user.employee.lineUserId;

  const briefGroups = useMemo<Group[]>(() => {
    if (!needsLineLink) return groups;
    const prompt: Group = {
      key: '__line_link__',
      emoji: '🔗',
      text: 'Connect LINE to get your notifications',
      severity: 'warning',
      items: [{
        id: '__line_link__',
        title: '',
        body: 'Your account is not linked yet, so reminders and alerts are not reaching you on LINE. Tap to connect.',
        type: 'reminder',
        read: false,
        link: '/line-connection',
        createdAt: new Date().toISOString(),
      }],
    };
    // First, because it is the reason the rest of the list may not have reached them.
    return [prompt, ...groups];
  }, [groups, needsLineLink]);

  /**
   * Decide once the first list has arrived. `items.length` being 0 is a real answer only AFTER a
   * load, so this waits for the fetch to have produced something rather than deciding on the empty
   * initial state — otherwise the brief would be suppressed for the whole day on every first paint.
   */
  useEffect(() => {
    if (briefDecided || !user?.id || !loaded) return;
    // Something to show = unread notifications, OR an unlinked LINE account. Previously this
    // required unread items, so the people most in need of the prompt - the ones whose
    // notifications are going nowhere - were the least likely to be shown it.
    const hasSomething = items.length > 0 || needsLineLink;
    setBriefDecided(true);
    if (openBriefForToday(user.id, hasSomething)) setBriefOpen(true);
  }, [items, user?.id, briefDecided, loaded, needsLineLink]);

  /**
   * Back from something opened in the brief brings the brief back (owner, 2026-12-06). Watches the
   * history entry rather than deciding once, and waits for the list so it never opens empty. The
   * once-a-day rule above is not involved: this only re-shows a brief the person already had open.
   */
  useEffect(() => {
    if (!loaded || !isBriefReturn(here)) return;
    if (items.length > 0 || needsLineLink) setBriefOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key, loaded]);

  const ack = async (id: string) => {
    await api.patch(`/notifications/my/${id}/read`).catch(() => {});
    setItems(prev => prev.filter(n => n.id !== id));
  };
  const ackGroup = async (g: Group) => {
    const ids = g.items.map(n => n.id);
    setItems(prev => prev.filter(n => !ids.includes(n.id)));
    await Promise.all(ids.map(id => api.patch(`/notifications/my/${id}/read`).catch(() => {})));
  };
  const ackAll = async () => {
    await api.patch('/notifications/my/read-all').catch(() => {});
    setItems([]);
  };

  const turnOn = async () => {
    const r = await enablePush();
    if (r.ok) { setPushOn(true); setMsg('Mobile notifications enabled ✓'); }
    else setMsg(r.reason ?? 'Failed to enable');
  };

  const dismissPrompt = () => { setPromptDismissed(true); localStorage.setItem('pushPromptDismissed', '1'); };

  // `pushReady` as well as `pushSupported`: the server needs a VAPID key to send anything, and
  // without one this prompt invited everybody to enable a feature that could not work. See push.ts.
  const showPrompt = pushSupported() && pushReady && !pushOn && !promptDismissed;

  // The brief is rendered even when the banner itself has nothing left to show, so clearing the
  // last item from the banner underneath cannot yank the dialog off the screen mid-read.
  const brief = (
    <DailyBriefDialog
      open={briefOpen}
      // Counts what the dialog actually lists. Without the prompt included, somebody with no
      // notifications but an unlinked account would be told "0 items waiting" above a row
      // telling them to do something.
      total={items.length + (needsLineLink ? 1 : 0)}
      // The LINE prompt rides in the brief only. The banner below stays a list of real
      // notifications, so nothing that is not a notification can be acknowledged or cleared there.
      groups={briefGroups}
      // Closing it on purpose ends the trip: Back after "Got it" just goes back.
      onClose={() => { forgetBriefReturn(); setBriefOpen(false); }}
      onOpenItem={(link) => { rememberBriefReturn(here); setBriefOpen(false); navigate(link); }}
    />
  );

  if (!items.length && !showPrompt && !msg) return brief;

  const shown = expanded ? groups : groups.slice(0, MAX_COLLAPSED);
  const hiddenCount = groups.slice(MAX_COLLAPSED).reduce((s, g) => s + g.items.length, 0);

  return (
    <Box sx={{ mb: 2 }}>
      {brief}
      {/* enable-push prompt */}
      <Collapse in={showPrompt}>
        <Alert
          severity="info"
          icon={<NotificationsActiveIcon />}
          action={
            <Stack direction="row" spacing={1}>
              <Button color="inherit" size="small" variant="outlined" onClick={turnOn}>Enable Mobile Notifications</Button>
              <Tooltip title="Dismiss"><IconButton size="small" aria-label="Dismiss mobile notifications prompt" onClick={dismissPrompt}><CloseIcon fontSize="small" /></IconButton></Tooltip>
            </Stack>
          }
          sx={{ mb: items.length ? 1 : 0 }}
        >
          Enable notifications on your phone/this device to receive new tasks in real time (vibration + sound)
        </Alert>
      </Collapse>

      {msg && <Alert severity="success" sx={{ mb: items.length ? 1 : 0 }} onClose={() => setMsg('')}>{msg}</Alert>}

      {/* unacknowledged notifications (stay until acknowledged, up to 2 days) */}
      {items.length > 0 && (
        <Paper
          variant="outlined"
          sx={{
            borderRadius: 2, overflow: 'hidden',
            borderColor: 'warning.light',
            bgcolor: (t) => t.palette.mode === 'dark' ? 'rgba(217,119,6,0.10)' : 'rgba(255,251,235,0.9)',
          }}
        >
          {/* หัวเรื่อง */}
          <Stack direction="row" alignItems="center" spacing={1.25}
            sx={{ px: 2, py: 1.25, borderBottom: '1px solid', borderColor: 'divider' }}>
            <NotificationsActiveIcon sx={{ fontSize: 20, color: 'warning.main' }} />
            <Typography variant="subtitle2" fontWeight={800} sx={{ flex: 1 }}>
              {items.length} need{items.length === 1 ? 's' : ''} your attention
            </Typography>
            <Button size="small" startIcon={<DoneAllIcon />} onClick={ackAll}
              sx={{ textTransform: 'none', fontWeight: 700 }}>
              Acknowledge all
            </Button>
          </Stack>

          {/* รายการที่รวมหัวข้อเดียวกันแล้ว */}
          <Stack divider={<Box sx={{ borderBottom: '1px solid', borderColor: 'divider' }} />}>
            {shown.map((g) => {
              const many = g.items.length > 1;
              const isOpen = openGroup === g.key;
              const single = g.items[0];
              return (
                <Box key={g.key}>
                  <Stack direction="row" alignItems="center" spacing={1.25}
                    sx={{
                      px: 2, py: 1.1, position: 'relative',
                      '&:hover': { bgcolor: 'action.hover' },
                      cursor: many || single.link ? 'pointer' : 'default',
                    }}
                    onClick={() => {
                      if (many) setOpenGroup(isOpen ? null : g.key);
                      else if (single.link) navigate(single.link);
                    }}
                  >
                    {/* แถบสีบอกความเร่งด่วน */}
                    <Box role="img" aria-label={SEV_LABEL[g.severity]} title={SEV_LABEL[g.severity]} sx={{
                      position: 'absolute', left: 0, top: 6, bottom: 6, width: 3,
                      borderRadius: 3, bgcolor: SEV_COLOR[g.severity],
                    }} />
                    {g.emoji && <Box component="span" sx={{ fontSize: 15, lineHeight: 1 }}>{g.emoji}</Box>}

                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Stack direction="row" alignItems="center" spacing={0.75}>
                        <Typography variant="body2" fontWeight={700} noWrap>{g.text}</Typography>
                        {many && (
                          <Chip size="small" label={g.items.length}
                            sx={{ height: 18, fontSize: 11, fontWeight: 700,
                              bgcolor: SEV_COLOR[g.severity], color: '#fff' }} />
                        )}
                      </Stack>
                      <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                        {many ? g.items.map(n => n.body).join(' · ') : single.body}
                      </Typography>
                    </Box>

                    {many && (
                      <ExpandMoreIcon sx={{
                        fontSize: 18, color: 'text.disabled',
                        transform: isOpen ? 'rotate(180deg)' : 'none', transition: 'transform .15s',
                      }} />
                    )}
                    <Tooltip title={many ? `Acknowledge all ${g.items.length}` : 'Acknowledge'}>
                      <IconButton size="small"
                        aria-label={many ? `Acknowledge all ${g.items.length}` : 'Acknowledge'}
                        onClick={(e) => { e.stopPropagation(); if (many) ackGroup(g); else ack(single.id); }}
                        sx={{ color: 'text.secondary', '&:hover': { color: 'success.main' } }}>
                        <CheckIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </Stack>

                  {/* กางดูทีละรายการ */}
                  <Collapse in={many && isOpen}>
                    <Stack sx={{ bgcolor: 'action.hover', pl: 4.5, pr: 1.5, py: 0.5 }}>
                      {g.items.map((n) => (
                        <Stack key={n.id} direction="row" alignItems="center" spacing={1} sx={{ py: 0.4 }}>
                          <Typography variant="caption" sx={{ flex: 1, minWidth: 0, cursor: n.link ? 'pointer' : 'default' }}
                            noWrap onClick={() => n.link && navigate(n.link)}>
                            {n.body}
                          </Typography>
                          <Tooltip title="Acknowledge">
                            <IconButton size="small" aria-label="Acknowledge" onClick={() => ack(n.id)}
                              sx={{ color: 'text.disabled', '&:hover': { color: 'success.main' } }}>
                              <CheckIcon sx={{ fontSize: 15 }} />
                            </IconButton>
                          </Tooltip>
                        </Stack>
                      ))}
                    </Stack>
                  </Collapse>
                </Box>
              );
            })}
          </Stack>

          {groups.length > MAX_COLLAPSED && (
            <Box sx={{ textAlign: 'center', borderTop: '1px solid', borderColor: 'divider' }}>
              <Button size="small" onClick={() => setExpanded(v => !v)}
                sx={{ textTransform: 'none', fontWeight: 700, py: 0.6 }}>
                {expanded ? 'Show less' : `Show ${hiddenCount} more`}
              </Button>
            </Box>
          )}
        </Paper>
      )}
    </Box>
  );
}
