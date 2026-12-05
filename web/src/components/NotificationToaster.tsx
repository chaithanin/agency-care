import { useEffect, useState, useCallback, useRef } from 'react';
import { Box, Button, Paper, Typography, IconButton, Slide, Stack, Tooltip } from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/Close';
import NotificationsActiveRoundedIcon from '@mui/icons-material/NotificationsActiveRounded';
import PhoneInTalkRoundedIcon from '@mui/icons-material/PhoneInTalkRounded';
import { useNavigate } from 'react-router-dom';
import { subscribeRealtime } from '../realtime/realtime';

interface Toast { key: number; title: string; body: string; link?: string | null; rings?: boolean }

const AUTO_HIDE_MS = 9000;

/**
 * The notifications that ask somebody to DO something about a task ring like a telephone, and stay
 * on screen until they are opened or dismissed (owner, 2026-12-05: "seller needs to get ringing
 * notification for the task ... it needs to ring like a telephone ring"). A task given to you, a
 * reminder about one, and being asked by name (@). An ordinary comment keeps the short beep.
 */
export const RING_TYPES: ReadonlySet<string> = new Set(['task_assigned', 'task_remind', 'task_mention', 'meeting_tagged']);
/** Rings at most this many times, then stops on its own - the card stays until it is handled. */
const RING_CYCLES = 5;

// เสียงเตือนสั้น ๆ ผ่าน WebAudio (ไม่ต้องมีไฟล์เสียง)
function beep() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.connect(g); g.connect(ctx.destination);
    o.type = 'sine'; o.frequency.value = 880;
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
    o.start(); o.stop(ctx.currentTime + 0.36);
    o.onended = () => ctx.close().catch(() => {});
  } catch { /* ignore — เสียงเป็นออปชัน */ }
}

/**
 * A telephone ring through WebAudio, no sound file: the two tones a phone rings with (440 Hz and
 * 480 Hz together), twice, then a pause, repeated. Returns a stop function. Best-effort: a browser
 * that has not been clicked yet may refuse to play, and the card still shows.
 */
export function ringLikeAPhone(cycles = RING_CYCLES): () => void {
  let ctx: AudioContext | null = null;
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new Ctx();
    const c = ctx;
    const out = c.createGain();
    out.gain.value = 0.0001;
    out.connect(c.destination);
    for (const f of [440, 480]) {
      const o = c.createOscillator();
      o.type = 'sine'; o.frequency.value = f;
      o.connect(out);
      o.start();
      o.stop(c.currentTime + cycles * 3 + 0.1);
    }
    // ring-ring ... pause: 0.4s on, 0.2s off, 0.4s on, 2s off = 3s a cycle
    for (let i = 0; i < cycles; i++) {
      const t0 = c.currentTime + i * 3;
      for (const [on, off] of [[0, 0.4], [0.6, 1.0]]) {
        out.gain.setValueAtTime(0.0001, t0 + on);
        out.gain.exponentialRampToValueAtTime(0.14, t0 + on + 0.02);
        out.gain.setValueAtTime(0.14, t0 + off - 0.02);
        out.gain.exponentialRampToValueAtTime(0.0001, t0 + off);
      }
    }
    const done = setTimeout(() => c.close().catch(() => {}), cycles * 3000 + 300);
    return () => { clearTimeout(done); c.close().catch(() => {}); };
  } catch {
    if (ctx) ctx.close().catch(() => {});
    return () => {};
  }
}

// balloon notification มุมขวาล่าง — โผล่ทุกหน้าเมื่อมี in-app notification ใหม่ของ user คนนี้
export default function NotificationToaster() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const navigate = useNavigate();

  // the ringing ones, so opening or dismissing the card stops its ring
  const ringing = useRef(new Map<number, () => void>());
  const remove = useCallback((key: number) => {
    ringing.current.get(key)?.();
    ringing.current.delete(key);
    setToasts((t) => t.filter((x) => x.key !== key));
  }, []);

  useEffect(() => {
    let seq = 0;
    const live = ringing.current;
    const unsub = subscribeRealtime('@notify', (p: unknown) => {
      const n = (p ?? {}) as { title?: string; body?: string; link?: string | null; type?: string };
      if (!n.title && !n.body) return;
      const key = ++seq + Date.now();
      const rings = RING_TYPES.has(String(n.type ?? ''));
      const toast: Toast = { key, title: n.title ?? 'Notification', body: n.body ?? '', link: n.link ?? null, rings };
      setToasts((t) => [...t.slice(-3), toast]); // เก็บสูงสุด 4 อัน
      if (rings) {
        live.set(key, ringLikeAPhone());
      } else {
        beep();
        setTimeout(() => remove(key), AUTO_HIDE_MS);
      }
    });
    return () => { unsub(); for (const stop of live.values()) stop(); live.clear(); };
  }, [remove]);

  const onClick = (t: Toast) => { if (t.link) navigate(t.link); remove(t.key); };

  return (
    <Box sx={{ position: 'fixed', right: 16, bottom: 16, zIndex: (th) => th.zIndex.snackbar + 1, display: 'flex', flexDirection: 'column', gap: 1, pointerEvents: 'none' }}>
      <Stack spacing={1}>
        {toasts.map((t) => (
          <Slide key={t.key} direction="left" in mountOnEnter unmountOnExit>
            <Paper
              elevation={8}
              onClick={() => onClick(t)}
              sx={{
                pointerEvents: 'auto', width: 320, maxWidth: '90vw', p: 1.25, pr: 1,
                display: 'flex', gap: 1, alignItems: 'flex-start', cursor: t.link ? 'pointer' : 'default',
                borderRadius: 2, borderLeft: '4px solid', borderColor: t.rings ? 'error.main' : 'primary.main',
                bgcolor: 'background.paper', boxShadow: 6,
                transition: 'transform .15s', '&:hover': { transform: t.link ? 'translateY(-2px)' : 'none' },
                // a ringing card shakes like a phone, gently, until it is handled
                ...(t.rings ? {
                  animation: 'ring-shake 3s ease-in-out infinite',
                  '@keyframes ring-shake': {
                    '0%, 30%, 100%': { transform: 'rotate(0)' },
                    '3%, 9%, 15%, 21%': { transform: 'rotate(-1.5deg)' },
                    '6%, 12%, 18%, 24%': { transform: 'rotate(1.5deg)' },
                  },
                  '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
                } : {}),
              }}
            >
              {t.rings
                ? <PhoneInTalkRoundedIcon color="error" sx={{ mt: 0.25, fontSize: 24 }} />
                : <NotificationsActiveRoundedIcon color="primary" sx={{ mt: 0.25, fontSize: 22 }} />}
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="subtitle2" fontWeight={700} sx={{ lineHeight: 1.25 }}>{t.title}</Typography>
                {t.body && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>{t.body}</Typography>}
                {t.rings && (
                  <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                    <Button size="small" variant="contained" color="error" onClick={(e) => { e.stopPropagation(); onClick(t); }}>Answer</Button>
                    <Button size="small" onClick={(e) => { e.stopPropagation(); remove(t.key); }}>Later</Button>
                  </Stack>
                )}
              </Box>
              <Tooltip title="Dismiss">
                <IconButton size="small" aria-label="Dismiss notification" onClick={(e) => { e.stopPropagation(); remove(t.key); }} sx={{ mt: -0.25 }}>
                  <CloseRoundedIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            </Paper>
          </Slide>
        ))}
      </Stack>
    </Box>
  );
}
