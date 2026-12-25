import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  Grid, Link, MenuItem, Paper, Stack, TextField, Typography,
} from '@mui/material';
import { Link as RouterLink, useLocation, useParams } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { useBackTo } from '../../hooks/useBackTo';
import MgmtNav from './MgmtNav';
import { BIG, LATE, PRIORITY, dueLine, isLate, statusOf, type TaskRow } from './mgmt';
import { DelayMark, LastWords } from './TaskCard';
import { formatDate, formatDateTime } from '../../utils/format';
import LoadError from '../../components/LoadError';
import PageBreadcrumbs from '../../components/PageBreadcrumbs';
import TaskComments from '../../components/TaskComments';
import { TaskCustomerPanel, TaskHistory, TaskPeopleBanner, TaskQuickControls, type HubTask } from '../../components/task/TaskHubPanels';
import { CompletionFields, CompletionReportView, completionReady, type CompletionDraft } from '../../components/task/CompleteTaskDialog';
import Attachments, { type AttachEntity } from '../../components/Attachments';
import { ChannelPicker } from '../../components/ActivityChannel';
import { channelText, isActivityChannel } from '../../utils/activityChannel';
import { ADMIN_ROLES, can, isAboveSales } from '../../auth/roleAccess';

interface Detail extends Pick<TaskRow, 'firstDue' | 'lastWritten' | 'theirLast'> {
  id: string; title: string; status: string; priority: string; assignee?: string | null;
  dueDate?: string | null; overdueDays: number; projectName?: string | null; unitNo?: string | null;
  customerName?: string | null; description?: string | null; rejectReason?: string | null;
  checklist: { text: string; done: boolean }[]; startedAt?: string | null; approvedAt?: string | null;
  createdAt?: string | null; submittedAt?: string | null; assigneePosition?: string | null;
  assignedBy?: string | null; assignedByPosition?: string | null;
  /** Everyone on the task, lead first (owner, 2026-11-30: several people on one task). */
  assignees?: { id: string; name: string | null; userId?: string | null }[];
  /** The task hub (owner, 2026-12-05): see components/task/TaskHubPanels.tsx. */
  createdById?: string | null; dueDateRaw?: string | null; dueTime?: string | null;
  isRecurring?: boolean; recurringFreq?: string | null; recurringUntil?: string | null;
  followUps?: number; commentCount?: number; lastReminderAt?: string | null;
  waitingFor?: HubTask['waitingFor']; customer?: HubTask['customer'];
  canEdit?: boolean; nextStatuses?: string[]; reportFlow?: boolean;
  /** 'private': seen only by `privateTo` and the people on it (components/task/TaskVisibility.tsx). */
  visibility?: string; privateTo?: string[]; canSetVisibility?: boolean;
  report?: Rpt | null;
  /** How it was done: message | call | meet, asked in the report (#29); null on an older one. */
  channel?: string | null;
  /** The department it is for: its own, else its lead person's (#30). */
  department?: { id: string; name: string; fromLead: boolean } | null;
  /** FR10 - the record this task was raised from, decided on the server. */
  origin?: { kind: string; id: string; path: string; label: string } | null;
  /** The help request this task was opened for (owner, 2026-11-30). */
  helpRequest?: { id: string; requestNo: string; status: string; path: string } | null;
  /** The record this task was opened FOR and decides with it - an approval request (owner, 2026-11-30). */
  source?: TaskSource | null;
}
interface TaskSource {
  type: string; id: string; label: string; title: string; status: string; path: string;
  canDecide: boolean; decider?: string | null; decisionNote?: string | null; filesEntity?: string | null;
  /** A record that moves by stages (an agency request): its stage, what approving does, a line for whoever cannot act. */
  stageLabel?: string | null; afterApprove?: string | null; hint?: string | null;
}
interface Photo { url: string; name?: string }
interface Rpt { discussionSummary?: string; customerFeedback?: string; visitResult?: string; nextFollowUpDate?: string; tags?: string[]; managerComment?: string; photos?: Photo[]; completion?: unknown }
/** The Management flow's work report was written (not only the completion report a Done keeps beside it). */
const hasWorkReport = (r?: Rpt | null) => !!r && !!(r.discussionSummary || r.customerFeedback || r.visitResult || r.nextFollowUpDate || (r.tags?.length ?? 0) > 0);
const REPORT_TAGS = ['Interested', 'Not Interested', 'Follow Up', 'Booking Soon', 'Negotiation', 'No Response', 'VIP', 'Call Back'];
const STATUS_TEXT: Record<string, string> = { pending: 'Assigned', in_progress: 'In Progress', waiting: 'Waiting', submitted: 'Pending Approval', done: 'Completed', cancelled: 'Cancelled' };

