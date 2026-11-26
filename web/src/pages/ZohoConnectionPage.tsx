import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, CircularProgress, Paper, Stack, Table, TableBody, TableCell, TableRow, Typography,
} from '@mui/material';
import LinkRoundedIcon from '@mui/icons-material/LinkRounded';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { can } from '../auth/roleAccess';
import LoadError from '../components/LoadError';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import { confirmAction } from '../components/confirm';
import { toast } from '../components/toast';
import { formatDateTime } from '../utils/format';

/**
 * Settings → Integrations → Zoho CRM (owner, 2026-11-26: "a Connect button in Agency Care").
 *
 * An administrator presses Connect, signs in on Zoho's own page and allows read-only access; Zoho
 * hands the server a refresh token, kept encrypted there. No person — and no page — ever holds it.
 * The test reads the organisation's name and record counts only. Nothing is imported from here.
 */
interface Status {
  configured: boolean;
  missing: string[];
  scopesRequested: string[];
  readOnly: boolean;
  connection: null | {
    status: string; orgName: string | null; orgId: string | null; apiDomain: string | null; scopes: string[];
    connectedAt: string | null; connectedBy: string | null; lastCheckedAt: string | null; lastError: string | null;
  };
}
interface TestResult { ok: boolean; orgName: string | null; edition: string | null; counts: Record<string, number | string> }

const CONNECT_ROLES = ['admin', 'super_admin'] as const;

