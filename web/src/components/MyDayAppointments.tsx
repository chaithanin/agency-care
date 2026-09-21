import { useCallback, useEffect, useState } from 'react';
import { Box, Button, Chip, List, ListItem, ListItemButton, ListItemText, Paper, Stack, Typography } from '@mui/material';
import { errMsg } from '../api/client';
import {
  ARRIVAL_LABEL, GalleryAppointment, bkkTime, canArriveNow, galleryApi, meetingModeColor, meetingModeLabel,
} from '../api/galleryAppointments';
import { useAuth } from '../auth/AuthContext';
import { useRealtime } from '../realtime/realtime';
import EmptyState from './EmptyState';
import LoadError from './LoadError';
import GalleryAppointmentDetail, { GalleryStatusChip } from './GalleryAppointmentDetail';
import GalleryArrivalDialog from './GalleryArrivalDialog';

/**
 * My Day → Today's Appointments: the gallery appointments I booked or work on today. Cancelled ones
 * are not listed. Pressing "Customer arrived" creates the office visit, whose report then appears in
 * the Office Visit Reports section below — for the salesperson and every co-sale.
 */
export default function MyDayAppointments({ saleId, onArrived }: { saleId?: string; onArrived?: () => void }) {
  const { user } = useAuth();
  const canWrite = !!user?.role && !['read_only', 'agency_user'].includes(user.role);
  const [rows, setRows] = useState<GalleryAppointment[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [arriving, setArriving] = useState<GalleryAppointment | null>(null);

  const load = useCallback(() => {
    setError(null);
    galleryApi.myDay(saleId).then(setRows).catch((e) => setError(errMsg(e)));
  }, [saleId]);
  useEffect(() => { setRows(null); load(); }, [load]);
  useRealtime(['appointments'], load);

  const who = (a: GalleryAppointment) =>
    a.source === 'agency'
      ? `${a.agency?.name ?? 'Agency'}${a.bringsCustomer === 'yes' ? ` + ${a.customerName ?? 'customer'}` : ''}`
      : a.customerName ?? a.lead?.name ?? 'Direct customer';

  return (
    <Paper sx={{ mb: 2 }}>
      <Typography variant="subtitle1" fontWeight={700} sx={{ p: 2, pb: 1 }}>
        Today&apos;s Appointments{rows ? ` (${rows.length})` : ''}
      </Typography>
      {error ? (
        <Box px={2} pb={2}><LoadError compact what="today's appointments" error={error} onRetry={load} /></Box>
      ) : !rows ? (
        <Typography variant="body2" color="text.secondary" sx={{ px: 2, pb: 2 }}>Loading…</Typography>
      ) : rows.length === 0 ? (
        <EmptyState title="No appointments today" message="Appointments you booked or are assigned to show here on their day." />
      ) : (
        <List disablePadding>
          {rows.map((a) => (
            <ListItem key={a.id} divider disablePadding
              secondaryAction={canWrite && canArriveNow(a) ? (
                <Button size="small" variant="contained" color="success" onClick={() => setArriving(a)}>
                  {ARRIVAL_LABEL[a.meetingMode] ?? 'Arrived'}
                </Button>
              ) : undefined}>
              <ListItemButton onClick={() => setOpenId(a.id)} sx={{ pr: canWrite && canArriveNow(a) ? 20 : 2 }}>
                <Box sx={{ minWidth: 56, mr: 1.5, textAlign: 'center' }}>
                  <Typography fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{bkkTime(a.startTime)}</Typography>
                </Box>
                <ListItemText
                  primary={who(a)}
                  secondary={
                    <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap component="span">
                      <Chip component="span" size="small" label={meetingModeLabel(a.meetingMode)}
                        sx={{ bgcolor: meetingModeColor(a.meetingMode), color: '#fff', height: 20, fontSize: 11 }} />
                      <GalleryStatusChip status={a.status} />
                      {a.sale && <span>{a.sale.name}</span>}
                    </Stack>
                  }
                  secondaryTypographyProps={{ component: 'span' }}
                />
              </ListItemButton>
            </ListItem>
          ))}
        </List>
      )}

      {openId && <GalleryAppointmentDetail id={openId} onClose={() => setOpenId(null)} onChanged={() => { load(); onArrived?.(); }} />}
      {arriving && (
        <GalleryArrivalDialog appt={arriving} onClose={() => setArriving(null)}
          onDone={() => { setArriving(null); load(); onArrived?.(); }} />
      )}
    </Paper>
  );
}
