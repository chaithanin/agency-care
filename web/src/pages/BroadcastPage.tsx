import { useEffect, useState, useCallback } from 'react';
import {
  Box, Typography, Paper, Grid, Card, CardContent, Chip, Button, TextField,
  Select, MenuItem, FormControl, InputLabel, Dialog, DialogTitle, DialogContent,
  DialogActions, Alert, IconButton, CircularProgress, Tab, Tabs, Table, TableHead,
  TableRow, TableCell, TableBody, Stack, Divider, LinearProgress, Tooltip,
  FormControlLabel, Switch, Badge, List, ListItem, ListItemText, ListItemButton,
  Avatar,
} from '@mui/material';
import {
  Add, Refresh, Send, Edit, Delete, CheckCircle, Cancel, Block,
  Campaign, Analytics, History, Dashboard, Article, SmartToy, Preview,
  ContentCopy,
} from '@mui/icons-material';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ExportPdfButton } from '../components/ExportPdfButton';
import PeopleAltRounded from '@mui/icons-material/PeopleAltRounded';
import LineContactsTab from '../components/broadcast/LineContactsTab';
import { AudienceCounters, AudienceSelector } from '../components/broadcast/AudienceControls';
import BroadcastWizard from '../components/broadcast/BroadcastWizard';
import type { AudienceQuery } from '../api/lineContacts';
import { statusColor, statusLabel } from '../utils/status';
import { formatDate, formatDateTime } from '../utils/format';
import { businessNowInput, fromBusinessInput } from '../utils/today';
import { confirmAction } from '../components/confirm';
import EmptyState from '../components/EmptyState';
import SearchField, { NoMatchRow, useTextFilter } from '../components/SearchField';
import LoadError from '../components/LoadError';
import { ListSkeleton, TableSkeleton } from '../components/Skeletons';
import StaffName from '../components/StaffName';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { usePageState } from '../hooks/usePageState';
import { ADMIN_ROLES, can, isAboveSales } from '../auth/roleAccess';

// ─── Types ────────────────────────────────────────────────────────────────────

interface Broadcast {
  id: string; title: string; type: string; priority: string; content: string;
  imageUrl?: string; buttons?: { label: string; url: string }[];
  recipientType: string; recipientIds: string[];
  audienceType?: string; audienceFilter?: Record<string, unknown> | null; includeUnclassified?: boolean;
  scheduleType: string; scheduledAt?: string;
  recurringFreq?: string; recurringTime?: string; recurringDay?: number; recurringUntil?: string;
  status: string;
  sentCount: number; failedCount: number;
  approvalRequired: boolean; approvedBy?: { name: string }; rejectedReason?: string;
  createdBy: { id?: string; name: string }; sentAt?: string; createdAt: string;
  _count?: { recipients: number };
}

interface Stats { total: number; draft: number; scheduled: number; sent: number; failed: number; }
interface Template { id: string; name: string; type: string; content: string; buttons?: any; }
interface Employee { id: string; name: string; code: string; }

// ─── Constants ────────────────────────────────────────────────────────────────

const TYPES = ['news', 'announcement', 'promotion', 'hr', 'it', 'training', 'emergency'];
const PRIORITIES = ['low', 'normal', 'high', 'critical'];

const TYPE_LABEL: Record<string, string> = {
  news: 'News', announcement: 'Announcement', promotion: 'Promotion',
  hr: 'HR', it: 'IT', training: 'Training', emergency: 'Emergency',
};
/** A draft that asks for approval goes to an approver first; the server refuses to send it too. 
 * A failed one may be tried again, but not a repeating one: sending by hand ends it. Edit it and schedule it again. */
const canSendNow = (b: { status: string; approvalRequired: boolean; scheduleType: string }) =>
  b.status === 'approved' || (b.status === 'failed' && b.scheduleType !== 'recurring') || (b.status === 'draft' && !b.approvalRequired);
/** Saving an edit makes it a draft again, so a failed one can be corrected and scheduled again. */
const CAN_EDIT = ['draft', 'pending_approval', 'failed'];
const STATUSES = ['draft', 'pending_approval', 'approved', 'scheduled', 'sending', 'sent', 'failed', 'cancelled'];
const PRIORITY_EMOJI: Record<string, string> = { low: '🔵', normal: '📢', high: '🔴', critical: '🚨' };
/** ชื่อกลุ่มผู้รับที่คนอ่านเข้าใจ — ใช้ในประวัติการส่ง */
const AUDIENCE_LABEL: Record<string, string> = {
  sales: 'Sales', customer: 'Customers', agency: 'Agencies',
  all: 'All Contacts', custom: 'Custom Selection',
};
/** Groups of staff, and agencies linked by code - the values of `recipientType` other than 'audience'. */
const RECIPIENT_GROUPS: [string, string][] = [
  ['audience', '🎯 LINE audience (customers, agencies, staff)'],
  ['all', '👥 All staff'], ['sale', '🏃 Sale'], ['closer', '💼 Closer'], ['admin', '⚙️ Admin'],
  ['executive', '👑 Executive (managers and admins)'], ['agency', '🏢 Agencies (LINE-linked)'], ['individual', '👤 Select Individuals'],
];
/** Saved before the audience decided who it goes to: "all staff" and an audience at once. The server refuses to guess. */
const unclearAudience = (b: Pick<Broadcast, 'recipientType' | 'audienceType'>) =>
  b.recipientType === 'all' && !!b.audienceType && b.audienceType !== 'all';
/** Who an announcement goes to, in words - by the one field the sender goes by. */
const goesTo = (b: Pick<Broadcast, 'recipientType' | 'recipientIds' | 'audienceType'>) => {
  if (unclearAudience(b)) return 'Not clear - open Edit and check';
  if (b.recipientType === 'audience') return AUDIENCE_LABEL[b.audienceType ?? 'all'] ?? b.audienceType;
  if (b.recipientType === 'individual') return `${b.recipientIds?.length ?? 0} chosen staff`;
  return (RECIPIENT_GROUPS.find(([v]) => v === b.recipientType)?.[1] ?? b.recipientType).replace(/^\S+ /, '');
};
const PRIORITY_LABEL_TH: Record<string, string> = { low: 'Low', normal: 'Normal', high: 'High', critical: 'Urgent' };

const EMPTY_FORM = {
  title: '', type: 'news', priority: 'normal', content: '',
  imageUrl: '', buttons: [] as { label: string; url: string }[],
  recipientType: 'all', recipientIds: [] as string[],
  scheduleType: 'immediate', scheduledAt: '',
  recurringFreq: 'weekly', recurringTime: '08:30', recurringDay: 1, recurringUntil: '',
  approvalRequired: false,
};

