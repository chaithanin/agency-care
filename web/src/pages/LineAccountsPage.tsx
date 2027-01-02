import { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, AlertTitle, Avatar, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Link, MenuItem, Paper,
  Stack, Switch, Table, TableBody, TableCell, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import { api, errMsg } from '../api/client';
import LoadError from '../components/LoadError';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import { confirmAction } from '../components/confirm';
import { toast } from '../components/toast';
import { formatDateTime } from '../utils/format';
import { LINE_SECTIONS, sectionLabel } from '../utils/inbox';
import { ExportOnly } from '../auth/exportAccess';

/**
 * Settings → Integrations → LINE accounts (owner, 2026-12-10: "connect the Unified Inbox to the LINE
 * official accounts GTG Agency Support, RentalGlobalTopGrop and Premiereresidence", and each
 * building's juristic office). A manager types each account's channel secret and access token here;
 * the server checks them with LINE, keeps them encrypted and never sends them back, so this page only
 * ever knows whether each one is saved.
 *
 * These accounts only bring chats to the Unified Inbox. They have no bot, no rich menu and send nothing
 * by themselves. The main LINE account is set on the server and shown here for reference.
 */
interface Account {
  id: string; name: string; section: string; building: string | null; channelId: string | null;
  botUserId: string | null; botName: string | null; basicId: string | null; pictureUrl: string | null; enabled: boolean;
  secretSet: boolean; tokenSet: boolean; lastCheckedAt: string | null; lastCheckOk: boolean | null; lastCheckMessage: string | null; lastEventAt: string | null;
  webhookUrl: string; chats: number; createdAt: string; createdBy: string | null; updatedAt: string; updatedBy: string | null;
}
interface Overview {
  configured: boolean; missing: string[];
  main: { name: string | null; botUserId: string | null; section: string; tokenSet: boolean; secretSet: boolean; webhookUrl: string; chats: number };
  accounts: Account[];
}
interface Form { name: string; section: string; building: string; channelId: string; secret: string; token: string; enabled: boolean }
const EMPTY: Form = { name: '', section: 'other', building: '', channelId: '', secret: '', token: '', enabled: true };
const NOT_RECORDED = 'Not recorded';

function copy(url: string) {
  navigator.clipboard?.writeText(url).then(() => toast.success('Webhook URL copied'), () => toast.error('Could not copy. Select the address instead'));
}

function WebhookUrl({ url }: { url: string }) {
  return (
    <Stack direction="row" alignItems="center" gap={0.5} sx={{ minWidth: 0 }}>
      <Box component="span" sx={{ fontFamily: 'monospace', fontSize: 12, wordBreak: 'break-all' }}>{url}</Box>
      <ExportOnly><Tooltip title="Copy the webhook URL"><IconButton size="small" aria-label="Copy the webhook URL" onClick={() => copy(url)}><ContentCopyRoundedIcon sx={{ fontSize: 16 }} /></IconButton></Tooltip></ExportOnly>
    </Stack>
  );
}

const saved = (set: boolean, what: string) => <Chip size="small" variant="outlined" color={set ? 'success' : 'warning'} label={`${what}: ${set ? 'set' : 'not set'}`} />;

export default function LineAccountsPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; form: Form } | null>(null);

  const load = useCallback(() => {
    setError('');
    api.get<Overview>('/integrations/line-accounts').then((r) => setData(r.data)).catch((e) => setError(errMsg(e)));
  }, []);
  useEffect(load, [load]);

  const check = async (a: Account) => {
    setBusy(a.id);
    try {
      const r = await api.post<{ ok: boolean; message: string | null; botName?: string | null }>(`/integrations/line-accounts/${a.id}/check`, {}, { timeout: 60_000 });
      if (!r.data.ok) toast.error(r.data.message ?? 'LINE refused the token');
      else if (r.data.message) toast.warning(`LINE accepts the token (${r.data.botName ?? a.name}). ${r.data.message}`);
      else toast.success(`LINE accepts the token (${r.data.botName ?? a.name}), and sends its webhooks here`);
      load();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(null); }
  };
  const switchOn = async (a: Account, enabled: boolean) => {
    setBusy(a.id);
    try { await api.patch(`/integrations/line-accounts/${a.id}`, { enabled }); toast.success(enabled ? `${a.name} switched on` : `${a.name} switched off`); load(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(null); }
  };
  const remove = async (a: Account) => {
    const ok = await confirmAction({
      title: `Remove ${a.name}?`,
      message: 'Agency Care forgets this account, its secret and its token. Nothing at LINE is changed: take the Webhook URL out of LINE Developers too.',
      confirmLabel: 'Remove', destructive: true,
    });
    if (!ok) return;
    setBusy(a.id);
    try { await api.delete(`/integrations/line-accounts/${a.id}`); toast.success('Removed'); load(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(null); }
  };

  if (error) return <LoadError what="the LINE accounts" error={error} onRetry={load} />;
  if (!data) return <Stack alignItems="center" py={6}><CircularProgress /></Stack>;
  const m = data.main;

  return (
    <Box>
      <PageBreadcrumbs items={[{ label: 'Settings', to: '/settings' }, { label: 'LINE accounts' }]} />
      <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap" mb={0.5}>
        <Typography variant="h5" fontWeight={700} sx={{ flex: 1 }}>LINE accounts</Typography>
        <Button variant="contained" startIcon={<AddRoundedIcon />} disabled={!data.configured} onClick={() => setEditing({ id: null, form: EMPTY })}>Add a LINE account</Button>
      </Stack>
      <Typography variant="body2" color="text.secondary" mb={2}>
        The LINE official accounts whose chats come into the <Link component={RouterLink} to="/online-sale/inbox">Unified Inbox</Link>, each with its own tab and section.
        Their chats and groups are answered from the Inbox; these accounts have no bot, and send nothing by themselves.
      </Typography>

      {!data.configured && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          <AlertTitle>Cannot save LINE accounts yet</AlertTitle>
          Missing on the server: {data.missing.join(', ')}
        </Alert>
      )}

      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Typography fontWeight={700} mb={1}>Main account (set on the server)</Typography>
        <Table size="small">
          <TableBody>
            <TableRow><TableCell sx={{ width: 200, color: 'text.secondary' }}>Name at LINE</TableCell><TableCell>{m.name ?? NOT_RECORDED}</TableCell></TableRow>
            <TableRow><TableCell sx={{ color: 'text.secondary' }}>Section</TableCell><TableCell>{sectionLabel(m.section)}</TableCell></TableRow>
            <TableRow><TableCell sx={{ color: 'text.secondary' }}>Secret and token</TableCell><TableCell><Stack direction="row" gap={0.5} flexWrap="wrap">{saved(m.secretSet, 'Secret')}{saved(m.tokenSet, 'Token')}</Stack></TableCell></TableRow>
            <TableRow><TableCell sx={{ color: 'text.secondary' }}>Webhook URL</TableCell><TableCell><WebhookUrl url={m.webhookUrl} /></TableCell></TableRow>
            <TableRow><TableCell sx={{ color: 'text.secondary' }}>Chats in the Inbox</TableCell><TableCell>{m.chats.toLocaleString('en-US')}</TableCell></TableRow>
          </TableBody>
        </Table>
        <Typography variant="caption" color="text.secondary" display="block" mt={1}>
          The staff notification bot. Its people get its commands and menu. In a group or chat room it says nothing, and those chats are not kept in the Inbox.
        </Typography>
      </Paper>

      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Typography fontWeight={700} mb={1}>Connected accounts ({data.accounts.length})</Typography>
        {!data.accounts.length ? (
          <Typography variant="body2" color="text.secondary">None yet. Add each LINE official account with the button above.</Typography>
        ) : (
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>On</TableCell>
                  <TableCell>Account</TableCell>
                  <TableCell>Section</TableCell>
                  <TableCell>Secret and token</TableCell>
                  <TableCell>Last check</TableCell>
                  <TableCell>Last webhook</TableCell>
                  <TableCell>Webhook URL</TableCell>
                  <TableCell align="right">Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.accounts.map((a) => (
                  <TableRow key={a.id} sx={{ opacity: a.enabled ? 1 : 0.65, verticalAlign: 'top' }}>
                    <TableCell><Switch size="small" checked={a.enabled} disabled={busy === a.id} onChange={(e) => switchOn(a, e.target.checked)} inputProps={{ 'aria-label': `${a.name} on` }} /></TableCell>
                    <TableCell sx={{ minWidth: 200 }}>
                      <Stack direction="row" gap={1} alignItems="center">
                        <Avatar src={a.pictureUrl ?? undefined} alt="" imgProps={{ referrerPolicy: 'no-referrer' }} sx={{ width: 28, height: 28, fontSize: 13 }}>{a.name.slice(0, 1)}</Avatar>
                        <Box sx={{ minWidth: 0 }}>
                          <Typography variant="body2" fontWeight={700}>{a.name}</Typography>
                          <Typography variant="caption" color="text.secondary" display="block">
                            {[a.building, a.botName && a.botName !== a.name ? `At LINE: ${a.botName}` : null, a.basicId].filter(Boolean).join(' · ') || `Channel ID ${a.channelId ?? NOT_RECORDED}`}
                          </Typography>
                          <Typography variant="caption" color="text.secondary" display="block">{a.chats.toLocaleString('en-US')} chat{a.chats === 1 ? '' : 's'}</Typography>
                        </Box>
                      </Stack>
                    </TableCell>
                    <TableCell>{sectionLabel(a.section) ?? a.section}</TableCell>
                    <TableCell><Stack gap={0.5} alignItems="flex-start">{saved(a.secretSet, 'Secret')}{saved(a.tokenSet, 'Token')}</Stack></TableCell>
                    <TableCell sx={{ minWidth: 180 }}>
                      {a.lastCheckedAt ? (
                        <>
                          <Chip size="small" color={a.lastCheckOk ? (a.lastCheckMessage ? 'warning' : 'success') : 'error'} label={a.lastCheckOk ? 'Token accepted' : 'Refused'} />
                          <Typography variant="caption" color="text.secondary" display="block">{formatDateTime(a.lastCheckedAt)}</Typography>
                          {a.lastCheckMessage && <Typography variant="caption" color={a.lastCheckOk ? 'warning.main' : 'error.main'} display="block">{a.lastCheckMessage}</Typography>}
                        </>
                      ) : <Typography variant="caption" color="text.secondary">Not checked yet</Typography>}
                    </TableCell>
                    <TableCell>{a.lastEventAt ? formatDateTime(a.lastEventAt) : <Typography variant="caption" color="text.secondary">None received yet</Typography>}</TableCell>
                    <TableCell sx={{ minWidth: 260 }}><WebhookUrl url={a.webhookUrl} /></TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      <Button size="small" disabled={busy === a.id || !a.tokenSet} onClick={() => check(a)}>{busy === a.id ? 'Checking…' : 'Check'}</Button>
                      <Button size="small" disabled={busy === a.id} onClick={() => setEditing({ id: a.id, form: { name: a.name, section: a.section, building: a.building ?? '', channelId: a.channelId ?? '', secret: '', token: '', enabled: a.enabled } })}>Edit</Button>
                      {a.chats === 0 && <Button size="small" color="error" disabled={busy === a.id} onClick={() => remove(a)}>Remove</Button>}
                      <Typography variant="caption" color="text.secondary" display="block">
                        Changed {formatDateTime(a.updatedAt)}{a.updatedBy ? ` by ${a.updatedBy}` : ''}
                      </Typography>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}
      </Paper>

      <Paper variant="outlined" sx={{ p: 2 }}>
        <Typography fontWeight={700} mb={1}>Connecting an account in LINE Developers</Typography>
        <Box component="ol" sx={{ m: 0, pl: 2.5, '& li': { mb: 0.75 } }}>
          <li>Open <b>developers.line.biz</b>, the provider, then the account's <b>Messaging API</b> channel. If the account has none, turn on the Messaging API for it in LINE Official Account Manager, Settings, Messaging API.</li>
          <li><b>Basic settings</b> tab: copy the <b>Channel ID</b> and the <b>Channel secret</b>.</li>
          <li><b>Messaging API</b> tab: under <b>Channel access token (long-lived)</b> press Issue, and copy the token.</li>
          <li>Here: <b>Add a LINE account</b>, give its name and section, paste the Channel ID, the secret and the token, and save. Then press <b>Check</b>.</li>
          <li>Back on the <b>Messaging API</b> tab: paste the account's <b>Webhook URL</b> from the table above, press <b>Update</b>, turn on <b>Use webhook</b>, and press <b>Verify</b>. <i>Last webhook</i> above then shows the time.</li>
          <li>In LINE Official Account Manager, <b>Response settings</b>: keep <b>Webhooks</b> on. Turn off the <b>auto-response</b> and <b>greeting</b> messages you do not want people to get, since colleagues now answer from the Inbox.</li>
          <li>For groups: allow the account to join groups (Messaging API tab, <b>Allow bot to join group chats</b>), then add it to the group in LINE. Only the accounts connected here bring their groups to the Inbox; the main account's groups are not kept.</li>
        </Box>
      </Paper>

      {editing && <AccountDialog id={editing.id} initial={editing.form} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </Box>
  );
}

function AccountDialog({ id, initial, onClose, onSaved }: { id: string | null; initial: Form; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<Form>(initial);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof Form, v: string | boolean) => setF((x) => ({ ...x, [k]: v }));
  const isNew = !id;
  const save = async () => {
    setBusy(true);
    try {
      const body: Record<string, unknown> = { name: f.name, section: f.section, building: f.building, channelId: f.channelId, enabled: f.enabled };
      // an empty box keeps what is saved; the values leave the page as soon as the server has them
      if (f.secret.trim()) body.secret = f.secret;
      if (f.token.trim()) body.token = f.token;
      if (isNew) await api.post('/integrations/line-accounts', body); else await api.patch(`/integrations/line-accounts/${id}`, body);
      setF((x) => ({ ...x, secret: '', token: '' }));
      toast.success(isNew ? `${f.name} added. Press Check, then paste its Webhook URL in LINE Developers` : 'Saved');
      onSaved();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const keep = isNew ? undefined : 'Saved. Leave empty to keep it';
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{isNew ? 'Add a LINE account' : `Edit ${initial.name}`}</DialogTitle>
      <DialogContent>
        <Stack gap={2} pt={1}>
          <TextField label="Name" required value={f.name} onChange={(e) => set('name', e.target.value)} inputProps={{ maxLength: 80 }} helperText="As colleagues know it, e.g. GTG Agency Support" />
          <TextField select label="Section" value={f.section} onChange={(e) => set('section', e.target.value)}>
            {LINE_SECTIONS.map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
          </TextField>
          <TextField label="Building or project" value={f.building} onChange={(e) => set('building', e.target.value)} inputProps={{ maxLength: 80 }} helperText="For a juristic office: which building it serves. Optional" />
          <TextField label="Channel ID" value={f.channelId} onChange={(e) => set('channelId', e.target.value.replace(/\D/g, ''))} inputProps={{ inputMode: 'numeric', maxLength: 20 }} helperText="LINE Developers, the channel's Basic settings tab. Optional" />
          <TextField label="Channel secret" type="password" required={isNew} value={f.secret} onChange={(e) => set('secret', e.target.value)} autoComplete="off" placeholder={keep}
            inputProps={{ spellCheck: false }} helperText="Basic settings tab. Proves each webhook comes from LINE. Never shown again" />
          <TextField label="Channel access token (long-lived)" type="password" required={isNew} value={f.token} onChange={(e) => set('token', e.target.value)} autoComplete="off" placeholder={keep}
            inputProps={{ spellCheck: false }} helperText="Messaging API tab. Used to read names and files and to send your answers. Never shown again" />
          <Stack direction="row" alignItems="center" gap={1}>
            <Switch checked={f.enabled} onChange={(e) => set('enabled', e.target.checked)} inputProps={{ 'aria-label': 'Switched on' }} />
            <Typography variant="body2">{f.enabled ? 'On: its chats come into the Inbox and can be answered' : 'Off: nothing it receives is kept, and nothing can be sent from it'}</Typography>
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !f.name.trim() || (isNew && (!f.secret.trim() || !f.token.trim()))}>{busy ? 'Saving…' : 'Save'}</Button>
      </DialogActions>
    </Dialog>
  );
}
