import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Box, Paper, Stack, Typography, TextField, Button, IconButton, Chip, Divider,
  Dialog, DialogTitle, DialogContent, DialogActions, Link as MuiLink, CircularProgress, Alert, MenuItem,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import HistoryIcon from '@mui/icons-material/History';
import DeleteIcon from '@mui/icons-material/Delete';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { formatDate, formatDateTime } from '../utils/format';
import { ListSkeleton } from './Skeletons';
import LoadError from './LoadError';
import EmptyState from './EmptyState';
import { confirmAction } from './confirm';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useDraft } from '../hooks/useDraft';

interface Attachment { url: string; name?: string }
interface Log {
  id: string; authorId: string; authorName?: string;
  topic?: string; details?: string; customerNeeds?: string; result?: string;
  painPoint?: string; competitor?: string; interestLevel?: string;
  nextAction?: string; nextVisitDate?: string; attachments: Attachment[];
  editCount: number; createdAt: string; updatedAt: string;
}
interface Version { id: string; version: number; editorName?: string; snapshot: any; createdAt: string }

const emptyForm = {
  topic: '', details: '', customerNeeds: '', painPoint: '', competitor: '', interestLevel: '',
  result: '', nextAction: '', nextVisitDate: '', attachments: [] as Attachment[],
};
const INTEREST_LEVELS = [
  { key: 'hot', label: '🔥 Hot' }, { key: 'warm', label: '🌤 Warm' }, { key: 'cold', label: '❄️ Cold' },
];