// ─── LINE Preview Component ───────────────────────────────────────────────────

function LinePreview({ title, content, priority, buttons }: {
  title: string; content: string; priority: string; buttons: { label: string; url: string }[];
}) {
  const emoji = PRIORITY_EMOJI[priority] ?? '📢';
  return (
    <Box sx={{ maxWidth: 300, mx: 'auto' }}>
      <Typography variant="caption" color="text.secondary" align="center" display="block" mb={1}>
        LINE OA Preview
      </Typography>
      <Box sx={{
        bgcolor: '#06C755', borderRadius: 3, p: 2,
        boxShadow: '0 4px 16px rgba(0,0,0,0.2)',
      }}>
        <Stack direction="row" spacing={1} alignItems="center" mb={1}>
          <Avatar sx={{ width: 28, height: 28, bgcolor: '#00A846', fontSize: 12 }}>AC</Avatar>
          <Typography variant="caption" sx={{ color: 'rgba(255,255,255,0.9)', fontWeight: 700 }}>
            Agency Care
          </Typography>
        </Stack>
        <Box sx={{ bgcolor: 'background.paper', borderRadius: 2, p: 1.5 }}>
          <Typography variant="body2" fontWeight={700} mb={0.5}>
            {emoji} {title || 'Message Title'}
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'pre-line' }}>
            {(content || 'Message content...').slice(0, 200)}
          </Typography>
          {buttons.length > 0 && (
            <Stack spacing={0.5} mt={1}>
              {buttons.map((b, i) => (
                <Box key={i} sx={{
                  bgcolor: '#06C755', color: '#fff', borderRadius: 1,
                  p: 0.75, textAlign: 'center', fontSize: 12, fontWeight: 700,
                }}>
                  {b.label}
                </Box>
              ))}
            </Stack>
          )}
        </Box>
      </Box>
    </Box>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

