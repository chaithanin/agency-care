import { useEffect, useState } from 'react';
import { Link as RouterLink, useNavigate, useParams } from 'react-router-dom';
import {
  Box, Typography, Paper, Button, Chip, Grid, Divider, TextField,
  IconButton, Select, MenuItem, FormControl, InputLabel, CircularProgress,
  Alert, Checkbox, FormControlLabel, Dialog, DialogTitle, DialogContent,
  DialogActions, List, ListItem, ListItemText, Avatar, Tooltip, Link, Stack,
} from '@mui/material';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import { useBackTo } from '../hooks/useBackTo';
import {
  ArrowBack, Edit, CheckCircle, FiberManualRecord, AttachFile,
  Send, PlayArrow,
} from '@mui/icons-material';
import { useT } from '../i18n';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { statusColor, statusLabel, type ChipColor } from '../utils/status';
import { formatDate, formatMoney } from '../utils/format';
import LoadError from '../components/LoadError';
import StaffName from '../components/StaffName';
import PrAttachmentList from '../components/PrAttachmentList';
import { staffPhotoFor, useStaffPhotos } from '../hooks/useStaffPhotos';
import { toast } from '../components/toast';
import { ADMIN_OR_CLOSER_ROLES, can } from '../auth/roleAccess';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';

type PrStatus = 'draft' | 'submitted' | 'waiting_approval' | 'approved' | 'purchasing' | 'ordered' | 'received' | 'completed' | 'cancelled' | 'rejected';

interface PrDetail {
  id: string;
  prNumber: string;
  title: string;
  department: string;
  prType: string;
  priority: string;
  status: PrStatus;
  description?: string;
  note?: string;
  budgetTotal?: number;
  dueDate?: string;
  createdAt: string;
  approvedAt?: string;
  closedAt?: string;
  cancelReason?: string;
  createdBy: { id: string; name: string };
  responsible?: { id: string; name: string; code: string };
  approver?: { id: string; name: string };
  items: { id: string; name: string; detail?: string; qty: number; unit?: string; budget?: number; neededBy?: string; itemCode?: string | null }[];
  comments: { id: string; message: string; createdAt: string; user: { id: string; name: string } }[];
  activities: { id: string; action: string; oldValue?: string; newValue?: string; note?: string; createdAt: string; user: { id: string; name: string } }[];
  checklists: { id: string; label: string; isDone: boolean; doneAt?: string }[];
  attachments: { id: string; fileName: string; fileUrl: string; mimeType?: string; createdAt: string }[];
  /** The Management task this PR opened (owner, 2026-11-30), or null. */
  linkedTask?: { id: string; title: string; status: string } | null;
  /**
   * What THIS viewer may decide, from the API's own rule (owner, 2026-12-01): nobody approves their
   * own PR, a closer only for people below a closer, a manager's PR by another manager.
   */
  decision?: { canApprove: boolean; canCancel: boolean; refusal: string | null };
}

/** The decisions the API guards: approve / reject by the rank rule, cancel by an approver (or the requester). */
const DECISIONS: PrStatus[] = ['approved', 'rejected'];

/** The next statuses this viewer may actually choose - the API refuses the others. */
function offeredStatuses(next: PrStatus[], decision?: PrDetail['decision']): PrStatus[] {
  return next.filter((s) => (DECISIONS.includes(s) ? !!decision?.canApprove : s === 'cancelled' ? !!decision?.canCancel : true));
}

const TASK_STATUS_TEXT: Record<string, string> = {
  pending: 'Not started', in_progress: 'In progress', waiting: 'Waiting',
  submitted: 'Waiting for review', done: 'Completed', cancelled: 'Cancelled', overdue: 'Overdue',
};

/** Draft and waiting-for-approval PRs may still get a task; after the decision there is nothing to act on. */
const TASK_OPEN_STATUSES: PrStatus[] = ['draft', 'submitted', 'waiting_approval'];

const STATUS_FLOW: PrStatus[] = ['draft', 'submitted', 'waiting_approval', 'approved', 'purchasing', 'ordered', 'received', 'completed'];

// Step colours for the progress stepper only (a visual timeline, not a status chip).
const STEP_COLORS: Record<string, string> = {
  draft: '#94A3B8', submitted: '#60A5FA', waiting_approval: '#FBBF24',
  approved: '#34D399', purchasing: '#818CF8', ordered: '#F472B6',
  received: '#2DD4BF', completed: '#22C55E',
};

