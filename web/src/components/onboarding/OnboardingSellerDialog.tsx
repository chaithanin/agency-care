import { useEffect, useState } from 'react';
import {
  Alert, Autocomplete, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography,
} from '@mui/material';
import { api, errMsg } from '../../api/client';
import type { OnbDetail } from './types';

/**
 * Give the onboarding to another seller (owner, 2026-12-15, #44: "reassigning the seller").
 *
 * The route was there (`PATCH /agency-onboarding/:agencyId/seller`, AgencyOnboardingService.assignSeller)
 * with no button. It logs the change as History - "Assigned Seller", from one name to the other, like
 * every other seller change - moves the seller's open onboarding tasks and the plan task to the new
 * seller, and tells them. Offered to managers only (`can.reassign`); the server checks it again.
 */
type EmpOption = { id: string; name: string; code?: string };

export default function OnboardingSellerDialog({ agencyId, agencyName, current, onClose, onSaved }: {
  agencyId: string;
  agencyName: string;
  current: { id: string; name: string } | null;
  onClose: () => void;
  /** The onboarding as it is now: the PATCH answers with it. */
  onSaved: (d: OnbDetail) => void;
}) {
  const [options, setOptions] = useState<EmpOption[]>([]);
  const [picked, setPicked] = useState<EmpOption | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    api.get<EmpOption[]>('/employees/options', { params: { position: 'sales,closer' } })
      .then((r) => setOptions(Array.isArray(r.data) ? r.data : []))
      .catch(() => setOptions([]));
  }, []);

  const save = async () => {
    if (!picked) return;
    setSaving(true); setErr('');
    try {
      const r = await api.patch<OnbDetail>(`/agency-onboarding/${agencyId}/seller`, { employeeId: picked.id });
      onSaved(r.data);
    } catch (e) {
      setErr(errMsg(e));
      setSaving(false);
    }
  };

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle fontWeight={800}>{current ? 'Reassign the seller' : 'Assign a seller'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          {err && <Alert severity="error" onClose={() => setErr('')}>{err}</Alert>}
          <Typography variant="body2">
            {agencyName}: {current ? <>now with <b>{current.name}</b>.</> : 'nobody yet.'}
          </Typography>
          <Autocomplete
            options={options.filter((o) => o.id !== current?.id)}
            value={picked}
            onChange={(_, v) => setPicked(v)}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            getOptionLabel={(o) => (o.code ? `${o.code} · ${o.name}` : o.name)}
            renderInput={(p) => <TextField {...p} label="New seller" required autoFocus />}
          />
          <Alert severity="info" variant="outlined">
            The open onboarding tasks and the onboarding plan task move to the new seller, who is told.
            The change is kept in the History as Assigned Seller.
          </Alert>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={() => void save()} disabled={saving || !picked}>
          {saving ? 'Saving…' : current ? 'Reassign' : 'Assign'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
