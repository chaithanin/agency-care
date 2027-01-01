import { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import {
  Box, Paper, Stack, Typography, Chip, Button, IconButton, Divider, TextField,
  Dialog, DialogTitle, DialogContent, DialogActions, Alert, Link,
  Table, TableHead, TableBody, TableRow, TableCell, MenuItem, Grid, useMediaQuery, Tooltip,
} from '@mui/material';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import AddIcon from '@mui/icons-material/Add';
import RefreshIcon from '@mui/icons-material/Refresh';
import CheckIcon from '@mui/icons-material/Check';
import CloseIcon from '@mui/icons-material/Close';
import SendIcon from '@mui/icons-material/Send';
import InsertDriveFileIcon from '@mui/icons-material/InsertDriveFile';
import ZoomInIcon from '@mui/icons-material/ZoomIn';
import ZoomOutIcon from '@mui/icons-material/ZoomOut';
import FileDownloadIcon from '@mui/icons-material/FileDownload';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { useRealtime } from '../realtime/realtime';
import RequestHelpDialog from '../components/RequestHelpDialog';
import AuthImg from '../components/AuthImg';
import { statusColor } from '../utils/status';
import { ADMIN_ROLES, can } from '../auth/roleAccess';
import { formatDate, formatDateTime } from '../utils/format';
import EmptyState from '../components/EmptyState';
import FromToDates from '../components/FromToDates';
import LoadError from '../components/LoadError';
import { ListSkeleton, TableSkeleton } from '../components/Skeletons';
import { confirmAction } from '../components/confirm';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import TablePager from '../components/TablePager';
import SearchField, { useTextFilter } from '../components/SearchField';
import { toast } from '../components/toast';
import StaffName from '../components/StaffName';
import { telHref } from '../utils/agencyRequests';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';
import { NO_DATES, chosenDates, datesApply, datesParams, type FromTo } from '../utils/listFilters';
import { ExportOnly, useCanExport, EXPORT_REFUSAL } from '../auth/exportAccess';

interface HelpEvent { id: string; type: string; message?: string; actorId?: string | null; actorName?: string; createdAt: string }
interface HelpAttachment { path: string; name: string; type?: string | null; size?: number | null }
interface HelpRequest {
  id: string; requestNo: string; category: string; priority: string; status: string;
  subject: string; description?: string;
  requesterId?: string; requesterName?: string; acceptedByName?: string | null; agencyName?: string | null;
  slaDueAt?: string | null; createdAt: string; overdue?: boolean;
  attachments?: HelpAttachment[];
  events?: HelpEvent[];
  // complaint only (FRS 2026-10-19)
  complaintSubject?: string | null; incidentDate?: string | null;
  outcome?: string | null; outcomeNote?: string | null;
  outcomeByName?: string | null; outcomeAt?: string | null;
  /** The management task opened for it (owner, 2026-11-30). Null for requests made before that. */
  linkedTask?: { id: string; title: string; status: string } | null;
  /** General Request Support (2026-12-15): a type a manager added, and who to contact at the agency. */
  requestTypeName?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
}

/** The task's status in the Management module's own words. */
const TASK_STATUS_TEXT: Record<string, string> = {
  pending: 'Not started', in_progress: 'In progress', waiting: 'Waiting for info',
  submitted: 'Waiting for approval', done: 'Completed', cancelled: 'Cancelled', overdue: 'Overdue',
};
const OPEN_STATUSES = ['pending', 'accepted', 'in_progress', 'waiting'];

/**
 * What a complaint's stage is called, in the FRS's words, from the status we actually store
 * (the owner chose to map rather than add statuses, 2026-10-19). "Reviewed" is not a status: it is
 * an outcome having been recorded, because deciding what happened and finishing the work that
 * follows are two different events.
 */
const complaintStage = (status: string, outcome?: string | null) => {
  if (status === 'cancelled') return 'Cancelled';
  if (status === 'rejected') return 'Rejected';
  if (status === 'completed') return outcome ? 'Reviewed · Closed' : 'Closed';
  if (outcome) return 'Reviewed · action in progress';
  if (status === 'waiting') return 'Need More Information';
  if (status === 'accepted' || status === 'in_progress') return 'Under Review';
  return 'Submitted';
};

const OUTCOME_LABEL: Record<string, string> = {
  substantiated: 'Substantiated — the facts bear it out',
  unsubstantiated: 'Unsubstantiated — the facts do not bear it out',
  inconclusive: 'Inconclusive — not provable either way',
};
const isImg = (t?: string | null) => /^image\//.test(t ?? '');
const isPdf = (t?: string | null, name?: string) => (t ?? '') === 'application/pdf' || /\.pdf$/i.test(name ?? '');

const STATUS_LABEL: Record<string, string> = { in_progress: 'On Process', completed: 'Done' };
const label = (s: string) => STATUS_LABEL[s] ?? (s ?? '').replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());

