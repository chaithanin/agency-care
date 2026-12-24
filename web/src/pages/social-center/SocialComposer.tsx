import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, IconButton, MenuItem,
  Paper, Stack, TextField, Typography,
} from '@mui/material';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import { api, errMsg } from '../../api/client';
import LoadError from '../../components/LoadError';
import { toast } from '../../components/toast';
import AuthImg from '../../components/AuthImg';
import MarketingApprovalPanel, { ChainView, PlanChip } from '../../components/MarketingApprovalPanel';
import { formatDateTime } from '../../utils/format';
import { useBackTo } from '../../hooks/useBackTo';
import type { Account } from './SocialAccountsTab';

/**
 * Social Center → one post (2026-11-27, phase 2). The master text, then Facebook's and
 * Instagram's own text if they should differ, then text for a single account if it should. Each
 * account shows the most specific text there is. Saved posts are checked for each platform before
 * they can go for approval; a change after they were sent starts the approval again.
 */
interface Media { id: string; url: string; mime: string; kind: 'image' | 'video'; name?: string | null }
interface Variant { platform: 'facebook' | 'instagram'; accountId: string; body: string | null; hashtags: string | null; accountName?: string | null }
interface Post extends ChainView {
  id: string; title: string | null; body: string; hashtags: string | null; platforms: string[]; media: Media[];
  campaignId: string | null; project: string | null; version: number; createdBy: string; updatedAt: string;
  variants: Variant[]; preview: { platform: string; body: string; hashtags: string | null; caption: string; source: string }[]; problems: string[];
}
const PLATFORM = { facebook: 'Facebook', instagram: 'Instagram' } as const;
const LIMIT = { facebook: 63206, instagram: 2200 } as const;

