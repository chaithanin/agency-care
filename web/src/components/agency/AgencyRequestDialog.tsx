import { useEffect, useState } from 'react';
import {
  Alert, Autocomplete, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { api, errMsg } from '../../api/client';
import { toast } from '../toast';
import { TASK_TYPES } from '../../utils/taskTypes';

/**
 * A request about an agency, sent to several people at once (owner, 2026-11-26, Agency Approvals:
 * "add request option with notifications ... add few people assigned, they will get the
 * notification and task ... schedule"). Decision: a "New request" button that assigns several people.
 *
 * Each person gets a task of their own — not one task shared between them — so each can finish
 * theirs and the list shows who has not. It goes through the ordinary `POST /tasks`, so the
 * assignment notification (in-app and LINE, per the notification switches) is the one every task
 * already sends, and who may assign whom is the server's existing rule: a seller can assign only
 * themselves, and the refusal says so.
 */
interface EmpOption { id: string; name: string; code: string }
interface AgencyOption { id: string; name?: string; code?: string }

export default function AgencyRequestDialog({ open, onClose, agency, onCreated }: {
  open: boolean;
  onClose: () => void;
  /** Preset when opened from an agency's row; otherwise the dialog asks for one. */
  agency?: { id: string; name: string } | null;
  onCreated?: () => void;
}) {
  const [agencies, setAgencies] = useState<AgencyOption[]>([]);
  const [picked, setPicked] = useState<AgencyOption | null>(null);
  const [employees, setEmployees] = useState<EmpOption[]>([]);
  const [people, setPeople] = useState<EmpOption[]>([]);
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [tag, setTag] = useState('other');
  const [due, setDue] = useState('');
  const [priority, setPriority] = useState('medium');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setPicked(agency ? { id: agency.id, name: agency.name } : null);
    setPeople([]); setTitle(''); setDetails(''); setTag('other'); setDue(''); setPriority('medium'); setError('');
    api.get<EmpOption[]>('/employees/options').then((r) => setEmployees(r.data ?? [])).catch(() => setEmployees([]));
    if (!agency) api.get<{ items: AgencyOption[] }>('/agencies/picker').then((r) => setAgencies(r.data?.items ?? [])).catch(() => setAgencies([]));
  }, [open, agency]);

  const target = agency ?? (picked ? { id: picked.id, name: picked.name ?? picked.code ?? '' } : null);
  const valid = !!target && !!title.trim() && people.length > 0;

  const send = async () => {
    if (!valid || !target) return;
    setSaving(true); setError('');
    const failed: string[] = [];
    let firstError = '';
    // one at a time, so a refusal names the person it was about
    for (const p of people) {
      try {
        await api.post('/tasks', {
          title: title.trim(),
          description: details.trim() || undefined,
          tag,
          priority,
          dueDate: due || undefined,
          agencyId: target.id,
          assignedToId: p.id,
        });
      } catch (e) {
        failed.push(p.name);
        if (!firstError) firstError = errMsg(e);
      }
    }
    setSaving(false);
    const sent = people.length - failed.length;
    if (sent) {
      toast.success(`Request sent to ${sent} ${sent === 1 ? 'person' : 'people'} — each has a task and a notification`);
      onCreated?.();
    }
    if (failed.length) {
      // keep only the people it did not reach, so pressing Send again does not duplicate the others
      setPeople((ps) => ps.filter((p) => failed.includes(p.name)));
      setError(`Not sent to ${failed.join(', ')}: ${firstError}`);
    } else {
      onClose();
    }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>New request{agency ? ` — ${agency.name}` : ''}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {!agency && (
            <Autocomplete options={agencies} value={picked} onChange={(_, v) => setPicked(v)}
              getOptionLabel={(a) => [a.name, a.code].filter(Boolean).join(' · ')}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              renderInput={(p) => <TextField {...p} label="Agency" required />} />
          )}
          <TextField label="Request" required value={title} onChange={(e) => setTitle(e.target.value)} autoFocus
            placeholder="e.g. Check the agreement documents" inputProps={{ maxLength: 200 }} />
          <TextField label="Details" multiline minRows={2} value={details} onChange={(e) => setDetails(e.target.value)} />
          <Autocomplete multiple options={employees} value={people} onChange={(_, v) => setPeople(v)}
            getOptionLabel={(e) => `${e.name} (${e.code})`} isOptionEqualToValue={(a, b) => a.id === b.id}
            renderInput={(p) => <TextField {...p} label="Assign to" required helperText="Each person gets their own task and a notification" />} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <TextField select label="Type" value={tag} onChange={(e) => setTag(e.target.value)} sx={{ flex: 1 }}>
              {TASK_TYPES.map((t) => <MenuItem key={t.key} value={t.key}>{t.label}</MenuItem>)}
            </TextField>
            <TextField select label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)} sx={{ width: { sm: 130 } }}>
              {['low', 'medium', 'high'].map((p) => <MenuItem key={p} value={p}>{p[0].toUpperCase() + p.slice(1)}</MenuItem>)}
            </TextField>
            <TextField type="date" label="Due date" value={due} onChange={(e) => setDue(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ flex: 1 }} />
          </Stack>
          {!due && (
            <Typography variant="caption" color="text.secondary">
              Without a due date the task is in each person's task list but not on their schedule or calendar.
            </Typography>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={send} disabled={!valid || saving}>
          {saving ? 'Sending…' : `Send to ${people.length || ''} ${people.length === 1 ? 'person' : 'people'}`.replace('  ', ' ')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