// 'waiting_approval' is not in utils/status.ts yet — it means the same as pending_approval.
const prStatusColor = (s: string): ChipColor => (s === 'waiting_approval' ? 'warning' : statusColor(s));

const STATUS_LABELS: Record<string, string> = {
  draft: 'Draft', submitted: 'Submitted', waiting_approval: 'Pending Approval',
  approved: 'Approved', purchasing: 'Purchasing', ordered: 'Ordered',
  received: 'Received', completed: 'Completed', cancelled: 'Cancelled', rejected: 'Rejected',
};
const prStatusLabel = (s: string) => STATUS_LABELS[s] ?? statusLabel(s);

const ACTIVITY_LABELS: Record<string, string> = {
  created: '📝 Created PR', status_change: '🔄 Status Changed', edit: '✏️ Edited',
  comment: '💬 Comment', attachment: '📎 Attachment', assign: '👤 Assigned',
};

const NEXT_STATUSES: Record<PrStatus, PrStatus[]> = {
  draft: ['submitted', 'cancelled'],
  submitted: ['waiting_approval', 'cancelled'],
  waiting_approval: ['approved', 'rejected', 'cancelled'],
  approved: ['purchasing', 'cancelled'],
  purchasing: ['ordered', 'cancelled'],
  ordered: ['received', 'cancelled'],
  received: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
  rejected: ['submitted', 'cancelled'], // a rejected PR is fixed and resubmitted
};

const fmtBaht = (n?: number | null) => (n ? formatMoney(n) : '—');

function timeAgo(d: string) {
  const diff = Date.now() - new Date(d).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  return formatDate(d);
}