export default function ConversationLogPanel({ visitPlanId, agencyId }: { visitPlanId?: string; agencyId?: string }) {
  const { user } = useAuth();
  const isAdmin = ['admin', 'super_admin'].includes(user?.role ?? '');
  const [logs, setLogs] = useState<Log[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [baseForm, setBaseForm] = useState(emptyForm);
  const formDirty = showForm && JSON.stringify(form) !== JSON.stringify(baseForm);
  const guard = useUnsavedGuard(formDirty);
  // Auto-save draft for NEW logs only (not while editing an existing one)
  const draft = useDraft<typeof emptyForm>(showForm && !editId ? `conversation-log-${visitPlanId ?? agencyId ?? 'none'}` : null, form, showForm && !editId);
  const [draftHandled, setDraftHandled] = useState(false);
  const showRestore = showForm && !editId && !draftHandled && !!draft.saved;
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [versionsFor, setVersionsFor] = useState<Log | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  const [aiBusy, setAiBusy] = useState(false);
  const [ai, setAi] = useState<{ summary: string; aiEnabled: boolean; note?: string } | null>(null);

  const load = useCallback(() => {
    if (!visitPlanId && !agencyId) return;
    setLoading(true);
    setLoadErr(null);
    const params: Record<string, string> = {};
    if (visitPlanId) params.visitPlanId = visitPlanId;
    else if (agencyId) params.agencyId = agencyId;
    api.get<Log[]>('/conversation-logs', { params })
      .then((r) => setLogs(r.data ?? [])).catch((e) => setLoadErr(errMsg(e))).finally(() => setLoading(false));
  }, [visitPlanId, agencyId]);
  useEffect(() => { load(); }, [load]);

  const canEdit = (l: Log) => isAdmin || l.authorId === user?.id;
  const upd = (k: keyof typeof form, v: any) => setForm((f) => ({ ...f, [k]: v }));

  const openNew = () => { setEditId(null); setForm(emptyForm); setBaseForm(emptyForm); setAi(null); setDraftHandled(false); setShowForm(true); };
  const openEdit = (l: Log) => {
    setEditId(l.id); setAi(null);
    const next = {
      topic: l.topic ?? '', details: l.details ?? '', customerNeeds: l.customerNeeds ?? '',
      painPoint: l.painPoint ?? '', competitor: l.competitor ?? '', interestLevel: l.interestLevel ?? '',
      result: l.result ?? '', nextAction: l.nextAction ?? '',
      nextVisitDate: l.nextVisitDate ? l.nextVisitDate.slice(0, 10) : '', attachments: l.attachments ?? [],
    };
    setForm(next); setBaseForm(next);
    setShowForm(true);
  };

  const runAiSummary = async () => {
    setAiBusy(true); setErr(''); setAi(null);
    try {
      const { data } = await api.post<{ summary: string; aiEnabled: boolean; note?: string }>(
        '/conversation-logs/ai-summary',
        { topic: form.topic, details: form.details, customerNeeds: form.customerNeeds, painPoint: form.painPoint, competitor: form.competitor },
      );
      setAi(data);
    } catch (e) { setErr(errMsg(e)); } finally { setAiBusy(false); }
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []); e.target.value = '';
    if (!files.length) return;
    setUploading(true); setErr('');
    try {
      for (const file of files) {
        const fd = new FormData(); fd.append('file', file);
        const { data } = await api.post<Attachment>('/conversation-logs/upload', fd);
        setForm((f) => ({ ...f, attachments: [...f.attachments, data] }));
      }
    } catch (e) { setErr(errMsg(e)); } finally { setUploading(false); }
  };

  const save = async () => {
    setSaving(true); setErr('');
    const payload = {
      ...form, nextVisitDate: form.nextVisitDate || undefined,
      visitPlanId: visitPlanId || undefined, agencyId: !visitPlanId ? agencyId : undefined,
    };
    try {
      if (editId) await api.patch(`/conversation-logs/${editId}`, payload);
      else await api.post('/conversation-logs', payload);
      if (!editId) draft.clear();
      setShowForm(false); load();
    } catch (e) { setErr(errMsg(e)); } finally { setSaving(false); }
  };

  const remove = async (id: string) => {
    if (!(await confirmAction({ title: 'Delete this conversation log?', message: "This can't be undone.", confirmLabel: 'Delete', destructive: true }))) return;
    try { await api.delete(`/conversation-logs/${id}`); load(); } catch (e) { setErr(errMsg(e)); }
  };

  const openHistory = async (l: Log) => {
    setVersionsFor(l); setVersions([]);
    try { const { data } = await api.get<Version[]>(`/conversation-logs/${l.id}/versions`); setVersions(data ?? []); }
    catch (e) { setErr(errMsg(e)); }
  };

  const closeForm = () => { if (formDirty && !editId) draft.clear(); setShowForm(false); };
  const fmt = (d?: string) => formatDateTime(d);
  const fmtDay = (d?: string) => formatDate(d);

  return (
    <Paper sx={{ p: 2, mb: 2 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
        <Typography variant="h6" fontWeight={700}>Conversation Log</Typography>
        <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={openNew}>Add</Button>
      </Stack>
      {err && <Alert severity="error" sx={{ mb: 1 }} onClose={() => setErr('')}>{err}</Alert>}

      {loading ? (
        <ListSkeleton rows={3} />
      ) : loadErr ? (
        <LoadError compact what="conversation logs" error={loadErr} onRetry={load} />
      ) : logs.length === 0 ? (
        <EmptyState title="No conversation logs yet" message="Add one after the meeting to record what was discussed." onCreate={openNew} createLabel="Add log" />
      ) : (
        <Stack spacing={1.5}>
          {logs.map((l) => (
            <Paper key={l.id} variant="outlined" sx={{ p: 1.5 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" fontWeight={700}>{l.topic || '(no topic)'}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {l.authorName || 'Unknown'} · {fmt(l.createdAt)}{l.editCount > 0 ? ` · edited ${l.editCount}×` : ''}
                  </Typography>
                </Box>
                <Stack direction="row" spacing={0.5}>
                  <IconButton size="small" title="History" aria-label="Edit history" onClick={() => openHistory(l)}><HistoryIcon fontSize="small" /></IconButton>
                  {canEdit(l) && <IconButton size="small" title="Edit" aria-label="Edit log" onClick={() => openEdit(l)}><EditIcon fontSize="small" /></IconButton>}
                  {canEdit(l) && <IconButton size="small" title="Delete" aria-label="Delete log" color="error" onClick={() => remove(l.id)}><DeleteIcon fontSize="small" /></IconButton>}
                </Stack>
              </Stack>
              <Stack spacing={0.3} mt={1}>
                {l.details && <Field label="Discussion" value={l.details} />}
                {l.customerNeeds && <Field label="Customer needs" value={l.customerNeeds} />}
                {l.painPoint && <Field label="Pain point" value={l.painPoint} />}
                {l.competitor && <Field label="Competitor" value={l.competitor} />}
                {l.interestLevel && <Field label="Interest" value={INTEREST_LEVELS.find((x) => x.key === l.interestLevel)?.label ?? l.interestLevel} />}
                {l.result && <Field label="Result" value={l.result} />}
                {l.nextAction && <Field label="Next action" value={l.nextAction} />}
                {l.nextVisitDate && <Field label="Next visit" value={fmtDay(l.nextVisitDate)} />}
              </Stack>
              {l.attachments?.length > 0 && (
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                  {l.attachments.map((a, i) => (
                    <Chip key={i} size="small" icon={<AttachFileIcon />} component={MuiLink} href={a.url} target="_blank" clickable label={a.name || `file ${i + 1}`} />
                  ))}
                </Stack>
              )}
            </Paper>
          ))}
        </Stack>
      )}

      {/* Add / Edit dialog */}
      <Dialog open={showForm} onClose={guard(closeForm)} maxWidth="sm" fullWidth>
        <DialogTitle>{editId ? 'Edit Conversation Log' : 'New Conversation Log'}</DialogTitle>
        <DialogContent dividers>
          {showRestore && (
            <Alert severity="info" sx={{ mb: 1.5 }}
              action={<>
                <Button color="inherit" size="small" onClick={() => { if (draft.saved) setForm(draft.saved); setDraftHandled(true); }}>Restore</Button>
                <Button color="inherit" size="small" onClick={() => { draft.clear(); setDraftHandled(true); }}>Discard</Button>
              </>}>
              You have an unsaved draft from before.
            </Alert>
          )}
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            <TextField label="Topic" size="small" value={form.topic} onChange={(e) => upd('topic', e.target.value)} fullWidth />
            <TextField label="Discussion details" size="small" multiline minRows={2} value={form.details} onChange={(e) => upd('details', e.target.value)} fullWidth />
            <TextField label="Customer needs" size="small" multiline minRows={2} value={form.customerNeeds} onChange={(e) => upd('customerNeeds', e.target.value)} fullWidth />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Pain point" size="small" value={form.painPoint} onChange={(e) => upd('painPoint', e.target.value)} fullWidth />
              <TextField label="Competitor" size="small" value={form.competitor} onChange={(e) => upd('competitor', e.target.value)} fullWidth />
              <TextField label="Interest" select size="small" value={form.interestLevel} onChange={(e) => upd('interestLevel', e.target.value)} sx={{ minWidth: 130 }}>
                <MenuItem value="">—</MenuItem>
                {INTEREST_LEVELS.map((l) => <MenuItem key={l.key} value={l.key}>{l.label}</MenuItem>)}
              </TextField>
            </Stack>

            {/* AI Summary */}
            <Box>
              <Button size="small" variant="outlined" startIcon={aiBusy ? <CircularProgress size={14} /> : <AutoAwesomeIcon />}
                onClick={runAiSummary} disabled={aiBusy || !(form.topic || form.details || form.customerNeeds)}>
                {aiBusy ? 'Summarising…' : 'AI Summary'}
              </Button>
              {ai && (
                <Alert severity={ai.aiEnabled ? 'success' : 'info'} sx={{ mt: 1 }} onClose={() => setAi(null)}
                  action={<Button size="small" onClick={() => { upd('result', ai.summary); setAi(null); }}>Use</Button>}>
                  <Typography variant="body2">{ai.summary}</Typography>
                  {ai.note && <Typography variant="caption" color="text.secondary">{ai.note}</Typography>}
                </Alert>
              )}
            </Box>

            <TextField label="Result / outcome" size="small" multiline minRows={2} value={form.result} onChange={(e) => upd('result', e.target.value)} fullWidth />
            <TextField label="Next action" size="small" value={form.nextAction} onChange={(e) => upd('nextAction', e.target.value)} fullWidth />
            <TextField label="Next appointment date" type="date" size="small" value={form.nextVisitDate} onChange={(e) => upd('nextVisitDate', e.target.value)} InputLabelProps={{ shrink: true }} sx={{ width: 220 }} />
            <Box>
              <Button size="small" variant="outlined" startIcon={uploading ? <CircularProgress size={14} /> : <AttachFileIcon />} onClick={() => fileRef.current?.click()} disabled={uploading}>
                Attach file/photo
              </Button>
              <input ref={fileRef} type="file" accept="image/*,application/pdf" multiple hidden onChange={onFile} />
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                {form.attachments.map((a, i) => (
                  <Chip key={i} size="small" label={a.name || `file ${i + 1}`} onDelete={() => upd('attachments', form.attachments.filter((_, j) => j !== i))} />
                ))}
              </Stack>
            </Box>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={guard(closeForm)}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={saving}>{saving ? 'Saving…' : (editId ? 'Save' : 'Create')}</Button>
        </DialogActions>
      </Dialog>

      {/* Version history dialog */}
      <Dialog open={!!versionsFor} onClose={() => setVersionsFor(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Edit history — {versionsFor?.topic || 'Conversation Log'}</DialogTitle>
        <DialogContent dividers>
          {versions.length === 0 ? (
            <Typography variant="body2" color="text.secondary">No versions.</Typography>
          ) : (
            <Stack spacing={1.5}>
              {versions.map((v) => (
                <Paper key={v.id} variant="outlined" sx={{ p: 1.25 }}>
                  <Typography variant="caption" fontWeight={700}>
                    v{v.version} {v.version === 0 ? '(created)' : '(edited)'} · {v.editorName || 'Unknown'} · {fmt(v.createdAt)}
                  </Typography>
                  <Divider sx={{ my: 0.5 }} />
                  <Stack spacing={0.3}>
                    {v.snapshot?.topic && <Field label="Topic" value={v.snapshot.topic} />}
                    {v.snapshot?.details && <Field label="Discussion" value={v.snapshot.details} />}
                    {v.snapshot?.customerNeeds && <Field label="Customer needs" value={v.snapshot.customerNeeds} />}
                    {v.snapshot?.result && <Field label="Result" value={v.snapshot.result} />}
                    {v.snapshot?.nextAction && <Field label="Next action" value={v.snapshot.nextAction} />}
                  </Stack>
                </Paper>
              ))}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setVersionsFor(null)}>Close</Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <Typography variant="body2">
      <Typography component="span" variant="caption" color="text.secondary">{label}: </Typography>
      {value}
    </Typography>
  );
}
