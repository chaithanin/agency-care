import { useEffect, useState } from 'react';
import { Box, Alert, Button, Stack, Typography, IconButton, Collapse } from '@mui/material';
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActive';
import CloseIcon from '@mui/icons-material/Close';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { pushSupported, isPushEnabled, enablePush } from '../push';

interface Notif { id: string; title: string; body: string; type: string; read: boolean; link?: string; createdAt: string }

const TWO_DAYS = 2 * 24 * 60 * 60 * 1000;

export default function PushBanner() {
  const navigate = useNavigate();
  const [items, setItems] = useState<Notif[]>([]);
  const [pushOn, setPushOn] = useState(true); // assume on until checked (hide prompt)
  const [promptDismissed, setPromptDismissed] = useState(() => localStorage.getItem('pushPromptDismissed') === '1');
  const [msg, setMsg] = useState('');

  const load = async () => {
    try {
      const { data } = await api.get<Notif[]>('/notifications/my?limit=50');
      const now = Date.now();
      // unacknowledged (unread) + within the last 2 days = shown at entrance
      setItems((data ?? []).filter(n => !n.read && now - new Date(n.createdAt).getTime() < TWO_DAYS));
    } catch { /* ignore */ }
  };

  useEffect(() => {
    load();
    if (pushSupported()) isPushEnabled().then(v => setPushOn(v));
    else setPushOn(true); // unsupported → don't nag
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, []);

  const ack = async (id: string) => {
    await api.patch(`/notifications/my/${id}/read`).catch(() => {});
    setItems(prev => prev.filter(n => n.id !== id));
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

  const showPrompt = pushSupported() && !pushOn && !promptDismissed;

  if (!items.length && !showPrompt && !msg) return null;

  return (
    <Box sx={{ mb: 2 }}>
      {/* enable-push prompt */}
      <Collapse in={showPrompt}>
        <Alert
          severity="info"
          icon={<NotificationsActiveIcon />}
          action={
            <Stack direction="row" spacing={1}>
              <Button color="inherit" size="small" variant="outlined" onClick={turnOn}>Enable Mobile Notifications</Button>
              <IconButton size="small" onClick={dismissPrompt}><CloseIcon fontSize="small" /></IconButton>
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
        <Alert
          severity="warning"
          icon={<NotificationsActiveIcon />}
          action={<Button color="inherit" size="small" onClick={ackAll}>Acknowledge All</Button>}
        >
          <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 0.5 }}>
            {items.length} unacknowledged task(s) / notification(s)
          </Typography>
          <Stack spacing={0.5}>
            {items.slice(0, 5).map(n => (
              <Stack key={n.id} direction="row" alignItems="center" spacing={1} justifyContent="space-between">
                <Box sx={{ cursor: n.link ? 'pointer' : 'default', flex: 1, minWidth: 0 }} onClick={() => { if (n.link) navigate(n.link); }}>
                  <Typography variant="body2" fontWeight={600} noWrap>{n.title}</Typography>
                  <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{n.body}</Typography>
                </Box>
                <Button size="small" variant="outlined" color="warning" onClick={() => ack(n.id)}>Acknowledge</Button>
              </Stack>
            ))}
            {items.length > 5 && <Typography variant="caption" color="text.secondary">and {items.length - 5} more…</Typography>}
          </Stack>
        </Alert>
      )}
    </Box>
  );
}
