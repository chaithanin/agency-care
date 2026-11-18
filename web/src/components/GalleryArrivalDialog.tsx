import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField,
  ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import { errMsg } from '../api/client';
import { GalleryAppointment, arrivalLabel, bkkTime, galleryApi, meetingModeLabel } from '../api/galleryAppointments';
import { toast } from './toast';
import StaffName from './StaffName';

/**
 * The confirmation shown when someone presses "Customer arrived" / "Meeting started" / "Visit started".
 * It shows what was booked and lets the person at the door correct it: the booking keeps what the
 * agency said they would do; the visit records what actually happened — and that is what CRM 360 counts.
 */
export default function GalleryArrivalDialog({
  appt, onClose, onDone,
}: {
  appt: GalleryAppointment | null;
  onClose: () => void;
  onDone: (a: GalleryAppointment) => void;
}) {
  const [brings, setBrings] = useState<'yes' | 'no' | ''>('');
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'new' | 'existing' | ''>('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!appt) return;
    setBrings(appt.bringsCustomer ?? ''); setName(appt.customerName ?? ''); setKind(appt.customerKind ?? ''); setError('');
  }, [appt]);

  if (!appt) return null;
  const agency = appt.source === 'agency';
  const label = arrivalLabel(appt);
  const needsKind = !agency || brings === 'yes';

  const confirm = async () => {
    if (agency && !brings) { setError('Say whether the agency brought a customer.'); return; }
    if (needsKind && !kind) { setError('Say whether the customer is new or existing.'); return; }
    setSaving(true); setError('');
    try {
      const saved = await galleryApi.arrive(appt.id, {
        ...(agency ? { bringsCustomer: brings as 'yes' | 'no' } : {}),
        customerName: needsKind ? name.trim() || null : null,
        ...(needsKind ? { customerKind: kind as 'new' | 'existing' } : {}),
      });
      toast.success(`${label} — the report is waiting on My Day`);
      onDone(saved);
    } catch (e) { setError(errMsg(e)); }
    finally { setSaving(false); }
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle fontWeight={700}>{label}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} mt={0.5}>
          {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
          <Box>
            <Typography fontWeight={700}>{agency ? appt.agency?.name : appt.customerName ?? appt.lead?.name}</Typography>
            <Typography variant="body2" color="text.secondary">
              {meetingModeLabel(appt.meetingMode)} · booked for {bkkTime(appt.startTime)}
              {appt.projects.length > 0 && ` · ${appt.projects.map((p) => p.name).join(', ')}`}
            </Typography>
          </Box>
          <Typography variant="body2" color="text.secondary">Check what actually happened — change anything that differs from the booking.</Typography>

          {agency && (
            <Box>
              <Typography variant="caption" color="text.secondary" display="block" mb={0.5}>Did the agency bring a customer?</Typography>
              <ToggleButtonGroup exclusive size="small" value={brings} onChange={(_, v) => v && setBrings(v)}>
                <ToggleButton value="yes">Yes</ToggleButton>
                <ToggleButton value="no">No</ToggleButton>
              </ToggleButtonGroup>
            </Box>
          )}
          {needsKind && (
            <>
              <TextField size="small" label={agency ? "Customer's name" : 'Customer'} value={name} onChange={(e) => setName(e.target.value)} />
              <Box>
                <Typography variant="caption" color="text.secondary" display="block" mb={0.5}>New or existing customer?</Typography>
                <ToggleButtonGroup exclusive size="small" value={kind} onChange={(_, v) => v && setKind(v)}>
                  <ToggleButton value="new">New</ToggleButton>
                  <ToggleButton value="existing">Existing</ToggleButton>
                </ToggleButtonGroup>
              </Box>
            </>
          )}
          <Alert severity="info" sx={{ py: 0 }}>
            {/* Appointment.sale is a User relation - a USER id. */}
            An office visit is created now. {appt.sale?.name
              ? <StaffName name={appt.sale.name} userId={appt.sale.id} inline variant="inherit" size={18} />
              : 'The salesperson'}
            {appt.coSales.length ? ' and the co-sales' : ''} complete the report on My Day.
          </Alert>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose}>Back</Button>
        <Button variant="contained" color="success" onClick={confirm} disabled={saving}>
          {saving ? <CircularProgress size={20} /> : `Confirm — ${label.toLowerCase()}`}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
