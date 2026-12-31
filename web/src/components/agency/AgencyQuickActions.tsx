import { useState } from 'react';
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, MenuItem, Stack, TextField,
  Tooltip, Typography,
} from '@mui/material';
import AddTaskRoundedIcon from '@mui/icons-material/AddTaskRounded';
import DirectionsCarRoundedIcon from '@mui/icons-material/DirectionsCarRounded';
import PhoneRoundedIcon from '@mui/icons-material/PhoneRounded';
import { api, errMsg } from '../../api/client';
import AddTaskDialog from '../AddTaskDialog';
import AddVisitDialog from '../AddVisitDialog';
import { toast } from '../toast';
import CallCampaignFields, { NO_CAMPAIGN, campaignPayload, type CampaignValue } from '../CallCampaignFields';

/**
 * Task, visit and call, on every agency in the list (owner, 2026-12-05: "add button on each agency
 * to be able to assign task or visit or call, can press easily and create activities").
 *
 *  - **Task** opens the task form on this agency, so the task shows under the agency, on the
 *    assignee's calendar and in the agency matrix.
 *  - **Visit** opens Add information (Add Visit until 2026-12-29) with this agency filled in and locked.
 *  - **Call** dials the agency's number (on a phone) and records the call against the agency, with
 *    what was said - so it counts in the agency's calls and the call reports.
 *
 * Each one only opens a form: nothing is saved until the person saves it.
 */
export interface QuickAgency { id: string; name: string; phone?: string | null }

export default function AgencyQuickActions({ agency, onDone, size = 'small' }: {
  agency: QuickAgency;
  /** After something was saved - the list may want to reload its counts. */
  onDone?: () => void;
  size?: 'small' | 'medium';
}) {
  const [open, setOpen] = useState<null | 'task' | 'visit' | 'call'>(null);
  const close = () => setOpen(null);
  const done = () => { setOpen(null); onDone?.(); };

  return (
    <>
      <Stack direction="row" spacing={0.25} onClick={(e) => e.stopPropagation()}>
        <Tooltip title={`Add a task on ${agency.name}`}>
          <IconButton size={size} color="primary" aria-label={`Add a task on ${agency.name}`} onClick={() => setOpen('task')}>
            <AddTaskRoundedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <Tooltip title={`Add information about ${agency.name}: a visit, a call, a customer brought…`}>
          <IconButton size={size} color="primary" aria-label={`Add information about ${agency.name}`} onClick={() => setOpen('visit')}>
            <DirectionsCarRoundedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <Tooltip title={`Call ${agency.name}${agency.phone ? ` (${agency.phone})` : ''}`}>
          <IconButton size={size} color="primary" aria-label={`Call ${agency.name}`} onClick={() => setOpen('call')}>
            <PhoneRoundedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Stack>

      <AddTaskDialog
        open={open === 'task'} onClose={close} onCreated={done}
        agencyId={agency.id} originLabel={agency.name}
      />
      <AddVisitDialog open={open === 'visit'} agencyId={agency.id} onCancel={close} onSaved={done} />
      {open === 'call' && <AgencyCallDialog agency={agency} onClose={close} onSaved={done} />}
    </>
  );
}

const OUTCOMES = [
  { value: 'completed', label: 'Talked' },
  { value: 'missed', label: 'No answer' },
  { value: 'failed', label: 'Could not get through' },
];

/** Dial the agency, then say how it went. Saved as a call on this agency (`POST /calls`). */
export function AgencyCallDialog({ agency, onClose, onSaved }: { agency: QuickAgency; onClose: () => void; onSaved: () => void }) {
  const [number, setNumber] = useState(agency.phone ?? '');
  const [status, setStatus] = useState('completed');
  const [minutes, setMinutes] = useState('');
  const [note, setNote] = useState('');
  const [campaign, setCampaign] = useState<CampaignValue>(NO_CAMPAIGN);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const mins = minutes.trim() === '' ? null : Number(minutes);
  const badMinutes = mins !== null && (!Number.isFinite(mins) || mins < 0 || mins > 600);

  const save = async () => {
    setSaving(true); setErr('');
    try {
      await api.post('/calls', {
        direction: 'outbound', toNumber: number.trim() || undefined, agencyId: agency.id, status,
        durationSec: mins !== null && status === 'completed' ? Math.round(mins * 60) : undefined,
        note: note.trim() || undefined, provider: 'manual', ...campaignPayload(campaign),
      });
      toast.success(`Call with ${agency.name} recorded`);
      onSaved();
    } catch (e) { setErr(errMsg(e)); } finally { setSaving(false); }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth onClick={(e) => e.stopPropagation()}>
      <DialogTitle>Call {agency.name}</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Stack direction="row" spacing={1} alignItems="flex-start">
            <TextField size="small" fullWidth label="Number" value={number} onChange={(e) => setNumber(e.target.value)}
              helperText={agency.phone ? 'The agency’s number on record' : 'No number on record - type the one you called'} />
            <Button variant="contained" startIcon={<PhoneRoundedIcon />} disabled={!number.trim()}
              component="a" href={number.trim() ? `tel:${number.trim()}` : undefined} sx={{ whiteSpace: 'nowrap', mt: 0.25 }}>
              Dial
            </Button>
          </Stack>
          <Typography variant="caption" color="text.secondary">
            After the call, say how it went and save - it is recorded as a call with this agency.
          </Typography>
          <Stack direction="row" spacing={1.5}>
            <TextField select size="small" fullWidth label="How did it go" value={status} onChange={(e) => setStatus(e.target.value)}>
              {OUTCOMES.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
            </TextField>
            <TextField size="small" fullWidth label="Minutes" type="number" inputProps={{ min: 0, step: 1 }}
              disabled={status !== 'completed'} value={minutes} onChange={(e) => setMinutes(e.target.value)}
              error={badMinutes} helperText={badMinutes ? '0 to 600' : ' '} />
          </Stack>
          <CallCampaignFields value={campaign} onChange={setCampaign} />
          <TextField size="small" label="What was said" multiline minRows={3} value={note} onChange={(e) => setNote(e.target.value)}
            inputProps={{ maxLength: 2000 }} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving || badMinutes}>{saving ? 'Saving…' : 'Save the call'}</Button>
      </DialogActions>
    </Dialog>
  );
}
