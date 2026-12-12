import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Checkbox, Chip, FormControlLabel, Stack, TextField, Typography,
} from '@mui/material';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import RadioButtonUncheckedRoundedIcon from '@mui/icons-material/RadioButtonUncheckedRounded';
import EventAvailableRoundedIcon from '@mui/icons-material/EventAvailableRounded';
import { api, errMsg } from '../../api/client';
import { bkkTime } from '../../api/galleryAppointments';
import { COUNTRIES } from '../../utils/countries';
import { formatDate } from '../../utils/format';
import {
  DAY_STATE, type FollowUpPlanView, type OnlinePlanView, type ReportForm, blankReport, reportBody, reportMissing, reportNeedsAppointment,
} from '../../utils/followUpReport';
import GalleryAppointmentDialog from '../GalleryAppointmentDialog';
import { toast } from '../toast';

/**
 * The follow-up of an online customer, in the deal window (owner, 2026-12-09, 53.jpg): the 3-day plan
 * and where each day stands, the three things to do (photos / videos, an appointment, the investment
 * benefits), "Needs an appointment" for a customer in Pattaya or Bangkok, and the follow-up report.
 *
 * The report is the General Note of an online deal: it is saved with its ticks, the next follow-up,
 * and the customer's location and nationality when they were missing. Shows nothing for any other
 * deal; `onOnline` tells the page, which then keeps its plain note box for those.
 */
