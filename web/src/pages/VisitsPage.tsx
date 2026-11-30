import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Box, Button, Chip, Grid, InputAdornment, MenuItem, Paper, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import RefreshIcon from '@mui/icons-material/Refresh';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import { api, errMsg } from '../api/client';
import { VISIT_TYPES, VISIT_TYPE_LABEL, visitsApi, type VisitRecord } from '../api/visits';
import { useAuth } from '../auth/AuthContext';
import AddVisitDialog from '../components/AddVisitDialog';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import PhotoLightbox, { PhotoPill } from '../components/PhotoLightbox';
import TablePager from '../components/TablePager';
import { TableSkeletonBlock } from '../components/Skeletons';
import { usePagination } from '../hooks/usePagination';
import { formatDate } from '../utils/format';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';

// Phase 4 — Visits: one record set for the whole system.
//
// `office_visits` is the primary source; planned visits from `visit_plans` are folded in beside it
// and clearly marked as planned. Nothing is merged and nothing is moved: Site Visit Report and
// Visit Summary Report keep producing exactly what they produce today, and this page is additive
// until Phase 5 decides what folds into what.

interface Opt { id: string; name: string }

export default function VisitsPage() {
  const { user } = useAuth();
  const canDownload = ['manager', 'admin', 'super_admin'].includes(String(user?.role));
  const [params, setParams] = useSearchParams();

  const [rows, setRows] = useState<VisitRecord[]>([]);
  const [counts, setCounts] = useState({ total: 0, logged: 0, planned: 0, withPhotos: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState(params.get('search') ?? '');
  const [visitType, setVisitType] = useState(params.get('visitType') ?? '');
  const [saleId, setSaleId] = useState(params.get('saleId') ?? '');
  const [agencyId, setAgencyId] = useState(params.get('agencyId') ?? '');
  const [projectId, setProjectId] = useState(params.get('projectId') ?? '');
  const [from, setFrom] = useState(params.get('from') ?? '');
  const [to, setTo] = useState(params.get('to') ?? '');
  const [adding, setAdding] = useState(false);
  const [viewing, setViewing] = useState<VisitRecord | null>(null);

  const [agencies, setAgencies] = useState<Opt[]>([]);
  const [projects, setProjects] = useState<Opt[]>([]);
  const [users, setUsers] = useState<Opt[]>([]);

  const pg = usePagination(rows, 'visits');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const out = await visitsApi.list({
        search: search || undefined,
        visitType: visitType || undefined,
        saleId: saleId || undefined,
        agencyId: agencyId || undefined,
        projectId: projectId || undefined,
        from: from || undefined,
        to: to || undefined,
      });
      setRows(out.rows);
      setCounts(out.counts);
      setError('');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [search, visitType, saleId, agencyId, projectId, from, to]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    void Promise.all([
      api.get<Opt[]>('/agencies', { params: { limit: 500 } }).then((r) => (Array.isArray(r.data) ? r.data : [])).catch(() => []),
      api.get<Opt[]>('/projects').then((r) => r.data ?? []).catch(() => []),
      // names-only picker list, callable by every signed-in user (`/users` is admin-only)
      api.get<Opt[]>('/users/options').then((r) => r.data ?? []).catch(() => []),
    ]).then(([a, p, u]) => { setAgencies(a); setProjects(p); setUsers(u); });
  }, []);

  useEffect(() => {
    const next = new URLSearchParams();
    const set = (k: string, v: string) => { if (v) next.set(k, v); };
    set('search', search); set('visitType', visitType); set('saleId', saleId);
    set('agencyId', agencyId); set('projectId', projectId); set('from', from); set('to', to);
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, visitType, saleId, agencyId, projectId, from, to]);

  const tiles = useMemo(() => ([
    { label: 'Visits in view', value: counts.total },
    { label: 'Logged', value: counts.logged },
    { label: 'Planned', value: counts.planned },
    { label: 'With photos', value: counts.withPhotos },
  ]), [counts]);

  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}>
        <Box>
          <Typography variant="h5" fontWeight={800}>Visits</Typography>
          <Typography variant="body2" color="text.secondary">
            Office visits with planned agency visits folded in. The Site Visit and Visit Summary reports are unchanged.
          </Typography>
        </Box>
        <Stack direction="row" spacing={1}>
          <PageHistoryButton />
          <Button startIcon={<RefreshIcon />} onClick={load}>Refresh</Button>
          <Button variant="contained" startIcon={<AddRoundedIcon />} onClick={() => setAdding(true)}>Add Visit</Button>
        </Stack>
      </Stack>

      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        {tiles.map((t) => (
          <Grid item xs={6} md={3} key={t.label}>
            <Paper sx={{ p: 2, borderRadius: 2 }}>
              <Typography variant="caption" color="text.secondary">{t.label}</Typography>
              <Typography variant="h5" fontWeight={800} sx={{ mt: 0.5 }}>{t.value}</Typography>
            </Paper>
          </Grid>
        ))}
      </Grid>

      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} sx={{ mb: 1.5, flexWrap: 'wrap', gap: 1 }}>
        <TextField
          size="small" placeholder="Agency, customer or project" value={search}
          onChange={(e) => { setSearch(e.target.value); pg.setPage(0); }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> }}
          sx={{ minWidth: 240 }}
        />
        <TextField select size="small" label="Visit type" value={visitType} sx={{ minWidth: 150 }}
          onChange={(e) => { setVisitType(e.target.value); pg.setPage(0); }}
        >
          <MenuItem value="">All</MenuItem>
          {VISIT_TYPES.map((t) => <MenuItem key={t} value={t}>{VISIT_TYPE_LABEL[t]}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Sales person" value={saleId} sx={{ minWidth: 150 }}
          onChange={(e) => { setSaleId(e.target.value); pg.setPage(0); }}
        >
          <MenuItem value="">All</MenuItem>
          {users.map((u) => <MenuItem key={u.id} value={u.id}>{u.name}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Agency" value={agencyId} sx={{ minWidth: 150 }}
          onChange={(e) => { setAgencyId(e.target.value); pg.setPage(0); }}
        >
          <MenuItem value="">All</MenuItem>
          {agencies.map((a) => <MenuItem key={a.id} value={a.id}>{a.name}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Project" value={projectId} sx={{ minWidth: 150 }}
          onChange={(e) => { setProjectId(e.target.value); pg.setPage(0); }}
        >
          <MenuItem value="">All</MenuItem>
          {projects.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
        </TextField>
        <TextField
          size="small" type="date" label="From" value={from} InputLabelProps={{ shrink: true }}
          onChange={(e) => { setFrom(e.target.value); pg.setPage(0); }}
        />
        <TextField
          size="small" type="date" label="To" value={to} InputLabelProps={{ shrink: true }}
          onChange={(e) => { setTo(e.target.value); pg.setPage(0); }}
        />
      </Stack>

      {error ? (
        <LoadError what="the visits" error={error} onRetry={load} />
      ) : loading ? (
        <TableSkeletonBlock rows={6} cols={6} />
      ) : !rows.length ? (
        <EmptyState title="No visits in this range" message="Widen the dates, or add the visit you have just made." onCreate={() => setAdding(true)} createLabel="Add Visit" />
      ) : (
        <Paper variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Date</TableCell>
                <TableCell>Type</TableCell>
                <TableCell>Visited by</TableCell>
                <TableCell>Agency</TableCell>
                <TableCell>Customer</TableCell>
                <TableCell>Project</TableCell>
                <TableCell>Photos</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {pg.pageRows.map((r) => (
                <TableRow key={`${r.source}-${r.id}`} hover>
                  <TableCell>{formatDate(r.at)}</TableCell>
                  <TableCell>
                    <Chip
                      size="small"
                      variant={r.source === 'visit_plan' ? 'outlined' : 'filled'}
                      color={r.source === 'visit_plan' ? 'default' : 'primary'}
                      label={r.source === 'visit_plan' ? `${r.status} visit` : r.visitTypeLabel}
                    />
                  </TableCell>
                  <TableCell>{r.by ?? '—'}</TableCell>
                  <TableCell>{r.agencyName ?? '—'}{r.agentName ? ` · ${r.agentName}` : ''}</TableCell>
                  <TableCell>{r.customerName ?? '—'}</TableCell>
                  <TableCell>{r.projectName ?? '—'}{r.unitNo ? ` · ${r.unitNo}` : ''}</TableCell>
                  <TableCell><PhotoPill count={r.photoCount} onClick={() => setViewing(r)} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <TablePager {...pg.pager} />
        </Paper>
      )}

      <AddVisitDialog open={adding} onCancel={() => setAdding(false)} onSaved={() => { setAdding(false); void load(); }} />

      <PhotoLightbox
        open={!!viewing} visitId={viewing?.id ?? ''} photos={viewing?.photos ?? []}
        canDownload={canDownload}
        title={viewing ? `${viewing.visitTypeLabel} · ${viewing.agencyName ?? viewing.customerName ?? ''}` : undefined}
        onClose={() => setViewing(null)}
      />
    </Box>
  );
}
