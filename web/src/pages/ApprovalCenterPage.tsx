import { useEffect, useState, useMemo } from 'react';
import { useRegisterExport } from '../context/ExportContext';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import TablePager from '../components/TablePager';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Box, Typography, Paper, Grid, Card, CardContent, Chip, Tabs, Tab, Table,
  TableHead, TableRow, TableCell, TableBody, Button, Alert, Stack,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, Tooltip, IconButton,
  Select, MenuItem, FormControl, InputLabel, Autocomplete, Avatar, Link,
} from '@mui/material';
import { CheckCircle, Cancel, Visibility, Refresh, Close } from '@mui/icons-material';
import { api, errMsg } from '../api/client';
import { ExportPdfButton } from '../components/ExportPdfButton';
import { formatDate } from '../utils/format';
import { statusLabel } from '../utils/status';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { TableSkeleton, TableSkeletonBlock } from '../components/Skeletons';
import Attachments from '../components/Attachments';
import PendingAttachments, { uploadPending } from '../components/PendingAttachments';
import StaffName from '../components/StaffName';
import { initialsOf } from '../components/PersonChip';
import { staffPhotoFor, useStaffPhotos } from '../hooks/useStaffPhotos';
import { useAuth } from '../auth/AuthContext';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';
import TaskQuickUpdate from '../components/task/TaskQuickUpdate';

/** The tab after the module tabs: requests I sent or was tagged on. */
const MINE_TAB = 7;

const MODULE_LABELS: Record<string, string> = {
  leave: 'Leave', pr: 'PR', document: 'Document', expense: 'Expense', agency: 'Agency', request: 'Request',
};
const MODULE_COLOR: Record<string, 'primary'|'secondary'|'success'|'warning'|'error'> = {
  leave: 'secondary', pr: 'primary', document: 'success', expense: 'warning', agency: 'error', request: 'primary',
};

interface QueueItem {
  id: string; _module: string; _label: string; status: string; createdAt: string;
  // `employee` is a STAFF record (leave, expense, document); `createdBy` is a LOGIN (PR, document,
  // request). Agency rows carry `addedBy` with a name only.
  employee?: { id?: string; name: string; code: string };
  createdBy?: { id?: string; name: string };
  addedBy?: { name: string };
  /** A request's own fields, shown to the approver before they decide. */
  detail?: string | null;
  tagged?: { id: string; name: string }[];
  /** The Management task a request opened (owner, 2026-11-30). */
  linkedTask?: LinkedTask | null;
}

interface LinkedTask { id: string; title: string; status: string }

const TASK_STATUS_TEXT: Record<string, string> = {
  pending: 'Not started', in_progress: 'In progress', waiting: 'Waiting for info',
  submitted: 'Waiting for review', done: 'Completed', cancelled: 'Cancelled', overdue: 'Overdue',
};

/**
 * The Management task a request opened - the link back from the Center to the task (owner,
 * 2026-11-30: "if we update there it will also update or show here"). With no task yet, the
 * requester or the approver of a pending request may open one (requests made before this have none).
 */
