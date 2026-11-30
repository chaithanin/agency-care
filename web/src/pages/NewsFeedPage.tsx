import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Avatar, Box, Paper, Stack, Typography, Chip, Button, IconButton, Divider, TextField, MenuItem,
  Dialog, DialogTitle, DialogContent, DialogActions, Alert, Grid,
  ToggleButtonGroup, ToggleButton, Link as MuiLink, Switch, FormControlLabel, Snackbar, Tooltip,
} from '@mui/material';
import CampaignIcon from '@mui/icons-material/Campaign';
import AddIcon from '@mui/icons-material/Add';
import RefreshIcon from '@mui/icons-material/Refresh';
import ThumbUpIcon from '@mui/icons-material/ThumbUp';
import ThumbUpOffAltIcon from '@mui/icons-material/ThumbUpOffAlt';
import BookmarkIcon from '@mui/icons-material/Bookmark';
import BookmarkBorderIcon from '@mui/icons-material/BookmarkBorder';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import PushPinIcon from '@mui/icons-material/PushPin';
import BarChartIcon from '@mui/icons-material/BarChart';
import SendIcon from '@mui/icons-material/Send';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { useRealtime } from '../realtime/realtime';
import { statusColor } from '../utils/status';
import { formatDateTime } from '../utils/format';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { ListSkeleton } from '../components/Skeletons';
import StaffName from '../components/StaffName';
import { initialsOf } from '../components/PersonChip';
import { staffPhotoFor, useStaffPhotos } from '../hooks/useStaffPhotos';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useDraft } from '../hooks/useDraft';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';

interface Attachment { url: string; name?: string }
interface Ann {
  id: string; title: string; category: string; summary?: string; content?: string;
  coverImage?: string; attachments: Attachment[]; linkUrl?: string;
  priority: string; requireAck: boolean; isPinned: boolean; status: string;
  publishedAt?: string; expiredAt?: string; authorId?: string; authorName?: string;
  readCount: number; likeCount: number; commentCount: number;
  isRead: boolean; isAcknowledged: boolean; isLiked: boolean; isBookmarked: boolean;
  comments?: { id: string; userId?: string; userName?: string; message?: string; createdAt: string }[];
}

const CAT_LABEL: Record<string, string> = {
  company_news: 'Company News', sales: 'Sales', agency: 'Agency', promotion: 'Promotion',
  project_update: 'Project Update', meeting: 'Meeting', training: 'Training', event: 'Event',
  policy: 'Policy', maintenance: 'System Maintenance', emergency: 'Emergency', general: 'General Notice',
};
// Announcement priorities use their own words; map them onto the shared priority scale
// (normal ≈ low, important ≈ medium, critical ≈ urgent) so the colors match the rest of the app.
const PRIORITY_ALIAS: Record<string, string> = { normal: 'low', important: 'medium', critical: 'urgent' };
const priorityColor = (p: string) => statusColor(PRIORITY_ALIAS[p] ?? p, 'priority');
const AUDIENCE_ROLES = ['sales', 'closer', 'agency_support', 'agency_support_manager', 'businessman', 'manager', 'admin', 'hr', 'marketing', 'super_admin'];

