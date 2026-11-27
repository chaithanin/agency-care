import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Box, Chip, CircularProgress, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import { api, errMsg } from '../../api/client';
import LoadError from '../../components/LoadError';
import { formatDateTime } from '../../utils/format';

/**
 * Social Center → Approvals (2026-11-27, phase 2). Posts waiting for a decision, the ones YOU can
 * decide first, and what was decided lately. Deciding happens on the post itself, beside its
 * preview, so nobody approves text they have not seen.
 */
interface Waiting { id: string; title: string | null; excerpt: string; platforms: string[]; step: number; mine: boolean; cannotDecideBecause: string | null; by: string; submittedAt: string }
interface Recent { postId: string; title: string; step: number; decision: string; note: string | null; by: string; at: string }

export default function SocialApprovalsTab() {
  const nav = useNavigate();
  const [data, setData] = useState<{ waiting: Waiting[]; recent: Recent[] } | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => { setError(''); api.get('/social-center/approvals').then((r) => setData(r.data)).catch((e) => setError(errMsg(e))); }, []);
  useEffect(load, [load]);
  if (error) return <LoadError what="approvals" error={error} onRetry={load} />;
  if (!data) return <CircularProgress size={24} />;
  const mine = data.waiting.filter((w) => w.mine);
  const others = data.waiting.filter((w) => !w.mine);
  const table = (rows: Waiting[]) => (
    <Paper variant="outlined" sx={{ overflowX: 'auto', mb: 3 }}>
      <Table size="small">
        <TableHead><TableRow><TableCell>Post</TableCell><TableCell>For</TableCell><TableCell>Step</TableCell><TableCell>Sent</TableCell></TableRow></TableHead>
        <TableBody>
          {rows.map((w) => (
            <TableRow key={w.id} hover sx={{ cursor: 'pointer' }} onClick={() => nav(`/social-center/posts/${w.id}`)}>
              <TableCell sx={{ maxWidth: 380 }}>
                <Typography variant="body2" fontWeight={600}>{w.title || 'Untitled post'}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{w.excerpt}</Typography>
              </TableCell>
              <TableCell>{w.platforms.map((p) => (p === 'facebook' ? 'Facebook' : 'Instagram')).join(', ')}</TableCell>
              <TableCell><Chip size="small" color="info" label={`Step ${w.step} · ${w.step === 1 ? 'manager' : 'super admin'}`} />{!w.mine && w.cannotDecideBecause && <Typography variant="caption" display="block" color="text.secondary">{w.cannotDecideBecause}</Typography>}</TableCell>
              <TableCell><Typography variant="caption">{formatDateTime(w.submittedAt)} · {w.by}</Typography></TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Paper>
  );
  return (
    <Box>
      <Typography variant="subtitle1" fontWeight={700} mb={1}>Waiting for you ({mine.length})</Typography>
      {mine.length ? table(mine) : <Alert severity="success" sx={{ mb: 3 }}>Nothing is waiting for you.</Alert>}
      {!!others.length && <><Typography variant="subtitle1" fontWeight={700} mb={1}>Waiting for someone else ({others.length})</Typography>{table(others)}</>}
      <Typography variant="subtitle1" fontWeight={700} mb={1}>Decided lately</Typography>
      {!data.recent.length && <Typography variant="body2" color="text.secondary">Nothing yet.</Typography>}
      <Stack gap={0.5}>
        {data.recent.map((r, i) => (
          <Typography key={i} variant="body2" sx={{ cursor: 'pointer' }} onClick={() => nav(`/social-center/posts/${r.postId}`)}>
            {formatDateTime(r.at)} · <b>{r.title || 'Untitled post'}</b> · step {r.step} {r.decision} by {r.by}{r.note ? ` — ${r.note}` : ''}
          </Typography>
        ))}
      </Stack>
    </Box>
  );
}
