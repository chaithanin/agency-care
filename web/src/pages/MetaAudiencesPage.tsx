import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid, MenuItem, Paper, Stack, Table, TableBody,
  TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import LoadError from '../components/LoadError';
import { toast } from '../components/toast';
import { useAuth } from '../auth/AuthContext';
import { can } from '../auth/roleAccess';
import { formatDateTime } from '../utils/format';

/**
 * Marketing Center → Audiences & Conversions (2026-11-27, Meta Ads Management Center phase 5).
 *
 * The two places customer data leaves Agency Care for Meta. Owner: only customers whose marketing
 * consent is ticked (on the customer's page), and only as hashes. Marketing defines an audience; a
 * manager sends it. The Conversions API sends each consenting customer's CRM stages every 30 minutes.
 */
interface Filter { pipeline: string; projects: string[]; channels: string[]; createdWithinDays: number | null }
interface Audience {
  id: string; name: string; accountId: string; kind: string; filter: Filter; metaAudienceId: string | null; sourceId: string | null;
  lastSyncedAt: string | null; lastCount: number | null; lastError: string | null; createdBy: string; lookalike: { country: string; ratio: number } | null;
}
interface List { writesDisabled: boolean; consentingCustomers: number; accounts: { id: string; name: string }[]; audiences: Audience[] }
interface Capi {
  dataset: { id: string; name: string } | null; disabled: string | null; consentingCustomers: number;
  stages: { stage: string; sent: number; failed: number }[];
  recent: { stage: string; status: string; eventTime: string; sentAt: string | null; error: string | null; attempts: number }[];
}

const blank = { name: '', accountId: '', pipeline: 'all', projects: '', channels: '', createdWithinDays: '' };
const filterText = (f: Filter) => [
  f.pipeline !== 'all' ? f.pipeline : 'everyone',
  f.projects.length ? `interested in ${f.projects.join(', ')}` : '',
  f.channels.length ? `from ${f.channels.join(', ')}` : '',
  f.createdWithinDays ? `added in the last ${f.createdWithinDays} days` : '',
].filter(Boolean).join(' · ');

