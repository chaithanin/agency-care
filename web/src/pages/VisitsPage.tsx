import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Box, Button, Grid, InputAdornment, ListSubheader, MenuItem, Paper, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import RefreshIcon from '@mui/icons-material/Refresh';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import { api, errMsg } from '../api/client';
import { EARLIER_VISIT_TYPES, VISIT_TYPE_LABEL, visitsApi, type VisitPhoto, type VisitRecord } from '../api/visits';
import { useAuth } from '../auth/AuthContext';
import AddVisitDialog from '../components/AddVisitDialog';
import VisitTypeChip from '../components/VisitTypeChip';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import PhotoLightbox from '../components/PhotoLightbox';
import VisitPhotoCell from '../components/VisitPhotoCell';
import StaffName from '../components/StaffName';
import TablePager from '../components/TablePager';
import WrittenReport from '../components/WrittenReport';
import { useDebounced } from '../hooks/useDebounced';
import { TableSkeletonBlock } from '../components/Skeletons';
import { usePagination } from '../hooks/usePagination';
import { formatDate } from '../utils/format';
import { phoneCards } from '../utils/phoneCards';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';
import { REPORT_TYPES } from '../utils/reportTypes';
import { photoKey, uniquePhotos } from '../utils/visitPhotos';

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
  // the row whose photos are open, and at which one (2026-12-12: a thumbnail opens its own photo)
  const [viewing, setViewing] = useState<{ row: VisitRecord; index: number } | null>(null);

  // Private photos (office visits, a plan's files) are fetched with the token once and kept as blob
  // urls while the page is open, so paging back and forth does not fetch them again.
  const thumbs = useRef(new Map<string, Promise<string>>());
  useEffect(() => () => {
    const kept = thumbs.current;
    kept.forEach((p) => { void p.then((u) => { if (u.startsWith('blob:')) URL.revokeObjectURL(u); }).catch(() => undefined); });
    kept.clear();
  }, []);
  const resolvePhoto = useCallback((visitId: string, photo: VisitPhoto) => {
    const key = `${visitId}|${photoKey(photo)}`;
    let got = thumbs.current.get(key);
    if (!got) {
      got = visitsApi.photoUrl(visitId, photo);
      // a failure is not kept: the next look tries again
      got.catch(() => thumbs.current.delete(key));
      thumbs.current.set(key, got);
    }
    return got;
  }, []);
  // A row whose photos were just added: replaced in place, so the page stays where it is.
  const replaceRow = useCallback((next: VisitRecord) => {
    const before = rows.find((r) => r.source === next.source && r.id === next.id);
    if (before && !before.photoCount && next.photoCount) setCounts((c) => ({ ...c, withPhotos: c.withPhotos + 1 }));
    setRows((all) => all.map((r) => (r.source === next.source && r.id === next.id ? next : r)));
  }, [rows]);

  const [agencies, setAgencies] = useState<Opt[]>([]);
  const [projects, setProjects] = useState<Opt[]>([]);
  const [users, setUsers] = useState<Opt[]>([]);

  const pg = usePagination(rows, 'visits');

  const asked = useDebounced(search);
  const latest = useRef(0);
  const load = useCallback(async () => {
    const ask = ++latest.current; // a slow answer to an earlier search must not replace this one
    setLoading(true);
    try {
      const out = await visitsApi.list({
        search: asked || undefined,
        visitType: visitType || undefined,
        saleId: saleId || undefined,
        agencyId: agencyId || undefined,
        projectId: projectId || undefined,
        from: from || undefined,
        to: to || undefined,
      });
      if (ask !== latest.current) return;
      setRows(out.rows);
      setCounts(out.counts);
      setError('');
    } catch (e) {
      if (ask === latest.current) setError(errMsg(e));
    } finally {
      if (ask === latest.current) setLoading(false);
    }
  }, [asked, visitType, saleId, agencyId, projectId, from, to]);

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
            Office visits, with the agency visits, calls and texts of Activity Plan beside them.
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
          size="small" placeholder="Agency, customer, seller or report" value={search}
          onChange={(e) => { setSearch(e.target.value); pg.setPage(0); }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> }}
          sx={{ minWidth: { xs: 0, md: 320 } }}
        />
        <TextField select size="small" label="Visit type" value={visitType} sx={{ minWidth: 210 }}
          onChange={(e) => { setVisitType(e.target.value); pg.setPage(0); }}
        >
          <MenuItem value="">All</MenuItem>
          {REPORT_TYPES.map((t) => <MenuItem key={t.key} value={t.key}>{t.label}</MenuItem>)}
          <ListSubheader>Earlier types</ListSubheader>
          {EARLIER_VISIT_TYPES.map((t) => <MenuItem key={t} value={t}>{VISIT_TYPE_LABEL[t]}</MenuItem>)}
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
        <EmptyState title={asked.trim() ? `No visit matches "${asked.trim()}"` : 'No visits in this range'} message={asked.trim() ? 'Every word must be in a name or in what was written. Try fewer words.' : 'Widen the dates, or add the visit you have just made.'} onCreate={() => setAdding(true)} createLabel="Add Visit" />
      ) : (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
          <Table size="small" sx={(t) => ({ minWidth: 980, '& td': { verticalAlign: 'top' }, [t.breakpoints.down('sm')]: phoneCards(4, 7) })}>
            <TableHead>
              <TableRow>
                <TableCell>Date</TableCell>
                <TableCell>Type</TableCell>
                <TableCell>Visited by</TableCell>
                <TableCell>Agency</TableCell>
                <TableCell>Customer</TableCell>
                <TableCell>Project</TableCell>
                <TableCell sx={{ width: '32%', minWidth: 220 }}>What was written</TableCell>
                <TableCell>Photos</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {pg.pageRows.map((r) => (
                <TableRow key={`${r.source}-${r.id}`} hover>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(r.at)}</TableCell>
                  <TableCell>
                    <VisitTypeChip record={r} />
                  </TableCell>
                  <TableCell>
                    {/* the person with their face (2026-12-12); a plan also says who entered it */}
                    <StaffName name={r.by} userId={r.byUserId} employeeId={r.byEmployeeId} />
                    {r.plannedBy && (
                      <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5, display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }}>
                        Planned by{' '}
                        {r.plannedBy.system
                          ? 'System'
                          : <StaffName name={r.plannedBy.name} userId={r.plannedBy.userId} inline size={18} variant="caption" />}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell>{r.agencyName ?? '—'}{r.agentName ? ` · ${r.agentName}` : ''}</TableCell>
                  <TableCell>{r.customerName ?? '—'}</TableCell>
                  <TableCell>{r.projectName ?? '—'}{r.unitNo ? ` · ${r.unitNo}` : ''}</TableCell>
                  <TableCell><WrittenReport text={r.written} query={search} empty="—" /></TableCell>
                  <TableCell>
                    <VisitPhotoCell row={r} resolve={resolvePhoto} onOpen={(index) => setViewing({ row: r, index })} onChanged={replaceRow} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <TablePager {...pg.pager} />
        </Paper>
      )}

      <AddVisitDialog open={adding} onCancel={() => setAdding(false)} onSaved={() => { setAdding(false); void load(); }} />

      {/* opened at the photo that was clicked, full size */}
      <PhotoLightbox
        open={!!viewing} visitId={viewing?.row.id ?? ''} photos={uniquePhotos(viewing?.row.photos)} startIndex={viewing?.index ?? 0}
        canDownload={canDownload}
        title={viewing ? `${viewing.row.visitTypeLabel} · ${viewing.row.agencyName ?? viewing.row.customerName ?? ''}` : undefined}
        onClose={() => setViewing(null)}
      />
    </Box>
  );
}
