import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, Chip, Paper, Stack, Tooltip, Typography } from '@mui/material';
import SupportAgentRoundedIcon from '@mui/icons-material/SupportAgentRounded';
import VolumeUpRoundedIcon from '@mui/icons-material/VolumeUpRounded';
import VolumeOffRoundedIcon from '@mui/icons-material/VolumeOffRounded';
import { errMsg } from '../api/client';
import { fetchPendingInquiries, takeInquiry, type PendingInquiry } from '../api/salesSupport';
import { useRealtime } from '../realtime/realtime';
import { ringLikeAPhone, soundIsOn, turnOnSound, unlockSoundOnTap, vibrateLikeAPhone } from '../utils/ringTone';
import { nextRing, readSoundChoice, soundControl, waitingText, writeSoundChoice, type SoundChoice } from '../utils/salesSupportRing';
import { toast } from './toast';

/** How often the list is asked for. Realtime and a return to the tab ask sooner. */
const POLL_MS = 15_000;
/** Two rings of the telephone (6 seconds) for every new inquiry and every reminder round. */
const RING_CYCLES = 2;
/** Cards on the screen at once; the rest are counted. */
const MAX_CARDS = 3;

const BAHT = (n: number) => `฿${n.toLocaleString('en-US')}`;

/**
 * An agency asked for sales support in Booking (owner, 2026-12-28): the banner of the inquiries waiting on
 * the person, the ring when one arrives, and Take inquiry. The server sends the inquiry to the agency's
 * seller and their manager, and reminds both every five minutes until ANYBODY takes it; here every
 * reminder round sounds the ring again, and the card goes when it is taken - by this person or by anybody
 * else, because the next answer no longer lists it.
 *
 * Mounted once in Layout, for staff only (the route is refused for an agency account; the first refusal
 * turns the whole thing off). Never throws without an AudioContext: the card still shows, silent.
 * It rings in the tone this device chose on the Notifications page, and never while the server says
 * `quiet` (outside the person's ringing hours, 2027-01-02).
 * The notification switches on the Notification Center page decide whether anything is listed at all.
 */
