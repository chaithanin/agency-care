import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Alert, Box, Button, Chip, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import jsQR from 'jsqr';
import { ev, evErr, fmtDate, type ScanOutcome } from '../../api/events';
import { useAuth } from '../../auth/AuthContext';

type Dev = { id: string; name: string };
type Queued = { token: string; scannedAt: string };
const COLORS: Record<string, string> = { green: '#2e7d32', yellow: '#ed6c02', red: '#c62828' };
const LABEL: Record<string, string> = {
  SUCCESS: 'เช็คอินสำเร็จ / Checked in', ALREADY_CHECKED_IN: 'เช็คอินไปแล้ว / Already checked in', INVALID_TICKET: 'QR ไม่ถูกต้อง / Invalid QR',
  WRONG_EVENT: 'ผิดอีเวนต์ / Wrong event', CANCELLED: 'ยกเลิกแล้ว / Cancelled', REVOKED: 'ตั๋วถูกยกเลิก / Ticket revoked', PENDING_VERIFICATION: 'รอตรวจสอบ / Pending verification', EXPIRED: 'ตั๋วหมดอายุ / Expired',
};
const qKey = (id: string) => `evt_offline_${id}`;
const loadQ = (id: string): Queued[] => { try { return JSON.parse(localStorage.getItem(qKey(id)) ?? '[]'); } catch { return []; } };

/**
 * Gate screen. Camera QR scan (BarcodeDetector, jsQR fallback) → server decides; the result is a big green/yellow/red card.
 * Offline: scans are kept on this device and replayed through /checkin/sync (earliest scan wins on the server) when the network returns.
 */
