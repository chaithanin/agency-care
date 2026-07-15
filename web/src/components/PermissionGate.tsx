import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  Box, Paper, Stack, Typography, Button, CircularProgress, Alert, Chip, Divider,
} from '@mui/material';
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActive';
import LocationOnIcon from '@mui/icons-material/LocationOn';
import PhotoCameraIcon from '@mui/icons-material/PhotoCamera';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import BlockIcon from '@mui/icons-material/Block';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import { useAuth } from '../auth/AuthContext';
import { enablePush } from '../push';

/**
 * granted     = อนุญาตแล้ว → ผ่าน
 * prompt      = ยังไม่ได้ถาม → ต้องกดเปิด
 * denied      = เคยกด Block → ต้องไปปลดใน browser settings
 * unavailable = เครื่องไม่มี hardware (เช่นไม่มีกล้อง) → ผ่าน (บังคับสิ่งที่ไม่มีไม่ได้)
 * unsupported = เบราว์เซอร์ไม่รองรับ API → ผ่าน
 */
type PermState = 'granted' | 'prompt' | 'denied' | 'unavailable' | 'unsupported' | 'checking';
type PermKey = 'notification' | 'location' | 'camera';

const PASS: PermState[] = ['granted', 'unavailable', 'unsupported'];

const ITEMS: { key: PermKey; label: string; icon: typeof LocationOnIcon; why: string }[] = [
  { key: 'notification', label: 'Notifications', icon: NotificationsActiveIcon, why: 'Visit reminders, escalations and company announcements.' },
  { key: 'location', label: 'Location (GPS)', icon: LocationOnIcon, why: 'Required to check in and out at an agency.' },
  { key: 'camera', label: 'Camera', icon: PhotoCameraIcon, why: 'Required to take visit photos and proof of work.' },
];

async function checkNotification(): Promise<PermState> {
  if (!('Notification' in window)) return 'unsupported';
  const p = Notification.permission;
  return p === 'granted' ? 'granted' : p === 'denied' ? 'denied' : 'prompt';
}

async function checkLocation(): Promise<PermState> {
  if (!navigator.geolocation) return 'unsupported';
  try {
    const st = await navigator.permissions.query({ name: 'geolocation' });
    return st.state as PermState;
  } catch {
    return 'prompt'; // Safari ไม่รองรับ permissions.query สำหรับ geolocation
  }
}

async function checkCamera(): Promise<PermState> {
  if (!navigator.mediaDevices?.getUserMedia) return 'unsupported';
  // ไม่มีกล้องบนเครื่องนี้เลย (เช่น desktop) → ไม่บังคับ
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    if (devices.length && !devices.some((d) => d.kind === 'videoinput')) return 'unavailable';
  } catch { /* เช็คต่อด้านล่าง */ }
  try {
    const st = await navigator.permissions.query({ name: 'camera' as PermissionName });
    return st.state as PermState;
  } catch {
    return 'prompt'; // Safari/Firefox ไม่รองรับ permissions.query ชื่อ 'camera'
  }
}

async function requestNotification(): Promise<void> {
  // enablePush ขอ permission แล้ว subscribe web push ให้ในตัว
  const r = await enablePush();
  if (!r.ok && Notification.permission === 'default') await Notification.requestPermission();
}

async function requestLocation(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(() => resolve(), (e) => reject(e), { timeout: 15000, enableHighAccuracy: true });
  });
}

async function requestCamera(): Promise<void> {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
  stream.getTracks().forEach((t) => t.stop()); // ขอแค่สิทธิ์ ไม่ได้จะถ่ายจริง
}

function StatusChip({ state }: { state: PermState }) {
  if (state === 'checking') return <CircularProgress size={16} />;
  if (state === 'granted') return <Chip size="small" color="success" icon={<CheckCircleIcon />} label="Allowed" />;
  if (state === 'denied') return <Chip size="small" color="error" icon={<BlockIcon />} label="Blocked" />;
  if (state === 'unavailable') return <Chip size="small" label="Not on this device" />;
  if (state === 'unsupported') return <Chip size="small" label="Not supported" />;
  return <Chip size="small" color="warning" icon={<RadioButtonUncheckedIcon />} label="Not enabled" />;
}

