import { useEffect, useRef, useState } from 'react';
import {
  Alert, Autocomplete, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { api, errMsg } from '../../api/client';
import { teamRequestsApi, type TeamRequestSent } from '../../api/teamRequests';
import { toast } from '../toast';
import PendingAttachments from '../PendingAttachments';
import { TASK_TYPES } from '../../utils/taskTypes';

/**
 * A request about an agency, sent to several people at once (owner, 2026-11-26, Agency Approvals:
 * "add request option with notifications ... add few people assigned, they will get the
 * notification and task ... schedule"). Decision: a "New request" button that assigns several people.
 *
 * Each person gets a task of their own — not one task shared between them — so each can finish
 * theirs and the list shows who has not. The server makes them the way it makes every task, so the
 * assignment notification (in-app and LINE, per the notification switches) is the usual one, and who
 * may assign whom is its existing rule: a seller can assign only themselves, and the refusal says so.
 *
 * Until 2026-12-08 the page made those tasks itself and nothing said they were one request, so it
 * vanished on Send. Now they carry its id, and TeamRequestsList shows it.
 *
 * Pictures and files (requested 2026-12-03): chosen on the form, then attached to EACH person's
 * task once it exists - a task is already something a file can hang off (`task` in
 * attachments.rules.ts), and whoever created a task may attach to it. Each person opens their own
 * task and finds the photo there; nothing is stored on the request itself, because the request is
 * only those tasks. A file that fails is named, and can be attached again from the task.
 */
interface EmpOption { id: string; name: string; code: string }
interface AgencyOption { id: string; name?: string; code?: string }

export default function AgencyRequestDialog({ open, onClose, agency, onCreated }: {
  open: boolean;
  onClose: () => void;
  /** Preset when opened from an agency's row; otherwise the dialog asks for one. */
  agency?: { id: string; name: string } | null;
  /** Somebody was reached: show the list the request is now in. */
  onCreated: () => void;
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
  const [files, setFiles] = useState<File[]>([]);
  const requestId = useRef('');

  useEffect(() => {
    if (!open) return;
    setPicked(agency ? { id: agency.id, name: agency.name } : null);
    setPeople([]); setTitle(''); setDetails(''); setTag('other'); setDue(''); setPriority('medium'); setError('');
    setFiles([]);
    requestId.current = crypto.randomUUID();
    api.get<EmpOption[]>('/employees/options').then((r) => setEmployees(r.data ?? [])).catch(() => setEmployees([]));
    if (!agency) api.get<{ items: AgencyOption[] }>('/agencies/picker').then((r) => setAgencies(r.data?.items ?? [])).catch(() => setAgencies([]));
  }, [open, agency]);

  const target = agency ?? (picked ? { id: picked.id, name: picked.name ?? picked.code ?? '' } : null);
  const valid = !!target && !!title.trim() && people.length > 0;

  const send = async () => {
    if (!valid || !target) return;
    setSaving(true); setError('');
    let sent: TeamRequestSent;
    try {
      sent = await teamRequestsApi.send({
        requestId: requestId.current,
        agencyId: target.id,
        title: title.trim(),
        description: details.trim() || undefined,
        tag,
        priority,
        dueDate: due || undefined,
        assigneeIds: people.map((p) => p.id),
      });
    } catch (e) {
      setError(errMsg(e));
      setSaving(false);
      return;
    }
    // The tasks exist, so the pictures have something to hang off. A failed file never undoes a task:
    // the person has it and was notified, and the file is reported below.
    const filesFailed = new Set<string>();
    let fileError = '';
    for (const task of sent.tasks) {
      for (const f of files) {
        try {
          const fd = new FormData();
          fd.append('file', f);
          await api.post(`/attachments/task/${task.id}`, fd);
        } catch (e) {
          filesFailed.add(f.name);
          if (!fileError) fileError = errMsg(e);
        }
      }
    }
    setSaving(false);
    const reached = sent.tasks.length;
    const withFiles = files.length && !filesFailed.size
      ? `, with ${files.length} ${files.length === 1 ? 'file' : 'files'} attached`
      : '';
    toast.success(`Request sent to ${reached} ${reached === 1 ? 'person' : 'people'} — each has a task and a notification${withFiles}`);
    if (filesFailed.size) {
      toast.error(`Could not attach ${[...filesFailed].join(', ')}: ${fileError}. Open the task to attach it again.`);
    }
    onCreated();
    if (!sent.failed.length) { onClose(); return; }
    // keep only the people it did not reach: pressing Send again adds them to the same request
    const missed = people.filter((p) => sent.failed.some((f) => f.employeeId === p.id));
    setPeople(missed);
    setError(`Not sent to ${missed.map((p) => p.name).join(', ')}: ${sent.failed[0].error}`);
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
          <PendingAttachments files={files} onChange={setFiles} label="Pictures and files" />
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
