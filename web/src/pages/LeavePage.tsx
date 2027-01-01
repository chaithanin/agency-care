import { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import {
  Box, Typography, Paper, Table, TableHead, TableRow, TableCell, TableBody,
  Button, Stack, Chip, Dialog, DialogTitle, DialogContent, DialogActions,
  TextField, MenuItem, Select, FormControl, InputLabel, Alert,
  Tabs, Tab, Card, CardContent, Grid, useMediaQuery, IconButton, Tooltip,
} from '@mui/material';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import AddIcon from '@mui/icons-material/Add';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import CancelIcon from '@mui/icons-material/Cancel';
import EventBusyIcon from '@mui/icons-material/EventBusy';
import EventAvailableIcon from '@mui/icons-material/EventAvailable';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { useT } from '../i18n';
import { ExportPdfButton } from '../components/ExportPdfButton';
import { statusColor } from '../utils/status';
import { formatDate } from '../utils/format';
import EmptyState from '../components/EmptyState';
import SearchField, { useTextFilter } from '../components/SearchField';
import LoadError from '../components/LoadError';
import { ListSkeleton, TableSkeleton } from '../components/Skeletons';
import { confirmAction } from '../components/confirm';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import TablePager from '../components/TablePager';
import { toast } from '../components/toast';
import { ADMIN_OR_CLOSER_ROLES, can } from '../auth/roleAccess';
import StaffName from '../components/StaffName';
import Attachments from '../components/Attachments';
import PendingAttachments, { uploadPending } from '../components/PendingAttachments';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';
import TaskQuickUpdate from '../components/task/TaskQuickUpdate';

interface LeaveRequest {
  id: string;
  leaveType: string;
  startDate: string;
  endDate: string;
  days: number;
  reason?: string;
  status: string;
  rejectedReason?: string;
  createdAt: string;
  employee: { id: string; name: string; code: string; position: string };
  approvedBy?: { id: string; name: string };
  /** The Management task this leave opened (owner, 2026-11-30), when it has one. */
  linkedTask?: { id: string; title: string; status: string } | null;
  /**
   * The API's answer to "may I approve or reject this one" (owner, 2026-12-01: a manager or higher,
   * never one's own) - the buttons follow it, so nobody is offered a decision the API refuses.
   */
  canDecide?: boolean;
  /** It is the viewer's own leave - where Cancel is offered. */
  mine?: boolean;
}

const TASK_STATUS_TEXT: Record<string, string> = {
  pending: 'Not started', in_progress: 'In progress', waiting: 'Waiting', submitted: 'Waiting for review',
  done: 'Completed', cancelled: 'Cancelled', overdue: 'Overdue',
};

/** The way from a leave to its Management task - deciding either one decides both. */
function LeaveTaskLink({ task }: { task?: LeaveRequest['linkedTask'] }) {
  if (!task) return null;
  return (
    <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, alignSelf: 'center' }}>
      <Tooltip title={task.title}>
        <Button size="small" component={RouterLink} to={`/management/tasks/${task.id}`}>
          Task: {TASK_STATUS_TEXT[task.status] ?? task.status}
        </Button>
      </Tooltip>
      <TaskQuickUpdate taskId={task.id} title={task.title} />
    </Box>
  );
}

interface HistoryRecord {
  id: string;
  employee: { id: string; name: string; code: string };
  leaveType: string;
  date: string;
  count: number;
  reason?: string;
  /**
   * `lateArrivalCount` and `warningCount` used to sit here. Neither has a table, a column or a
   * write path anywhere in this repo — the same phantom-field pattern as the Employee Details
   * dialog, found on the same sweep (2026-10-30). Removed rather than left to render 0, which
   * reads as "no warnings" when the truth is that nobody records warnings.
   */
  endDate?: string;
}

