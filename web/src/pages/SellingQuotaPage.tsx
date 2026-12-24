import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Grid, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import SellIcon from '@mui/icons-material/Sell';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { statusColor, statusLabel } from '../utils/status';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';
import { confirmAction } from '../components/confirm';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import TablePager from '../components/TablePager';

interface Promotion { id: string; title: string; category: string }
interface QuotaUnit { quotaId: string; unitId: string; project: string; room: string; roomType: string; status: string }
interface Summary { total: number; available: number; reserved: number; booked: number; sold: number; remaining: number }
interface Assignable { id: string; project: string; room: string; roomType: string; status: string }

/**
 * Promotion Selling Quota (module 5). A quota is a list of real units; the
 * Total / Available / Reserved / Sold / Remaining figures are computed live from
 * each unit's status, never stored. Only Available units can move campaigns.
 */
export default function SellingQuotaPage() {
  const { user } = useAuth();
  const isManager = ['admin', 'super_admin', 'manager'].includes(user?.role ?? '');
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [promotionId, setPromotionId] = usePageState('sellingQuota.promotion', '', { url: 'promotion' });
  const [data, setData] = useState<{ summary: Summary; units: QuotaUnit[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [err, setErr] = useState('');
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [promoErr, setPromoErr] = useState<string | null>(null);

  const loadPromotions = useCallback(() => {
    setPromoErr(null);
    api.get<{ items?: Promotion[] } | Promotion[]>('/promotions').then((r) => {
      const list = Array.isArray(r.data) ? r.data : (r.data.items ?? []);
      setPromotions(list); if (list[0]) setPromotionId((cur) => cur || list[0].id);
    }).catch((e) => setPromoErr(errMsg(e)));
  }, []);
  useEffect(loadPromotions, [loadPromotions]);

  const load = useCallback(() => {
    if (!promotionId) return;
    setLoading(true); setLoadErr(null);
    api.get<{ summary: Summary; units: QuotaUnit[] }>(`/selling-quota/promotions/${promotionId}`)
      .then((r) => setData(r.data)).catch((e) => { setData(null); setLoadErr(errMsg(e)); }).finally(() => setLoading(false));
  }, [promotionId]);
  useEffect(load, [load]);

  const units = data?.units ?? [];
  const pg = usePagination(units, 'selling-quota-units');

  const act = async (fn: () => Promise<unknown>) => {
    setErr('');
    try { await fn(); load(); } catch (e) { setErr(errMsg(e)); }
  };

  const s = data?.summary;
  const cards: { label: string; value: number; color: string }[] = [
    { label: 'Total', value: s?.total ?? 0, color: 'text.primary' },
    { label: 'Available', value: s?.available ?? 0, color: 'success.main' },
    { label: 'Reserved', value: s?.reserved ?? 0, color: 'warning.main' },
    { label: 'Sold', value: s?.sold ?? 0, color: 'text.secondary' },
    { label: 'Remaining', value: s?.remaining ?? 0, color: 'primary.main' },
  ];

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
        <SellIcon color="primary" />
        <Typography variant="h5" fontWeight={800} sx={{ flex: 1 }}>Selling Quota</Typography>
        <TextField select size="small" label="Campaign" value={promotionId} onChange={(e) => setPromotionId(e.target.value)} sx={{ minWidth: 240 }}>
          {promotions.map((p) => <MenuItem key={p.id} value={p.id}>{p.title}</MenuItem>)}
        </TextField>
        {isManager && promotionId && <Button variant="contained" startIcon={<AddIcon />} sx={{ borderRadius: 999 }} onClick={() => setAddOpen(true)}>Add Units</Button>}
      </Stack>

      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}
      {promoErr && <LoadError what="campaigns" error={promoErr} onRetry={loadPromotions} />}

      <Grid container spacing={1.5} mb={2}>
        {cards.map((c) => (
          <Grid item xs={6} sm={2.4} key={c.label}>
            <Paper sx={{ p: 2, borderRadius: 3, textAlign: 'center' }}>
              <Typography variant="h5" fontWeight={800} sx={{ color: c.color }}>{c.value}</Typography>
              <Typography variant="caption" fontWeight={600} color="text.secondary">{c.label}</Typography>
            </Paper>
          </Grid>
        ))}
      </Grid>

      {loadErr && !loading ? <LoadError what="quota units" error={loadErr} onRetry={load} /> : (
        <Paper sx={{ borderRadius: 3, overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
              <TableCell>Unit</TableCell><TableCell>Project</TableCell><TableCell>Type</TableCell>
              <TableCell>Status</TableCell>{isManager && <TableCell align="right">Actions</TableCell>}
            </TableRow></TableHead>
            <TableBody>
              {loading ? <TableSkeleton rows={6} cols={isManager ? 5 : 4} /> : pg.pageRows.map((u) => (
                <TableRow key={u.quotaId}>
                  <TableCell sx={{ fontWeight: 700 }}>{u.room}</TableCell>
                  <TableCell>{u.project}</TableCell>
                  <TableCell>{u.roomType || '—'}</TableCell>
                  <TableCell><Chip size="small" color={statusColor(u.status, 'unit')} label={statusLabel(u.status)} sx={{ textTransform: 'capitalize' }} /></TableCell>
                  {isManager && (
                    <TableCell align="right">
                      <Button size="small" color="error" startIcon={<DeleteIcon />} disabled={u.status !== 'available'}
                        onClick={async () => {
                          if (!(await confirmAction({ title: `Remove unit ${u.room} from this campaign?`, message: 'The unit is taken out of this campaign\'s selling quota.', confirmLabel: 'Remove', destructive: true }))) return;
                          act(() => api.delete(`/selling-quota/promotions/${promotionId}/units/${u.unitId}`));
                        }}
                        title={u.status !== 'available' ? 'Only Available units can be removed/moved' : ''}>
                        Remove
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
              {!loading && units.length === 0 && (
                <TableRow><TableCell colSpan={isManager ? 5 : 4} sx={{ p: 0 }}>
                  <EmptyState
                    icon={<SellIcon />}
                    title={promotionId ? 'No units in this campaign yet' : 'No campaign selected'}
                    message={promotionId ? (isManager ? 'Add available units to start tracking this campaign\'s quota.' : 'A manager adds units to a campaign\'s selling quota.') : 'Pick a campaign above to see its selling quota.'}
                    onCreate={isManager && promotionId ? () => setAddOpen(true) : undefined}
                    createLabel="Add Units"
                  />
                </TableCell></TableRow>
              )}
            </TableBody>
          </Table>
          <TablePager {...pg.pager} />
        </Paper>
      )}
      <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
        Reserved and Sold units are locked to this campaign — the customer already agreed to its terms. Only Available units can be removed or moved.
      </Typography>

      {addOpen && <AddUnitsDialog promotionId={promotionId} onClose={() => setAddOpen(false)} onDone={() => { setAddOpen(false); load(); }} />}
    </Box>
  );
}

function AddUnitsDialog({ promotionId, onClose, onDone }: { promotionId: string; onClose: () => void; onDone: () => void }) {
  const [units, setUnits] = useState<Assignable[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<Assignable[]>('/selling-quota/assignable', { params: { q: q || undefined } }).then((r) => setUnits(r.data ?? [])).catch(() => {});
  }, [q]);

  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const save = async () => {
    setBusy(true); setErr('');
    try { await api.post(`/selling-quota/promotions/${promotionId}/units`, { unitIds: [...picked] }); onDone(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Add Units to Campaign</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
        <TextField size="small" fullWidth placeholder="Search unit / room" value={q} onChange={(e) => setQ(e.target.value)} sx={{ mb: 1.5 }} />
        <Typography variant="caption" color="text.secondary">Only units not already in an active campaign are listed.</Typography>
        <Table size="small">
          <TableBody>
            {units.map((u) => (
              <TableRow key={u.id} hover selected={picked.has(u.id)} sx={{ cursor: 'pointer' }} onClick={() => toggle(u.id)}>
                <TableCell padding="checkbox"><input type="checkbox" checked={picked.has(u.id)} readOnly /></TableCell>
                <TableCell sx={{ fontWeight: 600 }}>{u.room}</TableCell>
                <TableCell>{u.project}</TableCell>
                <TableCell><Chip size="small" color={statusColor(u.status, 'unit')} label={statusLabel(u.status)} sx={{ textTransform: 'capitalize' }} /></TableCell>
              </TableRow>
            ))}
            {units.length === 0 && <TableRow><TableCell colSpan={4} align="center" sx={{ py: 3, color: 'text.secondary' }}>No assignable units</TableCell></TableRow>}
          </TableBody>
        </Table>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={busy || picked.size === 0} onClick={save}>Add {picked.size || ''}</Button>
      </DialogActions>
    </Dialog>
  );
}
