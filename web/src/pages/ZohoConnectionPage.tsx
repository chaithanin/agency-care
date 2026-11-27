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
import ZohoReviewPanel from '../components/ZohoReviewPanel';
import ZohoSyncPanel from '../components/ZohoSyncPanel';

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
interface DryRun {
  ranAt: string;
  totals: { leads: number; contacts: number; read: number };
  outcomes: Record<string, number>;
  scope: { operational: number; legacy: number };
  byChannel: Record<string, number>;
  byStatus: { zohoStatus: string; count: number; becomes: string }[];
  byOwner: { ownerId: string; name: string; active: boolean | null; count: number; operational: number }[];
  zohoDuplicates: { records: number; groups: number };
  attribution: { adCampaign: number; leadForm: number; socialLeadId: number };
  createdRange: { first: string | null; last: string | null };
  reviewIds: { conflict: string[]; multiple: string[] };
  integrity?: Record<string, { read: number; zoho: number | null; ok: boolean }>;
}

/** What each dry-run outcome means, in the plan's words (section 4). */
const OUTCOME: [string, string][] = [
  ['new', 'New Online Lead'],
  ['new_no_contact', 'New Online Lead, no email or phone'],
  ['link_email', 'Joins an existing customer (same email)'],
  ['link_phone', 'Joins an existing customer (same phone)'],
  ['update_existing', 'Already imported (would update)'],
  ['review_conflict', 'Review: email and phone point at two customers'],
  ['review_multiple', 'Review: one key matches several customers'],
  ['excluded_duplicated', 'Not imported (Zoho status Duplicated)'],
];
const n = (v: number) => v.toLocaleString('en-US');

