import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Card, CardContent, Chip, CircularProgress, Stack, Typography } from '@mui/material';
import { pub, fmtDate, evErr, type MyTickets } from '../../api/events';
import PublicShell, { usePubLang } from './PublicShell';

function Tickets() {
  const [qs] = useSearchParams();
  const { lang, tx } = usePubLang();
  const [data, setData] = useState<MyTickets | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    const r = qs.get('r'), k = qs.get('k');
    if (!r || !k) { setErr(tx('ลิงก์ไม่สมบูรณ์', 'Incomplete link')); return; }
    pub.mine(r, k).then(setData, (e) => setErr(evErr(e).code.endsWith('NOT_FOUND') ? tx('ไม่พบตั๋ว หรือลิงก์ไม่ถูกต้อง', 'Ticket not found or the link is invalid.') : evErr(e).message));
  }, [qs]); // eslint-disable-line react-hooks/exhaustive-deps
  if (err) return <Alert severity="error">{err}</Alert>;
  if (!data) return <CircularProgress />;
  const st: Record<string, string> = { confirmed: tx('ยืนยันแล้ว', 'Confirmed'), pending: tx('รออนุมัติ', 'Pending approval'), waitlisted: tx('รายชื่อสำรอง', 'Waitlist'), cancelled: tx('ยกเลิก', 'Cancelled') };
  return (
    <Stack spacing={2}>
      <Typography variant="h5" fontWeight={700}>{lang === 'th' ? data.event.nameTh : data.event.nameEn}</Typography>
      <Typography color="text.secondary">{fmtDate(data.event.startsAt, lang)}{data.event.venue ? ` · ${data.event.venue}` : ''}</Typography>
      <Chip sx={{ alignSelf: 'flex-start' }} label={st[data.status] ?? data.status} color={data.status === 'confirmed' ? 'success' : 'default'} />
      {data.status !== 'confirmed' && <Alert severity="info">{tx('QR จะปรากฏเมื่อการลงทะเบียนได้รับการยืนยัน', 'Your QR appears once the registration is confirmed.')}</Alert>}
      {data.tickets.map((t) => (
        <Card key={t.attendeeId} variant="outlined">
          <CardContent sx={{ textAlign: 'center' }}>
            <Typography fontWeight={600}>{t.name}{t.isPrimary ? '' : ` (${tx('ผู้ติดตาม', 'companion')})`}</Typography>
            {t.qrDataUrl && t.status === 'active'
              ? <img src={t.qrDataUrl} alt={`QR ${t.name}`} width={260} height={260} style={{ maxWidth: '100%', height: 'auto', opacity: t.checkedIn ? 0.35 : 1 }} />
              : <Typography color="text.secondary" sx={{ py: 3 }}>{t.status === 'none' ? tx('ยังไม่มีตั๋ว', 'No ticket yet') : tx('ตั๋วใช้ไม่ได้', 'Ticket not valid')}</Typography>}
            {t.checkedIn && <Chip color="success" size="small" label={tx('เช็คอินแล้ว', 'Checked in')} />}
            <Typography variant="caption" display="block" color="text.secondary">{tx('แสดง QR นี้ที่หน้างาน — QR ไม่มีข้อมูลส่วนตัว', 'Show this QR at the entrance — it carries no personal data.')}</Typography>
          </CardContent>
        </Card>
      ))}
    </Stack>
  );
}
export default function MyTicketsPage() { return <PublicShell><Tickets /></PublicShell>; }
