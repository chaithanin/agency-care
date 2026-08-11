import { useEffect, useState } from 'react';
import {
  Box, Paper, Typography, Stack, Chip, Button, TextField, MenuItem, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, Dialog, DialogTitle, DialogContent, DialogActions, Divider, IconButton, Link, Tooltip,
} from '@mui/material';
import ReplayRoundedIcon from '@mui/icons-material/ReplayRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import CloseRoundedIcon from '@mui/icons-material/Close';
import { api } from '../../api/client';
import { toast } from '../../components/toast';
import { useRealtime } from '../../realtime/realtime';
import { PLATFORMS, PLATFORM_META, STATUS_COLOR, statusLabel, Platform } from './platforms';

export default function SocialPosts() {
  const [posts, setPosts] = useState<any[]>([]);
  const [status, setStatus] = useState('');
  const [platform, setPlatform] = useState('');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);

  const load = () => {
    const p = new URLSearchParams();
    if (status) p.set('status', status); if (platform) p.set('platform', platform); if (q) p.set('q', q);
    api.get<any[]>(`/social/posts?${p.toString()}`).then((r) => setPosts(r.data ?? [])).catch(() => {});
  };
  useEffect(load, [status, platform, q]);
  useRealtime('social', load);

  useEffect(() => {
    if (!openId) { setDetail(null); return; }
    api.get(`/social/posts/${openId}`).then((r) => setDetail(r.data)).catch(() => {});
  }, [openId]);
  useRealtime('social', () => { if (openId) api.get(`/social/posts/${openId}`).then((r) => setDetail(r.data)).catch(() => {}); });

  const retry = async (id: string) => { try { await api.post(`/social/posts/${id}/retry`); toast.success('Retrying failed targets'); } catch (e: any) { toast.error(e?.response?.data?.message ?? 'Failed'); } };
  const cancel = async (id: string) => { try { await api.post(`/social/posts/${id}/cancel`); toast.success('Cancelled'); } catch { toast.error('Failed'); } };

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

      <TableContainer component={Paper} variant="outlined">
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Content</TableCell><TableCell>Platforms</TableCell><TableCell>Status</TableCell><TableCell>Created</TableCell><TableCell />
            </TableRow>
          </TableHead>
          <TableBody>
            {posts.map((p) => (
              <TableRow key={p.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpenId(p.id)}>
                <TableCell><Typography variant="body2" noWrap sx={{ maxWidth: 320 }}>{p.body?.slice(0, 80) || '(no text)'}</Typography></TableCell>
                <TableCell>
                  <Stack direction="row" spacing={0.25}>
                    {[...new Set((p.targets ?? []).map((t: any) => t.platform))].map((pl: any) => <span key={pl} title={pl}>{PLATFORM_META[pl as Platform]?.emoji}</span>)}
                  </Stack>
                </TableCell>
                <TableCell><Chip size="small" color={STATUS_COLOR[p.status] ?? 'default'} label={statusLabel(p.status)} /></TableCell>
                <TableCell><Typography variant="caption">{new Date(p.createdAt).toLocaleString('en-GB')}</Typography></TableCell>
                <TableCell align="right" onClick={(e) => e.stopPropagation()}>
                  {(p.status === 'failed' || p.status === 'partially_published') && (
                    <Tooltip title="Retry failed"><IconButton size="small" onClick={() => retry(p.id)}><ReplayRoundedIcon fontSize="small" /></IconButton></Tooltip>
                  )}
                </TableCell>
              </TableRow>
            ))}
            {posts.length === 0 && <TableRow><TableCell colSpan={5}><Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 3 }}>No posts.</Typography></TableCell></TableRow>}
          </TableBody>
        </Table>
      </TableContainer>

      {/* Detail */}
      <Dialog open={!!openId} onClose={() => setOpenId(null)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center' }}>
          Post details
          {detail && <Chip size="small" sx={{ ml: 1 }} color={STATUS_COLOR[detail.status] ?? 'default'} label={statusLabel(detail.status)} />}
          <Box sx={{ flex: 1 }} />
          <IconButton size="small" onClick={() => setOpenId(null)}><CloseRoundedIcon fontSize="small" /></IconButton>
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
                  <Chip size="small" color={STATUS_COLOR[t.status] ?? 'default'} label={statusLabel(t.status)} />
                  {t.remoteUrl && <IconButton size="small" component={Link} href={t.remoteUrl} target="_blank" rel="noopener"><OpenInNewRoundedIcon fontSize="small" /></IconButton>}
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
