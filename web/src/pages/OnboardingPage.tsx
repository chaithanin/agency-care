import { useEffect, useState } from 'react';
import {
  Box, Paper, Stack, Typography, Table, TableHead, TableRow, TableCell, TableBody,
  LinearProgress, Chip, CircularProgress, Drawer, IconButton, Checkbox, Divider, Alert, Tooltip,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import RocketLaunchIcon from '@mui/icons-material/RocketLaunch';
import { api, errMsg } from '../api/client';
import { toast } from '../components/toast';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import StaffName from '../components/StaffName';
import { TableSkeleton } from '../components/Skeletons';
import TablePager from '../components/TablePager';
import { usePagination } from '../hooks/usePagination';
import { statusColor, statusLabel } from '../utils/status';

interface ObRow { id: string; agencyId: string; agencyName: string; agencyCode: string; employeeName: string; status: string; done: number; total: number; pct: number }
interface Item { key: string; label: string; phase: string; role: string; done: boolean; doneAt?: string | null }
interface Detail { agencyId: string; status: string; items: Item[] }

export default function OnboardingPage() {
  const [rows, setRows] = useState<ObRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [detailAg, setDetailAg] = useState<ObRow | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const pg = usePagination(rows, 'onboardings');

  const load = () => {
    setLoading(true); setLoadError(null);
    api.get<ObRow[]>('/onboardings').then((r) => setRows(r.data ?? [])).catch((e) => setLoadError(errMsg(e))).finally(() => setLoading(false));
  };
  useEffect(load, []);

  const openDetail = async (row: ObRow) => {
    setDetailAg(row); setDetail(null); setDetailError(null);
    try {
      const r = await api.get<Detail>(`/agencies/${row.agencyId}/onboarding`);
      if (r?.data) setDetail(r.data);
    } catch (e) { setDetailError(errMsg(e)); }
  };

  const toggle = async (key: string, done: boolean) => {
    if (!detailAg) return;
    setSaving(true);
    try {
      const r = await api.patch<Detail>(`/agencies/${detailAg.agencyId}/onboarding/item`, { key, done });
      setDetail(r.data);
      load();
    } catch (e) {
      toast.error(errMsg(e));
    } finally { setSaving(false); }
  };

  const open = rows.filter((r) => r.status === 'open').length;
  const completed = rows.filter((r) => r.status === 'completed').length;

  // group detail items by phase
  const grouped = (detail?.items ?? []).reduce<Record<string, Item[]>>((m, it) => { (m[it.phase] ??= []).push(it); return m; }, {});
  const allDone = detail ? detail.items.every((i) => i.done) : false;

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={2}>
        <RocketLaunchIcon color="primary" />
        <Typography variant="h5" fontWeight={800}>New Agency Onboarding</Typography>
        <Chip size="small" color="warning" label={`${open} open`} sx={{ ml: 1 }} />
        <Chip size="small" color="success" label={`${completed} completed`} />
      </Stack>

      <Paper sx={{ overflowX: 'auto' }}>
        {loading ? <Table size="small"><TableBody><TableSkeleton cols={4} /></TableBody></Table>
          : loadError ? <Box sx={{ px: 2 }}><LoadError what="onboarding tasks" error={loadError} onRetry={load} /></Box>
          : rows.length === 0 ? (
            <EmptyState icon={<RocketLaunchIcon />} title="No onboarding tasks yet"
              message="Tasks are created automatically when a seller is assigned to a new agency." />
          )
          : (<>

            <Table size="small">
              <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
                <TableCell>Agency</TableCell><TableCell>Seller</TableCell>
                <TableCell sx={{ minWidth: 220 }}>Progress</TableCell><TableCell align="center">Status</TableCell>
              </TableRow></TableHead>
              <TableBody>
                {pg.pageRows.map((r) => (
                  <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => openDetail(r)}>
                    <TableCell><Typography variant="body2" fontWeight={600}>{r.agencyName}</Typography>
                      <Typography variant="caption" color="text.secondary">{r.agencyCode}</Typography></TableCell>
                    {/* The row carries the name only (onboarding.service `list`), so the face is found by name. */}
                    <TableCell><StaffName name={r.employeeName} /></TableCell>
                    <TableCell>
                      <Stack direction="row" alignItems="center" spacing={1}>
                        <LinearProgress variant="determinate" value={r.pct} color={r.pct === 100 ? 'success' : 'primary'} sx={{ flex: 1, height: 8, borderRadius: 4 }} />
                        <Typography variant="caption" fontWeight={700} sx={{ minWidth: 42 }}>{r.done}/{r.total}</Typography>
                      </Stack>
                    </TableCell>
                    <TableCell align="center">
                      {/* 'open' is not in the shared status map yet (would fall back to grey) — keep its warning color */}
                      <Chip size="small" color={r.status === 'open' ? 'warning' : statusColor(r.status)} label={statusLabel(r.status)} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <TablePager {...pg.pager} />
          </>)}
      </Paper>

      {/* Checklist drawer */}
      <Drawer anchor="right" open={!!detailAg} onClose={() => setDetailAg(null)} PaperProps={{ sx: { width: { xs: '100%', sm: 460 } } }}>
        <Box sx={{ p: 2 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center">
            <Box><Typography variant="h6" fontWeight={800}>{detailAg?.agencyName}</Typography>
              <Typography variant="caption" color="text.secondary">{detailAg?.agencyCode} · {detailAg?.employeeName ? <StaffName name={detailAg.employeeName} inline variant="caption" size={16} color="text.secondary" /> : null}</Typography></Box>
            <Tooltip title="Close">
              <IconButton size="small" aria-label="Close" onClick={() => setDetailAg(null)}><CloseIcon /></IconButton>
            </Tooltip>
          </Stack>
          {detailError ? <LoadError what="this checklist" error={detailError} onRetry={() => detailAg && openDetail(detailAg)} />
            : !detail ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : (
            <>
              {allDone
                ? <Alert severity="success" sx={{ mt: 2 }}>All steps completed — the agency is now ACTIVE ✓</Alert>
                : <Alert severity="warning" sx={{ mt: 2 }}>Can't close until all items are checked ({detail.items.filter((i) => i.done).length}/{detail.items.length})</Alert>}
              {Object.entries(grouped).map(([phase, items]) => (
                <Box key={phase} sx={{ mt: 2 }}>
                  <Typography variant="caption" fontWeight={800} color="primary" sx={{ textTransform: 'uppercase', letterSpacing: 0.5 }}>{phase}</Typography>
                  <Divider sx={{ my: 0.5 }} />
                  {items.map((it) => (
                    <Stack key={it.key} direction="row" alignItems="flex-start" spacing={0.5} sx={{ py: 0.3 }}>
                      <Checkbox size="small" checked={it.done} disabled={saving} onChange={(e) => toggle(it.key, e.target.checked)} sx={{ p: 0.5 }} />
                      <Box>
                        <Typography variant="body2" sx={{ textDecoration: it.done ? 'line-through' : 'none', color: it.done ? 'text.disabled' : 'text.primary' }}>{it.label}</Typography>
                        <Typography variant="caption" color="text.secondary">{it.role}</Typography>
                      </Box>
                    </Stack>
                  ))}
                </Box>
              ))}
            </>
          )}
        </Box>
      </Drawer>
    </Box>
  );
}
