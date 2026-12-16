import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, List, ListItem, ListItemText,
  Stack, TextField, Typography,
} from '@mui/material';
import { errMsg } from '../../api/client';
import { agencyRequestsApi, type RequestType } from '../../api/agencyRequests';
import LoadError from '../LoadError';
import { toast } from '../toast';

/** The longest name the server takes (api/src/agency-requests/agency-request-types.rules.ts). */
const NAME_MAX = 60;

/**
 * The types of agency request, for a manager to add and retire (owner, 2026-12-15: "more
 * categories ... custom types"). A General Request Support request may carry one, and the Agency
 * Requests list calls it by that name. Nothing is ever deleted: a retired type is no longer offered
 * on the form but still names the requests made with it, and Restore brings it back.
 *
 * The server decides who may change them (managers); the button that opens this is shown only to
 * them, and the server refuses anybody else whatever the page does.
 */
export default function RequestTypesDialog({ open, onClose, onChanged }: {
  open: boolean;
  onClose: () => void;
  /** A type was added, retired or restored: lists showing types reload. */
  onChanged?: () => void;
}) {
  const [types, setTypes] = useState<RequestType[] | null>(null);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError('');
    agencyRequestsApi.types()
      .then((d) => setTypes(d.types))
      .catch((e) => { setTypes((t) => t ?? []); setError(errMsg(e)); });
  }, []);
  useEffect(() => { if (open) { setName(''); load(); } }, [open, load]);

  const add = async () => {
    const n = name.replace(/\s+/g, ' ').trim();
    if (!n) return;
    setBusy(true);
    try {
      const t = await agencyRequestsApi.addType(n);
      toast.success(`"${t.name}" can now be chosen on a General Request Support request`);
      setName('');
      load();
      onChanged?.();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const setRetired = async (t: RequestType, retired: boolean) => {
    setBusy(true);
    try {
      await agencyRequestsApi.setTypeRetired(t.id, retired);
      toast.success(retired ? `"${t.name}" retired - it is no longer offered` : `"${t.name}" is offered again`);
      load();
      onChanged?.();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const inUse = (types ?? []).filter((t) => t.active).length;

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>Request types</DialogTitle>
      {busy && <LinearProgress />}
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Types for General Request Support requests, on top of the fixed kinds (team requests, advertising, materials and approvals). A retired type is no longer offered, and still names the requests made with it.
        </Typography>
        <Stack direction="row" spacing={1} sx={{ mb: 1.5 }}>
          <TextField size="small" fullWidth label="New type" value={name} onChange={(e) => setName(e.target.value)}
            inputProps={{ maxLength: NAME_MAX }} placeholder="e.g. Signboard"
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void add(); } }} />
          <Button variant="contained" onClick={add} disabled={busy || !name.trim()}>Add</Button>
        </Stack>
        {error && <LoadError what="the request types" error={error} compact onRetry={load} />}
        {types && types.length === 0 && !error && (
          <Alert severity="info">No types yet. Requests are listed as General support until one is added.</Alert>
        )}
        {types && types.length > 0 && (
          <>
            <Typography variant="caption" color="text.secondary">{inUse} in use{types.length > inUse ? `, ${types.length - inUse} retired` : ''}</Typography>
            <List dense disablePadding>
              {types.map((t) => (
                <ListItem key={t.id} disableGutters
                  secondaryAction={t.active
                    ? <Button size="small" color="warning" disabled={busy} onClick={() => setRetired(t, true)}>Retire</Button>
                    : <Button size="small" disabled={busy} onClick={() => setRetired(t, false)}>Restore</Button>}>
                  <ListItemText
                    primary={<Stack direction="row" spacing={0.75} alignItems="center">
                      <span>{t.name}</span>
                      {!t.active && <Chip size="small" variant="outlined" label="Retired" />}
                    </Stack>} />
                </ListItem>
              ))}
            </List>
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