export default function DealFollowUpReport({ dealId, canWrite, onOnline, onSaved }: {
  dealId: string;
  /** Agency Support reads only, as with every General Note. */
  canWrite: boolean;
  onOnline?: (online: boolean) => void;
  /** After a report or an appointment, so the page shows the new note and follow-up. */
  onSaved?: () => void;
}) {
  const [view, setView] = useState<FollowUpPlanView | null>(null);
  const [form, setForm] = useState<ReportForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [booking, setBooking] = useState(false);

  const load = useCallback(async (keepForm = false) => {
    try {
      const { data } = await api.get<FollowUpPlanView>(`/deal-follow-up/${dealId}`);
      setView(data);
      onOnline?.(data.online);
      if (data.online && !keepForm) setForm(blankReport(data));
    } catch {
      // the page still works without the plan: its plain note box stays
      setView({ online: false });
      onOnline?.(false);
    }
  }, [dealId, onOnline]);
  useEffect(() => { setForm(null); setError(''); load(); }, [load]);

  if (!view || !view.online || !form) return null;
  const v: OnlinePlanView = view;
  const missing = reportMissing(form, v);
  const needsAppt = reportNeedsAppointment(form, v);
  const set = <K extends keyof ReportForm>(k: K, val: ReportForm[K]) => setForm((f) => (f ? { ...f, [k]: val } : f));

  const save = async () => {
    if (missing.length) return;
    setSaving(true); setError('');
    try {
      await api.post(`/deal-follow-up/${dealId}/report`, reportBody(form, v));
      toast.success('Follow-up report saved');
      await load();
      onSaved?.();
    } catch (e) { setError(errMsg(e)); } finally { setSaving(false); }
  };

  return (
    <Box sx={{ p: 1.25, mb: 1, borderRadius: 1.5, border: '1px solid', borderColor: v.needsAppointment ? 'warning.main' : 'divider' }}>
      <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 0.75 }}>
        <Typography fontWeight={700} fontSize={16}>Online follow-up</Typography>
        {v.needsAppointment && <Chip size="small" color="warning" label="Needs an appointment" />}
        {v.appointment && (
          <Chip size="small" color="success" variant="outlined" icon={<EventAvailableRoundedIcon />}
            label={`Appointment ${v.appointment.apptNo} · ${formatDate(v.appointment.date)} ${bkkTime(v.appointment.startTime)}`} />
        )}
      </Stack>

      {v.plan ? (
        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mb: 0.75 }} aria-label="3-day follow-up">
          {v.plan.days.map((d) => (
            <Chip key={d.day} size="small" color={DAY_STATE[d.state].color} variant={d.state === 'upcoming' ? 'outlined' : 'filled'}
              label={`Day ${d.day} · ${formatDate(d.date)} · ${DAY_STATE[d.state].label}`} />
          ))}
        </Stack>
      ) : (
        <Typography fontSize={13} color="text.secondary" sx={{ mb: 0.75 }}>
          No 3-day follow-up for this deal: it starts on the day an online deal is given its seller.
        </Typography>
      )}

      <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mb: 0.75 }}>
        {v.checklist.map((c) => (
          <Chip key={c.key} size="small" variant={c.done ? 'filled' : 'outlined'} color={c.done ? 'success' : 'default'}
            icon={c.done ? <CheckCircleRoundedIcon /> : <RadioButtonUncheckedRoundedIcon />} label={c.label} />
        ))}
      </Stack>
      <Typography fontSize={13} color="text.secondary" sx={{ mb: 1 }}>
        Location: {v.location ?? 'not recorded'} · Nationality: {v.nationality ?? 'not recorded'}
      </Typography>

      {!canWrite ? (
        <Typography fontSize={14} color="text.secondary">Agency Support has view-only access to follow-up reports.</Typography>
      ) : (
        <Stack spacing={1}>
          {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
          <TextField size="small" fullWidth multiline minRows={2} maxRows={6} label="Follow-up report" required
            placeholder="What was said with the customer (shared with the team; also shows in the customer's General Note tab)"
            value={form.note} onChange={(e) => set('note', e.target.value)} inputProps={{ maxLength: 4000 }} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 0, sm: 1 }}>
            {v.checklist.map((c) => (
              <FormControlLabel key={c.key} label={<Typography fontSize={14}>{c.label}</Typography>}
                control={<Checkbox size="small" checked={form.ticks[c.key]} onChange={(e) => set('ticks', { ...form.ticks, [c.key]: e.target.checked })} />} />
            ))}
          </Stack>
          {(v.missing.includes('location') || v.missing.includes('nationality')) && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
              {v.missing.includes('location') && (
                <TextField size="small" fullWidth required label="Customer's location" value={form.location} onChange={(e) => set('location', e.target.value)}
                  helperText="Not recorded yet. City or area, e.g. Pattaya, Bangkok, Phuket, or the country abroad" inputProps={{ maxLength: 200 }} />
              )}
              {v.missing.includes('nationality') && (
                <Autocomplete size="small" fullWidth options={COUNTRIES} value={form.nationality || null}
                  onChange={(_, val) => set('nationality', val ?? '')}
                  renderInput={(params) => <TextField {...params} required label="Nationality" helperText="Not recorded yet" />} />
              )}
            </Stack>
          )}
          {needsAppt && (
            <Alert severity="warning" sx={{ py: 0 }}>
              A customer in Pattaya or Bangkok needs an appointment: book one and tick “Appointment set”, or write why there is none.
            </Alert>
          )}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'flex-start' }}>
            <Button size="small" variant="outlined" startIcon={<EventAvailableRoundedIcon />} onClick={() => setBooking(true)} sx={{ flexShrink: 0 }}>
              Book appointment
            </Button>
            {needsAppt && (
              <TextField size="small" fullWidth label="Why no appointment" value={form.reason} onChange={(e) => set('reason', e.target.value)} inputProps={{ maxLength: 200 }} />
            )}
          </Stack>
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: { xs: 'wrap', sm: 'nowrap' } }}>
            <TextField size="small" type="date" required label="Next follow-up" value={form.date} onChange={(e) => set('date', e.target.value)}
              InputLabelProps={{ shrink: true }} inputProps={{ min: v.nextFollowUp.earliest }} sx={{ minWidth: 170 }}
              helperText={v.nextFollowUp.mustBe ? 'The next day of the 3-day follow-up' : 'From tomorrow'} />
            <TextField size="small" type="time" required label="Time" value={form.time} onChange={(e) => set('time', e.target.value)}
              InputLabelProps={{ shrink: true }} sx={{ minWidth: 130 }} helperText="The deal's follow-up task moves to it" />
          </Stack>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <Button variant="contained" disabled={saving || missing.length > 0} onClick={save}>{saving ? 'Saving…' : 'Save report'}</Button>
            {missing.length > 0 && (
              <Typography fontSize={13} color="text.secondary">Still needed: {missing.join('; ')}</Typography>
            )}
          </Stack>
        </Stack>
      )}

      <GalleryAppointmentDialog open={booking} onClose={() => setBooking(false)}
        preset={{ online: true, lead: { id: v.leadId, name: v.customerName }, customerName: v.customerName, saleId: v.saleId, onlineChannel: v.onlineChannel }}
        onSaved={() => { setBooking(false); load(true); onSaved?.(); }} />
    </Box>
  );
}
