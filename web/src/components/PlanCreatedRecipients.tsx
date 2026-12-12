import { useCallback, useEffect, useMemo, useState } from 'react';
import { Autocomplete, Box, Button, Stack, TextField, Typography } from '@mui/material';
import { api, errMsg } from '../api/client';
import { toast } from './toast';
import { formatDate } from '../utils/format';

/**
 * Who is told when somebody enters a plan — under the "New Plan Entered" switch on the Notification
 * Center page (2026-12-12; the owner chose to pick the people here). Nobody is chosen at first, and
 * an empty list tells nobody. The server checks who may save (plan-created.service.ts).
 */

interface Person { id: string; name: string | null; active?: boolean }
interface Saved { userIds: string[]; people: Person[]; version: string; updatedAt: string | null; updatedBy: string | null; canEdit: boolean }

export default function PlanCreatedRecipients({ canControl }: { canControl: boolean }) {
  const [saved, setSaved] = useState<Saved | null>(null);
  const [users, setUsers] = useState<Person[]>([]);
  const [chosen, setChosen] = useState<Person[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(() => {
    setErr('');
    api.get<Saved>('/notifications/plan-created/recipients')
      .then((r) => { setSaved(r.data); setChosen(r.data.people); })
      .catch((e) => setErr(errMsg(e)));
  }, []);
  useEffect(() => {
    load();
    // names-only picker list, open to every signed-in user (`/users` is admin-only)
    api.get<Person[]>('/users/options').then((r) => setUsers(Array.isArray(r.data) ? r.data : [])).catch(() => setUsers([]));
  }, [load]);

  const editable = canControl && !!saved?.canEdit;
  const changed = useMemo(() => {
    const a = [...(saved?.userIds ?? [])].sort().join(',');
    const b = chosen.map((p) => p.id).sort().join(',');
    return a !== b;
  }, [saved, chosen]);

  const save = async () => {
    if (!saved) return;
    setBusy(true);
    try {
      await api.put('/notifications/plan-created/recipients', { userIds: chosen.map((p) => p.id), version: saved.version });
      toast.success(chosen.length ? `New plans: ${chosen.length} ${chosen.length === 1 ? 'person is' : 'people are'} told` : 'New plans: nobody is told');
      load();
    } catch (e) { toast.error(errMsg(e)); }
    finally { setBusy(false); }
  };

  if (err) return <Typography variant="caption" color="error.main" sx={{ display: 'block', mt: 1 }}>The people to tell could not be loaded: {err}</Typography>;
  if (!saved) return null;

  // the chosen people first, then everyone else who can sign in
  const options = [...chosen, ...users.filter((u) => !chosen.some((c) => c.id === u.id))];
  const gone = chosen.filter((p) => p.active === false);

  return (
    <Box sx={{ mt: 1, pt: 1, borderTop: '1px dashed', borderColor: 'divider' }}>
      <Typography variant="caption" fontWeight={700} sx={{ display: 'block', mb: 0.5 }}>Who is told</Typography>
      {editable ? (
        <Stack spacing={0.75}>
          <Autocomplete
            multiple size="small" options={options} value={chosen} disabled={busy}
            onChange={(_, v) => setChosen(v)}
            getOptionLabel={(o) => o.name ?? 'Unknown user'}
            isOptionEqualToValue={(o, v) => o.id === v.id}
            renderInput={(p) => <TextField {...p} placeholder={chosen.length ? '' : 'Nobody yet — choose people'} />}
          />
          {gone.length > 0 && (
            <Typography variant="caption" color="warning.main">
              {gone.map((p) => p.name ?? 'Unknown user').join(', ')} can no longer sign in — take them out before saving.
            </Typography>
          )}
          {changed && (
            <Stack direction="row" spacing={1}>
              <Button size="small" variant="contained" disabled={busy} onClick={save}>Save</Button>
              <Button size="small" disabled={busy} onClick={() => setChosen(saved.people)}>Cancel</Button>
            </Stack>
          )}
        </Stack>
      ) : (
        <Typography variant="caption" color="text.secondary">
          {saved.people.length ? saved.people.map((p) => p.name ?? 'Unknown user').join(', ') : 'Nobody yet'}
        </Typography>
      )}
      {saved.updatedAt && (
        <Typography variant="caption" color="text.disabled" sx={{ display: 'block', mt: 0.5 }}>
          Last changed{saved.updatedBy ? ` by ${saved.updatedBy}` : ''} on {formatDate(saved.updatedAt)}
        </Typography>
      )}
    </Box>
  );
}
