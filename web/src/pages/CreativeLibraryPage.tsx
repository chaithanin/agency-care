import { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid, Link, MenuItem, Paper, Stack, TextField,
  ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import LoadError from '../components/LoadError';
import { usePageState } from '../hooks/usePageState';
import { toast } from '../components/toast';
import Attachments from '../components/Attachments';

/**
 * Marketing → Creative Library (2026-11-27, Meta Ads Management Center phase 5).
 *
 * Images, videos and ad copy in Thai and English, kept once and used in many drafts. A new version
 * replaces the old one in the list; a draft that used the old one keeps it, because a draft is
 * approved for exactly what it shows. The AI helper only fills the form - nothing is saved until
 * Save is pressed - and is told never to invent prices, promotions or units.
 */
interface Creative {
  id: string; name: string; kind: string; language: string | null; project: string | null; headline: string | null; body: string | null;
  description: string | null; tags: string[]; version: number; createdBy: string; updatedAt: string;
  files: { id: string; name: string; contentType: string | null }[];
  usedIn: { id: string; name: string; state: string }[];
}
interface Form { id?: string; asVersion?: boolean; name: string; kind: string; language: string; project: string; headline: string; body: string; description: string; tags: string }

const LANG: Record<string, string> = { th: 'Thai', en: 'English', zh: 'Chinese', ru: 'Russian', other: 'Other' };
const blank: Form = { name: '', kind: 'image', language: 'th', project: '', headline: '', body: '', description: '', tags: '' };
const formOf = (c: Creative, asVersion = false): Form => ({
  id: c.id, asVersion, name: c.name, kind: c.kind, language: c.language ?? '', project: c.project ?? '',
  headline: c.headline ?? '', body: c.body ?? '', description: c.description ?? '', tags: c.tags.join(', '),
});

export default function CreativeLibraryPage() {
  const [kind, setKind] = usePageState('creatives.kind', 'all', { url: 'kind' });
  const [search, setSearch] = usePageState('creatives.q', '', { url: 'q' });
  const [data, setData] = useState<{ aiEnabled: boolean; creatives: Creative[] } | null>(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState<Form | null>(null);
  const [facts, setFacts] = useState('');
  const [busy, setBusy] = useState(false);
  const [filesFor, setFilesFor] = useState<Creative | null>(null);

  const load = useCallback(() => {
    setError('');
    api.get<{ aiEnabled: boolean; creatives: Creative[] }>('/marketing-center/creatives', { params: { kind: kind === 'all' ? undefined : kind, search: search || undefined } })
      .then((r) => setData(r.data)).catch((e) => setError(errMsg(e)));
  }, [kind, search]);
  useEffect(() => { const t = setTimeout(load, 300); return () => clearTimeout(t); }, [load]);

  const save = async () => {
    if (!form) return;
    setBusy(true);
    const body = { ...form, tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean), language: form.language || null };
    try {
      if (!form.id) await api.post('/marketing-center/creatives', body);
      else if (form.asVersion) await api.post(`/marketing-center/creatives/${form.id}/version`, body);
      else await api.patch(`/marketing-center/creatives/${form.id}`, body);
      toast.success(form.asVersion ? 'New version saved' : 'Saved');
      setForm(null); load();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  const suggest = async (action: string) => {
    if (!form) return;
    setBusy(true);
    try {
      const r = await api.post<{ suggestion: string }>('/marketing-center/creatives/suggest', { action, text: form.body, facts });
      setForm({ ...form, body: r.data.suggestion });
      toast.info('Suggestion put in the text. Check it, then Save.');
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} gap={1} mb={2}>
        <Box>
          <Typography variant="h5" fontWeight={700}>Creative Library</Typography>
          <Typography variant="body2" color="text.secondary">Images, videos and ad copy, kept once and used in many ad drafts.</Typography>
        </Box>
        <Button variant="contained" onClick={() => { setFacts(''); setForm({ ...blank }); }}>New creative</Button>
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} mb={2}>
        <ToggleButtonGroup size="small" exclusive value={kind} onChange={(_, v) => v && setKind(v)}>
          <ToggleButton value="all">All</ToggleButton>
          <ToggleButton value="image">Images</ToggleButton>
          <ToggleButton value="video">Videos</ToggleButton>
          <ToggleButton value="copy">Copy</ToggleButton>
        </ToggleButtonGroup>
        <TextField size="small" placeholder="Search name, text, project, tag" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 240 }} />
      </Stack>

      {error && <LoadError what="the creative library" error={error} onRetry={load} />}
      {!data && !error && <CircularProgress size={24} />}
      {data && !data.creatives.length && <Alert severity="info">Nothing here yet.</Alert>}
      <Grid container spacing={2}>
        {data?.creatives.map((c) => (
          <Grid item xs={12} sm={6} lg={4} key={c.id} sx={{ minWidth: 0 }}>
            <Paper variant="outlined" sx={{ p: 2, height: '100%', display: 'flex', flexDirection: 'column', gap: 1 }}>
              <Stack direction="row" gap={0.5} alignItems="center" flexWrap="wrap">
                <Typography fontWeight={700} sx={{ mr: 'auto', wordBreak: 'break-word' }}>{c.name}</Typography>
                <Chip size="small" label={c.kind} />
                {c.language && <Chip size="small" variant="outlined" label={LANG[c.language] ?? c.language} />}
                {c.version > 1 && <Chip size="small" variant="outlined" label={`v${c.version}`} />}
              </Stack>
              {c.headline && <Typography variant="body2" fontWeight={600}>{c.headline}</Typography>}
              {c.body && <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-wrap', display: '-webkit-box', WebkitLineClamp: 4, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{c.body}</Typography>}
              <Typography variant="caption" color="text.secondary">
                {c.files.length} file{c.files.length === 1 ? '' : 's'}{c.project ? ` · ${c.project}` : ''} · by {c.createdBy}
              </Typography>
              {!!c.usedIn.length && (
                <Typography variant="caption">
                  Used in: {c.usedIn.map((d, i) => <span key={d.id}>{i ? ', ' : ''}<Link component={RouterLink} to={`/marketing/drafts/${d.id}`}>{d.name}</Link></span>)}
                </Typography>
              )}
              <Stack direction="row" gap={0.5} mt="auto" flexWrap="wrap">
                <Button size="small" onClick={() => setFilesFor(c)}>Files</Button>
                <Button size="small" onClick={() => { setFacts(''); setForm(formOf(c)); }}>Edit</Button>
                <Button size="small" onClick={() => { setFacts(''); setForm(formOf(c, true)); }}>New version</Button>
                <Button size="small" color="inherit" disabled={busy}
                  onClick={() => api.post(`/marketing-center/creatives/${c.id}/archive`, { archived: true }).then(() => { toast.success('Archived'); load(); }).catch((e) => toast.error(errMsg(e)))}>Archive</Button>
              </Stack>
            </Paper>
          </Grid>
        ))}
      </Grid>

      <Dialog open={!!form} onClose={() => setForm(null)} fullWidth maxWidth="sm">
        <DialogTitle>{!form?.id ? 'New creative' : form.asVersion ? `New version of ${form.name}` : `Edit ${form.name}`}</DialogTitle>
        <DialogContent>
          {form && (
            <Stack gap={2} mt={1}>
              {form.id && !form.asVersion && <Alert severity="info">Editing changes this version in place. Use New version to keep this one as history.</Alert>}
              <TextField size="small" label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
                <TextField size="small" select fullWidth label="Kind" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
                  <MenuItem value="image">Image</MenuItem><MenuItem value="video">Video</MenuItem><MenuItem value="copy">Copy only</MenuItem>
                </TextField>
                <TextField size="small" select fullWidth label="Language" value={form.language} onChange={(e) => setForm({ ...form, language: e.target.value })}>
                  {Object.entries(LANG).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
                </TextField>
                <TextField size="small" fullWidth label="Project" value={form.project} onChange={(e) => setForm({ ...form, project: e.target.value })} />
              </Stack>
              <TextField size="small" label="Headline" value={form.headline} onChange={(e) => setForm({ ...form, headline: e.target.value })} inputProps={{ maxLength: 255 }} />
              <TextField size="small" label="Primary text" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} multiline minRows={4} inputProps={{ maxLength: 5000 }} />
              <TextField size="small" label="Description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} inputProps={{ maxLength: 255 }} />
              <TextField size="small" label="Tags (comma separated)" value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} />
              {data?.aiEnabled && (
                <Paper variant="outlined" sx={{ p: 1.5 }}>
                  <Typography variant="caption" fontWeight={700} display="block" mb={1}>AI helper (a suggestion only; it uses only the facts you give it)</Typography>
                  <TextField size="small" fullWidth label="Facts it may use (price, promotion, unit…)" value={facts} onChange={(e) => setFacts(e.target.value)} multiline maxRows={3} sx={{ mb: 1 }} />
                  <Stack direction="row" gap={0.5} flexWrap="wrap">
                    {[['write', 'Write from brief'], ['rewrite', 'Rewrite'], ['shorten', 'Shorten'], ['translate_en', 'To English'], ['translate_th', 'To Thai']].map(([a, l]) => (
                      <Button key={a} size="small" variant="outlined" disabled={busy || !form.body.trim()} onClick={() => suggest(a)}>{l}</Button>
                    ))}
                  </Stack>
                </Paper>
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setForm(null)}>Cancel</Button>
          <Button variant="contained" disabled={busy || !form?.name.trim()} onClick={save}>Save</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!filesFor} onClose={() => { setFilesFor(null); load(); }} fullWidth maxWidth="sm">
        <DialogTitle>{filesFor?.name} · files</DialogTitle>
        <DialogContent>{filesFor && <Attachments entity="creative_asset" id={filesFor.id} label="Images and videos" />}</DialogContent>
        <DialogActions><Button onClick={() => { setFilesFor(null); load(); }}>Done</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
