import { ReactNode, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography,
} from '@mui/material';
import SyncRoundedIcon from '@mui/icons-material/Sync';
import { respondio, RioRunDetail, RioStatus, RioSyncRun } from '../api/respondio';
import { errMsg } from '../api/client';
import { toast } from '../components/toast';
import { formatDateTime } from '../utils/format';
import { phoneCards } from '../utils/phoneCards';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';
import PageBreadcrumbs from '../components/PageBreadcrumbs';

const fmt = (s?: string | null) => formatDateTime(s);
const num = (v: number) => v.toLocaleString('en-US');

/** What a run did, in words. Only what happened is said. */
function runWords(d: RioRunDetail | null, fetched: number): string {
  if (!d) return `${num(fetched)} contacts read`;
  return [
    `${num(d.contacts)} contacts read`, `${num(d.messages)} new or changed messages`,
    d.joined ? `${num(d.joined)} joined to a customer` : '', d.created ? `${num(d.created)} new leads` : '',
    d.answered ? `${num(d.answered)} first answers found` : '', d.several ? `${num(d.several)} match more than one customer (join them in Conversations)` : '',
    d.given ? `${num(d.given)} got the seller assigned in respond.io` : '',
    d.failed ? `the messages of ${num(d.failed)} contacts refused by respond.io` : '', d.unread ? `the history of ${num(d.unread)} contacts still to read` : '',
  ].filter(Boolean).join(' · ');
}

/** Stages somebody added or renamed in respond.io. Their contacts are kept as messages until Agency Care knows the name. */
const newStages = (d: RioRunDetail | null | undefined) => (d?.unknownStages ?? []).map((s) => `${s.name} (${num(s.contacts)})`).join(', ');

/** One server setting: what it is called, how it stands, and what it does. */
function Setting({ name, state, on, children }: { name: string; state: string; on: boolean; children: ReactNode }) {
  return (
    <Box sx={{ py: 1.25, borderTop: 1, borderColor: 'divider' }}>
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
        <Typography component="code" variant="body2" fontWeight={700} sx={{ overflowWrap: 'anywhere' }}>{name}</Typography>
        <Chip size="small" color={on ? 'success' : 'default'} variant="outlined" label={state} />
      </Stack>
      <Typography variant="body2" sx={{ mt: 0.5, maxWidth: '90ch' }}>{children}</Typography>
    </Box>
  );
}

