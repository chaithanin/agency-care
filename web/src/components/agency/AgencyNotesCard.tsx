import { useEffect, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Paper, Stack, TextField, Typography } from '@mui/material';
import { api, errMsg, refusalMsg } from '../../api/client';
import { formatDateTime } from '../../utils/format';

interface Note { id: string; body: string; createdByName?: string | null; createdAt: string }

/**
 * Notes on an agency, written on its page and shown in red so a warning is not missed
 * (owner, 2026-12-12: "add NOTES to an agency, in red"). Newest first; a note is added, not edited.
 * Who may write follows the rule for editing the agency; the server decides.
 */
export default function AgencyNotesCard({ agencyId }: { agencyId: string }) {
  const [rows, setRows] = useState<Note[] | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    api.get<Note[]>(`/agencies/${agencyId}/notes`)
      .then((r) => { if (alive) setRows(Array.isArray(r.data) ? r.data : []); })
      .catch((e) => { if (alive) { setRefusal(refusalMsg(e)); setRows([]); } });
    return () => { alive = false; };
  }, [agencyId]);

  const add = async () => {
    const body = text.trim();
    if (!body) return;
    setSaving(true); setError('');
    try {
      const r = await api.post<Note>(`/agencies/${agencyId}/notes`, { body });
      setRows((cur) => [r.data, ...(cur ?? [])]);
      setText('');
    } catch (e) { setError(errMsg(e)); } finally { setSaving(false); }
  };

  if (!rows) return <Paper sx={{ p: 2 }}><Box sx={{ textAlign: 'center', py: 2 }}><CircularProgress size={22} /></Box></Paper>;
  if (refusal) return <Paper sx={{ p: 2 }}><Alert severity="info">{refusal}</Alert></Paper>;

  return (
    <Paper sx={{ p: 2 }} data-testid="agency-notes">
      <Typography variant="subtitle2" fontWeight={700} gutterBottom>Notes</Typography>
      {error && <Alert severity="error" sx={{ mb: 1 }}>{error}</Alert>}
      <TextField size="small" fullWidth multiline minRows={2} maxRows={6} value={text} placeholder="Write a note about this agency"
        onChange={(e) => setText(e.target.value)} inputProps={{ maxLength: 2000, 'aria-label': 'New note' }} />
      <Stack direction="row" justifyContent="flex-end" sx={{ mt: 1 }}>
        <Button size="small" variant="contained" onClick={add} disabled={saving || !text.trim()}>{saving ? 'Adding…' : 'Add note'}</Button>
      </Stack>
      {rows.length === 0 && (
        <Typography variant="caption" color="text.secondary">No notes yet.</Typography>
      )}
      {rows.map((n) => (
        <Box key={n.id} sx={{ mt: 1.25, pl: 1.25, borderLeft: 3, borderColor: 'error.main' }}>
          <Typography variant="body2" sx={{ color: 'error.main', fontWeight: 600, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{n.body}</Typography>
          <Typography variant="caption" sx={{ color: 'error.main' }}>
            {n.createdByName || 'Unknown'} · {formatDateTime(n.createdAt)}
          </Typography>
        </Box>
      ))}
    </Paper>
  );
}
