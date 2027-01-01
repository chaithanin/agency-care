import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Divider, Drawer, IconButton, Link, Stack, TextField, Typography,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { api, errMsg } from '../../api/client';
import { toast } from '../../components/toast';
import AuthImg from '../../components/AuthImg';
import { useMayPostByHand } from '../../auth/exportAccess';
import { approvedCopy, approvedSave } from '../../utils/dataLock';
import { formatDateTime } from '../../utils/format';

/**
 * Guided publishing for one account (2026-11-27, Social Center phase 3). Everything the person needs
 * to post by hand: where to go, the caption to paste, the files to add, the steps. They confirm with
 * the post's link. Agency Care never signs in to Facebook or Instagram and never posts by itself.
 */
export interface TaskDetail {
  id: string; platform: 'facebook' | 'instagram'; mode: string; status: string; statusLabel: string; error: string | null;
  account: { id: string; name: string; handle: string | null; profileUrl: string | null; type: string | null };
  assignee: { id: string; name: string } | null; intendedAt: string | null; confirmedAt: string | null; confirmedBy: string | null;
  evidenceUrl: string | null; externalUrl?: string | null; overdue: boolean; caption: string; body: string; hashtags: string | null;
  media: { id: string; url: string; mime: string; kind: string; name?: string | null }[];
  openUrl: string; steps: string[]; canAct: boolean; isManager: boolean;
  events: { from: string; to: string; by: string; at: string; note: string | null }[];
}
export const STATUS_COLOR: Record<string, 'default' | 'info' | 'success' | 'error' | 'warning' | 'primary'> = {
  ready: 'info', in_progress: 'warning', confirmed: 'success', failed: 'error', cancelled: 'default', queued: 'info', published: 'primary',
};

/**
 * Copy a caption to post by hand. Only Marketing staff and Admin accounts get the button (owner,
 * 2027-01-01); it goes through the lock's one approved way out (utils/dataLock.ts).
 */
export async function copyText(text: string, what: string) {
  try { await approvedCopy(text); toast.success(`${what} copied`); } catch { toast.info('This browser would not copy it. Select the text and copy it'); }
}

/** Save a post's picture or video to post by hand, as copyText. */
async function saveMedia(url: string, filename: string) {
  const r = await api.get(url, { responseType: 'blob' });
  approvedSave(r.data as Blob, filename);
}