export default function CheckinPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const video = useRef<HTMLVideoElement>(null);
  const [devices, setDevices] = useState<Dev[]>([]);
  const [deviceId, setDeviceId] = useState(() => localStorage.getItem(`evt_device_${id}`) ?? '');
  const [name, setName] = useState('');
  const [stats, setStats] = useState<{ expected: number; checkedIn: number; duplicateAttempts: number } | null>(null);
  const [out, setOut] = useState<ScanOutcome | null>(null);
  const [queued, setQueued] = useState(() => loadQ(id).length);
  const [camErr, setCamErr] = useState('');
  const [manual, setManual] = useState('');
  const [msg, setMsg] = useState('');
  const [title, setTitle] = useState('');
  const busy = useRef(false);
  const lastCode = useRef({ v: '', t: 0 });

  const refresh = useCallback(() => { ev.stats(id).then(setStats, () => undefined); }, [id]);
  // Staff on their own phone: register this phone as a device automatically (named after the signed-in user)
  useEffect(() => {
    if (deviceId) return;
    const label = `${user?.name ?? 'staff'} · ${navigator.userAgent.includes('iPhone') ? 'iPhone' : navigator.userAgent.includes('Android') ? 'Android' : 'device'}`;
    ev.addDevice(id, label).then((d) => { localStorage.setItem(`evt_device_${id}`, d.id); setDeviceId(d.id); }, () => undefined); // falls back to the picker below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useEffect(() => { ev.get(id).then((e) => setTitle(`${e.nameTh} · ${fmtDate(e.startsAt)}`), () => undefined); ev.devices(id).then(setDevices, () => undefined); refresh(); const t = setInterval(refresh, 8000); return () => clearInterval(t); }, [id, refresh]);

  const flush = useCallback(async () => {
    const q = loadQ(id); if (!q.length || !navigator.onLine || !deviceId) return;
    try {
      const r = await ev.sync(id, q, deviceId);
      localStorage.removeItem(qKey(id)); setQueued(0);
      setMsg(`ซิงก์ ${q.length} รายการ: สำเร็จ ${r.applied}, ซ้ำ/ผิดพลาด ${r.conflicts}`); refresh();
    } catch { /* stay queued, retry later */ }
  }, [id, deviceId, refresh]);
  useEffect(() => { window.addEventListener('online', flush); const t = setInterval(flush, 15000); return () => { window.removeEventListener('online', flush); clearInterval(t); }; }, [flush]);

  const handle = useCallback(async (token: string) => {
    if (busy.current || !deviceId) return;
    const now = Date.now(); if (lastCode.current.v === token && now - lastCode.current.t < 4000) return; // camera sees the same QR many times
    lastCode.current = { v: token, t: now }; busy.current = true;
    try {
      if (!navigator.onLine) throw Object.assign(new Error('offline'), { offline: true });
      setOut(await ev.scan(id, token, deviceId)); refresh();
    } catch (e) {
      const offline = (e as { offline?: boolean }).offline || !(e as { response?: unknown }).response;
      if (offline) {
        const q = [...loadQ(id), { token, scannedAt: new Date().toISOString() }];
        localStorage.setItem(qKey(id), JSON.stringify(q)); setQueued(q.length);
        setOut({ result: 'QUEUED', color: 'yellow' });
      } else setOut({ result: 'ERROR', color: 'red', attendee: { name: evErr(e).message } });
    } finally { busy.current = false; setTimeout(() => setOut((o) => (o && o.result !== 'QUEUED' ? null : o)), 3500); }
  }, [id, deviceId, refresh]);

  useEffect(() => {
    if (!deviceId) return;
    let stop = false, stream: MediaStream | undefined, raf = 0;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        const v = video.current!; v.srcObject = stream; await v.play();
        const BD = (window as unknown as { BarcodeDetector?: new (o: object) => { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> } }).BarcodeDetector;
        const det = BD ? new BD({ formats: ['qr_code'] }) : null;
        const canvas = document.createElement('canvas'); const g = canvas.getContext('2d', { willReadFrequently: true })!;
        const tick = async () => {
          if (stop) return;
          if (v.readyState >= 2) {
            try {
              let code = '';
              if (det) code = (await det.detect(v))[0]?.rawValue ?? '';
              else { canvas.width = v.videoWidth; canvas.height = v.videoHeight; g.drawImage(v, 0, 0); const d = g.getImageData(0, 0, canvas.width, canvas.height); code = jsQR(d.data, d.width, d.height)?.data ?? ''; }
              if (code) void handle(code);
            } catch { /* frame not ready */ }
          }
          raf = window.setTimeout(tick, 150) as unknown as number;
        };
        tick();
      } catch { setCamErr('เปิดกล้องไม่ได้ — ใช้การกรอกรหัสด้านล่างแทน / Camera unavailable — use manual entry below'); }
    })();
    return () => { stop = true; clearTimeout(raf); stream?.getTracks().forEach((t) => t.stop()); };
  }, [deviceId, handle]);

  async function addDevice() { try { const d = await ev.addDevice(id, name.trim()); setDevices([...devices, d]); setName(''); localStorage.setItem(`evt_device_${id}`, d.id); setDeviceId(d.id); } catch (e) { setMsg(evErr(e).message); } }
  const bg = out ? COLORS[out.color ?? 'red'] : undefined;

  if (!deviceId) return (
    <Paper sx={{ p: 2, maxWidth: 480 }}>
      <Typography variant="h6" gutterBottom>เลือกอุปกรณ์เช็คอิน / Pick this device</Typography>
      <TextField select fullWidth label="อุปกรณ์ / Device" value="" onChange={(e) => { localStorage.setItem(`evt_device_${id}`, e.target.value); setDeviceId(e.target.value); }}>
        {devices.map((d) => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
      </TextField>
      {!devices.length && <Alert severity="info" sx={{ mt: 1 }}>ยังไม่มีอุปกรณ์ — ให้ผู้ดูแลเพิ่มด้านล่าง / No devices yet — an admin can add one below.</Alert>}
      <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
        <TextField size="small" label="ชื่ออุปกรณ์ใหม่ / New device name" value={name} onChange={(e) => setName(e.target.value)} />
        <Button variant="outlined" disabled={!name.trim()} onClick={addDevice}>เพิ่ม / Add</Button>
      </Stack>
      {msg && <Alert severity="warning" sx={{ mt: 1 }}>{msg}</Alert>}
    </Paper>
  );

  return (
    <Stack spacing={2} sx={{ maxWidth: 560 }}>
      <Typography variant="h6">{title || 'เช็คอิน / Check-in'}</Typography>
      <Stack direction="row" spacing={1} flexWrap="wrap">
        <Chip color="primary" label={`เช็คอิน ${stats?.checkedIn ?? '–'} / ${stats?.expected ?? '–'}`} />
        <Chip label={`สแกนซ้ำ ${stats?.duplicateAttempts ?? 0}`} />
        {queued > 0 && <Chip color="warning" label={`ค้างออฟไลน์ ${queued}`} onClick={flush} />}
        <Chip variant="outlined" label={devices.find((d) => d.id === deviceId)?.name ?? 'device'} onDelete={() => { localStorage.removeItem(`evt_device_${id}`); setDeviceId(''); }} />
      </Stack>
      <Box sx={{ position: 'relative', borderRadius: 2, overflow: 'hidden', bgcolor: '#000', minHeight: 260 }}>
        <video ref={video} playsInline muted style={{ width: '100%', display: 'block' }} />
        {out && (
          <Box role="status" aria-live="assertive" sx={{ position: 'absolute', inset: 0, bgcolor: bg, color: '#fff', display: 'grid', placeItems: 'center', textAlign: 'center', p: 2 }}>
            <Box>
              <Typography variant="h5" fontWeight={800}>{out.result === 'QUEUED' ? 'บันทึกออฟไลน์ / Saved offline' : out.result === 'ERROR' ? 'ผิดพลาด / Error' : LABEL[out.result] ?? out.result}</Typography>
              {out.attendee?.name && <Typography variant="h6">{out.attendee.name}</Typography>}
              {out.attendee?.company && <Typography>{out.attendee.company}</Typography>}
              {out.result === 'ALREADY_CHECKED_IN' && out.firstCheckedInAt && <Typography variant="body2">ครั้งแรก {fmtDate(out.firstCheckedInAt)}{out.firstDevice ? ` · ${out.firstDevice}` : ''}</Typography>}
            </Box>
          </Box>
        )}
      </Box>
      {camErr && <Alert severity="warning">{camErr}</Alert>}
      {msg && <Alert severity="info" onClose={() => setMsg('')}>{msg}</Alert>}
      <Stack direction="row" spacing={1}>
        <TextField size="small" fullWidth label="วางรหัส QR / Paste ticket code" value={manual} onChange={(e) => setManual(e.target.value)} inputProps={{ autoCapitalize: 'off', autoCorrect: 'off' }} />
        <Button variant="contained" disabled={!manual.trim()} onClick={() => { const t = manual.trim(); setManual(''); void handle(t); }}>เช็คอิน</Button>
      </Stack>
    </Stack>
  );
}
