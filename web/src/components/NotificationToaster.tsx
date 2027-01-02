import { useEffect, useState, useCallback, useRef } from 'react';
import { Box, Button, Paper, Typography, IconButton, Slide, Stack, Tooltip } from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/Close';
import NotificationsActiveRoundedIcon from '@mui/icons-material/NotificationsActiveRounded';
import PhoneInTalkRoundedIcon from '@mui/icons-material/PhoneInTalkRounded';
import { useNavigate } from 'react-router-dom';
import { subscribeRealtime } from '../realtime/realtime';
import { beep, ringLikeAPhone } from '../utils/ringTone';

interface Toast { key: number; title: string; body: string; link?: string | null; rings?: boolean }

const AUTO_HIDE_MS = 9000;

/**
 * The notifications that ask somebody to DO something about a task ring like a telephone, and stay
 * on screen until they are opened or dismissed (owner, 2026-12-05: "seller needs to get ringing
 * notification for the task ... it needs to ring like a telephone ring"). A task given to you, a
 * reminder about one, and being asked by name (@). Since 2026-12-08 also every line written in the chat of
 * a record or a task ("every time someone comments ... it should ring"). Since 2027-01-02 a plan given to
 * you and the reminders before and at its time, and the 09:00 ring for what came in after hours.
 *
 * Ringing hours (owner, 2027-01-02): a notice the server marks `quiet` - outside 09:00-18:00 Bangkok, or
 * on the person's day off - is shown without any sound and hides itself like an ordinary one.
 */
export const RING_TYPES: ReadonlySet<string> = new Set(['record_chat', 'task_comment', 'task_assigned', 'task_remind', 'task_mention', 'meeting_tagged', 'plan_assigned', 'plan_remind', 'held_digest']);
/** A due follow-up rings over the whole screen (FollowUpRing), and a sales support inquiry has its own banner and ring (SalesSupportRing), so neither gets a card here. */
const SHOWN_ELSEWHERE: ReadonlySet<string> = new Set(['follow_up_ring', 'sales_support_request', 'sales_support_reminder']);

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
    const chats = new Map<string, number>(); // the card of each chat: its next line takes the place of the last
    const unsub = subscribeRealtime('@notify', (p: unknown) => {
      const n = (p ?? {}) as { title?: string; body?: string; link?: string | null; type?: string; quiet?: boolean };
      if ((!n.title && !n.body) || SHOWN_ELSEWHERE.has(String(n.type ?? ''))) return;
      const key = ++seq + Date.now();
      // the line is already in front of them: that chat is open and on the screen
      const reading = n.type === 'record_chat' && document.visibilityState === 'visible' && n.link?.split('#')[0] === window.location.pathname;
      // outside the person's ringing hours: on the screen, silent (the 09:00 ring counts it)
      const quiet = n.quiet === true;
      const rings = RING_TYPES.has(String(n.type ?? '')) && !reading && !quiet;
      if (n.type === 'record_chat' && n.link) {
        const before = chats.get(n.link);
        if (before) remove(before);
        chats.set(n.link, key);
      }
      const toast: Toast = { key, title: n.title ?? 'Notification', body: n.body ?? '', link: n.link ?? null, rings };
      setToasts((t) => [...t.slice(-3), toast]); // เก็บสูงสุด 4 อัน
      if (rings) {
        live.set(key, ringLikeAPhone());
      } else {
        if (!quiet) beep();
        setTimeout(() => remove(key), AUTO_HIDE_MS);
      }
    });
    return () => { unsub(); for (const stop of live.values()) stop(); live.clear(); };
  }, [remove]);

  const onClick = (t: Toast) => { if (t.link) navigate(t.link); remove(t.key); };

  return (
    // above the phone page bar at the bottom (--page-bar-bottom-h, 0px on a computer)
    <Box sx={{ position: 'fixed', right: 16, bottom: 'calc(16px + var(--page-bar-bottom-h, 0px))', zIndex: (th) => th.zIndex.snackbar + 1, display: 'flex', flexDirection: 'column', gap: 1, pointerEvents: 'none' }}>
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
                {t.body && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25, overflowWrap: 'anywhere' }}>{t.body}</Typography>}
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
