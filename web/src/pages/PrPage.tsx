import { useEffect, useMemo, useState } from 'react';
import { useRegisterExport } from '../context/ExportContext';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import TablePager from '../components/TablePager';
import { useNavigate } from 'react-router-dom';
import {
  Box, Typography, Paper, Button, Chip, Table, TableHead, TableRow, TableCell,
  TableBody, TextField, Select, MenuItem, FormControl, InputLabel, IconButton,
  Tooltip, Grid, Card, CardContent, Dialog, DialogTitle, DialogContent, DialogActions,
  CircularProgress,
} from '@mui/material';
import {
  Add, Search, Download, Refresh, Assignment, CheckCircle,
  Warning, AccessTime, TrendingDown, AttachFile,
} from '@mui/icons-material';
import { useT } from '../i18n';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ExportPdfButton } from '../components/ExportPdfButton';
import { ddmmyy } from '../utils/exportName';
import { statusColor, statusLabel, type ChipColor } from '../utils/status';
import { formatDate, formatMoney } from '../utils/format';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';
import StaffName from '../components/StaffName';
import PrAttachmentList, { type PrAttachment } from '../components/PrAttachmentList';
import { toast } from '../components/toast';
import { ADMIN_OR_CLOSER_ROLES, can } from '../auth/roleAccess';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';
import { ExportOnly } from '../auth/exportAccess';

interface PrSummary {
  id: string;
  prNumber: string;
  title: string;
  department: string;
  prType: string;
  priority: string;
  status: string;
  budgetTotal: number | null;
  dueDate: string | null;
  createdAt: string;
  createdBy: { id: string; name: string };
  responsible: { id: string; name: string; code: string } | null;
  approver: { id: string; name: string } | null;
  _count: { items: number; comments: number; attachments: number };
  // owner, 2026-11-18 - the columns between PR Number and Title
  description: string | null;
  agencyId: string | null;
  agencyName: string | null;
  quantity: number;
  itemCodes: string[];
}

/** The CSV rows from `/pr/export` - same list columns, names resolved by the server. */
interface PrExportRow extends Omit<PrSummary, 'createdBy' | 'responsible' | 'approver' | '_count'> {
  createdBy: { name: string };
  responsible: { name: string } | null;
  _count: { items: number; attachments: number };
}

/**
 * The list columns the owner asked for, as plain text - one place, so the table, the CSV and the
 * PDF export say the same thing. A removed agency shows its id, not a blank (as on Expenses).
 */
const prAgencyText = (pr: { agencyId: string | null; agencyName: string | null }) => pr.agencyName ?? pr.agencyId ?? '—';
const prQtyText = (pr: { quantity: number; _count: { items: number } }) =>
  pr._count.items ? `${pr.quantity} (${pr._count.items} ${pr._count.items === 1 ? 'item' : 'items'})` : '—';
const prCodesText = (codes: string[]) => (codes.length ? codes.join(', ') : '—');
const firstCode = (codes: string[]) => `${codes[0]}${codes.length > 1 ? ` +${codes.length - 1}` : ''}`;

