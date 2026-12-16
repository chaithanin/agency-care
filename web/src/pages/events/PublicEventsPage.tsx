import { useEffect, useState } from 'react';
import { Link as RouterLink, Navigate } from 'react-router-dom';
import { Alert, Button, Card, CardContent, CardMedia, Chip, CircularProgress, Stack, Typography } from '@mui/material';
import { pub, fmtDate, evErr, type PublicEvent } from '../../api/events';
import PublicShell, { usePubLang } from './PublicShell';
import { onlyOpenEvent } from '../../utils/eventsHost';

function List({ frontDoor }: { frontDoor: boolean }) {
  const { lang, tx } = usePubLang();
  const [items, setItems] = useState<PublicEvent[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { pub.list().then(setItems, (e) => setErr(evErr(e).message)); }, []);
  if (err) return <Alert severity="error">{err}</Alert>;
  if (!items) return <CircularProgress />;
  const only = frontDoor ? onlyOpenEvent(items) : null;
  if (only) return <Navigate to={{ pathname: `/events/${only.slug}`, search: window.location.search }} replace />;
  if (!items.length) return <Alert severity="info">{tx('ขณะนี้ยังไม่มีอีเวนต์ที่เปิดลงทะเบียน', 'No events are open for registration right now.')}</Alert>;
  return (
    <Stack spacing={2}>
      {items.map((e) => (
        <Card key={e.id} variant="outlined">
          {e.bannerUrl && <CardMedia component="img" image={e.bannerUrl} alt={lang === "th" ? e.nameTh : e.nameEn} />}
          <CardContent>
            <Typography variant="h6">{lang === 'th' ? e.nameTh : e.nameEn}</Typography>
            <Typography color="text.secondary" variant="body2">{fmtDate(e.startsAt, lang)}{e.venue ? ` · ${e.venue}` : ''}</Typography>
            <Stack direction="row" spacing={1} sx={{ my: 1 }}>
              <Chip size="small" color={e.status === 'published' ? 'success' : 'default'} label={e.status === 'published' ? tx('เปิดลงทะเบียน', 'Open') : tx('ปิดรับลงทะเบียน', 'Closed')} />
              {e.status === 'published' && <Chip size="small" label={e.seatsLeft > 0 ? tx(`เหลือ ${e.seatsLeft} ที่`, `${e.seatsLeft} seats left`) : tx('เต็ม', 'Full')} />}
            </Stack>
            <Button component={RouterLink} to={`/events/${e.slug}`} variant="contained" size="small">{tx('ดูรายละเอียด', 'Details')}</Button>
          </CardContent>
        </Card>
      ))}
    </Stack>
  );
}
/** `frontDoor`: opened as event.chaithanin.com with no path - one open event is shown at once. */
export default function PublicEventsPage({ frontDoor = false }: { frontDoor?: boolean }) {
  return <PublicShell><List frontDoor={frontDoor} /></PublicShell>;
}
