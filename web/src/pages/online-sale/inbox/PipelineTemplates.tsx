import { useState } from 'react';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, MenuItem, Stack, TextField, Tooltip, Typography } from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { api, errMsg } from '../../../api/client';
import { confirmAction } from '../../../components/confirm';
import { toast } from '../../../components/toast';
import type { Pipeline } from '../../../utils/inbox';

const NEW = 'new';
interface Row { key: string; id?: string; name: string }
let seq = 0;
const row = (name = '', id?: string): Row => ({ key: id ?? `new-${++seq}`, id, name });
const rowsOf = (p?: Pipeline) => (p ? p.stages.map((s) => row(s.name, s.id)) : [row('New'), row('In progress'), row('Done')]);

/** The boards themselves: their names, and their stages in order. */
export default function PipelineTemplates({ pipelines, startId, onClose, onChanged }: {
  pipelines: Pipeline[]; startId: string | null; onClose: () => void; onChanged: (pick?: string) => Promise<void>;
}) {
  const first = pipelines.find((p) => p.id === startId) ?? pipelines[0];
  const [id, setId] = useState(first?.id ?? NEW);
  const [name, setName] = useState(first?.name ?? '');
  const [stages, setStages] = useState<Row[]>(rowsOf(first));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const saved = pipelines.find((p) => p.id === id);
  const changed = id === NEW ? !!name.trim() : name !== saved?.name || stages.length !== saved.stages.length || stages.some((s, i) => s.id !== saved.stages[i].id || s.name !== saved.stages[i].name);
  const mayLeave = async () => !changed || confirmAction({ title: 'Leave without saving?', message: 'The changes to this template are lost.', confirmLabel: 'Leave', destructive: true });
  const show = async (next: string) => {
    if (next === id || !(await mayLeave())) return;
    const p = pipelines.find((x) => x.id === next);
    setId(next); setName(p?.name ?? ''); setStages(rowsOf(p)); setError('');
  };
  const close = async () => { if (await mayLeave()) onClose(); };
  const swap = (i: number, j: number) => setStages((s) => { const n = [...s]; [n[i], n[j]] = [n[j], n[i]]; return n; });

  const save = async () => {
    setBusy(true); setError('');
    const body = { name, stages: stages.map((s) => ({ id: s.id, name: s.name })), was: saved?.stages.map((s) => s.id) };
    try {
      const { data } = id === NEW ? await api.post<Pipeline>('/online-sale/inbox/pipelines', body) : await api.put<Pipeline>(`/online-sale/inbox/pipelines/${id}`, body);
      await onChanged(data.id);
      toast.success('Template saved');
      onClose();
    } catch (e) { setError(errMsg(e)); setBusy(false); }
  };
  const remove = async () => {
    if (!saved || !(await confirmAction({ title: `Delete the template "${saved.name}"?`, message: 'Everybody’s place on this board is lost. The customers and their chats stay.', destructive: true }))) return;
    setBusy(true); setError('');
    try { await api.delete(`/online-sale/inbox/pipelines/${id}`); await onChanged(pipelines.find((p) => p.id !== id)?.id); toast.success('Template deleted'); onClose(); } catch (e) { setError(errMsg(e)); setBusy(false); }
  };

  return (
    <Dialog open onClose={close} fullWidth maxWidth="sm">
      <DialogTitle>Pipeline templates</DialogTitle>
      <DialogContent>
        <Stack gap={2} pt={0.5}>
          {error && <Alert severity="error">{error}</Alert>}
          <Stack direction="row" gap={1} alignItems="center">
            <TextField select label="Template" size="small" value={id} onChange={(e) => void show(e.target.value)} fullWidth>
              {pipelines.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
              {id === NEW && <MenuItem value={NEW}>New template</MenuItem>}
            </TextField>
            <Button startIcon={<AddRoundedIcon />} onClick={() => void show(NEW)} disabled={id === NEW} sx={{ flexShrink: 0 }}>New template</Button>
          </Stack>
          <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} inputProps={{ maxLength: 60 }} autoFocus={id === NEW} />
          <Stack gap={1} role="group" aria-label="Stages, in order">
            <Typography fontWeight={700}>Stages</Typography>
            {stages.map((s, i) => (
              <Stack key={s.key} direction="row" gap={0.25} alignItems="center">
                <TextField size="small" fullWidth value={s.name} onChange={(e) => setStages((all) => all.map((x) => (x.key === s.key ? { ...x, name: e.target.value } : x)))} inputProps={{ maxLength: 60, 'aria-label': `Stage ${i + 1}` }} />
                <Tooltip title="Move up"><span><IconButton size="small" disabled={i === 0} aria-label={`Move ${s.name || `stage ${i + 1}`} up`} onClick={() => swap(i, i - 1)}><ArrowUpwardRoundedIcon fontSize="small" /></IconButton></span></Tooltip>
                <Tooltip title="Move down"><span><IconButton size="small" disabled={i === stages.length - 1} aria-label={`Move ${s.name || `stage ${i + 1}`} down`} onClick={() => swap(i, i + 1)}><ArrowDownwardRoundedIcon fontSize="small" /></IconButton></span></Tooltip>
                <Tooltip title="Remove"><span><IconButton size="small" disabled={stages.length < 2} aria-label={`Remove ${s.name || `stage ${i + 1}`}`} onClick={() => setStages((all) => all.filter((x) => x.key !== s.key))}><CloseRoundedIcon fontSize="small" /></IconButton></span></Tooltip>
              </Stack>
            ))}
            <Button startIcon={<AddRoundedIcon />} onClick={() => setStages((all) => [...all, row()])} sx={{ alignSelf: 'flex-start' }}>Add Stage</Button>
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions>
        {saved && pipelines.length > 1 && <Button color="error" onClick={remove} disabled={busy} sx={{ mr: 'auto' }}>Delete template</Button>}
        <Button onClick={close}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !changed || !name.trim() || stages.some((s) => !s.name.trim())}>{busy ? 'Saving…' : 'Save'}</Button>
      </DialogActions>
    </Dialog>
  );
}
