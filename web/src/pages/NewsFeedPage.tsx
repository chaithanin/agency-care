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
import EditIcon from '@mui/icons-material/EditOutlined';
import PhotoCameraIcon from '@mui/icons-material/PhotoCameraRounded';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { can } from '../auth/roleAccess';
import { BUSINESS_TIME_ZONE } from '../utils/today';
import { useRealtime } from '../realtime/realtime';
import { statusColor } from '../utils/status';
import { formatDateTime } from '../utils/format';
import EmptyState from '../components/EmptyState';
import FromToDates from '../components/FromToDates';
import LoadError from '../components/LoadError';
import { ListSkeleton } from '../components/Skeletons';
import { chosenDates, datesApply, datesParams, type FromTo } from '../utils/listFilters';
import StaffName from '../components/StaffName';
import { initialsOf } from '../components/PersonChip';
import { staffPhotoFor, useStaffPhotos } from '../hooks/useStaffPhotos';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useDraft } from '../hooks/useDraft';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';
import MeetingFeed from '../components/news/MeetingFeed';

interface Attachment { url: string; name?: string }
interface Ann {
  id: string; title: string; category: string; summary?: string; content?: string;
  coverImage?: string; attachments: Attachment[]; linkUrl?: string;
  priority: string; requireAck: boolean; isPinned: boolean; status: string;
  publishedAt?: string; expiredAt?: string; authorId?: string; authorName?: string;
  publishAt?: string; createdAt?: string; editedAt?: string | null; editedById?: string | null; editorName?: string;
  audienceType?: 'all' | 'role' | 'team' | 'user'; audienceRoles?: string[];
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
/** Kept identical to ANN_MODERATOR_ROLES in api/src/announcement/announcement.service.ts. */
const ANN_MODERATOR_ROLES = ['admin', 'super_admin'];

/**
 * May this person edit this announcement? The server's rule (AnnouncementService.canEdit): its
 * author, or Admin / IT. The button is only a convenience — the API refuses everyone else.
 */
function canEditAnnouncement(user: { id?: string; role?: string | null; activeRole?: string | null } | null | undefined, a: Pick<Ann, 'authorId'>): boolean {
  if (!user) return false;
  return (!!user.id && a.authorId === user.id) || can(user, ANN_MODERATOR_ROLES);
}

/**
 * "Edited 30 Nov 2026, 14:05" — only when the edit came after the post went out (a draft polished
 * before publishing was never seen in its earlier form). Bangkok time, whatever the device says.
 * Names the editor when it was not the author, so an administrator's change is not read as theirs.
 */
function editedLabel(a: Pick<Ann, 'editedAt' | 'publishedAt' | 'createdAt' | 'editedById' | 'authorId' | 'editorName'>): string {
  if (!a.editedAt) return '';
  const edited = new Date(a.editedAt).getTime();
  const base = new Date(a.publishedAt ?? a.createdAt ?? 0).getTime();
  if (isNaN(edited) || edited - base < 60_000) return '';
  const when = new Date(a.editedAt).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: BUSINESS_TIME_ZONE,
  });
  const by = a.editedById && a.editedById !== a.authorId && a.editorName ? ` by ${a.editorName}` : '';
  return `Edited ${when}${by}`;
}

