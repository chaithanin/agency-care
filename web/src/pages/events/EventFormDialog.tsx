import { useState } from 'react';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Stack, Switch, TextField } from '@mui/material';
import { ev, evErr, type AdminEvent } from '../../api/events';

const toLocal = (s?: string) => { if (!s) return ''; const d = new Date(s); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const toIso = (s: string) => (s ? new Date(s).toISOString() : undefined);

export default function EventFormDialog({ open, event, onClose, onSaved }: { open: boolean; event?: AdminEvent | null; onClose: () => void; onSaved: (e: AdminEvent) => void }) {
  const [f, setF] = useState(() => ({
    code: event?.code ?? '', nameTh: event?.nameTh ?? '', nameEn: event?.nameEn ?? '', descriptionTh: event?.descriptionTh ?? '', descriptionEn: event?.descriptionEn ?? '',
    venue: event?.venue ?? '', bannerUrl: event?.bannerUrl ?? '', mapUrl: event?.mapUrl ?? '', startsAt: toLocal(event?.startsAt), endsAt: toLocal(event?.endsAt), registrationDeadline: toLocal(event?.registrationDeadline ?? undefined),
    capacity: String(event?.capacity ?? 500), maxCompanions: String(event?.maxCompanions ?? 0), requireApproval: event?.requireApproval ?? false, waitlistEnabled: event?.waitlistEnabled ?? true,
  }));
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const t = (k: keyof typeof f) => ({ value: f[k] as string, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value }) });
  async function save() {
    setBusy(true); setErr('');
    const body: Record<string, unknown> = {
      nameTh: f.nameTh, nameEn: f.nameEn, descriptionTh: f.descriptionTh || undefined, descriptionEn: f.descriptionEn || undefined, venue: f.venue || undefined, bannerUrl: f.bannerUrl || undefined, mapUrl: f.mapUrl || undefined,
      startsAt: toIso(f.startsAt), endsAt: toIso(f.endsAt), registrationDeadline: toIso(f.registrationDeadline), capacity: Number(f.capacity), maxCompanions: Number(f.maxCompanions),
      requireApproval: f.requireApproval, waitlistEnabled: f.waitlistEnabled,
    };
    try { onSaved(event ? await ev.update(event.id, body) as AdminEvent : await ev.create({ ...body, code: f.code }) as AdminEvent); }
    catch (e) { setErr(evErr(e).message); } finally { setBusy(false); }
  }
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{event ? 'แก้ไขอีเวนต์ / Edit event' : 'สร้างอีเวนต์ / New event'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {!event && <TextField required label="Code (A-Z 0-9 - _)" {...t('code')} inputProps={{ maxLength: 30 }} />}
          <TextField required label="ชื่อ (ไทย)" {...t('nameTh')} /><TextField required label="Name (English)" {...t('nameEn')} />
          <TextField multiline minRows={2} label="รายละเอียด (ไทย)" {...t('descriptionTh')} /><TextField multiline minRows={2} label="Description (English)" {...t('descriptionEn')} />
          <TextField label="สถานที่ / Venue" {...t('venue')} /><TextField label="Map URL" {...t('mapUrl')} />
          <TextField label="ภาพปก / Banner URL" {...t('bannerUrl')} helperText="เช่น /event-banners/loveit-showroom.webp หรือ https://..." />
          <TextField required type="datetime-local" label="เริ่ม / Starts" InputLabelProps={{ shrink: true }} {...t('startsAt')} />
          <TextField required type="datetime-local" label="จบ / Ends" InputLabelProps={{ shrink: true }} {...t('endsAt')} />
          <TextField type="datetime-local" label="ปิดรับลงทะเบียน / Registration deadline" InputLabelProps={{ shrink: true }} {...t('registrationDeadline')} />
          <Stack direction="row" spacing={2}>
            <TextField type="number" label="ที่นั่ง / Capacity" {...t('capacity')} inputProps={{ min: 1, max: 100000 }} />
            <TextField type="number" label="ผู้ติดตามสูงสุด / Max companions" {...t('maxCompanions')} inputProps={{ min: 0, max: 20 }} />
          </Stack>
          <FormControlLabel control={<Switch checked={f.requireApproval} onChange={(e) => setF({ ...f, requireApproval: e.target.checked })} />} label="ต้องอนุมัติก่อน / Require approval" />
          <FormControlLabel control={<Switch checked={f.waitlistEnabled} onChange={(e) => setF({ ...f, waitlistEnabled: e.target.checked })} />} label="เปิดรายชื่อสำรอง / Waitlist" />
          {err && <Alert severity="error">{err}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>ยกเลิก</Button><Button variant="contained" disabled={busy || !f.nameTh || !f.nameEn || !f.startsAt || !f.endsAt || (!event && !f.code)} onClick={save}>บันทึก</Button></DialogActions>
    </Dialog>
  );
}
