import { useEffect, useState } from 'react';
import { useRegisterExport } from '../context/ExportContext';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import TablePager from '../components/TablePager';
import { useNavigate } from 'react-router-dom';
import {
  Box, Typography, Paper, Button, Chip, Table, TableHead, TableRow, TableCell, TableBody,
  Tabs, Tab, TextField, Select, MenuItem, FormControl, InputLabel, Grid, Card, CardContent,
  IconButton, Tooltip,
} from '@mui/material';
import { Add, Search, Description, Assignment, Assessment, Refresh, Hub } from '@mui/icons-material';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ExportPdfButton } from '../components/ExportPdfButton';
import { statusColor, type ChipColor } from '../utils/status';
import { formatDate } from '../utils/format';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';
import StaffName from '../components/StaffName';

const DOC_TYPES = [
  { key: 'all', label: 'All', icon: null },
  { key: 'sva', label: 'Visit Assignment', icon: <Assignment /> },
  { key: 'svr', label: 'Visit Summary Report', icon: <Description /> },
  { key: 'mpa', label: 'Monthly Performance', icon: <Assessment /> },
];

// 'pending_review' and 'signing' are not in utils/status.ts yet: review is moving along (like
// under_review), a document waiting for signatures needs someone's attention (like pending).
const docStatusColor = (s: string): ChipColor =>
  s === 'pending_review' ? 'info' : s === 'signing' ? 'warning' : statusColor(s);
const STATUS_LABELS: Record<string, string> = {
  draft: 'Draft', pending_review: 'Pending Closer', pending_approval: 'Pending Approval',
  approved: 'Approved', signing: 'Pending Signature', completed: 'Completed', cancelled: 'Cancelled',
};

