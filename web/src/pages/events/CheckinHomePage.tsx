import { useEffect, useState } from 'react';
import { Link as RouterLink, Navigate } from 'react-router-dom';
import { Alert, Box, Button, Card, CardContent, CircularProgress, Stack, Typography } from '@mui/material';
import QrCodeScannerIcon from '@mui/icons-material/QrCodeScanner';
import { ev, evErr, fmtDate, type AdminEvent } from '../../api/events';

/** Staff landing page on a phone: the open events with one big button each → straight into the scanner. One open event → jumps there. */
export default function CheckinHomePage() {
  const [rows, setRows] = useState<AdminEvent[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { ev.list().then((l) => setRows(l.filter((e) => e.status === 'published' && new Date(e.endsAt).getTime() > Date.now() - 6 * 3600_000)), (e) => setErr(evErr(e).message)); }, []);
  if (err) return <Alert severity="error">{err}</Alert>;
  if (!rows) return <CircularProgress />;
  if (rows.length === 1) return <Navigate to={`/event-checkin/${rows[0].id}`} replace />;
  return (
    <Box sx={{ maxWidth: 520 }}>
      <Typography variant="h5" fontWeight={700} gutterBottom>Event Check-in</Typography>
      {!rows.length && <Alert severity="info">ขณะนี้ไม่มีอีเวนต์ที่เปิดอยู่ / No open events right now.</Alert>}
      <Stack spacing={2}>
        {rows.map((e) => (
          <Card key={e.id} variant="outlined"><CardContent>
            <Typography fontWeight={700}>{e.nameTh}</Typography>
            <Typography variant="body2" color="text.secondary" gutterBottom>{fmtDate(e.startsAt)}{e.venue ? ` · ${e.venue}` : ''}</Typography>
            <Button component={RouterLink} to={`/event-checkin/${e.id}`} variant="contained" size="large" fullWidth startIcon={<QrCodeScannerIcon />}>สแกนลงทะเบียน / Scan & register</Button>
          </CardContent></Card>
        ))}
      </Stack>
    </Box>
  );
}