interface ImportResult { batchId: string; created: number; linked: number; alreadyImported: number; review: number; skippedDuplicated: number; remaining: number; ownerMissing: string[]; running?: boolean }
interface Batch { id: string; at: string; status: string; created: number; linked: number; review: number; result: ImportResult | null }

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
  const [dry, setDry] = useState<DryRun | null>(null);
  const [dryBusy, setDryBusy] = useState(false);
  const canDryRun = can(user, ['admin', 'super_admin', 'manager']);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [importing, setImporting] = useState(false);
  const loadBatches = useCallback(() => {
    api.get<Batch[]>('/integrations/zoho/import/batches').then((r) => setBatches(r.data ?? [])).catch(() => setBatches([]));
  }, []);

  const load = useCallback(() => {
    setError('');
    api.get<Status>('/integrations/zoho/status').then((r) => setData(r.data)).catch((e) => setError(errMsg(e)));
  }, []);
  useEffect(load, [load]);
  // a batch still running: refresh the list every 10 seconds until it finishes
  useEffect(() => {
    if (!batches.some((b) => b.status === 'running')) return;
    const t = setInterval(loadBatches, 10_000);
    return () => clearInterval(t);
  }, [batches, loadBatches]);

  // the last dry run's report and the import batches, once connected
  useEffect(() => {
    if (!data?.connection) return;
    loadBatches();
    api.get<{ report: DryRun | null }>('/integrations/zoho/dry-run/latest').then((r) => setDry(r.data.report)).catch(() => undefined);
  }, [data?.connection, loadBatches]);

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
  const runDry = async () => {
    setDryBusy(true);
    try {
      const r = await api.post<DryRun>('/integrations/zoho/dry-run', {}, { timeout: 280_000 });
      setDry(r.data);
      toast.success('Dry run finished — nothing was imported');
    } catch (e) { toast.error(errMsg(e)); } finally { setDryBusy(false); }
  };
  /** Stage 2. The first run takes 50 records; after it is checked, the rest. Confirmed every time. */
  const runImport = async (limit: number) => {
    const first = !batches.some((b) => b.status === 'completed');
    const ok = await confirmAction({
      title: first ? 'Import the first 50 Zoho records?' : 'Import the remaining Zoho records?',
      message: first
        ? 'Creates up to 50 Online Leads (or joins them to existing customers by email or phone), oldest first. No message or reminder is sent. The whole batch can be undone from this page.'
        : 'Creates the remaining Online Leads from Zoho, oldest first, as one batch. No message or reminder is sent. The batch can be undone from this page.',
      confirmLabel: first ? 'Import 50' : 'Import the rest',
    });
    if (!ok) return;
    setImporting(true);
    try {
      const r = await api.post<ImportResult>('/integrations/zoho/import', { limit, confirm: true }, { timeout: 280_000 });
      toast.success(r.data.running ? 'Import started — it continues in the background; the list below shows its progress' : `Imported: ${r.data.created} new, ${r.data.linked} joined to existing customers`);
      loadBatches();
    } catch (e) { toast.error(errMsg(e)); } finally { setImporting(false); }
  };
  const undo = async (b: Batch) => {
    const ok = await confirmAction({
      title: 'Undo this import?',
      message: `Removes the ${n(b.created)} customers this batch created — except any a person has since edited or given a deal, task, visit or appointment, which are kept and listed — and removes its ${n(b.linked)} links to existing customers.`,
      confirmLabel: 'Undo import',
    });
    if (!ok) return;
    setImporting(true);
    try {
      const r = await api.post<{ removed: number; kept: string[]; unlinked: number }>(`/integrations/zoho/import/${b.id}/undo`);
      toast.success(`Undone: ${r.data.removed} removed, ${r.data.unlinked} links removed${r.data.kept.length ? `, ${r.data.kept.length} kept (in use)` : ''}`);
      loadBatches();
    } catch (e) { toast.error(errMsg(e)); } finally { setImporting(false); }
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

          {c && (
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
                <Box sx={{ flex: 1, minWidth: 220 }}>
                  <Typography fontWeight={700}>Import dry run</Typography>
                  <Typography variant="caption" color="text.secondary">
                    Stage 1 of the import plan: reads every Zoho lead and contact and every customer here, and reports what an
                    import would do. Writes nothing.
                  </Typography>
                </Box>
                {canDryRun && (
                  <Button variant="contained" onClick={runDry} disabled={dryBusy}>
                    {dryBusy ? 'Reading Zoho…' : dry ? 'Run again' : 'Run dry run'}
                  </Button>
                )}
              </Stack>
              {dryBusy && <Typography variant="caption" color="text.secondary" display="block" mt={1}>About 9,000 records — this takes up to a minute.</Typography>}
              {dry && (
                <Box mt={2}>
                  {/* a read that does not add up to Zoho's own count is not a result (26 Nov: 15,560 read for 8,433) */}
                  {!dry.integrity ? (
                    <Alert severity="warning" sx={{ mb: 1.5 }}>This report predates the count check — run the dry run again before using its figures.</Alert>
                  ) : Object.values(dry.integrity).some((x) => !x.ok) ? (
                    <Alert severity="error" sx={{ mb: 1.5 }}>
                      The records read do not match Zoho's own count ({Object.entries(dry.integrity).map(([m, x]) => `${m}: read ${n(x.read)}, Zoho ${x.zoho === null ? '?' : n(x.zoho)}`).join(' · ')}). These figures are not to be used.
                    </Alert>
                  ) : (
                    <Alert severity="success" sx={{ mb: 1.5 }}>
                      Every record read once: {Object.entries(dry.integrity).map(([m, x]) => `${m} ${n(x.read)} of ${n(x.zoho ?? 0)}`).join(' · ')}.
                    </Alert>
                  )}
                  <Typography variant="caption" color="text.secondary" display="block" mb={1}>
                    Ran {formatDateTime(dry.ranAt)} · read {n(dry.totals.leads)} leads and {n(dry.totals.contacts)} contacts ·
                    created in Zoho {dry.createdRange.first ? formatDateTime(dry.createdRange.first) : '—'} to {dry.createdRange.last ? formatDateTime(dry.createdRange.last) : '—'}
                  </Typography>
                  <Table size="small">
                    <TableBody>
                      {OUTCOME.map(([k, label]) => (
                        <TableRow key={k}><TableCell>{label}</TableCell><TableCell align="right" sx={{ fontWeight: 700 }}>{n(dry.outcomes[k] ?? 0)}</TableCell></TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <Stack direction="row" gap={1} flexWrap="wrap" mt={1.5}>
                    <Chip color="primary" label={`Operational ${n(dry.scope.operational)}`} />
                    <Chip variant="outlined" label={`Legacy (import page) ${n(dry.scope.legacy)}`} />
                    <Chip variant="outlined" label={`Shared email/phone inside Zoho: ${n(dry.zohoDuplicates.records)} records in ${n(dry.zohoDuplicates.groups)} groups`} />
                  </Stack>
                  <Typography variant="subtitle2" fontWeight={700} mt={2}>Channel</Typography>
                  <Stack direction="row" gap={0.75} flexWrap="wrap" mt={0.5}>
                    {Object.entries(dry.byChannel).sort((a, b) => b[1] - a[1]).map(([ch, v]) => <Chip key={ch} size="small" label={`${ch} ${n(v)}`} />)}
                  </Stack>
                  <Typography variant="caption" color="text.secondary" display="block" mt={0.5}>
                    Facebook campaign on {n(dry.attribution.adCampaign)} · lead form on {n(dry.attribution.leadForm)} · LeadChain id on {n(dry.attribution.socialLeadId)}
                  </Typography>
                  <Typography variant="subtitle2" fontWeight={700} mt={2}>Zoho status → Agency Care</Typography>
                  <Table size="small">
                    <TableBody>
                      {dry.byStatus.map((x) => (
                        <TableRow key={x.zohoStatus}><TableCell>{x.zohoStatus}</TableCell><TableCell>{x.becomes}</TableCell><TableCell align="right">{n(x.count)}</TableCell></TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <Typography variant="subtitle2" fontWeight={700} mt={2}>Owners (to map before the import)</Typography>
                  <Table size="small">
                    <TableBody>
                      {dry.byOwner.map((o) => (
                        <TableRow key={o.ownerId}>
                          <TableCell>{o.name}</TableCell>
                          <TableCell>{o.active === null ? '—' : o.active ? 'active in Zoho' : 'inactive'}</TableCell>
                          <TableCell align="right">{n(o.count)}</TableCell>
                          <TableCell align="right" sx={{ color: 'text.secondary' }}>{n(o.operational)} operational</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  {(dry.reviewIds.conflict.length + dry.reviewIds.multiple.length) > 0 && (
                    <Typography variant="caption" color="text.secondary" display="block" mt={1}>
                      Review cases go to a review screen in stage 2; their Zoho ids are kept with this report.
                    </Typography>
                  )}
                </Box>
              )}
            </Paper>
          )}

          {c && dry?.integrity && Object.values(dry.integrity).every((x) => x.ok) && (
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
                <Box sx={{ flex: 1, minWidth: 220 }}>
                  <Typography fontWeight={700}>Import into Online Lead</Typography>
                  <Typography variant="caption" color="text.secondary">
                    Stage 2 of the plan: 50 records first, then the rest. Moonoy Admin's and Osman's leads go to Osman; all others to the unassigned list.
                  </Typography>
                </Box>
                {canConnect && (
                  <Button variant="contained" color="warning" disabled={importing || batches.some((b) => b.status === 'running')} onClick={() => runImport(batches.some((b) => b.status === 'completed') ? 100000 : 50)}>
                    {importing ? 'Importing…' : batches.some((b) => b.status === 'completed') ? 'Import the rest' : 'Import first 50'}
                  </Button>
                )}
              </Stack>
              {batches.length > 0 && (
                <Table size="small" sx={{ mt: 1.5 }}>
                  <TableBody>
                    {batches.map((b) => (
                      <TableRow key={b.id}>
                        <TableCell>{formatDateTime(b.at)}</TableCell>
                        <TableCell><Chip size="small" label={b.status} color={b.status === 'completed' ? 'success' : b.status === 'rolled_back' ? 'default' : 'warning'} /></TableCell>
                        <TableCell align="right">{n(b.created)} new</TableCell>
                        <TableCell align="right">{n(b.linked)} joined</TableCell>
                        <TableCell align="right">{n(b.review)} to review</TableCell>
                        <TableCell align="right">{b.result ? `${n(b.result.remaining)} left` : ''}</TableCell>
                        <TableCell align="right">
                          {canConnect && (b.status === 'completed' || b.status === 'failed') && <Button size="small" color="error" disabled={importing} onClick={() => undo(b)}>Undo</Button>}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Paper>
          )}

          {/* stages 3 and 4 (owner, 2026-11-27): the activity history and the 30-minute sync, once an import is done */}
          {c && batches.some((b) => b.status === 'completed') && <ZohoSyncPanel canAct={canConnect} onImported={loadBatches} />}

          {/* the records the import left for a person (owner, 2026-11-26) */}
          {c && batches.some((b) => b.status === 'completed' && b.review > 0) && <ZohoReviewPanel canDecide={canDryRun} />}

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
