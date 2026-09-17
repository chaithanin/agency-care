import { useEffect, useState } from 'react';
import {
  Box, Paper, Stack, Typography, Table, TableHead, TableRow, TableCell, TableBody,
  Chip, IconButton, Tooltip, useMediaQuery,
} from '@mui/material';
import StarIcon from '@mui/icons-material/Star';
import StarBorderIcon from '@mui/icons-material/StarBorder';
import GpsFixedIcon from '@mui/icons-material/GpsFixed';
import { api, errMsg } from '../api/client';
import AgencyCard from '../components/AgencyCard';
import { formatDate } from '../utils/format';
import { TableSkeleton, ListSkeleton } from '../components/Skeletons';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { toast } from '../components/toast';
import { usePagination } from '../hooks/usePagination';
import TablePager from '../components/TablePager';

interface FocusRow {
  id: string; code: string; name: string; zone?: string; tier: string; grade?: string;
  isFocus: boolean; phone?: string; sellers: string[]; lastContact?: string | null; daysSince: number | null; overdue: boolean;
}

export default function FocusListPage() {
  const [cardFor, setCardFor] = useState<string | null>(null);
  const isMobile = useMediaQuery('(max-width:600px)');
  const [rows, setRows] = useState<FocusRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pg = usePagination(rows, 'focus-list');

  const load = () => {
    setLoading(true); setError(null);
    api.get<FocusRow[]>('/agencies/focus-list').then((r) => setRows(r.data ?? [])).catch((e) => setError(errMsg(e))).finally(() => setLoading(false));
  };
  useEffect(load, []);

  const toggle = async (r: FocusRow) => {
    setRows((prev) => prev.map((x) => x.id === r.id ? { ...x, isFocus: !x.isFocus } : x));
    await api.patch(`/agencies/${r.id}/focus`, { isFocus: !r.isFocus }).catch((e) => { toast.error(errMsg(e)); load(); });
  };

  const overdue = rows.filter((r) => r.overdue).length;

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={2}>
        <GpsFixedIcon color="primary" />
        <Typography variant="h5" fontWeight={800}>Focus Agencies</Typography>
        <Chip size="small" color="warning" label={`${overdue} overdue >30 days`} sx={{ ml: 1 }} />
      </Stack>
      <Typography variant="body2" color="text.secondary" mb={2}>
        All target agencies (star ⭐ = focus) + all grade A/A+ — the system reminds sales every morning at 09:00 to contact overdue agencies
      </Typography>

      <Paper sx={{ overflowX: 'auto' }}>
        {loading ? (isMobile ? <ListSkeleton /> : <Table size="small"><TableBody><TableSkeleton cols={7} /></TableBody></Table>)
          : error ? <Box sx={{ px: 2 }}><LoadError what="focus agencies" error={error} onRetry={load} /></Box>
          : rows.length === 0 ? <EmptyState title="No target agencies yet" message="Star agencies on the Agency page to add them here, or assign them grade A." />
          : isMobile ? (
            <Stack spacing={1} sx={{ p: 1 }}>
              {pg.pageRows.map((r) => (
                <Paper key={r.id} variant="outlined" sx={{ p: 1.5, bgcolor: r.overdue ? 'action.hover' : 'transparent' }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
                      <Tooltip title={r.isFocus ? 'Remove from focus' : 'Set as focus'}>
                        <IconButton size="small" aria-label={r.isFocus ? 'Remove from focus' : 'Set as focus'} color={r.isFocus ? 'warning' : 'default'} onClick={() => toggle(r)}>
                          {r.isFocus ? <StarIcon fontSize="small" /> : <StarBorderIcon fontSize="small" />}
                        </IconButton>
                      </Tooltip>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" fontWeight={600} noWrap onClick={() => setCardFor(r.id)}
                          sx={{ cursor: 'pointer', color: 'primary.main', '&:hover': { textDecoration: 'underline' } }}>{r.name}</Typography>
                        <Typography variant="caption" color="text.secondary">{r.code}{r.phone ? ` · ${r.phone}` : ''}</Typography>
                      </Box>
                    </Stack>
                    <Chip size="small" color={r.overdue ? 'error' : 'success'} label={`${r.overdue ? '⚠ ' : ''}${r.daysSince == null ? 'Never' : `${r.daysSince}d`}`} title={r.overdue ? 'Overdue — no contact for over 30 days' : 'Contacted within 30 days'} variant={r.overdue ? 'filled' : 'outlined'} />
                  </Stack>
                  <Stack spacing={0.5} sx={{ mt: 1 }}>
                    <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap>
                      <Typography variant="caption" color="text.secondary">Grade:</Typography>
                      {r.grade ? <Chip size="small" color={r.grade.startsWith('A') ? 'success' : 'default'} label={r.grade} /> : <Typography variant="caption" color="text.disabled">—</Typography>}
                    </Stack>
                    <Typography variant="caption"><b>Zone:</b> {r.zone || '—'}</Typography>
                    <Typography variant="caption"><b>Assigned To:</b> {r.sellers.join(', ') || '—'}</Typography>
                    <Typography variant="caption"><b>Last Contact:</b> {formatDate(r.lastContact)}</Typography>
                  </Stack>
                </Paper>
              ))}
            </Stack>
          ) : (
            <Table size="small">
              <TableHead><TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                <TableCell align="center">Focus</TableCell><TableCell>Agency</TableCell><TableCell>Grade</TableCell>
                <TableCell>Zone</TableCell><TableCell>Assigned To</TableCell><TableCell>Last Contact</TableCell><TableCell align="center">Overdue (days)</TableCell>
              </TableRow></TableHead>
              <TableBody>
                {pg.pageRows.map((r) => (
                  <TableRow key={r.id} hover sx={{ bgcolor: r.overdue ? 'action.hover' : 'transparent' }}>
                    <TableCell align="center">
                      <Tooltip title={r.isFocus ? 'Remove from focus' : 'Set as focus'}>
                        <IconButton size="small" aria-label={r.isFocus ? 'Remove from focus' : 'Set as focus'} color={r.isFocus ? 'warning' : 'default'} onClick={() => toggle(r)}>
                          {r.isFocus ? <StarIcon fontSize="small" /> : <StarBorderIcon fontSize="small" />}
                        </IconButton>
                      </Tooltip>
                    </TableCell>
                    <TableCell><Typography variant="body2" fontWeight={600} onClick={() => setCardFor(r.id)}
                      sx={{ cursor: 'pointer', color: 'primary.main', '&:hover': { textDecoration: 'underline' } }}>{r.name}</Typography>
                      <Typography variant="caption" color="text.secondary">{r.code}{r.phone ? ` · ${r.phone}` : ''}</Typography></TableCell>
                    <TableCell>{r.grade ? <Chip size="small" color={r.grade.startsWith('A') ? 'success' : 'default'} label={r.grade} /> : <Typography variant="caption" color="text.disabled">—</Typography>}</TableCell>
                    <TableCell><Typography variant="caption">{r.zone || '—'}</Typography></TableCell>
                    <TableCell><Typography variant="caption">{r.sellers.join(', ') || '—'}</Typography></TableCell>
                    <TableCell><Typography variant="caption">{formatDate(r.lastContact)}</Typography></TableCell>
                    <TableCell align="center">
                      <Chip size="small" color={r.overdue ? 'error' : 'success'} label={`${r.overdue ? '⚠ ' : ''}${r.daysSince == null ? 'Never' : `${r.daysSince}d`}`} title={r.overdue ? 'Overdue — no contact for over 30 days' : 'Contacted within 30 days'} variant={r.overdue ? 'filled' : 'outlined'} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        {!loading && !error && <TablePager {...pg.pager} />}
      </Paper>

      <AgencyCard agencyId={cardFor} onClose={() => setCardFor(null)} onSaved={load} />
    </Box>
  );
}
