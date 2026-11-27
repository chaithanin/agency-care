import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Grid, Paper, Typography, Stack, Chip, Button, TextField, IconButton, Checkbox,
  FormControlLabel, Divider, CircularProgress, Tooltip, Avatar, Menu, Link as MuiLink,
} from '@mui/material';
import { useNavigate } from 'react-router-dom';
import UploadRoundedIcon from '@mui/icons-material/UploadRounded';
import AutoAwesomeRoundedIcon from '@mui/icons-material/AutoAwesomeRounded';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import ScheduleRoundedIcon from '@mui/icons-material/ScheduleRounded';
import SaveRoundedIcon from '@mui/icons-material/SaveRounded';
import DeleteRoundedIcon from '@mui/icons-material/DeleteOutline';
import { api, errMsg } from '../../api/client';
import AuthImg from '../../components/AuthImg';
import LoadError from '../../components/LoadError';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import { toast } from '../../components/toast';
import { PLATFORMS, PLATFORM_META, Platform } from './platforms';

interface Account { id: string; platform: Platform; accountName: string; username?: string; status: string }
interface Media { url: string; mime: string; kind: 'image' | 'video'; name: string }

export default function SocialCompose({ onDone }: { onDone: () => void }) {
  const navigate = useNavigate();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [body, setBody] = useState('');
  const [media, setMedia] = useState<Media[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [variants, setVariants] = useState<Record<string, string>>({});
  const [aiEnabled, setAiEnabled] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [schedAnchor, setSchedAnchor] = useState<null | HTMLElement>(null);
  const [schedAt, setSchedAt] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const [accountsErr, setAccountsErr] = useState<string | null>(null);
  // Warn before a refresh / tab close throws away a post being written (UX-017).
  useUnsavedGuard(!busy && (!!body.trim() || media.length > 0), { page: true });

  // Only ACTIVE accounts are publishable (change request item 13). Reconnect happens in Settings.
  const loadAccounts = () => {
    api.get<Account[]>('/social/accounts?activeOnly=true')
      .then((r) => { setAccounts(r.data ?? []); setAccountsErr(null); })
      .catch((e) => setAccountsErr(errMsg(e)));
  };
  useEffect(() => {
    loadAccounts();
    api.get<{ aiEnabled: boolean }>('/social/capabilities').then((r) => setAiEnabled(!!r.data?.aiEnabled)).catch(() => {});
  }, []);

  const selectedPlatforms = useMemo(() => {
    const set = new Set<Platform>();
    accounts.forEach((a) => { if (selected.has(a.id)) set.add(a.platform); });
    return [...set];
  }, [selected, accounts]);

  const toggleAccount = (id: string) => setSelected((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const togglePlatform = (p: Platform) => {
    const ids = accounts.filter((a) => a.platform === p).map((a) => a.id);
    const allOn = ids.length > 0 && ids.every((id) => selected.has(id));
    setSelected((prev) => { const n = new Set(prev); ids.forEach((id) => allOn ? n.delete(id) : n.add(id)); return n; });
  };

  const upload = async (file: File) => {
    setUploading(true);
    try {
      const fd = new FormData(); fd.append('file', file);
      const { data } = await api.post<Media>('/social/media/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setMedia((m) => [...m, data]);
    } catch (e) { toast.error(errMsg(e)); } finally { setUploading(false); }
  };

  const aiAssist = async (action: string) => {
    try {
      const { data } = await api.post<{ text: string; enabled: boolean }>('/social/ai/assist', { action, text: body });
      if (data.text) setBody(action === 'hashtags' ? `${body}\n\n${data.text}` : data.text);
      else toast.info(data.enabled ? 'AI returned nothing' : 'AI is not configured');
    } catch (e) { toast.error(errMsg(e)); }
  };

  const aiAdapt = async () => {
    if (!selectedPlatforms.length) { toast.info('Select at least one platform first'); return; }
    try {
      const { data } = await api.post<{ variants: Record<string, string>; enabled: boolean }>('/social/ai/adapt', { text: body, platforms: selectedPlatforms });
      if (data.enabled) { setVariants(data.variants ?? {}); toast.success('Adapted per platform'); }
      else toast.info('AI is not configured — using the same text everywhere');
    } catch (e) { toast.error(errMsg(e)); }
  };

  const buildPayload = () => ({
    body, media,
    targets: accounts.filter((a) => selected.has(a.id)).map((a) => ({ accountId: a.id, adaptedBody: variants[a.platform] || body })),
  });

  const createPost = async () => {
    const { data } = await api.post<{ id: string }>('/social/posts', buildPayload());
    return data.id;
  };

  const saveDraft = async () => { setBusy(true); try { await createPost(); toast.success('Draft saved'); onDone(); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); } };

  const publishNow = async () => {
    if (!selected.size) { toast.info('Select at least one account'); return; }
    setBusy(true);
    try { const id = await createPost(); await api.post(`/social/posts/${id}/publish`); toast.success('Publishing…'); onDone(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  const schedule = async () => {
    if (!schedAt) { toast.info('Pick a date/time'); return; }
    setBusy(true); setSchedAnchor(null);
    try { const id = await createPost(); await api.post(`/social/posts/${id}/schedule`, { at: new Date(schedAt).toISOString() }); toast.success('Scheduled'); onDone(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Grid container spacing={2}>
      {/* Left — editor */}
      <Grid item xs={12} md={7}>
        <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
          <Typography variant="subtitle2" fontWeight={700} gutterBottom>Content</Typography>
          <TextField fullWidth multiline minRows={5} placeholder="Write your post here…" value={body} onChange={(e) => setBody(e.target.value)} />

          <Stack direction="row" spacing={1} sx={{ mt: 1, flexWrap: 'wrap', gap: 1 }}>
            <Button size="small" startIcon={<UploadRoundedIcon />} onClick={() => fileRef.current?.click()} disabled={uploading}>
              {uploading ? 'Uploading…' : 'Upload media'}
            </Button>
            <input ref={fileRef} type="file" accept="image/*,video/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.currentTarget.value = ''; }} />
            <Tooltip title={aiEnabled ? '' : 'AI not configured (set GEMINI_API_KEY)'}>
              <span><Button size="small" startIcon={<AutoAwesomeRoundedIcon />} onClick={() => aiAssist('generate')} disabled={!aiEnabled}>AI Generate</Button></span>
            </Tooltip>
            <Button size="small" onClick={() => aiAssist('rewrite')} disabled={!aiEnabled}>Rewrite</Button>
            <Button size="small" onClick={() => aiAssist('shorten')} disabled={!aiEnabled}>Shorten</Button>
            <Button size="small" onClick={() => aiAssist('hashtags')} disabled={!aiEnabled}>Hashtags</Button>
            <Button size="small" startIcon={<AutoAwesomeRoundedIcon />} onClick={aiAdapt} disabled={!aiEnabled}>AI Adapt per platform</Button>
          </Stack>

          {media.length > 0 && (
            <Stack direction="row" spacing={1} sx={{ mt: 1.5, flexWrap: 'wrap', gap: 1 }}>
              {media.map((m, i) => (
                <Box key={i} sx={{ position: 'relative' }}>
                  {m.kind === 'image'
                    // a phase-0 upload lives in the private bucket and is read with the person's login
                    ? (m.url.startsWith('/social/media/')
                      ? <Box sx={{ width: 72, height: 72, borderRadius: 1, overflow: 'hidden', display: 'grid', placeItems: 'center', bgcolor: 'action.hover' }}><AuthImg path={m.url} alt={m.name || 'media'} sx={{ width: 72, height: 72, objectFit: 'cover' }} /></Box>
                      : <Avatar variant="rounded" src={m.url} sx={{ width: 72, height: 72 }} />)
                    : <Box sx={{ width: 72, height: 72, borderRadius: 1, bgcolor: '#000', color: '#fff', display: 'grid', placeItems: 'center', fontSize: 11 }}>🎬 video</Box>}
                  <Tooltip title="Remove media">
                    <IconButton size="small" aria-label={`Remove ${m.name || 'media'}`} onClick={() => setMedia((mm) => mm.filter((_, j) => j !== i))}
                      sx={{ position: 'absolute', top: -8, right: -8, bgcolor: 'background.paper', boxShadow: 1 }}><DeleteRoundedIcon fontSize="small" /></IconButton>
                  </Tooltip>
                </Box>
              ))}
            </Stack>
          )}

          {Object.keys(variants).length > 0 && (
            <Box sx={{ mt: 2 }}>
              <Divider sx={{ mb: 1 }}><Chip size="small" label="Per-platform (editable)" /></Divider>
              {selectedPlatforms.map((p) => (
                <Box key={p} sx={{ mb: 1 }}>
                  <Typography variant="caption" sx={{ color: PLATFORM_META[p].color, fontWeight: 700 }}>{PLATFORM_META[p].emoji} {PLATFORM_META[p].label}</Typography>
                  <TextField fullWidth multiline minRows={2} size="small" value={variants[p] ?? body}
                    onChange={(e) => setVariants((v) => ({ ...v, [p]: e.target.value }))} />
                </Box>
              ))}
            </Box>
          )}
        </Paper>
      </Grid>

      {/* Right — destinations + actions */}
      <Grid item xs={12} md={5}>
        <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
          <Typography variant="subtitle2" fontWeight={700} gutterBottom>Destinations</Typography>
          {accountsErr && <LoadError compact what="accounts" error={accountsErr} onRetry={loadAccounts} />}
          {!accountsErr && accounts.length === 0 && (
            <Typography variant="body2" color="text.secondary">
              No active accounts. Connect them in <MuiLink component="button" type="button" onClick={() => navigate('/settings/integrations/social')}>Settings → Integrations → Social Media</MuiLink>.
            </Typography>
          )}
          {PLATFORMS.map((p) => {
            const list = accounts.filter((a) => a.platform === p);
            if (!list.length) return null;
            const allOn = list.every((a) => selected.has(a.id));
            return (
              <Box key={p} sx={{ mb: 1 }}>
                <FormControlLabel
                  control={<Checkbox size="small" checked={allOn} indeterminate={!allOn && list.some((a) => selected.has(a.id))} onChange={() => togglePlatform(p)} />}
                  label={<Typography variant="body2" fontWeight={700} sx={{ color: PLATFORM_META[p].color }}>{PLATFORM_META[p].emoji} {PLATFORM_META[p].label}</Typography>}
                />
                <Stack sx={{ pl: 3 }}>
                  {list.map((a) => (
                    <FormControlLabel key={a.id} control={<Checkbox size="small" checked={selected.has(a.id)} onChange={() => toggleAccount(a.id)} />}
                      label={<Typography variant="body2">{a.accountName}{a.username ? ` · @${a.username}` : ''}</Typography>} />
                  ))}
                </Stack>
              </Box>
            );
          })}

          <Divider sx={{ my: 1.5 }} />
          <Typography variant="body2" fontWeight={700} sx={{ mb: 1 }}>{selected.size} destination{selected.size === 1 ? '' : 's'} selected</Typography>
          <Stack spacing={1}>
            <Button variant="contained" fullWidth startIcon={busy ? <CircularProgress size={16} /> : <SendRoundedIcon />} disabled={busy || !selected.size} onClick={publishNow}>
              Publish to {selected.size} account{selected.size === 1 ? '' : 's'}
            </Button>
            <Stack direction="row" spacing={1}>
              <Button variant="outlined" fullWidth startIcon={<ScheduleRoundedIcon />} disabled={busy} onClick={(e) => setSchedAnchor(e.currentTarget)}>Schedule</Button>
              <Button variant="outlined" fullWidth startIcon={<SaveRoundedIcon />} disabled={busy} onClick={saveDraft}>Save Draft</Button>
            </Stack>
          </Stack>
          <Menu anchorEl={schedAnchor} open={Boolean(schedAnchor)} onClose={() => setSchedAnchor(null)}>
            <Box sx={{ p: 2, width: 260 }}>
              <Typography variant="caption" color="text.secondary">Schedule (Asia/Bangkok)</Typography>
              <TextField type="datetime-local" size="small" fullWidth value={schedAt} onChange={(e) => setSchedAt(e.target.value)} sx={{ my: 1 }} InputLabelProps={{ shrink: true }} />
              <Button variant="contained" fullWidth onClick={schedule} disabled={busy}>Confirm schedule</Button>
            </Box>
          </Menu>
        </Paper>
      </Grid>
    </Grid>
  );
}
