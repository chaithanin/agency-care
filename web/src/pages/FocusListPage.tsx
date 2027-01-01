import { useEffect, useMemo, useState } from 'react';
import {
  Box, Button, Paper, Stack, Typography, Table, TableHead, TableRow, TableCell, TableBody,
  Checkbox, Chip, IconButton, MenuItem, TextField, Tooltip, useMediaQuery,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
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
import { usePageState } from '../hooks/usePageState';
import { RowNoCell, RowNoHead, RowNoText } from '../components/RowNo';
import TablePager from '../components/TablePager';
import StaffName, { StaffNames } from '../components/StaffName';
import ResponsiveFilters from '../components/ResponsiveFilters';
import { exportCsv } from '../utils/csvExport';
import AgencyBulkActions from '../components/agency/AgencyBulkActions';
import { inListOrder, mayActOnAgencies } from '../utils/agencyBulk';
import { useRowSelection } from '../hooks/useRowSelection';
import { useAuth } from '../auth/AuthContext';
import { ExportOnly } from '../auth/exportAccess';

interface FocusRow {
  id: string; code: string; name: string; zone?: string; tier: string; grade?: string; nationality?: string | null;
  isFocus: boolean; phone?: string; sellers: string[]; lastContact?: string | null; daysSince: number | null; overdue: boolean;
}

export default function FocusListPage() {
  const [cardFor, setCardFor] = useState<string | null>(null);
  const isMobile = useMediaQuery('(max-width:600px)');
  const [rows, setRows] = useState<FocusRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Search and export (owner, 2026-10-02): this was the only agency list with neither.
  const [q, setQ] = usePageState('focus.q', '');
  const [grade, setGrade] = usePageState('focus.grade', '');
  const [nationality, setNationality] = usePageState('focus.nationality', '');
  const [seller, setSeller] = usePageState('focus.seller', '');
  const [onlyOverdue, setOnlyOverdue] = usePageState('focus.overdue', false);

  const sellerOptions = useMemo(
    () => [...new Set(rows.flatMap((r) => r.sellers))].sort((a, b) => a.localeCompare(b)),
    [rows],
  );
  const grades = useMemo(
    () => [...new Set(rows.map((r) => r.grade).filter(Boolean) as string[])].sort(),
    [rows],
  );
  // Only the nationalities these agencies actually have (owner, 2026-10-02). Management asked to
  // search this list by seller, agency, nationality or grade; the other three were already here.
  const nationalities = useMemo(
    () => [...new Set(rows.map((r) => (r.nationality ?? '').trim()).filter(Boolean))].sort(),
    [rows],
  );

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (grade && r.grade !== grade) return false;
      if (nationality && (r.nationality ?? '').trim() !== nationality) return false;
      if (seller && !r.sellers.includes(seller)) return false;
      if (onlyOverdue && !r.overdue) return false;
      if (!needle) return true;
      return [r.name, r.code, r.phone, r.zone, r.grade, r.nationality, ...r.sellers]
        .some((v) => (v ?? '').toLowerCase().includes(needle));
    });
  }, [rows, q, grade, nationality, seller, onlyOverdue]);

  const activeFilters = [q.trim(), grade, nationality, seller, onlyOverdue ? 'overdue' : ''].filter(Boolean).length;
  const clearFilters = () => { setQ(''); setGrade(''); setNationality(''); setSeller(''); setOnlyOverdue(false); };

  /** Exports what is on screen — every filtered row, not only the page shown. */
  const exportRows = () => exportCsv(
    ['Agency', 'Code', 'Phone', 'Grade', 'Nationality', 'Zone', 'Focus', 'Assigned To', 'Last Contact', 'Days Since', 'Overdue'],
    filtered.map((r) => [
      r.name, r.code, r.phone ?? '', r.grade ?? '', r.nationality ?? '', r.zone ?? '', r.isFocus ? 'Yes' : 'No',
      r.sellers.join(' / '), r.lastContact ? formatDate(r.lastContact) : 'Never',
      r.daysSince == null ? '' : r.daysSince, r.overdue ? 'Yes' : 'No',
    ]),
    'focus-agencies.csv',
  );

  const pg = usePagination(filtered, 'focus-list');
  const firstNo = pg.pager.page * pg.pager.rowsPerPage + 1;

  // Tick agencies to plan visits / calls / texts for them, as on All Agencies (owner, 15 Dec #8).
  const { user } = useAuth();
  const canAct = mayActOnAgencies(user);
  const filteredIds = useMemo(() => filtered.map((r) => r.id), [filtered]);
  const sel = useRowSelection(filteredIds);
  const selectedAgencies = useMemo(() => inListOrder(filtered, rows, sel.selected), [filtered, rows, sel.selected]);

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

      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap mb={2}>
        <ResponsiveFilters activeCount={activeFilters} onClear={clearFilters}>
          <TextField
            size="small" label="Search" placeholder="Agency, code, phone, zone or seller"
            value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 240 }}
          />
          <TextField size="small" select label="Grade" value={grade} onChange={(e) => setGrade(e.target.value)} sx={{ minWidth: 120 }}>
            <MenuItem value="">All</MenuItem>
            {grades.map((g) => <MenuItem key={g} value={g}>{g}</MenuItem>)}
          </TextField>
          <TextField size="small" select label="Nationality" value={nationality} onChange={(e) => setNationality(e.target.value)} sx={{ minWidth: 150 }}>
            <MenuItem value="">All</MenuItem>
            {nationalities.map((n) => <MenuItem key={n} value={n}>{n}</MenuItem>)}
          </TextField>
          <TextField size="small" select label="Assigned to" value={seller} onChange={(e) => setSeller(e.target.value)} sx={{ minWidth: 160 }}>
            <MenuItem value="">Everyone</MenuItem>
            {sellerOptions.map((n) => <MenuItem key={n} value={n}>{n}</MenuItem>)}
          </TextField>
          <TextField size="small" select label="Contact" value={onlyOverdue ? 'overdue' : ''} onChange={(e) => setOnlyOverdue(e.target.value === 'overdue')} sx={{ minWidth: 150 }}>
            <MenuItem value="">All</MenuItem>
            <MenuItem value="overdue">Overdue only</MenuItem>
          </TextField>
        </ResponsiveFilters>
        <Box sx={{ flex: 1 }} />
        <Typography variant="caption" color="text.secondary">
          {filtered.length === rows.length ? `${rows.length} agencies` : `${filtered.length} of ${rows.length}`}
        </Typography>
        <ExportOnly>
        <Button size="small" variant="outlined" startIcon={<DownloadIcon />} onClick={exportRows} disabled={!filtered.length}>
          Export CSV
        </Button>
        </ExportOnly>
      </Stack>

      <Paper sx={{ overflowX: 'auto' }}>
        {loading ? (isMobile ? <ListSkeleton /> : <Table size="small"><TableBody><TableSkeleton cols={8} /></TableBody></Table>)
          : error ? <Box sx={{ px: 2 }}><LoadError what="focus agencies" error={error} onRetry={load} /></Box>
          : rows.length === 0 ? <EmptyState title="No target agencies yet" message="Star agencies on the Agency page to add them here, or assign them grade A." />
          : filtered.length === 0 ? <EmptyState title="No agencies match these filters" message="Try a different search, or clear the filters." />
          : isMobile ? (
            <Stack spacing={1} sx={{ p: 1 }}>
              {pg.pageRows.map((r, i) => (
                <Paper key={r.id} variant="outlined" sx={{ p: 1.5, bgcolor: r.overdue ? 'action.hover' : 'transparent' }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
                      <RowNoText n={firstNo + i} />
                      {canAct && <Checkbox size="small" sx={{ p: 0.25 }} checked={sel.has(r.id)} onChange={() => sel.toggle(r.id)} inputProps={{ 'aria-label': `Select ${r.name}` }} />}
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
                    <Typography variant="caption"><b>Assigned To:</b>{' '}
                      {r.sellers.length ? r.sellers.map((n, i) => <span key={`${n}-${i}`}>{i ? ', ' : ''}<StaffName inline variant="caption" size={16} name={n} /></span>) : '—'}
                    </Typography>
                    <Typography variant="caption"><b>Last Contact:</b> {formatDate(r.lastContact)}</Typography>
                  </Stack>
                </Paper>
              ))}
            </Stack>
          ) : (
            <Table size="small">
              <TableHead><TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                <RowNoHead />
                {canAct && (
                  <TableCell padding="checkbox">
                    <Checkbox size="small" checked={sel.allSelected} indeterminate={sel.someSelected} onChange={sel.toggleAll}
                      inputProps={{ 'aria-label': 'Select every agency shown' }} />
                  </TableCell>
                )}
                <TableCell align="center">Focus</TableCell><TableCell>Agency</TableCell><TableCell>Grade</TableCell>
                <TableCell>Zone</TableCell><TableCell>Assigned To</TableCell><TableCell>Last Contact</TableCell><TableCell align="center">Overdue (days)</TableCell>
              </TableRow></TableHead>
              <TableBody>
                {pg.pageRows.map((r, i) => (
                  <TableRow key={r.id} hover selected={sel.has(r.id)} sx={{ bgcolor: r.overdue ? 'action.hover' : 'transparent' }}>
                    <RowNoCell n={firstNo + i} />
                    {canAct && (
                      <TableCell padding="checkbox">
                        <Checkbox size="small" checked={sel.has(r.id)} onChange={() => sel.toggle(r.id)} inputProps={{ 'aria-label': `Select ${r.name}` }} />
                      </TableCell>
                    )}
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
                    <TableCell><StaffNames people={r.sellers.map((name) => ({ name }))} variant="caption" size={20} /></TableCell>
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

      {/* the ticked agencies: Create Visit Plans; Assign seller for managers (AgencyBulkActions) */}
      {canAct && <AgencyBulkActions selected={selectedAgencies} onClear={sel.clear} onRemove={sel.toggle} onDone={load} />}

      <AgencyCard agencyId={cardFor} onClose={() => setCardFor(null)} onSaved={load} />
    </Box>
  );
}
