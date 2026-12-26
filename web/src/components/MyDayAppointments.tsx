import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, Chip, List, ListItem, ListItemButton, ListItemText, Paper, Stack, Typography } from '@mui/material';
import { errMsg } from '../api/client';
import { usePageState } from '../hooks/usePageState';
import {
  GalleryAppointment, apptKindColor, apptKindLabel, arrivalLabel, bkkTime, canArriveNow, galleryApi,
} from '../api/galleryAppointments';
import { apptWho, isGalleryAppointment, oldAppointmentLink } from '../api/appointmentKinds';
import { useAuth } from '../auth/AuthContext';
import { useRealtime } from '../realtime/realtime';
import EmptyState from './EmptyState';
import LoadError from './LoadError';
import StaffName from './StaffName';
import GalleryAppointmentDetail, { GalleryStatusChip } from './GalleryAppointmentDetail';
import GalleryArrivalDialog from './GalleryArrivalDialog';

/**
 * My Day → Today's Appointments: every appointment I booked or work on today. Cancelled ones are
 * not listed. Pressing "Customer arrived" creates the office visit, whose report then appears in
 * the Office Visit Reports section below — for the salesperson and every co-sale.
 *
 * ── Both kinds, since 2026-11-11 ────────────────────────────────────────────
 *
 * This list was gallery-only, which made its own heading false: it read "Today's Appointments (0)"
 * above "Appointments you booked or are assigned to show here on their day" while the person had
 * appointments booked for that day from the old U/V/C/B form. Those rows are here now, and the
 * three gallery-only things are kept off them:
 *
 *   the kind chip   `apptKindLabel`, because meetingModeLabel(null) is '' — a chip with no word
 *   the Arrived button  `canArriveNow` gates on meetingMode; /arrive refuses an old-form row
 *   the row's click     the gallery dialog reads /gallery-appointments/:id, which refuses it too,
 *                       so it opens on the Appointments page instead
 */
export default function MyDayAppointments({ saleId, onArrived, onCount }: {
  saleId?: string;
  onArrived?: () => void;
  /** How many are listed, for the page's clickable "Appointments today" figure (2026-12-04). */
  onCount?: (n: number) => void;
}) {
  const { user } = useAuth();
  const nav = useNavigate();
  const canWrite = !!user?.role && !['read_only', 'agency_user'].includes(user.role);
  const [rows, setRows] = useState<GalleryAppointment[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // the appointment opened is a step of the history: Back closes it (owner, 2026-12-26: "if we click click and then want to go back send us to the back page we been")
  const [openId, setOpenId] = usePageState<string | null>('myDayAppointments.open', null, { step: true });
  const [arriving, setArriving] = useState<GalleryAppointment | null>(null);

  const load = useCallback(() => {
    setError(null);
    galleryApi.myDay(saleId).then(setRows).catch((e) => setError(errMsg(e)));
  }, [saleId]);
  useEffect(() => { setRows(null); load(); }, [load]);
  useRealtime(['appointments'], load);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (rows) onCount?.(rows.length); }, [rows]);

  return (
    <Paper sx={{ mb: 2, scrollMarginTop: 80 }} id="my-day-appointments">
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
                  {arrivalLabel(a)}
                </Button>
              ) : undefined}>
              <ListItemButton
                onClick={() => (isGalleryAppointment(a) ? setOpenId(a.id) : nav(oldAppointmentLink(a.id)))}
                sx={{ pr: canWrite && canArriveNow(a) ? 20 : 2 }}>
                <Box sx={{ minWidth: 56, mr: 1.5, textAlign: 'center' }}>
                  <Typography fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{bkkTime(a.startTime)}</Typography>
                </Box>
                <ListItemText
                  primary={apptWho(a)}
                  secondary={
                    <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap component="span">
                      <Chip component="span" size="small" label={apptKindLabel(a)}
                        sx={{ bgcolor: apptKindColor(a), color: '#fff', height: 20, fontSize: 11 }} />
                      <GalleryStatusChip status={a.status} />
                      {/* A gallery appointment's `sale` is Appointment.sale — a User. */}
                      {a.sale && <StaffName name={a.sale.name} userId={a.sale.id} inline size={18} />}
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
