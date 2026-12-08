import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, AlertTitle, Box, Button, Chip, CircularProgress, Paper, Stack, Switch, Table, TableBody, TableCell, TableHead,
  TableRow, TextField, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { can } from '../auth/roleAccess';
import LoadError from '../components/LoadError';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import { confirmAction } from '../components/confirm';
import { toast } from '../components/toast';
import { formatDateTime } from '../utils/format';
import MetaReceivingPanel from './MetaReceivingPanel';

/**
 * Settings → Integrations → Meta (owner, 2026-11-26: Meta Ads Management Center phases 1 and 2
 * approved; the existing app and system user in the GTG marketing 2021 portfolio).
 *
 * An administrator generates a system-user token in Meta Business Settings and pastes it here. The
 * server checks it with Meta, stores it encrypted and never sends it back. The only thing this page
 * changes at Meta is which accounts send their messages here (Receive messages, 2026-12-08); nothing
 * here can change a campaign, a Page or a budget.
 */
interface Status {
  configured: boolean;
  missing: string[];
  appSecretSet: boolean;
  version: string;
  readOnly: boolean;
  source: 'settings' | 'secret' | 'none';
  connection: null | {
    status: string; systemUser: string | null; systemUserId: string | null; permissions: string[];
    missingRequired: string[]; missingPhase1: string[]; missingPhase2: string[]; missingPhase4?: string[]; missingSocial?: string[]; writePermissions: string[];
    connectedAt: string | null; connectedBy: string | null; lastCheckedAt: string | null; lastError: string | null;
  };
}
interface Asset {
  id: string; kind: string; metaId: string; name: string; label: string | null; parentId: string | null;
  businessName: string | null; currency: string | null; status: string | null; tasks: string[];
  enabled: boolean; visible: boolean; lastSeenAt: string | null;
}

const KINDS: { kind: string; title: string; note: string }[] = [
  { kind: 'ad_account', title: 'Ad accounts', note: 'Enabled accounts feed the Marketing Report. The label is the name the report groups by.' },
  { kind: 'page', title: 'Facebook Pages', note: 'Enabled Pages are read for results now, and receive Lead Ads in phase 2.' },
  { kind: 'instagram', title: 'Instagram accounts', note: 'Linked to a Page; read for results.' },
  { kind: 'whatsapp_business', title: 'WhatsApp Business Accounts', note: 'The accounts that hold the numbers below.' },
  { kind: 'whatsapp_number', title: 'WhatsApp numbers', note: 'Messages to an enabled number reach the WhatsApp Inbox. Enable only the number chosen for customers (the test number until then).' },
  { kind: 'dataset', title: 'Datasets (pixels)', note: 'Where the Conversions API sends CRM events (phase 5). Enable one; only customers with marketing consent are sent, hashed.' },
];

function SourceAlert({ s }: { s: Status }) {
  if (s.source === 'settings') return null;
  if (s.source === 'secret') {
    return (
      <Alert severity="info" sx={{ mb: 2 }}>
        The Marketing Report is reading with the token from the deploy secret. A token saved here takes over at once.
      </Alert>
    );
  }
  return (
    <Alert severity="info" sx={{ mb: 2 }}>
      Not connected. The Marketing Report shows its saved snapshot until a token is saved here.
    </Alert>
  );
}