export default function PermissionGate({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  // บังคับเฉพาะคนออกภาคสนาม — ใช้ role จริง ไม่ใช่ activeRole (role switcher เป็น UI-only)
  const gated = ['sales', 'closer'].includes(user?.role ?? '');

  const [state, setState] = useState<Record<PermKey, PermState>>({
    notification: 'checking', location: 'checking', camera: 'checking',
  });
  const [busy, setBusy] = useState<PermKey | 'all' | null>(null);
  const [err, setErr] = useState('');

  const check = useCallback(async () => {
    const [notification, location, camera] = await Promise.all([checkNotification(), checkLocation(), checkCamera()]);
    setState({ notification, location, camera });
  }, []);

  useEffect(() => { if (gated) void check(); }, [gated, check]);

  // เบราว์เซอร์บางตัวเปลี่ยนสิทธิ์ระหว่างเปิดแท็บอยู่ — เช็คซ้ำตอนกลับมาโฟกัส
  useEffect(() => {
    if (!gated) return;
    const onFocus = () => void check();
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [gated, check]);

  const request = async (key: PermKey) => {
    setBusy(key); setErr('');
    try {
      if (key === 'notification') await requestNotification();
      if (key === 'location') await requestLocation();
      if (key === 'camera') await requestCamera();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setErr(`${ITEMS.find((i) => i.key === key)?.label}: ${msg}`);
    } finally {
      await check();
      setBusy(null);
    }
  };

  const requestAll = async () => {
    setBusy('all'); setErr('');
    // ต้องขอทีละอัน — เบราว์เซอร์แสดง prompt พร้อมกันหลายอันไม่ได้
    for (const i of ITEMS) {
      if (PASS.includes(state[i.key])) continue;
      try {
        if (i.key === 'notification') await requestNotification();
        if (i.key === 'location') await requestLocation();
        if (i.key === 'camera') await requestCamera();
      } catch { /* ค่อยไปสรุปที่ check() */ }
    }
    await check();
    setBusy(null);
  };

  if (!gated) return <>{children}</>;

  const checking = Object.values(state).some((s) => s === 'checking');
  const allOk = ITEMS.every((i) => PASS.includes(state[i.key]));
  if (checking) {
    return <Box sx={{ display: 'grid', placeItems: 'center', height: '100vh' }}><CircularProgress /></Box>;
  }
  if (allOk) return <>{children}</>;

  const anyDenied = ITEMS.some((i) => state[i.key] === 'denied');

  return (
    <Box sx={{ display: 'grid', placeItems: 'center', minHeight: '100vh', p: 2, bgcolor: 'background.default' }}>
      <Paper sx={{ p: { xs: 2.5, sm: 4 }, maxWidth: 520, width: '100%' }}>
        <Typography variant="h5" fontWeight={800} mb={0.5}>Permissions required</Typography>
        <Typography variant="body2" color="text.secondary" mb={2.5}>
          Agency Care needs these before you can start work. Check-in, photos and reminders will not work without them.
        </Typography>

        {err && <Alert severity="warning" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

        <Stack spacing={1.5}>
          {ITEMS.map((i) => {
            const st = state[i.key];
            const Icon = i.icon;
            return (
              <Paper key={i.key} variant="outlined" sx={{ p: 1.5 }}>
                <Stack direction="row" spacing={1.5} alignItems="center">
                  <Icon color={PASS.includes(st) ? 'success' : st === 'denied' ? 'error' : 'action'} />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" fontWeight={700}>{i.label}</Typography>
                    <Typography variant="caption" color="text.secondary">{i.why}</Typography>
                  </Box>
                  <Stack spacing={0.7} alignItems="flex-end">
                    <StatusChip state={st} />
                    {st === 'prompt' && (
                      <Button size="small" variant="contained" disabled={!!busy} onClick={() => request(i.key)}>
                        {busy === i.key ? 'Waiting…' : 'Enable'}
                      </Button>
                    )}
                  </Stack>
                </Stack>
              </Paper>
            );
          })}
        </Stack>

        <Button fullWidth variant="contained" size="large" sx={{ mt: 2.5 }} disabled={!!busy} onClick={requestAll}>
          {busy === 'all' ? 'Requesting…' : 'Enable all and continue'}
        </Button>

        {anyDenied && (
          <>
            <Divider sx={{ my: 2 }}><Typography variant="caption" color="text.secondary">Blocked earlier?</Typography></Divider>
            <Alert severity="error" icon={<BlockIcon />}>
              <Typography variant="body2" fontWeight={700} mb={0.5}>The browser will not ask again — unblock it manually:</Typography>
              <Typography variant="caption" component="div">
                • <b>Chrome / Edge (Android, desktop):</b> tap the lock or ⓘ icon next to the address bar → Permissions → set to Allow → reload.<br />
                • <b>Safari (iPhone):</b> Settings → Safari → Location / Camera → Allow. For notifications: Settings → Notifications → Safari.<br />
                • <b>Installed app (Add to Home Screen):</b> iPhone Settings → Agency Care → turn on Location, Camera and Notifications.
              </Typography>
            </Alert>
            <Button fullWidth sx={{ mt: 1 }} onClick={() => window.location.reload()}>I have allowed it — re-check</Button>
          </>
        )}

        <Typography variant="caption" color="text.disabled" sx={{ display: 'block', mt: 2, textAlign: 'center' }}>
          Signed in as {user?.name} · {user?.role}
        </Typography>
      </Paper>
    </Box>
  );
}
