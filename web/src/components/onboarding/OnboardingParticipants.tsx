import { useEffect, useState } from 'react';
import {
  Alert, Autocomplete, Avatar, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import GroupAddIcon from '@mui/icons-material/GroupAdd';
import { api, errMsg } from '../../api/client';
import { OnbParticipant } from './types';
import { initialsOf } from '../PersonChip';
import { staffPhotoFor, useStaffPhotos } from '../../hooks/useStaffPhotos';

/**
 * Who else took part in this onboarding (FR13, 2026-10-12).
 *
 * The server half shipped first and had no caller, which is the state worth avoiding: an endpoint
 * nobody can reach reads as finished and is not. This is the caller.
 *
 * The rule it expresses, the same one visits already follow: an onboarding run by three sellers is
 * ONE onboarding with three participants, never three onboardings. `seller` - the primary
 * responsible person - is shown separately by the header above and is deliberately NOT offered
 * here, because the server strips them from the list anyway and offering them would invite a
 * silent no-op.
 *
 * Gated on `can.reassign`, the same capability `setParticipants` checks on the server. Everybody
 * else sees the names and no edit control, rather than a button that fails when pressed.
 */

type EmpOption = { id: string; name: string; code?: string };

export default function OnboardingParticipants({
  agencyId, participants, primarySellerId, canEdit, onSaved,
}: {
  agencyId: string;
  participants: OnbParticipant[];
  primarySellerId: string | null;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const photos = useStaffPhotos();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<EmpOption[]>([]);
  const [options, setOptions] = useState<EmpOption[]>([]);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open) return;
    setErr('');
    setPicked(participants.map((p) => ({
      id: p.employeeId,
      name: p.employee?.name ?? p.employeeId,
      code: p.employee?.code ?? undefined,
    })));
    api.get<EmpOption[]>('/employees/options', { params: { position: 'sales,closer' } })
      .then((r) => setOptions(Array.isArray(r.data) ? r.data : []))
      .catch(() => setOptions([]));
  }, [open, participants]);

  const save = async () => {
    setSaving(true); setErr('');
    try {
      await api.patch(`/agency-onboarding/${agencyId}/participants`, {
        participants: picked.map((p) => ({ employeeId: p.id })),
      });
      setOpen(false);
      onSaved();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  // The primary seller leads the session; they are not a participant in it.
  const selectable = options.filter((o) => o.id !== primarySellerId);

  return (
    <>
      <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
        <Typography variant="caption" color="text.secondary">Also took part:</Typography>
        {participants.length === 0 && (
          <Typography variant="caption" color="text.secondary">nobody else</Typography>
        )}
        {participants.map((p) => (
          <Chip
            key={p.employeeId}
            size="small"
            variant="outlined"
            label={p.employee?.name ?? p.employeeId}
            /* `employeeId` is the participant's EMPLOYEE id. */
            avatar={p.employee?.name
              ? <Avatar src={staffPhotoFor(photos, { employeeId: p.employeeId })} alt="">{initialsOf(p.employee.name)}</Avatar>
              : undefined}
          />
        ))}
        {canEdit && (
          <Tooltip title="Record who else took part in this onboarding">
            <Button size="small" startIcon={<GroupAddIcon />} onClick={() => setOpen(true)}>
              {participants.length ? 'Edit' : 'Add'}
            </Button>
          </Tooltip>
        )}
      </Stack>

      <Dialog open={open} onClose={saving ? undefined : () => setOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle sx={{ fontWeight: 800 }}>Who else took part</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            {err && <Alert severity="error" onClose={() => setErr('')}>{err}</Alert>}
            <Alert severity="info" variant="outlined">
              This stays ONE onboarding. It simply appears in each of their schedules and history too.
            </Alert>
            <Autocomplete
              multiple
              options={selectable}
              value={picked}
              onChange={(_, v) => setPicked(v as EmpOption[])}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              getOptionLabel={(o) => (o.code ? `${o.code} · ${o.name}` : o.name)}
              renderInput={(p) => (
                <TextField {...p} label="Participants"
                  helperText="The person responsible for the onboarding is listed separately and is not offered here." />
              )}
            />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setOpen(false)} disabled={saving}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
