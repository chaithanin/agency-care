import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Alert, Box, Button, CircularProgress, Menu, MenuItem, Paper, Stack, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Typography,
} from '@mui/material';
import { api, errMsg } from '../../api/client';
import LoadError from '../../components/LoadError';
import { toast } from '../../components/toast';
import { PlanChip } from '../../components/MarketingApprovalPanel';
import { formatDateTime } from '../../utils/format';
import { usePageState } from '../../hooks/usePageState';
import SocialComposer from './SocialComposer';

/**
 * Social Center → Posts (2026-11-27, phase 2). One master post, prepared for Facebook and
 * Instagram, approved in two steps (a manager, then a super admin). Opening a post opens the
 * composer at /social-center/posts/<id>.
 */
interface Row {
  id: string; title: string | null; excerpt: string; platforms: string[]; media: number; campaign: { id: string; name: string } | null;
  version: number; createdBy: string; updatedAt: string; state: string; waitingStep: number | null;
}
const STATES = [['all', 'All'], ['draft', 'Draft'], ['pending', 'Waiting'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['archived', 'Archived']] as const;

export default function SocialPostsTab() {
  const { id } = useParams();
  const nav = useNavigate();
  const [state, setState] = usePageState('socialPosts.state', 'all');
  const [search, setSearch] = usePageState('socialPosts.q', '');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  const [tplMenu, setTplMenu] = useState<HTMLElement | null>(null);
  const [templates, setTemplates] = useState<{ id: string; name: string }[]>([]);

  const load = useCallback(() => {
    setError('');
    api.get<{ posts: Row[] }>('/social-center/posts', { params: { state, q: search || undefined } }).then((r) => setRows(r.data.posts)).catch((e) => setError(errMsg(e)));
  }, [state, search]);
  useEffect(() => { if (id) return; const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load, id]);

  if (id) return <SocialComposer id={id} />;

  const create = async () => {
    try { const r = await api.post<{ id: string }>('/social-center/posts', { platforms: ['facebook', 'instagram'] }); nav(`/social-center/posts/${r.data.id}`); }
    catch (e) { toast.error(errMsg(e)); }
  };
  const fromTemplate = async (tid: string) => {
    setTplMenu(null);
    try { const r = await api.post<{ id: string }>(`/social-center/posts/from-template/${tid}`); nav(`/social-center/posts/${r.data.id}`); }
    catch (e) { toast.error(errMsg(e)); }
  };

  return (
    <Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} mb={1} alignItems={{ sm: 'center' }}>
        <TextField size="small" placeholder="Search title or text" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 240 }} />
        <Box flex={1} />
        <Button variant="outlined" onClick={(e) => { setTplMenu(e.currentTarget); api.get<{ templates: { id: string; name: string }[] }>('/social-center/templates').then((r) => setTemplates(r.data.templates)).catch(() => setTemplates([])); }}>From a template</Button>
        <Button variant="contained" onClick={create}>New post</Button>
        <Menu anchorEl={tplMenu} open={!!tplMenu} onClose={() => setTplMenu(null)}>
          {!templates.length && <MenuItem disabled>No templates yet</MenuItem>}
          {templates.map((t) => <MenuItem key={t.id} onClick={() => fromTemplate(t.id)}>{t.name}</MenuItem>)}
        </Menu>
      </Stack>
      <Tabs value={state} onChange={(_, v) => setState(v)} variant="scrollable" sx={{ mb: 1 }}>
        {STATES.map(([v, l]) => <Tab key={v} value={v} label={l} />)}
      </Tabs>
      {error && <LoadError what="posts" error={error} onRetry={load} />}
      {!rows && !error && <CircularProgress size={24} />}
      {rows && !rows.length && <Alert severity="info">No posts here.</Alert>}
      {rows && !!rows.length && (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow><TableCell>Post</TableCell><TableCell>For</TableCell><TableCell>Campaign</TableCell><TableCell>Where it is</TableCell><TableCell>Changed</TableCell></TableRow></TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => nav(`/social-center/posts/${r.id}`)}>
                  <TableCell sx={{ maxWidth: 380 }}>
                    <Typography variant="body2" fontWeight={600}>{r.title || 'Untitled post'}</Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.excerpt || '(no text yet)'}</Typography>
                  </TableCell>
                  <TableCell>{r.platforms.map((p) => (p === 'facebook' ? 'Facebook' : 'Instagram')).join(', ')}{r.media ? ` · ${r.media} file${r.media > 1 ? 's' : ''}` : ''}</TableCell>
                  <TableCell>{r.campaign?.name ?? '—'}</TableCell>
                  <TableCell><PlanChip state={r.state} step={r.waitingStep} /></TableCell>
                  <TableCell><Typography variant="caption">{formatDateTime(r.updatedAt)} · {r.createdBy} · v{r.version}</Typography></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      )}
    </Box>
  );
}