export default function MetaConnectionPage() {
  const { user } = useAuth();
  const isAdmin = can(user, ['admin', 'super_admin']);
  const [data, setData] = useState<Status | null>(null);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [error, setError] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [labels, setLabels] = useState<Record<string, string>>({});

  const load = useCallback(() => {
    setError('');
    api.get<Status>('/integrations/meta/status').then((r) => setData(r.data)).catch((e) => setError(errMsg(e)));
    api.get<Asset[]>('/integrations/meta/assets').then((r) => setAssets(r.data ?? [])).catch(() => setAssets([]));
  }, []);
  useEffect(load, [load]);

  const save = async () => {
    setBusy(true);
    try {
      const r = await api.put<{ systemUser: string | null; discovery: { found?: Record<string, number>; warnings?: string[]; error?: string } }>(
        '/integrations/meta/token', { token }, { timeout: 120_000 },
      );
      setToken(''); // the value leaves the page as soon as the server has it
      const f = r.data.discovery?.found;
      toast.success(`Connected as ${r.data.systemUser ?? 'the system user'}${f ? ` — ${f.ad_account} ad accounts, ${f.page} Pages, ${f.instagram} Instagram, ${f.whatsapp_business} WhatsApp` : ''}`);
      if (r.data.discovery?.warnings?.length) toast.error(`Some assets could not be read: ${r.data.discovery.warnings.join(' · ')}`);
      load();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const runTest = async () => {
    setBusy(true);
    try { const r = await api.post<{ systemUser: string | null }>('/integrations/meta/test'); toast.success(`Meta accepts the token (${r.data.systemUser ?? 'system user'})`); load(); }
    catch (e) { toast.error(errMsg(e)); load(); } finally { setBusy(false); }
  };
  const discover = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ found: Record<string, number>; warnings: string[] }>('/integrations/meta/discover', {}, { timeout: 120_000 });
      toast.success(`Read again: ${r.data.found.ad_account} ad accounts, ${r.data.found.page} Pages, ${r.data.found.instagram} Instagram, ${r.data.found.whatsapp_business} WhatsApp`);
      if (r.data.warnings.length) toast.error(`Some assets could not be read: ${r.data.warnings.join(' · ')}`);
      load();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const patch = async (a: Asset, body: { enabled?: boolean; label?: string }) => {
    try {
      const r = await api.patch<{ enabled: boolean; label: string | null }>(`/integrations/meta/assets/${a.id}`, body);
      setAssets((xs) => xs.map((x) => (x.id === a.id ? { ...x, ...r.data } : x)));
      setLabels((l) => { const n = { ...l }; delete n[a.id]; return n; });
    } catch (e) { toast.error(errMsg(e)); }
  };
  const disconnect = async () => {
    const ok = await confirmAction({
      title: 'Disconnect Meta?',
      message: 'Agency Care forgets the saved token. Nothing at Meta is changed. The asset list and its choices are kept for when a token is saved again. If the deploy secret holds a token, the report goes back to it.',
      confirmLabel: 'Disconnect',
    });
    if (!ok) return;
    setBusy(true);
    try { await api.delete('/integrations/meta/connection'); toast.success('Disconnected'); load(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  const byKind = useMemo(() => {
    const m: Record<string, Asset[]> = {};
    for (const a of assets) (m[a.kind] ??= []).push(a);
    return m;
  }, [assets]);
  const pageName = (id: string | null) => assets.find((a) => a.kind === 'page' && a.metaId === id)?.name ?? id;

  if (error) return <LoadError what="the Meta connection" error={error} onRetry={load} />;
  if (!data) return <Stack alignItems="center" py={6}><CircularProgress /></Stack>;
  const c = data.connection;

  return (
    <Box>
      <PageBreadcrumbs items={[{ label: 'Settings', to: '/settings' }, { label: 'Meta' }]} />
      <Typography variant="h5" fontWeight={700} mb={0.5}>Meta (Facebook, Instagram, WhatsApp)</Typography>
      <Typography variant="body2" color="text.secondary" mb={2}>
        Agency Care reads ad accounts, campaigns and results. The only thing you can change at Meta from this page is which accounts
        send their messages here.
      </Typography>

      {!data.configured && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          <AlertTitle>Cannot connect yet</AlertTitle>
          Missing on the server: {data.missing.join(', ')}
        </Alert>
      )}
      <SourceAlert s={data} />

      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Typography fontWeight={700} mb={1}>Connection</Typography>
        {c ? (
          <Table size="small" sx={{ mb: 1.5 }}>
            <TableBody>
              <TableRow><TableCell sx={{ width: 200, color: 'text.secondary' }}>System user</TableCell><TableCell>{c.systemUser ?? '—'}</TableCell></TableRow>
              <TableRow>
                <TableCell sx={{ color: 'text.secondary' }}>State</TableCell>
                <TableCell>
                  <Chip size="small" color={c.status === 'active' ? 'success' : 'error'} label={c.status === 'active' ? 'Accepted by Meta' : 'Error'} />
                  {c.lastCheckedAt && <Typography component="span" variant="caption" color="text.secondary" ml={1}>checked {formatDateTime(c.lastCheckedAt)}</Typography>}
                </TableCell>
              </TableRow>
              {c.lastError && <TableRow><TableCell sx={{ color: 'text.secondary' }}>Last error</TableCell><TableCell sx={{ color: 'error.main' }}>{c.lastError}</TableCell></TableRow>}
              <TableRow>
                <TableCell sx={{ color: 'text.secondary' }}>Permissions</TableCell>
                <TableCell>
                  <Stack direction="row" gap={0.5} flexWrap="wrap">
                    {c.permissions.map((p) => (
                      <Chip key={p} size="small" variant="outlined" color={c.writePermissions.includes(p) ? 'warning' : 'default'} label={p} />
                    ))}
                    {!c.permissions.length && <Typography variant="body2" color="text.secondary">Meta did not list them</Typography>}
                  </Stack>
                </TableCell>
              </TableRow>
              {!!c.missingPhase1.length && (
                <TableRow><TableCell sx={{ color: 'text.secondary' }}>Phase 1 still needs</TableCell><TableCell>{c.missingPhase1.join(', ')}</TableCell></TableRow>
              )}
              {!!c.missingPhase2.length && (
                <TableRow><TableCell sx={{ color: 'text.secondary' }}>Phase 2 will need</TableCell><TableCell>{c.missingPhase2.join(', ')}</TableCell></TableRow>
              )}
              {!!c.missingSocial?.length && (
                <TableRow><TableCell sx={{ color: 'text.secondary' }}>Social Center publishing needs</TableCell><TableCell>{c.missingSocial.join(', ')}</TableCell></TableRow>
              )}
              {!!c.missingPhase4?.length && (
                <TableRow><TableCell sx={{ color: 'text.secondary' }}>Publishing (phase 4) needs</TableCell><TableCell>{c.missingPhase4.join(', ')}</TableCell></TableRow>
              )}
              <TableRow><TableCell sx={{ color: 'text.secondary' }}>Connected</TableCell><TableCell>{c.connectedAt ? formatDateTime(c.connectedAt) : '—'}</TableCell></TableRow>
              <TableRow><TableCell sx={{ color: 'text.secondary' }}>App secret proof</TableCell><TableCell>{data.appSecretSet ? 'On' : 'Off — META_APP_SECRET is not set'}</TableCell></TableRow>
            </TableBody>
          </Table>
        ) : (
          <Typography variant="body2" color="text.secondary" mb={1.5}>No token saved here.</Typography>
        )}
        {c && !!c.writePermissions.length && (
          <Alert severity="warning" sx={{ mb: 1.5 }}>
            This token can also change things at Meta ({c.writePermissions.join(', ')}).
          </Alert>
        )}

        {isAdmin && data.configured && (
          <Box sx={{ mt: 1 }}>
            <Typography variant="body2" fontWeight={600} mb={0.5}>{c ? 'Replace the token' : 'Save a token'}</Typography>
            <Typography variant="caption" color="text.secondary" display="block" mb={1}>
              Meta Business Settings → Users → System users → the system user → Generate new token, for the Agency Care app,
              with ads_read, read_insights, business_management, pages_show_list, pages_read_engagement, instagram_basic and
              instagram_manage_insights. The token is checked with Meta, stored encrypted, and never shown again.
            </Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
              <TextField
                size="small" type="password" label="System-user token" value={token} onChange={(e) => setToken(e.target.value)}
                autoComplete="off" sx={{ flex: 1 }} inputProps={{ spellCheck: false }}
              />
              <Button variant="contained" disabled={busy || !token.trim()} onClick={save}>{busy ? 'Checking…' : 'Save and check'}</Button>
            </Stack>
          </Box>
        )}
        {c && (
          <Stack direction="row" gap={1} mt={1.5} flexWrap="wrap">
            {can(user, ['admin', 'super_admin', 'manager']) && <Button size="small" disabled={busy} onClick={runTest}>Test the token</Button>}
            {isAdmin && <Button size="small" disabled={busy} onClick={discover}>Read assets again</Button>}
            {isAdmin && <Button size="small" color="error" disabled={busy} onClick={disconnect}>Disconnect</Button>}
          </Stack>
        )}
      </Paper>

      {c && assets.some((a) => a.kind === 'whatsapp_business' || a.kind === 'page') && <MetaReceivingPanel key={c.connectedAt ?? ''} assets={assets} isAdmin={isAdmin} />}

      {KINDS.map(({ kind, title, note }) => {
        const rows = byKind[kind] ?? [];
        if (!rows.length) return null;
        return (
          <Paper key={kind} variant="outlined" sx={{ p: 2, mb: 2 }}>
            <Typography fontWeight={700}>{title} ({rows.length})</Typography>
            <Typography variant="caption" color="text.secondary" display="block" mb={1}>{note}</Typography>
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Enabled</TableCell>
                    <TableCell>Name at Meta</TableCell>
                    {kind === 'ad_account' && <TableCell>Label in reports</TableCell>}
                    <TableCell>Id</TableCell>
                    <TableCell>Details</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((a) => (
                    <TableRow key={a.id} sx={{ opacity: a.visible ? 1 : 0.55 }}>
                      <TableCell>
                        <Switch size="small" checked={a.enabled} disabled={!isAdmin || (!a.visible && !a.enabled)} onChange={(e) => patch(a, { enabled: e.target.checked })} />
                      </TableCell>
                      <TableCell>
                        {a.name}
                        {!a.visible && <Chip size="small" color="warning" variant="outlined" label="token no longer sees it" sx={{ ml: 1 }} />}
                      </TableCell>
                      {kind === 'ad_account' && (
                        <TableCell sx={{ minWidth: 200 }}>
                          {isAdmin ? (
                            <TextField
                              size="small" placeholder={a.name} value={labels[a.id] ?? a.label ?? ''}
                              onChange={(e) => setLabels((l) => ({ ...l, [a.id]: e.target.value }))}
                              onBlur={() => { if (labels[a.id] !== undefined && labels[a.id] !== (a.label ?? '')) patch(a, { label: labels[a.id] }); }}
                            />
                          ) : (a.label ?? a.name)}
                        </TableCell>
                      )}
                      <TableCell sx={{ fontFamily: 'monospace', fontSize: 12 }}>{a.metaId}</TableCell>
                      <TableCell sx={{ color: 'text.secondary', fontSize: 13 }}>
                        {[
                          a.businessName, a.currency, a.status,
                          kind === 'instagram' && a.parentId ? `Page: ${pageName(a.parentId)}` : null,
                          a.tasks.length ? `access: ${a.tasks.join(', ').toLowerCase()}` : null,
                        ].filter(Boolean).join(' · ') || '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          </Paper>
        );
      })}
    </Box>
  );
}
