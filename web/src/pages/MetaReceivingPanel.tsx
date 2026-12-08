import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import { confirmAction } from '../components/confirm';
import { toast } from '../components/toast';
import { formatDateTime } from '../utils/format';

/**
 * Settings → Meta → Receive messages (2026-12-08). A customer's message reaches the Unified Inbox when
 * the Meta app's webhook points here, the WhatsApp account or Page is linked to the app, and the number,
 * Page or Instagram account is enabled in the lists below. This shows the first two as Meta has them
 * now, and makes the link, so nobody handles the token by hand.
 */
export interface ReceivingAsset { id: string; kind: string; metaId: string; name: string; parentId: string | null; enabled: boolean; visible: boolean }
interface AccountState { id: string; state: 'linked' | 'not_linked' | 'unknown'; noEchoes: boolean; sendsTo: string | null; others: string[]; error: string | null; accepted?: 'linked' | 'not_linked' }
interface Channel { channel: 'whatsapp' | 'facebook' | 'instagram'; state: 'ready' | 'incomplete' | 'elsewhere' | 'off' | 'unknown'; host: string | null; missing: string[]; lastMessageAt: string | null }
interface Receiving { callbackUrl: string; paused: boolean; app: { id: string; name: string | null } | null; channels: Channel[]; webhookError: string | null; accounts: AccountState[] }

const CHANNEL: Record<Channel['channel'], string> = { whatsapp: 'WhatsApp', facebook: 'Facebook Messenger', instagram: 'Instagram' };

function WebhookChip({ c }: { c: Channel }) {
  if (c.state === 'ready') return <Chip size="small" color="success" label="Ready" />;
  if (c.state === 'unknown') return <Chip size="small" variant="outlined" label="Could not check" />;
  const label = c.state === 'off' ? 'Not set up' : c.state === 'incomplete' ? `Not ticked: ${c.missing.join(', ')}` : `Points to ${c.host ?? 'another address'}`;
  return <Chip size="small" color="warning" variant="outlined" label={label} />;
}

function LinkChip({ s, loading }: { s: AccountState | undefined; loading: boolean }) {
  if (!s && loading) return <Chip size="small" variant="outlined" label="Checking…" />;
  if (s?.accepted) return <Chip size="small" color="info" label={s.accepted === 'linked' ? 'Link accepted' : 'Unlink accepted'} />;
  if (s?.state === 'linked') return <Chip size="small" color="success" label="Linked" />;
  if (s?.state === 'not_linked') return <Chip size="small" variant="outlined" label="Not linked" />;
  return <Chip size="small" color="warning" variant="outlined" label="Could not check" />;
}