const AUDIENCE_ROLES = ['sales','closer', 'agency_support', 'agency_support_manager', 'businessman', 'manager', 'admin', 'hr', 'marketing', 'super_admin'];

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
  const [editing, setEditing] = useState<Ann | null>(null);
  const [toast, setToast] = useState('');
  const [statsFor, setStatsFor] = useState<any | null>(null);
  const category = sp.get('category') ?? '';
  const search = sp.get('search') ?? '';
  const bookmarked = sp.get('bookmarked') === 'true';
  // News, or the feed of meetings (owner, 2026-12-08)
  const meetings = sp.get('show') === 'meetings';
  // #40: the day it was published, From–To, kept in the address like the rest. The feed is the newest
  // 50, so the server narrows it.
  const dates: FromTo = { from: sp.get('from') ?? '', to: sp.get('to') ?? '' };
  const range = chosenDates(dates);
  const daysKey = JSON.stringify(datesParams(range));
  const setDates = (v: FromTo) => {
    const n = new URLSearchParams(sp);
    (['from', 'to'] as const).forEach((k) => (v[k] ? n.set(k, v[k]) : n.delete(k)));
    setSp(n, { replace: true });
  };

  const load = useCallback(() => {
    setLoading(true);
    const params: Record<string, string> = { ...JSON.parse(daysKey) };
    if (category) params.category = category;
    if (search) params.search = search;
    if (bookmarked) params.bookmarked = 'true';
    api.get<Ann[]>('/announcements', { params })
      .then((r) => { setRows(r.data ?? []); setLoadErr(null); }).catch((e) => setLoadErr(errMsg(e))).finally(() => setLoading(false));
  }, [category, search, bookmarked, daysKey]);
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
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
          <CampaignIcon color="primary" />
          <Typography variant="h5" fontWeight={800} sx={{ fontSize: { xs: '1.05rem', md: '1.5rem' } }}>Company News</Typography>
          {/* each side has its own search, so a switch starts the other one clean */}
          <ToggleButtonGroup exclusive size="small" value={meetings ? 'meetings' : 'news'} aria-label="Show news or meetings"
            onChange={(_, v) => v && setSp(new URLSearchParams(v === 'meetings' ? { show: 'meetings' } : {}))}>
            <ToggleButton value="news" sx={{ textTransform: 'none', fontSize: 16, fontWeight: 700, px: 2 }}>News</ToggleButton>
            <ToggleButton value="meetings" sx={{ textTransform: 'none', fontSize: 16, fontWeight: 700, px: 2 }}>Meetings</ToggleButton>
          </ToggleButtonGroup>
        </Stack>
        <Stack direction="row" spacing={1}>
          <PageHistoryButton />
          {!meetings && <Button size="small" startIcon={<RefreshIcon />} onClick={load}>Refresh</Button>}
          {canAuthor && !meetings && <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => setCreateOpen(true)}>New Announcement</Button>}
        </Stack>
      </Stack>

      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      {meetings ? <MeetingFeed /> : (<>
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
      <Box sx={{ mb: 1.5 }}>
        <FromToDates what="Published" value={dates} onChange={setDates} backwards={range === 'backwards'} />
      </Box>

      {loadErr ? (
        <LoadError what="announcements" error={loadErr} onRetry={load} />
      ) : loading && rows.length === 0 ? (
        <Paper><ListSkeleton rows={4} /></Paper>
      ) : rows.length === 0 ? (
        <Paper>
          {category || search || bookmarked || datesApply(range)
            ? <EmptyState icon={<CampaignIcon />} title="No matching announcements"
                message={bookmarked ? 'You have no bookmarked announcements here. Switch to All or clear the search and category.' : 'Try a different search or other dates, or clear the category filter.'} />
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
                  {editedLabel(a) && <> · <i>{editedLabel(a)}</i></>}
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
                  {canEditAnnouncement(user, a) && (
                    <Tooltip title="Edit"><IconButton size="small" aria-label="Edit announcement" onClick={() => setEditing(a)}><EditIcon fontSize="small" /></IconButton></Tooltip>
                  )}
                  <Button size="small" onClick={() => openDetail(a.id)}>Read More</Button>
                </Stack>
              </Box>
            </Paper>
          ))}
        </Stack>
      )}
      </>)}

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
              <Typography variant="caption" color="text.secondary">
                <StaffName name={detail.authorName} userId={detail.authorId} inline variant="caption" size={18} /> · {fmt(detail.publishedAt)}
                {editedLabel(detail) && <> · <i>{editedLabel(detail)}</i></>}
              </Typography>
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
            <DialogActions>
              {canEditAnnouncement(user, detail) && (
                <Button startIcon={<EditIcon />} onClick={() => setEditing(detail)}>Edit</Button>
              )}
              <Box flex={1} />
              <Button onClick={closeDetail}>Close</Button>
            </DialogActions>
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

      {/* One dialog for both: a new announcement, or an existing one prefilled for its author / an admin. */}
      {(canAuthor || !!editing) && (
        <CreateAnnouncementDialog open={createOpen || !!editing} editing={editing}
          onClose={() => { setCreateOpen(false); setEditing(null); }}
          onSaved={(msg) => { load(); if (msg) setToast(msg); if (detail) void openDetail(detail.id); }} />
      )}
      <Snackbar open={!!toast} autoHideDuration={6000} onClose={() => setToast('')} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
        <Alert severity="success" variant="filled" onClose={() => setToast('')}>{toast}</Alert>
      </Snackbar>
    </Box>
  );
}

// ─────────── create / edit ───────────
/** An ISO instant as the value a datetime-local box shows, in this device's time. */
const toLocalInput = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

