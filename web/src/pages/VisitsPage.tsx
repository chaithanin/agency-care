import { useCallback, useEffect, useMemo, useState } from 'react';
import { agencyDisplayName } from '../utils/agencyName';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Box, Button, ButtonBase, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Grid, InputAdornment, MenuItem, Paper, Stack, Table,
  TableBody, TableCell, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import TableRowsRoundedIcon from '@mui/icons-material/TableRowsRounded';
import ViewKanbanRoundedIcon from '@mui/icons-material/ViewKanbanRounded';
import CalendarMonthRoundedIcon from '@mui/icons-material/CalendarMonthRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import RefreshIcon from '@mui/icons-material/Refresh';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import { api, errMsg } from '../api/client';
import { VISIT_TYPES, VISIT_TYPE_LABEL, visitsApi, type Pipeline, type VisitCounts, type VisitRecord } from '../api/visits';
import { ACTIVITY_KIND_LIST } from '../constants/activityKinds';
import ReasonDialog from '../components/ReasonDialog';
import { toast } from '../components/toast';
import { KindChip, MonthCalendar, PipelineBoard, RowActions, StatusChip, planHref } from '../components/ActionPlanViews';
import { useAuth } from '../auth/AuthContext';
import { useT } from '../i18n';
import AddVisitDialog from '../components/AddVisitDialog';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import PhotoLightbox, { PhotoPill } from '../components/PhotoLightbox';
import TablePager from '../components/TablePager';
import { TableSkeleton } from '../components/Skeletons';
import { usePagination } from '../hooks/usePagination';
import { formatDate } from '../utils/format';

type View = 'table' | 'pipeline' | 'calendar';
type Tile = '' | 'logged' | 'planned' | 'pending' | 'completed' | 'cancelled' | 'photos';
const thisMonth = () => new Date().toISOString().slice(0, 7);

// Phase 4 — Visits: one record set for the whole system.
//
// `office_visits` is the primary source; planned visits from `visit_plans` are folded in beside it
// and clearly marked as planned. Nothing is merged and nothing is moved: Site Visit Report and
// Visit Summary Report keep producing exactly what they produce today, and this page is additive
// until Phase 5 decides what folds into what.

interface Opt { id: string; name: string }