export default function PrDetailPage() {
  const { t } = useT();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const backToPr = useBackTo('/pr');
  const { user } = useAuth();
  const isManager = can(user, ADMIN_OR_CLOSER_ROLES);
  const photos = useStaffPhotos();

  const [pr, setPr] = useState<PrDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [comment, setComment] = useState('');
  const [sendingComment, setSendingComment] = useState(false);
  const [statusDialog, setStatusDialog] = useState(false);
  const [newStatus, setNewStatus] = useState<PrStatus>('submitted');
  const [cancelNote, setCancelNote] = useState('');
  const [changingStatus, setChangingStatus] = useState(false);
  const [statusError, setStatusError] = useState('');
  const [uploading, setUploading] = useState(false);

  useEffect(() => { if (id) fetchPr(id); }, [id]);

  // Attach files/images to the PR — upload the file to storage then save it as an attachment
  const handleUpload = async (files: FileList | null) => {
    if (!files || !id) return;
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        const fd = new FormData();
        fd.append('file', file);
        const { data } = await api.post<{ name: string; url: string; type?: string; size?: number }>('/training/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
        await api.post(`/pr/${id}/attachments`, { fileName: data.name, fileUrl: data.url, fileSize: data.size, mimeType: data.type });
      }
      await fetchPr(id);
    } catch (e) { setError(errMsg(e)); }
    setUploading(false);
  };

  const fetchPr = async (prId: string) => {
    setLoading(true); setError('');
    try {
      const res = await api.get<PrDetail>(`/pr/${prId}`);
      setPr(res.data);
    } catch (e) { setError(errMsg(e)); }
    finally { setLoading(false); }
  };

  const sendComment = async () => {
    if (!comment.trim() || !id) return;
    setSendingComment(true);
    try {
      await api.post(`/pr/${id}/comments`, { message: comment.trim() });
      setComment('');
      fetchPr(id);
    } catch (e) { toast.error(errMsg(e)); }
    finally { setSendingComment(false); }
  };

  const toggleChecklist = async (checklistId: string, isDone: boolean) => {
    if (!id) return;
    try {
      await api.patch(`/pr/${id}/checklists/${checklistId}`, { isDone });
      setPr((p) => p ? { ...p, checklists: p.checklists.map((c) => c.id === checklistId ? { ...c, isDone } : c) } : p);
    } catch (e) { toast.error(errMsg(e)); }
  };

  // A PR raised before tasks were has none; its requester or an approver may open one (nothing is backfilled).
  const [creatingTask, setCreatingTask] = useState(false);
  const createTask = async () => {
    if (!id) return;
    setCreatingTask(true);
    try { await api.post(`/pr/${id}/task`); await fetchPr(id); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setCreatingTask(false); }
  };

  const changeStatus = async () => {
    if (!id || changingStatus) return;
    setChangingStatus(true); setStatusError('');
    try {
      await api.patch(`/pr/${id}/status`, { status: newStatus, note: (newStatus === 'cancelled' || newStatus === 'rejected') ? cancelNote : undefined });
      setStatusDialog(false);
      fetchPr(id);
    } catch (e) { setStatusError(errMsg(e)); }
    finally { setChangingStatus(false); }
  };

  if (loading && !pr) return <Box p={6} textAlign="center"><CircularProgress /></Box>;
  if (!pr) {
    return (
      <Box p={3}>
        {error
          ? <LoadError what="this purchase request" error={error} onRetry={() => id && fetchPr(id)} />
          : <Alert severity="error">PR not found</Alert>}
      </Box>
    );
  }

  const age = Math.floor((Date.now() - new Date(pr.createdAt).getTime()) / 86400000);
  const isOverdue = pr.dueDate && new Date(pr.dueDate) < new Date() && !['completed', 'cancelled'].includes(pr.status);
  const nextStatuses = offeredStatuses(NEXT_STATUSES[pr.status] ?? [], pr.decision);
  // an approver the rank rule refuses on this PR is told why, where the Approve option would be
  const decisionBlocked = (NEXT_STATUSES[pr.status] ?? []).some((s) => DECISIONS.includes(s)) && !pr.decision?.canApprove ? pr.decision?.refusal ?? null : null;
  const canEdit = isManager || (pr.createdBy.id === user?.id && ['draft', 'submitted'].includes(pr.status));
  const completedChecklists = pr.checklists.filter((c) => c.isDone).length;

  return (
    <Box p={3}>
      {/* Header */}
      <Box display="flex" justifyContent="space-between" alignItems="flex-start" mb={3}>
        <Box display="flex" alignItems="center" gap={1}>
          <Tooltip title="Back to PR Tracking"><IconButton aria-label="Back to PR Tracking" onClick={backToPr}><ArrowBack /></IconButton></Tooltip>
          <Box>
            <PageBreadcrumbs items={[{ label: 'PR Tracking', to: '/pr' }, { label: pr.prNumber }]} />
            <Typography variant="h5" fontWeight={700}>{pr.prNumber}</Typography>
            <Typography variant="body2" color="text.secondary">{pr.title}</Typography>
          </Box>
        </Box>
        <Box display="flex" gap={1} flexWrap="wrap" justifyContent="flex-end">
          <PageHistoryButton />
          <Chip label={prStatusLabel(pr.status)} color={prStatusColor(pr.status)} sx={{ fontWeight: 700 }} />
          {canEdit && <Button variant="outlined" size="small" startIcon={<Edit />} onClick={() => navigate(`/pr/${pr.id}/edit`)}>Edit</Button>}
          {nextStatuses.length > 0 && (
            <Button variant="contained" size="small" startIcon={<PlayArrow />} onClick={() => { setNewStatus(nextStatuses[0]); setStatusError(''); setStatusDialog(true); }}>
              Change Status
            </Button>
          )}
        </Box>
      </Box>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {decisionBlocked && <Alert severity="info" sx={{ mb: 2 }}>You cannot approve or reject this PR: {decisionBlocked}.</Alert>}

      {/* The Management task this PR opened - it follows the PR, and deciding it there decides the PR (owner, 2026-11-30) */}
      {pr.linkedTask ? (
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
          <Typography variant="body2" color="text.secondary">Management task:</Typography>
          <Link component={RouterLink} to={`/management/tasks/${pr.linkedTask.id}`} variant="body2" fontWeight={700}>{pr.linkedTask.title}</Link>
          <Chip size="small" variant="outlined" label={TASK_STATUS_TEXT[pr.linkedTask.status] ?? statusLabel(pr.linkedTask.status)} />
        </Stack>
      ) : TASK_OPEN_STATUSES.includes(pr.status) && (pr.createdBy.id === user?.id || pr.approver?.id === user?.id || isManager) && (
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
          <Typography variant="body2" color="text.secondary">No management task yet.</Typography>
          <Button size="small" variant="outlined" disabled={creatingTask} onClick={createTask}>Create task</Button>
        </Stack>
      )}

      <Grid container spacing={3}>
        {/* Left: Main info */}
        <Grid item xs={12} md={8}>
          {/* Info Summary */}
          <Paper sx={{ p: 2, mb: 2 }}>
            <Grid container spacing={2}>
              {[
                { label: t('prt.department'), value: pr.department },
                { label: t('prt.type'), value: pr.prType },
                { label: t('prt.priority'), value: <Chip label={{ low: 'Low', medium: 'Medium', high: 'High', urgent: 'Urgent' }[pr.priority] ?? pr.priority} size="small" color={statusColor(pr.priority, 'priority')} /> },
                { label: t('prt.responsible'), value: <StaffName name={pr.responsible?.name} employeeId={pr.responsible?.id} inline /> },
                { label: t('prt.approver'), value: <StaffName name={pr.approver?.name} userId={pr.approver?.id} inline /> },
                { label: t('prt.budget'), value: fmtBaht(pr.budgetTotal) },
                { label: t('prt.dueDate'), value: pr.dueDate ? <Typography color={isOverdue ? 'error' : 'inherit'} component="span" fontWeight={isOverdue ? 700 : 400}>{formatDate(pr.dueDate)}{isOverdue ? ' ⚠️' : ''}</Typography> : '—' },
                { label: `${t('prt.age')}`, value: <Chip label={`${age} days`} size="small" color={age > 14 ? 'error' : age > 7 ? 'warning' : 'default'} /> },
              ].map((row) => (
                <Grid item xs={6} sm={3} key={row.label}>
                  <Typography variant="caption" color="text.secondary">{row.label}</Typography>
                  <Box mt={0.5}><Typography variant="body2" fontWeight={500}>{row.value}</Typography></Box>
                </Grid>
              ))}
            </Grid>
            {pr.description && <><Divider sx={{ my: 2 }} /><Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{pr.description}</Typography></>}
          </Paper>

          {/* Timeline (status flow) */}
          <Paper sx={{ p: 2, mb: 2 }}>
            <Typography variant="subtitle2" fontWeight={700} mb={2}>{t('prt.timeline')}</Typography>
            <Box display="flex" alignItems="center" flexWrap="wrap" gap={0}>
              {STATUS_FLOW.map((s, i) => {
                const idx = STATUS_FLOW.indexOf(pr.status);
                const done = i < idx || pr.status === s;
                const current = pr.status === s;
                return (
                  <Box key={s} display="flex" alignItems="center">
                    <Box textAlign="center" sx={{ minWidth: 70 }}>
                      <Box sx={{ width: 28, height: 28, borderRadius: '50%', bgcolor: done ? STEP_COLORS[s] : '#E2E8F0', display: 'flex', alignItems: 'center', justifyContent: 'center', mx: 'auto', border: current ? `2px solid ${STEP_COLORS[s]}` : 'none', boxShadow: current ? `0 0 0 3px ${STEP_COLORS[s]}33` : 'none' }}>
                        {done ? <CheckCircle sx={{ fontSize: 16, color: '#fff' }} /> : <FiberManualRecord sx={{ fontSize: 10, color: '#94A3B8' }} />}
                      </Box>
                      <Typography variant="caption" sx={{ fontSize: 10, color: done ? STEP_COLORS[s] : '#94A3B8', fontWeight: current ? 700 : 400 }}>
                        {STATUS_LABELS[s]}
                      </Typography>
                    </Box>
                    {i < STATUS_FLOW.length - 1 && <Box sx={{ flex: 1, height: 2, bgcolor: i < idx ? '#22C55E' : '#E2E8F0', minWidth: 16 }} />}
                  </Box>
                );
              })}
              {(pr.status === 'cancelled' || pr.status === 'rejected') && (
                <Chip label={prStatusLabel(pr.status)} color={prStatusColor(pr.status)} sx={{ ml: 1 }} size="small" />
              )}
            </Box>
          </Paper>

          {/* Line Items */}
          {pr.items.length > 0 && (
            <Paper sx={{ p: 2, mb: 2 }}>
              <Typography variant="subtitle2" fontWeight={700} mb={1}>{t('prt.items')} ({pr.items.length})</Typography>
              <Box sx={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ backgroundColor: '#F8FAFC' }}>
                      {['Item Code', 'Item Name', 'Details', 'Qty', 'Unit', 'Budget/Unit', 'Total', 'Needed By'].map((h) => (
                        <th key={h} style={{ textAlign: 'left', padding: '6px 10px', borderBottom: '1px solid #E2E8F0', fontWeight: 600 }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {pr.items.map((item) => (
                      <tr key={item.id}>
                        <td style={{ padding: '6px 10px', borderBottom: '1px solid #F1F5F9', fontFamily: 'monospace', whiteSpace: 'nowrap' }}>{item.itemCode || '—'}</td>
                        <td style={{ padding: '6px 10px', borderBottom: '1px solid #F1F5F9' }}>{item.name}</td>
                        <td style={{ padding: '6px 10px', borderBottom: '1px solid #F1F5F9', color: '#6B7280', maxWidth: 140 }}>{item.detail ?? '—'}</td>
                        <td style={{ padding: '6px 10px', borderBottom: '1px solid #F1F5F9' }}>{Number(item.qty)}</td>
                        <td style={{ padding: '6px 10px', borderBottom: '1px solid #F1F5F9' }}>{item.unit ?? '—'}</td>
                        <td style={{ padding: '6px 10px', borderBottom: '1px solid #F1F5F9' }}>{fmtBaht(item.budget)}</td>
                        <td style={{ padding: '6px 10px', borderBottom: '1px solid #F1F5F9', fontWeight: 600 }}>{item.budget ? fmtBaht(item.budget * Number(item.qty)) : '—'}</td>
                        <td style={{ padding: '6px 10px', borderBottom: '1px solid #F1F5F9', color: '#6B7280' }}>{formatDate(item.neededBy)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Box>
            </Paper>
          )}

          {/* Comments */}
          <Paper sx={{ p: 2 }}>
            <Typography variant="subtitle2" fontWeight={700} mb={2}>{t('prt.comments')} ({pr.comments.length})</Typography>
            <List dense sx={{ maxHeight: 300, overflow: 'auto', mb: 2 }}>
              {pr.comments.length === 0 && <Typography variant="body2" color="text.secondary" px={1}>No comments yet</Typography>}
              {pr.comments.map((c) => (
                <ListItem key={c.id} alignItems="flex-start" sx={{ px: 0 }}>
                  <Avatar src={staffPhotoFor(photos, { userId: c.user.id, name: c.user.name })} sx={{ width: 28, height: 28, mr: 1, fontSize: 12, bgcolor: '#4F46E5' }}>{c.user.name[0]}</Avatar>
                  <ListItemText
                    primary={<Box display="flex" gap={1} alignItems="center"><Typography variant="body2" fontWeight={600}>{c.user.name}</Typography><Typography variant="caption" color="text.secondary">{timeAgo(c.createdAt)}</Typography></Box>}
                    secondary={<Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', mt: 0.5 }}>{c.message}</Typography>}
                  />
                </ListItem>
              ))}
            </List>
            <Box display="flex" gap={1}>
              <TextField
                size="small" fullWidth multiline maxRows={3} placeholder="Add a comment…"
                value={comment} onChange={(e) => setComment(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendComment(); } }}
              />
              <IconButton color="primary" aria-label="Send comment" title="Send comment" onClick={sendComment} disabled={!comment.trim() || sendingComment}>
                {sendingComment ? <CircularProgress size={20} /> : <Send />}
              </IconButton>
            </Box>
          </Paper>
        </Grid>

        {/* Right: Sidebar */}
        <Grid item xs={12} md={4}>
          {/* Checklist */}
          <Paper sx={{ p: 2, mb: 2 }}>
            <Box display="flex" justifyContent="space-between" alignItems="center" mb={1}>
              <Typography variant="subtitle2" fontWeight={700}>{t('prt.checklist')}</Typography>
              <Typography variant="caption" color="text.secondary">{completedChecklists}/{pr.checklists.length}</Typography>
            </Box>
            <Box sx={{ height: 4, bgcolor: '#E2E8F0', borderRadius: 2, mb: 2 }}>
              <Box sx={{ height: '100%', bgcolor: '#22C55E', borderRadius: 2, width: `${pr.checklists.length ? (completedChecklists / pr.checklists.length) * 100 : 0}%`, transition: 'width 0.3s' }} />
            </Box>
            {pr.checklists.map((c) => (
              <FormControlLabel
                key={c.id}
                control={<Checkbox size="small" checked={c.isDone} onChange={(e) => toggleChecklist(c.id, e.target.checked)} />}
                label={<Typography variant="body2" sx={{ textDecoration: c.isDone ? 'line-through' : 'none', color: c.isDone ? 'text.secondary' : 'text.primary' }}>{c.label}</Typography>}
                sx={{ display: 'flex', mb: 0.5 }}
              />
            ))}
          </Paper>

          {/* Attachments */}
          <Paper sx={{ p: 2, mb: 2 }}>
            <Box display="flex" justifyContent="space-between" alignItems="center" mb={1}>
              <Typography variant="subtitle2" fontWeight={700}>{t('prt.attachments')} ({pr.attachments.length})</Typography>
              <Button component="label" size="small" variant="outlined" startIcon={uploading ? <CircularProgress size={14} /> : <AttachFile />} disabled={uploading}>
                Attach image/file
                <input type="file" hidden multiple onChange={(e) => handleUpload(e.target.files)} />
              </Button>
            </Box>
            <PrAttachmentList attachments={pr.attachments} />
          </Paper>

          {/* Activity Log */}
          <Paper sx={{ p: 2 }}>
            <Typography variant="subtitle2" fontWeight={700} mb={1}>{t('prt.activity')}</Typography>
            <Box sx={{ maxHeight: 320, overflow: 'auto' }}>
              {pr.activities.map((a, i) => (
                <Box key={a.id} display="flex" gap={1} mb={1.5} position="relative">
                  <Box sx={{ position: 'relative', zIndex: 1 }}>
                    <Avatar src={staffPhotoFor(photos, { userId: a.user.id, name: a.user.name })} sx={{ width: 24, height: 24, fontSize: 11, bgcolor: '#4F46E5' }}>{a.user.name[0]}</Avatar>
                    {i < pr.activities.length - 1 && <Box sx={{ position: 'absolute', left: '50%', top: 24, bottom: -8, width: 1, bgcolor: '#E2E8F0', transform: 'translateX(-50%)' }} />}
                  </Box>
                  <Box flex={1}>
                    <Typography variant="caption" color="text.secondary">
                      {a.user.name} • {timeAgo(a.createdAt)}
                    </Typography>
                    <Typography variant="body2">
                      {ACTIVITY_LABELS[a.action] ?? a.action}
                      {a.action === 'status_change' && a.oldValue && a.newValue && (
                        <> : <Chip label={prStatusLabel(a.oldValue)} size="small" color={prStatusColor(a.oldValue)} sx={{ fontSize: 10, height: 18 }} /> → <Chip label={prStatusLabel(a.newValue)} size="small" color={prStatusColor(a.newValue)} sx={{ fontSize: 10, height: 18 }} /></>
                      )}
                    </Typography>
                    {a.note && <Typography variant="caption" color="text.secondary">{a.note.slice(0, 80)}</Typography>}
                  </Box>
                </Box>
              ))}
            </Box>
          </Paper>
        </Grid>
      </Grid>

      {/* Status change dialog */}
      <Dialog open={statusDialog} onClose={() => setStatusDialog(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('prt.changeStatus')}</DialogTitle>
        <DialogContent>
          {statusError && <Alert severity="error" sx={{ mb: 1 }}>{statusError}</Alert>}
          <FormControl fullWidth sx={{ mt: 1 }}>
            <InputLabel>New Status</InputLabel>
            <Select value={newStatus} label="New Status" onChange={(e) => setNewStatus(e.target.value as PrStatus)}>
              {nextStatuses.map((s) => (
                <MenuItem key={s} value={s}>
                  <Chip label={prStatusLabel(s)} size="small" color={prStatusColor(s)} />
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          {(newStatus === 'cancelled' || newStatus === 'rejected') && (
            <TextField
              label={newStatus === 'rejected' ? 'Reason for rejection' : t('prt.cancelReason')} fullWidth multiline rows={2} sx={{ mt: 2 }}
              required={newStatus === 'rejected'}
              helperText={newStatus === 'rejected' && !cancelNote.trim() ? 'Enter why this PR is being rejected' : undefined}
              value={cancelNote} onChange={(e) => setCancelNote(e.target.value)}
            />
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setStatusDialog(false)}>Cancel</Button>
          <Button variant="contained" onClick={changeStatus} disabled={changingStatus || (newStatus === 'rejected' && !cancelNote.trim())}>
            {changingStatus ? <CircularProgress size={18} /> : 'Confirm'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