export default function ZohoConnectionPage() {
  const { user } = useAuth();
  const canConnect = can(user, CONNECT_ROLES);
  const [sp, setSp] = useSearchParams();
  const [data, setData] = useState<Status | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<TestResult | null>(null);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(() => {
    setError('');
    api.get<Status>('/integrations/zoho/status').then((r) => setData(r.data)).catch((e) => setError(errMsg(e)));
  }, []);
  useEffect(load, [load]);

  // the callback lands back here with ?connected=1 or ?error=…
  useEffect(() => {
    const ok = sp.get('connected');
    const err = sp.get('error');
    if (!ok && !err) return;
    setNotice(ok ? { kind: 'success', text: 'Zoho CRM is connected (read-only).' } : { kind: 'error', text: err ?? 'The connection failed.' });
    const n = new URLSearchParams(sp); n.delete('connected'); n.delete('error'); setSp(n, { replace: true });
  }, [sp, setSp]);

  const connect = async () => {
    setBusy(true);
    try {
      const r = await api.get<{ url: string }>('/integrations/zoho/connect');
      window.location.assign(r.data.url); // Zoho's own sign-in and consent page
    } catch (e) { toast.error(errMsg(e)); setBusy(false); }
  };
  const runTest = async () => {
    setBusy(true); setTest(null);
    try { const r = await api.post<TestResult>('/integrations/zoho/test'); setTest(r.data); load(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const disconnect = async () => {
    const ok = await confirmAction({
      title: 'Disconnect Zoho CRM?',
      message: 'Agency Care revokes its access at Zoho and forgets the connection. Nothing in Zoho is changed. Connecting again needs an administrator to sign in to Zoho.',
      confirmLabel: 'Disconnect',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await api.delete<{ revoked: boolean }>('/integrations/zoho/connection');
      toast.success(r.data.revoked ? 'Disconnected and revoked at Zoho' : 'Disconnected here — revoke it in Zoho → Connected Apps as well');
      setTest(null); load();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  const c = data?.connection;
  return (
    <Box>
      <PageBreadcrumbs items={[{ label: 'Settings', to: '/settings' }, { label: 'Zoho CRM' }]} />
      <Stack direction="row" alignItems="center" gap={1} mb={0.5}>
        <LinkRoundedIcon color="primary" />
        <Typography variant="h5" fontWeight={800}>Zoho CRM</Typography>
        {c?.status === 'active' && <Chip size="small" color="success" label="Connected" />}
        {data && !c && <Chip size="small" label="Not connected" />}
      </Stack>
      <Typography variant="body2" color="text.secondary" mb={2} maxWidth="70ch">
        Read-only access to the company's Zoho CRM, for bringing customers, leads and their history into
        Agency Care. Connecting imports nothing; it only lets Agency Care read. The access token stays on
        the server, encrypted — no page shows it.
      </Typography>

      {notice && <Alert severity={notice.kind} sx={{ mb: 2 }} onClose={() => setNotice(null)}>{notice.text}</Alert>}
      {error ? <LoadError what="the Zoho connection" error={error} onRetry={load} /> : !data ? <CircularProgress size={24} /> : (
        <Stack spacing={2} maxWidth={760}>
          {!data.configured && (
            <Alert severity="info">
              Not set up yet. An administrator adds these to Google Secret Manager, then the service is redeployed:
              <Box component="ul" sx={{ my: 0.5, pl: 2.5 }}>
                {data.missing.map((m) => <li key={m}><code>{m}</code></li>)}
              </Box>
            </Alert>
          )}

          <Paper variant="outlined" sx={{ p: 2 }}>
            <Table size="small">
              <TableBody>
                <TableRow><TableCell sx={{ width: 180, color: 'text.secondary' }}>Organisation</TableCell><TableCell>{c?.orgName || '—'}</TableCell></TableRow>
                <TableRow><TableCell sx={{ color: 'text.secondary' }}>API host</TableCell><TableCell>{c?.apiDomain || '—'}</TableCell></TableRow>
                <TableRow><TableCell sx={{ color: 'text.secondary' }}>Connected</TableCell><TableCell>{c?.connectedAt ? formatDateTime(c.connectedAt) : '—'}</TableCell></TableRow>
                <TableRow><TableCell sx={{ color: 'text.secondary' }}>Last checked</TableCell><TableCell>{c?.lastCheckedAt ? formatDateTime(c.lastCheckedAt) : '—'}</TableCell></TableRow>
                <TableRow>
                  <TableCell sx={{ color: 'text.secondary', verticalAlign: 'top' }}>Access</TableCell>
                  <TableCell>
                    <Stack direction="row" gap={0.5} flexWrap="wrap">
                      {(c?.scopes?.length ? c.scopes : data.scopesRequested).map((s) => <Chip key={s} size="small" variant="outlined" label={s} />)}
                    </Stack>
                    <Typography variant="caption" color="text.secondary">Every permission is read-only.</Typography>
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
            {c?.lastError && <Alert severity="warning" sx={{ mt: 1.5 }}>{c.lastError}</Alert>}
            <Stack direction="row" gap={1} mt={2} flexWrap="wrap">
              {canConnect && (
                <Button variant="contained" onClick={connect} disabled={busy || !data.configured}>
                  {c ? 'Connect again' : 'Connect Zoho CRM'}
                </Button>
              )}
              {c && <Button variant="outlined" onClick={runTest} disabled={busy}>Test connection</Button>}
              {c && canConnect && <Button color="error" onClick={disconnect} disabled={busy}>Disconnect</Button>}
            </Stack>
            {!canConnect && <Typography variant="caption" color="text.secondary" display="block" mt={1}>Connecting is for an administrator.</Typography>}
          </Paper>

          {test && (
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography fontWeight={700} gutterBottom>
                {test.ok ? `Read ${test.orgName ?? 'the organisation'} successfully` : 'The test could not read the organisation'}
              </Typography>
              <Typography variant="caption" color="text.secondary" display="block" mb={1}>Record counts in Zoho — nothing was imported.</Typography>
              <Stack direction="row" gap={1} flexWrap="wrap">
                {Object.entries(test.counts).map(([m, n]) => (
                  <Chip key={m} label={`${m === 'Events' ? 'Meetings' : m}: ${typeof n === 'number' ? n.toLocaleString('en-US') : n}`} />
                ))}
              </Stack>
            </Paper>
          )}
        </Stack>
      )}
    </Box>
  );
}