export default function NewsFeedPage() {
  const { user } = useAuth();
  const photos = useStaffPhotos();
  // Admin · IT(super_admin) · Manager · HR · Marketing can publish announcements
  const canAuthor = ['admin', 'super_admin', 'manager', 'hr', 'marketing'].includes(user?.role ?? '');
  const [sp, setSp] = useSearchParams();
  const [rows, setRows] = useState<Ann[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [detail, setDetail] = useState<Ann | null>(null);
  const [comment, setComment] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [toast, setToast] = useState('');
  const [statsFor, setStatsFor] = useState<any | null>(null);
  const category = sp.get('category') ?? '';
  const search = sp.get('search') ?? '';
  const bookmarked = sp.get('bookmarked') === 'true';

  const load = useCallback(() => {
    setLoading(true);
    const params: Record<string, string> = {};
    if (category) params.category = category;
    if (search) params.search = search;
    if (bookmarked) params.bookmarked = 'true';
    api.get<Ann[]>('/announcements', { params })
      .then((r) => { setRows(r.data ?? []); setLoadErr(null); }).catch((e) => setLoadErr(errMsg(e))).finally(() => setLoading(false));
  }, [category, search, bookmarked]);
  useEffect(() => { load(); }, [load]);
  useRealtime(['announcements'], () => load());

  const openId = sp.get('id');
  const openDetail = useCallback(async (id: string) => {
    try { const { data } = await api.get<Ann>(`/announcements/${id}`); setDetail(data); load(); }
    catch (e) { setErr(errMsg(e)); }
  }, [load]);
  useEffect(() => { if (openId) openDetail(openId); }, [openId, openDetail]);
  const closeDetail = () => { setDetail(null); setComment(''); const n = new URLSearchParams(sp); n.delete('id'); setSp(n, { replace: true }); };

  const setParam = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };

  const interact = async (a: Ann, kind: string, message?: string) => {
    try { await api.post(`/announcements/${a.id}/interact`, { kind, message }); load(); if (detail) await openDetail(detail.id); }
    catch (e) { setErr(errMsg(e)); }
  };
  const acknowledge = async (a: Ann) => {
    try { await api.post(`/announcements/${a.id}/acknowledge`); load(); if (detail) await openDetail(detail.id); }
    catch (e) { setErr(errMsg(e)); }
  };
  // เผยแพร่ข่าว draft ของตัวเองทันทีจากหน้า feed (ทุกอันในนี้ที่ยังไม่ published = ข่าวของ user เอง)
  const publishNow = async (a: Ann) => {
    try { const { data } = await api.post<{ notified?: { web: number; line: number } }>(`/announcements/${a.id}/publish`); const n = data?.notified; setToast(n ? `Published — ${n.web} in-app · ${n.line} LINE` : 'Published'); load(); }
    catch (e) { setErr(errMsg(e)); }
  };
  const openStats = async (a: Ann) => {
    try { const { data } = await api.get(`/announcements/${a.id}/stats`); setStatsFor({ ...data, title: a.title }); }
    catch (e) { setErr(errMsg(e)); }
  };
  const fmt = (d?: string) => (d ? formatDateTime(d) : '');

  return (
    <Box sx={{ maxWidth: 860, mx: 'auto' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
        <Stack direction="row" spacing={1} alignItems="center">
          <CampaignIcon color="primary" />
          <Typography variant="h5" fontWeight={800} sx={{ fontSize: { xs: '1.05rem', md: '1.5rem' } }}>Company News</Typography>
        </Stack>
        <Stack direction="row" spacing={1}>
          <PageHistoryButton />
          <Button size="small" startIcon={<RefreshIcon />} onClick={load}>Refresh</Button>
          {canAuthor && <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => setCreateOpen(true)}>New Announcement</Button>}
        </Stack>
      </Stack>

      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      {/* Filters */}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} mb={1.5}>
        <TextField size="small" fullWidth placeholder="Search announcements…" defaultValue={search}
          onKeyDown={(e) => { if (e.key === 'Enter') setParam('search', (e.target as HTMLInputElement).value); }} />
        <TextField select size="small" label="Category" value={category} onChange={(e) => setParam('category', e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="">All</MenuItem>
          {Object.entries(CAT_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
        </TextField>
        <ToggleButtonGroup size="small" exclusive value={bookmarked ? 'bm' : 'all'} onChange={(_, v) => setParam('bookmarked', v === 'bm' ? 'true' : '')}>
          <ToggleButton value="all">All</ToggleButton>
          <ToggleButton value="bm" aria-label="Bookmarked only"><BookmarkIcon fontSize="small" /></ToggleButton>
        </ToggleButtonGroup>
      </Stack>

      {loadErr ? (
        <LoadError what="announcements" error={loadErr} onRetry={load} />
      ) : loading && rows.length === 0 ? (
        <Paper><ListSkeleton rows={4} /></Paper>
      ) : rows.length === 0 ? (
        <Paper>
          {category || search || bookmarked
            ? <EmptyState icon={<CampaignIcon />} title="No matching announcements"
                message={bookmarked ? 'You have no bookmarked announcements here. Switch to All or clear the search and category.' : 'Try a different search, or clear the category filter.'} />
            : <EmptyState icon={<CampaignIcon />} title="No announcements yet"
                message={canAuthor ? 'Publish an announcement to share news with the team.' : 'Company news will show up here when it is published.'}
                onCreate={canAuthor ? () => setCreateOpen(true) : undefined} createLabel="New Announcement" />}
        </Paper>
      ) : (
        <Stack spacing={2}>
          {rows.map((a) => (
            <Paper key={a.id} sx={{ overflow: 'hidden', borderLeft: a.isRead ? 'none' : '4px solid', borderColor: 'primary.main' }}>
              {a.coverImage && (
                <Box component="img" src={a.coverImage} alt={a.title}
                  sx={{ width: '100%', maxHeight: 240, objectFit: 'cover', display: 'block', cursor: 'pointer' }}
                  onClick={() => openDetail(a.id)} />
              )}
              <Box sx={{ p: 2 }}>
                <Stack direction="row" spacing={0.7} flexWrap="wrap" useFlexGap alignItems="center" mb={0.5}>
                  {a.isPinned && <PushPinIcon fontSize="small" color="warning" />}
                  {/* ข่าวของตัวเองที่ยังไม่เผยแพร่ — เตือนให้กด Publish */}
                  {a.status === 'draft' && <Chip size="small" color="warning" label="⚠️ Draft — not published" />}
                  {a.status === 'scheduled' && <Chip size="small" color="info" variant="outlined" label="⏰ Scheduled" />}
                  <Chip size="small" label={CAT_LABEL[a.category] ?? a.category} />
                  {a.priority !== 'normal' && <Chip size="small" color={priorityColor(a.priority)} label={a.priority} />}
                  {a.requireAck && !a.isAcknowledged && <Chip size="small" color="error" variant="outlined" label="Acknowledge required" />}
                  {a.status === 'published' && !a.isRead && <Chip size="small" color="primary" variant="outlined" label="New" />}
                </Stack>
                <Typography variant="h6" fontWeight={800} sx={{ cursor: 'pointer' }} onClick={() => openDetail(a.id)}>{a.title}</Typography>
                {a.summary && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{a.summary}</Typography>}
                <Typography variant="caption" color="text.disabled" display="block" mt={0.5}>
                  <StaffName name={a.authorName} userId={a.authorId} inline variant="caption" color="text.disabled" size={18} /> · {fmt(a.publishedAt)} · 👁 {a.readCount}
                </Typography>

                {a.status !== 'published' && (
                  <Alert severity="warning" sx={{ mt: 1, py: 0.2 }}
                    action={<Button size="small" variant="contained" color="warning" onClick={() => publishNow(a)}>🚀 Publish now</Button>}>
                    This post is not published yet — nobody has received it, on the app or on LINE.
                  </Alert>
                )}

                <Divider sx={{ my: 1.5 }} />
                <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Button size="small" startIcon={a.isLiked ? <ThumbUpIcon /> : <ThumbUpOffAltIcon />}
                    color={a.isLiked ? 'primary' : 'inherit'} onClick={() => interact(a, 'like')}>
                    {a.likeCount}
                  </Button>
                  <Button size="small" startIcon={<ChatBubbleOutlineIcon />} onClick={() => openDetail(a.id)}>{a.commentCount}</Button>
                  <Tooltip title={a.isBookmarked ? 'Remove bookmark' : 'Bookmark'}>
                    <IconButton size="small" aria-label={a.isBookmarked ? 'Remove bookmark' : 'Bookmark'} aria-pressed={a.isBookmarked}
                      onClick={() => interact(a, 'bookmark')} color={a.isBookmarked ? 'primary' : 'default'}>
                      {a.isBookmarked ? <BookmarkIcon fontSize="small" /> : <BookmarkBorderIcon fontSize="small" />}
                    </IconButton>
                  </Tooltip>
                  {a.attachments?.length > 0 && (
                    <Chip size="small" icon={<AttachFileIcon />} label={a.attachments.length} variant="outlined" />
                  )}
                  <Box flex={1} />
                  {canAuthor && <Tooltip title="Read stats"><IconButton size="small" aria-label="Read stats" onClick={() => openStats(a)}><BarChartIcon fontSize="small" /></IconButton></Tooltip>}
                  <Button size="small" onClick={() => openDetail(a.id)}>Read More</Button>
                </Stack>
              </Box>
            </Paper>
          ))}
        </Stack>
      )}

      {/* Detail */}
      <Dialog open={!!detail} onClose={closeDetail} maxWidth="sm" fullWidth>
        {detail && (
          <>
            <DialogTitle sx={{ pb: 1 }}>
              <Stack direction="row" spacing={0.7} flexWrap="wrap" alignItems="center" mb={0.5}>
                <Chip size="small" label={CAT_LABEL[detail.category] ?? detail.category} />
                {detail.priority !== 'normal' && <Chip size="small" color={priorityColor(detail.priority)} label={detail.priority} />}
              </Stack>
              <Typography variant="h6" fontWeight={800}>{detail.title}</Typography>
              <Typography variant="caption" color="text.secondary"><StaffName name={detail.authorName} userId={detail.authorId} inline variant="caption" size={18} /> · {fmt(detail.publishedAt)}</Typography>
            </DialogTitle>
            <DialogContent dividers>
              {detail.coverImage && <Box component="img" src={detail.coverImage} sx={{ width: '100%', borderRadius: 1, mb: 2 }} />}
              {detail.summary && <Typography variant="body2" fontWeight={600} mb={1}>{detail.summary}</Typography>}
              {detail.content && <Box sx={{ '& img': { maxWidth: '100%' } }} dangerouslySetInnerHTML={{ __html: detail.content }} />}
              {detail.linkUrl && <MuiLink href={detail.linkUrl} target="_blank" rel="noopener" variant="body2" display="block" mt={1}>{detail.linkUrl}</MuiLink>}

              {detail.attachments?.length > 0 && (
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap mt={2}>
                  {detail.attachments.map((f, i) => (
                    <Chip key={i} size="small" icon={<AttachFileIcon />} label={f.name || `file ${i + 1}`} component="a"
                      href={f.url} target="_blank" clickable onClick={() => interact(detail, 'download')} />
                  ))}
                </Stack>
              )}

              {detail.requireAck && !detail.isAcknowledged && (
                <Alert severity="warning" sx={{ mt: 2 }}
                  action={<Button size="small" variant="contained" onClick={() => acknowledge(detail)}>✓ Acknowledge</Button>}>
                  Please acknowledge this announcement.
                </Alert>
              )}
              {detail.isAcknowledged && <Alert severity="success" sx={{ mt: 2 }}>You acknowledged this announcement.</Alert>}

              <Divider sx={{ my: 2 }}><Typography variant="caption" color="text.secondary">Comments</Typography></Divider>
              <Stack spacing={1}>
                {(detail.comments ?? []).map((c) => (
                  <Box key={c.id}>
                    <StaffName name={c.userName} userId={c.userId} inline variant="caption" bold size={18} />
                    <Typography variant="caption" color="text.disabled"> · {fmt(c.createdAt)}</Typography>
                    <Typography variant="body2">{c.message}</Typography>
                  </Box>
                ))}
                {(detail.comments ?? []).length === 0 && <Typography variant="body2" color="text.secondary">No comments yet.</Typography>}
              </Stack>
              <Stack direction="row" spacing={1} mt={1.5}>
                <TextField size="small" fullWidth placeholder="Write a comment…" value={comment} onChange={(e) => setComment(e.target.value)} />
                <Button size="small" variant="contained" endIcon={<SendIcon />} disabled={!comment.trim()}
                  onClick={() => { interact(detail, 'comment', comment); setComment(''); }}>Send</Button>
              </Stack>
            </DialogContent>
            <DialogActions><Button onClick={closeDetail}>Close</Button></DialogActions>
          </>
        )}
      </Dialog>

      {/* Read stats */}
      <Dialog open={!!statsFor} onClose={() => setStatsFor(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Read Tracking — {statsFor?.title}</DialogTitle>
        <DialogContent dividers>
          {statsFor && (
            <>
              <Grid container spacing={1} mb={2}>
                <Grid item xs={4}><Paper variant="outlined" sx={{ p: 1, textAlign: 'center' }}><Typography variant="h6" fontWeight={800} color="success.main">{statsFor.read}</Typography><Typography variant="caption">Read</Typography></Paper></Grid>
                <Grid item xs={4}><Paper variant="outlined" sx={{ p: 1, textAlign: 'center' }}><Typography variant="h6" fontWeight={800} color="error.main">{statsFor.unread}</Typography><Typography variant="caption">Unread</Typography></Paper></Grid>
                <Grid item xs={4}><Paper variant="outlined" sx={{ p: 1, textAlign: 'center' }}><Typography variant="h6" fontWeight={800}>{statsFor.readRate}%</Typography><Typography variant="caption">Read Rate</Typography></Paper></Grid>
              </Grid>
              <Typography variant="caption" color="text.secondary">👍 {statsFor.likes} · 💬 {statsFor.comments} · 📎 {statsFor.downloads} · ✓ {statsFor.acknowledged} acknowledged</Typography>
              <Divider sx={{ my: 1.5 }} />
              <Typography variant="caption" fontWeight={700}>Not read yet ({statsFor.unreadUsers?.length ?? 0})</Typography>
              <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap mt={0.5}>
                {(statsFor.unreadUsers ?? []).slice(0, 30).map((u: any) => (
                  <Chip key={u.userId} size="small" variant="outlined" label={u.name}
                    avatar={<Avatar src={staffPhotoFor(photos, { userId: u.userId, name: u.name })}>{initialsOf(u.name ?? '')}</Avatar>} />
                ))}
              </Stack>
            </>
          )}
        </DialogContent>
        <DialogActions><Button onClick={() => setStatsFor(null)}>Close</Button></DialogActions>
      </Dialog>

      {canAuthor && <CreateAnnouncementDialog open={createOpen} onClose={() => setCreateOpen(false)} onSaved={(msg) => { load(); if (msg) setToast(msg); }} />}
      <Snackbar open={!!toast} autoHideDuration={6000} onClose={() => setToast('')} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
        <Alert severity="success" variant="filled" onClose={() => setToast('')}>{toast}</Alert>
      </Snackbar>
    </Box>
  );
}

// ─────────── create ───────────
function CreateAnnouncementDialog({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (msg?: string) => void }) {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('company_news');
  const [summary, setSummary] = useState('');
  const [content, setContent] = useState('');
  const [priority, setPriority] = useState('normal');
  const [audienceType, setAudienceType] = useState<'all' | 'role' | 'team' | 'user'>('all');
  const [audienceRoles, setAudienceRoles] = useState<string[]>([]);
  const [requireAck, setRequireAck] = useState(false);
  const [isPinned, setIsPinned] = useState(false);
  const [publishAt, setPublishAt] = useState('');
  const [expiredAt, setExpiredAt] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [coverImage, setCoverImage] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [preview, setPreview] = useState(false); // ต้องดูตัวอย่างก่อนถึงจะ publish ได้
  useEffect(() => { if (open) setPreview(false); }, [open]);
  const coverRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Unsaved-changes guard + auto-saved draft of the text fields (UX-017).
  const dirty = open && !!(title.trim() || summary.trim() || content.trim() || linkUrl.trim() || coverImage || attachments.length);
  const guard = useUnsavedGuard(dirty);
  const draftValue = useMemo(() => ({ title, category, summary, content, priority, linkUrl }), [title, category, summary, content, priority, linkUrl]);
  const draft = useDraft('announcement-new', draftValue, open);
  const [draftHandled, setDraftHandled] = useState(false);
  const showRestore = open && !preview && !draftHandled && !!(draft.saved?.title || draft.saved?.summary || draft.saved?.content);
  const restoreDraft = () => {
    const s = draft.saved;
    if (s) { setTitle(s.title ?? ''); setCategory(s.category ?? 'company_news'); setSummary(s.summary ?? ''); setContent(s.content ?? ''); setPriority(s.priority ?? 'normal'); setLinkUrl(s.linkUrl ?? ''); }
    setDraftHandled(true);
  };

  const upload = async (f: File): Promise<Attachment> => {
    const fd = new FormData(); fd.append('file', f);
    const { data } = await api.post<Attachment>('/announcements/upload', fd);
    return data;
  };
  const onCover = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
    setBusy(true); try { setCoverImage((await upload(f)).url); } catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  };
  const onFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fs = Array.from(e.target.files ?? []); e.target.value = ''; if (!fs.length) return;
    setBusy(true);
    try { for (const f of fs) setAttachments((p) => [...p, { url: '', name: f.name }]) ; } catch { /* noop */ }
    try {
      const done: Attachment[] = [];
      for (const f of fs) done.push(await upload(f));
      setAttachments(done);
    } catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  };

  const submit = async (publishNow: boolean) => {
    if (!title.trim()) { setErr('Enter a title for the announcement.'); setPreview(false); return; }
    if (publishAt && expiredAt && expiredAt <= publishAt) { setErr('The expiry date must be after the scheduled publish time.'); setPreview(false); return; }
    setBusy(true); setErr('');
    try {
      const { data } = await api.post<{ id: string }>('/announcements', {
        title, category, summary: summary || undefined, content: content || undefined,
        coverImage: coverImage || undefined, attachments, linkUrl: linkUrl || undefined,
        audienceType, audienceRoles: audienceType === 'role' ? audienceRoles : [],
        priority, requireAck, isPinned,
        publishAt: publishAt || undefined, expiredAt: expiredAt || undefined,
      });
      // ถ้าตั้งเวลาไว้ ปล่อยให้ scheduler เผยแพร่ตามเวลานั้น — อย่า publish ทันที
      let msg = '';
      if (publishNow && !publishAt) {
        const { data: pub } = await api.post<{ notified?: { web: number; line: number; total: number } }>(`/announcements/${data.id}/publish`);
        const n = pub?.notified;
        msg = n ? `Published — sent to ${n.web} web notification(s) · ${n.line} LINE` : 'Published';
      } else if (publishAt) {
        msg = 'Scheduled — will be sent (Web + LINE) at the set time';
      }
      draft.clear();
      onSaved(msg); onClose();
      setTitle(''); setSummary(''); setContent(''); setCoverImage(''); setAttachments([]); setLinkUrl('');
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={guard(onClose)} maxWidth="sm" fullWidth>
      <DialogTitle>New Announcement</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setErr('')}>{err}</Alert>}
        {showRestore && (
          <Alert severity="info" sx={{ mb: 1.5 }}
            action={<>
              <Button color="inherit" size="small" onClick={restoreDraft}>Restore</Button>
              <Button color="inherit" size="small" onClick={() => { draft.clear(); setDraftHandled(true); }}>Discard</Button>
            </>}>
            You have an unsaved draft from before.
          </Alert>
        )}
        {!preview ? (
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <TextField size="small" fullWidth label="Title" required value={title} onChange={(e) => setTitle(e.target.value)} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField select size="small" fullWidth label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
              {Object.entries(CAT_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
            </TextField>
            <TextField select size="small" fullWidth label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)}>
              {['normal', 'important', 'urgent', 'critical'].map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
            </TextField>
          </Stack>
          <TextField size="small" fullWidth label="Summary" value={summary} onChange={(e) => setSummary(e.target.value)} />
          <TextField size="small" fullWidth multiline minRows={4} label="Content (HTML supported)" value={content} onChange={(e) => setContent(e.target.value)} />

          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
            <Button size="small" variant="outlined" onClick={() => coverRef.current?.click()} disabled={busy}>Cover image</Button>
            <input ref={coverRef} type="file" accept="image/*" hidden onChange={onCover} />
            {coverImage && <Chip size="small" label="cover set" onDelete={() => setCoverImage('')} />}
            <Button size="small" variant="outlined" startIcon={<AttachFileIcon />} onClick={() => fileRef.current?.click()} disabled={busy}>Attachments</Button>
            <input ref={fileRef} type="file" multiple hidden onChange={onFiles} />
            {attachments.map((f, i) => <Chip key={i} size="small" label={f.name} onDelete={() => setAttachments(attachments.filter((_, j) => j !== i))} />)}
          </Stack>
          <TextField size="small" fullWidth label="Link URL" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} />

          <div>
            <Typography variant="caption" color="text.secondary">Target Audience</Typography>
            <ToggleButtonGroup size="small" exclusive fullWidth value={audienceType} onChange={(_, v) => v && setAudienceType(v)} sx={{ mt: 0.5 }}>
              <ToggleButton value="all">All Users</ToggleButton>
              <ToggleButton value="role">By Role</ToggleButton>
            </ToggleButtonGroup>
          </div>
          {audienceType === 'role' && (
            <Stack direction="row" spacing={0.7} flexWrap="wrap" useFlexGap>
              {AUDIENCE_ROLES.map((r) => (
                <Chip key={r} size="small" label={r.replace(/_/g, ' ')} variant={audienceRoles.includes(r) ? 'filled' : 'outlined'}
                  color={audienceRoles.includes(r) ? 'primary' : 'default'}
                  onClick={() => setAudienceRoles((p) => p.includes(r) ? p.filter((x) => x !== r) : [...p, r])} />
              ))}
            </Stack>
          )}

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField size="small" fullWidth type="datetime-local" label="Schedule publish" value={publishAt}
              onChange={(e) => setPublishAt(e.target.value)} InputLabelProps={{ shrink: true }} />
            <TextField size="small" fullWidth type="datetime-local" label="Expired date" value={expiredAt}
              onChange={(e) => setExpiredAt(e.target.value)} InputLabelProps={{ shrink: true }} />
          </Stack>
          <Stack direction="row" spacing={2}>
            <FormControlLabel control={<Switch size="small" checked={requireAck} onChange={(e) => setRequireAck(e.target.checked)} />} label="Require acknowledge" />
            <FormControlLabel control={<Switch size="small" checked={isPinned} onChange={(e) => setIsPinned(e.target.checked)} />} label="Pin" />
          </Stack>
        </Stack>
        ) : (
          <Box sx={{ mt: 0.5 }}>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
              👀 Preview before sending — check it over, then press Publish.
            </Typography>
            <Paper variant="outlined" sx={{ overflow: 'hidden', borderRadius: 2 }}>
              {coverImage && <Box component="img" src={coverImage} sx={{ width: '100%', maxHeight: 200, objectFit: 'cover', display: 'block' }} />}
              <Box sx={{ p: 2 }}>
                <Stack direction="row" spacing={0.7} flexWrap="wrap" useFlexGap alignItems="center" mb={0.5}>
                  {isPinned && <PushPinIcon fontSize="small" color="warning" />}
                  <Chip size="small" label={CAT_LABEL[category] ?? category} />
                  {priority !== 'normal' && <Chip size="small" color={priorityColor(priority)} label={priority} />}
                  {requireAck && <Chip size="small" color="error" variant="outlined" label="Acknowledge required" />}
                </Stack>
                <Typography variant="h6" fontWeight={800}>{title || '(no title)'}</Typography>
                {summary && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{summary}</Typography>}
                {content && <Box sx={{ mt: 1, fontSize: 14, '& img': { maxWidth: '100%' } }} dangerouslySetInnerHTML={{ __html: content }} />}
                {attachments.length > 0 && (
                  <Stack direction="row" spacing={0.5} mt={1} flexWrap="wrap" useFlexGap>
                    {attachments.map((f, i) => <Chip key={i} size="small" icon={<AttachFileIcon />} label={f.name} />)}
                  </Stack>
                )}
              </Box>
            </Paper>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
              📨 Sent to: {audienceType === 'all' ? 'Everyone (All Users)' : audienceType === 'role' ? `Roles: ${audienceRoles.map((r) => r.replace(/_/g, ' ')).join(', ') || '(no role chosen yet)'}` : audienceType}
              {publishAt ? ` · ⏰ Scheduled for ${publishAt.replace('T', ' ')}` : ' · Sent as soon as you press Publish'}
            </Typography>
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        {!preview ? (
          <>
            <Button onClick={guard(onClose)} disabled={busy}>Cancel</Button>
            <Button onClick={() => submit(false)} disabled={!title.trim() || busy}>Save Draft</Button>
            <Button variant="contained" onClick={() => setPreview(true)} disabled={!title.trim() || busy}>Preview →</Button>
          </>
        ) : (
          <>
            <Button onClick={() => setPreview(false)} disabled={busy}>← Back to edit</Button>
            <Button onClick={() => submit(false)} disabled={busy}>Save Draft</Button>
            <Button variant="contained" onClick={() => submit(true)} disabled={busy}>
              {publishAt ? '⏰ Save & Schedule' : '🚀 Publish Now'}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
