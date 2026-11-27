import { useEffect, useState } from 'react';
import {
  Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Stack, Switch, TextField, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import { toast } from './toast';

/**
 * Online Sale phase 1 (owner, 2026-11-27): "Contacted" — how the customer was reached, a note,
 * and the next follow-up. The first one on a new online lead meets its 1-hour target.
 */
const METHODS: [string, string][] = [
  ['call', 'Phone call'], ['line', 'LINE'], ['whatsapp', 'WhatsApp'], ['email', 'Email'], ['sms', 'SMS'], ['meeting', 'Meeting'], ['note', 'Note only (not an answer)'],
];

/** `datetime-local` wants local wall time without a zone. */
function localInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export default function ContactLogDialog({ open, leadId, leadName, onClose, onSaved }: {
  open: boolean; leadId: string | null; leadName?: string | null; onClose: () => void; onSaved?: () => void;
}) {
  const [method, setMethod] = useState('call');
  const [note, setNote] = useState('');
  const [plan, setPlan] = useState(true);
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMethod('call'); setNote(''); setPlan(true);
    const tomorrow = new Date(Date.now() + 86_400_000); tomorrow.setHours(10, 0, 0, 0);
    setNext(localInput(tomorrow));
  }, [open]);

  const save = async () => {
    if (!leadId) return;
    setBusy(true);
    try {
      await api.post(`/customer-leads/${leadId}/contacts`, {
        method, note: note.trim() || undefined,
        nextFollowUpAt: plan ? (next ? new Date(next).toISOString() : undefined) : null,
      });
      toast.success('Contact recorded');
      onSaved?.(); onClose();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>Contacted{leadName ? ` — ${leadName}` : ''}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} mt={0.5}>
          <TextField select size="small" label="How" value={method} onChange={(e) => setMethod(e.target.value)}>
            {METHODS.map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
          </TextField>
          <TextField size="small" label={method === 'note' ? 'Note' : 'What was said (optional)'} value={note} onChange={(e) => setNote(e.target.value)}
            multiline minRows={2} inputProps={{ maxLength: 2000 }} required={method === 'note'} />
          <FormControlLabel control={<Switch checked={plan} onChange={(e) => setPlan(e.target.checked)} />} label="Plan the next follow-up" />
          {plan
            ? <TextField size="small" type="datetime-local" label="Next follow-up" value={next} onChange={(e) => setNext(e.target.value)} InputLabelProps={{ shrink: true }} />
            : <Typography variant="caption" color="text.secondary">No further follow-up: any follow-up date on this customer is cleared.</Typography>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || (method === 'note' && !note.trim())}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}