export default function LeavePage() {
  const { t } = useT();
  const { user } = useAuth();
  const isMobile = useMediaQuery('(max-width:600px)');
  const isManager = can(user, ADMIN_OR_CLOSER_ROLES);

  const LEAVE_TYPES = [
    { value: 'sick', label: t('leave.typeSick') },
    { value: 'annual', label: t('leave.typeAnnual') },
    { value: 'personal', label: t('leave.typePersonal') },
    { value: 'other', label: t('leave.typeOther') },
  ];

  function statusLabel(s: string) {
    const m: Record<string, string> = {
      pending: t('leave.statusPending'),
      approved: t('leave.statusApproved'),
      rejected: t('leave.statusRejected'),
      cancelled: t('leave.statusCancelled'),
    };
    return m[s] ?? s;
  }

  function leaveTypeLabel(lt: string) {
    return LEAVE_TYPES.find((x) => x.value === lt)?.label ?? lt;
  }

  const [rows, setRows] = useState<LeaveRequest[]>([]);
  const [tab, setTab] = usePageState<'all' | 'pending' | 'approved' | 'schedule' | 'history'>('leave.tab', 'all');
  const [openAdd, setOpenAdd] = useState(false);
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [err, setErr] = useState('');
  // + Add in the page bar opens the form (`?new=1`, owner 2026-12-29); the address is put back without it
  const [addParams, setAddParams] = useSearchParams();
  useEffect(() => {
    if (addParams.get('new') !== '1') return;
    setOpenAdd(true); setErr('');
    const rest = new URLSearchParams(addParams); rest.delete('new');
    setAddParams(rest, { replace: true });
  }, [addParams, setAddParams]);
  const [saving, setSaving] = useState(false);
  const [leavesLoading, setLeavesLoading] = useState(true);
  const [leavesError, setLeavesError] = useState('');
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [dateError, setDateError] = useState('');

  const [leaveType, setLeaveType] = useState('sick');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  // Files on a new leave - a medical certificate for a sick leave (owner, 2026-11-18).
  const [leaveFiles, setLeaveFiles] = useState<File[]>([]);
  // The leave whose files are open.
  const [filesFor, setFilesFor] = useState<LeaveRequest | null>(null);

  // Schedule & History state
  const [historyRows, setHistoryRows] = useState<HistoryRecord[]>([]);
  const [scheduleMonth, setScheduleMonth] = usePageState('leave.month', () => new Date().toISOString().slice(0, 7));
  const [filterSeller, setFilterSeller] = usePageState('leave.seller', '');
  const [filterDateFrom, setFilterDateFrom] = usePageState('leave.from', '');
  const [filterDateTo, setFilterDateTo] = usePageState('leave.to', '');
  const [filterLeaveType, setFilterLeaveType] = usePageState('leave.type', '');
  const [sellers, setSellers] = useState<Array<{ id: string; name: string; code: string }>>([]);
  const [summaryStats, setSummaryStats] = useState({
    totalOffDays: 0,
    sickDaysUsed: 0,
  });

  const loadLeaves = useCallback(() => {
    if (tab === 'schedule' || tab === 'history') return;
    const status = tab === 'all' ? undefined : tab;
    setLeavesLoading(true); setLeavesError('');
    api.get('/leave', { params: { status } })
      .then((r) => setRows(r.data))
      .catch((e) => setLeavesError(errMsg(e)))
      .finally(() => setLeavesLoading(false));
  }, [tab]);

  const loadSellers = useCallback(() => {
    // /employees returns a plain array; this used to read `.rows`, so the Schedule tab was always empty
    api.get('/employees', { params: { pageSize: 1000 } })
      .then((r) => {
        const d = r.data as unknown;
        const rows = Array.isArray(d) ? d : ((d as { rows?: unknown[]; items?: unknown[] })?.rows ?? (d as { items?: unknown[] })?.items ?? []);
        setSellers(rows as Array<{ id: string; name: string; code: string }>);
      })
      .catch((e) => toast.error(errMsg(e)));
  }, []);

  const loadHistory = useCallback(() => {
    const params: Record<string, string | undefined> = {};
    if (filterSeller) params.employeeId = filterSeller;
    if (filterDateFrom) params.dateFrom = filterDateFrom;
    if (filterDateTo) params.dateTo = filterDateTo;
    if (filterLeaveType) params.leaveType = filterLeaveType;

    setHistoryLoading(true); setHistoryError('');
    api.get('/leave/history', { params })
      .then((r) => {
        setHistoryRows(r.data?.rows || []);
        setSummaryStats({
          totalOffDays: r.data?.summary?.totalOffDays || 0,
          sickDaysUsed: r.data?.summary?.sickDaysUsed || 0,
        });
      })
      .catch((e) => setHistoryError(errMsg(e)))
      .finally(() => setHistoryLoading(false));
  }, [filterSeller, filterDateFrom, filterDateTo, filterLeaveType]);

  const loadSchedule = useCallback(() => {
    loadSellers();
  }, [loadSellers]);

  useEffect(() => {
    if (tab === 'history') {
      loadHistory();
    } else if (tab === 'schedule') {
      loadSchedule();
    } else {
      loadLeaves();
    }
  }, [tab, loadLeaves, loadHistory, loadSchedule]);

  const calcDays = () => {
    if (!startDate || !endDate) return 0;
    const d = Math.round((new Date(endDate).getTime() - new Date(startDate).getTime()) / 86400000) + 1;
    return Math.max(1, d);
  };

  const handleSubmit = async () => {
    if (saving) return;
    if (!startDate || !endDate) { setErr(t('leave.dateRequired')); return; }
    if (endDate < startDate) { setDateError("The end date can't be before the start date"); setErr(''); return; }
    setDateError('');
    setSaving(true); setErr('');
    try {
      const made = await api.post<{ id: string }>('/leave', { leaveType, startDate, endDate, days: calcDays(), reason });
      if (leaveFiles.length && made.data?.id) await uploadPending('leave_request', made.data.id, leaveFiles);
      setOpenAdd(false);
      setLeaveType('sick'); setStartDate(''); setEndDate(''); setReason(''); setLeaveFiles([]);
      loadLeaves();
    } catch (e) { setErr(errMsg(e)); }
    finally { setSaving(false); }
  };

  const handleApprove = async (id: string) => {
    try { await api.patch(`/leave/${id}/approve`); }
    catch (e) { toast.error(errMsg(e)); }
    loadLeaves();
  };

  const handleReject = async () => {
    if (!rejectId || saving) return;
    setSaving(true);
    try {
      await api.patch(`/leave/${rejectId}/reject`, { reason: rejectReason });
      setRejectId(null); setRejectReason('');
    } catch (e) { toast.error(errMsg(e)); }
    finally { setSaving(false); }
    loadLeaves();
  };

  const handleCancel = async (id: string) => {
    if (!(await confirmAction({ title: 'Cancel this leave request?', message: 'The request will be withdrawn. Submit a new one if you still need the time off.', confirmLabel: 'Cancel request', cancelLabel: 'Keep request', destructive: true }))) return;
    try { await api.patch(`/leave/${id}/cancel`); }
    catch (e) { toast.error(errMsg(e)); }
    loadLeaves();
  };

  // The tabs narrow by status; this narrows by text, after the tab and before paging.
  const { query, setQuery, filter, active: searching } = useTextFilter<LeaveRequest>(
    (r) => [r.employee?.name, r.employee?.code, r.employee?.position, r.leaveType, r.reason,
      r.status, r.approvedBy?.name], '', 'leave.q',
  );
  // `?request=<id>`: one leave, opened from its Management task (leave-task-link.rules.ts)
  const [params, setParams] = useSearchParams();
  const onlyRequest = params.get('request');
  const byTab = (tab === 'all' ? rows : rows.filter((r) => r.status === tab))
    .filter((r) => !onlyRequest || r.id === onlyRequest);
  const filtered = filter(byTab);
  const mobilePg = usePagination(filtered, 'leave.mobile');
  const leaveEmpty = tab === 'all'
    ? <EmptyState title="No leave requests yet" message="Submit a leave request and it will be tracked here." createLabel={t('leave.submit')} onCreate={() => { setOpenAdd(true); setErr(''); }} />
    : <EmptyState title={`No ${tab} leave requests`} message="Nothing in this tab right now. Check the All tab for every request." />;
  // Said separately from leaveEmpty: "no pending requests" and "none of the pending requests match
  // what you typed" are different facts, and only one of them is about the tab.
  const leaveNoMatch = (
    <EmptyState title={`No leave request matches “${query}”`}
      message="The search looks at the person, their code and position, the leave type, the reason, the status and who approved it." />
  );

  // Helper: Get seller off days in a month
  const getSellerOffDays = (sellerId: string, dateStr: string) => {
    const [year, month] = dateStr.split('-').map(Number);
    const offDays: number[] = [];
    rows
      .filter((r) => r.employee.id === sellerId && r.status === 'approved')
      .forEach((r) => {
        const start = new Date(r.startDate);
        const end = new Date(r.endDate);
        for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
          if (d.getFullYear() === year && d.getMonth() === month - 1) {
            offDays.push(d.getDate());
          }
        }
      });
    return offDays;
  };

  // Render schedule tab
  const renderScheduleTab = () => (
    <Box>
      <Stack direction="row" spacing={2} mb={2} alignItems="center">
        <TextField
          size="small"
          type="month"
          value={scheduleMonth}
          onChange={(e) => setScheduleMonth(e.target.value)}
          InputLabelProps={{ shrink: true }}
        />
      </Stack>

      <Grid container spacing={2}>
        {sellers.map((seller) => {
          const offDays = getSellerOffDays(seller.id, scheduleMonth);
          const isWorking = offDays.length === 0;
          return (
            <Grid item xs={12} sm={6} md={4} key={seller.id}>
              <Card>
                <CardContent>
                  <Stack spacing={1}>
                    <Box>
                      <StaffName name={seller.name} employeeId={seller.id} size={32} bold variant="subtitle2" />
                      <Typography variant="caption" color="text.secondary">
                        {seller.code}
                      </Typography>
                    </Box>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      {isWorking ? (
                        <>
                          <EventAvailableIcon sx={{ fontSize: 20, color: '#4caf50' }} />
                          <Typography variant="caption" color="#4caf50">
                            Working
                          </Typography>
                        </>
                      ) : (
                        <>
                          <EventBusyIcon sx={{ fontSize: 20, color: '#f44336' }} />
                          <Typography variant="caption" color="#f44336">
                            Off: {offDays.join(', ')}
                          </Typography>
                        </>
                      )}
                    </Box>
                  </Stack>
                </CardContent>
              </Card>
            </Grid>
          );
        })}
      </Grid>

      {sellers.length === 0 && (
        <Typography variant="body2" color="text.secondary" align="center" sx={{ py: 4 }}>
          {t('leave.noData')}
        </Typography>
      )}
    </Box>
  );

  // Render history tab
  const renderHistoryTab = () => (
    <Box>
      <Stack spacing={2} mb={2}>
        {/* Filters */}
        <Paper sx={{ p: 2 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <FormControl size="small" sx={{ minWidth: 150 }}>
              <InputLabel>Employee</InputLabel>
              <Select
                value={filterSeller}
                label="Employee"
                onChange={(e) => setFilterSeller(e.target.value)}
              >
                <MenuItem value="">All Employees</MenuItem>
                {sellers.map((s) => (
                  <MenuItem key={s.id} value={s.id}>
                    {s.name}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <TextField
              size="small"
              type="date"
              label="From Date"
              InputLabelProps={{ shrink: true }}
              value={filterDateFrom}
              onChange={(e) => setFilterDateFrom(e.target.value)}
            />
            <TextField
              size="small"
              type="date"
              label="To Date"
              InputLabelProps={{ shrink: true }}
              value={filterDateTo}
              onChange={(e) => setFilterDateTo(e.target.value)}
            />
            <FormControl size="small" sx={{ minWidth: 150 }}>
              <InputLabel>Leave Type</InputLabel>
              <Select
                value={filterLeaveType}
                label="Leave Type"
                onChange={(e) => setFilterLeaveType(e.target.value)}
              >
                <MenuItem value="">All Types</MenuItem>
                {LEAVE_TYPES.map((x) => (
                  <MenuItem key={x.value} value={x.value}>
                    {x.label}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <Button variant="outlined" onClick={() => loadHistory()} sx={{ alignSelf: 'center' }}>
              Filter
            </Button>
          </Stack>
        </Paper>

        {/* Summary Stats */}
        <Grid container spacing={2}>
          <Grid item xs={12} sm={6}>
            <Card sx={{ bgcolor: '#e3f2fd' }}>
              <CardContent>
                <Typography color="textSecondary" gutterBottom>
                  Total Off Days
                </Typography>
                <Typography variant="h6" fontWeight={700}>
                  {summaryStats.totalOffDays}
                </Typography>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} sm={6}>
            <Card sx={{ bgcolor: '#fff3e0' }}>
              <CardContent>
                <Typography color="textSecondary" gutterBottom>
                  Sick Days Used
                </Typography>
                <Typography variant="h6" fontWeight={700}>
                  {summaryStats.sickDaysUsed}
                </Typography>
              </CardContent>
            </Card>
          </Grid>
        </Grid>
      </Stack>

      {/* History Table */}
      <Stack direction="row" spacing={1} mb={2} justifyContent="flex-end">
        <ExportPdfButton tableId="history-table" filename="leave-history" title="Leave History" size="small" variant="outlined" />
      </Stack>
      {historyError ? (
        <LoadError what="leave history" error={historyError} onRetry={loadHistory} />
      ) : isMobile ? (
        <Stack spacing={1}>
          {historyLoading && historyRows.length === 0 && <Paper variant="outlined"><ListSkeleton rows={4} /></Paper>}
          {historyRows.map((r) => (
            <Paper key={r.id} variant="outlined" sx={{ p: 1.5 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                <Box>
                  <StaffName name={r.employee.name} employeeId={r.employee.id} sub={r.employee.code} bold />
                </Box>
                <Chip size="small" label={leaveTypeLabel(r.leaveType)} />
              </Stack>
              <Stack spacing={0.5} mt={1}>
                <Typography variant="caption" color="text.secondary">
                  Date: <Typography component="span" variant="caption" color="text.primary">{formatDate(r.date)}</Typography>
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Count: <Typography component="span" variant="caption" color="text.primary">{r.count}</Typography>
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Reason: <Typography component="span" variant="caption" color="text.primary">{r.reason || '—'}</Typography>
                </Typography>
              </Stack>
            </Paper>
          ))}
          {!historyLoading && historyRows.length === 0 && (
            <EmptyState title="No matching leave history" message="Nothing matches these filters. Widen the dates or clear the filters." />
          )}
        </Stack>
      ) : (
      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        <Table size="small" id="history-table">
          <TableHead>
            <TableRow>
              <TableCell>Employee</TableCell>
              <TableCell>Type</TableCell>
              <TableCell>Date</TableCell>
              <TableCell align="center">Count</TableCell>
              <TableCell>Reason</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {historyLoading && historyRows.length === 0 && <TableSkeleton cols={5} rows={5} />}
            {historyRows.map((r) => (
              <TableRow key={r.id} hover>
                <TableCell>
                  <StaffName name={r.employee.name} employeeId={r.employee.id} sub={r.employee.code} />
                </TableCell>
                <TableCell>{leaveTypeLabel(r.leaveType)}</TableCell>
                <TableCell>{formatDate(r.date)}</TableCell>
                <TableCell align="center">{r.count}</TableCell>
                <TableCell>
                  <Typography variant="caption">{r.reason || '—'}</Typography>
                </TableCell>
              </TableRow>
            ))}
            {!historyLoading && historyRows.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} sx={{ p: 0 }}>
                  <EmptyState title="No matching leave history" message="Nothing matches these filters. Widen the dates or clear the filters." />
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </Paper>
      )}
    </Box>
  );

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2}>
        <Typography variant="h5" fontWeight={700}>
          {t('leave.title')}
        </Typography>
        <Stack direction="row" spacing={1} alignItems="center">
          <PageHistoryButton />
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => { setOpenAdd(true); setErr(''); }}>
            {t('leave.submit')}
          </Button>
        </Stack>
      </Stack>

      {onlyRequest && (
        <Alert severity="info" sx={{ mb: 2 }}
          action={<Button color="inherit" size="small" onClick={() => { const p = new URLSearchParams(params); p.delete('request'); setParams(p, { replace: true }); }}>Show all</Button>}>
          Showing one leave request, opened from its task.
        </Alert>
      )}
      <Tabs value={tab} onChange={(_, v) => setTab(v as any)} sx={{ mb: 2 }}>
        <Tab value="all" label={t('leave.tabAll')} />
        <Tab value="pending" label={t('leave.tabPending')} />
        <Tab value="approved" label={t('leave.tabApproved')} />
        {isManager && <Tab value="schedule" label="Schedule" />}
        {isManager && <Tab value="history" label="History" />}
      </Tabs>

      {tab === 'schedule' ? (
        renderScheduleTab()
      ) : tab === 'history' ? (
        renderHistoryTab()
      ) : (
        <>
          <Stack direction="row" spacing={1} mb={2} alignItems="center" justifyContent="flex-end" flexWrap="wrap" useFlexGap>
            <SearchField value={query} onChange={setQuery}
              placeholder="Search person, leave type or reason" width={300} />
            {searching && (
              <Typography variant="caption" color="text.secondary">
                {filtered.length} of {byTab.length}
              </Typography>
            )}
            <ExportPdfButton tableId="leave-table" filename="leave-requests" title="Leave" size="small" variant="outlined" />
          </Stack>
          {leavesError ? (
            <LoadError what="leave requests" error={leavesError} onRetry={loadLeaves} />
          ) : isMobile ? (
          <Stack spacing={1}>
            {leavesLoading && filtered.length === 0 && <Paper variant="outlined"><ListSkeleton rows={4} /></Paper>}
            {mobilePg.pageRows.map((r) => (
              <Paper key={r.id} variant="outlined" sx={{ p: 1.5 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                  <Box>
                    {isManager && (
                      <>
                        <StaffName name={r.employee.name} employeeId={r.employee.id} sub={r.employee.code} bold />
                      </>
                    )}
                    <Typography variant={isManager ? 'caption' : 'body2'} fontWeight={isManager ? 400 : 700}
                      color={isManager ? 'text.secondary' : 'text.primary'} display="block">
                      {leaveTypeLabel(r.leaveType)}
                    </Typography>
                  </Box>
                  <Chip size="small" color={statusColor(r.status)} label={statusLabel(r.status)} />
                </Stack>
                <Stack spacing={0.5} mt={1}>
                  <Typography variant="caption" color="text.secondary">
                    {t('leave.colStart')}: <Typography component="span" variant="caption" color="text.primary">{formatDate(r.startDate)}</Typography>
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {t('leave.colEnd')}: <Typography component="span" variant="caption" color="text.primary">{formatDate(r.endDate)}</Typography>
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {t('leave.colDays')}: <Typography component="span" variant="caption" color="text.primary">{r.days}</Typography>
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {t('leave.colReason')}: <Typography component="span" variant="caption" color="text.primary">{r.reason || '—'}</Typography>
                  </Typography>
                  {r.rejectedReason && (
                    <Typography variant="caption" color="error" display="block">
                      {t('leave.rejectedPrefix')}{r.rejectedReason}
                    </Typography>
                  )}
                </Stack>
                <Stack direction="row" spacing={0.5} mt={1} alignItems="center" flexWrap="wrap">
                  {r.canDecide && r.status === 'pending' && (
                    <>
                      <Button size="small" color="success" startIcon={<CheckCircleIcon />}
                        onClick={() => handleApprove(r.id)}>
                        {t('leave.approve')}
                      </Button>
                      <Button size="small" color="error" startIcon={<CancelIcon />}
                        onClick={() => { setRejectId(r.id); setRejectReason(''); }}>
                        {t('leave.reject')}
                      </Button>
                    </>
                  )}
                  {(r.mine ?? !isManager) && r.status === 'pending' && (
                    <Button size="small" color="error" onClick={() => handleCancel(r.id)}>
                      {t('leave.cancel')}
                    </Button>
                  )}
                  <LeaveTaskLink task={r.linkedTask} />
                  {r.approvedBy && (
                    <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center' }}>
                      {t('leave.approvedBy')} <StaffName inline variant="caption" size={18} name={r.approvedBy.name} userId={r.approvedBy.id} />
                    </Typography>
                  )}
                  <Tooltip title="Files">
                    <IconButton size="small" aria-label="Files" onClick={() => setFilesFor(r)}><AttachFileIcon fontSize="small" /></IconButton>
                  </Tooltip>
                </Stack>
              </Paper>
            ))}
            {!leavesLoading && filtered.length === 0 && (byTab.length > 0 ? leaveNoMatch : leaveEmpty)}
            <TablePager {...mobilePg.pager} />
          </Stack>
          ) : (
          <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
            <Table size="small" id="leave-table">
              <TableHead>
                <TableRow>
                  {isManager && <TableCell>{t('leave.colEmployee')}</TableCell>}
                  <TableCell>{t('leave.colType')}</TableCell>
                  <TableCell>{t('leave.colStart')}</TableCell>
                  <TableCell>{t('leave.colEnd')}</TableCell>
                  <TableCell align="center">{t('leave.colDays')}</TableCell>
                  <TableCell>{t('leave.colReason')}</TableCell>
                  <TableCell>{t('leave.colStatus')}</TableCell>
                  <TableCell align="right">{t('leave.colAction')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {leavesLoading && filtered.length === 0 && <TableSkeleton cols={isManager ? 8 : 7} rows={5} />}
                {filtered.map((r) => (
                  <TableRow key={r.id} hover>
                    {isManager && (
                      <TableCell>
                        <StaffName name={r.employee.name} employeeId={r.employee.id} sub={r.employee.code} />
                      </TableCell>
                    )}
                    <TableCell>{leaveTypeLabel(r.leaveType)}</TableCell>
                    <TableCell>{formatDate(r.startDate)}</TableCell>
                    <TableCell>{formatDate(r.endDate)}</TableCell>
                    <TableCell align="center">{r.days}</TableCell>
                    <TableCell>
                      <Typography variant="caption">{r.reason || '—'}</Typography>
                      {r.rejectedReason && (
                        <Typography variant="caption" color="error" display="block">
                          {t('leave.rejectedPrefix')}{r.rejectedReason}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      <Chip size="small" color={statusColor(r.status)} label={statusLabel(r.status)} />
                    </TableCell>
                    <TableCell align="right">
                      <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                        {r.canDecide && r.status === 'pending' && (
                          <>
                            <Button size="small" color="success" startIcon={<CheckCircleIcon />}
                              onClick={() => handleApprove(r.id)}>
                              {t('leave.approve')}
                            </Button>
                            <Button size="small" color="error" startIcon={<CancelIcon />}
                              onClick={() => { setRejectId(r.id); setRejectReason(''); }}>
                              {t('leave.reject')}
                            </Button>
                          </>
                        )}
                        {(r.mine ?? !isManager) && r.status === 'pending' && (
                          <Button size="small" color="error" onClick={() => handleCancel(r.id)}>
                            {t('leave.cancel')}
                          </Button>
                        )}
                        <LeaveTaskLink task={r.linkedTask} />
                        {r.approvedBy && (
                          <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center' }}>
                            {t('leave.approvedBy')} <StaffName inline variant="caption" size={18} name={r.approvedBy.name} userId={r.approvedBy.id} />
                          </Typography>
                        )}
                        <Tooltip title="Files">
                          <IconButton size="small" aria-label="Files" onClick={() => setFilesFor(r)}><AttachFileIcon fontSize="small" /></IconButton>
                        </Tooltip>
                      </Stack>
                    </TableCell>
                  </TableRow>
                ))}
                {!leavesLoading && filtered.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={isManager ? 8 : 7} sx={{ p: 0 }}>
                      {byTab.length > 0 ? leaveNoMatch : leaveEmpty}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </Paper>
          )}
        </>
      )}

      {/* Add Leave Dialog */}
      <Dialog open={openAdd} onClose={() => setOpenAdd(false)} maxWidth="sm" fullWidth>
        <DialogTitle>{t('leave.submit')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            {err && <Alert severity="error">{err}</Alert>}
            <FormControl fullWidth size="small">
              <InputLabel>{t('leave.colType')}</InputLabel>
              <Select value={leaveType} label={t('leave.colType')} onChange={(e) => setLeaveType(e.target.value)}>
                {LEAVE_TYPES.map((x) => (
                  <MenuItem key={x.value} value={x.value}>{x.label}</MenuItem>
                ))}
              </Select>
            </FormControl>
            <Stack direction="row" spacing={2}>
              <TextField fullWidth size="small" type="date" required label={t('leave.colStart')} InputLabelProps={{ shrink: true }}
                value={startDate} onChange={(e) => { setStartDate(e.target.value); setDateError(''); }} />
              <TextField fullWidth size="small" type="date" required label={t('leave.colEnd')} InputLabelProps={{ shrink: true }}
                value={endDate} onChange={(e) => { setEndDate(e.target.value); setDateError(''); }}
                inputProps={{ min: startDate || undefined }} error={!!dateError} helperText={dateError || undefined} />
            </Stack>
            {startDate && endDate && (
              <Typography variant="body2" color="text.secondary">
                {t('leave.totalDays')} {calcDays()} {t('leave.days')}
              </Typography>
            )}
            <TextField fullWidth size="small" multiline rows={2} label={t('leave.reasonOpt')}
              value={reason} onChange={(e) => setReason(e.target.value)} />
            <PendingAttachments files={leaveFiles} onChange={setLeaveFiles}
              label={leaveType === 'sick' ? 'Files - e.g. a medical certificate' : 'Files (optional)'} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpenAdd(false)}>{t('common.cancel')}</Button>
          <Button variant="contained" onClick={handleSubmit} disabled={saving}>
            {saving ? t('leave.submitting') : t('leave.submit')}
          </Button>
        </DialogActions>
      </Dialog>

      {/* A leave's files - the certificate behind a sick leave, viewable by whoever approves it */}
      <Dialog open={!!filesFor} onClose={() => setFilesFor(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Leave files</DialogTitle>
        <DialogContent dividers>
          {filesFor && (
            <>
              <StaffName name={filesFor.employee?.name} employeeId={filesFor.employee?.id}
                sub={`${leaveTypeLabel(filesFor.leaveType)} · ${formatDate(filesFor.startDate)} - ${formatDate(filesFor.endDate)}`} />
              <Box mt={1.5}><Attachments entity="leave_request" id={filesFor.id} label="Files" /></Box>
            </>
          )}
        </DialogContent>
        <DialogActions><Button onClick={() => setFilesFor(null)}>Close</Button></DialogActions>
      </Dialog>

      {/* Reject Dialog */}
      <Dialog open={!!rejectId} onClose={() => setRejectId(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('leave.rejectTitle')}</DialogTitle>
        <DialogContent>
          <TextField fullWidth size="small" multiline rows={2} label={t('leave.reasonOpt')} sx={{ mt: 1 }}
            value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRejectId(null)}>{t('common.cancel')}</Button>
          <Button color="error" variant="contained" onClick={handleReject} disabled={saving}>{t('leave.reject')}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
