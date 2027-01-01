import { useEffect, useMemo, useState } from 'react';
import {
  Box, Paper, Typography, Stack, Chip, TextField, MenuItem, InputAdornment,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TableSortLabel,
  Button, Checkbox, IconButton, Tooltip, useMediaQuery, useTheme,
} from '@mui/material';
import { useNavigate } from 'react-router-dom';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import StorefrontRoundedIcon from '@mui/icons-material/StorefrontRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import { api, errMsg } from '../api/client';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import ResponsiveFilters from '../components/ResponsiveFilters';
import { ListSkeleton, TableSkeleton } from '../components/Skeletons';
import TablePager from '../components/TablePager';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import { statusColor, statusLabel } from '../utils/status';
import { formatMoneyShort } from '../utils/format';
import { businessToday } from '../utils/today';
import { exportAgencyListPdf } from '../utils/exportAgencyPdf';
import { RowNoCell, RowNoHead, RowNoText } from '../components/RowNo';
import AddAgencyDialog from '../components/AddAgencyDialog';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';
import AgencyQuickActions from '../components/agency/AgencyQuickActions';
import AgencyBulkActions from '../components/agency/AgencyBulkActions';
import { inListOrder, mayActOnAgencies } from '../utils/agencyBulk';
import { useRowSelection } from '../hooks/useRowSelection';
import { useAuth } from '../auth/AuthContext';
import { ExportOnly } from '../auth/exportAccess';

/**
 * Salesperson Agency List (Items 1g–1h).
 * A trimmed, read-oriented list of the agencies assigned to the logged-in salesperson.
 * Data comes from GET /agencies, which the backend already RBAC-scopes to the caller's
 * own active assignments — this page only presents that already-scoped set (it never
 * filters by salesperson on the client for security). No management controls (no Add /
 * import / geocode / commission / seller tools) — those stay on the manager AgencyHub.
 */
interface Agency {
  id: string;
  code: string;
  name: string;
  status: string;
  zone?: string;
  classification?: string;
  gradeRelationship?: string;
  gradeQuality?: string;
  province?: string;
  address?: string;
  phone?: string;
  email?: string;
  ownerName?: string;
  managerName?: string;
  officeType?: string;
  tags?: string;
}

/**
 * Who brings customers and who sells, per agency, over a period (owner, 2026-10-26).
 *
 * This list was master data only — name, code, zone, grade — so the two questions a manager
 * actually opens it with could not be asked of it at all. The figures come from
 * `/reports/agency-activity`, which reads the CRM 360 rule for a customer brought and the Closed
 * Deals rule for a sale, so this page cannot disagree with either.
 */
interface Activity {
  agencyId: string;
  customersBrought: number;
  visits: number;
  dealsClosed: number;
  closedValue: number;
  closedUnits: number;
  lastVisitAt: string | null;
}

const EMPTY_ACTIVITY: Omit<Activity, 'agencyId'> = {
  customersBrought: 0, visits: 0, dealsClosed: 0, closedValue: 0, closedUnits: 0, lastVisitAt: null,
};

/** What a reader is looking for when they open this list to find somebody. */
const ACTIVITY_FILTERS: { value: string; label: string }[] = [
  { value: 'brings', label: 'Brings customers' },
  { value: 'sells', label: 'Sells' },
  { value: 'both', label: 'Brings AND sells' },
  { value: 'quiet', label: 'Neither this period' },
];

type SortKey = 'code' | 'name' | 'customersBrought' | 'dealsClosed' | 'closedValue';

/** This month to today, the same default window the reports use. */
const todayStr = () => businessToday();
const firstOfMonthStr = () => `${todayStr().slice(0, 7)}-01`;

// Office presence categorisation (from Agency.officeType). null = not yet set.
const OFFICE_FILTERS: { value: string; label: string }[] = [
  { value: 'physical_office', label: 'Office' },
  { value: 'booth', label: 'Booth' },
  { value: 'non_physical', label: 'No Office' },
  { value: '__none__', label: 'Not set' },
];
const OFFICE_LABEL: Record<string, string> = { physical_office: 'Office', booth: 'Booth', non_physical: 'No Office' };
const officeChipColor = (v?: string): 'success' | 'warning' | 'default' =>
  v === 'physical_office' ? 'success' : v === 'booth' ? 'warning' : 'default';

