import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid, Paper, Stack, TextField, Typography } from '@mui/material';
import { api, errMsg } from '../../api/client';
import LoadError from '../../components/LoadError';
import { toast } from '../../components/toast';
import { formatDateTime } from '../../utils/format';

/**
 * Social Center → Templates (2026-11-27, phase 2). Reusable text - master, Facebook's, Instagram's -
 * hashtags and media. "Use" starts a new draft post from it; the template itself never changes.
 */
interface Template { id: string; name: string; body: string; facebookBody: string | null; instagramBody: string | null; hashtags: string | null; media: unknown[]; updatedAt: string }

export default function SocialTemplatesTab() {
  const nav = useNavigate();
  const [rows, setRows] = useState<Template[] | null>(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState<Partial<Template> | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { setError(''); api.get('/social-center/templates').then((r) => setRows(r.data.templates)).catch((e) => setError(errMsg(e))); }, []);
  useEffect(load, [load]);

  const save = async () => {
    if (!form) return;
    setBusy(true);
    try {
      if (form.id) await api.patch(`/social-center/templates/${form.id}`, form); else await api.post('/social-center/templates', form);
      toast.success('Saved'); setForm(null); load();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const use = async (id: string) => {
    try { const r = await api.post(`/social-center/posts/from-template/${id}`); nav(`/social-center/posts/${r.data.id}`); } catch (e) { toast.error(errMsg(e)); }
  };

  if (error) return <LoadError what="templates" error={error} onRetry={load} />;
  if (!rows) return <CircularProgress size={24} />;
  return (
    <Box>
      <Button variant="contained" sx={{ mb: 2 }} onClick={() => setForm({ name: '', body: '', facebookBody: '', instagramBody: '', hashtags: '' })}>New template</Button>
      {!rows.length && <Alert severity="info">No templates yet. Save one here, or from any post with Save as template.</Alert>}
      <Grid container spacing={2}>
        {rows.map((t) => (
          <Grid item xs={12} sm={6} lg={4} key={t.id} sx={{ minWidth: 0 }}>
            <Paper variant="outlined" sx={{ p: 2, height: '100%', display: 'flex', flexDirection: 'column', gap: 1 }}>
              <Typography fontWeight={700}>{t.name}</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-wrap', display: '-webkit-box', WebkitLineClamp: 4, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{t.body || '(no master text)'}</Typography>
              <Typography variant="caption" color="text.secondary">{[t.facebookBody && 'Facebook text', t.instagramBody && 'Instagram text', t.hashtags && 'hashtags', t.media.length && `${t.media.length} file(s)`].filter(Boolean).join(' · ') || 'Master text only'} · {formatDateTime(t.updatedAt)}</Typography>
              <Stack direction="row" gap={0.5} mt="auto">
                <Button size="small" variant="outlined" onClick={() => use(t.id)}>Use</Button>
                <Button size="small" onClick={() => setForm(t)}>Edit</Button>
                <Button size="small" color="inherit" onClick={() => api.patch(`/social-center/templates/${t.id}`, { archived: true }).then(() => { toast.success('Archived'); load(); }).catch((e) => toast.error(errMsg(e)))}>Archive</Button>
              </Stack>
            </Paper>
          </Grid>
        ))}
      </Grid>
      <Dialog open={!!form} onClose={() => setForm(null)} fullWidth maxWidth="sm">
        <DialogTitle>{form?.id ? `Edit ${form.name}` : 'New template'}</DialogTitle>
        <DialogContent>
          {form && (
            <Stack gap={2} mt={1}>
              <TextField size="small" label="Name" value={form.name ?? ''} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              <TextField label="Master text" multiline minRows={4} value={form.body ?? ''} onChange={(e) => setForm({ ...form, body: e.target.value })} />
              <TextField size="small" label="Facebook text (optional)" multiline minRows={2} value={form.facebookBody ?? ''} onChange={(e) => setForm({ ...form, facebookBody: e.target.value })} />
              <TextField size="small" label="Instagram text (optional)" multiline minRows={2} value={form.instagramBody ?? ''} onChange={(e) => setForm({ ...form, instagramBody: e.target.value })} />
              <TextField size="small" label="Hashtags" value={form.hashtags ?? ''} onChange={(e) => setForm({ ...form, hashtags: e.target.value })} />
            </Stack>
          )}
        </DialogContent>
        <DialogActions><Button onClick={() => setForm(null)}>Cancel</Button><Button variant="contained" disabled={busy || !form?.name?.trim()} onClick={save}>Save</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
