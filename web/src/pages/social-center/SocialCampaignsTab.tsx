import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Paper, Stack, Switch, Table, TableBody, TableCell,
  TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { api, errMsg } from '../../api/client';
import LoadError from '../../components/LoadError';
import { toast } from '../../components/toast';
import { formatDate } from '../../utils/format';

/** Social Center → Campaigns (2026-11-27, phase 2): a name, a project and the dates it runs. Posts point at one. */
interface Campaign { id: string; name: string; project: string | null; description: string | null; startsOn: string | null; endsOn: string | null; archived: boolean; posts: number }
const day = (v: string | null | undefined) => (v ? v.slice(0, 10) : '');

export default function SocialCampaignsTab() {
  const [rows, setRows] = useState<Campaign[] | null>(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState<Partial<Campaign> | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { setError(''); api.get('/social-center/campaigns').then((r) => setRows(r.data.campaigns)).catch((e) => setError(errMsg(e))); }, []);
  useEffect(load, [load]);
  const save = async () => {
    if (!form) return;
    setBusy(true);
    const body = { ...form, startsOn: day(form.startsOn) || null, endsOn: day(form.endsOn) || null };
    try { if (form.id) await api.patch(`/social-center/campaigns/${form.id}`, body); else await api.post('/social-center/campaigns', body); toast.success('Saved'); setForm(null); load(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  if (error) return <LoadError what="campaigns" error={error} onRetry={load} />;
  if (!rows) return <CircularProgress size={24} />;
  return (
    <Box>
      <Button variant="contained" sx={{ mb: 2 }} onClick={() => setForm({ name: '', project: '', description: '', startsOn: '', endsOn: '' })}>New campaign</Button>
      {!rows.length && <Alert severity="info">No campaigns yet.</Alert>}
      {!!rows.length && (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow><TableCell>Campaign</TableCell><TableCell>Project</TableCell><TableCell>Runs</TableCell><TableCell align="right">Posts</TableCell><TableCell /></TableRow></TableHead>
            <TableBody>
              {rows.map((c) => (
                <TableRow key={c.id} hover sx={{ opacity: c.archived ? 0.6 : 1 }}>
                  <TableCell><Typography variant="body2" fontWeight={600}>{c.name}</Typography>{c.description && <Typography variant="caption" color="text.secondary">{c.description}</Typography>}</TableCell>
                  <TableCell>{c.project ?? '—'}</TableCell>
                  <TableCell>{c.startsOn ? formatDate(c.startsOn) : '—'} to {c.endsOn ? formatDate(c.endsOn) : '—'}{c.archived ? ' · archived' : ''}</TableCell>
                  <TableCell align="right">{c.posts}</TableCell>
                  <TableCell align="right"><Button size="small" onClick={() => setForm(c)}>Edit</Button></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      )}
      <Dialog open={!!form} onClose={() => setForm(null)} fullWidth maxWidth="xs">
        <DialogTitle>{form?.id ? `Edit ${form.name}` : 'New campaign'}</DialogTitle>
        <DialogContent>
          {form && (
            <Stack gap={2} mt={1}>
              <TextField size="small" label="Name" value={form.name ?? ''} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              <TextField size="small" label="Project" value={form.project ?? ''} onChange={(e) => setForm({ ...form, project: e.target.value })} />
              <TextField size="small" label="Description" value={form.description ?? ''} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              <Stack direction="row" gap={1}>
                <TextField size="small" type="date" label="Starts" InputLabelProps={{ shrink: true }} value={day(form.startsOn)} onChange={(e) => setForm({ ...form, startsOn: e.target.value })} />
                <TextField size="small" type="date" label="Ends" InputLabelProps={{ shrink: true }} value={day(form.endsOn)} onChange={(e) => setForm({ ...form, endsOn: e.target.value })} />
              </Stack>
              {form.id && <FormControlLabel control={<Switch checked={!!form.archived} onChange={(e) => setForm({ ...form, archived: e.target.checked })} />} label="Archived" />}
            </Stack>
          )}
        </DialogContent>
        <DialogActions><Button onClick={() => setForm(null)}>Cancel</Button><Button variant="contained" disabled={busy || !form?.name?.trim()} onClick={save}>Save</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