export default function MetaAudiencesPage() {
  const { user } = useAuth();
  const manager = can(user, ['manager', 'super_admin']);
  const [list, setList] = useState<List | null>(null);
  const [capi, setCapi] = useState<Capi | null>(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState<typeof blank | null>(null);
  const [preview, setPreview] = useState<{ consenting: number; sendable: number } | null>(null);
  const [look, setLook] = useState<{ id: string; country: string; ratio: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError('');
    api.get<List>('/marketing-center/audiences').then((r) => setList(r.data)).catch((e) => setError(errMsg(e)));
    api.get<Capi>('/marketing-center/capi').then((r) => setCapi(r.data)).catch(() => setCapi(null));
  }, []);
  useEffect(load, [load]);

  const filterOf = (f: typeof blank) => ({
    pipeline: f.pipeline,
    projects: f.projects.split(',').map((x) => x.trim()).filter(Boolean),
    channels: f.channels.split(',').map((x) => x.trim()).filter(Boolean),
    createdWithinDays: f.createdWithinDays ? Number(f.createdWithinDays) : null,
  });
  useEffect(() => {
    if (!form) { setPreview(null); return; }
    const t = setTimeout(() => {
      api.post<{ consenting: number; sendable: number }>('/marketing-center/audiences/preview', { filter: filterOf(form) }).then((r) => setPreview(r.data)).catch(() => setPreview(null));
    }, 400);
    return () => clearTimeout(t);
  }, [form]);

  const act = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try { await fn(); toast.success(done); load(); } catch (e) { toast.error(errMsg(e)); load(); } finally { setBusy(false); }
  };

  return (
    <Box>
      <Typography variant="h5" fontWeight={700}>Audiences &amp; Conversions</Typography>
      <Typography variant="body2" color="text.secondary" mb={2}>
        Only customers whose marketing consent is ticked on their page are ever sent to Meta, and only as hashes.
        {list ? ` ${list.consentingCustomers.toLocaleString('en-US')} customers have consent now.` : ''}
      </Typography>
      {error && <LoadError what="audiences" error={error} onRetry={load} />}
      {list?.writesDisabled && <Alert severity="warning" sx={{ mb: 2 }}>Writing to Meta is switched off on the server; nothing is sent.</Alert>}

      <Grid container spacing={2}>
        <Grid item xs={12} lg={7} sx={{ minWidth: 0 }}>
          <Paper variant="outlined" sx={{ p: 2 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1.5}>
              <Typography variant="subtitle1" fontWeight={700}>Customer-list audiences</Typography>
              <Button size="small" variant="contained" onClick={() => setForm({ ...blank, accountId: list?.accounts[0]?.id ?? '' })}>New audience</Button>
            </Stack>
            {!list && !error && <CircularProgress size={22} />}
            {list && !list.audiences.length && <Typography variant="body2" color="text.secondary">No audiences yet.</Typography>}
            {list && !!list.audiences.length && (
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead><TableRow><TableCell>Audience</TableCell><TableCell>At Meta</TableCell><TableCell /></TableRow></TableHead>
                  <TableBody>
                    {list.audiences.map((a) => (
                      <TableRow key={a.id}>
                        <TableCell>
                          <Typography variant="body2" fontWeight={600}>{a.name}</Typography>
                          <Typography variant="caption" color="text.secondary">
                            {a.kind === 'lookalike' ? `Lookalike · ${a.lookalike?.country} ${Math.round((a.lookalike?.ratio ?? 0) * 100)}%` : filterText(a.filter)} · by {a.createdBy}
                          </Typography>
                          {a.lastError && <Typography variant="caption" color="error" display="block">{a.lastError}</Typography>}
                        </TableCell>
                        <TableCell>
                          {a.metaAudienceId ? <Chip size="small" color="success" label={a.lastCount != null ? `${a.lastCount.toLocaleString('en-US')} sent` : 'Created'} /> : <Chip size="small" label="Not sent" />}
                          {a.lastSyncedAt && <Typography variant="caption" color="text.secondary" display="block">{formatDateTime(a.lastSyncedAt)}</Typography>}
                        </TableCell>
                        <TableCell align="right">
                          {manager && a.kind === 'customer_list' && (
                            <Stack direction="row" gap={0.5} justifyContent="flex-end">
                              <Button size="small" disabled={busy || list.writesDisabled} onClick={() => act(() => api.post(`/marketing-center/audiences/${a.id}/sync`), 'Sent to Meta')}>{a.metaAudienceId ? 'Send again' : 'Send to Meta'}</Button>
                              {a.metaAudienceId && <Button size="small" disabled={busy || list.writesDisabled} onClick={() => setLook({ id: a.id, country: 'TH', ratio: '1' })}>Lookalike</Button>}
                            </Stack>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Box>
            )}
            {!manager && <Typography variant="caption" color="text.secondary" display="block" mt={1}>A manager sends an audience to Meta.</Typography>}
          </Paper>
        </Grid>

        <Grid item xs={12} lg={5} sx={{ minWidth: 0 }}>
          <Paper variant="outlined" sx={{ p: 2 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
              <Typography variant="subtitle1" fontWeight={700}>Conversions API</Typography>
              {manager && capi?.dataset && !capi.disabled && (
                <Button size="small" disabled={busy} onClick={() => act(() => api.post('/marketing-center/capi/run'), 'Sent what was due')}>Send now</Button>
              )}
            </Stack>
            <Typography variant="body2" color="text.secondary" mb={1.5}>
              Every 30 minutes: Lead, Viewing, Reservation and Purchase for consenting customers Meta brought, within Meta’s 7 days.
            </Typography>
            {capi && !capi.dataset && <Alert severity="info">No dataset is enabled. An administrator enables one on Settings → Meta.</Alert>}
            {capi?.disabled && <Alert severity="warning">Switched off on the server ({capi.disabled}).</Alert>}
            {capi?.dataset && <Typography variant="body2" mb={1}>Dataset: <b>{capi.dataset.name}</b></Typography>}
            {capi && (
              <Table size="small">
                <TableHead><TableRow><TableCell>Stage</TableCell><TableCell align="right">Sent</TableCell><TableCell align="right">Failed</TableCell></TableRow></TableHead>
                <TableBody>
                  {capi.stages.map((s) => (
                    <TableRow key={s.stage}><TableCell>{s.stage}</TableCell><TableCell align="right">{s.sent}</TableCell><TableCell align="right">{s.failed || '—'}</TableCell></TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {!!capi?.recent.some((r) => r.error) && (
              <Alert severity="error" sx={{ mt: 1.5 }}>Last refusal: {capi.recent.find((r) => r.error)?.error}</Alert>
            )}
          </Paper>
        </Grid>
      </Grid>

      <Dialog open={!!form} onClose={() => setForm(null)} fullWidth maxWidth="sm">
        <DialogTitle>New audience</DialogTitle>
        <DialogContent>
          {form && (
            <Stack gap={2} mt={1}>
              <TextField size="small" label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              <TextField size="small" select label="Ad account" value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value })}>
                {(list?.accounts ?? []).map((a) => <MenuItem key={a.id} value={a.id}>{a.name}</MenuItem>)}
              </TextField>
              <TextField size="small" select label="Who" value={form.pipeline} onChange={(e) => setForm({ ...form, pipeline: e.target.value })}>
                <MenuItem value="all">Everyone</MenuItem>
                <MenuItem value="lead">Leads</MenuItem>
                <MenuItem value="prospect">Prospects</MenuItem>
                <MenuItem value="customer">Customers (bought)</MenuItem>
              </TextField>
              <TextField size="small" label="Interested in projects (comma separated, optional)" value={form.projects} onChange={(e) => setForm({ ...form, projects: e.target.value })} />
              <TextField size="small" label="Online channel (comma separated, optional)" value={form.channels} onChange={(e) => setForm({ ...form, channels: e.target.value })} helperText="e.g. facebook, instagram, whatsapp" />
              <TextField size="small" type="number" label="Added in the last … days (optional)" value={form.createdWithinDays} onChange={(e) => setForm({ ...form, createdWithinDays: e.target.value })} />
              <Alert severity="info">
                {preview ? `${preview.consenting.toLocaleString('en-US')} consenting customers match; ${preview.sendable.toLocaleString('en-US')} have an email or phone Meta can match on.` : 'Counting…'}
                {' '}Customers without consent are never included.
              </Alert>
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setForm(null)}>Cancel</Button>
          <Button variant="contained" disabled={busy || !form?.name.trim() || !form?.accountId}
            onClick={() => form && act(async () => { await api.post('/marketing-center/audiences', { name: form.name, accountId: form.accountId, filter: filterOf(form) }); setForm(null); }, 'Audience saved. A manager sends it to Meta.')}>Save</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!look} onClose={() => setLook(null)} fullWidth maxWidth="xs">
        <DialogTitle>Lookalike audience</DialogTitle>
        <DialogContent>
          {look && (
            <Stack gap={2} mt={1}>
              <TextField size="small" label="Country (2 letters)" value={look.country} onChange={(e) => setLook({ ...look, country: e.target.value.toUpperCase().slice(0, 2) })} />
              <TextField size="small" select label="Size" value={look.ratio} onChange={(e) => setLook({ ...look, ratio: e.target.value })}>
                {[1, 2, 3, 5, 10].map((n) => <MenuItem key={n} value={String(n)}>{n}% of the country (1% = most similar)</MenuItem>)}
              </TextField>
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setLook(null)}>Cancel</Button>
          <Button variant="contained" disabled={busy}
            onClick={() => look && act(async () => { await api.post(`/marketing-center/audiences/${look.id}/lookalike`, { country: look.country, ratio: Number(look.ratio) / 100 }); setLook(null); }, 'Lookalike created at Meta')}>Create</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