/** The request's own status, in its own words. */
// 'cancelled' reads Cancelled for a PR or an expense, and is a requester's withdrawal for leave
const SOURCE_STATUS_TEXT: Record<string, string> = { pending: 'Waiting for decision', approved: 'Approved', rejected: 'Rejected', draft: 'Draft - not submitted yet', cancelled: 'Cancelled / withdrawn' };
const SOURCE_STATUS_COLOR: Record<string, 'warning' | 'success' | 'error'> = { pending: 'warning', approved: 'success', rejected: 'error' };

const REJECT_REASONS = [
  'Documents are incomplete',
  'The information is not correct',
  'Please contact the customer again',
  'Please update the details in the notes',
];

/** How a repeating task repeats, in words: 'daily', 'weekly' or 'days:1,3,5'. */
function repeatText(freq?: string | null): string {
  if (freq === 'daily') return 'Every day';
  if (freq === 'weekly') return 'Every week';
  if (freq?.startsWith('days:')) {
    const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    return `Every ${freq.slice(5).split(',').map((d) => names[Number(d)]).filter(Boolean).join(', ')}`;
  }
  return 'Yes';
}

/** The Approve dialog's report before anything is written. */
const NO_REPORT: CompletionDraft = { whatHappened: '', result: '' };

export default function TaskDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const isManager = can(user, ADMIN_ROLES);
  // a salesperson has no All tasks page to go back to
  const back = isAboveSales(user) ? { to: '/management/tasks', label: 'all tasks' } : { to: '/management/my-tasks', label: 'my task plan' };
  const backToList = useBackTo(back.to);
  const [t, setT] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState('');
  // deciding the request this task was opened for (approve / reject), from here
  const [deciding, setDeciding] = useState<'approve' | 'reject' | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  // approving is the task's Done, so it carries the completion report (owner, 2026-12-25); it starts blank
  const [decisionReport, setDecisionReport] = useState<CompletionDraft>(NO_REPORT);
  const [team, setTeam] = useState<{ employeeId: string; name: string; position?: string }[]>([]);
  const [reassignTo, setReassignTo] = useState('');
  const [addWho, setAddWho] = useState('');
  const [rpt, setRpt] = useState<Rpt>({});
  // the channel is the task's own field, sent with the report (owner, 2026-12-15, #29: required when reporting)
  const [channel, setChannel] = useState('');
  const [uploading, setUploading] = useState(false);
  useEffect(() => { if (t?.report) setRpt(t.report); }, [t?.report]);
  useEffect(() => { if (t?.channel) setChannel(t.channel); }, [t?.channel]);
  const uploadPhotos = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true); setErr('');
    try {
      const added: Photo[] = [];
      for (const file of Array.from(files)) {
        const fd = new FormData(); fd.append('file', file);
        const { data } = await api.post<Photo>('/management/tasks/upload', fd);
        added.push(data);
      }
      setRpt((r) => ({ ...r, photos: [...(r.photos ?? []), ...added] }));
    } catch (e) { setErr(errMsg(e)); } finally { setUploading(false); }
  };
  const rptDone = !!(rpt.discussionSummary?.trim() && rpt.customerFeedback?.trim() && rpt.visitResult?.trim() && rpt.nextFollowUpDate && (rpt.tags?.length ?? 0) > 0 && isActivityChannel(channel));
  const submitReport = async () => {
    setBusy(true); setErr('');
    try { await api.patch(`/management/tasks/${id}/report`, { ...rpt, channel }); await api.post(`/management/tasks/${id}/submit`, {}); setOk('Sent for review.'); load(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  const [loadError, setLoadError] = useState('');
  const [historyKey, setHistoryKey] = useState(0);
  const load = useCallback(() => {
    setLoadError('');
    api.get<Detail>(`/management/tasks/${id}`).then((r) => setT(r.data)).catch((e) => setLoadError(errMsg(e)));
  }, [id]);
  useEffect(() => { load(); }, [load]);
  // Done on a row of the lists opens the report here (#report): a Management task is finished by it
  const { hash } = useLocation();
  const reportRef = useRef<HTMLDivElement>(null);
  const hasReport = !!t && (t.status === 'in_progress' || t.status === 'waiting');
  useEffect(() => { if (hasReport && hash === '#report') reportRef.current?.scrollIntoView({ block: 'start' }); }, [hasReport, hash]);
  // รายชื่อสำหรับมอบหมายต่อ — Management เท่านั้น (backend /management/team กรองให้แล้ว)
  useEffect(() => { if (isManager) api.get<typeof team>('/management/team').then((r) => setTeam(r.data)).catch(() => {}); }, [isManager]);

  const reassign = async () => {
    if (!reassignTo) return;
    setBusy(true); setErr(''); setOk('');
    try {
      await api.patch(`/management/tasks/${id}/reassign`, { assignedToId: reassignTo });
      setOk('Task reassigned.'); setReassignTo(''); load();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  /** Put someone else on the task, or take them off. The lead is changed with Reassign. */
  const setOthers = async (others: string[], msg: string) => {
    setBusy(true); setErr(''); setOk('');
    try {
      await api.patch(`/management/tasks/${id}/reassign`, { assigneeIds: others });
      setOk(msg); setAddWho(''); load();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  /** True when the server took it; its refusal is shown on the page otherwise. */
  const act = async (path: string, body?: unknown, msg?: string) => {
    setBusy(true); setErr(''); setOk('');
    try { await api.post(`/management/tasks/${id}/${path}`, body ?? {}); if (msg) setOk(msg); load(); return true; }
    catch (e) { setErr(errMsg(e)); return false; } finally { setBusy(false); }
  };
  const toggle = async (index: number) => {
    try { await api.patch(`/management/tasks/${id}/checklist`, { index }); load(); } catch (e) { setErr(errMsg(e)); }
  };

  const bigBtn = { minHeight: 56, fontSize: 19, fontWeight: 800, textTransform: 'none' as const, borderRadius: 2 };

  if (!t && loadError) {
    return (
      <Box sx={{ p: { xs: 2, md: 3 }, maxWidth: 980, mx: 'auto' }}>
        <Button onClick={backToList} sx={{ ...bigBtn, mb: 2 }}>← Back to {back.label}</Button>
        <LoadError what="this task" error={loadError} onRetry={load} />
      </Box>
    );
  }
  if (!t) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 10 }}><CircularProgress /></Box>;
  const st = statusOf(t.status);
  const late = isLate(t);
  const done = t.checklist.filter((c) => c.done).length;

  return (
    <Box sx={{ p: { xs: 2, md: 3 }, maxWidth: 980, mx: 'auto' }}>
      <PageBreadcrumbs items={isManager
        ? [{ label: 'Management', to: '/management' }, { label: 'All tasks', to: '/management/tasks' }, { label: t.title }]
        : [{ label: 'My task plan', to: '/management/my-tasks' }, { label: t.title }]} />
      <Button onClick={backToList} sx={{ ...bigBtn, mb: 2 }}>← Back to {back.label}</Button>
      <MgmtNav />

      {err && <Alert severity="error" sx={{ mb: 2, fontSize: BIG.body }}>{err}</Alert>}
      {loadError && <Alert severity="error" sx={{ mb: 2, fontSize: BIG.body }}>Couldn't refresh this task. {loadError}</Alert>}
      {ok && <Alert severity="success" sx={{ mb: 2, fontSize: BIG.body }} onClose={() => setOk('')}>{ok}</Alert>}

      {/* ส่งกลับให้แก้ไข — ต้องเห็นชัดด้านบนสุด */}
      {t.rejectReason && (
        <Alert severity="warning" sx={{ mb: 2, fontSize: BIG.body, fontWeight: 700 }}>
          Sent back for revision: {t.rejectReason}
        </Alert>
      )}

      {/* หัวเรื่อง — ตอบได้ทันทีว่างานอะไร ใคร เมื่อไร */}
      <Paper sx={{ p: { xs: 2, sm: 3 }, borderLeft: `10px solid ${late ? LATE : st.bg}`, borderRadius: 2, mb: 3 }}>
        <Typography component="h1" sx={{ fontSize: BIG.title, fontWeight: 900, mb: 1.5, overflowWrap: 'anywhere' }}>{t.title}</Typography>
        <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: 2 }}>
          <DelayMark task={t} size={20} />
          <Box sx={{ px: 2, py: 0.7, borderRadius: 2, bgcolor: st.bg, color: st.color }}>
            <Typography sx={{ fontSize: 18, fontWeight: 800 }}>{STATUS_TEXT[t.status] ?? st.label}</Typography>
          </Box>
        </Stack>
        <Grid container spacing={1.5}>
          {[
            ['Responsible', t.assignee ? `${t.assignee}${t.assigneePosition ? ` (${t.assigneePosition})` : ''}` : '—'],
            ...((t.assignees?.length ?? 0) > 1
              ? [['Together with', (t.assignees ?? []).slice(1).map((a) => a.name ?? '—').join(', ')]]
              : []),
            ['Assigned by', t.assignedBy ? `${t.assignedBy}${t.assignedByPosition ? ` (${t.assignedByPosition})` : ''}` : '—'],
            ['Due', `${dueLine(t)}${t.dueTime ? ` at ${t.dueTime}` : ''}`],
            ['Created', t.createdAt ? formatDateTime(t.createdAt) : '—'],
            ...(t.isRecurring ? [['Repeats', `${repeatText(t.recurringFreq)}${t.recurringUntil ? ` until ${formatDate(t.recurringUntil)}` : ''}`]] : []),
            ['Priority', PRIORITY[t.priority]?.label ?? 'Normal'],
            ...(t.department ? [['Department', `${t.department.name}${t.department.fromLead ? ' (of the person responsible)' : ''}`]] : []),
            ...(t.channel ? [['Channel', channelText(t.channel)]] : []),
            ['Who can see it', t.visibility === 'private' ? `Only ${[...(t.privateTo ?? []), 'the people on it'].join(', ')}` : 'All managers'],
            ['Project', t.projectName ?? '—'],
            ['Unit / Room', t.unitNo ?? '—'],
            ['Customer', t.customerName ?? '—'],
          ].map(([k, v]) => (
            <Grid item xs={12} sm={6} key={k}>
              <Stack direction="row" spacing={1.5}>
                <Typography sx={{ fontSize: BIG.body, color: 'text.secondary', width: { xs: 112, sm: 130 }, flexShrink: 0 }}>{k}</Typography>
                <Typography sx={{ fontSize: BIG.body, fontWeight: 700, minWidth: 0, overflowWrap: 'anywhere' }}>{v}</Typography>
              </Stack>
            </Grid>
          ))}
        </Grid>
        {/* FR10 - "the task links back to the originating customer/record". The server decides
            WHICH link is the origin (a task raised from a lead also carries its agency), so this
            only renders what it was told. */}
        {t.origin && (
          <Stack direction="row" spacing={1.5} sx={{ mt: 2 }} alignItems="center">
            <Typography sx={{ fontSize: BIG.body, color: 'text.secondary', width: 130 }}>From</Typography>
            <Link component={RouterLink} to={t.origin.path} sx={{ fontSize: BIG.body, fontWeight: 700 }}>
              {t.origin.label}
            </Link>
          </Stack>
        )}
        {t.helpRequest && (
          <Stack direction="row" spacing={1.5} sx={{ mt: 2 }} alignItems="center">
            <Typography sx={{ fontSize: BIG.body, color: 'text.secondary', width: 130 }}>Help request</Typography>
            <Link component={RouterLink} to={t.helpRequest.path} sx={{ fontSize: BIG.body, fontWeight: 700 }}>
              From help request {t.helpRequest.requestNo}
            </Link>
          </Stack>
        )}
        {t.source && (
          <Stack direction="row" spacing={1.5} sx={{ mt: 2 }} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography sx={{ fontSize: BIG.body, color: 'text.secondary', width: 130 }}>{t.source.label}</Typography>
            <Link component={RouterLink} to={t.source.path} sx={{ fontSize: BIG.body, fontWeight: 700 }}>
              {t.source.title}
            </Link>
            <Chip label={t.source.stageLabel ?? SOURCE_STATUS_TEXT[t.source.status] ?? t.source.status} color={SOURCE_STATUS_COLOR[t.source.status] ?? 'default'} />
          </Stack>
        )}
      </Paper>

      {/* The people, big; where the conversation stands; the customer; edit and status (owner, 2026-12-05) */}
      <TaskPeopleBanner t={t} />

      {/* What the task is about, and its files (owner, 2026-11-30) */}
      <Paper sx={{ p: 3, borderRadius: 2, mb: 3 }}>
        <Typography sx={{ fontSize: BIG.sub, fontWeight: 800, mb: 1 }}>Description</Typography>
        <Typography sx={{ fontSize: BIG.body, whiteSpace: 'pre-wrap', mb: 2 }} color={t.description ? 'text.primary' : 'text.secondary'}>
          {t.description || 'No description was written for this task.'}
        </Typography>
        {/* the newest report or comment here too (owner, 2026-12-08: "show report text"); all of them are below */}
        {t.lastWritten && <Box sx={{ mb: 2 }}><LastWords t={t} lines={8} fontSize={BIG.body} /></Box>}
        <Attachments entity="task" id={t.id} label="Files" />
        {/* the request's own files, where they live - not copied onto the task */}
        {t.source?.filesEntity && (
          <Box sx={{ mt: 2 }}><Attachments entity={t.source.filesEntity as AttachEntity} id={t.source.id} readOnly label={`${t.source.label} files`} /></Box>
        )}
      </Paper>

      {/* What happened and the result, written when it was marked done (owner, 2026-12-24) */}
      <CompletionReportView report={t.report} sx={{ mb: 3 }} />

      <TaskCustomerPanel c={t.customer} />
      <TaskQuickControls t={t} onChanged={() => { load(); setHistoryKey((k) => k + 1); }} />

      {/* สิ่งที่ต้องทำ */}
      {t.checklist.length > 0 && (
        <Paper sx={{ p: 3, borderRadius: 2, mb: 3 }}>
          <Typography sx={{ fontSize: BIG.sub, fontWeight: 800, mb: 1 }}>
            What to do ({done} of {t.checklist.length} finished)
          </Typography>
          <Stack>
            {t.checklist.map((c, i) => (
              <Stack key={i} direction="row" alignItems="center" spacing={1}
                onClick={() => toggle(i)}
                sx={{ py: 1, cursor: 'pointer', borderRadius: 1.5, '&:hover': { bgcolor: 'action.hover' } }}>
                <Checkbox checked={c.done} sx={{ '& .MuiSvgIcon-root': { fontSize: 32 } }} />
                <Typography sx={{ fontSize: BIG.body, textDecoration: c.done ? 'line-through' : 'none', color: c.done ? 'text.disabled' : 'text.primary' }}>
                  {c.text}
                </Typography>
              </Stack>
            ))}
          </Stack>
        </Paper>
      )}

      {/* ปุ่มคำสั่งหลัก — ใหญ่ อยู่ด้านล่าง ปุ่มเดียวชัดเจน */}
      <Paper sx={{ p: 3, borderRadius: 2 }}>
        <Typography sx={{ fontSize: BIG.sub, fontWeight: 800, mb: 2 }}>What do you want to do?</Typography>
        {/* A task opened for an approval request is finished by deciding the request - by its
            approver only, the same decision as in the Approval Center (owner, 2026-11-30). */}
        {t.source ? (
          <Stack spacing={1.5}>
            {t.source.status === 'pending' && t.source.canDecide && (
              <>
                <Button fullWidth variant="contained" color="success" sx={bigBtn} disabled={busy}
                  onClick={() => { setErr(''); setDecisionNote(''); setDecisionReport(NO_REPORT); setDeciding('approve'); }}>Approve the request</Button>
                <Button fullWidth variant="outlined" color="error" sx={{ ...bigBtn, borderWidth: 2, '&:hover': { borderWidth: 2 } }} disabled={busy}
                  onClick={() => { setErr(''); setDecisionNote(''); setDeciding('reject'); }}>Reject the request</Button>
              </>
            )}
            {t.source.status === 'pending' && !t.source.canDecide && (
              <Alert severity="info" sx={{ fontSize: BIG.body }}>
                {t.source.hint ?? `Waiting for ${t.source.decider || 'the approver'} to decide. Only the approver can approve or reject this request.`}
              </Alert>
            )}
            {!['pending', 'approved', 'rejected'].includes(t.source.status) && t.source.hint && (
              <Alert severity="info" sx={{ fontSize: BIG.body }}>{t.source.hint}</Alert>
            )}
            {t.source.status === 'approved' && (
              <Alert severity="success" sx={{ fontSize: BIG.body, fontWeight: 700 }}>
                Approved{t.source.decider ? ` by ${t.source.decider}` : ''}.{t.source.decisionNote ? ` ${t.source.decisionNote}` : ''}
              </Alert>
            )}
            {t.source.status === 'rejected' && (
              <Alert severity="error" sx={{ fontSize: BIG.body, fontWeight: 700 }}>
                Rejected{t.source.decider ? ` by ${t.source.decider}` : ''}.{t.source.decisionNote ? ` ${t.source.decisionNote}` : ''}
              </Alert>
            )}
            {/* a leave its requester withdrew - nothing left to decide */}
            {t.source.status === 'cancelled' && (
              <Alert severity="info" sx={{ fontSize: BIG.body }}>Withdrawn by the requester. Nothing to decide.</Alert>
            )}
          </Stack>
        ) : (
        <Stack spacing={1.5}>
          {t.status === 'pending' && (
            <Button fullWidth variant="contained" sx={bigBtn} disabled={busy}
              onClick={() => act('start', {}, 'Work started. Good luck!')}>Start working</Button>
          )}
          {(t.status === 'in_progress' || t.status === 'waiting') && t.reportFlow !== false && (
            <>
              {/* Step 3 — Sales รายงานผล (บังคับก่อน submit) */}
              <Paper ref={reportRef} id="report" variant="outlined" sx={{ p: 2, scrollMarginTop: 72 }}>
                <Typography fontWeight={800} sx={{ mb: 1.5 }}>Report (required before submit)</Typography>
                <Stack spacing={1.5}>
                  <ChannelPicker value={channel} onChange={setChannel} required />
                  <TextField label="Discussion Summary *" value={rpt.discussionSummary ?? ''} onChange={(e) => setRpt((r) => ({ ...r, discussionSummary: e.target.value }))} multiline minRows={2} fullWidth />
                  <TextField label="Customer Feedback *" value={rpt.customerFeedback ?? ''} onChange={(e) => setRpt((r) => ({ ...r, customerFeedback: e.target.value }))} multiline minRows={2} fullWidth />
                  <TextField label="Visit Result *" value={rpt.visitResult ?? ''} onChange={(e) => setRpt((r) => ({ ...r, visitResult: e.target.value }))} fullWidth />
                  <TextField label="Next Follow-up Date *" type="date" InputLabelProps={{ shrink: true }} value={rpt.nextFollowUpDate ?? ''} onChange={(e) => setRpt((r) => ({ ...r, nextFollowUpDate: e.target.value }))} fullWidth />
                  <Box>
                    <Typography variant="caption" color="text.secondary">Tags * (≥1)</Typography>
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 0.5 }}>
                      {REPORT_TAGS.map((tag) => {
                        const on = (rpt.tags ?? []).includes(tag);
                        return <Chip key={tag} label={tag} size="small" color={on ? 'secondary' : 'default'} variant={on ? 'filled' : 'outlined'}
                          onClick={() => setRpt((r) => ({ ...r, tags: on ? (r.tags ?? []).filter((x) => x !== tag) : [...(r.tags ?? []), tag] }))} />;
                      })}
                    </Box>
                  </Box>
                  <Box>
                    <Typography variant="caption" color="text.secondary">Photos (optional)</Typography>
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 0.5, alignItems: 'center' }}>
                      {(rpt.photos ?? []).map((ph, i) => (
                        <Box key={i} sx={{ position: 'relative' }}>
                          <Box component="img" src={ph.url} alt={ph.name} sx={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 1, border: '1px solid', borderColor: 'divider' }} />
                          <Chip label="✕" size="small" aria-label={`Remove photo ${i + 1}`} title="Remove photo" onClick={() => setRpt((r) => ({ ...r, photos: (r.photos ?? []).filter((_, j) => j !== i) }))}
                            sx={{ position: 'absolute', top: -8, right: -8, height: 22, minWidth: 22, cursor: 'pointer', bgcolor: 'error.main', color: '#fff', '& .MuiChip-label': { px: 0.6 } }} />
                        </Box>
                      ))}
                      <Button component="label" variant="outlined" size="small" disabled={uploading} aria-label="Add photos" title="Add photos" sx={{ width: 72, height: 72, minWidth: 72, borderStyle: 'dashed' }}>
                        {uploading ? <CircularProgress size={20} /> : '＋'}
                        <input hidden type="file" accept="image/*" multiple onChange={(e) => { void uploadPhotos(e.target.files); e.currentTarget.value = ''; }} />
                      </Button>
                    </Box>
                  </Box>
                </Stack>
              </Paper>
              <Button fullWidth variant="contained" sx={bigBtn} disabled={busy || !rptDone} onClick={submitReport}>Send for review</Button>
              {!rptDone && <Typography variant="caption" color="text.secondary" sx={{ textAlign: 'center' }}>Fill in everything (Channel / Discussion / Feedback / Result / Next Follow-up + at least 1 Tag) before sending</Typography>}
              {t.status !== 'waiting' && (
                <Button fullWidth variant="outlined" sx={{ ...bigBtn, borderWidth: 2, '&:hover': { borderWidth: 2 } }} disabled={busy}
                  onClick={() => act('waiting', {}, 'Marked as waiting for information.')}>I am waiting for information</Button>
              )}
            </>
          )}
          {/* Manager/others — read-only report เมื่อส่งตรวจแล้ว */}
          {(t.status === 'submitted' || t.status === 'done') && hasWorkReport(t.report) && t.report && (
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography fontWeight={800} sx={{ mb: 1 }}>Submitted Report</Typography>
              <Stack spacing={1} sx={{ fontSize: 17, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>
                <div><b>Channel:</b> {channelText(t.channel)}</div>
                <div><b>Discussion:</b> {t.report.discussionSummary ?? '—'}</div>
                <div><b>Feedback:</b> {t.report.customerFeedback ?? '—'}</div>
                <div><b>Result:</b> {t.report.visitResult ?? '—'}</div>
                <div><b>Next Follow-up:</b> {formatDate(t.report.nextFollowUpDate)}</div>
                <div><b>Tags:</b> {(t.report.tags ?? []).join(', ') || '—'}</div>
              </Stack>
              {(t.report.photos?.length ?? 0) > 0 && (
                <Box sx={{ mt: 1.5 }}>
                  <Typography variant="caption" color="text.secondary">Photos ({t.report.photos!.length})</Typography>
                  <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 0.5 }}>
                    {t.report.photos!.map((ph, i) => (
                      <a key={i} href={ph.url} target="_blank" rel="noreferrer">
                        <Box component="img" src={ph.url} alt={ph.name} sx={{ width: 96, height: 96, objectFit: 'cover', borderRadius: 1, border: '1px solid', borderColor: 'divider' }} />
                      </a>
                    ))}
                  </Box>
                </Box>
              )}
            </Paper>
          )}
          {t.status === 'submitted' && isManager && (
            <>
              <Button fullWidth variant="contained" color="success" sx={bigBtn} disabled={busy}
                onClick={() => act('approve', {}, 'Task approved and closed.')}>Approve and close</Button>
              <Button fullWidth variant="outlined" color="warning" sx={{ ...bigBtn, borderWidth: 2, '&:hover': { borderWidth: 2 } }}
                disabled={busy} onClick={() => { setReason(''); setRejectOpen(true); }}>Send back for revision</Button>
            </>
          )}
          {t.status === 'submitted' && !isManager && (
            <Alert severity="info" sx={{ fontSize: BIG.body }}>This task is waiting for Management to review it.</Alert>
          )}
          {t.status === 'done' && (
            <Alert severity="success" sx={{ fontSize: BIG.body, fontWeight: 700 }}>This task is finished and approved.</Alert>
          )}
        </Stack>
        )}
      </Paper>

      {/* Audit trail — lifecycle of this task from the timestamps we record */}
      {(() => {
        const steps = [
          { label: 'Created / Assigned', at: t.createdAt, who: t.assignedBy, done: true },
          { label: 'Started', at: t.startedAt, done: !!t.startedAt },
          { label: 'Sent for review', at: t.submittedAt, done: !!t.submittedAt },
          t.rejectReason
            ? { label: 'Sent back for revision', at: null as string | null | undefined, who: t.rejectReason, done: true, warn: true }
            : { label: 'Approved & closed', at: t.approvedAt, done: !!t.approvedAt },
        ];
        const fmt = (d?: string | null) => (d ? formatDateTime(d) : '');
        return (
          <Paper sx={{ p: 3, borderRadius: 2, mt: 2 }}>
            <Typography sx={{ fontSize: BIG.sub, fontWeight: 800, mb: 2 }}>Activity history</Typography>
            <Stack spacing={0}>
              {steps.map((s, i) => (
                <Stack key={i} direction="row" spacing={1.5} alignItems="flex-start">
                  <Stack alignItems="center" sx={{ minWidth: 24 }}>
                    <Box role="img" aria-label={s.done ? ((s as { warn?: boolean }).warn ? 'Needs attention' : 'Done') : 'Not yet'}
                      sx={{ width: 14, height: 14, borderRadius: '50%', mt: 0.6,
                      bgcolor: s.done ? ((s as { warn?: boolean }).warn ? 'warning.main' : 'success.main') : 'action.disabledBackground',
                      border: '2px solid', borderColor: s.done ? 'transparent' : 'divider' }} />
                    {i < steps.length - 1 && <Box sx={{ width: 2, flex: 1, minHeight: 26, bgcolor: 'divider' }} />}
                  </Stack>
                  <Box sx={{ pb: 2 }}>
                    <Typography sx={{ fontSize: BIG.body, fontWeight: 700, color: s.done ? 'text.primary' : 'text.disabled' }}>{s.label}</Typography>
                    {s.who && <Typography sx={{ fontSize: 14 }} color="text.secondary">{s.who}</Typography>}
                    {s.at && <Typography sx={{ fontSize: 13 }} color="text.secondary">{fmt(s.at)}</Typography>}
                  </Box>
                </Stack>
              ))}
            </Stack>
          </Paper>
        );
      })()}

      {/* มอบหมายต่อ (Reassign) — Management เปลี่ยนผู้รับผิดชอบได้ตอนแก้ไข */}
      {isManager && t.status !== 'done' && t.status !== 'cancelled' && (
        <Paper sx={{ p: 3, borderRadius: 2, mt: 2 }}>
          <Typography sx={{ fontSize: BIG.sub, fontWeight: 800, mb: 0.5 }}>Reassign this task</Typography>
          <Typography sx={{ fontSize: 15, mb: 2 }} color="text.secondary">Currently responsible: {t.assignee ?? '—'}</Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <TextField select fullWidth label="Assign to (Management)" value={reassignTo}
              onChange={(e) => setReassignTo(e.target.value)}>
              {team.length === 0 && <MenuItem value="" disabled>No management members found</MenuItem>}
              {team.map((m) => (
                <MenuItem key={m.employeeId} value={m.employeeId}>
                  {m.name}{m.position ? ` — ${m.position.replace(/_/g, ' ')}` : ''}
                </MenuItem>
              ))}
            </TextField>
            <Button variant="contained" sx={{ ...bigBtn, minWidth: 170 }} disabled={busy || !reassignTo} onClick={reassign}>
              Reassign
            </Button>
          </Stack>
          {/* Others on the same task: add or take off without touching the lead. */}
          {(() => {
            const others = (t.assignees ?? []).slice(1);
            const onIt = new Set((t.assignees ?? []).map((a) => a.id));
            return (
              <Box sx={{ mt: 3 }}>
                <Typography sx={{ fontSize: BIG.body, fontWeight: 800, mb: 1 }}>Other people on this task</Typography>
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
                  {others.length === 0 && <Typography color="text.secondary">Only the lead so far.</Typography>}
                  {others.map((a) => (
                    <Chip key={a.id} label={a.name ?? '—'} disabled={busy}
                      onDelete={() => setOthers(others.filter((o) => o.id !== a.id).map((o) => o.id), `${a.name ?? 'They'} is no longer on this task.`)} />
                  ))}
                </Stack>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                  <TextField select fullWidth label="Add a person" value={addWho} onChange={(e) => setAddWho(e.target.value)}>
                    {team.filter((m) => !onIt.has(m.employeeId)).map((m) => (
                      <MenuItem key={m.employeeId} value={m.employeeId}>{m.name}{m.position ? ` — ${m.position.replace(/_/g, ' ')}` : ''}</MenuItem>
                    ))}
                  </TextField>
                  <Button variant="outlined" sx={{ ...bigBtn, minWidth: 170 }} disabled={busy || !addWho}
                    onClick={() => setOthers([...others.map((o) => o.id), addWho], 'Added to the task. They have been told.')}>
                    Add
                  </Button>
                </Stack>
              </Box>
            );
          })()}
        </Paper>
      )}

      {/* The conversation on this task. Below the actions on purpose: what to DO with the task
          comes first, and the talking about it is what you scroll to. */}
      {t && <TaskComments
        taskId={t.id}
        canRemind={t.status !== 'done' && t.status !== 'cancelled'}
        assigneeName={t.assignee ?? null}
        people={(t.assignees ?? []).filter((a) => a.userId).map((a) => ({ id: a.userId as string, name: a.name }))}
        onChanged={() => { load(); setHistoryKey((k) => k + 1); }}
      />}

      {/* Everything that happened to the task, with date and time (owner, 2026-12-05) */}
      {t && <TaskHistory taskId={t.id} reloadKey={historyKey} />}

      {/* Approve / reject the request - a reason is needed to reject, as in the Approval Center */}
      <Dialog open={!!deciding} onClose={() => setDeciding(null)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontSize: BIG.sub, fontWeight: 800 }}>
          {deciding === 'approve' ? 'Approve this request?' : 'Reject this request?'}
        </DialogTitle>
        <DialogContent dividers>
          <Typography sx={{ fontSize: BIG.body, mb: 2 }}>
            {t.source?.title} - {deciding === 'approve' && t.source?.afterApprove
              ? t.source.afterApprove
              : t.source?.type === 'leave_request'
                ? 'decided exactly as on the Leave page, and this task will close.'
                : 'the requester and everybody tagged will be told, and this task will close.'}
          </Typography>
          {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
          {deciding === 'approve' && (
            <Stack spacing={2} sx={{ mb: 2 }}>
              <Typography variant="body2" color="text.secondary">
                Write what happened and the result. Management sees this report on the task.
              </Typography>
              <CompletionFields value={decisionReport} onChange={setDecisionReport} disabled={busy} autoFocus />
            </Stack>
          )}
          <TextField fullWidth multiline minRows={2} value={decisionNote} onChange={(e) => setDecisionNote(e.target.value)}
            label={deciding === 'reject' ? 'Reason for rejection (required)' : 'Notes for the request (optional)'} sx={{ '& textarea': { fontSize: BIG.body } }} />
        </DialogContent>
        <DialogActions sx={{ p: 2.5, gap: 1.5 }}>
          <Button onClick={() => setDeciding(null)} sx={bigBtn}>Cancel</Button>
          <Button variant="contained" color={deciding === 'approve' ? 'success' : 'error'} sx={bigBtn}
            disabled={busy || (deciding === 'reject' && !decisionNote.trim()) || (deciding === 'approve' && !completionReady(decisionReport))}
            onClick={async () => {
              const action = deciding;
              const completion = action === 'approve'
                ? { whatHappened: decisionReport.whatHappened.trim(), result: decisionReport.result.trim() }
                : undefined;
              const done = await act('decide', { action, note: decisionNote, completion }, action === 'approve' ? (t.source?.afterApprove ? 'Done. The request has moved on.' : 'Request approved. This task is completed.') : 'Request rejected. This task is cancelled.');
              // a refusal keeps the dialog open with what was written; the page shows the server's words
              if (done) setDeciding(null);
            }}>
            {deciding === 'approve' ? 'Approve' : 'Reject'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* ส่งกลับให้แก้ไข — ต้องมีเหตุผล */}
      <Dialog open={rejectOpen} onClose={() => setRejectOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontSize: BIG.sub, fontWeight: 800 }}>Why are you sending it back?</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={1.5} sx={{ mb: 2 }}>
            {REJECT_REASONS.map((r) => (
              <Button key={r} fullWidth variant={reason === r ? 'contained' : 'outlined'} onClick={() => setReason(r)}
                sx={{ ...bigBtn, borderWidth: 2, '&:hover': { borderWidth: 2 }, justifyContent: 'flex-start', px: 2.5 }}>{r}</Button>
            ))}
          </Stack>
          <TextField fullWidth multiline minRows={2} label="Or write your own reason" value={reason}
            onChange={(e) => setReason(e.target.value)} sx={{ '& textarea': { fontSize: BIG.body } }} />
        </DialogContent>
        <DialogActions sx={{ p: 2.5, gap: 1.5 }}>
          <Button onClick={() => setRejectOpen(false)} sx={bigBtn}>Cancel</Button>
          <Button variant="contained" color="warning" sx={bigBtn} disabled={!reason.trim() || busy}
            onClick={async () => { await act('reject', { reason }, 'Sent back to the team with your reason.'); setRejectOpen(false); }}>
            Send back
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