function LinkedTaskLine({ requestId, task, canCreate, onCreated }: {
  requestId: string; task?: LinkedTask | null; canCreate?: boolean; onCreated?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (task) {
    return (
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
        <Typography variant="body2" color="text.secondary">Management task:</Typography>
        <Link component={RouterLink} to={`/management/tasks/${task.id}`} variant="body2" fontWeight={700}>{task.title}</Link>
        <Chip size="small" variant="outlined" label={TASK_STATUS_TEXT[task.status] ?? statusLabel(task.status)} />
        {/* closing a request's task decides the request: the box offers only what the server allows */}
        <TaskQuickUpdate taskId={task.id} title={task.title} onChanged={onCreated} />
      </Stack>
    );
  }
  if (!canCreate) return null;
  const create = async () => {
    setBusy(true); setErr('');
    try { await api.post(`/approvals/requests/${requestId}/task`); onCreated?.(); }
    catch (e) { setErr(errMsg(e)); }
    setBusy(false);
  };
  return (
    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
      <Typography variant="body2" color="text.secondary">No management task yet.</Typography>
      <Button size="small" variant="outlined" disabled={busy} onClick={create}>Create task</Button>
      {err && <Typography variant="caption" color="error">{err}</Typography>}
    </Stack>
  );
}

/** One request, as GET /approvals/requests/:id returns it - where a task's link lands. */
interface RequestDetail {
  id: string; title: string; detail?: string | null; category?: string | null; status: string;
  decisionNote?: string | null; createdAt: string;
  mine: 'requester' | 'approver' | 'tagged';
  requesterId: string; requesterName: string; approverId: string; approverName: string;
  tagged: { id: string; name: string }[];
  canDecide: boolean; canAttach: boolean;
  linkedTask?: LinkedTask | null;
}

/** The queue row the decision dialog needs, made from an opened request. */
const asQueueItem = (r: RequestDetail): QueueItem => ({
  id: r.id, _module: 'request', _label: `Request: ${r.title}`, status: r.status, createdAt: r.createdAt,
  detail: r.detail, tagged: r.tagged, linkedTask: r.linkedTask,
});

interface Stats { leave: number; pr: number; document: number; expense: number; agency: number; total: number }

export default function ApprovalCenterPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // A tag's notification links to ?view=mine - open on the "Sent & tagged" tab.
  const [tab, setTab] = usePageState('approvals.tab', () => (params.get('view') === 'mine' ? MINE_TAB : 0));
  const [items, setItems] = useState<QueueItem[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionItem, setActionItem] = useState<QueueItem | null>(null);
  const [actionType, setActionType] = useState<'approve' | 'reject'>('approve');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState('');
  const [actionError, setActionError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  // ?request=<id> - opened from the request's Management task (owner, 2026-11-30)
  const requestParam = params.get('request');
  const [opened, setOpened] = useState<RequestDetail | null>(null);
  const [openedError, setOpenedError] = useState('');
  const loadOpened = (id: string) => {
    setOpenedError('');
    api.get<RequestDetail>(`/approvals/requests/${id}`).then((r) => setOpened(r.data)).catch((e) => setOpenedError(errMsg(e)));
  };
  useEffect(() => { if (requestParam) loadOpened(requestParam); }, [requestParam]);
  const closeOpened = () => { setOpened(null); setOpenedError(''); navigate('/approvals', { replace: true }); };

  // Filter state
  // kept for Back, Forward and a reload; not in the address, which closing a request resets
  const [searchText, setSearchText] = usePageState('approvals.q', '');
  const [statusFilter, setStatusFilter] = usePageState<string>('approvals.status', 'all');
  const [dateFrom, setDateFrom] = usePageState('approvals.from', '');
  const [dateTo, setDateTo] = usePageState('approvals.to', '');

  const modules = ['', 'request', 'leave', 'pr', 'document', 'expense', 'agency'];
  const selectedModule = modules[tab];

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const [qRes, sRes] = await Promise.all([
        api.get<{ items: QueueItem[]; total: number }>(`/approvals/queue${selectedModule ? `?module=${selectedModule}` : ''}`),
        api.get<Stats>('/approvals/stats'),
      ]);
      setItems(qRes.data.items);
      setStats(sRes.data);
    } catch (e) { setError(errMsg(e)); }
    setLoading(false);
  };

  useEffect(() => { if (tab !== MINE_TAB) load(); }, [tab]);

  // Filter items based on search and status
  const filteredItems = useMemo(() => {
    let result = items;

    // Search multiple terms at once (every term must match)
    const words = searchText.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) {
      result = result.filter(item => {
        const hay = [item._label, item.employee?.name, item.employee?.code, item.createdBy?.name, item.status].filter(Boolean).join(' ').toLowerCase();
        return words.every(w => hay.includes(w));
      });
    }

    // Date range (createdAt)
    if (dateFrom || dateTo) {
      result = result.filter(item => {
        const d = (item as { createdAt?: string }).createdAt?.slice(0, 10) ?? '';
        if (dateFrom && d < dateFrom) return false;
        if (dateTo && d > dateTo) return false;
        return true;
      });
    }

    // Apply status filter (if not "all")
    if (statusFilter !== 'all') {
      result = result.filter(item => item.status === statusFilter);
    }

    return result;
  }, [items, searchText, statusFilter, dateFrom, dateTo]);

  // Check if any filters are active
  const hasActiveFilters = searchText.trim() !== '' || statusFilter !== 'all' || !!dateFrom || !!dateTo;

  const clearFilters = () => {
    setSearchText('');
    setStatusFilter('all');
    setDateFrom('');
    setDateTo('');
  };

  const viewItem = (item: QueueItem) => {
    if (item._module === 'pr') navigate(`/pr/${item.id}`);
    else if (item._module === 'document') navigate(`/docs/${item.id}`);
    else if (item._module === 'leave') navigate('/leave');
    else if (item._module === 'agency') navigate(`/agencies/${item.id}/form`);
  };

  const openAction = (item: QueueItem, type: 'approve' | 'reject') => {
    setActionItem(item);
    setActionType(type);
    setNote('');
    setActionError('');
  };

  const doAction = async () => {
    if (!actionItem || saving) return;
    setSaving(true); setActionError('');
    try {
      await api.patch(`/approvals/${actionItem._module}/${actionItem.id}/action`, { action: actionType, note });
      setSuccess(`${actionType === 'approve' ? 'Approved' : 'Rejected'} successfully`);
      setActionItem(null);
      load();
      if (opened && opened.id === actionItem.id) loadOpened(opened.id);
      setTimeout(() => setSuccess(''), 3000);
    } catch (e) { setActionError(errMsg(e)); }
    setSaving(false);
  };

  const pg = usePagination(filteredItems, 'approvals');

  // export the whole filtered list, not the page on screen
  useRegisterExport({
    title: 'Approval centre',
    columns: ['Type', 'Title', 'Requested by', 'Requested', 'Status'],
    rows: filteredItems.map((i) => [i._module, i._label, i.employee?.name ?? i.createdBy?.name ?? '', formatDate(i.createdAt), statusLabel(i.status)]),
  }, [filteredItems]);

  return (
    <Box p={3}>
      <Box display="flex" justifyContent="space-between" alignItems="center" mb={2}>
        <Box>
          <Typography variant="h5" fontWeight={700}>Approval Center</Typography>
          <Typography variant="body2" color="text.secondary">All pending approval items</Typography>
        </Box>
        <Box display="flex" gap={1} alignItems="center"><PageHistoryButton /><Button variant="contained" size="small" onClick={() => setCreateOpen(true)}>+ New Request</Button><Tooltip title="Refresh"><IconButton aria-label="Refresh approval queue" onClick={load}><Refresh /></IconButton></Tooltip></Box>
      </Box>

      {success && <Alert severity="success" sx={{ mb: 2 }}>{success}</Alert>}
      {error && <LoadError what="the approval queue" error={error} onRetry={load} />}

      {/* Stats */}
      {stats && (
        <Grid container spacing={2} mb={2}>
          {([
            ['All', stats.total, '#4F46E5'],
            ['Leave', stats.leave, '#7C3AED'],
            ['PR', stats.pr, '#2563EB'],
            ['Document', stats.document, '#16A34A'],
            ['Expense', stats.expense, '#D97706'],
            ['Agency', stats.agency, '#DC2626'],
          ] as [string, number, string][]).map(([label, val, color]) => (
            <Grid item xs={6} sm={2} key={label}>
              <Card variant="outlined" sx={{ borderTop: `3px solid ${color}`, textAlign: 'center' }}>
                <CardContent sx={{ py: 1.5, px: 2, '&:last-child': { pb: 1.5 } }}>
                  <Typography variant="h5" fontWeight={700} sx={{ color }}>{val}</Typography>
                  <Typography variant="caption" color="text.secondary">{label}</Typography>
                </CardContent>
              </Card>
            </Grid>
          ))}
        </Grid>
      )}

      {/* Tabs */}
      <Paper sx={{ overflowX: 'auto' }}>
        <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ borderBottom: '1px solid #E2E8F0', px: 2 }}>
          {['All','Request','Leave','PR','Document','Expense','Agency','Sent & tagged'].map((t, i) => (
            <Tab key={i} label={t} />
          ))}
        </Tabs>
        {tab === MINE_TAB ? <MyRequestsPanel /> : (<>

        {/* Filters Section */}
        <Box sx={{ p: 2, borderBottom: '1px solid #E2E8F0', bgcolor: 'action.hover' }}>
          <Grid container spacing={2} alignItems="flex-end">
            <Grid item xs={12} sm={6} md={4}>
              <TextField
                fullWidth
                size="small"
                placeholder="Search multiple terms — item / name / code / status"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                variant="outlined"
              />
            </Grid>
            <Grid item xs={6} sm={3} md={2}>
              <TextField fullWidth size="small" type="date" label="From" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
            </Grid>
            <Grid item xs={6} sm={3} md={2}>
              <TextField fullWidth size="small" type="date" label="To" value={dateTo} onChange={(e) => setDateTo(e.target.value)} InputLabelProps={{ shrink: true }} />
            </Grid>
            <Grid item xs={12} sm={6} md={4}>
              <FormControl fullWidth size="small">
                <InputLabel>Status</InputLabel>
                <Select
                  value={statusFilter}
                  label="Status"
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <MenuItem value="all">All Statuses</MenuItem>
                  <MenuItem value="pending">Pending</MenuItem>
                  <MenuItem value="approved">Approved</MenuItem>
                  <MenuItem value="rejected">Rejected</MenuItem>
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12} sm={6} md={4}>
              <Box display="flex" gap={1}>
                <ExportPdfButton
                  tableId="approvals-table"
                  filename="approvals"
                  title="Approvals"
                  size="small"
                  variant="outlined"
                />
                {hasActiveFilters && (
                  <Button
                    variant="outlined"
                    size="small"
                    startIcon={<Close />}
                    onClick={clearFilters}
                    sx={{ flex: 1 }}
                  >
                    Clear Filters
                  </Button>
                )}
              </Box>
            </Grid>
          </Grid>
          {hasActiveFilters && (
            <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
              Showing {filteredItems.length} of {items.length} results
            </Typography>
          )}
        </Box>

        {!error && (
          <>
          <Table id="approvals-table" size="small">
            <TableHead>
              <TableRow sx={{ bgcolor: 'action.hover' }}>
                {['Module','Item','Employee / Created By','Date','Actions'].map(h => (
                  <TableCell key={h} sx={{ fontWeight: 700 }}>{h}</TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {loading ? (
                <TableSkeleton cols={5} />
              ) : filteredItems.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} sx={{ p: 0 }}>
                    {hasActiveFilters ? (
                      <EmptyState title="No matching approvals" message="Nothing matches these filters. Clear them to see the whole queue.">
                        <Button size="small" startIcon={<Close />} sx={{ mt: 1 }} onClick={clearFilters}>Clear Filters</Button>
                      </EmptyState>
                    ) : (
                      <EmptyState icon={<CheckCircle sx={{ color: '#16A34A' }} />} title="No pending approvals" message="You're all caught up. New requests that need your decision will appear here." />
                    )}
                  </TableCell>
                </TableRow>
              ) : pg.pageRows.map(item => (
                <TableRow key={`${item._module}-${item.id}`} hover>
                  <TableCell>
                    <Chip label={MODULE_LABELS[item._module]} size="small" color={MODULE_COLOR[item._module]} />
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">{item._label}</Typography>
                  </TableCell>
                  <TableCell>
                    {item.employee
                      ? <StaffName name={item.employee.name} employeeId={item.employee.id} sub={item.employee.code} />
                      : item.createdBy?.name
                        ? <StaffName name={item.createdBy.name} userId={item.createdBy.id} />
                        : <StaffName name={item.addedBy?.name} />}
                  </TableCell>
                  <TableCell>
                    <Typography variant="caption" color="text.secondary">{formatDate(item.createdAt)}</Typography>
                  </TableCell>
                  <TableCell>
                    <Box display="flex" gap={0.5}>
                      <Tooltip title="View Details">
                        <IconButton size="small" aria-label="View details" onClick={() => viewItem(item)}><Visibility fontSize="small" /></IconButton>
                      </Tooltip>
                      <Tooltip title="Approve">
                        <IconButton size="small" color="success" aria-label="Approve" onClick={() => openAction(item, 'approve')}><CheckCircle fontSize="small" /></IconButton>
                      </Tooltip>
                      <Tooltip title="Reject">
                        <IconButton size="small" color="error" aria-label="Reject" onClick={() => openAction(item, 'reject')}><Cancel fontSize="small" /></IconButton>
                      </Tooltip>
                    </Box>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <TablePager {...pg.pager} />
          </>
        )}
        </>)}
      </Paper>

      {/* Action Dialog */}
      <Dialog open={!!actionItem} onClose={() => setActionItem(null)} maxWidth="sm" fullWidth>
        <DialogTitle>{actionType === 'approve' ? 'Confirm Approval' : 'Confirm Rejection'}</DialogTitle>
        <DialogContent>
          {actionError && <Alert severity="error" sx={{ mb: 2 }}>{actionError}</Alert>}
          {actionItem && (
            <Box mb={2}>
              <Typography variant="body2" gutterBottom><strong>Item:</strong> {actionItem._label}</Typography>
              <Typography variant="body2"><strong>Module:</strong> {MODULE_LABELS[actionItem._module]}</Typography>
              {actionItem._module === 'request' && (
                <>
                  {actionItem.detail && <Typography variant="body2" color="text.secondary" sx={{ mt: 1, whiteSpace: 'pre-wrap' }}>{actionItem.detail}</Typography>}
                  {!!actionItem.tagged?.length && (
                    <Typography variant="body2" component="div" sx={{ mt: 1 }}>
                      <strong>Tagged:</strong>{' '}
                      {actionItem.tagged.map((p) => <Box key={p.id} component="span" sx={{ mr: 1 }}><StaffName inline name={p.name} userId={p.id} size={20} /></Box>)}
                      <Typography variant="caption" color="text.secondary" display="block">They are told the outcome.</Typography>
                    </Typography>
                  )}
                  <Box mt={1.5}><Attachments entity="approval_request" id={actionItem.id} dense label="Files" /></Box>
                  <LinkedTaskLine requestId={actionItem.id} task={actionItem.linkedTask} />
                </>
              )}
              {actionItem._module === 'leave' && (
                <Box mt={1.5}><Attachments entity="leave_request" id={actionItem.id} dense readOnly label="Files (e.g. medical certificate)" /></Box>
              )}
            </Box>
          )}
          <TextField
            label={actionType === 'reject' ? 'Reason for rejection (required)' : 'Notes (optional)'}
            multiline rows={3} fullWidth value={note} onChange={e => setNote(e.target.value)}
            required={actionType === 'reject'}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setActionItem(null)}>Cancel</Button>
          <Button
            variant="contained"
            color={actionType === 'approve' ? 'success' : 'error'}
            onClick={doAction}
            disabled={saving || (actionType === 'reject' && !note.trim())}
          >
            {saving ? '...' : actionType === 'approve' ? 'Approve' : 'Reject'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* One request, opened from its Management task (?request=<id>) */}
      <Dialog open={!!requestParam && (!!opened || !!openedError)} onClose={closeOpened} maxWidth="sm" fullWidth>
        <DialogTitle>Approval request</DialogTitle>
        <DialogContent dividers>
          {openedError && <Alert severity="error">{openedError}</Alert>}
          {opened && (
            <Stack spacing={1}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography fontWeight={700}>{opened.title}</Typography>
                <Chip size="small" label={statusLabel(opened.status)} color={opened.status === 'approved' ? 'success' : opened.status === 'rejected' ? 'error' : 'warning'} />
                {opened.category && <Chip size="small" variant="outlined" label={opened.category.replace(/_/g, ' ')} />}
              </Stack>
              {opened.detail && <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-wrap' }}>{opened.detail}</Typography>}
              <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap alignItems="center">
                <Typography variant="caption" color="text.secondary" component="span">From <StaffName inline variant="caption" name={opened.requesterName} userId={opened.requesterId} size={20} /></Typography>
                <Typography variant="caption" color="text.secondary" component="span">To <StaffName inline variant="caption" name={opened.approverName} userId={opened.approverId} size={20} /></Typography>
                {opened.tagged.length > 0 && (
                  <Typography variant="caption" color="text.secondary" component="span">
                    Tagged {opened.tagged.map((p) => <Box key={p.id} component="span" sx={{ mr: 1 }}><StaffName inline variant="caption" name={p.name} userId={p.id} size={20} /></Box>)}
                  </Typography>
                )}
              </Stack>
              {opened.decisionNote && <Alert severity={opened.status === 'rejected' ? 'error' : 'info'}>{opened.decisionNote}</Alert>}
              <Attachments entity="approval_request" id={opened.id} dense label="Files" readOnly={!opened.canAttach} />
              <LinkedTaskLine requestId={opened.id} task={opened.linkedTask}
                canCreate={opened.status === 'pending' && opened.mine !== 'tagged'} onCreated={() => loadOpened(opened.id)} />
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          {opened?.canDecide && (
            <>
              <Button color="error" onClick={() => openAction(asQueueItem(opened), 'reject')}>Reject</Button>
              <Button variant="contained" color="success" onClick={() => openAction(asQueueItem(opened), 'approve')}>Approve</Button>
            </>
          )}
          <Button onClick={closeOpened}>Close</Button>
        </DialogActions>
      </Dialog>

      {createOpen && <CreateRequestDialog onClose={() => setCreateOpen(false)} onSaved={() => { setCreateOpen(false); load(); }} />}
    </Box>
  );
}

/**
 * A new approval request (2026-11-18: "attach files, and tag other people so they get notified").
 *
 * The approver decides it. People tagged are told about it now and told the outcome later; they
 * see it under "Sent & tagged". Files wait here until the request exists, then go to it.
 */
function CreateRequestDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { user } = useAuth();
  const [f, setF] = useState({ title: '', detail: '', category: 'other', approverId: '' });
  const [tagged, setTagged] = useState<Person[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [approvers, setApprovers] = useState<Person[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    // The names-only picker routes. `/users` is admin-only, so reading it here left everybody
    // else with an empty "Send to" list and no way to send a request at all.
    api.get<Person[]>('/users/options?role=manager,super_admin,admin,closer').then((r) => setApprovers(r.data ?? [])).catch(() => {});
    api.get<Person[]>('/users/options').then((r) => setPeople(r.data ?? [])).catch(() => {});
  }, []);

  // Neither I nor the approver can be tagged - we are on the request already.
  const taggable = people.filter((p) => p.id !== user?.id && p.id !== f.approverId);

  const save = async () => {
    setBusy(true); setErr('');
    try {
      const made = await api.post<{ id: string }>('/approvals/requests', { ...f, ccUserIds: tagged.map((p) => p.id) });
      if (files.length && made.data?.id) await uploadPending('approval_request', made.data.id, files);
      onSaved();
    }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>New Approval Request</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <TextField size="small" fullWidth label="Title *" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
          <TextField size="small" fullWidth select label="Category" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
            {['budget', 'discount', 'leave_special', 'policy_exception', 'other'].map((c) => <MenuItem key={c} value={c}>{c.replace(/_/g, ' ')}</MenuItem>)}
          </TextField>
          <TextField size="small" fullWidth multiline minRows={3} label="Detail" value={f.detail} onChange={(e) => setF({ ...f, detail: e.target.value })} />
          <TextField size="small" fullWidth select label="Send to (approver) *" value={f.approverId}
            onChange={(e) => { setF({ ...f, approverId: e.target.value }); setTagged((list) => list.filter((p) => p.id !== e.target.value)); }}>
            {approvers.map((a) => <MenuItem key={a.id} value={a.id}><StaffName name={a.name} userId={a.id} /></MenuItem>)}
          </TextField>
          <Autocomplete
            multiple size="small" options={taggable} value={tagged}
            onChange={(_, v) => setTagged(v.slice(0, MAX_TAGGED))}
            getOptionLabel={(o) => o.name}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            renderOption={(props, o) => <li {...props} key={o.id}><StaffName name={o.name} userId={o.id} /></li>}
            renderTags={(value, getTagProps) => value.map((o, i) => (
              <Chip {...getTagProps({ index: i })} key={o.id} size="small" label={o.name} avatar={<TagFace person={o} />} />
            ))}
            renderInput={(params) => <TextField {...params} label="Tag people (optional)" placeholder={tagged.length ? '' : 'Type a name'}
              helperText={`They are notified now and when it is decided. Up to ${MAX_TAGGED}.`} />}
          />
          <PendingAttachments files={files} onChange={setFiles} label="Files" />
          <Typography variant="caption" color="text.secondary">
            The approver gets a notification and it appears in their approval queue until they decide.
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={!f.title.trim() || !f.approverId || busy}>Send Request</Button>
      </DialogActions>
    </Dialog>
  );
}

interface Person { id: string; name: string }

/** Must match MAX_TAGGED in api/src/approvals/approval-request.rules.ts. */
const MAX_TAGGED = 10;

/** A tagged person's face on their chip. Their id is a LOGIN id. */
function TagFace({ person }: { person: Person }) {
  const photos = useStaffPhotos();
  return <Avatar src={staffPhotoFor(photos, { userId: person.id })} alt="">{initialsOf(person.name)}</Avatar>;
}

interface MyRequest {
  id: string; title: string; detail?: string | null; category?: string | null; status: string;
  decisionNote?: string | null; decidedAt?: string | null; createdAt: string;
  mine: 'requester' | 'tagged';
  requesterId: string; requesterName: string; approverId: string; approverName: string;
  tagged: Person[];
  linkedTask?: LinkedTask | null;
}

/**
 * Requests I sent and requests I was tagged on - where a tag's notification lands. The queue above
 * is only what waits for MY decision; without this a tagged person was told about a request they
 * had nowhere to open.
 */
function MyRequestsPanel() {
  const [rows, setRows] = useState<MyRequest[] | null>(null);
  const [error, setError] = useState('');
  const load = () => {
    setError('');
    api.get<MyRequest[]>('/approvals/requests/mine').then((r) => setRows(r.data ?? [])).catch((e) => setError(errMsg(e)));
  };
  useEffect(load, []);

  if (error) return <Box p={2}><LoadError what="your requests" error={error} onRetry={load} /></Box>;
  if (!rows) return <Box p={2}><TableSkeletonBlock cols={3} /></Box>;
  if (!rows.length) return <EmptyState title="Nothing sent or tagged" message="Requests you send, and requests someone tags you on, appear here." />;

  return (
    <Stack spacing={1.5} p={2}>
      {rows.map((r) => (
        <Paper key={r.id} variant="outlined" sx={{ p: 2 }}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography fontWeight={700}>{r.title}</Typography>
            <Chip size="small" label={statusLabel(r.status)} color={r.status === 'approved' ? 'success' : r.status === 'rejected' ? 'error' : 'warning'} />
            <Chip size="small" variant="outlined" label={r.mine === 'requester' ? 'Sent by you' : 'You are tagged'} />
            {r.category && <Chip size="small" variant="outlined" label={r.category.replace(/_/g, ' ')} />}
            <Box flexGrow={1} />
            <Typography variant="caption" color="text.secondary">{formatDate(r.createdAt)}</Typography>
          </Stack>
          {r.detail && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75, whiteSpace: 'pre-wrap' }}>{r.detail}</Typography>}
          <Stack direction="row" spacing={2} mt={1} flexWrap="wrap" useFlexGap alignItems="center">
            <Typography variant="caption" color="text.secondary" component="span">From <StaffName inline variant="caption" name={r.requesterName} userId={r.requesterId} size={20} /></Typography>
            <Typography variant="caption" color="text.secondary" component="span">To <StaffName inline variant="caption" name={r.approverName} userId={r.approverId} size={20} /></Typography>
            {r.tagged.length > 0 && (
              <Typography variant="caption" color="text.secondary" component="span">
                Tagged {r.tagged.map((p) => <Box key={p.id} component="span" sx={{ mr: 1 }}><StaffName inline variant="caption" name={p.name} userId={p.id} size={20} /></Box>)}
              </Typography>
            )}
          </Stack>
          {r.decisionNote && <Alert severity={r.status === 'rejected' ? 'error' : 'info'} sx={{ mt: 1 }}>{r.decisionNote}</Alert>}
          <Box mt={1}>
            <Attachments entity="approval_request" id={r.id} dense label="Files" readOnly={r.mine !== 'requester'} />
          </Box>
          <LinkedTaskLine requestId={r.id} task={r.linkedTask} canCreate={r.mine === 'requester' && r.status === 'pending'} onCreated={load} />
        </Paper>
      ))}
    </Stack>
  );
}
