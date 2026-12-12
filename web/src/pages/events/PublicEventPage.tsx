import { useEffect, useState } from 'react';
import { Link as RouterLink, useParams, useSearchParams } from 'react-router-dom';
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
  const [qs] = useSearchParams();
  const lineLink = qs.get('lt') ?? undefined; // set by the LINE chat link: ties this registration to the LINE account so the QR is sent back there
  const { lang, tx } = usePubLang();
  const [ev, setEv] = useState<PublicEvent | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [done, setDone] = useState<RegisterResult | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ fullName: '', phone: '', email: '', company: '', agency: '', categoryId: '', notes: '' });
  const [companions, setCompanions] = useState<{ name: string; phone: string }[]>([]);
  const setCount = (n: number) => setCompanions((cur) => Array.from({ length: n }, (_, i) => cur[i] ?? { name: "", phone: "" }));
  const setComp = (i: number, k: "name" | "phone", v: string) => setCompanions((cur) => cur.map((c, j) => (j === i ? { ...c, [k]: v } : c)));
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
  const compsOk = companions.every((c) => c.name.trim() && c.phone.trim().length >= 8);
  const valid = f.fullName.trim() && (f.phone.trim() || f.email.trim()) && pdpa && compsOk;
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const liff = await getLiffIdentity();
      setDone(await pub.register(slug, {
        ...f, categoryId: f.categoryId || undefined, companions: companions.map((c) => ({ name: c.name.trim(), phone: c.phone.trim() })), customAnswers: custom,
        pdpaAccepted: true, marketingConsent: marketing, lineIdToken: liff?.idToken, lineLinkToken: lineLink,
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
      {lineLink && <Alert severity="success">{tx('เชื่อมกับ LINE ของคุณแล้ว — ตั๋ว QR จะถูกส่งกลับไปที่ LINE หลังลงทะเบียน', 'Linked to your LINE — your QR ticket will be sent back to LINE after registering.')}</Alert>}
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
            <TextField label={tx('เซลส์ผู้ดูแล (ถ้ามี)', 'Sale (if any)')} value={f.agency} onChange={set('agency')} inputProps={{ maxLength: 160 }} />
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
              <Stack spacing={1.5}>
                <TextField select label={tx('จำนวนผู้ติดตาม', 'Number of companions')} value={companions.length} onChange={(e) => setCount(Number(e.target.value))}
                  helperText={tx(`ไม่เกิน ${ev.maxCompanions} คน — แต่ละคนมี QR ของตัวเอง`, `Up to ${ev.maxCompanions} — each gets their own QR`)}>
                  {Array.from({ length: ev.maxCompanions + 1 }, (_, n) => <MenuItem key={n} value={n}>{n === 0 ? tx('ไม่มี', 'None') : n}</MenuItem>)}
                </TextField>
                {companions.map((c, i) => (
                  <Paper key={i} variant="outlined" sx={{ p: 1.5 }}>
                    <Stack spacing={1.5}>
                      <Typography variant="body2" fontWeight={600}>{tx(`ผู้ติดตามคนที่ ${i + 1}`, `Companion ${i + 1}`)}</Typography>
                      <TextField required size="small" label={tx('ชื่อ-นามสกุล', 'Full name')} value={c.name} onChange={(e) => setComp(i, 'name', e.target.value)} inputProps={{ maxLength: 120 }} />
                      <TextField required size="small" type="tel" label={tx('เบอร์โทรศัพท์', 'Phone')} value={c.phone} onChange={(e) => setComp(i, 'phone', e.target.value)} inputProps={{ maxLength: 20 }} />
                    </Stack>
                  </Paper>
                ))}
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
