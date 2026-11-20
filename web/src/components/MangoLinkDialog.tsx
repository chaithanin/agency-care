import { useEffect, useState } from 'react';
import {
  Alert, Autocomplete, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';

/**
 * Link a Mango agent to an agency in the register by hand (owner, 2026-11-20).
 *
 * For the names the register holds twice, and the ones it does not hold under the same spelling.
 * The link is kept by Mango's agent code, so every later upload uses it too.
 */

interface Option { id: string; code: string; name: string }

export default function MangoLinkDialog({ agent, onClose, onLinked }: {
  agent: { agentCode: string; name: string } | null;
  onClose: () => void;
  onLinked: () => void;
}) {
  const [q, setQ] = useState('');
  const [options, setOptions] = useState<Option[]>([]);
  const [picked, setPicked] = useState<Option | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (agent) { setQ(agent.name); setPicked(null); setError(null); } }, [agent]);

  useEffect(() => {
    if (!agent) return undefined;
    const t = setTimeout(() => {
      api.get<{ items: Option[] }>('/agencies/picker', { params: { q: q.trim() || undefined } })
        .then((r) => setOptions(r.data.items ?? []))
        .catch((e) => setError(errMsg(e)));
    }, 250);
    return () => clearTimeout(t);
  }, [q, agent]);

  const save = async () => {
    if (!agent || !picked) return;
    setBusy(true);
    try {
      await api.post('/agency-sales/links', { agentCode: agent.agentCode, agencyId: picked.id });
      onLinked();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!agent} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Link {agent?.name} to an agency</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" mb={2}>
          Mango agent {agent?.agentCode}. The link is kept for every later upload, and its sales count for the agency you pick.
        </Typography>
        <Autocomplete
          options={options}
          value={picked}
          onChange={(_, v) => setPicked(v)}
          inputValue={q}
          onInputChange={(_, v, reason) => { if (reason !== 'reset') setQ(v); }}
          filterOptions={(x) => x}
          getOptionLabel={(o) => `${o.name} (${o.code})`}
          isOptionEqualToValue={(a, b) => a.id === b.id}
          renderInput={(p) => <TextField {...p} label="Agency in the register" autoFocus />}
        />
        {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={!picked || busy}>Link</Button>
      </DialogActions>
    </Dialog>
  );
}