export default function SalesAgencyListPage() {
  const navigate = useNavigate();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));

  const [rows, setRows] = useState<Agency[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const [q, setQ] = usePageState('salesAgencies.q', '');
  const [status, setStatus] = usePageState('salesAgencies.status', '');
  const [office, setOffice] = usePageState('salesAgencies.office', '');
  const [grade, setGrade] = usePageState('salesAgencies.grade', '');
  const [classification, setClassification] = usePageState('salesAgencies.classification', '');

  const [sortKey, setSortKey] = usePageState<SortKey>('salesAgencies.sort', 'name');
  const [sortDir, setSortDir] = usePageState<'asc' | 'desc'>('salesAgencies.dir', 'asc');

  const [editFor, setEditFor] = useState<Agency | null>(null);

  // Activity — "who brings customers, who sells", over the chosen period.
  const [actFrom, setActFrom] = usePageState('salesAgencies.actFrom', firstOfMonthStr());
  const [actTo, setActTo] = usePageState('salesAgencies.actTo', todayStr());
  const [activity, setActivity] = useState<Record<string, Activity>>({});
  const [activityFilter, setActivityFilter] = usePageState('salesAgencies.activity', '');

  const load = () => {
    setLoading(true); setErr('');
    api.get<Agency[]>('/agencies')
      .then((r) => setRows(Array.isArray(r.data) ? r.data : []))
      .catch((e) => setErr(errMsg(e)))
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, []);

  /**
   * Loaded separately from the list on purpose: the list is this page's job and must draw even if
   * the activity read fails. A failure leaves the columns empty rather than blanking the page, and
   * an empty column is honest here — an agency with no row simply did nothing in the period.
   */
  useEffect(() => {
    let alive = true;
    api.get<{ rows: Activity[] }>('/reports/agency-contribution', { params: { from: actFrom, to: actTo } })
      .then((r) => {
        if (!alive) return;
        const byId: Record<string, Activity> = {};
        for (const row of r.data?.rows ?? []) byId[row.agencyId] = row;
        setActivity(byId);
      })
      .catch(() => { if (alive) setActivity({}); });
    return () => { alive = false; };
  }, [actFrom, actTo]);

  const act = (id: string) => activity[id] ?? EMPTY_ACTIVITY;

  // Filter dropdown options — derived from the salesperson's own (already-scoped) agencies.
  const statusOpts = useMemo(() => [...new Set(rows.map((r) => r.status).filter(Boolean))].sort() as string[], [rows]);
  const gradeOpts = useMemo(() => [...new Set(rows.map((r) => r.gradeRelationship).filter(Boolean))].sort() as string[], [rows]);
  const classOpts = useMemo(() => [...new Set(rows.map((r) => r.classification).filter(Boolean))].sort() as string[], [rows]);

  const hasFilter = !!(q || status || office || grade || classification || activityFilter);
  const clearFilters = () => {
    setQ(''); setStatus(''); setOffice(''); setGrade(''); setClassification(''); setActivityFilter('');
  };

  const filtered = useMemo(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((a) => {
      if (status && a.status !== status) return false;
      if (office) { if (office === '__none__') { if (a.officeType) return false; } else if (a.officeType !== office) return false; }
      if (grade && a.gradeRelationship !== grade) return false;
      if (classification && a.classification !== classification) return false;
      if (activityFilter) {
        const r = act(a.id);
        const brings = r.customersBrought > 0;
        const sells = r.dealsClosed > 0;
        if (activityFilter === 'brings' && !brings) return false;
        if (activityFilter === 'sells' && !sells) return false;
        if (activityFilter === 'both' && !(brings && sells)) return false;
        if (activityFilter === 'quiet' && (brings || sells)) return false;
      }
      if (terms.length) {
        const r = act(a.id);
        // The words a reader actually types when looking for one of these: typing "brings" or
        // "sells" finds them without reaching for the dropdown, and the counts are searchable so
        // "0 deals" is findable too.
        const hay = [
          a.name, a.code, a.zone, a.province, a.address, a.phone, a.email,
          a.ownerName, a.managerName, a.gradeRelationship, a.gradeQuality, a.classification, a.tags,
          r.customersBrought > 0 ? 'brings customers' : '',
          r.dealsClosed > 0 ? 'sells closes deals' : '',
        ].filter(Boolean).join(' ').toLowerCase();
        if (!terms.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
  }, [rows, q, status, office, grade, classification, activityFilter, activity]);

  const sorted = useMemo(() => {
    const dir = sortDir === 'asc' ? 1 : -1;
    // The activity columns are numbers and must sort as numbers — running them through
    // localeCompare would order 10 before 9 unless `numeric` happened to catch it, and they are
    // not on the Agency row at all, so they are read from the activity map.
    const NUMERIC: SortKey[] = ['customersBrought', 'dealsClosed', 'closedValue'];
    if (NUMERIC.includes(sortKey)) {
      const n = (a: Agency) => act(a.id)[sortKey as 'customersBrought' | 'dealsClosed' | 'closedValue'];
      return [...filtered].sort((x, y) => (n(x) - n(y)) * dir);
    }
    return [...filtered].sort((x, y) =>
      ((x[sortKey as 'code' | 'name'] ?? '')).localeCompare(y[sortKey as 'code' | 'name'] ?? '', undefined, { numeric: true, sensitivity: 'base' }) * dir);
  }, [filtered, sortKey, sortDir, activity]);

  const pg = usePagination(sorted, 'sales-agency-list');
  const firstNo = pg.pager.page * pg.pager.rowsPerPage + 1;

  // Tick agencies to plan visits / calls / texts for them, as on All Agencies (owner, 15 Dec #8).
  // "Select all" takes every agency the filters show, over all pages.
  const { user } = useAuth();
  const canAct = mayActOnAgencies(user);
  const sortedIds = useMemo(() => sorted.map((a) => a.id), [sorted]);
  const sel = useRowSelection(sortedIds);
  const selectedAgencies = useMemo(() => inListOrder(sorted, rows, sel.selected), [sorted, rows, sel.selected]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortKey(key); setSortDir('asc'); }
  };

  const StatusChip = ({ s }: { s: string }) => <Chip size="small" color={statusColor(s)} label={statusLabel(s)} />;

  const handleExportPdf = () => {
    exportAgencyListPdf(
      sorted.map((a) => ({
        code: a.code,
        name: a.name,
        status: a.status === 'inactive' ? 'Inactive' : 'Active',
        language: a.classification ?? '',
        grade: a.gradeRelationship ?? '',
        province: a.province ?? '',
        phone: a.phone ?? '',
        email: a.email ?? '',
        contact: a.ownerName ?? '',
        office: a.officeType ? (OFFICE_LABEL[a.officeType] ?? a.officeType) : '',
      })),
      'my-agencies', 'Agency List', { showSeller: false },
    );
  };

  return (
    <Box sx={{ pb: 4 }}>
      {/* header */}
      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1} mb={2}>
        <Stack direction="row" alignItems="center" gap={1}>
          <StorefrontRoundedIcon color="primary" />
          <Typography variant="h5" fontWeight={800}>Agency List</Typography>
        </Stack>
        <Stack direction="row" alignItems="center" gap={1.5}>
          <Typography variant="body2" color="text.secondary">{filtered.length} of {rows.length}</Typography>
          <PageHistoryButton />
          <ExportOnly>
          <Button size="small" variant="outlined" startIcon={<DownloadRoundedIcon />} onClick={handleExportPdf} disabled={!sorted.length}>
            Export PDF
          </Button>
          </ExportOnly>
        </Stack>
      </Stack>

      {/* search + filters */}
      <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2, mb: 2 }}>
        <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">
          <TextField
            size="small" value={q} onChange={(e) => setQ(e.target.value)}
            placeholder="Search — name / code / province / phone / email / contact"
            sx={{ flex: 1, minWidth: { xs: '100%', sm: 240 } }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> }}
          />
          {/* UX-012 — on small screens these selects move into a Filters bottom sheet */}
          <ResponsiveFilters activeCount={[status, office, grade, classification, activityFilter].filter(Boolean).length}
            onClear={() => { setStatus(''); setOffice(''); setGrade(''); setClassification(''); setActivityFilter(''); }}>
          <Stack direction="row" gap={1} flexWrap="wrap" sx={{ display: { xs: 'flex', md: 'contents' } }}>
          {/* who brings customers / who sells, and over what period */}
          <TextField select size="small" label="Activity" value={activityFilter}
            onChange={(e) => setActivityFilter(e.target.value)} sx={{ minWidth: 165 }}>
            <MenuItem value="">All</MenuItem>
            {ACTIVITY_FILTERS.map((f) => <MenuItem key={f.value} value={f.value}>{f.label}</MenuItem>)}
          </TextField>
          <TextField size="small" type="date" label="Activity from" value={actFrom}
            onChange={(e) => setActFrom(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ minWidth: 150 }} />
          <TextField size="small" type="date" label="to" value={actTo}
            onChange={(e) => setActTo(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ minWidth: 140 }} />
          </Stack>
          <Stack direction="row" gap={1} flexWrap="wrap" sx={{ display: { xs: 'flex', md: 'contents' } }}>
          {statusOpts.length > 0 && (
            <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 130 }}>
              <MenuItem value="">All</MenuItem>
              {statusOpts.map((s) => <MenuItem key={s} value={s}>{statusLabel(s)}</MenuItem>)}
            </TextField>
          )}
          <TextField select size="small" label="Office" value={office} onChange={(e) => setOffice(e.target.value)} sx={{ minWidth: 130 }}>
            <MenuItem value="">All</MenuItem>
            {OFFICE_FILTERS.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
          </TextField>
          {gradeOpts.length > 0 && (
            <TextField select size="small" label="Grade" value={grade} onChange={(e) => setGrade(e.target.value)} sx={{ minWidth: 130 }}>
              <MenuItem value="">All</MenuItem>
              {gradeOpts.map((g) => <MenuItem key={g} value={g}>{g}</MenuItem>)}
            </TextField>
          )}
          {classOpts.length > 0 && (
            <TextField select size="small" label="Language" value={classification} onChange={(e) => setClassification(e.target.value)} sx={{ minWidth: 150 }}>
              <MenuItem value="">All</MenuItem>
              {classOpts.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
            </TextField>
          )}
          </Stack>
          </ResponsiveFilters>
          {hasFilter && <Button size="small" onClick={clearFilters}>Clear</Button>}
        </Stack>
      </Paper>

      {loading ? (
        isMobile
          ? <ListSkeleton />
          : <Paper variant="outlined" sx={{ borderRadius: 2 }}><Table size="small"><TableBody><TableSkeleton cols={10} /></TableBody></Table></Paper>
      ) : err ? (
        <LoadError what="your agencies" error={err} onRetry={load} />
      ) : rows.length === 0 ? (
        <Paper variant="outlined" sx={{ borderRadius: 2 }}>
          <EmptyState icon={<StorefrontRoundedIcon />} title="No agencies assigned to you yet"
            message="Agencies your manager assigns to you will appear here." />
        </Paper>
      ) : isMobile ? (
        /* mobile: cards */
        <Stack gap={1.25}>
          {pg.pageRows.map((a, i) => (
            <Paper key={a.id} variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1}>
                <RowNoText n={firstNo + i} />
                {canAct && <Checkbox size="small" sx={{ p: 0.25 }} checked={sel.has(a.id)} onChange={() => sel.toggle(a.id)} inputProps={{ 'aria-label': `Select ${a.name}` }} />}
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Typography fontWeight={700} noWrap sx={{ cursor: 'pointer', color: 'primary.main' }} onClick={() => setEditFor(a)}>{a.name}</Typography>
                  <Typography variant="caption" color="text.secondary">{a.code}{a.province ? ` · ${a.province}` : ''}</Typography>
                </Box>
                <Stack direction="row" gap={0.5} alignItems="center">
                  <StatusChip s={a.status} />
                  <AgencyQuickActions agency={{ id: a.id, name: a.name, phone: a.phone }} onDone={load} />
                  <Tooltip title={`Open ${a.name}`}>
                    <IconButton size="small" aria-label={`Open ${a.name}`}
                      onClick={() => navigate(`/agencies/${a.id}`)}>
                      <OpenInNewRoundedIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </Stack>
              </Stack>
              <Stack direction="row" gap={1} flexWrap="wrap" mt={0.75}>
                {a.officeType && <Chip size="small" color={officeChipColor(a.officeType)} label={OFFICE_LABEL[a.officeType] ?? a.officeType} />}
                {a.gradeRelationship && <Chip size="small" variant="outlined" label={`Grade ${a.gradeRelationship}`} />}
                {a.classification && <Chip size="small" variant="outlined" label={a.classification} />}
                {a.phone && <Chip size="small" variant="outlined" label={`📞 ${a.phone}`} />}
                {act(a.id).customersBrought > 0 && <Chip size="small" color="primary" label={`${act(a.id).customersBrought} customers`} />}
                {act(a.id).dealsClosed > 0 && <Chip size="small" color="success" label={`${act(a.id).dealsClosed} deals · ${formatMoneyShort(act(a.id).closedValue)}`} />}
              </Stack>
            </Paper>
          ))}
          {filtered.length === 0 && (
            <Paper variant="outlined" sx={{ borderRadius: 2 }}>
              <EmptyState title="No matching agencies" message="Try other search words or clear the filters.">
                <Button size="small" onClick={clearFilters}>Clear filters</Button>
              </EmptyState>
            </Paper>
          )}
          <TablePager {...pg.pager} />
        </Stack>
      ) : (
        /* desktop: table */
        <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2, overflowX: 'auto' }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <RowNoHead />
                {canAct && (
                  <TableCell padding="checkbox">
                    <Checkbox size="small" checked={sel.allSelected} indeterminate={sel.someSelected} onChange={sel.toggleAll}
                      inputProps={{ 'aria-label': 'Select every agency shown' }} />
                  </TableCell>
                )}
                <TableCell sortDirection={sortKey === 'code' ? sortDir : false}>
                  <TableSortLabel active={sortKey === 'code'} direction={sortKey === 'code' ? sortDir : 'asc'} onClick={() => toggleSort('code')}>Code</TableSortLabel>
                </TableCell>
                <TableCell sortDirection={sortKey === 'name' ? sortDir : false}>
                  <TableSortLabel active={sortKey === 'name'} direction={sortKey === 'name' ? sortDir : 'asc'} onClick={() => toggleSort('name')}>Name</TableSortLabel>
                </TableCell>
                <TableCell>Status</TableCell>
                <TableCell>Language</TableCell>
                <TableCell>Grade</TableCell>
                <TableCell>Province</TableCell>
                <TableCell>Phone</TableCell>
                <TableCell>Email</TableCell>
                <TableCell>Contact Person</TableCell>
                <TableCell>Office</TableCell>
                {/* the two questions this list is actually opened with */}
                <TableCell align="center" sortDirection={sortKey === 'customersBrought' ? sortDir : false}>
                  <TableSortLabel active={sortKey === 'customersBrought'} direction={sortKey === 'customersBrought' ? sortDir : 'desc'}
                    onClick={() => toggleSort('customersBrought')}>Customers</TableSortLabel>
                </TableCell>
                <TableCell align="center" sortDirection={sortKey === 'dealsClosed' ? sortDir : false}>
                  <TableSortLabel active={sortKey === 'dealsClosed'} direction={sortKey === 'dealsClosed' ? sortDir : 'desc'}
                    onClick={() => toggleSort('dealsClosed')}>Deals</TableSortLabel>
                </TableCell>
                <TableCell align="right" sortDirection={sortKey === 'closedValue' ? sortDir : false}>
                  <TableSortLabel active={sortKey === 'closedValue'} direction={sortKey === 'closedValue' ? sortDir : 'desc'}
                    onClick={() => toggleSort('closedValue')}>Sold</TableSortLabel>
                </TableCell>
                <TableCell align="right" sx={{ width: '1px', whiteSpace: 'nowrap' }} />
              </TableRow>
            </TableHead>
            <TableBody>
              {pg.pageRows.map((a, i) => (
                <TableRow key={a.id} hover selected={sel.has(a.id)}>
                  <RowNoCell n={firstNo + i} />
                  {canAct && (
                    <TableCell padding="checkbox">
                      <Checkbox size="small" checked={sel.has(a.id)} onChange={() => sel.toggle(a.id)} inputProps={{ 'aria-label': `Select ${a.name}` }} />
                    </TableCell>
                  )}
                  <TableCell>{a.code}</TableCell>
                  <TableCell>
                    <Typography variant="body2" fontWeight={700} noWrap sx={{ cursor: 'pointer', color: 'primary.main' }} onClick={() => setEditFor(a)}>{a.name}</Typography>
                  </TableCell>
                  <TableCell><StatusChip s={a.status} /></TableCell>
                  <TableCell>{a.classification ?? '—'}</TableCell>
                  <TableCell>{a.gradeRelationship ?? '—'}</TableCell>
                  <TableCell>{a.province ?? '—'}</TableCell>
                  <TableCell>{a.phone ?? '—'}</TableCell>
                  <TableCell>{a.email ?? '—'}</TableCell>
                  <TableCell>{a.ownerName ?? '—'}</TableCell>
                  <TableCell>
                    {a.officeType
                      ? <Chip size="small" color={officeChipColor(a.officeType)} label={OFFICE_LABEL[a.officeType] ?? a.officeType} />
                      : '—'}
                  </TableCell>
                  {/* A dash, not a 0: an agency with no activity row did nothing in the period, and
                      a zero reads as a measured result rather than an absence. */}
                  <TableCell align="center">
                    {act(a.id).customersBrought > 0
                      ? <Chip size="small" color="primary" label={act(a.id).customersBrought} />
                      : '—'}
                  </TableCell>
                  <TableCell align="center">
                    {act(a.id).dealsClosed > 0
                      ? <Chip size="small" color="success" label={act(a.id).dealsClosed} />
                      : '—'}
                  </TableCell>
                  <TableCell align="right">
                    {act(a.id).closedValue > 0 ? formatMoneyShort(act(a.id).closedValue) : '—'}
                  </TableCell>
                  {/*
                    Added rather than put on the name: the name opens the edit dialog, which is
                    this page's working tool, and taking that away to make room for a link would
                    cost more than it gives.
                  */}
                  <TableCell align="right">
                    <Stack direction="row" spacing={0.25} justifyContent="flex-end">
                      {/* task / visit / call on this agency (owner, 2026-12-05) */}
                      <AgencyQuickActions agency={{ id: a.id, name: a.name, phone: a.phone }} onDone={load} />
                      <Tooltip title={`Open ${a.name}`}>
                        <IconButton size="small" aria-label={`Open ${a.name}`}
                          onClick={() => navigate(`/agencies/${a.id}`)}>
                          <OpenInNewRoundedIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    </Stack>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {filtered.length === 0 && (
            <EmptyState title="No matching agencies" message="Try other search words or clear the filters.">
              <Button size="small" onClick={clearFilters}>Clear filters</Button>
            </EmptyState>
          )}
          <TablePager {...pg.pager} />
        </TableContainer>
      )}

      {/* the ticked agencies: Create Visit Plans; Assign seller for managers (AgencyBulkActions) */}
      {canAct && <AgencyBulkActions selected={selectedAgencies} onClear={sel.clear} onRemove={sel.toggle} onDone={load} />}

      {/* edit — reuse the existing AddAgencyDialog (no new edit form, no new backend detail API) */}
      <AddAgencyDialog open={!!editFor} editFor={editFor} onClose={() => setEditFor(null)} onSaved={() => { setEditFor(null); load(); }} />
    </Box>
  );
}