export default function SocialComposer({ id }: { id: string }) {
  const nav = useNavigate();
  const backToPosts = useBackTo('/social-center/posts');
  const [post, setPost] = useState<Post | null>(null);
  const [draft, setDraft] = useState<Post | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [campaigns, setCampaigns] = useState<{ id: string; name: string }[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [library, setLibrary] = useState<{ id: string; name: string; images: { id: string; name: string }[] }[]>([]);
  const [libOpen, setLibOpen] = useState(false);
  const [tplName, setTplName] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const dirty = JSON.stringify(post && pick(post)) !== JSON.stringify(draft && pick(draft));

  const load = useCallback(() => {
    setError('');
    api.get<Post>(`/social-center/posts/${id}`).then((r) => { setPost(r.data); setDraft(r.data); }).catch((e) => setError(errMsg(e)));
  }, [id]);
  useEffect(load, [load]);
  useEffect(() => {
    api.get<{ campaigns: { id: string; name: string; archived: boolean }[] }>('/social-center/campaigns').then((r) => setCampaigns(r.data.campaigns.filter((c) => !c.archived))).catch(() => setCampaigns([]));
    api.get<{ accounts: Account[] }>('/social-center/accounts', { params: { status: 'active' } }).then((r) => setAccounts(r.data.accounts)).catch(() => setAccounts([]));
  }, []);

  if (error) return <LoadError what="the post" error={error} onRetry={load} />;
  if (!post || !draft) return <CircularProgress size={24} />;
  const editable = post.state !== 'archived';
  const set = (patch: Partial<Post>) => setDraft({ ...draft, ...patch });
  const variant = (platform: 'facebook' | 'instagram', accountId = '') => draft.variants.find((v) => v.platform === platform && v.accountId === accountId);
  const setVariant = (platform: 'facebook' | 'instagram', accountId: string, patch: Partial<Variant>) => {
    const rest = draft.variants.filter((v) => !(v.platform === platform && v.accountId === accountId));
    const cur = variant(platform, accountId) ?? { platform, accountId, body: null, hashtags: null };
    set({ variants: [...rest, { ...cur, ...patch }] });
  };

  const save = async () => {
    setBusy(true);
    try {
      await api.patch(`/social-center/posts/${id}`, pick(draft));
      toast.success(post.state === 'draft' ? 'Saved' : 'Saved — it is a draft again and needs both approvals');
      load();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const post_ = async (path: string, done: string, after?: (d: any) => void) => {
    setBusy(true);
    try { const r = await api.post(`/social-center/posts/${id}/${path}`, path === 'save-as-template' ? { name: tplName } : undefined); toast.success(done); after ? after(r.data) : load(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const upload = async (file: File) => {
    const fd = new FormData(); fd.append('file', file);
    setBusy(true);
    try { const r = await api.post<Media>('/social/media/upload', fd); set({ media: [...draft.media, r.data] }); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const fromLibrary = async (attachmentId: string) => {
    setBusy(true);
    try { const r = await api.post<Media>(`/social-center/media/from-creative/${attachmentId}`); set({ media: [...draft.media, r.data] }); setLibOpen(false); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const ai = async (action: string, targetLang?: string) => {
    if (!draft.body.trim()) return;
    setBusy(true);
    try {
      const r = await api.post<{ text: string | null; enabled: boolean }>('/social/ai/assist', { action, text: draft.body, targetLang });
      if (!r.data.enabled || !r.data.text) toast.info('The AI helper is not configured on this server');
      else if (action === 'hashtags') set({ hashtags: r.data.text });
      else set({ body: r.data.text });
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  const accountVariants = draft.variants.filter((v) => v.accountId);

  return (
    <Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} gap={1} mb={2}>
        <Box>
          <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
            <Typography variant="h6" fontWeight={700}>{post.title || 'Untitled post'}</Typography>
            <PlanChip state={post.state} step={post.waitingStep} />
          </Stack>
          <Typography variant="caption" color="text.secondary">v{post.version} · by {post.createdBy} · changed {formatDateTime(post.updatedAt)}</Typography>
        </Box>
        <Stack direction="row" gap={1} flexWrap="wrap">
          <Button onClick={backToPosts}>All posts</Button>
          <Button disabled={busy} onClick={() => post_('duplicate', 'Duplicated', (d) => nav(`/social-center/posts/${d.id}`))}>Duplicate</Button>
          <Button disabled={busy} onClick={() => setTplName(post.title ?? '')}>Save as template</Button>
          {editable && <Button variant="contained" disabled={busy || !dirty} onClick={save}>Save</Button>}
          {(post.state === 'draft' || post.state === 'rejected') && (
            <Button variant="contained" color="success" disabled={busy || dirty || !!post.problems.length} onClick={() => post_('submit', 'Sent for approval')}>Send for approval</Button>
          )}
        </Stack>
      </Stack>
      {editable && ['pending', 'approved'].includes(post.state) && <Alert severity="warning" sx={{ mb: 2 }}>Saving a change takes this back to draft. It then needs step 1 and step 2 again.</Alert>}

      <Grid container spacing={2}>
        <Grid item xs={12} md={7} sx={{ minWidth: 0 }}>
          <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
            <Stack gap={2}>
              <TextField size="small" label="Title (for the team, not posted)" value={draft.title ?? ''} disabled={!editable} onChange={(e) => set({ title: e.target.value })} />
              <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
                <TextField size="small" select fullWidth label="Campaign" value={draft.campaignId ?? ''} disabled={!editable} onChange={(e) => set({ campaignId: e.target.value || null })}>
                  <MenuItem value="">None</MenuItem>{campaigns.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
                </TextField>
                <TextField size="small" fullWidth label="Project" value={draft.project ?? ''} disabled={!editable} onChange={(e) => set({ project: e.target.value })} />
              </Stack>
              <Stack direction="row" gap={2}>
                {(['facebook', 'instagram'] as const).map((p) => (
                  <FormControlLabel key={p} label={PLATFORM[p]} control={<Checkbox checked={draft.platforms.includes(p)} disabled={!editable}
                    onChange={(e) => set({ platforms: e.target.checked ? [...draft.platforms, p] : draft.platforms.filter((x) => x !== p) })} />} />
                ))}
              </Stack>
              <TextField label="Text (master)" value={draft.body} disabled={!editable} multiline minRows={5} onChange={(e) => set({ body: e.target.value })}
                helperText={`${draft.body.length.toLocaleString('en-US')} characters · Instagram allows ${LIMIT.instagram.toLocaleString('en-US')} including hashtags`} />
              <TextField size="small" label="Hashtags" placeholder="#pattaya #poolvilla" value={draft.hashtags ?? ''} disabled={!editable} onChange={(e) => set({ hashtags: e.target.value })} />
              {editable && (
                <Stack direction="row" gap={0.5} flexWrap="wrap">
                  {[['rewrite', 'Rewrite'], ['shorten', 'Shorten'], ['hashtags', 'Suggest hashtags']].map(([a, l]) => <Button key={a} size="small" variant="outlined" disabled={busy || !draft.body.trim()} onClick={() => ai(a)}>{l}</Button>)}
                  <Button size="small" variant="outlined" disabled={busy || !draft.body.trim()} onClick={() => ai('translate', 'Thai')}>To Thai</Button>
                  <Button size="small" variant="outlined" disabled={busy || !draft.body.trim()} onClick={() => ai('translate', 'English')}>To English</Button>
                </Stack>
              )}
            </Stack>
          </Paper>

          <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
              <Typography variant="subtitle2" fontWeight={700}>Photos and videos</Typography>
              {editable && (
                <Stack direction="row" gap={1}>
                  <Button size="small" disabled={busy} onClick={() => { setLibOpen(true); api.get('/marketing-center/creatives/picker').then((r) => setLibrary(r.data.creatives.filter((c: any) => c.images.length))).catch(() => setLibrary([])); }}>From the library</Button>
                  <Button size="small" disabled={busy || draft.media.length >= 10} onClick={() => fileRef.current?.click()}>Upload</Button>
                  <input ref={fileRef} hidden type="file" accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/quicktime,video/webm" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.currentTarget.value = ''; }} />
                </Stack>
              )}
            </Stack>
            {!draft.media.length && <Typography variant="body2" color="text.secondary">None yet. Instagram needs at least one.</Typography>}
            <Stack direction="row" gap={1} flexWrap="wrap">
              {draft.media.map((m, i) => (
                <Box key={m.id} sx={{ position: 'relative', width: 96, height: 96, borderRadius: 1, overflow: 'hidden', bgcolor: 'action.hover', display: 'grid', placeItems: 'center' }}>
                  {m.kind === 'image' ? <AuthImg path={m.url} alt={m.name ?? 'photo'} sx={{ width: 96, height: 96, objectFit: 'cover' }} /> : <Typography variant="caption">Video</Typography>}
                  {editable && <IconButton size="small" aria-label={`Remove ${m.name ?? 'file'}`} onClick={() => set({ media: draft.media.filter((_, j) => j !== i) })} sx={{ position: 'absolute', top: 2, right: 2, bgcolor: 'background.paper' }}><DeleteOutlineRoundedIcon fontSize="small" /></IconButton>}
                </Box>
              ))}
            </Stack>
          </Paper>

          {draft.platforms.map((p) => {
            const v = variant(p as 'facebook' | 'instagram');
            return (
              <Paper key={p} variant="outlined" sx={{ p: 2, mb: 2 }}>
                <Typography variant="subtitle2" fontWeight={700} mb={1}>{PLATFORM[p as 'facebook']}'s own text (optional)</Typography>
                <Stack gap={1.5}>
                  <TextField size="small" multiline minRows={2} label={`Text for ${PLATFORM[p as 'facebook']} — empty uses the master`} value={v?.body ?? ''} disabled={!editable} onChange={(e) => setVariant(p as 'facebook', '', { body: e.target.value })} />
                  <TextField size="small" label={`Hashtags for ${PLATFORM[p as 'facebook']} — empty uses the master`} value={v?.hashtags ?? ''} disabled={!editable} onChange={(e) => setVariant(p as 'facebook', '', { hashtags: e.target.value })} />
                </Stack>
              </Paper>
            );
          })}

          <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
            <Typography variant="subtitle2" fontWeight={700} mb={1}>Text for one account (optional)</Typography>
            {accountVariants.map((v) => (
              <Stack key={`${v.platform}-${v.accountId}`} gap={1} mb={1.5}>
                <Stack direction="row" alignItems="center" gap={1}>
                  <Chip size="small" label={`${PLATFORM[v.platform]} · ${accounts.find((a) => a.id === v.accountId)?.name ?? v.accountName ?? 'account'}`} />
                  {editable && <Button size="small" color="inherit" onClick={() => set({ variants: draft.variants.filter((x) => x !== v) })}>Remove</Button>}
                </Stack>
                <TextField size="small" multiline minRows={2} value={v.body ?? ''} disabled={!editable} onChange={(e) => setVariant(v.platform, v.accountId, { body: e.target.value })} />
              </Stack>
            ))}
            {editable && (
              <TextField size="small" select fullWidth label="Add text for an account" value="" onChange={(e) => { const a = accounts.find((x) => x.id === e.target.value); if (a) setVariant(a.platform, a.id, { body: '' }); }}>
                {accounts.filter((a) => draft.platforms.includes(a.platform) && !accountVariants.some((v) => v.accountId === a.id)).map((a) => <MenuItem key={a.id} value={a.id}>{PLATFORM[a.platform]} · {a.name}</MenuItem>)}
              </TextField>
            )}
          </Paper>
        </Grid>

        <Grid item xs={12} md={5} sx={{ minWidth: 0 }}>
          {!!post.problems.length && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              <Typography variant="body2" fontWeight={600}>Before it can be sent{dirty ? ' (as last saved)' : ''}:</Typography>
              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{post.problems.map((p) => <li key={p}>{p}</li>)}</ul>
            </Alert>
          )}
          {post.preview.map((pv) => (
            <Paper key={pv.platform} variant="outlined" sx={{ p: 2, mb: 2 }}>
              <Typography variant="subtitle2" fontWeight={700} mb={1}>Preview · {PLATFORM[pv.platform as 'facebook']}{dirty ? ' (as last saved)' : ''}</Typography>
              {post.media[0]?.kind === 'image' && <AuthImg path={post.media[0].url} alt="first photo" sx={{ width: '100%', maxHeight: 240, objectFit: 'cover', borderRadius: 1, mb: 1 }} />}
              <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{pv.caption || '(no text)'}</Typography>
              <Typography variant="caption" color="text.secondary">{pv.caption.length.toLocaleString('en-US')} of {LIMIT[pv.platform as 'facebook'].toLocaleString('en-US')} characters · text from the {pv.source}</Typography>
            </Paper>
          ))}
          <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
            <MarketingApprovalPanel id={post.id} chain={post} onDone={load} decideUrl={`/social-center/posts/${post.id}/decide`} />
          </Paper>
          {editable && <Button color="inherit" size="small" disabled={busy} onClick={() => post_('archive', 'Archived')}>Archive this post</Button>}
        </Grid>
      </Grid>

      <Dialog open={libOpen} onClose={() => setLibOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>From the creative library</DialogTitle>
        <DialogContent>
          {!library.length && <Typography variant="body2" color="text.secondary">No library item has an image yet.</Typography>}
          {library.map((c) => (
            <Box key={c.id} mb={1.5}>
              <Typography variant="body2" fontWeight={600}>{c.name}</Typography>
              <Stack direction="row" gap={1} flexWrap="wrap">{c.images.map((i) => <Button key={i.id} size="small" variant="outlined" disabled={busy} onClick={() => fromLibrary(i.id)}>{i.name}</Button>)}</Stack>
            </Box>
          ))}
        </DialogContent>
        <DialogActions><Button onClick={() => setLibOpen(false)}>Close</Button></DialogActions>
      </Dialog>

      <Dialog open={tplName !== null} onClose={() => setTplName(null)} fullWidth maxWidth="xs">
        <DialogTitle>Save as a template</DialogTitle>
        <DialogContent><TextField size="small" fullWidth sx={{ mt: 1 }} label="Template name" value={tplName ?? ''} onChange={(e) => setTplName(e.target.value)} /></DialogContent>
        <DialogActions>
          <Button onClick={() => setTplName(null)}>Cancel</Button>
          <Button variant="contained" disabled={busy || !tplName?.trim()} onClick={() => post_('save-as-template', 'Template saved', () => setTplName(null))}>Save</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function pick(p: Post) {
  return {
    title: p.title, body: p.body, hashtags: p.hashtags, platforms: p.platforms, media: p.media, campaignId: p.campaignId, project: p.project,
    variants: p.variants.map((v) => ({ platform: v.platform, accountId: v.accountId, body: v.body, hashtags: v.hashtags })),
  };
}
