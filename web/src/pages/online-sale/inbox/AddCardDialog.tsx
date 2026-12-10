import { useEffect, useState } from 'react';
import { Alert, Autocomplete, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { api, errMsg } from '../../../api/client';
import { toast } from '../../../components/toast';
import { businessToday } from '../../../utils/today';
import { CHANNEL_NAME, spaceParams, type Channel, type InboxSpace, type Pipeline } from '../../../utils/inbox';

interface Found { customerId: string | null; chatId: string | null; name: string; detail: string | null; channel: Channel | null }
const keyOf = (p: Found) => p.customerId ?? p.chatId ?? '';

/** Put a customer, or a chat that has no customer yet, on the board. On the Agency Inbox's, a chat with an agency. */
export default function AddCardDialog({ space, pipeline, stageId, onClose, onAdded }: { space: InboxSpace; pipeline: Pipeline; stageId: string; onClose: () => void; onAdded: () => void }) {
  const agency = space === 'agency';
  const [person, setPerson] = useState<Found | null>(null);
  const [typed, setTyped] = useState('');
  const [options, setOptions] = useState<Found[]>([]);
  const [looking, setLooking] = useState(false);
  const [stage, setStage] = useState(stageId);
  const [followUpOn, setFollowUpOn] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const words = typed.trim();
  useEffect(() => {
    if (words.length < 2 || (person && words === person.name)) { setOptions([]); setLooking(false); return undefined; }
    let alive = true;
    setLooking(true);
    const t = window.setTimeout(() => {
      api.get<Found[]>('/online-sale/inbox/people', { params: { search: words, ...spaceParams(space) } })
        .then((r) => { if (alive) setOptions(r.data); }).catch((e) => { if (alive) setError(errMsg(e)); }).finally(() => { if (alive) setLooking(false); });
    }, 300);
    return () => { alive = false; window.clearTimeout(t); };
  }, [words, person, space]);

  const save = async () => {
    if (!person) return;
    setSaving(true); setError('');
    try {
      await api.post(`/online-sale/inbox/pipelines/${pipeline.id}/cards`, { customerId: person.customerId ?? undefined, chatId: person.chatId ?? undefined, stageId: stage, followUpOn: followUpOn || undefined }, { params: spaceParams(space) });
      toast.success(`${person.name} is on the board`);
      onAdded();
      onClose();
    } catch (e) { setError(errMsg(e)); setSaving(false); }
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Add {agency ? 'an agency chat' : 'a customer'} to {pipeline.name}</DialogTitle>
      <DialogContent>
        <Stack gap={2} pt={0.5}>
          {error && <Alert severity="error">{error}</Alert>}
          <Autocomplete options={options} value={person} onChange={(_, v) => setPerson(v)} inputValue={typed} onInputChange={(_, v) => setTyped(v)} filterOptions={(x) => x} loading={looking}
            getOptionLabel={(o) => o.name} isOptionEqualToValue={(a, b) => keyOf(a) === keyOf(b)} noOptionsText={words.length < 2 ? 'Type at least 2 letters' : 'Nobody found'}
            renderOption={(props, o) => (
              <li {...props} key={keyOf(o)}>
                <Stack minWidth={0}><Typography noWrap>{o.name}</Typography><Typography variant="caption" color="text.secondary" noWrap>{[o.detail, o.channel && (agency ? `${CHANNEL_NAME[o.channel]} chat` : `${CHANNEL_NAME[o.channel]} chat, no customer yet`)].filter(Boolean).join(', ') || 'Customer'}</Typography></Stack>
              </li>
            )}
            renderInput={(p) => <TextField {...p} autoFocus label={agency ? 'Agency chat' : 'Customer'} placeholder={agency ? 'Name or number' : 'Name, phone or email'} />} />
          <TextField select label="Stage" value={stage} onChange={(e) => setStage(e.target.value)}>
            {pipeline.stages.map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
          </TextField>
          <TextField type="date" label="Follow up on" value={followUpOn} onChange={(e) => setFollowUpOn(e.target.value)} InputLabelProps={{ shrink: true }} inputProps={{ min: businessToday() }} helperText="Optional. Left empty, the follow-up they already have stays" />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={!person || saving}>{saving ? 'Adding…' : 'Add'}</Button>
      </DialogActions>
    </Dialog>
  );
}
