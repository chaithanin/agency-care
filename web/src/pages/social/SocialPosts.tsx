import { useEffect, useState } from 'react';
import {
  Box, Paper, Typography, Stack, Chip, Button, TextField, MenuItem, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, Dialog, DialogTitle, DialogContent, DialogActions, Divider, IconButton, Link, Tooltip,
} from '@mui/material';
import ReplayRoundedIcon from '@mui/icons-material/ReplayRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import CloseRoundedIcon from '@mui/icons-material/Close';
import { api, errMsg } from '../../api/client';
import { toast } from '../../components/toast';
import { useRealtime } from '../../realtime/realtime';
import { PLATFORMS, PLATFORM_META, Platform } from './platforms';
import { statusColor, statusLabel } from '../../utils/status';
import { formatDateTime } from '../../utils/format';
import { confirmAction } from '../../components/confirm';
import EmptyState from '../../components/EmptyState';
import LoadError from '../../components/LoadError';
import { TableSkeleton } from '../../components/Skeletons';
import { usePagination } from '../../hooks/usePagination';
import { usePageState } from '../../hooks/usePageState';
import TablePager from '../../components/TablePager';

export default function SocialPosts() {
  const [posts, setPosts] = useState<any[]>([]);
  const [status, setStatus] = usePageState('socialHubPosts.status', '');
  const [platform, setPlatform] = usePageState('socialHubPosts.platform', '');
  const [q, setQ] = usePageState('socialHubPosts.q', '');
  // The post opened here is a step of the history: Back closes it, Forward opens it again
  const [openId, setOpenId] = usePageState<string | null>('socialHubPosts.open', null, { step: true });
  const [detail, setDetail] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pg = usePagination(posts, 'social-posts');
  const filtered = !!(status || platform || q);

  const load = () => {
    const p = new URLSearchParams();
    if (status) p.set('status', status); if (platform) p.set('platform', platform); if (q) p.set('q', q);
    api.get<any[]>(`/social/posts?${p.toString()}`)
      .then((r) => { setPosts(r.data ?? []); setError(null); })
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  };
  useEffect(load, [status, platform, q]);
  useRealtime('social', load);

  useEffect(() => {
    if (!openId) { setDetail(null); return; }
    api.get(`/social/posts/${openId}`).then((r) => setDetail(r.data)).catch(() => {});
  }, [openId]);
  useRealtime('social', () => { if (openId) api.get(`/social/posts/${openId}`).then((r) => setDetail(r.data)).catch(() => {}); });

  const retry = async (id: string) => { try { await api.post(`/social/posts/${id}/retry`); toast.success('Retrying failed targets'); } catch (e) { toast.error(errMsg(e)); } };
  const cancel = async (id: string) => {
    if (!(await confirmAction({ title: 'Cancel this post?', message: 'It will not be published to any of its platforms.', confirmLabel: 'Cancel post', cancelLabel: 'Keep post', destructive: true }))) return;
    try { await api.post(`/social/posts/${id}/cancel`); toast.success('Cancelled'); } catch (e) { toast.error(errMsg(e)); }
  };

  return (
    <Box>
      <Stack direction="row" spacing={1} sx={{ mb: 2, flexWrap: 'wrap', gap: 1 }}>
        <TextField size="small" label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        <TextField size="small" select label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 150 }}>
          <MenuItem value="">All</MenuItem>
          {['draft', 'scheduled', 'processing', 'partially_published', 'published', 'failed', 'cancelled'].map((s) => <MenuItem key={s} value={s}>{statusLabel(s)}</MenuItem>)}
        </TextField>
        <TextField size="small" select label="Platform" value={platform} onChange={(e) => setPlatform(e.target.value)} sx={{ minWidth: 140 }}>
          <MenuItem value="">All</MenuItem>
          {PLATFORMS.map((p) => <MenuItem key={p} value={p}>{PLATFORM_META[p].label}</MenuItem>)}
        </TextField>
      </Stack>

      {error && <LoadError what="posts" error={error} onRetry={load} />}
      {!error && <TableContainer component={Paper} variant="outlined">
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Content</TableCell><TableCell>Platforms</TableCell><TableCell>Status</TableCell><TableCell>Created</TableCell><TableCell />
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && posts.length === 0 && <TableSkeleton rows={6} cols={5} />}
            {pg.pageRows.map((p) => (
              <TableRow key={p.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpenId(p.id)}>
                <TableCell><Typography variant="body2" noWrap sx={{ maxWidth: 320 }}>{p.body?.slice(0, 80) || '(no text)'}</Typography></TableCell>
                <TableCell>
                  <Stack direction="row" spacing={0.25}>
                    {[...new Set((p.targets ?? []).map((t: any) => t.platform))].map((pl: any) => <span key={pl} role="img" aria-label={PLATFORM_META[pl as Platform]?.label ?? pl} title={PLATFORM_META[pl as Platform]?.label ?? pl}>{PLATFORM_META[pl as Platform]?.emoji}</span>)}
                  </Stack>
                </TableCell>
                <TableCell><Chip size="small" color={statusColor(p.status)} label={statusLabel(p.status)} /></TableCell>
                <TableCell><Typography variant="caption">{formatDateTime(p.createdAt)}</Typography></TableCell>
                <TableCell align="right" onClick={(e) => e.stopPropagation()}>
                  {(p.status === 'failed' || p.status === 'partially_published') && (
                    <Tooltip title="Retry failed"><IconButton size="small" aria-label="Retry failed targets" onClick={() => retry(p.id)}><ReplayRoundedIcon fontSize="small" /></IconButton></Tooltip>
                  )}
                </TableCell>
              </TableRow>
            ))}
            {!loading && posts.length === 0 && (
              <TableRow><TableCell colSpan={5} sx={{ p: 0 }}>
                {filtered
                  ? <EmptyState title="No matching posts" message="Try a different search, or clear the status and platform filters." />
                  : <EmptyState title="No posts yet" message="Posts you create or schedule from Create Post will show up here." />}
              </TableCell></TableRow>
            )}
          </TableBody>
        </Table>
        <TablePager {...pg.pager} />
      </TableContainer>}

      {/* Detail */}
      <Dialog open={!!openId} onClose={() => setOpenId(null)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center' }}>
          Post details
          {detail && <Chip size="small" sx={{ ml: 1 }} color={statusColor(detail.status)} label={statusLabel(detail.status)} />}
          <Box sx={{ flex: 1 }} />
          <Tooltip title="Close"><IconButton size="small" aria-label="Close" onClick={() => setOpenId(null)}><CloseRoundedIcon fontSize="small" /></IconButton></Tooltip>
        </DialogTitle>
        <DialogContent dividers>
          {detail && <>
            <Typography variant="caption" color="text.secondary">Original content</Typography>
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', mb: 2 }}>{detail.body || '(no text)'}</Typography>
            <Divider sx={{ mb: 1 }} />
            <Stack spacing={1}>
              {(detail.targets ?? []).map((t: any) => (
                <Stack key={t.id} direction="row" alignItems="center" spacing={1}>
                  <span>{PLATFORM_META[t.platform as Platform]?.emoji}</span>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" noWrap>{t.account?.accountName ?? t.platform}</Typography>
                    {t.errorMessage && <Typography variant="caption" color="error.main">{t.errorMessage}</Typography>}
                  </Box>
                  <Chip size="small" color={statusColor(t.status)} label={statusLabel(t.status)} />
                  {t.remoteUrl && <Tooltip title="Open published post"><IconButton size="small" aria-label={`Open the published post on ${PLATFORM_META[t.platform as Platform]?.label ?? t.platform}`} component={Link} href={t.remoteUrl} target="_blank" rel="noopener"><OpenInNewRoundedIcon fontSize="small" /></IconButton></Tooltip>}
                </Stack>
              ))}
            </Stack>
          </>}
        </DialogContent>
        <DialogActions>
          {detail && (detail.status === 'failed' || detail.status === 'partially_published') && <Button startIcon={<ReplayRoundedIcon />} onClick={() => retry(detail.id)}>Retry failed</Button>}
          {detail && ['scheduled', 'processing'].includes(detail.status) && <Button color="error" onClick={() => cancel(detail.id)}>Cancel</Button>}
          <Button onClick={() => setOpenId(null)}>Close</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