const MONTH_TH = ['','Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

interface DocItem {
  id: string; docType: string; docNumber?: string;
  month: number; year: number; version: number; status: string;
  employee: { id: string; name: string; code: string };
  createdBy: { id: string; name: string };
  signatures: { signerType: string }[];
  createdAt: string;
}

interface Dashboard {
  total: number; pendingSignature: number; signing: number; completed: number; cancelled: number;
  byType: { docType: string; _count: { _all: number } }[];
  byStatus: { status: string; _count: { _all: number } }[];
}

export default function DocsPage() {
  const navigate = useNavigate();
  useAuth();

  const [tab, setTab] = usePageState('docs.tab', 0);
  const [items, setItems] = useState<DocItem[]>([]);
  const [total, setTotal] = useState(0);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = usePageState('docs.q', '', { url: 'q' });
  const [filterStatus, setFilterStatus] = usePageState('docs.status', '', { url: 'status' });
  const [filterYear, setFilterYear] = usePageState('docs.year', () => new Date().getFullYear().toString(), { url: 'year' });

  const docType = DOC_TYPES[tab].key;

  useEffect(() => { fetchDashboard(); fetchList(); }, [tab, filterStatus, filterYear]);

  const fetchDashboard = async () => {
    try {
      const res = await api.get<Dashboard>(`/docs/dashboard?${docType !== 'all' ? `type=${docType}&` : ''}year=${filterYear}`);
      setDashboard(res.data);
    } catch { /* ignore */ }
  };

  const fetchList = async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ limit: '100', year: filterYear });
      if (docType !== 'all') params.set('type', docType);
      if (filterStatus) params.set('status', filterStatus);
      if (search) params.set('search', search);
      const res = await api.get<{ total: number; items: DocItem[] }>(`/docs?${params}`);
      setItems(res.data.items);
      setTotal(res.data.total);
    } catch (e) { setError(errMsg(e)); }
    finally { setLoading(false); }
  };
  const hasFilters = !!(search || filterStatus || tab !== 0);

  const kpiCards = dashboard ? [
    { label: 'Total Documents', value: dashboard.total, color: '#4F46E5' },
    { label: 'Pending Signature', value: dashboard.signing, color: '#7C3AED' },
    { label: 'Completed', value: dashboard.completed, color: '#16A34A' },
    { label: 'Cancelled', value: dashboard.cancelled, color: '#DC2626' },
  ] : [];


  const pg = usePagination(items, 'docs');

  // export the full document list (the button used to copy only the rows on screen)
  useRegisterExport({
    title: `Documents ${filterYear}`,
    columns: ['Doc No.', 'Type', 'Month', 'Employee', 'Employee code', 'Version', 'Status', 'Created'],
    rows: items.map((d) => [
      d.docNumber ?? d.id.slice(0, 8), d.docType.toUpperCase(), `${MONTH_TH[d.month]} ${d.year}`,
      d.employee?.name ?? '', d.employee?.code ?? '', `V${d.version}`,
      STATUS_LABELS[d.status] ?? d.status, formatDate(d.createdAt),
    ]),
  }, [items, filterYear]);

  return (
    <Box p={3}>
      <Box display="flex" justifyContent="space-between" alignItems="center" mb={2}>
        <Box>
          {/*
            Renamed from "Document Center" under a menu item called "Documents" (FR24, 2026-10-12).
            Nothing here is a document library: these are the three signed staff forms - Site Visit
            Assignment, Site Visit Completion Report, Monthly Performance Acknowledgement. People
            arriving from a menu item called Documents expected files, found an empty form builder,
            and reported the page as broken. The subtitle now says what the page is and where files
            actually live, because the name alone cannot carry that.
          */}
          <Typography variant="h5" fontWeight={700}>Signed Forms</Typography>
          <Typography variant="body2" color="text.secondary">
            Site visit assignments, completion reports and monthly performance — {total} on file
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Looking for an agency's or an employee's files? They are on that record's own Documents tab.
          </Typography>
        </Box>
        <Box display="flex" gap={1}>
          <Button variant="outlined" size="small" color="secondary" onClick={() => navigate('/blueprint')} startIcon={<Hub />}>Company Blueprint</Button>
          <Button variant="outlined" size="small" onClick={() => navigate('/docs/new?type=sva')} startIcon={<Add />}>Visit Assignment</Button>
          <Button variant="outlined" size="small" onClick={() => navigate('/docs/new?type=svr')} startIcon={<Add />}>Visit Report</Button>
          <Button variant="contained" size="small" onClick={() => navigate('/docs/new?type=mpa')} startIcon={<Add />}>Monthly Performance</Button>
        </Box>
      </Box>

      {/* KPI Cards */}
      {dashboard && (
        <Grid container spacing={2} mb={2}>
          {kpiCards.map((k) => (
            <Grid item xs={6} sm={3} key={k.label}>
              <Card variant="outlined" sx={{ borderTop: `3px solid ${k.color}` }}>
                <CardContent sx={{ py: 1.5, px: 2, '&:last-child': { pb: 1.5 } }}>
                  <Typography variant="caption" color="text.secondary">{k.label}</Typography>
                  <Typography variant="h5" fontWeight={700} sx={{ color: k.color }}>{k.value}</Typography>
                </CardContent>
              </Card>
            </Grid>
          ))}
        </Grid>
      )}

      {/* Tabs */}
      <Paper sx={{ mb: 2 }}>
        <Tabs value={tab} onChange={(_, v) => { setTab(v); }} sx={{ borderBottom: '1px solid #E2E8F0', px: 2 }}>
          {DOC_TYPES.map((t) => <Tab key={t.key} label={t.label} />)}
        </Tabs>

        {/* Filters */}
        <Box display="flex" flexWrap="wrap" gap={1.5} p={2} alignItems="center">
          <TextField size="small" placeholder="Search..." value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && fetchList()}
            InputProps={{ startAdornment: <Search sx={{ mr: 0.5, fontSize: 18, color: 'text.secondary' }} /> }}
            sx={{ minWidth: 200 }} />
          <FormControl size="small" sx={{ minWidth: 160 }}>
            <InputLabel>Status</InputLabel>
            <Select value={filterStatus} label="Status" onChange={(e) => setFilterStatus(e.target.value)}>
              <MenuItem value="">All</MenuItem>
              {Object.entries(STATUS_LABELS).map(([k, v]) => (
                <MenuItem key={k} value={k}><Chip label={v} size="small" color={docStatusColor(k)} /></MenuItem>
              ))}
            </Select>
          </FormControl>
          <TextField size="small" label="Year" type="number" value={filterYear}
            onChange={(e) => setFilterYear(e.target.value)} sx={{ width: 100 }} />
          <Button size="small" variant="contained" aria-label="Search documents" onClick={fetchList}><Search /></Button>
          <ExportPdfButton tableId="docs-table" filename="signed-forms" title="Signed Forms" size="small" />
          <Tooltip title="Refresh"><IconButton size="small" aria-label="Refresh" onClick={() => { fetchList(); fetchDashboard(); }}><Refresh /></IconButton></Tooltip>
        </Box>
      </Paper>

      {/* Table */}
      <Paper sx={{ overflowX: 'auto' }}>
        {error ? (
          <Box px={2} py={0.5}><LoadError what="documents" error={error} onRetry={fetchList} /></Box>
        ) : (
          <>
          <Table id="docs-table" size="small">
            <TableHead>
              <TableRow sx={{ bgcolor: 'action.hover' }}>
                {['Doc No.', 'Type', 'Month', 'Employee', 'Version', 'Status', 'Signatures', 'Created'].map((h) => (
                  <TableCell key={h} sx={{ fontWeight: 700 }}>{h}</TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {loading ? (
                <TableSkeleton cols={8} />
              ) : items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} sx={{ p: 0 }}>
                    {hasFilters
                      ? <EmptyState title="No matching documents" message="Try another tab, or clear the search and status filter." />
                      : <EmptyState title={`No documents for ${filterYear} yet`} message="Create a Visit Assignment, Visit Report or Monthly Performance document with the buttons above." />}
                  </TableCell>
                </TableRow>
              ) : pg.pageRows.map((doc) => {
                const signedTypes = new Set(doc.signatures.map(s => s.signerType));
                return (
                  <TableRow key={doc.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/docs/${doc.id}`)}>
                    <TableCell><Typography variant="body2" fontWeight={700} color="primary">{doc.docNumber ?? doc.id.slice(0, 8)}</Typography></TableCell>
                    <TableCell><Chip label={doc.docType.toUpperCase()} size="small" variant="outlined" /></TableCell>
                    <TableCell><Typography variant="body2">{MONTH_TH[doc.month]} {doc.year}</Typography></TableCell>
                    <TableCell><StaffName name={doc.employee?.name} employeeId={doc.employee?.id} sub={doc.employee?.code} /></TableCell>
                    <TableCell><Chip label={`V${doc.version}`} size="small" /></TableCell>
                    <TableCell><Chip label={STATUS_LABELS[doc.status] ?? doc.status} size="small" color={docStatusColor(doc.status)} sx={{ fontWeight: 600 }} /></TableCell>
                    <TableCell>
                      <Box display="flex" gap={0.5}>
                        {['employee','supervisor','manager'].map((t) => (
                          signedTypes.has(t) ? <Chip key={t} label={t[0].toUpperCase()} title={`Signed by ${t}`} aria-label={`Signed by ${t}`} size="small" color="success" sx={{ fontSize: 10, height: 18 }} /> : null
                        ))}
                        {!signedTypes.size && <Typography variant="caption" color="text.secondary">—</Typography>}
                      </Box>
                    </TableCell>
                    <TableCell><Typography variant="caption" color="text.secondary">{formatDate(doc.createdAt)}</Typography></TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <TablePager {...pg.pager} />
          </>
        )}
      </Paper>
    </Box>
  );
}
