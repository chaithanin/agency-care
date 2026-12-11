import { useEffect, useState } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';
import { Alert, Box, Button, Checkbox, CircularProgress, FormControlLabel, MenuItem, Paper, Stack, TextField, Typography, Link } from '@mui/material';
import { pub, fmtDate, evErr, type PublicEvent, type RegisterResult } from '../../api/events';
import PublicShell, { usePubLang } from './PublicShell';
import { getLiffIdentity } from './liff';

const ERR_TH: Record<string, [string, string]> = {
  EVENT_FULL: ['ขออภัย ที่นั่งเต็มแล้ว', 'Sorry, this event is full.'],
  REGISTRATION_CLOSED: ['ปิดรับลงทะเบียนแล้ว', 'Registration is closed.'],
  DUPLICATE: ['คุณลงทะเบียนอีเวนต์นี้แล้ว (เบอร์โทรหรืออีเมลซ้ำ)', 'You are already registered (same phone or email).'],
  PDPA_REQUIRED: ['กรุณายอมรับนโยบายคุ้มครองข้อมูลส่วนบุคคล', 'Please accept the privacy notice.'],
};

function Form() {
  const { slug = '' } = useParams();
  const { lang, tx } = usePubLang();
  const [ev, setEv] = useState<PublicEvent | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [done, setDone] = useState<RegisterResult | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ fullName: '', phone: '', email: '', company: '', agency: '', categoryId: '', notes: '' });
  const [companions, setCompanions] = useState<string[]>([]);
  const [custom, setCustom] = useState<Record<string, string>>({});
  const [pdpa, setPdpa] = useState(false);
  const [marketing, setMarketing] = useState(false);

  useEffect(() => { pub.get(slug).then(setEv, (e) => setLoadErr(evErr(e).code === 'EVENT_NOT_FOUND' ? tx('ไม่พบอีเวนต์นี้', 'Event not found') : evErr(e).message)); }, [slug]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loadErr) return <Alert severity="error">{loadErr}</Alert>;
  if (!ev) return <CircularProgress />;
  const name = lang === 'th' ? ev.nameTh : ev.nameEn;
  const desc = lang === 'th' ? ev.descriptionTh : ev.descriptionEn;
  const closed = ev.status !== 'published';
  const full = ev.seatsLeft <= 0 && !ev.waitlistEnabled;

  if (done) {
    const link = `/my-tickets?r=${done.registrationId}&k=${done.accessKey}`;
    return (
      <Stack spacing={2}>
        <Alert severity={done.status === 'confirmed' ? 'success' : 'info'}>
          {done.status === 'confirmed' ? tx('ลงทะเบียนสำเร็จ', 'You are registered.')
            : done.status === 'pending' ? tx('รับคำขอแล้ว รอการอนุมัติจากผู้จัด', 'Request received — waiting for organizer approval.')
            : tx('อยู่ในรายชื่อสำรอง เราจะแจ้งเมื่อมีที่ว่าง', 'You are on the waitlist; we will tell you if a seat opens.')}
        </Alert>
        <Typography variant="body2">{tx('บันทึกลิงก์นี้ไว้เพื่อเปิดตั๋ว QR ของคุณ (ลิงก์นี้คือกุญแจ อย่าแชร์ให้ผู้อื่น)', 'Save this link to open your QR ticket. The link is your key — do not share it.')}</Typography>
        <Button component={RouterLink} to={link} variant="contained">{tx('เปิดตั๋วของฉัน', 'Open my tickets')}</Button>
      </Stack>
    );
  }

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const valid = f.fullName.trim() && (f.phone.trim() || f.email.trim()) && pdpa;
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const liff = await getLiffIdentity();
      setDone(await pub.register(slug, {
        ...f, categoryId: f.categoryId || undefined, companions: companions.map((c) => c.trim()).filter(Boolean), customAnswers: custom,
        pdpaAccepted: true, marketingConsent: marketing, lineIdToken: liff?.idToken,
      }));
    } catch (x) {
      const { code, message } = evErr(x); const m = ERR_TH[code];
      setErr(m ? tx(m[0], m[1]) : message);
    } finally { setBusy(false); }
  }

  return (
    <Stack spacing={2}>
      {ev.bannerUrl && <Box component="img" src={ev.bannerUrl} alt={name} sx={{ width: "100%", height: "auto", borderRadius: 2, display: "block" }} />}
      <Box>
        <Typography variant="h5" fontWeight={700}>{name}</Typography>
        <Typography color="text.secondary">{fmtDate(ev.startsAt, lang)} – {fmtDate(ev.endsAt, lang)}</Typography>
        {ev.venue && <Typography>{ev.venue}{ev.mapUrl && <> · <Link href={ev.mapUrl} target="_blank" rel="noopener noreferrer">{tx('แผนที่', 'Map')}</Link></>}</Typography>}
        {desc && <Typography sx={{ mt: 1, whiteSpace: 'pre-line' }}>{desc}</Typography>}
      </Box>
      {closed && <Alert severity="warning">{tx('ปิดรับลงทะเบียนแล้ว', 'Registration is closed.')}</Alert>}
      {!closed && full && <Alert severity="warning">{tx('ที่นั่งเต็มแล้ว', 'This event is full.')}</Alert>}
      {!closed && !full && (
        <Paper variant="outlined" sx={{ p: 2 }} component="form" onSubmit={submit}>
          <Stack spacing={2}>
            <Typography variant="subtitle1" fontWeight={600}>{tx('ลงทะเบียน', 'Register')}{ev.requireApproval ? ` (${tx('ต้องรออนุมัติ', 'approval required')})` : ''}</Typography>
            <TextField required label={tx('ชื่อ-นามสกุล', 'Full name')} value={f.fullName} onChange={set('fullName')} inputProps={{ maxLength: 120 }} />
            <TextField label={tx('เบอร์โทรศัพท์', 'Phone')} value={f.phone} onChange={set('phone')} type="tel" inputProps={{ maxLength: 20 }} helperText={tx('ต้องกรอกเบอร์โทรหรืออีเมลอย่างน้อยหนึ่งอย่าง', 'Phone or email is required')} />
            <TextField label={tx('อีเมล', 'Email')} value={f.email} onChange={set('email')} type="email" inputProps={{ maxLength: 200 }} />
            <TextField label={tx('บริษัท', 'Company')} value={f.company} onChange={set('company')} inputProps={{ maxLength: 160 }} />
            <TextField label={tx('เอเจนซี่ (ถ้ามี)', 'Agency (if any)')} value={f.agency} onChange={set('agency')} inputProps={{ maxLength: 160 }} />
            {!!ev.categories?.length && (
              <TextField select label={tx('ประเภทผู้เข้าร่วม', 'Attendee type')} value={f.categoryId} onChange={set('categoryId')}>
                <MenuItem value="">—</MenuItem>
                {ev.categories.map((c) => <MenuItem key={c.id} value={c.id}>{lang === 'th' ? c.nameTh : c.nameEn}</MenuItem>)}
              </TextField>
            )}
            {ev.customFields?.map((c) => (
              <TextField key={c.key} required={!!c.required} label={(lang === 'th' ? c.labelTh : c.labelEn) ?? c.key} value={custom[c.key] ?? ''} onChange={(e) => setCustom({ ...custom, [c.key]: e.target.value })} inputProps={{ maxLength: 300 }} />
            ))}
            {ev.maxCompanions > 0 && (
              <Stack spacing={1}>
                <Typography variant="body2">{tx(`ผู้ติดตาม (สูงสุด ${ev.maxCompanions} คน — แต่ละคนมี QR ของตัวเอง)`, `Companions (max ${ev.maxCompanions} — each gets their own QR)`)}</Typography>
                {companions.map((c, i) => (
                  <Stack direction="row" spacing={1} key={i}>
                    <TextField size="small" fullWidth value={c} onChange={(e) => setCompanions(companions.map((x, j) => (j === i ? e.target.value : x)))} placeholder={tx('ชื่อผู้ติดตาม', 'Companion name')} inputProps={{ maxLength: 120 }} />
                    <Button onClick={() => setCompanions(companions.filter((_, j) => j !== i))}>{tx('ลบ', 'Remove')}</Button>
                  </Stack>
                ))}
                {companions.length < ev.maxCompanions && <Button size="small" onClick={() => setCompanions([...companions, ''])}>{tx('+ เพิ่มผู้ติดตาม', '+ Add companion')}</Button>}
              </Stack>
            )}
            <TextField multiline minRows={2} label={tx('หมายเหตุ', 'Notes')} value={f.notes} onChange={set('notes')} inputProps={{ maxLength: 1000 }} />
            {/* PDPA wording below is a working draft: the company's legal/DPO text must replace it before launch. */}
            <Paper variant="outlined" sx={{ p: 1.5, bgcolor: 'action.hover' }}>
              <Typography variant="caption" component="div">
                {tx('เราเก็บชื่อ เบอร์โทร อีเมล และข้อมูลที่คุณกรอก เพื่อบริหารการลงทะเบียน ออกตั๋ว QR และเช็คอินในงานนี้เท่านั้น เก็บตามระยะเวลาที่จำเป็น และคุณมีสิทธิ์ขอเข้าถึง แก้ไข หรือลบข้อมูลได้',
                  'We collect your name, phone, email and the details you enter only to manage registration, issue your QR ticket and check you in. We keep it only as long as needed; you may request access, correction or deletion.')}
              </Typography>
            </Paper>
            <FormControlLabel control={<Checkbox checked={pdpa} onChange={(e) => setPdpa(e.target.checked)} />} label={tx('ฉันรับทราบและยินยอมตามนโยบายคุ้มครองข้อมูลส่วนบุคคล (จำเป็น)', 'I have read and accept the privacy notice (required)')} />
            <FormControlLabel control={<Checkbox checked={marketing} onChange={(e) => setMarketing(e.target.checked)} />} label={tx('ยินยอมรับข่าวสารและโปรโมชันจากบริษัท (ไม่บังคับ)', 'I agree to receive news and promotions (optional)')} />
            {err && <Alert severity="error">{err}</Alert>}
            <Button type="submit" variant="contained" size="large" disabled={!valid || busy}>{busy ? tx('กำลังส่ง…', 'Submitting…') : ev.seatsLeft <= 0 ? tx('เข้ารายชื่อสำรอง', 'Join waitlist') : tx('ลงทะเบียน', 'Register')}</Button>
          </Stack>
        </Paper>
      )}
    </Stack>
  );
}
export default function PublicEventPage() { return <PublicShell><Form /></PublicShell>; }