export default function SalesSupportRing() {
  const navigate = useNavigate();
  const [items, setItems] = useState<PendingInquiry[]>([]);
  const [choice, setChoice] = useState<SoundChoice>(() => readSoundChoice(typeof localStorage === 'undefined' ? null : localStorage));
  const [allowed, setAllowed] = useState(() => soundIsOn());
  const [busy, setBusy] = useState<string | null>(null);
  const rung = useRef<Map<string, number>>(new Map());
  const stopRing = useRef<() => void>(() => {});
  const off = useRef(false); // this account cannot use the feature: stop asking
  const choiceRef = useRef(choice);
  choiceRef.current = choice;

  useEffect(() => unlockSoundOnTap(), []);
  // the browser lets the page make sound only after a tap: keep the control honest about it
  useEffect(() => {
    const t = setInterval(() => setAllowed(soundIsOn()), 1500);
    return () => clearInterval(t);
  }, []);

  const ring = useCallback(() => {
    stopRing.current();
    if (choiceRef.current === 'muted') { stopRing.current = () => {}; return; }
    const stopSound = ringLikeAPhone(RING_CYCLES);
    const stopShake = vibrateLikeAPhone(RING_CYCLES);
    stopRing.current = () => { stopSound(); stopShake(); };
  }, []);

  const load = useCallback(async () => {
    if (off.current) return;
    try {
      const res = await fetchPendingInquiries();
      const list = Array.isArray(res?.items) ? res.items : [];
      const now = nextRing(rung.current, list);
      rung.current = now.rung;
      setItems(list);
      // outside the person's ringing hours (09:00-18:00 on their working days) the banner shows, silent;
      // the next reminder round inside them rings again
      if (now.ring.length && !res?.quiet) ring();
      if (!list.length) { stopRing.current(); stopRing.current = () => {}; }
    } catch (e) {
      // not allowed (an agency account) or signed out: nothing to show and nothing to keep asking.
      // Any other failure is silent: the next poll tries again.
      const status = (e as { response?: { status?: number } })?.response?.status;
      if (status === 403 || status === 404) off.current = true;
    }
  }, [ring]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, POLL_MS);
    const awake = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', awake);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', awake); stopRing.current(); };
  }, [load]);
  // a request was made, taken or changed: ask now rather than in up to 15 seconds
  useRealtime(['sales-support'], () => { void load(); });

  const take = async (it: PendingInquiry) => {
    if (busy) return;
    setBusy(it.requestId);
    try {
      const res = await takeInquiry(it.requestId);
      setItems((list) => list.filter((x) => x.requestId !== it.requestId));
      rung.current.delete(it.requestId);
      stopRing.current(); stopRing.current = () => {};
      toast.success(res.alreadyTaken && res.takenBy !== 'you' ? `${res.takenBy} already took this inquiry` : 'Inquiry taken - the reminders have stopped');
      void load();
    } catch (e) {
      toast.error(errMsg(e));
    } finally { setBusy(null); }
  };

  const toggleSound = async () => {
    const control = soundControl(choice, allowed);
    if (control.label === 'Mute') {
      writeSoundChoice(localStorage, 'muted'); setChoice('muted'); stopRing.current();
    } else {
      writeSoundChoice(localStorage, 'on'); setChoice('on');
      const ok = await turnOnSound();
      setAllowed(ok);
      if (ok) { choiceRef.current = 'on'; ring(); } // a test ring, so they hear what it will sound like
    }
  };

  if (!items.length) return null;
  const control = soundControl(choice, allowed);
  const shown = items.slice(0, MAX_CARDS);

  return (
    <Box
      role="region"
      aria-label="Sales support inquiries waiting"
      sx={{ position: 'fixed', top: { xs: 64, md: 72 }, right: 16, left: { xs: 16, sm: 'auto' }, width: { sm: 400 }, zIndex: (th) => th.zIndex.snackbar + 2, display: 'flex', flexDirection: 'column', gap: 1 }}
    >
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ px: 0.5 }}>
        <Typography variant="caption" sx={{ fontWeight: 700, color: 'error.main' }} aria-live="polite">
          {items.length === 1 ? '1 sales support inquiry waiting' : `${items.length} sales support inquiries waiting`}
        </Typography>
        <Tooltip title={control.label === 'Enable sound' ? 'Your browser needs one tap before it lets this page ring' : control.label === 'Mute' ? 'Stop the ring on this device' : 'Ring again on this device'}>
          <Button
            size="small" onClick={() => void toggleSound()}
            startIcon={control.rings ? <VolumeUpRoundedIcon /> : <VolumeOffRoundedIcon />}
            color={control.label === 'Enable sound' ? 'error' : 'inherit'} variant={control.label === 'Enable sound' ? 'contained' : 'text'}
            sx={{ minHeight: 32 }}
          >
            {control.label}
          </Button>
        </Tooltip>
      </Stack>

      {shown.map((it) => (
        <Paper
          key={it.requestId}
          elevation={10}
          sx={{
            p: 1.5, borderRadius: 2, borderLeft: '5px solid', borderColor: it.topic === 'ready_to_buy' ? 'error.main' : 'warning.main', bgcolor: 'background.paper',
            animation: 'sales-support-shake 3s ease-in-out infinite',
            '@keyframes sales-support-shake': {
              '0%, 30%, 100%': { transform: 'rotate(0)' },
              '3%, 9%, 15%, 21%': { transform: 'rotate(-0.8deg)' },
              '6%, 12%, 18%, 24%': { transform: 'rotate(0.8deg)' },
            },
            '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
          }}
        >
          <Stack direction="row" spacing={1} alignItems="flex-start">
            <SupportAgentRoundedIcon color={it.topic === 'ready_to_buy' ? 'error' : 'warning'} sx={{ mt: 0.25 }} />
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Stack direction="row" spacing={0.75} alignItems="center" useFlexGap flexWrap="wrap">
                <Typography variant="subtitle2" sx={{ fontWeight: 700 }} noWrap>{it.agencyName}</Typography>
                <Chip size="small" label={it.topicLabel} color={it.topic === 'ready_to_buy' ? 'error' : 'warning'} />
              </Stack>
              <Typography variant="body2" sx={{ mt: 0.25 }}>
                {[it.project, it.room && `Room ${it.room}`, it.quota && `Quota ${it.quota}`].filter(Boolean).join(' · ') || it.unit}
                {it.price ? ` · ${BAHT(it.price)}` : ''}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {it.requestedDiscount ? `Wants ${BAHT(it.requestedDiscount)} off` : 'Discount not stated'}
                {it.customerName ? ` · Customer: ${it.customerName}` : ''}
              </Typography>
              {it.message && (
                <Typography variant="body2" color="text.secondary" sx={{ fontStyle: 'italic', mt: 0.25, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                  “{it.message}”
                </Typography>
              )}
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                {it.askedBy ? `Asked by ${it.askedBy} · ` : ''}{waitingText(it.waitingMinutes)} · reminds every 5 minutes until taken
              </Typography>
              <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                <Button size="small" variant="contained" color="error" disabled={busy === it.requestId} onClick={() => void take(it)}>
                  Take inquiry
                </Button>
                <Button size="small" onClick={() => navigate(it.link)}>Open</Button>
              </Stack>
            </Box>
          </Stack>
        </Paper>
      ))}
      {items.length > shown.length && (
        <Button size="small" onClick={() => navigate('/advertising?tab=team')}>
          +{items.length - shown.length} more - open Agency Requests
        </Button>
      )}
    </Box>
  );
}
