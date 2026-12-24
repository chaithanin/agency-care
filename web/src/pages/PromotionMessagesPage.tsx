import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  MenuItem, Paper, Stack, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import ForumIcon from '@mui/icons-material/Forum';
import SendIcon from '@mui/icons-material/Send';
import LockIcon from '@mui/icons-material/Lock';
import PublicIcon from '@mui/icons-material/Public';
import { api, errMsg } from '../api/client';
import { statusColor } from '../utils/status';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { CardSkeleton } from '../components/Skeletons';
import { usePageState } from '../hooks/usePageState';

interface Promotion { id: string; title: string }
interface Send { id: string; channel: string; method: string; result: string; detail: string | null; target: string | null; sentAt: string }
interface Message { id: string; scope: string; title: string | null; body: string; createdAt: string; sends: Send[] }
interface ListResp { messages: Message[]; can: { write: boolean; sendExternal: boolean } }

/**
 * Internal / External promotion messages (module 6). Internal messages are for
 * the team only — this page has no way to send them anywhere, by design. External
 * messages can be previewed and sent to LINE / Email / Social by a Manager/Admin.
 * There is deliberately no "copy to external" action.
 */
export default function PromotionMessagesPage() {
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [promotionId, setPromotionId] = usePageState('promoMessages.campaign', '');
  const [scope, setScope] = usePageState<'internal' | 'external'>('promoMessages.scope', 'external');
  const [promoErr, setPromoErr] = useState<string | null>(null);

  const loadPromotions = useCallback(() => {
    setPromoErr(null);
    api.get<{ items?: Promotion[] } | Promotion[]>('/promotions').then((r) => {
      const list = Array.isArray(r.data) ? r.data : (r.data.items ?? []);
      setPromotions(list); if (list[0]) setPromotionId((cur) => cur || list[0].id);
    }).catch((e) => setPromoErr(errMsg(e)));
  }, []);
  useEffect(loadPromotions, [loadPromotions]);

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
        <ForumIcon color="primary" />
        <Typography variant="h5" fontWeight={800} sx={{ flex: 1 }}>Promotion Messages</Typography>
        <TextField select size="small" label="Campaign" value={promotionId} onChange={(e) => setPromotionId(e.target.value)} sx={{ minWidth: 240 }}>
          {promotions.map((p) => <MenuItem key={p.id} value={p.id}>{p.title}</MenuItem>)}
        </TextField>
      </Stack>
      <Tabs value={scope} onChange={(_, v) => setScope(v)} sx={{ mb: 2 }}>
        <Tab value="external" icon={<PublicIcon fontSize="small" />} iconPosition="start" label="External" />
        <Tab value="internal" icon={<LockIcon fontSize="small" />} iconPosition="start" label="Internal" />
      </Tabs>
      {promoErr && <LoadError what="campaigns" error={promoErr} onRetry={loadPromotions} />}
      {!promoErr && !promotionId && promotions.length === 0 && (
        <EmptyState icon={<ForumIcon />} title="No campaigns yet" message="Promotion messages belong to a campaign. Create a campaign on the Promotions page first." />
      )}
      {promotionId && <ScopePanel key={`${promotionId}-${scope}`} promotionId={promotionId} scope={scope} />}
    </Box>
  );
}