export default function RespondIoSettingsPage() {
  const [status, setStatus] = useState<RioStatus | null>(null);
  const [runs, setRuns] = useState<RioSyncRun[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [statusErr, setStatusErr] = useState<string | null>(null);
  const [runsErr, setRunsErr] = useState<string | null>(null);
  const [runsLoading, setRunsLoading] = useState(true);

  const load = () => {
    respondio.status().then((s) => { setStatus(s); setStatusErr(null); }).catch((e) => setStatusErr(errMsg(e)));
    respondio.syncRuns()
      .then((r) => { setRuns(r); setRunsErr(null); })
      .catch((e) => setRunsErr(errMsg(e)))
      .finally(() => setRunsLoading(false));
  };
  useEffect(() => { load(); }, []);

  const doSync = async () => {
    setSyncing(true);
    try { const r = await respondio.sync(); toast.success(runWords(r, r.fetched)); }
    catch (e) { toast.error(errMsg(e)); } finally { setSyncing(false); load(); }
  };
  const last = status?.lastSync;

  return (
    <Box>
      <PageBreadcrumbs items={[{ label: 'Settings', to: '/settings' }, { label: 'respond.io' }]} />
      <Typography variant="h5" fontWeight={700} mb={2}>respond.io Settings</Typography>

      <Paper sx={{ p: 2, mb: 2 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1}>
          <Box>
            <Typography variant="subtitle1" fontWeight={700}>Connection</Typography>
            {status ? (
              <Chip size="small" color={status.configured ? 'success' : 'warning'} label={status.configured ? 'Connected' : 'Not configured'} sx={{ mt: 0.5 }} />
            ) : statusErr ? null : <CircularProgress size={18} />}
          </Box>
          <Button variant="contained" startIcon={syncing ? <CircularProgress size={16} /> : <SyncRoundedIcon />}
            disabled={syncing || !status?.configured || status.syncDisabled} onClick={doSync}>{syncing ? 'Reading…' : 'Sync now'}</Button>
        </Stack>
        {statusErr && !status && <LoadError compact what="the respond.io connection status" error={statusErr} onRetry={load} />}
        {status && !status.configured && (
          <Alert severity="info" sx={{ mt: 1.5 }}>
            Add the <code>respondio-api-token</code> secret in Secret Manager and redeploy; the module reads it at runtime. The app runs fine without it.
          </Alert>
        )}
        {status?.configured && (
          <>
            <Typography variant="body1" sx={{ mt: 1.5 }}>
              <b>{num(status.contacts)}</b> contacts · <b>{num(status.messages)}</b> messages · <b>{num(status.matched)}</b> contacts joined to a customer
            </Typography>
            {status.unread > 0 && (
              <Typography variant="body2" sx={{ mt: 0.5 }}>
                The message history of {num(status.unread)} contacts is still to be read. Each run goes on where the last one stopped.
              </Typography>
            )}
            <Typography variant="body2" color={last && last.finishedAt && !last.ok ? 'error.main' : 'text.secondary'} sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>
              {!last ? 'Not read yet.' : !last.finishedAt ? `Reading since ${fmt(last.at)}.`
                : last.ok ? `Last read ${fmt(last.at)}: ${runWords(last.detail, last.fetched)}.` : `The read of ${fmt(last.at)} failed: ${last.error ?? 'no reason given'}.`}
            </Typography>
            {newStages(last?.detail) && (
              <Alert severity="warning" sx={{ mt: 1.5 }}>
                respond.io has stages that Agency Care does not know: {newStages(last?.detail)}. Their contacts are kept as messages and do not become leads.
              </Alert>
            )}
          </>
        )}
      </Paper>

      {status && (
        <Paper sx={{ p: 2, mb: 2 }}>
          <Typography variant="subtitle1" fontWeight={700}>How it works, and what the server settings do</Typography>
          <Typography variant="body2" sx={{ mt: 0.5, mb: 1.5, maxWidth: '90ch' }}>
            Every {status.everyMinutes} minutes Agency Care reads the contacts and their new messages. Nothing is ever sent to respond.io. Messages are kept as messages.
            A contact is joined to the customer who has the same phone number or e-mail; when several customers have it, a person decides in Conversations.
            An answer sent from respond.io counts as the first answer to that customer. These settings are changed on the server, by the person who deploys Agency Care.
          </Typography>
          <Setting name="RESPONDIO_API_TOKEN" on={status.configured} state={status.configured ? 'Set' : 'Not set'}>
            The key Agency Care reads respond.io with. Without it nothing is read. It is kept as a server secret and never shown here.
          </Setting>
          <Setting name="RESPONDIO_CREATE_LEADS" on={status.createsLeads} state={status.createsLeads ? 'On' : 'Off'}>
            Set to <code>true</code> to make a new online lead from a contact that no customer matches. Only when the contact has a phone number or an e-mail and its stage
            in respond.io is one of: {status.customerStages.join(', ')}. Never for a blocked contact, an agency or a colleague, and only after its messages have been read. The
            lead has the date the customer first wrote, the project its channel names, and the seller respond.io has assigned, if that e-mail is one of our sellers. The first
            runs also bring older leads, with their own dates; nobody is reminded about a conversation that began before this was switched on. Off: contacts are only joined to
            customers who exist.
          </Setting>
          <Setting name="RESPONDIO_WEBHOOK_KEYS" on={status.webhook} state={status.webhook ? 'Set' : 'Not set'}>
            Optional, and not needed for the sync: with it new messages arrive as they are written instead of within {status.everyMinutes} minutes. In respond.io add a webhook for each of these events: new incoming message,
            new outgoing message, new contact, contact updated, contact lifecycle updated. The address is <code>{`${window.location.origin}/api/respondio/webhook`}</code>. Put
            the signing keys here, separated by commas. A request that is not signed with one of them is refused.
          </Setting>
          <Setting name="RESPONDIO_SYNC_DISABLED" on={!status.syncDisabled} state={status.syncDisabled ? 'The sync is stopped' : 'Not set'}>
            Set to <code>true</code> to stop all reading. What is here already stays.
          </Setting>
        </Paper>
      )}

      <Typography variant="subtitle1" fontWeight={700} mb={1}>Sync history</Typography>
      {runsErr ? <LoadError what="sync history" error={runsErr} onRetry={load} /> : (
      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        <Table size="small" sx={(t) => ({ '& td': { verticalAlign: 'top' }, [t.breakpoints.down('sm')]: phoneCards(1, 4) })}>
          <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
            <TableCell>Started</TableCell><TableCell>Finished</TableCell><TableCell>Result</TableCell><TableCell>What it did</TableCell>
          </TableRow></TableHead>
          <TableBody>
            {runsLoading && <TableSkeleton rows={3} cols={4} />}
            {runs.map((r) => (
              <TableRow key={r.id}>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmt(r.startedAt)}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmt(r.finishedAt)}</TableCell>
                <TableCell><Chip size="small" color={!r.finishedAt ? 'default' : r.ok ? 'success' : 'error'} label={!r.finishedAt ? 'not finished' : r.ok ? 'ok' : 'failed'} variant="outlined" /></TableCell>
                <TableCell>
                  <Typography variant="body2">{runWords(r.detail, r.fetched)}</Typography>
                  {r.error && <Typography variant="body2" color="error" sx={{ overflowWrap: 'anywhere' }}>{r.error}</Typography>}
                </TableCell>
              </TableRow>
            ))}
            {!runsLoading && runs.length === 0 && (
              <TableRow><TableCell colSpan={4} sx={{ p: 0 }}>
                <EmptyState icon={<SyncRoundedIcon />} title="No sync runs yet"
                  message={status?.configured ? 'Run Sync now to pull contacts from respond.io.' : 'Connect respond.io first, then run a sync to pull contacts.'} />
              </TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </Paper>
      )}
    </Box>
  );
}
