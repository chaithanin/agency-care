import { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Chip, CircularProgress, Link, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { api, errMsg } from '../../api/client';
import LoadError from '../../components/LoadError';
import { usePageState } from '../../hooks/usePageState';
import { formatDateTime } from '../../utils/format';
import GuidedTaskDrawer, { STATUS_COLOR } from './GuidedTaskDrawer';

/**
 * Social Center → History (2026-11-27, phase 3): every post that went out, newest first, with who
 * confirmed it and its link. A personal account's post is a person's confirmation; only an account
 * connected through Meta shows "Published (verified by Meta)".
 */
interface Row {
  id: string; platform: string; status: string; statusLabel: string; account: { id: string; name: string };
  confirmedAt: string | null; confirmedBy: string | null; evidenceUrl: string | null; externalUrl: string | null; postTitle: string;
}

export default function SocialHistoryTab() {
  const [f, setF] = usePageState('socialHistory.f', { platform: '', from: '', to: '' });
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(() => {
    setError('');
    api.get('/social-center/history', { params: Object.fromEntries(Object.entries(f).filter(([, v]) => v)) }).then((r) => setRows(r.data.tasks)).catch((e) => setError(errMsg(e)));
  }, [f]);
  useEffect(load, [load]);
  return (
    <Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} mb={2}>
        <TextField size="small" select label="Platform" value={f.platform} onChange={(e) => setF({ ...f, platform: e.target.value })} sx={{ minWidth: 140 }}>
          <MenuItem value="">All</MenuItem><MenuItem value="facebook">Facebook</MenuItem><MenuItem value="instagram">Instagram</MenuItem>
        </TextField>
        <TextField size="small" type="date" label="From" InputLabelProps={{ shrink: true }} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
        <TextField size="small" type="date" label="To" InputLabelProps={{ shrink: true }} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
      </Stack>
      {error && <LoadError what="the history" error={error} onRetry={load} />}
      {!rows && !error && <CircularProgress size={24} />}
      {rows && !rows.length && <Alert severity="info">Nothing published in this range.</Alert>}
      {rows && !!rows.length && (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow><TableCell>When</TableCell><TableCell>Account</TableCell><TableCell>Post</TableCell><TableCell>How we know</TableCell><TableCell>Link</TableCell></TableRow></TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpen(r.id)}>
                  <TableCell>{r.confirmedAt ? formatDateTime(r.confirmedAt) : '—'}</TableCell>
                  <TableCell><Typography variant="body2" fontWeight={600}>{r.account.name}</Typography><Typography variant="caption" color="text.secondary">{r.platform === 'instagram' ? 'Instagram' : 'Facebook'}</Typography></TableCell>
                  <TableCell>{r.postTitle}</TableCell>
                  <TableCell><Chip size="small" color={STATUS_COLOR[r.status] ?? 'default'} label={r.status === 'confirmed' ? `Confirmed by ${r.confirmedBy}` : r.statusLabel} /></TableCell>
                  <TableCell onClick={(e) => e.stopPropagation()}>{(r.externalUrl || r.evidenceUrl) ? <Link href={(r.externalUrl || r.evidenceUrl)!} target="_blank" rel="noopener noreferrer">Open</Link> : '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      )}
      <GuidedTaskDrawer taskId={open} onClose={() => setOpen(null)} onChanged={load} />
    </Box>
  );
}