export default function GuidedTaskDrawer({ taskId, onClose, onChanged }: { taskId: string | null; onClose: () => void; onChanged: () => void }) {
  const [t, setT] = useState<TaskDetail | null>(null);
  // Marketing staff post by hand: they keep Copy caption / hashtags and the media Download here (owner, 2027-01-01)
  const postByHand = useMayPostByHand();
  const [error, setError] = useState('');
  const [link, setLink] = useState('');
  const [note, setNote] = useState('');
  const [shot, setShot] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const shotRef = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    if (!taskId) return;
    setError(''); setT(null); setLink(''); setNote(''); setShot(null);
    api.get<TaskDetail>(`/social-center/tasks/${taskId}`).then((r) => setT(r.data)).catch((e) => setError(errMsg(e)));
  }, [taskId]);
  useEffect(load, [load]);

  const act = async (action: string, body: Record<string, unknown> = {}, done = 'Saved') => {
    setBusy(true);
    try { await api.post(`/social-center/tasks/${taskId}/${action}`, body); toast.success(done); load(); onChanged(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const uploadShot = async (file: File) => {
    const fd = new FormData(); fd.append('file', file);
    setBusy(true);
    try { const r = await api.post('/social/media/upload', fd); setShot({ id: r.data.id, name: r.data.name }); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  const open = t && ['ready', 'in_progress'].includes(t.status) && t.mode === 'manual';
  const name = t?.platform === 'instagram' ? 'Instagram' : 'Facebook';

  return (
    <Drawer anchor="right" open={!!taskId} onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: 520 }, p: 2 } }}>
      <Stack direction="row" alignItems="center" mb={1}>
        <Typography variant="h6" fontWeight={700} sx={{ flex: 1 }}>{t?.mode === 'official' ? 'Through Meta' : 'Publish by hand'}</Typography>
        <IconButton aria-label="Close" onClick={onClose}><CloseRoundedIcon /></IconButton>
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
      {!t && !error && <CircularProgress size={24} />}
      {t && (
        <Stack gap={2}>
          <Box>
            <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
              <Typography fontWeight={700}>{t.account.name}</Typography>
              <Chip size="small" label={name} />
              <Chip size="small" color={STATUS_COLOR[t.status] ?? 'default'} label={t.statusLabel} />
              {t.overdue && <Chip size="small" color="error" variant="outlined" label="Overdue" />}
            </Stack>
            <Typography variant="caption" color="text.secondary">
              {t.account.type}{t.account.handle ? ` · @${t.account.handle}` : ''}{t.assignee ? ` · for ${t.assignee.name}` : ''}{t.intendedAt ? ` · by ${formatDateTime(t.intendedAt)}` : ''}
            </Typography>
          </Box>
          {t.error && <Alert severity={t.status === 'failed' ? 'error' : 'info'}>{t.error}</Alert>}
          {t.status === 'confirmed' && (
            <Alert severity="success">
              Confirmed by {t.confirmedBy} on {t.confirmedAt ? formatDateTime(t.confirmedAt) : ''}. This is their confirmation; Meta does not report personal posts back.
              {t.evidenceUrl && <> <Link href={t.evidenceUrl} target="_blank" rel="noopener noreferrer">Open the post</Link></>}
            </Alert>
          )}

          {t.mode === 'official' && (
            <Alert severity={t.status === 'published' ? 'success' : t.status === 'failed' ? 'error' : 'info'}>
              {t.status === 'published'
                ? <>Published through Meta{t.confirmedAt ? ` on ${formatDateTime(t.confirmedAt)}` : ''}. Meta returned the post.{t.externalUrl && <> <Link href={t.externalUrl} target="_blank" rel="noopener noreferrer">Open the post</Link></>}</>
                : t.status === 'queued' ? 'Queued: this account is connected through Meta and is published automatically at the intended time. Nobody posts it by hand.'
                  : 'This account is connected through Meta; nobody posts it by hand.'}
            </Alert>
          )}
          {t.mode === 'manual' && <Button variant="contained" href={t.openUrl} target="_blank" rel="noopener noreferrer" disabled={!open}>Open {t.account.profileUrl ? `${t.account.name} on ${name}` : name}</Button>}

          <Box>
            <Stack direction="row" justifyContent="space-between" alignItems="center" mb={0.5}>
              <Typography variant="subtitle2" fontWeight={700}>Caption</Typography>
              {postByHand && <Stack direction="row" gap={0.5}>
                <Button size="small" onClick={() => copyText(t.caption, 'Caption')}>Copy caption</Button>
                {t.hashtags && <Button size="small" onClick={() => copyText(t.hashtags!, 'Hashtags')}>Copy hashtags</Button>}
              </Stack>}
            </Stack>
            <Box sx={{ p: 1.5, borderRadius: 1, bgcolor: 'action.hover', whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 14 }}>{t.caption || '(no text)'}</Box>
          </Box>

          {!!t.media.length && (
            <Box>
              <Typography variant="subtitle2" fontWeight={700} mb={0.5}>Photos and videos, in this order</Typography>
              <Stack direction="row" gap={1} flexWrap="wrap">
                {t.media.map((m, i) => (
                  <Stack key={m.id} gap={0.5} alignItems="center">
                    <Box sx={{ width: 96, height: 96, borderRadius: 1, overflow: 'hidden', bgcolor: 'action.hover', display: 'grid', placeItems: 'center' }}>
                      {m.kind === 'image' ? <AuthImg path={m.url} alt={m.name ?? `file ${i + 1}`} sx={{ width: 96, height: 96, objectFit: 'cover' }} /> : <Typography variant="caption">Video {i + 1}</Typography>}
                    </Box>
                    {postByHand && <Button size="small" onClick={() => saveMedia(m.url, m.name || `post-${i + 1}.${m.mime.split('/')[1] ?? 'jpg'}`).catch((e) => toast.error(errMsg(e)))}>Download</Button>}
                  </Stack>
                ))}
              </Stack>
            </Box>
          )}

          {t.mode === 'manual' && !!t.steps.length && <Box>
            <Typography variant="subtitle2" fontWeight={700} mb={0.5}>Steps</Typography>
            <ol style={{ margin: 0, paddingLeft: 20 }}>{t.steps.map((s) => <li key={s}><Typography variant="body2">{s}</Typography></li>)}</ol>
          </Box>}

          {open && t.canAct && (
            <>
              <Divider />
              {t.status === 'ready' && <Button variant="outlined" disabled={busy} onClick={() => act('start', {}, 'Marked as in progress')}>I'm publishing it now</Button>}
              <TextField size="small" label={`Link to the ${name} post (required)`} placeholder={t.platform === 'instagram' ? 'https://www.instagram.com/p/…' : 'https://www.facebook.com/…'} value={link} onChange={(e) => setLink(e.target.value)} />
              <Stack direction="row" gap={1} alignItems="center">
                <Button size="small" disabled={busy} onClick={() => shotRef.current?.click()}>{shot ? `Screenshot: ${shot.name}` : 'Add a screenshot (optional)'}</Button>
                <input ref={shotRef} hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadShot(f); e.currentTarget.value = ''; }} />
              </Stack>
              <Button variant="contained" color="success" disabled={busy || !link.trim()} onClick={() => act('confirm', { evidenceUrl: link, evidenceFileId: shot?.id }, 'Confirmed as published')}>Confirm published</Button>
              <TextField size="small" label="Couldn't publish? Say why" value={note} onChange={(e) => setNote(e.target.value)} />
              <Button color="error" disabled={busy || !note.trim()} onClick={() => act('fail', { note }, 'Marked as failed')}>Couldn't publish</Button>
            </>
          )}
          {t.isManager && ['ready', 'in_progress', 'failed'].includes(t.status) && t.mode === 'manual' && <Button color="inherit" disabled={busy} onClick={() => act('cancel', { note: 'Cancelled' }, 'Cancelled')}>Cancel this task</Button>}
          {t.isManager && ['confirmed', 'failed', 'cancelled'].includes(t.status) && t.mode === 'manual' && (
            <Stack gap={1}>
              <TextField size="small" label="Reopen: say why" value={note} onChange={(e) => setNote(e.target.value)} />
              <Button color="inherit" disabled={busy || !note.trim()} onClick={() => act('reopen', { note }, 'Reopened')}>Reopen</Button>
            </Stack>
          )}

          {t.isManager && t.mode === 'official' && ['queued', 'failed'].includes(t.status) && <Button color="inherit" disabled={busy} onClick={() => act('cancel', { note: 'Cancelled' }, 'Cancelled')}>Cancel this task</Button>}
          {!!t.events.length && (
            <Box>
              <Typography variant="subtitle2" fontWeight={700} mb={0.5}>History</Typography>
              {t.events.map((e, i) => <Typography key={i} variant="caption" display="block">{formatDateTime(e.at)} · {e.from} → {e.to} · {e.by}{e.note ? ` — ${e.note}` : ''}</Typography>)}
            </Box>
          )}
        </Stack>
      )}
    </Drawer>
  );
}