export default function MetaReceivingPanel({ assets, isAdmin }: { assets: ReceivingAsset[]; isAdmin: boolean }) {
  const [data, setData] = useState<Receiving | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  // only the newest check counts: an older answer must not cover a newer one
  const newest = useRef(0);

  const load = useCallback(() => {
    newest.current += 1;
    const mine = newest.current;
    const current = () => mine === newest.current;
    setLoading(true);
    setError('');
    api.get<Receiving>('/integrations/meta/receiving', { timeout: 120_000 })
      .then((r) => { if (current()) setData(r.data); })
      .catch((e) => { if (current()) setError(errMsg(e)); })
      .finally(() => { if (current()) setLoading(false); });
  }, []);
  // asked again when an account appears or goes, after the assets are read again
  const ids = assets.filter((a) => a.visible && (a.kind === 'whatsapp_business' || a.kind === 'page')).map((a) => a.id).sort().join();
  useEffect(load, [load, ids]);

  // what each account brings: a WhatsApp account its numbers, a Page itself and its Instagram account
  const rows = useMemo(() => assets
    .filter((a) => a.visible && (a.kind === 'whatsapp_business' || a.kind === 'page'))
    .map((a) => {
      const inside = assets.filter((x) => x.visible && x.parentId === a.metaId && x.kind === (a.kind === 'page' ? 'instagram' : 'whatsapp_number'));
      return { ...a, inside, on: (a.kind === 'page' && a.enabled) || inside.some((x) => x.enabled) };
    })
    .sort((a, b) => b.kind.localeCompare(a.kind) || Number(b.on) - Number(a.on) || a.name.localeCompare(b.name)), [assets]);

  // where the app's webhook sends this kind of account's messages, when that is not here
  const away = (kind: string) => data?.channels.find((c) => c.state === 'elsewhere' && (c.channel === 'whatsapp') === (kind !== 'page'));

  // a WhatsApp account can be linked and unlinked without Meta's word on what it has now; a Page cannot
  const blind = (a: { kind: string }, s: AccountState) => a.kind !== 'page' && s.state === 'unknown';

  const change = async (a: (typeof rows)[number], link: boolean, s: AccountState) => {
    const { sendsTo } = s;
    if (!link && !(await confirmAction({
      title: `Unlink ${a.name}?`,
      message: 'Meta stops sending this account’s messages to Agency Care. Chats already in the Unified Inbox stay. Other apps are not affected.',
      confirmLabel: 'Unlink',
    }))) return;
    if (link && sendsTo && !(await confirmAction({
      title: `Link ${a.name} here?`,
      message: `Its messages now go to ${sendsTo}. They will come to Agency Care instead, and ${sendsTo} gets no more of them.`,
      confirmLabel: 'Link',
    }))) return;
    if (link && s.state === 'unknown' && !(await confirmAction({
      title: `Link ${a.name}?`,
      message: 'Meta gives no answer about what this account is linked to now. Linking brings its messages to Agency Care, in place of any other address set for this app. Other linked apps keep getting them.',
      confirmLabel: 'Link',
    }))) return;
    const before = newest.current;
    setBusyId(a.id);
    try {
      const url = `/integrations/meta/receiving/${a.id}`;
      const r = link ? await api.post<AccountState>(url, {}, { timeout: 120_000 }) : await api.delete<AccountState>(url, { timeout: 120_000 });
      setData((d) => d && { ...d, accounts: [...d.accounts.filter((x) => x.id !== a.id), r.data] });
      // the answer is what Meta shows after the change, not what was asked for
      if (r.data.state === (link ? 'linked' : 'not_linked')) toast.success(link ? `${a.name} is linked` : `${a.name} is unlinked`);
      else if (r.data.accepted) toast.success(link ? `Meta accepted the link. Send ${a.name} a message to check it.` : 'Meta accepted it');
      else toast.error('Meta accepted the change but does not show it yet. Check again in a minute.');
    } catch (e) { toast.error(errMsg(e)); } finally {
      setBusyId(null);
      if (newest.current !== before) load(); // a check that began during the change may not have seen it
    }
  };

  return (
    <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1} mb={0.5}>
        <Typography fontWeight={700}>Receive messages</Typography>
        <Button size="small" disabled={loading || !!busyId} onClick={load}>{loading && data ? 'Checking…' : 'Check again'}</Button>
      </Stack>
      <Typography variant="caption" color="text.secondary" display="block" mb={1.5}>
        A customer’s message reaches the Unified Inbox when the webhook is ready, the account is linked, and the number, Page or
        Instagram account is enabled in the lists below.
      </Typography>

      {error && <Alert severity="error" action={<Button size="small" color="inherit" onClick={load}>Try again</Button>}>{error}</Alert>}
      {!data && !error && (
        <Stack direction="row" alignItems="center" gap={1} py={2}><CircularProgress size={18} /><Typography variant="body2" color="text.secondary">Asking Meta…</Typography></Stack>
      )}

      {data && !error && (
        <>
          {data.paused && <Alert severity="warning" sx={{ mb: 1.5 }}>Messages from Meta are switched off on the server (META_LEADS_DISABLED). Nothing that arrives is kept.</Alert>}
          {data.webhookError && <Alert severity="warning" sx={{ mb: 1.5 }}>Meta could not be asked about the webhook: {data.webhookError}</Alert>}
          <Box sx={{ overflowX: 'auto', mb: 1 }}>
            <Table size="small">
              <TableHead><TableRow><TableCell>Channel</TableCell><TableCell>Webhook in the Meta app</TableCell><TableCell>Last message received</TableCell></TableRow></TableHead>
              <TableBody>
                {data.channels.map((c) => (
                  <TableRow key={c.channel}>
                    <TableCell>{CHANNEL[c.channel]}</TableCell>
                    <TableCell><WebhookChip c={c} /></TableCell>
                    <TableCell sx={{ color: 'text.secondary' }}>{c.lastMessageAt ? formatDateTime(c.lastMessageAt) : 'None yet'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
          {data.channels.some((c) => ['off', 'incomplete', 'elsewhere'].includes(c.state)) && (
            <Typography variant="body2" color="text.secondary" mb={1}>
              The webhook is set in the Meta app{data.app?.name ? ` “${data.app.name}”` : ''}: callback URL{' '}
              <Box component="span" sx={{ fontFamily: 'monospace', fontSize: 12, wordBreak: 'break-all' }}>{data.callbackUrl}</Box>, then tick messages. For Facebook tick
              message_echoes too: the answers typed in Meta’s own inbox.
            </Typography>
          )}
          <Typography variant="body2" color="text.secondary" mb={2}>
            Messenger and Instagram need Meta’s App Review before the public’s messages come through. Until then only people with a
            role on the app get through.
          </Typography>

          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead><TableRow><TableCell>Account</TableCell><TableCell>Messages from</TableCell><TableCell>Link</TableCell>{isAdmin && <TableCell />}</TableRow></TableHead>
              <TableBody>
                {rows.map((a) => {
                  const s = data.accounts.find((x) => x.id === a.id);
                  return (
                    <TableRow key={a.id}>
                      <TableCell>
                        {a.name}
                        <Typography variant="caption" color="text.secondary" display="block">{a.kind === 'page' ? 'Facebook Page' : 'WhatsApp account'}</Typography>
                      </TableCell>
                      <TableCell>
                        {[...(a.kind === 'page' ? [{ id: a.id, name: 'Messenger', enabled: a.enabled }] : []), ...a.inside].map((x) => (
                          <Typography key={x.id} variant="body2" color={x.enabled ? 'text.primary' : 'text.disabled'}>{x.name}{x.enabled ? '' : ' (off)'}</Typography>
                        ))}
                        {a.kind !== 'page' && !a.inside.length && <Typography variant="body2" color="text.disabled">No numbers</Typography>}
                      </TableCell>
                      <TableCell>
                        <LinkChip s={s} loading={loading} />
                        {s?.accepted === 'linked' && <Typography variant="caption" color="text.secondary" display="block">Send it a message to check: it should reach the Unified Inbox</Typography>}
                        {s?.error && !s.accepted && <Typography variant="caption" color="text.secondary" display="block">{s.error}</Typography>}
                        {s?.sendsTo && <Typography variant="caption" color="text.secondary" display="block">Its messages go to {s.sendsTo}</Typography>}
                        {s?.noEchoes && <Typography variant="caption" color="text.secondary" display="block">Answers typed in Meta’s own inbox do not come. Link again to add them.</Typography>}
                        {!!s?.others.length && <Typography variant="caption" color="text.secondary" display="block">Other apps linked: {s.others.join(', ')}</Typography>}
                        {s?.state === 'linked' && !a.on && <Typography variant="caption" color="text.secondary" display="block">Off below, so its messages are ignored</Typography>}
                      </TableCell>
                      {isAdmin && (
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                          {s && (s.state === 'linked' || (blind(a, s) && s.accepted !== 'not_linked')) && <Button size="small" color="error" disabled={loading || !!busyId} onClick={() => change(a, false, s)}>Unlink</Button>}
                          {s && (s.state === 'not_linked' || s.noEchoes || (blind(a, s) && s.accepted !== 'linked')) && a.on && !away(a.kind) && (
                            <Button size="small" variant="contained" disabled={loading || !!busyId} onClick={() => change(a, true, s)}>{busyId === a.id ? 'Working…' : s.noEchoes ? 'Link again' : 'Link'}</Button>
                          )}
                          {s && (s.state === 'not_linked' || blind(a, s)) && a.on && away(a.kind) && <Typography variant="caption" color="text.secondary">Change the webhook first</Typography>}
                          {s && (s.state === 'not_linked' || blind(a, s)) && !a.on && <Typography variant="caption" color="text.secondary">Enable it below first</Typography>}
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Box>
        </>
      )}
    </Paper>
  );
}