/** A PR's files, opened from the Files column. Fetched on click - the list carries only the count. */
function PrFilesDialog({ pr, onClose }: { pr: PrSummary | null; onClose: () => void }) {
  const [files, setFiles] = useState<PrAttachment[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!pr) return;
    setFiles(null); setError('');
    // the same read the detail page makes, so the same who-may-see rule applies
    api.get<{ attachments: PrAttachment[] }>(`/pr/${pr.id}`)
      .then((r) => setFiles(r.data.attachments ?? []))
      .catch((e) => setError(errMsg(e)));
  }, [pr?.id]);
  return (
    <Dialog open={!!pr} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Files &middot; {pr?.prNumber}</DialogTitle>
      <DialogContent>
        {error ? <LoadError what="files" error={error} />
          : files === null ? <Box py={2} textAlign="center"><CircularProgress size={24} /></Box>
          : <PrAttachmentList attachments={files} emptyText="No files on this request" />}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

interface Dashboard {
  total: number;
  open: number;
  overdue: number;
  completedToday: number;
  avgClosingDays: number;
  byStatus: { status: string; count: number }[];
  byPriority: { priority: string; count: number }[];
  byDepartment: { department: string; count: number }[];
  byResponsible: { name: string; count: number }[];
}

// 'waiting_approval' is not in utils/status.ts yet — it means the same as pending_approval.
const prStatusColor = (s: string): ChipColor => (s === 'waiting_approval' ? 'warning' : statusColor(s));

function StatusChip({ status, t }: { status: string; t: (k: string) => string }) {
  const keyMap: Record<string, string> = {
    draft: 'prt.statusDraft', submitted: 'prt.statusSubmitted', waiting_approval: 'prt.statusWaiting',
    approved: 'prt.statusApproved', purchasing: 'prt.statusPurchasing', ordered: 'prt.statusOrdered',
    received: 'prt.statusReceived', completed: 'prt.statusCompleted', cancelled: 'prt.statusCancelled',
  };
  return <Chip label={keyMap[status] ? t(keyMap[status]) : statusLabel(status)} size="small" color={prStatusColor(status)} sx={{ fontWeight: 600 }} />;
}

function PriorityChip({ priority, t }: { priority: string; t: (k: string) => string }) {
  const keyMap: Record<string, string> = { low: 'prt.priorityLow', medium: 'prt.priorityMedium', high: 'prt.priorityHigh', urgent: 'prt.priorityUrgent' };
  return <Chip label={keyMap[priority] ? t(keyMap[priority]) : statusLabel(priority)} size="small" color={statusColor(priority, 'priority')} sx={{ fontWeight: 600 }} />;
}

function daysAgo(d: string) {
  return Math.floor((Date.now() - new Date(d).getTime()) / 86400000);
}

const fmtBaht = (n: number | null) => (n ? formatMoney(n) : '—');

/** Columns in the list table - the skeleton and the empty row span all of them. */
const PR_COLS = 16;

export default function PrPage() {
  const { t } = useT();
  const navigate = useNavigate();
  const { user } = useAuth();
  const isManager = can(user, ADMIN_OR_CLOSER_ROLES);

  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [items, setItems] = useState<PrSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // kept for Back, Forward and a reload; the search and the selects are in the address too
  const [search, setSearch] = usePageState('pr.q', '', { url: 'q' });
  const [filterStatus, setFilterStatus] = usePageState('pr.status', '', { url: 'status' });
  const [filterPriority, setFilterPriority] = usePageState('pr.priority', '', { url: 'priority' });
  const [filterDept, setFilterDept] = usePageState('pr.dept', '', { url: 'dept' });
  const [from, setFrom] = usePageState('pr.from', '');
  const [to, setTo] = usePageState('pr.to', '');
  const [filesFor, setFilesFor] = useState<PrSummary | null>(null);

  useEffect(() => { fetchDashboard(); fetchList(); }, []);

  const fetchDashboard = async () => {
    try {
      const res = await api.get<Dashboard>('/pr/dashboard');
      setDashboard(res.data);
    } catch { /* ignore */ }
  };

  const fetchList = async () => {
    setLoading(true); setError('');
    try {
      const params = new URLSearchParams();
      if (search) params.set('search', search);
      if (filterStatus) params.set('status', filterStatus);
      if (filterPriority) params.set('priority', filterPriority);
      if (filterDept) params.set('department', filterDept);
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      const res = await api.get<{ total: number; items: PrSummary[] }>(`/pr?${params}`);
      setItems(res.data.items);
      setTotal(res.data.total);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  };

  const exportCsv = async () => {
    try {
      const res = await api.get<PrExportRow[]>('/pr/export');
      const rows = res.data;
      const header = ['PR Number', 'Request Date', 'Requested By', 'Reason', 'Agency', 'Quantity', 'Item Codes', 'Files', 'Title', 'Department', 'Type', 'Priority', 'Status', 'Budget', 'Due Date', 'Responsible'];
      const csv = '﻿' + [header, ...rows.map((r) => [
        r.prNumber, formatDate(r.createdAt), r.createdBy.name, r.description ?? '', prAgencyText(r),
        prQtyText(r), prCodesText(r.itemCodes), r._count.attachments,
        r.title, r.department, r.prType, r.priority, r.status,
        r.budgetTotal ?? '', r.dueDate ?? '', r.responsible?.name ?? '',
      ].map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))].join('\n');
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
      const a = document.createElement('a'); a.href = url; a.download = `pr-export-${ddmmyy()}.csv`; a.click();
      URL.revokeObjectURL(url);
    } catch (e) { toast.error(errMsg(e)); }
  };
  const hasFilters = !!(search || filterStatus || filterPriority || filterDept || from || to);

  const departments = useMemo(() => [...new Set(items.map((i) => i.department))].filter(Boolean), [items]);

  const kpiCards = dashboard ? [
    { label: 'Total', value: dashboard.total, icon: <Assignment />, color: '#4F46E5' },
    { label: t('prt.open'), value: dashboard.open, icon: <AccessTime />, color: '#0369A1' },
    { label: t('prt.overdue'), value: dashboard.overdue, icon: <Warning />, color: '#DC2626' },
    { label: 'Closed Today', value: dashboard.completedToday, icon: <CheckCircle />, color: '#16A34A' },
    { label: `${t('prt.avgDays')} (days)`, value: dashboard.avgClosingDays || '—', icon: <TrendingDown />, color: '#7C3AED' },
  ] : [];

  const pg = usePagination(items, 'pr');

  // export every purchase request, not just the page on screen
  useRegisterExport({
    title: 'Purchase requests',
    columns: ['PR No.', 'Request date', 'Requested by', 'Reason', 'Agency', 'Quantity', 'Item codes', 'Files', 'Title', 'Department', 'Type', 'Priority', 'Status', 'Budget'],
    rows: items.map((pr) => [
      pr.prNumber, formatDate(pr.createdAt), pr.createdBy.name, pr.description ?? '', prAgencyText(pr),
      prQtyText(pr), prCodesText(pr.itemCodes), pr._count.attachments, pr.title, pr.department, pr.prType, pr.priority,
      statusLabel(pr.status), pr.budgetTotal ?? '',
    ]),
  }, [items]);

  return (
    <Box p={3}>
      {/* Header */}
      <Box display="flex" justifyContent="space-between" alignItems="center" mb={3}>
        <Box>
          <Typography variant="h5" fontWeight={700}>{t('prt.module')}</Typography>
          <Typography variant="body2" color="text.secondary">Track PRs until closed — {total} items</Typography>
        </Box>
        <Box display="flex" gap={1}>
          <PageHistoryButton />
          <ExportPdfButton tableId="pr-table" filename="purchase-requests" title="Purchase Requests" size="small" />
          {isManager && <ExportOnly><Button variant="outlined" startIcon={<Download />} onClick={exportCsv}>{t('prt.export')}</Button></ExportOnly>}
          <Button variant="contained" startIcon={<Add />} onClick={() => navigate('/pr/create')}>{t('prt.create')}</Button>
        </Box>
      </Box>

      {/* KPI Cards */}
      {dashboard && (
        <Grid container spacing={2} mb={3}>
          {kpiCards.map((k) => (
            <Grid item xs={6} sm={4} md={2.4} key={k.label}>
              <Card variant="outlined" sx={{ borderTop: `3px solid ${k.color}` }}>
                <CardContent sx={{ py: 1.5, px: 2, '&:last-child': { pb: 1.5 } }}>
                  <Box display="flex" alignItems="center" gap={1} mb={0.5}>
                    <Box sx={{ color: k.color }}>{k.icon}</Box>
                    <Typography variant="caption" color="text.secondary">{k.label}</Typography>
                  </Box>
                  <Typography variant="h5" fontWeight={700} sx={{ color: k.color }}>{k.value}</Typography>
                </CardContent>
              </Card>
            </Grid>
          ))}
        </Grid>
      )}

      {/* Filters */}
      <Paper sx={{ p: 2, mb: 2 }}>
        <Box display="flex" flexWrap="wrap" gap={1.5} alignItems="center">
          <TextField
            size="small" placeholder="Search PR..." value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && fetchList()}
            InputProps={{ startAdornment: <Search sx={{ mr: 0.5, color: 'text.secondary', fontSize: 18 }} /> }}
            sx={{ minWidth: 200 }}
          />
          <FormControl size="small" sx={{ minWidth: 160 }}>
            <InputLabel>{t('prt.status')}</InputLabel>
            <Select value={filterStatus} label={t('prt.status')} onChange={(e) => setFilterStatus(e.target.value)}>
              <MenuItem value="">All</MenuItem>
              {['draft','submitted','waiting_approval','approved','purchasing','ordered','received','completed','cancelled'].map((s) => (
                <MenuItem key={s} value={s}><StatusChip status={s} t={t} /></MenuItem>
              ))}
            </Select>
          </FormControl>
          <FormControl size="small" sx={{ minWidth: 140 }}>
            <InputLabel>{t('prt.priority')}</InputLabel>
            <Select value={filterPriority} label={t('prt.priority')} onChange={(e) => setFilterPriority(e.target.value)}>
              <MenuItem value="">All</MenuItem>
              {['low','medium','high','urgent'].map((p) => (
                <MenuItem key={p} value={p}><PriorityChip priority={p} t={t} /></MenuItem>
              ))}
            </Select>
          </FormControl>
          <FormControl size="small" sx={{ minWidth: 140 }}>
            <InputLabel>{t('prt.department')}</InputLabel>
            <Select value={filterDept} label={t('prt.department')} onChange={(e) => setFilterDept(e.target.value)}>
              <MenuItem value="">All</MenuItem>
              {departments.map((d) => <MenuItem key={d} value={d}>{d}</MenuItem>)}
            </Select>
          </FormControl>
          <TextField label="From" type="date" size="small" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
          <TextField label="To" type="date" size="small" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
          <Button variant="contained" size="small" aria-label="Search purchase requests" onClick={fetchList}><Search /></Button>
          <Tooltip title="Refresh"><IconButton size="small" aria-label="Refresh" onClick={() => { fetchList(); fetchDashboard(); }}><Refresh /></IconButton></Tooltip>
        </Box>
      </Paper>

      {/* Table */}
      <Paper sx={{ overflowX: 'auto' }}>
        {error ? (
          <Box px={2} py={0.5}><LoadError what="purchase requests" error={error} onRetry={fetchList} /></Box>
        ) : (
          <>
          <Table id="pr-table" size="small">
            <TableHead>
              <TableRow sx={{ bgcolor: 'action.hover' }}>
                <TableCell sx={{ fontWeight: 700 }}>{t('prt.number')}</TableCell>
                <TableCell sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>Request date</TableCell>
                <TableCell sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>Requested by</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>Reason</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>Agency</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>Quantity</TableCell>
                <TableCell sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>Item code</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>Files</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>{t('prt.title')}</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>{t('prt.department')}</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>{t('prt.priority')}</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>{t('prt.status')}</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>{t('prt.responsible')}</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>{t('prt.budget')}</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>{t('prt.dueDate')}</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>{t('prt.age')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {loading ? (
                <TableSkeleton cols={PR_COLS} />
              ) : items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={PR_COLS} sx={{ p: 0 }}>
                    {hasFilters ? (
                      <EmptyState title="No matching purchase requests" message="Try clearing the search and filters, then search again." />
                    ) : (
                      <EmptyState title="No purchase requests yet" message="Create a PR to start tracking a purchase until it's closed."
                        createLabel={t('prt.create')} onCreate={() => navigate('/pr/create')} />
                    )}
                  </TableCell>
                </TableRow>
              ) : (
                pg.pageRows.map((pr) => {
                  const age = daysAgo(pr.createdAt);
                  const isOverdue = pr.dueDate && new Date(pr.dueDate) < new Date() && !['completed','cancelled'].includes(pr.status);
                  return (
                    <TableRow
                      key={pr.id} hover sx={{ cursor: 'pointer' }}
                      onClick={() => navigate(`/pr/${pr.id}`)}
                    >
                      <TableCell>
                        <Typography variant="body2" fontWeight={700} color="primary">{pr.prNumber}</Typography>
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}><Typography variant="body2">{formatDate(pr.createdAt)}</Typography></TableCell>
                      <TableCell>
                        <StaffName name={pr.createdBy.name} userId={pr.createdBy.id} />
                      </TableCell>
                      <TableCell>
                        {pr.description ? (
                          <Tooltip title={<Box component="span" sx={{ whiteSpace: 'pre-wrap' }}>{pr.description}</Box>}>
                            <Typography variant="body2" sx={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{pr.description}</Typography>
                          </Tooltip>
                        ) : '—'}
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2" sx={{ maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{prAgencyText(pr)}</Typography>
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        {pr._count.items ? (
                          <>
                            <Typography variant="body2" fontWeight={600}>{pr.quantity}</Typography>
                            <Typography variant="caption" color="text.secondary">{pr._count.items} {pr._count.items === 1 ? 'item' : 'items'}</Typography>
                          </>
                        ) : '—'}
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        {pr.itemCodes.length ? (
                          <Tooltip title={pr.itemCodes.join(', ')}>
                            <Typography variant="body2">{firstCode(pr.itemCodes)}</Typography>
                          </Tooltip>
                        ) : '—'}
                      </TableCell>
                      <TableCell>
                        {pr._count.attachments ? (
                          <Button size="small" startIcon={<AttachFile fontSize="small" />} aria-label={`Open ${pr._count.attachments} files on ${pr.prNumber}`}
                            onClick={(e) => { e.stopPropagation(); setFilesFor(pr); }}>
                            {pr._count.attachments}
                          </Button>
                        ) : '—'}
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2" sx={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{pr.title}</Typography>
                        <Typography variant="caption" color="text.secondary">{pr.prType}</Typography>
                      </TableCell>
                      <TableCell><Typography variant="body2">{pr.department}</Typography></TableCell>
                      <TableCell><PriorityChip priority={pr.priority} t={t} /></TableCell>
                      <TableCell><StatusChip status={pr.status} t={t} /></TableCell>
                      <TableCell>
                        <StaffName name={pr.responsible?.name} employeeId={pr.responsible?.id} />
                      </TableCell>
                      <TableCell><Typography variant="body2">{fmtBaht(pr.budgetTotal)}</Typography></TableCell>
                      <TableCell>
                        {pr.dueDate ? (
                          <Typography variant="body2" color={isOverdue ? 'error' : 'text.primary'} fontWeight={isOverdue ? 700 : 400}>
                            {formatDate(pr.dueDate)}
                          </Typography>
                        ) : '—'}
                      </TableCell>
                      <TableCell>
                        <Chip label={`${age}d`} size="small" color={age > 14 ? 'error' : age > 7 ? 'warning' : 'default'} />
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
          <TablePager {...pg.pager} />
          </>
        )}
      </Paper>
      <PrFilesDialog pr={filesFor} onClose={() => setFilesFor(null)} />
    </Box>
  );
}
