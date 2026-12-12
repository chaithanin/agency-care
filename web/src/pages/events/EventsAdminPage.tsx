import { useEffect, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { Alert, Box, Button, Chip, LinearProgress, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import { ev, evErr, fmtDate, type AdminEvent } from '../../api/events';
import { useAuth } from '../../auth/AuthContext';
import EventFormDialog from './EventFormDialog';

export const STATUS_COLOR: Record<string, 'default' | 'success' | 'warning' | 'info' | 'error'> = { draft: 'default', published: 'success', closed: 'warning', completed: 'info', cancelled: 'error' };
export const canManageEvents = (role?: string) => ['super_admin', 'admin', 'manager'].includes(role ?? '');

export default function EventsAdminPage() {
  const { user } = useAuth(); const nav = useNavigate();
  const [rows, setRows] = useState<AdminEvent[] | null>(null); const [err, setErr] = useState(''); const [open, setOpen] = useState(false);
  useEffect(() => { ev.list().then(setRows, (e) => setErr(evErr(e).message)); }, []);
  const manage = canManageEvents(user?.role) || canManageEvents(user?.activeRole);
  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
        <Typography variant="h5" fontWeight={700}>Events / อีเวนต์</Typography>
        {manage && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)}>สร้างอีเวนต์</Button>}
      </Stack>
      {err && <Alert severity="error">{err}</Alert>}
      {!rows && !err && <LinearProgress />}
      {rows && (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow><TableCell>อีเวนต์</TableCell><TableCell>วันที่</TableCell><TableCell>สถานะ</TableCell><TableCell align="right">ที่นั่ง</TableCell><TableCell /></TableRow></TableHead>
            <TableBody>
              {rows.map((e) => (
                <TableRow key={e.id} hover sx={{ cursor: 'pointer' }} onClick={() => nav(`/event-admin/${e.id}`)}>
                  <TableCell><b>{e.nameTh}</b><Typography variant="caption" display="block" color="text.secondary">{e.code} · {e.nameEn}</Typography></TableCell>
                  <TableCell>{fmtDate(e.startsAt)}</TableCell>
                  <TableCell><Chip size="small" color={STATUS_COLOR[e.status] ?? 'default'} label={e.status} /></TableCell>
                  <TableCell align="right">{e.seatsUsed} / {e.capacity}</TableCell>
                  <TableCell onClick={(x) => x.stopPropagation()}><Button size="small" component={RouterLink} to={`/event-checkin/${e.id}`}>เช็คอิน</Button></TableCell>
                </TableRow>
              ))}
              {!rows.length && <TableRow><TableCell colSpan={5} align="center">ยังไม่มีอีเวนต์</TableCell></TableRow>}
            </TableBody>
          </Table>
        </Paper>
      )}
      {open && <EventFormDialog open onClose={() => setOpen(false)} onSaved={(e) => { setOpen(false); nav(`/event-admin/${e.id}`); }} />}
    </Box>
  );
}
