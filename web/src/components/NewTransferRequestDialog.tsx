import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Autocomplete, Button, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import StaffName from './StaffName';

/**
 * Raise a transfer or share request for ANY agency (FR04, 2026-10-12).
 *
 * Before this, the only way to ask for an agency was `AgencyInfoDialog`, reachable from the Agency
 * Matrix and the Plans page, and it sent `{ agencyId, reason, kind }` with no destination. Two
 * things followed from that, and both were reported as "transfer is broken":
 *
 *   1. There was no way to FIND an agency. `GET /agencies` scopes a salesperson to the agencies
 *      already assigned to them, so the one agency they want - somebody else's - was the one
 *      thing they could not look up. `GET /agencies/options` exists for this.
 *
 *   2. There was no way to name a DESTINATION. The server accepts `toEmployeeId`; the old dialog
 *      never sent one, so `settleTo = dto.toEmployeeId || myEmployeeId(user)` meant every request
 *      said "give this to me". A manager could not move an agency between two other people, and an
 *      administrator with no linked employee record got "No target seller".
 *
 * Both are now explicit. The quick path in `AgencyInfoDialog` is left exactly as it was: asking for
 * the agency in front of you is still one click, and this dialog is for the case it cannot serve.
 */

export type AgencyOption = {
  id: string; code: string | null; name: string;
  alias: string | null; ownerId: string | null; ownerName: string | null;
  /**
   * false = somebody else's agency (owner, 2026-12-10): the server sends its id and name only, so
   * who holds it is unknown here, not "nobody".
   */
  inSight?: boolean;
};
type EmpOption = { id: string; name: string; code?: string };

export default function NewTransferRequestDialog({
  open, onClose, onCreated,
}: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const [agency, setAgency] = useState<AgencyOption | null>(null);
  const [agencyOpts, setAgencyOpts] = useState<AgencyOption[]>([]);
  const [agencyLoading, setAgencyLoading] = useState(false);
  const [toEmployee, setToEmployee] = useState<EmpOption | null>(null);
  const [empOpts, setEmpOpts] = useState<EmpOption[]>([]);
  const [kind, setKind] = useState<'transfer' | 'share'>('transfer');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const searchAgencies = useCallback((q: string) => {
    setAgencyLoading(true);
    api.get<AgencyOption[]>('/agencies/options', { params: q ? { q } : {} })
      .then((r) => setAgencyOpts(Array.isArray(r.data) ? r.data : []))
      .catch(() => setAgencyOpts([]))
      .finally(() => setAgencyLoading(false));
  }, []);

  useEffect(() => {
    if (!open) return;
    setAgency(null); setToEmployee(null); setKind('transfer'); setReason(''); setErr('');
    searchAgencies('');
    // Sales and closers are the people an agency can belong to.
    api.get<EmpOption[]>('/employees/options', { params: { position: 'sales,closer' } })
      .then((r) => setEmpOpts(Array.isArray(r.data) ? r.data : []))
      .catch(() => setEmpOpts([]));
  }, [open, searchAgencies]);

  /** The one case the server will refuse outright, caught here so the person is not sent to fail. */
  const sameOwner = !!(agency && toEmployee && agency.ownerId && agency.ownerId === toEmployee.id);

  const submit = async () => {
    if (!agency || !toEmployee) return;
    setSaving(true); setErr('');
    try {
      await api.post('/agency-transfers', {
        agencyId: agency.id,
        toEmployeeId: toEmployee.id,
        kind,
        reason: reason.trim() || undefined,
      });
      onCreated();
      onClose();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle sx={{ fontWeight: 800 }}>New transfer request</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          {err && <Alert severity="error" onClose={() => setErr('')}>{err}</Alert>}

          <Autocomplete
            options={agencyOpts}
            value={agency}
            loading={agencyLoading}
            onChange={(_, v) => setAgency(v)}
            onInputChange={(_, v, reason2) => { if (reason2 === 'input') searchAgencies(v); }}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            getOptionLabel={(o) => [o.code, o.name].filter(Boolean).join(' · ')}
            renderOption={(props, o) => (
              <li {...props} key={o.id}>
                <Stack>
                  <Typography variant="body2">{[o.code, o.name].filter(Boolean).join(' · ')}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {o.inSight === false
                      ? 'not one of yours'
                      : <>{o.alias ? `${o.alias} — ` : ''}{o.ownerName ? `currently ${o.ownerName}` : 'unassigned'}</>}
                  </Typography>
                </Stack>
              </li>
            )}
            renderInput={(p) => (
              <TextField {...p} label="Agency" required
                placeholder="Search by name, code, alias or phone"
                helperText="Your agencies by name, code, alias or phone; any other agency by its name or code"
                InputProps={{
                  ...p.InputProps,
                  endAdornment: (<>{agencyLoading ? <CircularProgress size={16} /> : null}{p.InputProps.endAdornment}</>),
                }} />
            )}
          />

          {agency && (
            <Alert severity="info" variant="outlined">
              {/* ownerId is the active assignment's Employee id (agency.service `options`) - an EMPLOYEE id. */}
              {agency.inSight === false
                ? 'Not one of your agencies, so who holds it is not shown here. The approver sees it.'
                : <>Main seller now: {agency.ownerName
                  ? <StaffName name={agency.ownerName} employeeId={agency.ownerId} inline variant="inherit" bold size={18} />
                  : <strong>nobody</strong>}</>}
            </Alert>
          )}

          <Autocomplete
            options={empOpts}
            value={toEmployee}
            onChange={(_, v) => setToEmployee(v)}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            getOptionLabel={(o) => (o.code ? `${o.code} · ${o.name}` : o.name)}
            renderInput={(p) => (
              <TextField {...p} label="Transfer to" required
                helperText="Who should hold it after approval — not necessarily you" />
            )}
          />

          {sameOwner && (
            <Alert severity="warning">That seller already holds this agency. Choose somebody else.</Alert>
          )}

          <Stack spacing={0.5}>
            <Typography variant="caption" color="text.secondary">Request type</Typography>
            <ToggleButtonGroup exclusive size="small" value={kind}
              onChange={(_, v) => { if (v) setKind(v); }}>
              <ToggleButton value="transfer">Transfer — new main seller</ToggleButton>
              <ToggleButton value="share">Share — add as co-seller</ToggleButton>
            </ToggleButtonGroup>
            {/* owner, 2026-12-22: a main seller and co-sellers; any number of co-sellers since 2026-12-28 */}
            <Typography variant="caption" color="text.secondary">
              {kind === 'transfer'
                ? 'The new person becomes the main seller; the co-sellers, if there are any, stay.'
                : 'The new person joins as a co-seller, beside the main seller and any co-sellers it has.'}
            </Typography>
          </Stack>

          <TextField label="Reason" value={reason} onChange={(e) => setReason(e.target.value)}
            multiline minRows={2}
            helperText="The approver sees this. A request without a reason is harder to approve." />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={submit}
          disabled={!agency || !toEmployee || sameOwner || saving}>
          {saving ? 'Sending…' : 'Send request'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