export default function VisitsPage() {
  const { user } = useAuth();
  const { t } = useT();
  const canDownload = ['manager', 'admin', 'super_admin'].includes(String(user?.role));
  const [params, setParams] = useSearchParams();

  const [rows, setRows] = useState<VisitRecord[]>([]);
  const [counts, setCounts] = useState<VisitCounts>({ total: 0, logged: 0, planned: 0, withPhotos: 0, pipeline: { planned: 0, pending: 0, completed: 0, cancelled: 0 } });
  const [truncated, setTruncated] = useState(false);
  const nav = useNavigate();
  const [view, setView] = useState<View>((['table', 'pipeline', 'calendar'] as const).find((v) => v === params.get('view')) ?? 'table');
  const [tile, setTile] = useState<Tile>((params.get('tile') as Tile) ?? '');
  const [kind, setKind] = useState(params.get('kind') ?? '');
  const [month, setMonth] = useState(params.get('month') ?? thisMonth());
  const [reportFor, setReportFor] = useState<VisitRecord | null>(null);
  const [cancelFor, setCancelFor] = useState<VisitRecord | null>(null);
  const [moveFor, setMoveFor] = useState<VisitRecord | null>(null);
  const [moveDate, setMoveDate] = useState('');
  const [moveReason, setMoveReason] = useState('');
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

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const out = await visitsApi.list({
        search: search || undefined,
        visitType: visitType || undefined,
        activityKind: kind || undefined,
        saleId: saleId || undefined,
        agencyId: agencyId || undefined,
        projectId: projectId || undefined,
        from: from || undefined,
        to: to || undefined,
      });
      setRows(out.rows);
      setCounts(out.counts);
      setTruncated(!!(out.truncated?.officeVisits || out.truncated?.plans));
      setError('');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [search, visitType, kind, saleId, agencyId, projectId, from, to]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    void Promise.all([
      api.get<Opt[]>('/agencies', { params: { limit: 500 } }).then((r) => (Array.isArray(r.data) ? r.data : [])).catch(() => []),
      api.get<Opt[]>('/projects').then((r) => r.data ?? []).catch(() => []),
      api.get<Opt[] | { users: Opt[] }>('/users', { params: { limit: 200, active: true } })
        .then((r) => (Array.isArray(r.data) ? r.data : r.data?.users ?? [])).catch(() => []),
    ]).then(([a, p, u]) => { setAgencies(a); setProjects(p); setUsers(u); });
  }, []);

  useEffect(() => {
    const next = new URLSearchParams();
    const set = (k: string, v: string) => { if (v) next.set(k, v); };
    set('search', search); set('visitType', visitType); set('saleId', saleId);
    set('agencyId', agencyId); set('projectId', projectId); set('from', from); set('to', to);
    set('kind', kind); set('tile', tile);
    if (view !== 'table') set('view', view);
    if (view === 'calendar') set('month', month);
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, visitType, kind, saleId, agencyId, projectId, from, to, tile, view, month]);

  // every tile is a filter: click it to narrow the list (and the board / calendar) to just those rows
  const tiles: { key: Tile; label: string; value: number }[] = useMemo(() => ([
    { key: '', label: 'Activities in view', value: counts.total },
    { key: 'logged', label: 'Logged', value: counts.logged },
    { key: 'planned', label: 'Planned', value: counts.pipeline?.planned ?? 0 },
    { key: 'pending', label: 'Pending plans', value: counts.pipeline?.pending ?? 0 },
    { key: 'completed', label: 'Completed', value: counts.pipeline?.completed ?? 0 },
    { key: 'cancelled', label: 'Cancelled / moved', value: counts.pipeline?.cancelled ?? 0 },
    { key: 'photos', label: 'With photos', value: counts.withPhotos },
  ]), [counts]);

  const shownRows = useMemo(() => rows.filter((r) => {
    if (tile === 'logged') return r.source === 'office_visit';
    if (tile === 'photos') return r.photoCount > 0;
    if (tile === 'planned' || tile === 'pending' || tile === 'completed' || tile === 'cancelled') return r.pipeline === (tile as Pipeline);
    return true;
  }), [rows, tile]);
  const pg = usePagination(shownRows, 'visits');

  const openRow = (r: VisitRecord) => { const h = planHref(r); if (h) nav(h); else setReportFor(r); };
  const doCancel = async (reason: string) => {
    const r = cancelFor; setCancelFor(null);
    if (!r) return;
    try { await api.post(`/visits/plans/${r.id}/cancel-plan`, { reason }); toast.success('Plan cancelled'); void load(); }
    catch (e) { toast.error(errMsg(e)); }
  };
  const doMove = async () => {
    const r = moveFor;
    if (!r || !moveDate) return;
    try {
      await api.post(`/visits/plans/${r.id}/reschedule`, { reason: moveReason.trim() || 'Moved from Action Plan', newDate: new Date(moveDate).toISOString() });
      toast.success('Plan moved'); setMoveFor(null); setMoveDate(''); setMoveReason(''); void load();
    } catch (e) { toast.error(errMsg(e)); }
  };
  const rowActions = (r: VisitRecord) => <RowActions r={r} onReport={setReportFor} onCancel={setCancelFor} onMove={(x) => { setMoveFor(x); setMoveDate(''); }} />;

  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}>
        <Box>
          <Typography variant="h5" fontWeight={800}>{t('ap.title')}</Typography>
          <Typography variant="body2" color="text.secondary">{t('ap.subtitle')}</Typography>
        </Box>
        <Stack direction="row" spacing={1}>
          <Button startIcon={<RefreshIcon />} onClick={load}>Refresh</Button>
          <Button variant="contained" startIcon={<AddRoundedIcon />} onClick={() => setAdding(true)}>Add Visit</Button>
        </Stack>
      </Stack>

      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        {tiles.map((t) => (
          <Grid item xs={6} sm={4} md key={t.label}>
            <ButtonBase
              onClick={() => { setTile(tile === t.key ? '' : t.key); pg.setPage(0); }}
              aria-pressed={tile === t.key} sx={{ width: '100%', display: 'block', textAlign: 'left', borderRadius: 2 }}
            >
              <Paper
                variant="outlined"
                sx={{
                  p: 2, borderRadius: 2, transition: 'all .15s',
                  borderColor: tile === t.key ? 'primary.main' : 'divider', borderWidth: tile === t.key ? 2 : 1,
                  bgcolor: tile === t.key ? 'action.selected' : 'background.paper',
                  '&:hover': { borderColor: 'primary.main' },
                }}
              >
                <Typography variant="caption" color="text.secondary">{t.label}</Typography>
                <Typography variant="h5" fontWeight={800} sx={{ mt: 0.5 }}>{t.value}</Typography>
              </Paper>
            </ButtonBase>
          </Grid>
        ))}
      </Grid>
      {truncated && (
        <Typography variant="caption" color="warning.main" sx={{ display: 'block', mb: 1 }}>
          Showing the newest rows only — the totals above cover those. Narrow the dates to see everything.
        </Typography>
      )}
      {tile && (
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
          <Typography variant="body2" color="text.secondary">
            Showing: <b>{tiles.find((t) => t.key === tile)?.label}</b> ({shownRows.length})
          </Typography>
          <Button size="small" onClick={() => setTile('')}>Clear</Button>
        </Stack>
      )}

      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }} flexWrap="wrap" gap={1}>
        <ToggleButtonGroup exclusive size="small" value={view} onChange={(_, v) => v && setView(v as View)} aria-label="View">
          <ToggleButton value="table"><TableRowsRoundedIcon fontSize="small" sx={{ mr: 0.5 }} />Table</ToggleButton>
          <ToggleButton value="pipeline"><ViewKanbanRoundedIcon fontSize="small" sx={{ mr: 0.5 }} />Pipeline</ToggleButton>
          <ToggleButton value="calendar"><CalendarMonthRoundedIcon fontSize="small" sx={{ mr: 0.5 }} />Calendar</ToggleButton>
        </ToggleButtonGroup>
        <TextField select size="small" label="Activity type" value={kind} sx={{ minWidth: 230 }}
          onChange={(e) => { setKind(e.target.value); pg.setPage(0); }}
        >
          <MenuItem value="">All activity types</MenuItem>
          {ACTIVITY_KIND_LIST.map((k) => <MenuItem key={k.key} value={k.key}>{k.emoji} {k.label}</MenuItem>)}
        </TextField>
      </Stack>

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
        <LoadError what="the action plan" error={error} onRetry={load} />
      ) : loading ? (
        <TableSkeleton rows={6} cols={6} />
      ) : !shownRows.length ? (
        <EmptyState title="Nothing in this view" message="Widen the dates, clear the tile filter, or add the activity you have just done." onCreate={() => setAdding(true)} createLabel="Add Visit" />
      ) : view === 'pipeline' ? (
        <PipelineBoard rows={shownRows} onOpen={openRow} renderActions={rowActions} />
      ) : view === 'calendar' ? (
        <MonthCalendar rows={shownRows} month={month} onMonth={setMonth} onOpen={openRow} />
      ) : (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Date</TableCell>
                <TableCell>Activity</TableCell>
                <TableCell>Status</TableCell>
                <TableCell>By</TableCell>
                <TableCell>Agency</TableCell>
                <TableCell>Customer</TableCell>
                <TableCell>Project</TableCell>
                <TableCell>Photos</TableCell>
                <TableCell>Report / actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {pg.pageRows.map((r) => (
                <TableRow key={`${r.source}-${r.id}`} hover sx={{ cursor: 'pointer' }} onClick={() => openRow(r)}>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(r.at)}{r.startTime ? ` · ${r.startTime}` : ''}</TableCell>
                  <TableCell><KindChip r={r} /></TableCell>
                  <TableCell><StatusChip p={r.pipeline} /></TableCell>
                  <TableCell>{(r.participants?.length ? r.participants : r.by ? [r.by] : []).join(', ') || '—'}</TableCell>
                  <TableCell title={r.agencyName ?? undefined}>{r.agencyName ? agencyDisplayName(r.agencyName) : '—'}{r.agentName ? ` · ${r.agentName}` : ''}</TableCell>
                  <TableCell>{r.customerName ?? '—'}</TableCell>
                  <TableCell>
                    {r.projectsShownMode === 'none' ? <i>No project shown</i>
                      : r.projectsShown?.length ? r.projectsShown.join(', ')
                      : `${r.projectName ?? '—'}${r.unitNo ? ` · ${r.unitNo}` : ''}`}
                  </TableCell>
                  <TableCell onClick={(e) => e.stopPropagation()}><PhotoPill count={r.photoCount} onClick={() => setViewing(r)} /></TableCell>
                  <TableCell>{rowActions(r)}</TableCell>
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
        title={viewing ? `${viewing.visitTypeLabel} · ${agencyDisplayName(viewing.agencyName) || (viewing.customerName ?? '')}` : undefined}
        onClose={() => setViewing(null)}
      />

      <Dialog open={!!reportFor} onClose={() => setReportFor(null)} fullWidth maxWidth="sm">
        <DialogTitle sx={{ fontWeight: 700 }}>
          {reportFor?.activityKindLabel} — {agencyDisplayName(reportFor?.agencyName) || (reportFor?.customerName ?? '')}
        </DialogTitle>
        <DialogContent dividers>
          {reportFor && (
            <Stack spacing={1.2}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <KindChip r={reportFor} /><StatusChip p={reportFor.pipeline} />
                <Typography variant="caption" color="text.secondary">{formatDate(reportFor.at)}{reportFor.startTime ? ` · ${reportFor.startTime}` : ''}</Typography>
              </Stack>
              <ReportLine label="By" value={(reportFor.participants?.length ? reportFor.participants : reportFor.by ? [reportFor.by] : []).join(', ')} />
              <ReportLine label="Recipient" value={reportFor.report?.recipient} />
              <ReportLine label="Projects shown" value={reportFor.projectsShownMode === 'none' ? 'None' : reportFor.projectsShown?.join(', ')} />
              <Divider />
              <ReportLine label="Discussion / summary" value={reportFor.report?.summary} />
              <ReportLine label="Result / next action" value={reportFor.report?.result ?? reportFor.feedback} />
              <ReportLine label="Problem / help needed" value={reportFor.report?.problems} />
              <ReportLine label="Next action" value={[reportFor.nextAction, reportFor.nextVisitDate ? formatDate(reportFor.nextVisitDate) : ''].filter(Boolean).join(' · ')} />
              {!reportFor.hasReport && <Typography variant="body2" color="text.secondary">No report has been written for this activity yet.</Typography>}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          {reportFor && planHref(reportFor) && <Button component="a" href={planHref(reportFor)!}>Open full plan</Button>}
          <Button onClick={() => setReportFor(null)}>Close</Button>
        </DialogActions>
      </Dialog>

      <ReasonDialog
        open={!!cancelFor} title="Cancel this plan?" label="Cancellation reason" required destructive confirmLabel="Cancel plan"
        description="The plan is kept for history with the reason; you can plan it again on another date."
        onCancel={() => setCancelFor(null)} onConfirm={doCancel}
      />

      <Dialog open={!!moveFor} onClose={() => setMoveFor(null)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 700 }}>Move to another date</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField type="date" label="New date" size="small" value={moveDate} onChange={(e) => setMoveDate(e.target.value)} InputLabelProps={{ shrink: true }} autoFocus />
            <TextField label="Reason" size="small" multiline minRows={2} value={moveReason} onChange={(e) => setMoveReason(e.target.value)} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMoveFor(null)}>Cancel</Button>
          <Button variant="contained" disabled={!moveDate} onClick={doMove}>Move</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function ReportLine({ label, value }: { label: string; value?: string | null }) {
  if (!value) return null;
  return (
    <Box>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{value}</Typography>
    </Box>
  );
}
