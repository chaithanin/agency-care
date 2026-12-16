import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, IconButton, MenuItem, Paper, Stack, Tab, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import { api, errMsg } from '../../api/client';
import { confirmAction } from '../confirm';
import LoadError from '../LoadError';
import { OnbTopic, OnbTopicList } from './types';

/**
 * The Onboarding checklist topics, kept by managers (owner, 2026-12-15, #44: "editable checklist
 * topics"). Add, rename, move up and down, make required or not, retire and restore.
 *
 * Every onboarding stores its ticks under a topic's key, and the key never changes: renaming keeps
 * every tick, retiring hides the topic and leaves its ticks where they are (restoring brings them
 * back). The server checks who may edit (`editChecklist`); everybody else is not offered this dialog.
 */
type Draft = { label: string; section: string; mandatory: boolean; phase: number };

export default function ChecklistTopicsDialog({ open, onClose, startPhase = 2 }: {
  open: boolean;
  /** `changed` = something was saved, so the caller reloads its checklist. */
  onClose: (changed: boolean) => void;
  startPhase?: number;
}) {
  const [data, setData] = useState<OnbTopicList | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const [phase, setPhase] = useState(startPhase);
  const [editing, setEditing] = useState<OnbTopic | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(() => {
    setLoadErr('');
    api.get<OnbTopicList>('/onboarding-checklist').then((r) => setData(r.data)).catch((e) => setLoadErr(errMsg(e)));
  }, []);
  useEffect(() => { if (open) { setChanged(false); setPhase(startPhase); load(); } }, [open, startPhase, load]);

  const run = async (fn: () => Promise<{ data: OnbTopicList }>) => {
    setBusy(true); setErr('');
    try { const r = await fn(); setData(r.data); setChanged(true); return true; }
    catch (e) { setErr(errMsg(e)); return false; }
    finally { setBusy(false); }
  };

  const rows = useMemo(() => (data?.topics ?? []).filter((t) => t.phase === phase), [data, phase]);
  const canEdit = !!data?.can.edit;

  /** Swap a topic with its neighbour: the whole phase is sent, in its new order. */
  const move = (i: number, by: -1 | 1) => {
    const ids = rows.map((r) => r.id);
    const j = i + by;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    void run(() => api.post<OnbTopicList>('/onboarding-checklist/order', { phase, ids }));
  };

  const retire = async (t: OnbTopic) => {
    if (!t.retired) {
      const ok = await confirmAction({
        title: `Retire "${t.label}"?`,
        message: 'It leaves the checklist of every onboarding and stops counting in their progress. The ticks already given to it are kept, and restoring it brings them back.',
        confirmLabel: 'Retire',
      });
      if (!ok) return;
    }
    void run(() => api.patch<OnbTopicList>(`/onboarding-checklist/${t.id}`, { retired: !t.retired }));
  };

  return (
    <Dialog open={open} onClose={() => onClose(changed)} fullWidth maxWidth="md">
      <DialogTitle fontWeight={800}>Checklist topics</DialogTitle>
      <DialogContent dividers>
        {loadErr ? <LoadError what="the checklist topics" error={loadErr} onRetry={load} /> : !data ? (
          <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box>
        ) : (
          <Stack spacing={1.5}>
            {err && <Alert severity="error" onClose={() => setErr('')}>{err}</Alert>}
            <Alert severity="info" variant="outlined">
              Changes apply to every onboarding. Renaming or moving a topic keeps the ticks already given to it;
              a retired topic leaves the checklist and the progress, and its ticks are kept in case it is restored.
              A new required topic counts in the progress of the onboardings still open.
            </Alert>
            <Tabs value={phase} onChange={(_, v) => setPhase(v)} variant="scrollable" allowScrollButtonsMobile>
              {data.phases.map((p) => {
                const n = data.topics.filter((t) => t.phase === p.no && !t.retired).length;
                return <Tab key={p.no} value={p.no} label={`${p.no}. ${p.name}${n ? ` (${n})` : ''}`} />;
              })}
            </Tabs>
            {rows.length === 0 && (
              <Typography variant="body2" color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>
                No checklist topics on this phase yet.
              </Typography>
            )}
            {rows.map((t, i) => (
              <Paper key={t.id} variant="outlined" sx={{ p: 1, opacity: t.retired ? 0.6 : 1 }}>
                <Stack direction="row" alignItems="center" spacing={1}>
                  {canEdit && (
                    <Stack>
                      <IconButton size="small" aria-label={`Move ${t.label} up`} disabled={busy || i === 0} onClick={() => move(i, -1)}>
                        <ArrowUpwardRoundedIcon sx={{ fontSize: 16 }} />
                      </IconButton>
                      <IconButton size="small" aria-label={`Move ${t.label} down`} disabled={busy || i === rows.length - 1} onClick={() => move(i, 1)}>
                        <ArrowDownwardRoundedIcon sx={{ fontSize: 16 }} />
                      </IconButton>
                    </Stack>
                  )}
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" fontWeight={600} sx={{ overflowWrap: 'anywhere', textDecoration: t.retired ? 'line-through' : 'none' }}>
                      {t.label}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">{t.section || 'No section'}</Typography>
                  </Box>
                  {t.mandatory && <Chip size="small" color="primary" variant="outlined" label="required" />}
                  {t.retired && <Chip size="small" label="Retired" />}
                  {canEdit && (
                    <>
                      <Tooltip title="Rename or change">
                        <span>
                          <IconButton size="small" aria-label={`Change ${t.label}`} disabled={busy} onClick={() => setEditing(t)}>
                            <EditRoundedIcon fontSize="small" />
                          </IconButton>
                        </span>
                      </Tooltip>
                      <Button size="small" color={t.retired ? 'primary' : 'warning'} disabled={busy} onClick={() => void retire(t)}>
                        {t.retired ? 'Restore' : 'Retire'}
                      </Button>
                    </>
                  )}
                </Stack>
              </Paper>
            ))}
            {canEdit && (
              <Box>
                <Button startIcon={<AddRoundedIcon />} disabled={busy} onClick={() => setAdding(true)}>Add topic</Button>
              </Box>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={() => onClose(changed)}>Close</Button>
      </DialogActions>

      {data && (adding || editing) && (
        <TopicForm
          topic={editing}
          phases={data.phases}
          sections={[...new Set(data.topics.filter((t) => t.phase === phase && t.section).map((t) => t.section as string))]}
          initial={editing
            ? { label: editing.label, section: editing.section ?? '', mandatory: editing.mandatory, phase: editing.phase }
            : { label: '', section: '', mandatory: false, phase }}
          busy={busy}
          onCancel={() => { setAdding(false); setEditing(null); }}
          onSave={async (d) => {
            const ok = await run(() => (editing
              ? api.patch<OnbTopicList>(`/onboarding-checklist/${editing.id}`, d)
              : api.post<OnbTopicList>('/onboarding-checklist', d)));
            if (ok) { setAdding(false); setEditing(null); setPhase(d.phase); }
          }}
        />
      )}
    </Dialog>
  );
}

function TopicForm({ topic, phases, sections, initial, busy, onCancel, onSave }: {
  topic: OnbTopic | null;
  phases: { no: number; name: string }[];
  sections: string[];
  initial: Draft;
  busy: boolean;
  onCancel: () => void;
  onSave: (d: Draft) => void;
}) {
  const [d, setD] = useState<Draft>(initial);
  const ready = d.label.trim().length > 0;
  return (
    <Dialog open onClose={busy ? undefined : onCancel} fullWidth maxWidth="sm">
      <DialogTitle fontWeight={800}>{topic ? 'Change topic' : 'Add topic'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label="Topic" required autoFocus value={d.label} inputProps={{ maxLength: 160 }}
            onChange={(e) => setD({ ...d, label: e.target.value })}
            helperText={topic ? 'Renaming keeps the ticks already given to this topic.' : ' '} />
          <TextField select label="Phase" value={d.phase} onChange={(e) => setD({ ...d, phase: Number(e.target.value) })}>
            {phases.map((p) => <MenuItem key={p.no} value={p.no}>{p.no}. {p.name}</MenuItem>)}
          </TextField>
          <TextField label="Section" value={d.section} inputProps={{ maxLength: 80, list: 'onboarding-topic-sections' }}
            onChange={(e) => setD({ ...d, section: e.target.value })}
            helperText="The heading it is listed under on the phase. Leave empty for none." />
          <datalist id="onboarding-topic-sections">
            {sections.map((s) => <option key={s} value={s} />)}
          </datalist>
          <FormControlLabel
            control={<Checkbox checked={d.mandatory} onChange={(e) => setD({ ...d, mandatory: e.target.checked })} />}
            label="Required: counts in the progress, and the onboarding cannot be completed without it" />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button variant="contained" disabled={busy || !ready}
          onClick={() => onSave({ ...d, label: d.label.trim(), section: d.section.trim() })}>
          {topic ? 'Save' : 'Add'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
