import { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, FormControlLabel, Paper, Stack, Switch, Table, TableBody, TableCell, TableRow, Typography } from '@mui/material';
import { api, errMsg } from '../api/client';
import { confirmAction } from './confirm';
import { toast } from './toast';
import { formatDateTime } from '../utils/format';
import { ExportOnly } from '../auth/exportAccess';

/**
 * Zoho stages 3 and 4 (owner, 2026-11-27), on Settings → Zoho CRM.
 *
 * Stage 3 — "Load history": a one-off read of Zoho's calls, meetings, tasks, notes and deals into a
 * read-only copy shown on each customer. Stage 4 — the 30-minute sync: new and changed Zoho leads
 * and activities, one way, with the import's own rules. It is OFF until an administrator switches
 * it on; "Sync now" runs it once, so it can be tried first.
 */
interface SyncResult {
  trigger: 'cron' | 'manual';
  startedAt: string;
  finishedAt?: string;
  since: string;
  leads: { read: number; created: number; linked: number; updated: number; review: number; skippedDuplicated: number };
  activities: Record<string, number>;
  ok: boolean;
  error?: string;
  warnings: string[];
}
interface SyncState {
  connected: boolean;
  enabled: boolean;
  disabledByServer: boolean;
  cursor: string | null;
  lastSyncAt: string | null;
  lastResult: SyncResult | null;
  historyLoadedAt: string | null;
  running: boolean;
  history: Record<string, { total: number; linked: number; noParent?: number }>;
  /** Real time (2026-12-03): Zoho calls this server when a lead is created or edited */
  webhook?: { configured: boolean; path: string; lastOnThisServer: { at: string; status: string } | null };
}

/** What "Fill existing leads" did with the city, country and first web page (2026-12-08). */
interface PlaceFill { read: number; withPlace: number; added: number; updated: number; unchanged: number; notHere: number; warnings: string[] }

const WEBHOOK_STATUS: Record<string, string> = {
  applied: 'applied', not_found: 'not found in Zoho', deferred: 'left to the 30-minute sync',
  disabled: 'ignored - sync turned off on the server', sync_off: 'ignored - sync switched off',
  not_connected: 'ignored - Zoho not connected', failed: 'failed',
};

const MODULE_LABEL: Record<string, string> = { Calls: 'Calls', Events: 'Meetings', Tasks: 'Tasks', Notes: 'Notes', Deals: 'Zoho deals' };
const n = (v: number) => v.toLocaleString('en-US');

