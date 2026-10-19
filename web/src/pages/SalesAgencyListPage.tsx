import { useEffect, useMemo, useState } from 'react';
import {
  Box, Paper, Typography, Stack, Chip, TextField, MenuItem, InputAdornment,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TableSortLabel,
  Button, IconButton, Tooltip, useMediaQuery, useTheme,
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
import { statusColor, statusLabel } from '../utils/status';
import { exportAgencyListPdf } from '../utils/exportAgencyPdf';
import AddAgencyDialog from '../components/AddAgencyDialog';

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

type SortKey = 'code' | 'name';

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

  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [office, setOffice] = useState('');
  const [grade, setGrade] = useState('');
  const [classification, setClassification] = useState('');

  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const [editFor, setEditFor] = useState<Agency | null>(null);

  const load = () => {
    setLoading(true); setErr('');
    api.get<Agency[]>('/agencies')
      .then((r) => setRows(Array.isArray(r.data) ? r.data : []))
      .catch((e) => setErr(errMsg(e)))
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, []);

  // Filter dropdown options — derived from the salesperson's own (already-scoped) agencies.
  const statusOpts = useMemo(() => [...new Set(rows.map((r) => r.status).filter(Boolean))].sort() as string[], [rows]);
  const gradeOpts = useMemo(() => [...new Set(rows.map((r) => r.gradeRelationship).filter(Boolean))].sort() as string[], [rows]);
  const classOpts = useMemo(() => [...new Set(rows.map((r) => r.classification).filter(Boolean))].sort() as string[], [rows]);

  const hasFilter = !!(q || status || office || grade || classification);
  const clearFilters = () => { setQ(''); setStatus(''); setOffice(''); setGrade(''); setClassification(''); };

  const filtered = useMemo(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((a) => {
      if (status && a.status !== status) return false;
      if (office) { if (office === '__none__') { if (a.officeType) return false; } else if (a.officeType !== office) return false; }
      if (grade && a.gradeRelationship !== grade) return false;
      if (classification && a.classification !== classification) return false;
      if (terms.length) {
        const hay = [
          a.name, a.code, a.zone, a.province, a.address, a.phone, a.email,
          a.ownerName, a.managerName, a.gradeRelationship, a.gradeQuality, a.classification, a.tags,
        ].filter(Boolean).join(' ').toLowerCase();
        if (!terms.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
  }, [rows, q, status, office, grade, classification]);

  const sorted = useMemo(() => {
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((x, y) =>
      (x[sortKey] ?? '').localeCompare(y[sortKey] ?? '', undefined, { numeric: true, sensitivity: 'base' }) * dir);
  }, [filtered, sortKey, sortDir]);

  const pg = usePagination(sorted, 'sales-agency-list');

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
          <Button size="small" variant="outlined" startIcon={<DownloadRoundedIcon />} onClick={handleExportPdf} disabled={!sorted.length}>
            Export PDF
          </Button>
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
          <ResponsiveFilters activeCount={[status, office, grade, classification].filter(Boolean).length}
            onClear={() => { setStatus(''); setOffice(''); setGrade(''); setClassification(''); }}>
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
          {pg.pageRows.map((a) => (
            <Paper key={a.id} variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1}>
                <Box sx={{ minWidth: 0 }}>
                  <Typography fontWeight={700} noWrap sx={{ cursor: 'pointer', color: 'primary.main' }} onClick={() => setEditFor(a)}>{a.name}</Typography>
                  <Typography variant="caption" color="text.secondary">{a.code}{a.province ? ` · ${a.province}` : ''}</Typography>
                </Box>
                <Stack direction="row" gap={0.5} alignItems="center">
                  <StatusChip s={a.status} />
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
                <TableCell align="right" sx={{ width: 1, whiteSpace: 'nowrap' }} />
              </TableRow>
            </TableHead>
            <TableBody>
              {pg.pageRows.map((a) => (
                <TableRow key={a.id} hover>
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
                  {/*
                    Added rather than put on the name: the name opens the edit dialog, which is
                    this page's working tool, and taking that away to make room for a link would
                    cost more than it gives.
                  */}
                  <TableCell align="right">
                    <Tooltip title={`Open ${a.name}`}>
                      <IconButton size="small" aria-label={`Open ${a.name}`}
                        onClick={() => navigate(`/agencies/${a.id}`)}>
                        <OpenInNewRoundedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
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

      {/* edit — reuse the existing AddAgencyDialog (no new edit form, no new backend detail API) */}
      <AddAgencyDialog open={!!editFor} editFor={editFor} onClose={() => setEditFor(null)} onSaved={() => { setEditFor(null); load(); }} />
    </Box>
  );
}
