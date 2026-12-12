import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, List,
  ListItemButton, ListItemText, MenuItem, Stack, Tab, Tabs, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import { api, errMsg } from '../../api/client';
import { toast } from '../toast';
import { CALL_STATUSES, CAMPAIGN_RESPONSES, parsePastedRows } from '../../utils/callCampaigns';
import { GUEST_COUNT_MAX, empLabel, takesGuestCount, type EmpOption, type TaskCall, type TaskCustomer } from './types';

/**
 * The dialogs of a special task (owner's spec 2026-12-06, "Special Task - Grand Opening LOVE IT
 * SHOWROOM"): record or correct a call attempt, add customers to the list, reassign one. Every rule
 * is checked again by the server (special-task.service.ts); these only ask.
 */

/** "2026-12-06T14:05" in this browser's time, for a datetime-local field. */
function localInput(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ── Record / correct a call attempt ─────────────────────────────────────────

export function AttemptDialog({ campaignId, customer, call, employees, mayPickEmployee, onClose, onSaved }: {
  campaignId: string;
  /** Recording a new attempt on this listed customer… */
  customer?: TaskCustomer;
  /** …or correcting this attempt. */
  call?: TaskCall;
  /** For an admin recording on someone's behalf. */
  employees: EmpOption[];
  mayPickEmployee: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const editing = !!call;
  const [callStatus, setCallStatus] = useState(call?.callStatus ?? '');
  const [result, setResult] = useState(call?.result ?? '');
  // How many people are coming. A new attempt starts from the number already known for the customer,
  // so a reminder call that confirms again does not have to be told it twice.
  const knownGuests = call ? call.guestCount : customer?.guests ?? null;
  const [guests, setGuests] = useState(knownGuests != null ? String(knownGuests) : '');
  const askGuests = takesGuestCount(result);
  const guestsNum = Number(guests);
  const badGuests = askGuests && guests.trim() !== '' && (!/^\d+$/.test(guests.trim()) || guestsNum < 1 || guestsNum > GUEST_COUNT_MAX);
  const guestCount = askGuests && guests.trim() ? guestsNum : null;
  const [remark, setRemark] = useState(call?.remark ?? '');
  const [when, setWhen] = useState(localInput(call ? new Date(call.at) : new Date()));
  const [employeeId, setEmployeeId] = useState(customer?.assignedEmployeeId ?? '');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  // A call that came from the phone keeps the phone's time.
  const timeLocked = editing && call?.source === 'phone';
  const whenDate = new Date(when);
  const badWhen = !when || Number.isNaN(whenDate.getTime()) || whenDate.getTime() > Date.now() + 5 * 60_000;

  const save = async () => {
    setSaving(true); setErr('');
    try {
      if (call) {
        // A result that takes no headcount sends none: the server drops the number the attempt had.
        await api.patch(`/calls/campaigns/${campaignId}/attempts/${call.id}`, {
          callStatus, result: result || null, remark,
          ...(askGuests ? { guestCount } : {}),
          ...(timeLocked ? {} : { calledAt: whenDate.toISOString() }),
        });
        toast.success('Call attempt corrected');
      } else if (customer?.targetId) {
        await api.post(`/calls/campaigns/${campaignId}/targets/${customer.targetId}/attempts`, {
          callStatus, result: result || null, remark, calledAt: whenDate.toISOString(),
          ...(askGuests ? { guestCount } : {}),
          ...(mayPickEmployee && employeeId ? { employeeId } : {}),
        });
        toast.success(`Call to ${customer.name} recorded`);
      }
      onSaved();
    } catch (e) { setErr(errMsg(e)); } finally { setSaving(false); }
  };

  const who = call?.customerName ?? customer?.name ?? '';
  const phone = call?.phone ?? customer?.phone ?? '';
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{editing ? 'Correct the call attempt' : 'Record a call attempt'}</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
        <Stack spacing={2}>
          <Box>
            <Typography variant="subtitle1" fontWeight={700}>{who}</Typography>
            {phone && (
              <Stack direction="row" spacing={1} alignItems="center">
                <Typography variant="body2" color="text.secondary">{phone}</Typography>
                {!editing && <Button size="small" component="a" href={`tel:${phone}`}>Dial</Button>}
              </Stack>
            )}
          </Box>
          <Box>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.5 }}>Call status *</Typography>
            <ToggleButtonGroup exclusive size="small" value={callStatus} onChange={(_, v) => v && setCallStatus(v)}
              sx={{ flexWrap: 'wrap', gap: 0.5, '& .MuiToggleButton-root': { borderRadius: 1, border: 1, borderColor: 'divider' } }}>
              {CALL_STATUSES.map((s) => <ToggleButton key={s.key} value={s.key}>{s.label}</ToggleButton>)}
            </ToggleButtonGroup>
          </Box>
          <TextField select size="small" label="Invitation result" value={result} onChange={(e) => setResult(e.target.value)}>
            <MenuItem value="">No result yet</MenuItem>
            {CAMPAIGN_RESPONSES.map((r) => <MenuItem key={r.key} value={r.key}>{r.label}</MenuItem>)}
          </TextField>
          {askGuests && (
            <TextField size="small" label="People coming" type="number" value={guests} onChange={(e) => setGuests(e.target.value)}
              inputProps={{ min: 1, max: GUEST_COUNT_MAX, step: 1, inputMode: 'numeric' }}
              error={badGuests}
              helperText={badGuests
                ? `A whole number from 1 to ${GUEST_COUNT_MAX}`
                : result === 'confirmed'
                  ? 'Everyone coming, the customer included. Leave empty if they have not said.'
                  : 'If they come - shown as possible guests, not counted as coming'} />
          )}
          <TextField size="small" label="Remark" multiline minRows={2} value={remark} onChange={(e) => setRemark(e.target.value)}
            inputProps={{ maxLength: 2000 }} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <TextField size="small" fullWidth type="datetime-local" label="Call date and time" InputLabelProps={{ shrink: true }}
              value={when} onChange={(e) => setWhen(e.target.value)} disabled={timeLocked}
              error={!timeLocked && badWhen} helperText={timeLocked ? 'From the phone' : badWhen ? 'Not in the future' : ' '} />
            {mayPickEmployee && !editing && (
              <TextField select size="small" fullWidth label="Called by" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}
                helperText={customer?.assignedEmployeeId ? 'The assigned salesperson unless you change it' : 'Nobody chosen = you'}>
                <MenuItem value="">{customer?.assignedEmployeeId ? 'The assigned salesperson' : 'Me'}</MenuItem>
                {employees.map((e) => <MenuItem key={e.id} value={e.id}>{empLabel(e)}</MenuItem>)}
              </TextField>
            )}
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving || !callStatus || (!timeLocked && badWhen) || badGuests}>
          {saving ? 'Saving…' : editing ? 'Save' : 'Record the call'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ── Reassign one customer ───────────────────────────────────────────────────

export function ReassignDialog({ campaignId, customer, employees, onClose, onSaved }: {
  campaignId: string; customer: TaskCustomer; employees: EmpOption[]; onClose: () => void; onSaved: () => void;
}) {
  const [employeeId, setEmployeeId] = useState(customer.assignedEmployeeId ?? '');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => {
    setSaving(true); setErr('');
    try {
      await api.patch(`/calls/campaigns/${campaignId}/targets/${customer.targetId}`, { assignedEmployeeId: employeeId || null });
      toast.success('Reassigned');
      onSaved();
    } catch (e) { setErr(errMsg(e)); } finally { setSaving(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Who calls {customer.name}?</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
        <TextField select fullWidth size="small" label="Salesperson" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}
          helperText="Calls already made stay with whoever made them">
          <MenuItem value="">Not assigned</MenuItem>
          {employees.map((e) => <MenuItem key={e.id} value={e.id}>{empLabel(e)}</MenuItem>)}
        </TextField>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving || employeeId === (customer.assignedEmployeeId ?? '')}>{saving ? 'Saving…' : 'Save'}</Button>
      </DialogActions>
    </Dialog>
  );
}

// ── Add customers ───────────────────────────────────────────────────────────

interface LeadHit { id: string; name: string; phone?: string | null; agencyName?: string | null; ownerName?: string | null }
interface AddResult { added: number; duplicates: number; skipped: Array<{ row: number; reason: string }>; skippedCount: number }

export function AddCustomersDialog({ campaignId, employees, onClose, onSaved }: {
  campaignId: string; employees: EmpOption[]; onClose: () => void;
  /** Refresh the list behind the dialog; the dialog closes itself. */
  onSaved: () => void;
}) {
  const [mode, setMode] = useState<'crm' | 'paste' | 'owners'>('crm');
  const [assignTo, setAssignTo] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [outcome, setOutcome] = useState<AddResult | null>(null);

  // From the CRM: search, pick one by one.
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<LeadHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState<LeadHit[]>([]);
  useEffect(() => {
    if (mode !== 'crm' || q.trim().length < 2) { setHits([]); return; }
    let alive = true; setSearching(true);
    const t = setTimeout(() => {
      api.get<LeadHit[]>('/customer-leads', { params: { search: q.trim(), limit: 10 } })
        .then((r) => { if (alive) setHits(Array.isArray(r.data) ? r.data : []); })
        .catch(() => { if (alive) setHits([]); })
        .finally(() => { if (alive) setSearching(false); });
    }, 300);
    return () => { alive = false; clearTimeout(t); };
  }, [q, mode]);

  // Pasted from Excel or typed.
  const [pasted, setPasted] = useState('');
  const pastedRows = useMemo(() => parsePastedRows(pasted), [pasted]);

  // Every customer of the chosen salespeople.
  const [owners, setOwners] = useState<EmpOption[]>([]);

  const ready = mode === 'crm' ? picked.length > 0 : mode === 'paste' ? pastedRows.length > 0 : owners.length > 0;

  const save = async () => {
    setSaving(true); setErr(''); setOutcome(null);
    try {
      const r = mode === 'owners'
        ? await api.post<AddResult>(`/calls/campaigns/${campaignId}/targets/from-owners`, { employeeIds: owners.map((o) => o.id) })
        : await api.post<AddResult>(`/calls/campaigns/${campaignId}/targets`, {
          assignedEmployeeId: assignTo || null,
          rows: mode === 'crm' ? picked.map((p) => ({ customerLeadId: p.id })) : pastedRows,
        });
      setOutcome(r.data);
      if (r.data.added) toast.success(`${r.data.added} ${r.data.added === 1 ? 'customer' : 'customers'} added`);
      onSaved();
      if (!r.data.skippedCount) { onClose(); return; }
      // Some rows could not be read: keep the dialog open to show which (the list behind it is refreshed).
      setPicked([]); setPasted(''); setOwners([]);
    } catch (e) { setErr(errMsg(e)); } finally { setSaving(false); }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Add customers to call</DialogTitle>
      <DialogContent dividers>
        <Tabs value={mode} onChange={(_, v) => setMode(v)} sx={{ mb: 2 }} variant="scrollable">
          <Tab value="crm" label="From the CRM" />
          <Tab value="paste" label="Paste a list" />
          <Tab value="owners" label="A salesperson's customers" />
        </Tabs>
        {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
        {outcome && outcome.skippedCount > 0 && (
          <Alert severity="warning" sx={{ mb: 1.5 }}>
            {outcome.added} added, {outcome.duplicates} already on the list, {outcome.skippedCount} not added:
            <Box component="ul" sx={{ m: 0, pl: 2.5, maxHeight: 140, overflowY: 'auto' }}>
              {outcome.skipped.map((s) => <li key={s.row}>Row {s.row}: {s.reason}</li>)}
            </Box>
          </Alert>
        )}

        {mode === 'crm' && (
          <Stack spacing={1.5}>
            <TextField size="small" autoFocus label="Search a customer" placeholder="Name or phone" value={q} onChange={(e) => setQ(e.target.value)}
              InputProps={{ endAdornment: searching ? <CircularProgress size={16} /> : undefined }} />
            {hits.length > 0 && (
              <List dense sx={{ border: 1, borderColor: 'divider', borderRadius: 1, maxHeight: 220, overflowY: 'auto', py: 0 }}>
                {hits.map((h) => {
                  const already = picked.some((p) => p.id === h.id);
                  return (
                    <ListItemButton key={h.id} disabled={already} onClick={() => setPicked([...picked, h])}>
                      <ListItemText primary={h.name} secondary={[h.phone, h.agencyName, h.ownerName && `Owner: ${h.ownerName}`].filter(Boolean).join(' · ')} />
                      {already && <Typography variant="caption">Added</Typography>}
                    </ListItemButton>
                  );
                })}
              </List>
            )}
            {picked.length > 0 && (
              <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                {picked.map((p) => <Chip key={p.id} size="small" label={p.name} onDelete={() => setPicked(picked.filter((x) => x.id !== p.id))} />)}
              </Stack>
            )}
          </Stack>
        )}

        {mode === 'paste' && (
          <Stack spacing={1}>
            <TextField multiline minRows={6} maxRows={14} fullWidth value={pasted} onChange={(e) => setPasted(e.target.value)}
              placeholder={'Somchai Jaidee, 0812345678, S012\nSuda Rakdee\t0898765432\tSuda'} />
            <Typography variant="caption" color="text.secondary">
              One customer per line: name, phone, and optionally the salesperson's code or name - copied from Excel or separated by commas.
              {pastedRows.length > 0 && ` ${pastedRows.length} ${pastedRows.length === 1 ? 'line' : 'lines'}.`}
            </Typography>
          </Stack>
        )}

        {mode === 'owners' && (
          <Stack spacing={1}>
            <Autocomplete multiple size="small" options={employees} value={owners} onChange={(_, v) => setOwners(v)}
              getOptionLabel={(o: EmpOption) => empLabel(o)} isOptionEqualToValue={(a: EmpOption, b: EmpOption) => a.id === b.id}
              renderInput={(p) => <TextField {...p} label="Salespeople" placeholder="Pick one or more" />} />
            <Typography variant="caption" color="text.secondary">
              Adds every CRM customer these salespeople own that has a phone number, each assigned to its own salesperson.
              Customers already on the list are skipped.
            </Typography>
          </Stack>
        )}

        {mode !== 'owners' && (
          <TextField select fullWidth size="small" label="Assign to" value={assignTo} onChange={(e) => setAssignTo(e.target.value)} sx={{ mt: 2 }}
            helperText={mode === 'paste' ? 'For lines with no salesperson of their own' : 'Who calls them'}>
            <MenuItem value="">Not assigned yet</MenuItem>
            {employees.map((e) => <MenuItem key={e.id} value={e.id}>{empLabel(e)}</MenuItem>)}
          </TextField>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>{outcome ? 'Close' : 'Cancel'}</Button>
        <Button variant="contained" onClick={save} disabled={saving || !ready}>{saving ? 'Adding…' : 'Add to the list'}</Button>
      </DialogActions>
    </Dialog>
  );
}