/**
 * New Announcement, and — given `editing` — the same form prefilled to edit one (owner,
 * 2026-11-30). Editing saves with PATCH and never calls /publish, so nobody is sent it again.
 */
function CreateAnnouncementDialog({ open, editing, onClose, onSaved }: {
  open: boolean; editing?: Ann | null; onClose: () => void; onSaved: (msg?: string) => void;
}) {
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
  const photoRef = useRef<HTMLInputElement>(null);

  const isEdit = !!editing;
  const alreadyOut = editing?.status === 'published' || editing?.status === 'expired';
  // Same keys, same order, for the form now and for the announcement as it was opened.
  const snapshot = () => JSON.stringify({ title, category, summary, content, priority, audienceType, audienceRoles, requireAck, isPinned, publishAt, expiredAt, linkUrl, coverImage, attachments });
  const initial = useRef('');
  const initialDates = useRef({ publishAt: '', expiredAt: '' });
  const filledForEdit = useRef(false);

  const resetForm = () => {
    setTitle(''); setCategory('company_news'); setSummary(''); setContent(''); setPriority('normal');
    setAudienceType('all'); setAudienceRoles([]); setRequireAck(false); setIsPinned(false);
    setPublishAt(''); setExpiredAt(''); setLinkUrl(''); setCoverImage(''); setAttachments([]); setErr('');
  };
  // Opening for an edit fills the form from the announcement; opening for a new one after an edit
  // starts blank again rather than showing the last post edited.
  const editId = editing?.id ?? null;
  useEffect(() => {
    if (!open) return;
    if (editing) {
      const v = {
        title: editing.title ?? '', category: editing.category ?? 'company_news', summary: editing.summary ?? '',
        content: editing.content ?? '', priority: editing.priority ?? 'normal', audienceType: editing.audienceType ?? 'all',
        audienceRoles: editing.audienceRoles ?? [], requireAck: !!editing.requireAck, isPinned: !!editing.isPinned,
        publishAt: toLocalInput(editing.publishAt), expiredAt: toLocalInput(editing.expiredAt),
        linkUrl: editing.linkUrl ?? '', coverImage: editing.coverImage ?? '', attachments: editing.attachments ?? [],
      };
      setTitle(v.title); setCategory(v.category); setSummary(v.summary); setContent(v.content); setPriority(v.priority);
      setAudienceType(v.audienceType); setAudienceRoles(v.audienceRoles); setRequireAck(v.requireAck); setIsPinned(v.isPinned);
      setPublishAt(v.publishAt); setExpiredAt(v.expiredAt); setLinkUrl(v.linkUrl); setCoverImage(v.coverImage);
      setAttachments(v.attachments); setErr('');
      initialDates.current = { publishAt: v.publishAt, expiredAt: v.expiredAt };
      initial.current = JSON.stringify(v); // the baseline an edit is compared with
    } else if (filledForEdit.current) {
      resetForm();
    }
    filledForEdit.current = !!editing;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editId]);

  // Unsaved-changes guard + auto-saved draft of the text fields (UX-017). An edit is not a draft:
  // it is saved to the announcement itself, so it takes no local copy.
  const dirty = open && (isEdit
    ? !!initial.current && snapshot() !== initial.current
    : !!(title.trim() || summary.trim() || content.trim() || linkUrl.trim() || coverImage || attachments.length));
  const guard = useUnsavedGuard(dirty);
  const draftValue = useMemo(() => ({ title, category, summary, content, priority, linkUrl }), [title, category, summary, content, priority, linkUrl]);
  const draft = useDraft(isEdit ? null : 'announcement-new', draftValue, open && !isEdit);
  const [draftHandled, setDraftHandled] = useState(false);
  const showRestore = open && !isEdit && !preview && !draftHandled && !!(draft.saved?.title || draft.saved?.summary || draft.saved?.content);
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
  // Adds to the files already on the announcement. (It used to REPLACE the list with the latest
  // batch, so attaching twice kept only the second pick — and an edit would have dropped every
  // file the post already had.)
  const onFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fs = Array.from(e.target.files ?? []); e.target.value = ''; if (!fs.length) return;
    setBusy(true);
    try {
      for (const f of fs) {
        const done = await upload(f);
        setAttachments((p) => [...p, done]);
      }
    } catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  };

  const saveEdit = async () => {
    if (!editing) return;
    const body: Record<string, unknown> = {
      title, category, summary, content, coverImage, attachments, linkUrl,
      audienceType, audienceRoles: audienceType === 'role' ? audienceRoles : (editing.audienceRoles ?? []),
      priority, requireAck, isPinned,
    };
    // Dates go only when changed, as an exact instant — resending the box's text could shift them.
    if (publishAt !== initialDates.current.publishAt) body.publishAt = publishAt ? new Date(publishAt).toISOString() : '';
    if (expiredAt !== initialDates.current.expiredAt) body.expiredAt = expiredAt ? new Date(expiredAt).toISOString() : '';
    await api.patch(`/announcements/${editing.id}`, body);
    onSaved(alreadyOut ? 'Changes saved — nobody was sent it again' : 'Changes saved');
    onClose();
  };

  const submit = async (publishNow: boolean) => {
    if (!title.trim()) { setErr('Enter a title for the announcement.'); setPreview(false); return; }
    if (publishAt && expiredAt && expiredAt <= publishAt) { setErr('The expiry date must be after the scheduled publish time.'); setPreview(false); return; }
    setBusy(true); setErr('');
    try {
      if (isEdit) { await saveEdit(); return; }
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
      resetForm();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={guard(onClose)} maxWidth="sm" fullWidth>
      <DialogTitle>{isEdit ? 'Edit Announcement' : 'New Announcement'}</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setErr('')}>{err}</Alert>}
        {isEdit && alreadyOut && (
          <Alert severity="info" sx={{ mb: 1.5 }}>
            Saving changes does not send this announcement again. Reads, likes, comments and acknowledgements are kept.
          </Alert>
        )}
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
            <Button size="small" variant="outlined" onClick={() => coverRef.current?.click()} disabled={busy}>{coverImage ? 'Change cover' : 'Cover image'}</Button>
            <input ref={coverRef} type="file" accept="image/*" hidden onChange={onCover} />
            {coverImage && <Chip size="small" label="cover set" onDelete={() => setCoverImage('')} />}
            <Button size="small" variant="outlined" startIcon={<PhotoCameraIcon />} onClick={() => photoRef.current?.click()} disabled={busy}>Take photo</Button>
            <input ref={photoRef} type="file" accept="image/*" capture="environment" hidden onChange={onFiles} />
            <Button size="small" variant="outlined" startIcon={<AttachFileIcon />} onClick={() => fileRef.current?.click()} disabled={busy}>Attach</Button>
            <input ref={fileRef} type="file" multiple hidden onChange={onFiles} />
            {busy && <Typography variant="caption" color="text.secondary">Uploading…</Typography>}
          </Stack>
          {attachments.length > 0 && (
            <Stack direction="row" spacing={0.7} flexWrap="wrap" useFlexGap>
              {attachments.map((f, i) => (
                <Chip key={`${f.url}-${i}`} size="small" icon={<AttachFileIcon />} label={f.name || `file ${i + 1}`}
                  onDelete={() => setAttachments(attachments.filter((_, j) => j !== i))} />
              ))}
            </Stack>
          )}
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
            {/* Once it has gone out, the publish time is history — only the expiry still matters. */}
            {!alreadyOut && (
              <TextField size="small" fullWidth type="datetime-local" label="Schedule publish" value={publishAt}
                onChange={(e) => setPublishAt(e.target.value)} InputLabelProps={{ shrink: true }} />
            )}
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
              {isEdit ? '👀 Preview your changes, then press Save changes.' : '👀 Preview before sending — check it over, then press Publish.'}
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
            {!isEdit && (
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
                📨 Sent to: {audienceType === 'all' ? 'Everyone (All Users)' : audienceType === 'role' ? `Roles: ${audienceRoles.map((r) => r.replace(/_/g, ' ')).join(', ') || '(no role chosen yet)'}` : audienceType}
                {publishAt ? ` · ⏰ Scheduled for ${publishAt.replace('T', ' ')}` : ' · Sent as soon as you press Publish'}
              </Typography>
            )}
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        {isEdit ? (
          <>
            {!preview
              ? <><Button onClick={guard(onClose)} disabled={busy}>Cancel</Button><Button onClick={() => setPreview(true)} disabled={!title.trim() || busy}>Preview</Button></>
              : <Button onClick={() => setPreview(false)} disabled={busy}>← Back to edit</Button>}
            <Button variant="contained" onClick={() => submit(false)} disabled={!title.trim() || busy || !dirty}>Save changes</Button>
          </>
        ) : !preview ? (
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
