import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Grid, IconButton, Stack,
  TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/Close';
import EventRepeatRoundedIcon from '@mui/icons-material/EventRepeatRounded';
import { errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import {
  OfficeVisit, canEditOfficeVisit, nextPlanStatusLabel, officeVisitsApi, purposeEmoji, purposeLabel,
} from '../api/officeVisits';
import OfficeVisitDialog from './OfficeVisitDialog';
import RecordChat from './RecordChat';
import RecordActions from './RecordActions';
import StaffName from './StaffName';
import { toast } from './toast';
import { formatDate, formatDateTime } from '../utils/format';
import { type MoveWhat, bangkokDayTime, movePatch } from '../utils/officeVisitMove';

/**
 * An office visit opened from the Activity Calendar (owner, 2026-12-15: "open the office visit from the
 * calendar, update it, comment with @mention, create a task, and move the date or time").
 *
 * It was a read-only box with a Close button. Everything it does now is the visit's own, reused:
 *   - Update        the Office Visit form itself (OfficeVisitDialog), as the Office Visits page opens it
 *   - @mention      the record chat of the visit (RecordChat), where a message can also become a task
 *   - Create task   RecordActions: a task on the agency, a CRM task on the customer, or on the deal
 *   - Move          PATCH /office-visits/:id with the new day and time - utils/officeVisitMove.ts
 *
 * Who may change it is the visit's own rule: the buttons follow `canEditOfficeVisit`, and the server
 * decides for real (`assertOfficeVisitAccess`). Anybody who can open the visit can read and write in
 * its chat, as on the Office Visits page.
 *
 * `from` is the calendar entry that was clicked: the visit itself, or the next plan written on it (that
 * entry stands on the day the next plan is due, so moving it means moving the next plan).
 */
export default function CalendarOfficeVisitDialog({ visit, from, onClose, onChanged }: {
  visit: OfficeVisit | null;
  from: MoveWhat;
  onClose: () => void;
  /** After a move or an edit was saved: the calendar reads its events again. */
  onChanged: () => void;
}) {
  const { user } = useAuth();
  const [v, setV] = useState<OfficeVisit | null>(visit);
  const [editFor, setEditFor] = useState<OfficeVisit | null>(null);
  const [what, setWhat] = useState<MoveWhat>(from);
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [moveErr, setMoveErr] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => { setV(visit); setWhat(from); setMoveErr(''); }, [visit, from]);
  // the boxes start on where it stands now
  useEffect(() => {
    if (!v) return;
    if (what === 'visit') { const at = bangkokDayTime(v.visitAt); setDate(at.date); setTime(at.time); }
    else { setDate((v.nextVisitDate ?? '').slice(0, 10)); setTime(v.nextVisitTime ?? ''); }
    setMoveErr('');
  }, [v, what]);

  if (!v && !editFor) return null;
  const canEdit = !!v && canEditOfficeVisit(user, v);
  const hasNextPlan = !!v?.nextVisitDate || from === 'next_plan';

  const move = async () => {
    if (!v) return;
    const out = movePatch(what, v, date, time);
    if ('error' in out) { setMoveErr(out.error); return; }
    setSaving(true);
    setMoveErr('');
    try {
      const saved = await officeVisitsApi.update(v.id, out.patch);
      setV(saved);
      toast.success(what === 'visit' ? 'The visit was moved' : 'The next plan was moved');
      onChanged();
    } catch (e) {
      setMoveErr(errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Dialog open={!!v && !editFor} maxWidth="sm" fullWidth onClose={onClose}>
        {v && (
          <>
            <DialogTitle sx={{ pr: 6 }}>
              {purposeEmoji(v.purpose)} {v.customerName}
              <Chip size="small" label={purposeLabel(v.purpose)} sx={{ ml: 1 }} variant="outlined" />
              <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
            </DialogTitle>
            <DialogContent dividers>
              <Stack spacing={1}>
                <Typography variant="body2" color="text.secondary">{v.visitNo} · {formatDateTime(v.visitAt)}</Typography>
                {v.agencyName && <Typography variant="body2">🏢 {v.agencyName}</Typography>}
                {v.saleName && <Typography variant="body2">Sales: <StaffName name={v.saleName} userId={v.saleId} inline /></Typography>}
                {v.customerPhone && <Typography variant="body2">📞 {v.customerPhone}</Typography>}
                {v.note && <Typography variant="body2">📝 {v.note}</Typography>}
                {v.result && <Typography variant="body2">✅ Result: {v.result}</Typography>}
                {v.nextAction && <Typography variant="body2">➡️ Next plan: {v.nextAction}</Typography>}
                {v.nextVisitDate && (
                  <Typography variant="body2">
                    🔁 Next plan date: {formatDate(v.nextVisitDate)}{v.nextVisitTime ? ` ${v.nextVisitTime}` : ''}
                    {v.nextPlanStatus ? ` · ${nextPlanStatusLabel(v.nextPlanStatus)}` : ''}
                  </Typography>
                )}
                <Typography variant="body2" color="text.secondary">
                  Recorded by: {v.createdByName ? <StaffName name={v.createdByName} userId={v.createdById} inline size={20} /> : '-'} · {v.status === 'completed' ? 'Completed' : 'Checked In'}
                </Typography>
                {v.photos?.length > 0 && (
                  <>
                    <Divider sx={{ my: 1 }} />
                    <Typography variant="subtitle2">📷 Photos ({v.photos.length})</Typography>
                    <Grid container spacing={1}>
                      {v.photos.map((ph, i) => (
                        <Grid item xs={6} sm={4} key={i}>
                          <Box component="a" href={ph.url} target="_blank" rel="noreferrer"
                            sx={{ display: 'block', position: 'relative', pt: '100%', borderRadius: 1, overflow: 'hidden', border: '1px solid', borderColor: 'divider' }}>
                            <Box component="img" src={ph.url} alt={ph.name}
                              sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
                          </Box>
                        </Grid>
                      ))}
                    </Grid>
                  </>
                )}
              </Stack>

              {canEdit && (
                <Box sx={{ mt: 2, p: 1.5, border: '1px solid', borderColor: 'divider', borderRadius: 1 }}>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }} flexWrap="wrap" useFlexGap>
                    <EventRepeatRoundedIcon fontSize="small" color="action" />
                    <Typography variant="subtitle2">Move date or time</Typography>
                    {hasNextPlan && (
                      <ToggleButtonGroup size="small" exclusive value={what} onChange={(_, w) => { if (w) setWhat(w); }} sx={{ ml: 'auto' }}>
                        <ToggleButton value="visit">The visit</ToggleButton>
                        <ToggleButton value="next_plan">The next plan</ToggleButton>
                      </ToggleButtonGroup>
                    )}
                  </Stack>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                    <TextField type="date" size="small" label="New date" value={date} onChange={(e) => setDate(e.target.value)}
                      InputLabelProps={{ shrink: true }} />
                    <TextField type="time" size="small" label={what === 'visit' ? 'New time' : 'New time (optional)'} value={time}
                      onChange={(e) => setTime(e.target.value)} InputLabelProps={{ shrink: true }} />
                    <Button variant="contained" onClick={move} disabled={saving}>{saving ? 'Moving…' : 'Move'}</Button>
                  </Stack>
                  {moveErr && <Alert severity="error" sx={{ mt: 1 }}>{moveErr}</Alert>}
                </Box>
              )}

              {/* comments with @mention, and a message that becomes a task - the visit's own chat */}
              <Box sx={{ mt: 2 }}><RecordChat type="office_visit" id={v.id} maxHeight={320} /></Box>
            </DialogContent>
            <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
              <Box sx={{ mr: 'auto' }}>
                <RecordActions r={{
                  link: `/office-visits?open=${encodeURIComponent(v.id)}`, openLabel: 'Open in Office Visits',
                  agencyId: v.agencyId, agencyName: v.agencyName, leadId: v.leadId, customerName: v.customerName, dealId: v.bookingId,
                }} />
              </Box>
              {canEdit && <Button variant="outlined" onClick={() => setEditFor(v)}>Edit</Button>}
              <Button onClick={onClose}>Close</Button>
            </DialogActions>
          </>
        )}
      </Dialog>

      {/* Update: the Office Visit form itself, with its edit history and the same chat */}
      <OfficeVisitDialog
        open={!!editFor}
        editFor={editFor}
        onClose={() => setEditFor(null)}
        onSaved={() => {
          const id = editFor?.id;
          setEditFor(null);
          onChanged();
          if (id) officeVisitsApi.get(id).then(setV).catch(() => onClose());
        }}
      />
    </>
  );
}