export default function HelpRequestsPage() {
  const { user } = useAuth();
  const canExport = useCanExport();
  const isMobile = useMediaQuery('(max-width:600px)');
  const isHandler = ['closer', 'manager', 'admin', 'super_admin'].includes(user?.role ?? '');
  const [sp, setSp] = useSearchParams();
  const [rows, setRows] = useState<HelpRequest[]>([]);
  const [counts, setCounts] = useState({ pending: 0, inProgress: 0, completed: 0, urgent: 0, overdue: 0, undecided: 0 });
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [err, setErr] = useState('');
  const categoryFilter = sp.get('category') ?? '';
  const isComplaintView = categoryFilter === 'complaint';
  const isOutcomeManager = can(user, ADMIN_ROLES);
  const [outcomeFor, setOutcomeFor] = useState<HelpRequest | null>(null);
  const [outcomeChoice, setOutcomeChoice] = useState('');
  const [outcomeNote, setOutcomeNote] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  // + Add in the page bar opens the form (`?new=1`, owner 2026-12-29); the address is put back without it
  useEffect(() => {
    if (sp.get('new') !== '1') return;
    setCreateOpen(true);
    const rest = new URLSearchParams(sp); rest.delete('new');
    setSp(rest, { replace: true });
  }, [sp, setSp]);
  // The request opened here is a step of the history (only its id is kept): Back from its task comes
  // back to it, Back with it open closes it. One a link opened (`?id=`) shows on the link's own entry.
  const [detailId, setDetailId, setDetailIdHere] = usePageState<string | null>('helpRequests.open', null, { step: true });
  const [detail, setDetail] = useState<HelpRequest | null>(null);
  const [comment, setComment] = useState('');
  const [rejectFor, setRejectFor] = useState<HelpRequest | null>(null);
  // attachment lightbox — images (zoomable) + PDFs (inline), loaded as an authed blob
  const [lightbox, setLightbox] = useState<{ url: string; name: string; kind: 'image' | 'pdf' } | null>(null);
  const [zoom, setZoom] = useState(1);
  const openImage = async (apiPath: string, name: string, kind: 'image' | 'pdf' = 'image') => {
    try {
      const r = await api.get(apiPath, { responseType: 'blob' });
      setZoom(1);
      setLightbox({ url: URL.createObjectURL(r.data as Blob), name, kind });
    } catch (e) { toast.error(errMsg(e)); }
  };
  const closeLightbox = () => { if (lightbox) URL.revokeObjectURL(lightbox.url); setLightbox(null); };
  const [rejectReason, setRejectReason] = useState('');
  const statusFilter = sp.get('status') ?? '';

  // #40: the day a request was made, From–To. The list is the newest 200 at most, so the dates are
  // asked of the server, and the counters above count the same dates.
  const [dates, setDates] = usePageState<FromTo>('helpRequests.dates', NO_DATES);
  const range = chosenDates(dates);
  const daysKey = JSON.stringify(datesParams(range));

  const load = useCallback(() => {
    setLoading(true); setLoadError('');
    const days = JSON.parse(daysKey) as Record<string, string>;
    const params: Record<string, string> = { ...days };
    if (statusFilter) params.status = statusFilter;
    // FRS 2026-10-19 §2: the three menu entries may share one page, filtered by type. Complaint
    // Management is this page with ?category=complaint.
    if (categoryFilter) params.category = categoryFilter;
    // dashboard counters are secondary — a failure there must not blank the list
    api.get('/help-requests/dashboard', { params: { ...days, ...(categoryFilter ? { category: categoryFilter } : {}) } })
      .then((r) => setCounts(r.data)).catch(() => {});
    api.get<HelpRequest[]>('/help-requests', { params })
      .then((r) => setRows(r.data ?? []))
      .catch((e) => setLoadError(errMsg(e)))
      .finally(() => setLoading(false));
  }, [statusFilter, categoryFilter, daysKey]);
  useEffect(() => { load(); }, [load]);
  useRealtime(['help_requests'], () => load());
  // The status chips narrow by status; this narrows by text, and it runs before paging so it looks
  // through every request the status filter left, not only the page on screen.
  const { query, setQuery, filter, active: searching } = useTextFilter<HelpRequest>(
    (r) => [r.requestNo, r.subject, r.description, r.category, r.priority, label(r.status),
      r.requesterName, r.acceptedByName, r.agencyName], '', 'helpRequests.q',
  );
  const shown = filter(rows);
  const pg = usePagination(shown, 'help-requests');
  const clearStatusFilter = () => { const n = new URLSearchParams(sp); n.delete('status'); setSp(n, { replace: true }); };

  // deep link ?id=... opens the detail
  const openId = sp.get('id');
  const readDetail = useCallback(async (id: string) => {
    try { const { data } = await api.get<HelpRequest>(`/help-requests/${id}`); setDetail(data); }
    // it cannot be shown: closed where it is, the browser is not stepped Back on its own
    catch (e) { setErr(errMsg(e)); setDetailIdHere(null); }
  }, [setDetailIdHere]);
  // read when it opens, and again when Back or Forward brings it back
  useEffect(() => { setDetail(null); if (detailId) void readDetail(detailId); }, [detailId, readDetail]);
  const openDetail = (id: string) => setDetailId(id);
  useEffect(() => { if (openId) setDetailIdHere(openId); }, [openId]); // eslint-disable-line react-hooks/exhaustive-deps

  const closeDetail = () => {
    setDetailId(null); setComment('');
    if (sp.has('id')) { const n = new URLSearchParams(sp); n.delete('id'); setSp(n, { replace: true }); }
  };

  const act = async (fn: () => Promise<unknown>) => {
    try { await fn(); load(); if (detail) await readDetail(detail.id); }
    catch (e) { setErr(errMsg(e)); }
  };
  const accept = (r: HelpRequest) => act(() => api.post(`/help-requests/${r.id}/accept`));
  const setStatus = async (r: HelpRequest, status: string) => {
    if (status === 'cancelled' && !(await confirmAction({
      title: 'Cancel this help request?', message: 'The request will be closed without being handled.',
      confirmLabel: 'Cancel request', cancelLabel: 'Keep request', destructive: true,
    }))) return;
    return act(() => api.patch(`/help-requests/${r.id}/status`, { status }));
  };
  const doReject = () => {
    if (!rejectFor || !rejectReason.trim()) return;
    const r = rejectFor;
    act(() => api.post(`/help-requests/${r.id}/reject`, { reason: rejectReason }));
    setRejectFor(null); setRejectReason('');
  };
  // Older requests have no task: Management can open one by hand (new requests get one by themselves).
  const createTask = (r: HelpRequest) => act(() => api.post(`/help-requests/${r.id}/task`));
  const sendComment = () => {
    if (!detail || !comment.trim()) return;
    act(() => api.post(`/help-requests/${detail.id}/comments`, { message: comment })).then(() => setComment(''));
  };

  // #15 — CSV export incl. Description / Category / Priority / Status / Assigned To
  const exportCsv = () => {
    const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const head = ['Request No', 'Subject', 'Description', 'Category', 'Priority', 'Status', 'Requester', 'Assigned To', 'Agency', 'Created'];
    // The file follows the search as well as the status chips. A screen showing 4 requests and a
    // file holding 180 is the same fault that was fixed on the Activity Report export.
    const lines = shown.map((r) => [
      r.requestNo, r.subject, r.description ?? '', r.category, r.priority, STATUS_LABEL[r.status] ?? r.status,
      r.requesterName ?? '', r.acceptedByName ?? '', r.agencyName ?? '',
      r.createdAt ? new Date(r.createdAt).toLocaleString() : '',
    ].map(esc).join(','));
    const csv = '﻿' + [head.join(','), ...lines].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a'); a.href = url; a.download = 'help-requests.csv'; a.click(); URL.revokeObjectURL(url);
  };

  const Widget = ({ label: l, value, color }: { label: string; value: number; color: string }) => (
    <Grid item xs={6} sm={3}>
      <Paper variant="outlined" sx={{ p: 1.5, borderLeft: `4px solid ${color}` }}>
        <Typography variant="h5" fontWeight={800}>{value}</Typography>
        <Typography variant="caption" color="text.secondary">{l}</Typography>
      </Paper>
    </Grid>
  );

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
        <Stack direction="row" spacing={1} alignItems="center">
          <HelpOutlineIcon color="primary" />
          <Typography variant="h5" fontWeight={800} sx={{ fontSize: { xs: '1.05rem', md: '1.5rem' } }}>{isComplaintView ? 'Complaint Management' : 'Help Requests'}</Typography>
        </Stack>
        <Stack direction="row" spacing={1}>
          <PageHistoryButton />
          <Button size="small" startIcon={<RefreshIcon />} onClick={load}>Refresh</Button>
          <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => setCreateOpen(true)}>Request Help</Button>
        </Stack>
      </Stack>

      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      {/* Dashboard widget */}
      <Grid container spacing={1.5} mb={2}>
        <Widget label="Pending" value={counts.pending} color="#F59E0B" />
        <Widget label="In Progress" value={counts.inProgress} color="#0369A1" />
        <Widget label="Completed" value={counts.completed} color="#22C55E" />
        <Widget label="Urgent" value={counts.urgent} color="#EF4444" />
        {/* FRS §5, placed here rather than on the Assessment Dashboard (owner, 2026-10-19): an
            overdue complaint read next to a star average would put back together the two things
            the spec asks to keep apart. */}
        {isComplaintView && <Widget label="Over SLA" value={counts.overdue} color="#B91C1C" />}
        {isComplaintView && <Widget label="No finding yet" value={counts.undecided} color="#7C3AED" />}
      </Grid>
      {isComplaintView && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: -1.5, mb: 2 }}>
          Over SLA counts open complaints past their deadline, measured in clock time — not working
          hours. "No finding yet" is the queue a manager owes a decision on.
        </Typography>
      )}

      {/* Status filter */}
      <Stack direction="row" spacing={0.7} flexWrap="wrap" useFlexGap mb={2}>
        {['', 'pending', 'accepted,in_progress,waiting', 'completed', 'rejected,cancelled'].map((s) => (
          <Chip key={s || 'all'} size="small" label={s ? label(s.split(',')[0]) + (s.includes(',') ? '…' : '') : 'All'}
            color={statusFilter === s ? 'primary' : 'default'} variant={statusFilter === s ? 'filled' : 'outlined'}
            onClick={() => { const n = new URLSearchParams(sp); if (s) n.set('status', s); else n.delete('status'); setSp(n, { replace: true }); }} />
        ))}
        <Box flexGrow={1} />
        <FromToDates what="Made" value={dates} onChange={setDates} backwards={range === 'backwards'} />
        <SearchField value={query} onChange={setQuery}
          placeholder="Search no., subject, requester or agency" width={320} />
        {searching && (
          <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center' }}>
            {shown.length} of {rows.length}
          </Typography>
        )}
        <ExportOnly><Button size="small" variant="outlined" onClick={exportCsv} disabled={!shown.length}>Export CSV</Button></ExportOnly>
      </Stack>

      <Paper>
        {loadError ? (
          <Box sx={{ px: 2, py: 0.5 }}><LoadError what="help requests" error={loadError} onRetry={load} /></Box>
        ) : loading ? (
          isMobile ? <ListSkeleton rows={5} /> : (
            <Table size="small"><TableBody><TableSkeleton cols={8} rows={6} /></TableBody></Table>
          )
        ) : rows.length === 0 ? (
          datesApply(range) ? (
            <EmptyState title="No help requests on these dates" message="No request was made between these dates. Choose other dates or clear them.">
              <Button size="small" sx={{ mt: 1 }} onClick={() => setDates(NO_DATES)}>Clear the dates</Button>
            </EmptyState>
          ) : statusFilter ? (
            <EmptyState title="No matching help requests" message="No requests have this status. Clear the filter to see all requests.">
              <Button size="small" sx={{ mt: 1 }} onClick={clearStatusFilter}>Clear filter</Button>
            </EmptyState>
          ) : (
            <EmptyState title="No help requests yet" message="Need a hand from a closer or manager? Send a help request."
              createLabel="Request Help" onCreate={() => setCreateOpen(true)} />
          )
        ) : shown.length === 0 ? (
          // There ARE requests — none match what was typed. Saying "no help requests yet" here
          // would be a lie, and an empty table says nothing at all.
          <EmptyState title={`No request matches “${query}”`}
            message="The search looks at request number, subject, description, requester, assignee and agency.">
            <Button size="small" sx={{ mt: 1 }} onClick={() => setQuery('')}>Clear search</Button>
          </EmptyState>
        ) : isMobile ? (
          <Stack spacing={1} sx={{ p: 1 }}>
            {pg.pageRows.map((r) => (
              <Paper key={r.id} variant="outlined" sx={{ p: 1.5, cursor: 'pointer' }} onClick={() => openDetail(r.id)}>
                <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="body2" fontWeight={700} noWrap>{r.subject}</Typography>
                    <Typography variant="caption" color="text.secondary">{r.requestNo} · <StaffName name={r.requesterName} userId={r.requesterId} inline variant="caption" size={18} />{r.agencyName ? ` · ${r.agencyName}` : ''}</Typography>
                  </Box>
                  <Chip size="small" color={statusColor(r.priority, 'priority')} label={r.priority} />
                </Stack>
                <Stack direction="row" spacing={0.5} mt={1} flexWrap="wrap" useFlexGap>
                  <Chip size="small" color={statusColor(r.status)} label={label(r.status)} />
                  <Chip size="small" variant="outlined" label={label(r.category)} />
                  {r.overdue && <Chip size="small" color="error" label="SLA overdue" />}
                </Stack>
              </Paper>
            ))}
            <TablePager {...pg.pager} />
          </Stack>
        ) : (
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>No.</TableCell><TableCell>Subject</TableCell><TableCell>From</TableCell>
                  <TableCell>Agency</TableCell><TableCell>Category</TableCell><TableCell align="center">Priority</TableCell>
                  <TableCell align="center">Status</TableCell><TableCell align="center">Action</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {pg.pageRows.map((r) => (
                  <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => openDetail(r.id)}>
                    <TableCell><Typography variant="caption" fontWeight={700} color="primary">{r.requestNo}</Typography></TableCell>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600} noWrap sx={{ maxWidth: 240 }}>{r.subject}</Typography>
                      {r.overdue && <Chip size="small" color="error" label="SLA overdue" sx={{ height: 16, fontSize: 9 }} />}
                    </TableCell>
                    <TableCell><StaffName name={r.requesterName} userId={r.requesterId} variant="caption" size={20} /></TableCell>
                    <TableCell><Typography variant="caption">{r.agencyName ?? '-'}</Typography></TableCell>
                    <TableCell><Typography variant="caption">{label(r.category)}</Typography></TableCell>
                    <TableCell align="center"><Chip size="small" color={statusColor(r.priority, 'priority')} label={r.priority} /></TableCell>
                    <TableCell align="center"><Chip size="small" color={statusColor(r.status)} label={label(r.status)} /></TableCell>
                    <TableCell align="center" onClick={(e) => e.stopPropagation()}>
                      {isHandler && r.status === 'pending' ? (
                        <Stack direction="row" spacing={0.5} justifyContent="center">
                          <Tooltip title="Accept"><IconButton size="small" color="success" aria-label="Accept request" onClick={() => accept(r)}><CheckIcon fontSize="small" /></IconButton></Tooltip>
                          <Tooltip title="Reject"><IconButton size="small" color="error" aria-label="Reject request" onClick={() => { setRejectReason(''); setRejectFor(r); }}><CloseIcon fontSize="small" /></IconButton></Tooltip>
                        </Stack>
                      ) : <Typography variant="caption" color="text.disabled">—</Typography>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <TablePager {...pg.pager} />
          </Box>
        )}
      </Paper>

      {/* Detail + timeline */}
      <Dialog open={!!detailId && !!detail} onClose={closeDetail} maxWidth="sm" fullWidth>
        {detail && (
          <>
            <DialogTitle sx={{ pb: 1 }}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                <Typography variant="h6" fontWeight={800}>{detail.subject}</Typography>
                <Chip size="small" color={statusColor(detail.priority, 'priority')} label={detail.priority} />
                <Chip size="small" color={statusColor(detail.status)} label={label(detail.status)} />
              </Stack>
              <Typography variant="caption" color="text.secondary">
                {detail.requestNo} · <StaffName name={detail.requesterName} userId={detail.requesterId} inline variant="caption" size={18} />{detail.agencyName ? ` · ${detail.agencyName}` : ''} · {label(detail.category)}{detail.requestTypeName ? ` · ${detail.requestTypeName}` : ''}
              </Typography>
            </DialogTitle>
            <DialogContent dividers>
              {detail.category === 'complaint' && (
                <Box sx={{ mb: 2 }}>
                  <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center" mb={1}>
                    <Chip size="small" color="warning" label={complaintStage(detail.status, detail.outcome)} />
                    {detail.incidentDate && (
                      <Typography variant="caption" color="text.secondary">
                        Happened {formatDate(detail.incidentDate)} · reported {formatDate(detail.createdAt)}
                      </Typography>
                    )}
                    {detail.complaintSubject && (
                      <Chip size="small" variant="outlined" label={`about ${detail.complaintSubject === 'agency' ? 'an agency' : 'a customer'}`} />
                    )}
                  </Stack>

                  {/* The reported account and the finding are shown as two separate things, which is
                      the point the FRS makes hardest: an allegation must not read as a fact. */}
                  {detail.outcome ? (
                    <Alert severity={detail.outcome === 'substantiated' ? 'error' : detail.outcome === 'unsubstantiated' ? 'success' : 'info'}>
                      <b>{OUTCOME_LABEL[detail.outcome] ?? detail.outcome}</b>
                      {detail.outcomeNote && <Box sx={{ mt: 0.5, whiteSpace: 'pre-wrap' }}>{detail.outcomeNote}</Box>}
                      <Typography variant="caption" display="block" sx={{ mt: 0.5 }}>
                        Recorded by {detail.outcomeByName ?? 'a manager'}
                        {detail.outcomeAt ? ` · ${formatDate(detail.outcomeAt)}` : ''}
                      </Typography>
                    </Alert>
                  ) : (
                    <Alert severity="info">
                      No finding recorded yet. What follows is what was reported, not what has been
                      established.
                    </Alert>
                  )}
                </Box>
              )}
              {(detail.contactName || detail.contactPhone) && (
                <Typography variant="body2" sx={{ mb: 1 }}>
                  <b>Contact:</b> {detail.contactName}{detail.contactName && detail.contactPhone ? ' · ' : ''}
                  {detail.contactPhone && (telHref(detail.contactPhone)
                    ? <a href={telHref(detail.contactPhone)!}>{detail.contactPhone}</a>
                    : detail.contactPhone)}
                </Typography>
              )}
              {detail.description && <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', mb: 2 }}>{detail.description}</Typography>}

              {/* The Management task opened for this request - both pages link to each other. */}
              {detail.linkedTask ? (
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
                  <Typography variant="body2" color="text.secondary">Linked task:</Typography>
                  <Link component={RouterLink} to={`/management/tasks/${detail.linkedTask.id}`} variant="body2" fontWeight={700}>
                    {detail.linkedTask.title}
                  </Link>
                  <Chip size="small" variant="outlined" label={TASK_STATUS_TEXT[detail.linkedTask.status] ?? label(detail.linkedTask.status)} />
                </Stack>
              ) : isOutcomeManager && OPEN_STATUSES.includes(detail.status) && (
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
                  <Typography variant="body2" color="text.secondary">No management task yet.</Typography>
                  <Button size="small" variant="outlined" onClick={() => createTask(detail)}>Create task</Button>
                </Stack>
              )}

              {(detail.attachments?.length ?? 0) > 0 && (
                <Box sx={{ mb: 2 }}>
                  <Typography variant="caption" color="text.secondary" fontWeight={700}>Attachments</Typography>
                  <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1} sx={{ mt: 0.5 }}>
                    {detail.attachments!.map((f) => {
                      // path relative to api baseURL — โหลดผ่าน axios (แนบ token) ไม่ใช่ <img> ตรงๆ
                      const apiPath = `/help-requests/${detail.id}/attachment?path=${encodeURIComponent(f.path)}`;
                      const download = async () => {
                        try {
                          const r = await api.get(apiPath, { responseType: 'blob' });
                          const u = URL.createObjectURL(r.data as Blob);
                          const a = document.createElement('a'); a.href = u; a.download = f.name; a.click();
                          URL.revokeObjectURL(u);
                        } catch (e) { toast.error(errMsg(e)); }
                      };
                      return (
                        <Paper key={f.path} variant="outlined" onClick={() => (isImg(f.type) ? openImage(apiPath, f.name, 'image') : isPdf(f.type, f.name) ? openImage(apiPath, f.name, 'pdf') : canExport ? download() : toast.info(EXPORT_REFUSAL))}
                          sx={{ width: 96, p: 0.5, textAlign: 'center', cursor: 'pointer', color: 'inherit' }}>
                          <Box sx={{ height: 56, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderRadius: 1, mb: 0.3 }}>
                            {isImg(f.type)
                              ? <AuthImg path={apiPath} alt={f.name} sx={{ maxWidth: '100%', maxHeight: 56, objectFit: 'cover' }} />
                              : <InsertDriveFileIcon color="action" />}
                          </Box>
                          <Typography variant="caption" noWrap display="block" title={f.name}>{f.name}</Typography>
                        </Paper>
                      );
                    })}
                  </Stack>
                </Box>
              )}

              {isHandler && (
                <Stack direction="row" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
                  {detail.status === 'pending' && (
                    <>
                      <Button size="small" variant="contained" color="success" startIcon={<CheckIcon />} onClick={() => accept(detail)}>Accept</Button>
                      <Button size="small" variant="outlined" color="error" startIcon={<CloseIcon />} onClick={() => { setRejectReason(''); setRejectFor(detail); }}>Reject</Button>
                    </>
                  )}
                  {['pending', 'accepted', 'in_progress', 'waiting'].includes(detail.status) && (
                    <>
                      {detail.status !== 'in_progress' && (
                        <Button size="small" variant="outlined" color="info" onClick={() => setStatus(detail, 'in_progress')}>On Process</Button>
                      )}
                      <Button size="small" variant="contained" color="primary" onClick={() => setStatus(detail, 'completed')}>Done</Button>
                      <TextField select size="small" label="More" value="" onChange={(e) => setStatus(detail, e.target.value)} sx={{ minWidth: 120 }}>
                        <MenuItem value="waiting">Waiting</MenuItem>
                        <MenuItem value="cancelled">Cancelled</MenuItem>
                      </TextField>
                    </>
                  )}
                </Stack>
              )}

              <Divider sx={{ my: 1 }}><Typography variant="caption" color="text.secondary">Activity Timeline</Typography></Divider>
              <Stack spacing={1}>
                {(detail.events ?? []).map((ev) => (
                  <Stack key={ev.id} direction="row" spacing={1}>
                    <Typography variant="caption" color="text.secondary" sx={{ minWidth: 96 }}>
                      {formatDateTime(ev.createdAt)}
                    </Typography>
                    <Box>
                      <Typography variant="body2">{ev.message || label(ev.type)}</Typography>
                      {ev.actorName && <StaffName name={ev.actorName} userId={ev.actorId} variant="caption" color="text.disabled" size={18} />}
                    </Box>
                  </Stack>
                ))}
              </Stack>

              <Stack direction="row" spacing={1} mt={2}>
                <TextField size="small" fullWidth placeholder="Add a comment…" value={comment} onChange={(e) => setComment(e.target.value)} />
                <Button size="small" variant="contained" endIcon={<SendIcon />} onClick={sendComment} disabled={!comment.trim()}>Send</Button>
              </Stack>
            </DialogContent>
            <DialogActions>
              {detail.category === 'complaint' && isOutcomeManager
                && detail.status !== 'cancelled' && detail.status !== 'rejected' && (
                <Button
                  variant="contained" color="warning"
                  onClick={() => { setOutcomeFor(detail); setOutcomeChoice(detail.outcome ?? ''); setOutcomeNote(detail.outcomeNote ?? ''); }}
                >
                  {detail.outcome ? 'Change the finding' : 'Record the finding'}
                </Button>
              )}
              {detail.status !== 'completed' && detail.status !== 'cancelled' && detail.requesterName === user?.name && (
                <Button color="warning" onClick={() => setStatus(detail, 'cancelled')}>Cancel Request</Button>
              )}
              <Button onClick={closeDetail}>Close</Button>
            </DialogActions>
          </>
        )}
      </Dialog>

      {/* Reject reason */}
      <Dialog open={!!rejectFor} onClose={() => setRejectFor(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Reject Request</DialogTitle>
        <DialogContent>
          <TextField autoFocus fullWidth size="small" multiline minRows={2} label="Reason *" value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)} sx={{ mt: 1 }} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRejectFor(null)}>Cancel</Button>
          <Button variant="contained" color="error" onClick={doReject} disabled={!rejectReason.trim()}>Reject</Button>
        </DialogActions>
      </Dialog>

      {/* Record the finding (FRS FR-07) */}
      <Dialog open={!!outcomeFor} onClose={() => setOutcomeFor(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Record the finding</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            This is what you found, which is kept apart from what was reported. The report itself is
            never rewritten.
          </Typography>
          <TextField
            select fullWidth size="small" label="Outcome" value={outcomeChoice}
            onChange={(e) => setOutcomeChoice(e.target.value)}
          >
            {Object.entries(OUTCOME_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
          </TextField>
          <TextField
            fullWidth size="small" multiline minRows={3} label="Note" sx={{ mt: 2 }}
            value={outcomeNote} onChange={(e) => setOutcomeNote(e.target.value)}
          />
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
            Recording a finding does not close the complaint — close it separately when the action
            it calls for is done.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOutcomeFor(null)}>Cancel</Button>
          <Button
            variant="contained" disabled={!outcomeChoice}
            onClick={async () => {
              if (!outcomeFor) return;
              try {
                await api.patch(`/help-requests/${outcomeFor.id}/outcome`, { outcome: outcomeChoice, outcomeNote });
                toast.success('Finding recorded');
                setOutcomeFor(null); closeDetail(); load();
              } catch (e) { toast.error(errMsg(e)); }
            }}
          >
            Save the finding
          </Button>
        </DialogActions>
      </Dialog>

      <RequestHelpDialog open={createOpen} onClose={() => setCreateOpen(false)} onCreated={load} />

      {/* Image lightbox — zoomable popup for image attachments */}
      <Dialog open={!!lightbox} onClose={closeLightbox} maxWidth="lg" fullWidth
        PaperProps={{ sx: { bgcolor: 'rgba(15,18,25,0.96)' } }}>
        <Stack direction="row" alignItems="center" sx={{ p: 1, color: '#fff' }}>
          <Typography variant="body2" noWrap sx={{ flexGrow: 1, pl: 1 }}>{lightbox?.name}</Typography>
          {lightbox?.kind === 'image' && <>
            <IconButton size="small" sx={{ color: '#fff' }} aria-label="Zoom out" title="Zoom out" onClick={() => setZoom((z) => Math.max(1, +(z - 0.5).toFixed(1)))} disabled={zoom <= 1}><ZoomOutIcon /></IconButton>
            <Typography variant="caption" sx={{ width: 44, textAlign: 'center' }}>{Math.round(zoom * 100)}%</Typography>
            <IconButton size="small" sx={{ color: '#fff' }} aria-label="Zoom in" title="Zoom in" onClick={() => setZoom((z) => Math.min(5, +(z + 0.5).toFixed(1)))} disabled={zoom >= 5}><ZoomInIcon /></IconButton>
          </>}
          {lightbox && canExport && (
            <Tooltip title="Download"><IconButton size="small" sx={{ color: '#fff' }} aria-label="Download attachment" component="a" href={lightbox.url} download={lightbox.name}><FileDownloadIcon /></IconButton></Tooltip>
          )}
          <Tooltip title="Close"><IconButton size="small" sx={{ color: '#fff' }} aria-label="Close preview" onClick={closeLightbox}><CloseIcon /></IconButton></Tooltip>
        </Stack>
        <Box sx={{ overflow: 'auto', maxHeight: '82vh', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', p: 1 }}>
          {lightbox?.kind === 'image' && (
            <Box component="img" src={lightbox.url} alt={lightbox.name}
              onClick={() => setZoom((z) => (z >= 5 ? 1 : +(z + 1).toFixed(1)))}
              sx={{ transform: `scale(${zoom})`, transformOrigin: 'top center', transition: 'transform 0.15s', cursor: zoom >= 5 ? 'zoom-out' : 'zoom-in', maxWidth: '100%' }} />
          )}
          {lightbox?.kind === 'pdf' && (
            <Box component="iframe" src={lightbox.url} title={lightbox.name} sx={{ width: '100%', height: '82vh', border: 0, bgcolor: '#fff', borderRadius: 1 }} />
          )}
        </Box>
      </Dialog>
    </Box>
  );
}