function ScopePanel({ promotionId, scope }: { promotionId: string; scope: 'internal' | 'external' }) {
  const [data, setData] = useState<ListResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [compose, setCompose] = useState(false);
  const [sendFor, setSendFor] = useState<Message | null>(null);

  const load = useCallback(() => {
    setLoading(true); setErr('');
    api.get<ListResp>(`/promotion-messages/promotions/${promotionId}`, { params: { scope } })
      .then((r) => setData(r.data)).catch((e) => setErr(errMsg(e))).finally(() => setLoading(false));
  }, [promotionId, scope]);
  useEffect(load, [load]);

  if (loading) return <CardSkeleton count={3} height={110} />;
  if (err) return <LoadError what={`${scope} messages`} error={err} onRetry={load} />;

  return (
    <Box>
      <Alert severity={scope === 'internal' ? 'info' : 'success'} sx={{ mb: 2 }}>
        {scope === 'internal'
          ? 'Internal notes for the team (Sales, Agency Support, Management). These are never sent anywhere — there is no external channel for them.'
          : 'Public messages. A Manager or Admin can send these to LINE, Email or Social after previewing.'}
      </Alert>
      {data?.can.write && <Button variant="contained" sx={{ mb: 2, borderRadius: 999 }} onClick={() => setCompose(true)}>New {scope} message</Button>}

      <Stack spacing={2}>
        {(data?.messages ?? []).map((m) => (
          <Paper key={m.id} sx={{ p: 2, borderRadius: 3 }}>
            {m.title && <Typography variant="subtitle1" fontWeight={800}>{m.title}</Typography>}
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', mt: 0.5 }}>{m.body}</Typography>
            {scope === 'external' && data?.can.sendExternal && (
              <Stack direction="row" spacing={1} mt={1.5}>
                <Button size="small" variant="outlined" startIcon={<SendIcon />} onClick={() => setSendFor(m)}>Preview & Send</Button>
              </Stack>
            )}
            {m.sends.length > 0 && (
              <Stack direction="row" spacing={0.5} mt={1.5} flexWrap="wrap" useFlexGap>
                {m.sends.map((s) => (
                  <Chip key={s.id} size="small"
                    color={s.result === 'copied' ? 'info' : statusColor(s.result)}
                    label={`${s.channel} · ${s.result}${s.detail ? ` · ${s.detail}` : ''}`} />
                ))}
              </Stack>
            )}
          </Paper>
        ))}
        {(data?.messages.length ?? 0) === 0 && (
          <Paper sx={{ borderRadius: 3 }}>
            <EmptyState icon={<ForumIcon />} title={`No ${scope} messages yet`}
              message={scope === 'internal' ? 'Write a note for the team about this campaign.' : 'Write a public message that can be sent to LINE, Email or Social.'}
              onCreate={data?.can.write ? () => setCompose(true) : undefined} createLabel={`New ${scope} message`} />
          </Paper>
        )}
      </Stack>

      {compose && <ComposeDialog promotionId={promotionId} scope={scope} onClose={() => setCompose(false)} onDone={() => { setCompose(false); load(); }} />}
      {sendFor && <SendDialog message={sendFor} onClose={() => setSendFor(null)} onDone={() => { setSendFor(null); load(); }} />}
    </Box>
  );
}

function ComposeDialog({ promotionId, scope, onClose, onDone }: { promotionId: string; scope: string; onClose: () => void; onDone: () => void }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setErr('');
    try { await api.post(`/promotion-messages/promotions/${promotionId}`, { scope, title: title || undefined, body }); onDone(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>New {scope} message</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <TextField size="small" label="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} />
          <TextField size="small" label="Message" required multiline minRows={5} value={body} onChange={(e) => setBody(e.target.value)} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={busy || !body.trim()} onClick={save}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

function SendDialog({ message, onClose, onDone }: { message: Message; onClose: () => void; onDone: () => void }) {
  const [channel, setChannel] = useState<'line' | 'email' | 'social'>('email');
  const [target, setTarget] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true); setErr('');
    try { await api.post(`/promotion-messages/${message.id}/send`, { channel, target: target || undefined }); onDone(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const preview = [message.title, message.body].filter(Boolean).join('\n\n');
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Preview & Send</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
        <Typography variant="caption" color="text.secondary">Preview — this is exactly what recipients get:</Typography>
        <Paper variant="outlined" sx={{ p: 1.5, my: 1, whiteSpace: 'pre-wrap' }}>{preview}</Paper>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField select size="small" label="Channel" value={channel} onChange={(e) => setChannel(e.target.value as never)}>
            <MenuItem value="email">Email (sends now)</MenuItem>
            <MenuItem value="line">LINE (sends now)</MenuItem>
            <MenuItem value="social">Social (copy to post manually)</MenuItem>
          </TextField>
          {channel !== 'social' && (
            <TextField size="small" label={channel === 'email' ? 'Email addresses (comma-separated)' : 'LINE user ids (comma-separated)'}
              required value={target} onChange={(e) => setTarget(e.target.value)} multiline minRows={2} />
          )}
          {channel === 'social' && <Alert severity="info">No social integration yet — this copies the text and logs it as a manual post. Nothing is sent automatically.</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" startIcon={<SendIcon />} disabled={busy || (channel !== 'social' && !target.trim())} onClick={send}>
          {channel === 'social' ? 'Copy & log' : 'Send'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