export default function BroadcastPage() {
  const { user } = useAuth();
  const isManager = isAboveSales(user);
  const isAdmin = can(user, ADMIN_ROLES);

  const [tab, setTab] = usePageState('broadcast.tab', 0);
  const [stats, setStats] = useState<Stats | null>(null);
  const [broadcasts, setBroadcasts] = useState<Broadcast[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  // Only the History tab gets a box. The Dashboard tab shows the six most recent as cards, where a
  // search would be furniture, and Contacts is its own component with its own filters.
  const { query, setQuery, filter: byText, active: searching } = useTextFilter<Broadcast>(
    (b) => [b.title, b.content, b.type, b.priority, b.status, b.createdBy?.name,
      b.approvedBy?.name, goesTo(b)], '', 'broadcast.q',
  );
  const shownBroadcasts = byText(broadcasts);
  const [employees, setEmployees] = useState<Employee[]>([]);
  // New Announcement goes through the 4-step wizard; the dialog below still handles Edit.
  const [wizardOpen, setWizardOpen] = useState(false);
  const [analytics, setAnalytics] = useState<any>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [analyticsErr, setAnalyticsErr] = useState<string | null>(null);
  const [formErr, setFormErr] = useState('');
  const [formTouched, setFormTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState('');
  const [filterStatus, setFilterStatus] = usePageState('broadcast.status', '', { url: 'status' });

  // Form state
  const [formOpen, setFormOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [formInitial, setFormInitial] = useState({ ...EMPTY_FORM });
  // The LINE audience, used when the recipient group is 'audience'
  // the counter last drilled into, and when: a second drill to the same type applies again
  const [drill, setDrill] = usePageState('broadcast.drill', { type: '', at: 0 });
  const [audience, setAudience] = useState<AudienceQuery>({ audienceType: 'all' });
  const [previewOpen, setPreviewOpen] = useState(false);
  const [templatePickOpen, setTemplatePickOpen] = useState(false);
  const formDirty = formOpen && JSON.stringify(form) !== JSON.stringify(formInitial);
  const guardForm = useUnsavedGuard(formDirty);

  // Detail dialog
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  // The reject reason is required by the endpoint and by the point of rejecting: "no" without a
  // reason sends the author back to a blank page. Same shape as HelpRequestsPage.
  const [rejectFor, setRejectFor] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // ─── Load ──────────────────────────────────────────────────────
  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const params: any = {};
      if (filterStatus) params.status = filterStatus;
      const [bRes, sRes] = await Promise.all([
        api.get<Broadcast[]>('/broadcasts', { params }),
        api.get<Stats>('/broadcasts/stats'),
      ]);
      setBroadcasts(bRes.data ?? []);
      setStats(sRes.data);
      setLoadErr(null);
    } catch (e) { setLoadErr(errMsg(e)); }
    setLoading(false);
  }, [filterStatus]);

  useEffect(() => { loadAll(); }, [loadAll]);

  useEffect(() => {
    api.get<Template[]>('/broadcasts/templates').then(r => setTemplates(r.data ?? [])).catch(() => {});
    if (isManager) api.get<Employee[]>('/employees').then(r => setEmployees(r.data ?? [])).catch(() => {});
  }, [isManager]);

  const loadAnalytics = useCallback(() => {
    setAnalyticsErr(null);
    api.get('/broadcasts/analytics').then(r => setAnalytics(r.data)).catch((e) => setAnalyticsErr(errMsg(e)));
  }, []);
  useEffect(() => {
    if (tab === 4) loadAnalytics();
  }, [tab, loadAnalytics]);

  const flash = (msg: string, isErr = false) => {
    if (isErr) setError(msg); else setSuccess(msg);
    setTimeout(() => { setError(''); setSuccess(''); }, 4000);
  };

  // ─── Form ──────────────────────────────────────────────────────
  const openCreate = () => {
    setEditId(null);
    setAudience({ audienceType: 'all' });
    setForm({ ...EMPTY_FORM });
    setFormInitial({ ...EMPTY_FORM });
    setFormErr(''); setFormTouched(false);
    setFormOpen(true);
  };

  const openEdit = (b: Broadcast) => {
    setEditId(b.id);
    // its own audience: editing the wording used to reset who it was for to everybody
    setAudience({ audienceType: b.audienceType ?? 'all', audienceFilter: b.audienceFilter ?? undefined, includeUnclassified: !!b.includeUnclassified });
    const next = {
      title: b.title, type: b.type, priority: b.priority, content: b.content,
      imageUrl: b.imageUrl ?? '', buttons: b.buttons ?? [],
      recipientType: unclearAudience(b) ? 'audience' : b.recipientType, recipientIds: b.recipientIds ?? [],
      scheduleType: b.scheduleType,
      scheduledAt: b.scheduledAt ? businessNowInput(new Date(b.scheduledAt)) : '',
      recurringFreq: b.recurringFreq ?? 'weekly', recurringTime: b.recurringTime ?? '08:30',
      recurringDay: b.recurringDay ?? 1, recurringUntil: b.recurringUntil ? b.recurringUntil.slice(0, 10) : '',
      approvalRequired: b.approvalRequired,
    };
    setForm(next);
    setFormInitial(next);
    setFormErr(''); setFormTouched(false);
    setFormOpen(true);
  };

  const save = async (): Promise<string | null> => {
    setFormTouched(true);
    if (!form.title.trim()) { setFormErr('Enter a title for the announcement.'); return null; }
    if (!form.content.trim()) { setFormErr('Enter the message content.'); return null; }
    if (form.recipientType === 'individual' && !form.recipientIds.length) { setFormErr('Choose at least one person to send this to.'); return null; }
    setFormErr('');
    setSaving(true);
    try {
      const toAudience = form.recipientType === 'audience';
      const rec = form.scheduleType === 'recurring';
      const payload = {
        ...form,
        // '' clears a date or a picture: left out, the one it had before stayed
        scheduledAt: form.scheduleType === 'scheduled' && form.scheduledAt ? fromBusinessInput(form.scheduledAt) : '',
        recurringFreq: rec ? form.recurringFreq : undefined,
        recurringTime: rec ? form.recurringTime : undefined,
        recurringDay: rec && form.recurringFreq !== 'daily' ? Number(form.recurringDay) : undefined,
        recurringUntil: rec && form.recurringUntil ? new Date(form.recurringUntil).toISOString() : '',
        // Who it goes to is one answer: the audience when that is the group chosen, else nothing of it
        audienceType: toAudience ? audience.audienceType : 'all',
        audienceFilter: toAudience ? audience.audienceFilter ?? {} : {},
        includeUnclassified: toAudience && !!audience.includeUnclassified,
      };
      let savedId: string;
      if (editId) {
        await api.patch(`/broadcasts/${editId}`, payload);
        savedId = editId;
      } else {
        const r = await api.post<{ id: string }>('/broadcasts', payload);
        savedId = r.data.id;
      }
      setFormOpen(false);
      loadAll();
      return savedId;
    } catch (e) { setFormErr(errMsg(e)); return null; } finally { setSaving(false); }
  };

  /** Hand it to an approver, or to the schedule. The server decides which from what was saved. */
  const submitSaved = async () => {
    const id = await save();
    if (!id) return;
    try {
      const r = await api.post<{ status: string }>(`/broadcasts/${id}/submit`);
      flash(r.data.status === 'scheduled' ? 'Scheduled. It goes out by itself at the time you chose.' : 'Sent for approval. An administrator or manager can approve it from this list.');
    } catch (e) { flash(errMsg(e), true); }
    loadAll();
  };

  const applyTemplate = (t: Template) => {
    setForm(f => ({ ...f, type: t.type, content: t.content, buttons: t.buttons ?? [] }));
    setTemplatePickOpen(false);
  };

  // ─── Actions ───────────────────────────────────────────────────
  const sendNow = async (id: string) => {
    try {
      setLoading(true);
      const r = await api.post<{ ok: boolean; sentCount: number; failedCount: number; matchedTotal?: number; withLine?: number; totalLinked?: number }>(`/broadcasts/${id}/send`);
      const d = r.data;
      if (d.sentCount > 0) {
        flash(`Sent successfully to ${d.sentCount} recipient(s)${d.failedCount > 0 ? ` (${d.failedCount} failed)` : ''}`);
      } else if (broadcasts.find((b) => b.id === id)?.recipientType === 'audience' && !d.withLine) {
        flash('0 sent — nobody is in this LINE audience right now. Check the Contacts tab, or choose another audience.', true);
      } else if ((d.totalLinked ?? 0) === 0) {
        flash('0 sent — no one has linked their LINE yet. Ask staff to link LINE (LIFF app), or add their LINE User ID under Employees.', true);
      } else if ((d.matchedTotal ?? 0) === 0) {
        flash('0 sent — no staff match this audience. Change the recipient group (Sales / Closer / Individual…).', true);
      } else if ((d.withLine ?? 0) === 0) {
        flash(`0 sent — ${d.matchedTotal} staff match this audience but none of them have linked LINE (${d.totalLinked} linked in other groups). Pick the right group or have these staff link LINE.`, true);
      } else {
        flash(`0 sent — ${d.failedCount} failed. Check the LINE token / logs.`, true);
      }
      loadAll();
    } catch (e) { flash(errMsg(e), true); } finally { setLoading(false); }
  };

  const approve = async (id: string) => {
    try { await api.post(`/broadcasts/${id}/approve`); flash('Approved successfully'); loadAll(); }
    catch (e) { flash(errMsg(e), true); }
  };

  /**
   * Send it back to the author with a reason, instead of the only two answers an approver had.
   *
   * Until now the choices were Approve, or Delete — and Delete takes the send history with it. The
   * endpoint has always been here: it puts the broadcast back to `draft`, writes `rejectedReason`
   * and logs a `rejected` action. Nothing called it, so that column was written by nothing and the
   * log never carried the word.
   */
  const doReject = async () => {
    if (!rejectFor || !rejectReason.trim()) return;
    const id = rejectFor;
    setRejectFor(null);
    try { await api.post(`/broadcasts/${id}/reject`, { reason: rejectReason }); flash('Sent back to the author'); loadAll(); }
    catch (e) { flash(errMsg(e), true); }
    finally { setRejectReason(''); }
  };

  /** Stop one that is approved or scheduled but has not gone out. Not a delete — the row stays. */
  const cancelBroadcast = async (id: string) => {
    if (!(await confirmAction({
      title: 'Cancel this announcement?',
      message: 'It will not be sent. The announcement and its history stay — this is not a delete.',
      confirmLabel: 'Yes, cancel it',
    }))) return;
    try { await api.post(`/broadcasts/${id}/cancel`); flash('Cancelled'); loadAll(); }
    catch (e) { flash(errMsg(e), true); }
  };

  const remove = async (id: string) => {
    if (!(await confirmAction({ title: 'Delete this announcement?', message: 'The announcement and its send history will be removed. This can\'t be undone.', destructive: true }))) return;
    try { await api.delete(`/broadcasts/${id}`); flash('Deleted'); loadAll(); }
    catch (e) { flash(errMsg(e), true); }
  };

  const loadDetail = async (id: string) => {
    setDetailId(id); setDetail(null);
    try { const r = await api.get(`/broadcasts/${id}`); setDetail(r.data); }
    catch (e) { flash(errMsg(e), true); }
  };

  // ─── AI Draft ─────────────────────────────────────────────────
  const aiDraft = async () => {
    if (!form.title) { setFormErr('Enter a title first, then click Draft with AI.'); return; }
    try {
      /**
       * `/broadcasts/ai-draft`, not `/analytics/ai-chat` (owner, 2026-10-30).
       *
       * `/analytics/ai-chat` exists nowhere in the API — the analytics controller declares exactly
       * one route, `POST insights` — so this button has never worked. The catch below used to say
       * "AI is not available RIGHT NOW … try again later", which reads as a passing outage; anyone
       * who pressed it would have come back tomorrow to the same thing. The message now comes from
       * the server, which knows whether AI is switched off or the call simply failed.
       *
       * The server builds the prompt. The brief sent here is facts, not instructions, so the rule
       * about what the model may invent lives in one place instead of in every caller.
       */
      const r = await api.post<{ content: string }>('/broadcasts/ai-draft', {
        title: form.title,
        type: TYPE_LABEL[form.type] ?? form.type,
        audience: goesTo({ ...form, audienceType: form.recipientType === 'audience' ? audience.audienceType : 'all' }),
        notes: form.content?.trim() || undefined,  // whatever they started typing is the brief
      });
      const draft = r.data?.content?.trim();
      // An empty draft is not a draft — saying so beats silently wiping what they typed.
      if (!draft) { setFormErr('The assistant returned nothing to use. Try again, or write it yourself.'); return; }
      setForm(f => ({ ...f, content: draft }));
    } catch (e) { setFormErr(errMsg(e)); }
  };

  // ─── Render ───────────────────────────────────────────────────
  return (
    <Box p={3}>
      {/* Header */}
      <Box display="flex" justifyContent="space-between" alignItems="center" mb={2}>
        <Box>
          <Stack direction="row" alignItems="center" spacing={1}>
            <Campaign sx={{ color: '#06C755', fontSize: 28 }} />
            <Typography variant="h5" fontWeight={700}>LINE Broadcast Center</Typography>
          </Stack>
          <Typography variant="body2" color="text.secondary">Send messages via LINE OA to staff, agencies and customers</Typography>
        </Box>
        <Stack direction="row" spacing={1}>
          <Tooltip title="Refresh"><IconButton aria-label="Refresh" onClick={loadAll}><Refresh /></IconButton></Tooltip>
          {isManager && (
            <Button startIcon={<Add />} variant="contained" onClick={() => setWizardOpen(true)}
              sx={{ bgcolor: '#06C755', '&:hover': { bgcolor: '#00A846' } }}>
              New Announcement
            </Button>
          )}
        </Stack>
      </Box>

      {success && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSuccess('')}>{success}</Alert>}
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}

      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
        <Tab icon={<Dashboard fontSize="small" />} label="Overview" iconPosition="start" />
        <Tab icon={<PeopleAltRounded fontSize="small" />} label="Contacts" iconPosition="start" />
        <Tab icon={<History fontSize="small" />} label="Send History" iconPosition="start" />
        <Tab icon={<Article fontSize="small" />} label="Templates" iconPosition="start" />
        <Tab icon={<Analytics fontSize="small" />} label="Analytics" iconPosition="start" />
      </Tabs>

      {/* ── Tab 0: Dashboard ── */}
      {tab === 0 && (
        <>
          {/* LINE audience counters — click to drill into the Contacts tab */}
          <AudienceCounters onDrill={(f: string) => { setDrill({ type: f, at: Date.now() }); setTab(1); }} />
          {/* Stats */}
          <Grid container spacing={2} mb={3}>
            {[
              { label: 'Total', value: stats?.total ?? '—', color: '#4F46E5' },
              { label: 'Draft', value: stats?.draft ?? '—', color: '#6B7280' },
              { label: 'Scheduled', value: stats?.scheduled ?? '—', color: '#2563EB' },
              { label: 'Sent', value: stats?.sent ?? '—', color: '#16A34A' },
              { label: 'Failed', value: stats?.failed ?? '—', color: '#DC2626' },
            ].map((c) => (
              <Grid item xs={6} sm={4} md={2.4} key={c.label}>
                <Card variant="outlined" sx={{ borderTop: `3px solid ${c.color}`, textAlign: 'center' }}>
                  <CardContent sx={{ py: 1.5, px: 2, '&:last-child': { pb: 1.5 } }}>
                    <Typography variant="h5" fontWeight={700} sx={{ color: c.color }}>{c.value}</Typography>
                    <Typography variant="caption" color="text.secondary">{c.label}</Typography>
                  </CardContent>
                </Card>
              </Grid>
            ))}
          </Grid>

          {/* Recent broadcasts */}
          <Typography variant="subtitle1" fontWeight={700} mb={1}>Recent</Typography>
          {loadErr ? <LoadError what="announcements" error={loadErr} onRetry={loadAll} />
          : loading && broadcasts.length === 0 ? <ListSkeleton rows={4} />
          : !loading && broadcasts.length === 0 ? (
            <Paper variant="outlined">
              <EmptyState icon={<Campaign />} title="No announcements yet"
                message={isManager ? 'Create an announcement to send it to staff through LINE OA.' : 'Announcements sent through LINE OA will show up here.'}
                onCreate={isManager ? () => setWizardOpen(true) : undefined} createLabel="New Announcement" />
            </Paper>
          ) : (
            <Stack spacing={1.5}>
              {broadcasts.slice(0, 6).map((b) => (
                <Paper key={b.id} sx={{ p: 2, cursor: 'pointer', '&:hover': { boxShadow: 4 } }}
                  onClick={() => loadDetail(b.id)}>
                  <Stack direction="row" alignItems="flex-start" spacing={2}>
                    <Box sx={{ fontSize: 24 }}>{PRIORITY_EMOJI[b.priority] ?? '📢'}</Box>
                    <Box flex={1} minWidth={0}>
                      <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap">
                        <Typography fontWeight={700} noWrap>{b.title}</Typography>
                        <Chip label={statusLabel(b.status)} size="small" color={statusColor(b.status)} />
                        <Chip label={TYPE_LABEL[b.type] ?? b.type} size="small" variant="outlined" />
                      </Stack>
                      <Typography variant="caption" color="text.secondary" display="block">
                        Goes to: {goesTo(b)}
                        {b.sentAt ? ` · Sent ${b.sentCount} · Failed ${b.failedCount}` : ''}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" display="block">
                        By <StaffName name={b.createdBy?.name} userId={b.createdBy?.id} inline variant="caption" size={18} /> · {formatDate(b.createdAt)}
                      </Typography>
                    </Box>
                    <Stack direction="row" spacing={0.5}>
                      {canSendNow(b) && isManager && (
                        <Tooltip title="Send Now">
                          <IconButton size="small" color="success" aria-label="Send now" onClick={(e) => { e.stopPropagation(); sendNow(b.id); }}>
                            <Send fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      )}
                      {b.status === 'pending_approval' && isAdmin && (
                        <Tooltip title="Approve">
                          <IconButton size="small" color="success" aria-label="Approve" onClick={(e) => { e.stopPropagation(); approve(b.id); }}>
                            <CheckCircle fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      )}
                      {b.status === 'pending_approval' && isAdmin && (
                        <Tooltip title="Reject — send back with a reason">
                          <IconButton size="small" color="error" aria-label="Reject" onClick={(e) => { e.stopPropagation(); setRejectFor(b.id); }}>
                            <Cancel fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      )}
                      {['approved', 'scheduled'].includes(b.status) && isManager && (
                        <Tooltip title="Cancel — stop this one being sent">
                          <IconButton size="small" color="warning" aria-label="Cancel" onClick={(e) => { e.stopPropagation(); cancelBroadcast(b.id); }}>
                            <Block fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      )}
                      {CAN_EDIT.includes(b.status) && isManager && (
                        <Tooltip title="Edit">
                          <IconButton size="small" aria-label="Edit" onClick={(e) => { e.stopPropagation(); openEdit(b); }}>
                            <Edit fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      )}
                    </Stack>
                  </Stack>
                </Paper>
              ))}
            </Stack>
          )}
        </>
      )}

      {/* ── Tab 1: History ── */}
      {/* ── Tab 1: LINE Contacts ── */}
      {tab === 1 && <LineContactsTab initialType={drill.type} drillAt={drill.at} />}

      {tab === 2 && (
        <>
          <Stack direction="row" spacing={2} mb={2} flexWrap="wrap" alignItems="center">
            <FormControl size="small" sx={{ minWidth: 150 }}>
              <InputLabel>Status</InputLabel>
              <Select value={filterStatus} label="Status" onChange={e => setFilterStatus(e.target.value)}>
                <MenuItem value="">All</MenuItem>
                {STATUSES.map((k) => <MenuItem key={k} value={k}>{statusLabel(k)}</MenuItem>)}
              </Select>
            </FormControl>
            <SearchField value={query} onChange={setQuery}
              placeholder="Search title, message, sender or status" width={320} />
            {searching && (
              <Typography variant="caption" color="text.secondary">
                {shownBroadcasts.length} of {broadcasts.length}
              </Typography>
            )}
            {/* The PDF prints the table as rendered, so it already follows both filters. */}
            <ExportPdfButton tableId="broadcast-table" filename="broadcasts" title="Broadcast" size="small" />
          </Stack>
          {loadErr ? <LoadError what="send history" error={loadErr} onRetry={loadAll} /> : (
          <Paper id="broadcast-table" sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow sx={{ bgcolor: 'action.hover' }}>
                  {['Date', 'Title', 'Type', 'Sender', 'Goes to', 'Sent', 'Failed', 'Status', ''].map(h => (
                    <TableCell key={h} sx={{ fontWeight: 700 }}>{h}</TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {loading ? (
                  <TableSkeleton rows={6} cols={9} />
                ) : broadcasts.length === 0 ? (
                  <TableRow><TableCell colSpan={9} sx={{ p: 0 }}>
                    {filterStatus
                      ? <EmptyState title="No matching announcements" message="Nothing has this status. Clear the Status filter to see all announcements." />
                      : <EmptyState icon={<History />} title="No announcements sent yet" message="Announcements you create and send will be listed here with how many were sent and failed." />}
                  </TableCell></TableRow>
                ) : shownBroadcasts.length === 0 ? (
                  <NoMatchRow query={query} cols={9} what="announcement" onClear={() => setQuery('')} />
                ) : shownBroadcasts.map(b => (
                  <TableRow key={b.id} hover sx={{ cursor: 'pointer' }} onClick={() => loadDetail(b.id)}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {formatDate(b.createdAt)}
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600}>{b.title}</Typography>
                    </TableCell>
                    <TableCell><Chip label={TYPE_LABEL[b.type] ?? b.type} size="small" variant="outlined" /></TableCell>
                    <TableCell><StaffName name={b.createdBy?.name} userId={b.createdBy?.id} /></TableCell>
                    <TableCell>{goesTo(b)}</TableCell>
                    <TableCell>{b.sentCount}</TableCell>
                    <TableCell>{b.failedCount || '—'}</TableCell>
                    <TableCell>
                      <Chip label={statusLabel(b.status)} size="small" color={statusColor(b.status)} />
                    </TableCell>
                    <TableCell onClick={e => e.stopPropagation()}>
                      <Stack direction="row" spacing={0.5}>
                        {canSendNow(b) && isManager && (
                          <Tooltip title="Send">
                            <IconButton size="small" color="success" aria-label="Send" onClick={() => sendNow(b.id)}>
                              <Send fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                        {b.status === 'pending_approval' && isAdmin && (
                          <Tooltip title="Approve">
                            <IconButton size="small" color="success" aria-label="Approve" onClick={() => approve(b.id)}>
                              <CheckCircle fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                        {b.status === 'pending_approval' && isAdmin && (
                          <Tooltip title="Reject — send back with a reason">
                            <IconButton size="small" color="error" aria-label="Reject" onClick={() => setRejectFor(b.id)}>
                              <Cancel fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                        {['approved', 'scheduled'].includes(b.status) && isManager && (
                          <Tooltip title="Cancel — stop this one being sent">
                            <IconButton size="small" color="warning" aria-label="Cancel" onClick={() => cancelBroadcast(b.id)}>
                              <Block fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                        {CAN_EDIT.includes(b.status) && isManager && (
                          <Tooltip title="Edit"><IconButton size="small" aria-label="Edit" onClick={() => openEdit(b)}><Edit fontSize="small" /></IconButton></Tooltip>
                        )}
                        {!['sent', 'sending'].includes(b.status) && isAdmin && (
                          <Tooltip title="Delete"><IconButton size="small" color="error" aria-label="Delete announcement" onClick={() => remove(b.id)}><Delete fontSize="small" /></IconButton></Tooltip>
                        )}
                      </Stack>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Paper>
          )}
        </>
      )}

      {/* ── Tab 2: Templates ── */}
      {tab === 3 && (
        <Grid container spacing={2}>
          {templates.map(t => (
            <Grid item xs={12} sm={6} md={4} key={t.id}>
              <Card variant="outlined" sx={{ height: '100%' }}>
                <CardContent>
                  <Stack direction="row" alignItems="center" spacing={1} mb={1}>
                    <Chip label={TYPE_LABEL[t.type] ?? t.type} size="small" color="primary" />
                    <Typography variant="subtitle2" fontWeight={700} flex={1} noWrap>{t.name}</Typography>
                  </Stack>
                  <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'pre-line', display: '-webkit-box', WebkitLineClamp: 4, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                    {t.content}
                  </Typography>
                </CardContent>
                <Box px={2} pb={2}>
                  <Button size="small" startIcon={<ContentCopy />}
                    onClick={() => { openCreate(); setTab(0); applyTemplate(t); }}>
                    Use This Template
                  </Button>
                </Box>
              </Card>
            </Grid>
          ))}
          {templates.length === 0 && (
            <Grid item xs={12}><EmptyState icon={<Article />} title="No templates yet" message="Saved message templates will appear here so you can reuse them for new announcements." /></Grid>
          )}
        </Grid>
      )}

      {/* ── Tab 3: Analytics ── */}
      {tab === 4 && (
        <Box>
          {analyticsErr ? <LoadError what="broadcast analytics" error={analyticsErr} onRetry={loadAnalytics} />
          : !analytics ? <Box textAlign="center" p={4}><CircularProgress /></Box> : (
            <>
              <Grid container spacing={2} mb={3}>
                {[
                  { label: 'Total Sent', value: analytics.totalSent, color: '#4F46E5' },
                  { label: 'Total Failed', value: analytics.totalFailed, color: '#DC2626' },
                  { label: 'Announcements', value: (analytics.series ?? []).length, color: '#2563EB' },
                ].map(c => (
                  <Grid item xs={6} sm={4} key={c.label}>
                    <Card variant="outlined" sx={{ borderTop: `3px solid ${c.color}`, textAlign: 'center' }}>
                      <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                        <Typography variant="h5" fontWeight={700} sx={{ color: c.color }}>{c.value}</Typography>
                        <Typography variant="caption" color="text.secondary">{c.label}</Typography>
                      </CardContent>
                    </Card>
                  </Grid>
                ))}
              </Grid>

              <Paper sx={{ p: 2 }}>
                <Typography variant="subtitle2" fontWeight={700}>Sent — Last 30 Days</Typography>
                <Typography variant="caption" color="text.secondary" display="block" mb={2}>
                  LINE does not tell us who received, opened or clicked these messages, so there are no read figures.
                </Typography>
                <Stack spacing={1}>
                  {(analytics.series ?? []).slice(-14).map((s: any, i: number) => (
                    <Stack key={i} direction="row" alignItems="center" spacing={1}>
                      <Typography variant="caption" sx={{ minWidth: 80 }}>{s.date}</Typography>
                      <LinearProgress
                        variant="determinate"
                        value={Math.round((s.sent / Math.max(1, ...(analytics.series ?? []).map((x: any) => x.sent))) * 100)}
                        sx={{ flex: 1, height: 10, borderRadius: 4,
                          '& .MuiLinearProgress-bar': { bgcolor: '#06C755' } }}
                      />
                      <Typography variant="caption" sx={{ minWidth: 40 }}>
                        {s.sent}
                      </Typography>
                    </Stack>
                  ))}
                  {(analytics.series ?? []).length === 0 && (
                    <Typography color="text.secondary" align="center" py={2}>No data yet</Typography>
                  )}
                </Stack>
              </Paper>
            </>
          )}
        </Box>
      )}

      <BroadcastWizard open={wizardOpen} onClose={() => setWizardOpen(false)}
        onSaved={loadAll} employees={employees} />

      {/* ── Create / Edit Dialog ── */}
      <Dialog open={formOpen} onClose={guardForm(() => setFormOpen(false))} maxWidth="md" fullWidth
        PaperProps={{ sx: { backgroundImage: 'none', bgcolor: 'background.paper' } }}
        slotProps={{ backdrop: { sx: { bgcolor: 'rgba(0,0,0,0.75)' } } }}>
        <DialogTitle>
          <Stack direction="row" alignItems="center" spacing={1}>
            <Campaign sx={{ color: '#06C755' }} />
            <span>{editId ? 'Edit Announcement' : 'New Announcement'}</span>
          </Stack>
        </DialogTitle>
        <DialogContent dividers>
          {formErr && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setFormErr('')}>{formErr}</Alert>}
          <Grid container spacing={2}>
            {/* Header row */}
            <Grid item xs={12}>
              <Stack direction="row" spacing={1} justifyContent="flex-end" mb={1}>
                <Button size="small" startIcon={<Article />} variant="outlined"
                  onClick={() => setTemplatePickOpen(true)}>
                  Use Template
                </Button>
                <Button size="small" startIcon={<SmartToy />} variant="outlined"
                  onClick={aiDraft}>
                  Draft with AI
                </Button>
                <Button size="small" startIcon={<Preview />} variant="outlined"
                  onClick={() => setPreviewOpen(true)}>
                  Preview
                </Button>
              </Stack>
            </Grid>

            <Grid item xs={12}>
              <TextField label="Title" required fullWidth size="small" value={form.title}
                error={formTouched && !form.title.trim()} helperText={formTouched && !form.title.trim() ? 'Enter a title for the announcement' : undefined}
                onChange={e => setForm(f => ({ ...f, title: e.target.value }))} />
            </Grid>

            <Grid item xs={6} sm={4}>
              <FormControl fullWidth size="small">
                <InputLabel>Type</InputLabel>
                <Select value={form.type} label="Type" onChange={e => setForm(f => ({ ...f, type: e.target.value }))}>
                  {TYPES.map(t => <MenuItem key={t} value={t}>{TYPE_LABEL[t]}</MenuItem>)}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={6} sm={4}>
              <FormControl fullWidth size="small">
                <InputLabel>Priority</InputLabel>
                <Select value={form.priority} label="Priority" onChange={e => setForm(f => ({ ...f, priority: e.target.value }))}>
                  {PRIORITIES.map(p => <MenuItem key={p} value={p}>{PRIORITY_EMOJI[p]} {PRIORITY_LABEL_TH[p] ?? p}</MenuItem>)}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12} sm={4}>
              <FormControlLabel
                control={<Switch checked={form.approvalRequired}
                  onChange={e => setForm(f => ({ ...f, approvalRequired: e.target.checked }))} />}
                label="Require Approval Before Sending"
              />
            </Grid>

            <Grid item xs={12}>
              <TextField label="Content" required fullWidth multiline rows={6} size="small"
                value={form.content}
                error={formTouched && !form.content.trim()} helperText={formTouched && !form.content.trim() ? 'Enter the message content' : undefined}
                onChange={e => setForm(f => ({ ...f, content: e.target.value }))}
                placeholder="Write your message..." />
            </Grid>

            <Grid item xs={12}>
              <TextField label="Image URL (optional)" fullWidth size="small"
                value={form.imageUrl}
                onChange={e => setForm(f => ({ ...f, imageUrl: e.target.value }))} />
            </Grid>

            <Grid item xs={12}><Divider><Typography variant="caption">Recipients</Typography></Divider></Grid>
            <Grid item xs={12} sm={6}>
              <FormControl fullWidth size="small">
                <InputLabel>Goes to</InputLabel>
                <Select value={form.recipientType} label="Goes to"
                  onChange={e => setForm(f => ({ ...f, recipientType: e.target.value }))}>
                  {RECIPIENT_GROUPS.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
                </Select>
              </FormControl>
            </Grid>
            {form.recipientType === 'audience' && (
              <Grid item xs={12}>
                <AudienceSelector value={audience} onChange={setAudience} broadcastType={form.type} />
              </Grid>
            )}

            {form.recipientType === 'individual' && (
              <Grid item xs={12} sm={6}>
                <FormControl fullWidth size="small">
                  <InputLabel>Select Employees</InputLabel>
                  <Select
                    multiple value={form.recipientIds} label="Select Employees"
                    onChange={e => setForm(f => ({ ...f, recipientIds: e.target.value as string[] }))}
                    renderValue={(sel) => `${(sel as string[]).length} selected`}
                  >
                    {employees.map(e => (
                      <MenuItem key={e.id} value={e.id}>
                        <Badge variant="dot" color={form.recipientIds.includes(e.id) ? 'success' : 'default'} sx={{ mr: 1 }} />
                        {e.name} ({e.code})
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Grid>
            )}

            <Grid item xs={12}><Divider><Typography variant="caption">Delivery</Typography></Divider></Grid>

            <Grid item xs={12} sm={4}>
              <FormControl fullWidth size="small">
                <InputLabel>Send Time</InputLabel>
                <Select value={form.scheduleType} label="Send Time"
                  onChange={e => setForm(f => ({ ...f, scheduleType: e.target.value }))}>
                  <MenuItem value="immediate">⚡ Send Immediately</MenuItem>
                  <MenuItem value="scheduled">📅 Schedule</MenuItem>
                  <MenuItem value="recurring">🔄 Recurring</MenuItem>
                </Select>
              </FormControl>
            </Grid>

            {form.scheduleType === 'scheduled' && (
              <Grid item xs={12} sm={8}>
                <TextField label="Date & Time" type="datetime-local" fullWidth size="small"
                  value={form.scheduledAt} InputLabelProps={{ shrink: true }}
                  onChange={e => setForm(f => ({ ...f, scheduledAt: e.target.value }))} />
              </Grid>
            )}

            {form.scheduleType === 'recurring' && (
              <>
                <Grid item xs={6} sm={4}>
                  <FormControl fullWidth size="small">
                    <InputLabel>Frequency</InputLabel>
                    <Select value={form.recurringFreq} label="Frequency"
                      onChange={e => setForm(f => ({ ...f, recurringFreq: e.target.value }))}>
                      <MenuItem value="daily">Daily</MenuItem>
                      <MenuItem value="weekly">Weekly</MenuItem>
                      <MenuItem value="monthly">Monthly</MenuItem>
                    </Select>
                  </FormControl>
                </Grid>
                <Grid item xs={6} sm={4}>
                  <TextField label="Time" type="time" fullWidth size="small"
                    value={form.recurringTime} InputLabelProps={{ shrink: true }}
                    onChange={e => setForm(f => ({ ...f, recurringTime: e.target.value }))} />
                </Grid>
                {form.recurringFreq === 'weekly' && (
                  <Grid item xs={6} sm={4}>
                    <FormControl fullWidth size="small">
                      <InputLabel>Day of week</InputLabel>
                      <Select value={form.recurringDay} label="Day of week"
                        onChange={e => setForm(f => ({ ...f, recurringDay: Number(e.target.value) }))}>
                        {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, i) => (
                          <MenuItem key={i} value={i}>{d}</MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                  </Grid>
                )}
                {form.recurringFreq === 'monthly' && (
                  <Grid item xs={6} sm={4}>
                    <TextField label="Day of month" type="number" fullWidth size="small"
                      inputProps={{ min: 1, max: 28 }} value={form.recurringDay}
                      onChange={e => setForm(f => ({ ...f, recurringDay: Math.min(28, Math.max(1, Number(e.target.value) || 1)) }))} />
                  </Grid>
                )}
                <Grid item xs={6} sm={4}>
                  <TextField label="Until (optional)" type="date" fullWidth size="small"
                    value={form.recurringUntil} InputLabelProps={{ shrink: true }}
                    onChange={e => setForm(f => ({ ...f, recurringUntil: e.target.value }))} />
                </Grid>
                <Grid item xs={12}>
                  <Typography variant="caption" color="text.secondary">
                    🔄 Recurring sends automatically at the set time (Thailand time) once approved. Times shown are Asia/Bangkok.
                  </Typography>
                </Grid>
              </>
            )}
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={guardForm(() => setFormOpen(false))}>Cancel</Button>
          <Button variant="outlined" onClick={() => save()} disabled={!form.title || saving}>
            Save Draft
          </Button>
          {form.approvalRequired ? (
            <Button variant="contained" color="warning"
              onClick={() => void submitSaved()}
              disabled={!form.title || !form.content || saving}>
              Submit for Approval
            </Button>
          ) : form.scheduleType !== 'immediate' ? (
            <Button variant="contained" onClick={() => void submitSaved()}
              disabled={!form.title || !form.content || saving || (form.scheduleType === 'scheduled' && !form.scheduledAt)}>
              Save & Schedule
            </Button>
          ) : (
            <Button variant="contained"
              onClick={async () => {
                const id = await save();
                if (id) await sendNow(id);
              }}
              sx={{ bgcolor: '#06C755', '&:hover': { bgcolor: '#00A846' } }}
              disabled={!form.title || !form.content || saving} startIcon={<Send />}>
              Save & Send
            </Button>
          )}
        </DialogActions>
      </Dialog>

      {/* ── Preview Dialog ── */}
      <Dialog open={previewOpen} onClose={() => setPreviewOpen(false)} maxWidth="xs" fullWidth
        PaperProps={{ sx: { backgroundImage: 'none', bgcolor: 'background.paper' } }}>
        <DialogTitle>LINE OA Preview</DialogTitle>
        <DialogContent>
          <LinePreview title={form.title} content={form.content}
            priority={form.priority} buttons={form.buttons} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPreviewOpen(false)}>Close</Button>
        </DialogActions>
      </Dialog>

      {/* ── Template Picker ── */}
      <Dialog open={templatePickOpen} onClose={() => setTemplatePickOpen(false)} maxWidth="sm" fullWidth
        PaperProps={{ sx: { backgroundImage: 'none', bgcolor: 'background.paper' } }}>
        <DialogTitle>Select Template</DialogTitle>
        <DialogContent>
          <List>
            {templates.map(t => (
              <ListItemButton key={t.id} onClick={() => applyTemplate(t)}>
                <ListItemText
                  primary={<Stack direction="row" spacing={1} alignItems="center">
                    <Chip label={TYPE_LABEL[t.type] ?? t.type} size="small" color="primary" />
                    <span>{t.name}</span>
                  </Stack>}
                  secondary={t.content.slice(0, 80) + '...'}
                />
              </ListItemButton>
            ))}
          </List>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setTemplatePickOpen(false)}>Close</Button>
        </DialogActions>
      </Dialog>

      {/* ── Detail Dialog ── */}
      <Dialog open={!!detailId} onClose={() => setDetailId(null)} maxWidth="md" fullWidth
        PaperProps={{ sx: { backgroundImage: 'none', bgcolor: 'background.paper' } }}>
        <DialogTitle>
          <Stack direction="row" alignItems="center" spacing={1}>
            <span>{detail?.title ?? '...'}</span>
            {detail && <Chip label={statusLabel(detail.status)} size="small" color={statusColor(detail.status)} />}
          </Stack>
        </DialogTitle>
        <DialogContent dividers>
          {!detail ? <Box textAlign="center" p={4}><CircularProgress /></Box> : (
            <Grid container spacing={2}>
              <Grid item xs={12} sm={6}>
                <Typography variant="caption" color="text.secondary">Created By</Typography>
                <StaffName name={detail.createdBy?.name} userId={detail.createdBy?.id} variant="body1" />
              </Grid>
              <Grid item xs={12} sm={6}>
                <Typography variant="caption" color="text.secondary">Sent At</Typography>
                <Typography>{formatDateTime(detail.sentAt)}</Typography>
              </Grid>
              <Grid item xs={12}>
                <Typography variant="caption" color="text.secondary">Goes To</Typography>
                <Typography>{goesTo(detail)}</Typography>
              </Grid>

              <Grid item xs={12}>
                <Typography variant="caption" color="text.secondary">Content</Typography>
                <Paper variant="outlined" sx={{ p: 2, whiteSpace: 'pre-line', mt: 0.5 }}>
                  {detail.content}
                </Paper>
              </Grid>

              {/* Stats */}
              <Grid item xs={12}>
                <Stack direction="row" spacing={2} flexWrap="wrap">
                  {[
                    { l: 'Sent', v: detail.sentCount, c: '#4F46E5' },
                    { l: 'Failed', v: detail.failedCount, c: '#DC2626' },
                  ].map(s => (
                    <Box key={s.l} sx={{ textAlign: 'center', minWidth: 80 }}>
                      <Typography variant="h5" fontWeight={700} sx={{ color: s.c }}>{s.v}</Typography>
                      <Typography variant="caption" color="text.secondary">{s.l}</Typography>
                    </Box>
                  ))}
                </Stack>
              </Grid>

              {/* Logs */}
              {detail.logs?.length > 0 && (
                <Grid item xs={12}>
                  <Typography variant="subtitle2" fontWeight={700} mb={1}>Send History</Typography>
                  <List dense disablePadding>
                    {detail.logs.map((log: any) => (
                      <ListItem key={log.id} disableGutters>
                        <ListItemText
                          primary={<>{log.action} — {log.user?.name
                            ? <StaffName name={log.user.name} userId={log.userId} inline variant="inherit" size={18} />
                            : 'System'}</>}
                          secondary={`${formatDateTime(log.createdAt)}${log.detail ? ' · ' + log.detail : ''}`}
                        />
                      </ListItem>
                    ))}
                  </List>
                </Grid>
              )}
            </Grid>
          )}
        </DialogContent>
        <DialogActions>
          {detail && canSendNow(detail) && isManager && (
            <Button variant="contained" startIcon={<Send />}
              sx={{ bgcolor: '#06C755', '&:hover': { bgcolor: '#00A846' } }}
              onClick={() => { sendNow(detail.id); setDetailId(null); }}>
              Send Now
            </Button>
          )}
          {detail && detail.status === 'pending_approval' && isAdmin && (
            <Button variant="contained" color="success" startIcon={<CheckCircle />}
              onClick={() => { approve(detail.id); setDetailId(null); }}>
              Approve
            </Button>
          )}
          {detail && detail.status === 'pending_approval' && isAdmin && (
            <Button variant="outlined" color="error" startIcon={<Cancel />}
              onClick={() => { setRejectFor(detail.id); setDetailId(null); }}>
              Reject
            </Button>
          )}
          {detail && ['approved', 'scheduled'].includes(detail.status) && isManager && (
            <Button variant="outlined" color="warning" startIcon={<Block />}
              onClick={() => { cancelBroadcast(detail.id); setDetailId(null); }}>
              Cancel sending
            </Button>
          )}
          <Button onClick={() => setDetailId(null)}>Close</Button>
        </DialogActions>
      </Dialog>

      {/* Reject reason — required, because the author is the one who has to act on it. */}
      <Dialog open={!!rejectFor} onClose={() => setRejectFor(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Send back to the author</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            The announcement goes back to draft so it can be edited and submitted again. Nothing is
            deleted.
          </Typography>
          <TextField autoFocus fullWidth size="small" multiline minRows={2} label="Reason *"
            value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} sx={{ mt: 1 }} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => { setRejectFor(null); setRejectReason(''); }}>Close</Button>
          <Button variant="contained" color="error" onClick={doReject} disabled={!rejectReason.trim()}>
            Reject
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