export default function ZohoSyncPanel({ canAct, onImported }: { canAct: boolean; onImported?: () => void }) {
  const [s, setS] = useState<SyncState | null>(null);
  const [busy, setBusy] = useState(false);
  const [places, setPlaces] = useState<PlaceFill | null>(null);

  const load = useCallback(() => {
    api.get<SyncState>('/integrations/zoho/sync').then((r) => setS(r.data)).catch(() => setS(null));
  }, []);
  useEffect(load, [load]);
  // a history load or a sync is running: look again every 10 seconds until it ends
  useEffect(() => {
    if (!s?.running) return;
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, [s?.running, load]);

  const loadHistory = async () => {
    const ok = await confirmAction({
      title: 'Load the Zoho history?',
      message: 'Reads every call, meeting, task, note and deal Zoho holds for a lead or contact (about 13,000) and shows them read-only on the customer. Creates no task, deal or customer, and changes nothing in Zoho. Runs in the background for a few minutes.',
      confirmLabel: 'Load history',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.post('/integrations/zoho/history/load', { confirm: true });
      toast.success('Loading the Zoho history in the background');
      load();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  const toggle = async (enabled: boolean) => {
    const ok = await confirmAction(enabled ? {
      title: 'Switch the Zoho sync on?',
      message: 'Every 30 minutes Agency Care reads the leads and activities Zoho changed. A new lead becomes an Online Lead (Moonoy Admin\'s and Osman\'s to Osman, the rest unassigned); one that matches a customer joins it; an unsure one goes to review; one already here only gets its blank email or phone filled and its city, country and first web page updated. No message or reminder is sent, and nothing is written to Zoho. New leads are imported under your name.',
      confirmLabel: 'Switch on',
    } : {
      title: 'Switch the Zoho sync off?',
      message: 'Nothing more is read from Zoho until it is switched on again; it then catches up from where it stopped.',
      confirmLabel: 'Switch off',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await api.post<SyncState>('/integrations/zoho/sync/enabled', { enabled });
      setS(r.data);
      toast.success(enabled ? 'The Zoho sync is on — it runs at :05 and :35 past each hour' : 'The Zoho sync is off');
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  const runNow = async () => {
    const ok = await confirmAction({
      title: 'Run the Zoho sync once now?',
      message: 'Reads what Zoho changed since the last run and applies it the same way the 30-minute sync does. Creates Online Leads for new Zoho leads; sends no message.',
      confirmLabel: 'Sync now',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await api.post<SyncResult>('/integrations/zoho/sync/run', { confirm: true }, { timeout: 280_000 });
      if (r.data.ok) toast.success(`Synced: ${r.data.leads.created} new, ${r.data.leads.linked} joined, ${r.data.leads.review} to review`);
      else toast.error(`The sync failed: ${r.data.error ?? 'unknown error'}`);
      load(); onImported?.();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  const fillPlaces = async () => {
    const ok = await confirmAction({
      title: 'Fill the city, country and web page of existing leads?',
      message: 'Reads every Zoho lead and contact and saves the city, country and first web page Zoho has on the customer it belongs to. Creates no customer, changes no name, phone, email, owner or status, sends no message, and writes nothing to Zoho. It can be run again at any time.',
      confirmLabel: 'Fill existing leads',
    });
    if (!ok) return;
    setBusy(true); setPlaces(null);
    try {
      const r = await api.post<PlaceFill>('/integrations/zoho/places/fill', { confirm: true }, { timeout: 280_000 });
      setPlaces(r.data);
      toast.success(`Saved on ${n(r.data.added + r.data.updated)} Zoho records`);
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); load(); }
  };

  if (!s?.connected) return null;
  const r = s.lastResult;
  const history = Object.entries(s.history);

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography fontWeight={700}>History and sync</Typography>
      <Typography variant="caption" color="text.secondary" display="block" mb={1.5}>
        Stages 3 and 4 of the plan. Zoho stays where new leads arrive; Agency Care reads from it one way and never writes back.
      </Typography>

      <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
        <Box sx={{ flex: 1, minWidth: 220 }}>
          <Typography variant="subtitle2" fontWeight={700}>Activity history</Typography>
          <Typography variant="caption" color="text.secondary">
            {s.historyLoadedAt ? `Loaded ${formatDateTime(s.historyLoadedAt)}` : 'Not loaded yet'} · shown read-only on the customer's Zoho tab
          </Typography>
        </Box>
        {canAct && (
          <Button variant="outlined" onClick={loadHistory} disabled={busy || s.running || s.disabledByServer}>
            {s.running ? 'Working…' : s.historyLoadedAt ? 'Load again' : 'Load history'}
          </Button>
        )}
      </Stack>
      {history.length > 0 && (
        <Stack direction="row" gap={0.75} flexWrap="wrap" mt={1}>
          {history.map(([m, v]) => (
            <Chip key={m} size="small" variant="outlined" label={`${MODULE_LABEL[m] ?? m} ${n(v.total)} · ${n(v.linked)} on a customer${v.noParent ? ` · ${n(v.noParent)} with no parent in Zoho` : ""}`} />
          ))}
        </Stack>
      )}

      <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap" mt={2}>
        <Box sx={{ flex: 1, minWidth: 220 }}>
          <Typography variant="subtitle2" fontWeight={700}>City, country and first web page</Typography>
          <Typography variant="caption" color="text.secondary">
            New and changed leads bring theirs with the sync. A city or country Zoho worked out from a website visitor's IP address is left out.
          </Typography>
        </Box>
        {canAct && <Button variant="outlined" onClick={fillPlaces} disabled={busy || s.running || s.disabledByServer}>Fill existing leads</Button>}
      </Stack>
      {places && (
        <Alert severity={places.warnings.length ? 'warning' : 'success'} sx={{ mt: 1 }}>
          {n(places.read)} Zoho records read, {n(places.withPlace)} with a city, country or web page: {n(places.added)} added, {n(places.updated)} updated, {n(places.unchanged)} already up to date, {n(places.notHere)} not a customer here.
          {places.warnings.map((w) => <div key={w}>{w}</div>)}
        </Alert>
      )}

      <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap" mt={2}>
        <Box sx={{ flex: 1, minWidth: 220 }}>
          <Typography variant="subtitle2" fontWeight={700}>Sync every 30 minutes</Typography>
          <Typography variant="caption" color="text.secondary">
            {s.cursor ? `Up to ${formatDateTime(s.cursor)}` : 'Starts from the last import when switched on'}
            {s.lastSyncAt ? ` · last run ${formatDateTime(s.lastSyncAt)}` : ''}
          </Typography>
        </Box>
        <FormControlLabel
          control={<Switch checked={s.enabled} disabled={!canAct || busy || s.disabledByServer} onChange={(e) => toggle(e.target.checked)} />}
          label={s.enabled ? 'On' : 'Off'}
        />
        {canAct && <Button variant="outlined" onClick={runNow} disabled={busy || s.running || s.disabledByServer}>Sync now</Button>}
      </Stack>
      {s.disabledByServer && <Alert severity="warning" sx={{ mt: 1 }}>The server has the sync turned off (ZOHO_SYNC_DISABLED); the switch, Sync now, Load history and Fill existing leads do nothing until that is removed.</Alert>}
      {!canAct && <Typography variant="caption" color="text.secondary" display="block" mt={1}>Switching the sync and loading the history are for an administrator.</Typography>}

      {s.webhook && <WebhookSetup w={s.webhook} />}

      {r && (
        <Box mt={1.5}>
          {r.ok
            ? <Alert severity="success" sx={{ py: 0 }}>Last run {r.trigger === 'cron' ? '(scheduled)' : '(by hand)'} finished {r.finishedAt ? formatDateTime(r.finishedAt) : ''}.</Alert>
            : <Alert severity="error" sx={{ py: 0 }}>Last run failed: {r.error}. Nothing was skipped — the next run reads the same period again.</Alert>}
          <Table size="small" sx={{ mt: 1 }}>
            <TableBody>
              <TableRow><TableCell>Zoho leads and contacts changed</TableCell><TableCell align="right">{n(r.leads.read)}</TableCell></TableRow>
              <TableRow><TableCell>New Online Leads</TableCell><TableCell align="right">{n(r.leads.created)}</TableCell></TableRow>
              <TableRow><TableCell>Joined to an existing customer</TableCell><TableCell align="right">{n(r.leads.linked)}</TableCell></TableRow>
              <TableRow><TableCell>Already here, blank email or phone filled or place updated</TableCell><TableCell align="right">{n(r.leads.updated)}</TableCell></TableRow>
              <TableRow><TableCell>Sent to review</TableCell><TableCell align="right">{n(r.leads.review)}</TableCell></TableRow>
              <TableRow><TableCell>Activities read</TableCell><TableCell align="right">{Object.entries(r.activities).map(([m, v]) => `${MODULE_LABEL[m] ?? m} ${n(v)}`).join(' · ') || '0'}</TableCell></TableRow>
            </TableBody>
          </Table>
          {r.warnings.length > 0 && (
            <Alert severity="warning" sx={{ mt: 1 }}>
              {r.warnings.map((w) => <div key={w}>{w}</div>)}
            </Alert>
          )}
        </Box>
      )}
    </Paper>
  );
}

/**
 * Real time from Zoho (owner, 2026-12-03). Whether the server can take Zoho's call, the address to
 * paste into Zoho, and the steps a Zoho administrator follows. The secret itself is never shown here.
 */
function WebhookSetup({ w }: { w: NonNullable<SyncState['webhook']> }) {
  const url = `${window.location.origin}${w.path}`;
  const copy = () => {
    navigator.clipboard?.writeText(url).then(() => toast.success('Webhook URL copied'), () => toast.error('Could not copy - select the address instead'));
  };
  return (
    <Box mt={2}>
      <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
        <Typography variant="subtitle2" fontWeight={700} sx={{ flex: 1, minWidth: 220 }}>Real time from Zoho (webhook)</Typography>
        <Chip size="small" color={w.configured ? 'success' : 'default'} variant="outlined" label={w.configured ? 'Ready for Zoho' : 'Not set up'} />
      </Stack>
      {!w.configured ? (
        <Alert severity="info" sx={{ mt: 1 }}>
          Not set up yet: the server needs the secret <b>agency-zoho-webhook-secret</b> (ZOHO_WEBHOOK_SECRET) and a new deploy.
          Until then new Zoho leads arrive with the 30-minute sync.
        </Alert>
      ) : (
        <>
          <Typography variant="caption" color="text.secondary" display="block" mt={0.5}>
            A Zoho Workflow Rule calls this address when a lead is created or edited; the lead is then read from Zoho
            and applied with the same rules as the 30-minute sync, which keeps running as a backstop. The sync switch above
            must be on.
          </Typography>
          <Stack direction="row" alignItems="center" gap={1} mt={1}>
            <Typography variant="body2" sx={{ fontFamily: 'monospace', wordBreak: 'break-all', flex: 1 }}>{url}</Typography>
            <ExportOnly><Button size="small" variant="outlined" onClick={copy}>Copy</Button></ExportOnly>
          </Stack>
          <Box component="ol" sx={{ pl: 2.5, my: 1, '& li': { mb: 0.5 } }}>
            <Typography component="li" variant="caption">
              Zoho CRM → Setup → Automation → Actions → <b>Webhooks</b> → Configure Webhook: method <b>POST</b>, the address above, module <b>Leads</b>.
            </Typography>
            <Typography component="li" variant="caption">
              Body → <b>Form-Data</b>: a module parameter named <b>id</b> = Leads → <b>Lead Id</b>, and a custom parameter
              named <b>secret</b> = the webhook secret (ask the server administrator; it is never shown in Agency Care). Leave Header empty.
            </Typography>
            <Typography component="li" variant="caption">
              Setup → Automation → <b>Workflow Rules</b> → Create Rule on Leads, Record action → <b>Create or Edit</b>, tick
              <b>Repeat this workflow whenever a lead is edited</b>, All Leads, Instant Actions → Webhook: the one above.
            </Typography>
            <Typography component="li" variant="caption">
              Contacts too (optional): a second webhook and rule on Contacts, with <b>id</b> = Contacts → <b>Contact Id</b> and one more
              custom parameter <b>module</b> = <b>Contacts</b>.
            </Typography>
            <Typography component="li" variant="caption">
              Leads added to Zoho by import or by another program may not fire the rule; the 30-minute sync brings those.
            </Typography>
          </Box>
          <Typography variant="caption" color="text.secondary">
            {w.lastOnThisServer
              ? `Last call this server answered: ${formatDateTime(w.lastOnThisServer.at)} - ${WEBHOOK_STATUS[w.lastOnThisServer.status] ?? w.lastOnThisServer.status}`
              : 'No call from Zoho on this server yet.'}
          </Typography>
        </>
      )}
    </Box>
  );
}
