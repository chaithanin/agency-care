import { useEffect, useState, useCallback } from 'react';
import { Box, Paper, Typography, IconButton, Slide, Stack, Tooltip } from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/Close';
import NotificationsActiveRoundedIcon from '@mui/icons-material/NotificationsActiveRounded';
import { useNavigate } from 'react-router-dom';
import { subscribeRealtime } from '../realtime/realtime';

interface Toast { key: number; title: string; body: string; link?: string | null }

const AUTO_HIDE_MS = 9000;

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

// balloon notification มุมขวาล่าง — โผล่ทุกหน้าเมื่อมี in-app notification ใหม่ของ user คนนี้
export default function NotificationToaster() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const navigate = useNavigate();

  const remove = useCallback((key: number) => setToasts((t) => t.filter((x) => x.key !== key)), []);

  useEffect(() => {
    let seq = 0;
    const unsub = subscribeRealtime('@notify', (p: unknown) => {
      const n = (p ?? {}) as { title?: string; body?: string; link?: string | null };
      if (!n.title && !n.body) return;
      const key = ++seq + Date.now();
      const toast: Toast = { key, title: n.title ?? 'Notification', body: n.body ?? '', link: n.link ?? null };
      setToasts((t) => [...t.slice(-3), toast]); // เก็บสูงสุด 4 อัน
      beep();
      setTimeout(() => remove(key), AUTO_HIDE_MS);
    });
    return unsub;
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
                borderRadius: 2, borderLeft: '4px solid', borderColor: 'primary.main',
                bgcolor: 'background.paper', boxShadow: 6,
                transition: 'transform .15s', '&:hover': { transform: t.link ? 'translateY(-2px)' : 'none' },
              }}
            >
              <NotificationsActiveRoundedIcon color="primary" sx={{ mt: 0.25, fontSize: 22 }} />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="subtitle2" fontWeight={700} sx={{ lineHeight: 1.25 }}>{t.title}</Typography>
                {t.body && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>{t.body}</Typography>}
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
