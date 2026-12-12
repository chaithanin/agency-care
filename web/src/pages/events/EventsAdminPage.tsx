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
        <Typography variant="h5" fontWeight={700}>Events</Typography>
        {manage && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)}>New event</Button>}
      </Stack>
      {err && <Alert severity="error">{err}</Alert>}
      {!rows && !err && <LinearProgress />}
      {rows && (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow><TableCell>Event</TableCell><TableCell>Date</TableCell><TableCell>Status</TableCell><TableCell align="right">Seats</TableCell><TableCell /></TableRow></TableHead>
            <TableBody>
              {rows.map((e) => (
                <TableRow key={e.id} hover sx={{ cursor: 'pointer' }} onClick={() => nav(`/event-admin/${e.id}`)}>
                  <TableCell><b>{e.nameEn}</b><Typography variant="caption" display="block" color="text.secondary">{e.code} · {e.nameTh}</Typography></TableCell>
                  <TableCell>{fmtDate(e.startsAt)}</TableCell>
                  <TableCell><Chip size="small" color={STATUS_COLOR[e.status] ?? 'default'} label={e.status} /></TableCell>
                  <TableCell align="right">{e.seatsUsed} / {e.capacity}</TableCell>
                  <TableCell onClick={(x) => x.stopPropagation()}><Button size="small" component={RouterLink} to={`/event-checkin/${e.id}`}>Check-in</Button></TableCell>
                </TableRow>
              ))}
              {!rows.length && <TableRow><TableCell colSpan={5} align="center">No events yet</TableCell></TableRow>}
            </TableBody>
          </Table>
        </Paper>
      )}
      {open && <EventFormDialog open onClose={() => setOpen(false)} onSaved={(e) => { setOpen(false); nav(`/event-admin/${e.id}`); }} />}
    </Box>
  );
}
