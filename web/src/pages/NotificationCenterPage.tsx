import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Typography, Paper, Switch, FormControlLabel, Button, Chip,
  Table, TableHead, TableRow, TableCell, TableBody, Alert, Tabs, Tab,
  TextField, Select, MenuItem, FormControl, InputLabel, CircularProgress,
  Divider, Grid, Card, CardContent, CardHeader, IconButton, Tooltip,
  Dialog, DialogTitle, DialogContent, DialogActions, Checkbox, Stack, Link,
} from '@mui/material';
import { Send, Settings, History, NotificationsActive, CheckCircle, Error, PlayArrow, Description, Add, Edit, Delete, MonitorHeart } from '@mui/icons-material';
import { useT } from '../i18n';
import { api, errMsg } from '../api/client';
import { ExportPdfButton } from '../components/ExportPdfButton';
import { statusColor } from '../utils/status';
import { formatDateTime } from '../utils/format';
import { confirmAction } from '../components/confirm';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { CardSkeleton, TableSkeleton } from '../components/Skeletons';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { usePageState } from '../hooks/usePageState';
import { useAuth } from '../auth/AuthContext';
import NotificationSwitches from '../components/NotificationSwitches';
import CronHealth from '../components/CronHealth';
import Attachments from '../components/Attachments';

interface NotifSetting {
  id: string;
  notifType: string;
  label: string;
  isEnabled: boolean;
  cronTime: string;
  channelInApp: boolean;
  channelPush: boolean;
  channelLine: boolean;
  channelEmail: boolean;
  channelSms: boolean;
}


interface NotifTemplate {
  id: string;
  name: string;
  event: string;
  channels: string[];
  subject: string | null;
  body: string;
  isActive: boolean;
}

const CHANNELS: { key: keyof NotifSetting; label: string }[] = [
  { key: 'channelInApp', label: 'In-App' },
  { key: 'channelPush', label: 'Push' },
  { key: 'channelLine', label: 'LINE' },
  { key: 'channelEmail', label: 'Email' },
  { key: 'channelSms', label: 'SMS' },
];

const TEMPLATE_CHANNELS = ['in_app', 'push', 'line', 'email', 'sms'];
const TEMPLATE_CHANNEL_LABELS: Record<string, string> = { in_app: 'In-App', push: 'Push', line: 'LINE', email: 'Email', sms: 'SMS' };

interface NotifLog {
  id: string;
  notifType: string;
  channel: string;
  recipient: { name: string; code: string };
  role: string;
  taskCount: number;
  overdueCount: number;
  status: string;
  sentAt: string | null;
  createdAt: string;
}

const NOTIF_TYPE_LABELS: Record<string, string> = {
  daily_brief: '📋 Morning Summary 08:00',
  midday: '⏰ Midday 12:00',
  afternoon: '🔔 Afternoon 16:00',
  evening: '🚨 Evening 18:00',
};

const NOTIF_DESCRIPTIONS: Record<string, string> = {
  daily_brief: 'Daily task summary + AI-recommended task order — sent to staff, supervisors, and executives',
  midday: 'Notify incomplete tasks (only for users with pending work)',
  afternoon: 'Escalation to Sales + Closer if tasks are still unfinished',
  evening: 'Highest escalation — Sales + Closer + Executive if tasks are overdue',
};

const ESCALATION_TABLE = [
  { time: '08:00', to: 'Sale', condition: 'Daily task notification', color: '#4F46E5' },
  { time: '12:00', to: 'Sale', condition: 'Pending tasks exist', color: '#0369A1' },
  { time: '16:00', to: 'Sale + Closer', condition: 'No action taken', color: '#D97706' },
  { time: '18:00', to: 'Sale + Closer + Executive', condition: 'Tasks still incomplete', color: '#DC2626' },
];

function fmtDate(d: string) {
  return formatDateTime(d);
}

export default function NotificationCenterPage() {
  const { t } = useT();
  const navigate = useNavigate();
  // Administrators, super admins and - since 2026-10-14, on the owner's instruction - managers
  // switch notifications on or off for EVERYONE in the company. The server decides the same way in
  // `canManageNotifications`; this list only decides whether the controls are offered, and it is a
  // second copy of that rule because the web app cannot import from the API.
  const { user } = useAuth();
  const canControl = ['admin', 'super_admin', 'manager'].includes(user?.role ?? '');
  const [tab, setTab] = usePageState('notifCenter.tab', 0);
  const [settings, setSettings] = useState<NotifSetting[]>([]);
  const [logs, setLogs] = useState<NotifLog[]>([]);
  const [loadingSettings, setLoadingSettings] = useState(true);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const [alert, setAlert] = useState<{ msg: string; sev: 'success' | 'error' } | null>(null);
  const [settingsErr, setSettingsErr] = useState<string | null>(null);
  const [logsErr, setLogsErr] = useState<string | null>(null);
  const [templatesErr, setTemplatesErr] = useState<string | null>(null);
  const [tplErr, setTplErr] = useState('');

  // Log filters
  const [logTypeFilter, setLogTypeFilter] = usePageState('notifCenter.logType', '');
  const [logStatusFilter, setLogStatusFilter] = usePageState('notifCenter.logStatus', '');
  const [logFrom, setLogFrom] = usePageState('notifCenter.logFrom', '');
  const [logTo, setLogTo] = usePageState('notifCenter.logTo', '');
  const [logSellerSearch, setLogSellerSearch] = usePageState('notifCenter.logSeller', '');
  const [logAgencySearch, setLogAgencySearch] = usePageState('notifCenter.logAgency', '');
  const [logTaskTitleSearch, setLogTaskTitleSearch] = usePageState('notifCenter.logTask', '');
  const [filteredLogs, setFilteredLogs] = useState<NotifLog[]>([]);

  // Templates
  const [templates, setTemplates] = useState<NotifTemplate[]>([]);
  const [loadingTemplates, setLoadingTemplates] = useState(false);
  const [tplDialog, setTplDialog] = useState(false);
  const [tplEditing, setTplEditing] = useState<NotifTemplate | null>(null);
  const [tplForm, setTplForm] = useState<{ name: string; event: string; channels: string[]; subject: string; body: string; isActive: boolean }>(
    { name: '', event: 'daily_brief', channels: ['in_app'], subject: '', body: '', isActive: true });
  const [tplSaving, setTplSaving] = useState(false);
  const [tplStart, setTplStart] = useState('');
  const guardTpl = useUnsavedGuard(tplDialog && tplStart !== '' && JSON.stringify(tplForm) !== tplStart);

  useEffect(() => {
    fetchSettings();
  }, []);

  useEffect(() => {
    if (tab === 2) fetchTemplates();
  }, [tab]);

  const fetchTemplates = async () => {
    setLoadingTemplates(true);
    try {
      const res = await api.get<NotifTemplate[]>('/notifications/templates');
      setTemplates(res.data);
      setTemplatesErr(null);
    } catch (e) { setTemplatesErr(errMsg(e)); }
    finally { setLoadingTemplates(false); }
  };

  const openTplDialog = (tpl?: NotifTemplate) => {
    if (tpl) {
      setTplEditing(tpl);
      const next = { name: tpl.name, event: tpl.event, channels: tpl.channels ?? [], subject: tpl.subject ?? '', body: tpl.body, isActive: tpl.isActive };
      setTplForm(next);
      setTplStart(JSON.stringify(next));
    } else {
      setTplEditing(null);
      const next = { name: '', event: 'daily_brief', channels: ['in_app'], subject: '', body: '', isActive: true };
      setTplForm(next);
      setTplStart(JSON.stringify(next));
    }
    setTplErr('');
    setTplDialog(true);
  };

  const saveTemplate = async () => {
    if (!tplForm.name.trim()) { setTplErr('Enter a template name.'); return; }
    if (!tplForm.body.trim()) { setTplErr('Enter the template content.'); return; }
    setTplErr('');
    setTplSaving(true);
    try {
      if (tplEditing) await api.patch(`/notifications/templates/${tplEditing.id}`, tplForm);
      else await api.post('/notifications/templates', tplForm);
      setTplDialog(false);
      fetchTemplates();
      showAlert('Template saved', 'success');
    } catch (e) { setTplErr(errMsg(e)); }
    finally { setTplSaving(false); }
  };

  const deleteTemplate = async (tpl: NotifTemplate) => {
    if (!(await confirmAction({ title: `Delete the template "${tpl.name}"?`, message: 'Notifications that use it will fall back to the default wording. This can\'t be undone.', destructive: true }))) return;
    try { await api.delete(`/notifications/templates/${tpl.id}`); fetchTemplates(); showAlert('Deleted', 'success'); }
    catch (e) { showAlert(errMsg(e), 'error'); }
  };

  const toggleTplChannel = (ch: string) => {
    setTplForm((f) => ({ ...f, channels: f.channels.includes(ch) ? f.channels.filter((c) => c !== ch) : [...f.channels, ch] }));
  };

  useEffect(() => {
    if (tab === 1) fetchLogs();
  }, [tab, logTypeFilter, logStatusFilter, logFrom, logTo]);

  // Apply client-side filters to logs
  useEffect(() => {
    const filtered = logs.filter((log) => {
      const sellerMatch =
        logSellerSearch === '' ||
        log.recipient?.name?.toLowerCase().includes(logSellerSearch.toLowerCase()) ||
        log.recipient?.code?.toLowerCase().includes(logSellerSearch.toLowerCase());

      const agencyMatch =
        logAgencySearch === '' ||
        log.recipient?.name?.toLowerCase().includes(logAgencySearch.toLowerCase());

      const taskMatch =
        logTaskTitleSearch === '' ||
        log.notifType?.toLowerCase().includes(logTaskTitleSearch.toLowerCase()) ||
        log.taskCount.toString().includes(logTaskTitleSearch);

      return sellerMatch && agencyMatch && taskMatch;
    });
    setFilteredLogs(filtered);
  }, [logs, logSellerSearch, logAgencySearch, logTaskTitleSearch]);

  const fetchSettings = async () => {
    setLoadingSettings(true);
    try {
      const res = await api.get<NotifSetting[]>('/notifications/smart/settings');
      setSettings(res.data);
      setSettingsErr(null);
    } catch (e) {
      setSettingsErr(errMsg(e));
    } finally {
      setLoadingSettings(false);
    }
  };

  const fetchLogs = async () => {
    setLoadingLogs(true);
    try {
      const params = new URLSearchParams();
      if (logTypeFilter) params.set('notifType', logTypeFilter);
      if (logStatusFilter) params.set('status', logStatusFilter);
      if (logFrom) params.set('from', logFrom);
      if (logTo) params.set('to', logTo);
      const res = await api.get<NotifLog[]>(`/notifications/smart/logs?${params}`);
      setLogs(res.data);
      setLogsErr(null);
    } catch (e) {
      setLogs([]);
      setLogsErr(errMsg(e));
    } finally {
      setLoadingLogs(false);
    }
  };

  const patchSetting = async (notifType: string, data: Partial<NotifSetting>) => {
    setSaving(notifType);
    try {
      await api.patch(`/notifications/smart/settings/${notifType}`, data);
      setSettings((prev) => prev.map((s) => (s.notifType === notifType ? { ...s, ...data } : s)));
      showAlert('Saved successfully', 'success');
    } catch (e) {
      showAlert(errMsg(e), 'error');
    } finally {
      setSaving(null);
    }
  };

  const sendNow = async (notifType: string) => {
    setSending(notifType);
    try {
      const res = await api.post(`/notifications/smart/send/${notifType}`, {});
      const r = res.data as Record<string, number>;
      const counts = Object.entries(r).map(([k, v]) => `${k}: ${v}`).join(', ');
      showAlert(`Sent successfully — ${counts}`, 'success');
      if (tab === 1) fetchLogs();
    } catch (e) {
      showAlert(errMsg(e), 'error');
    } finally {
      setSending(null);
    }
  };

  const showAlert = (msg: string, sev: 'success' | 'error') => {
    setAlert({ msg, sev });
    setTimeout(() => setAlert(null), 4000);
  };

  const statusChip = (s: string) => {
    const labels: Record<string, string> = {
      sent: t('ntf.statusSent'), failed: t('ntf.statusFailed'), read: t('ntf.statusRead'), skipped: 'Skipped',
    };
    return <Chip label={labels[s] ?? s} color={statusColor(s)} size="small" />;
  };

  const hasActiveFilters =
    logSellerSearch !== '' ||
    logAgencySearch !== '' ||
    logTaskTitleSearch !== '';

  const resetFilters = () => {
    setLogSellerSearch('');
    setLogAgencySearch('');
    setLogTaskTitleSearch('');
  };

  return (
    <Box p={3}>
      <Box display="flex" alignItems="center" gap={1} mb={2}>
        <NotificationsActive color="primary" sx={{ fontSize: 28 }} />
        <Typography variant="h5" fontWeight={700}>{t('ntf.smart')}</Typography>
      </Box>

      {alert && <Alert severity={alert.sev} sx={{ mb: 2 }}>{alert.msg}</Alert>}

      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 3 }}>
        <Tab icon={<Settings />} iconPosition="start" label={t('ntf.settings')} />
        <Tab icon={<History />} iconPosition="start" label={t('ntf.logs')} />
        <Tab icon={<Description />} iconPosition="start" label="Templates" />
        {/* Last, and only for manager+, so the three tab indices above never move. */}
        {canControl && <Tab icon={<MonitorHeart />} iconPosition="start" label="Job health" />}
      </Tabs>

      {/* ========== TAB 0: SETTINGS ========== */}
      {tab === 0 && (
        <Box>
          {/* Escalation overview */}
          <Paper sx={{ p: 2, mb: 3, overflowX: 'auto' }}>
            <Typography variant="subtitle1" fontWeight={700} mb={2}>Escalation Notification Schedule</Typography>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Time</TableCell>
                  <TableCell>Notify To</TableCell>
                  <TableCell>Condition</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {ESCALATION_TABLE.map((row) => (
                  <TableRow key={row.time}>
                    <TableCell><Chip label={row.time} size="small" sx={{ bgcolor: row.color, color: '#fff', fontWeight: 700 }} /></TableCell>
                    <TableCell>{row.to}</TableCell>
                    <TableCell>{row.condition}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Paper>

          {/* Who may switch — these switches apply to EVERYONE in the company */}
          <Alert severity={canControl ? 'info' : 'warning'} sx={{ mb: 2 }}>
            {/* The role list is the server's: `canManageNotifications` admits admin, super_admin
                and manager. A manager reading "only administrators can change them" while the
                switches work under their hand learns to distrust the sentence, not the screen. */}
            {canControl
              ? 'These switches turn a notification on or off for everyone in the company. An administrator, super admin or manager can change them.'
              : 'These switches turn notifications on or off for everyone in the company. Only an administrator, super admin or manager can change them.'}
          </Alert>

          {/* Settings cards */}
          {settingsErr && !loadingSettings ? (
            <LoadError what="notification settings" error={settingsErr} onRetry={fetchSettings} />
          ) : loadingSettings ? (
            <CardSkeleton count={4} height={150} />
          ) : settings.length === 0 ? (
            <Alert severity="info">No settings found (migration may not have run yet)</Alert>
          ) : (
            <Grid container spacing={2}>
              {settings.filter((s) => ['daily_brief', 'midday', 'afternoon', 'evening'].includes(s.notifType)).map((s) => (
                <Grid item xs={12} sm={6} key={s.notifType}>
                  <Card variant="outlined" sx={{ borderLeft: `4px solid ${s.isEnabled ? '#4F46E5' : '#CBD5E1'}` }}>
                    <CardHeader
                      title={NOTIF_TYPE_LABELS[s.notifType] ?? s.label}
                      subheader={NOTIF_DESCRIPTIONS[s.notifType]}
                      titleTypographyProps={{ variant: 'subtitle1', fontWeight: 700 }}
                      subheaderTypographyProps={{ variant: 'caption' }}
                      action={
                        <Tooltip title={t('ntf.sendNow')}>
                          <span>
                            <IconButton
                              size="small"
                              aria-label={t('ntf.sendNow')}
                              color="primary"
                              disabled={sending === s.notifType}
                              onClick={() => sendNow(s.notifType)}
                            >
                              {sending === s.notifType ? <CircularProgress size={18} /> : <PlayArrow />}
                            </IconButton>
                          </span>
                        </Tooltip>
                      }
                    />
                    <CardContent sx={{ pt: 0 }}>
                      <Box display="flex" flexWrap="wrap" gap={1} alignItems="center">
                        <FormControlLabel
                          control={
                            <Switch
                              checked={s.isEnabled}
                              onChange={(e) => patchSetting(s.notifType, { isEnabled: e.target.checked })}
                              disabled={!canControl || saving === s.notifType}
                            />
                          }
                          label={t('ntf.enable')}
                        />
                        {CHANNELS.map((ch) => (
                          <FormControlLabel
                            key={ch.key}
                            control={
                              <Switch
                                size="small"
                                checked={Boolean(s[ch.key])}
                                onChange={(e) => patchSetting(s.notifType, { [ch.key]: e.target.checked } as Partial<NotifSetting>)}
                                disabled={!canControl || saving === s.notifType}
                              />
                            }
                            label={ch.label}
                          />
                        ))}
                      </Box>
                      <Box mt={1} display="flex" gap={1} alignItems="center">
                        <TextField
                          label={t('ntf.cronTime')}
                          value={s.cronTime}
                          size="small"
                          sx={{ width: 180 }}
                          disabled={!canControl}
                          onChange={(e) => setSettings((prev) => prev.map((x) => x.notifType === s.notifType ? { ...x, cronTime: e.target.value } : x))}
                        />
                        <Button
                          size="small"
                          variant="outlined"
                          disabled={!canControl || saving === s.notifType}
                          onClick={() => patchSetting(s.notifType, { cronTime: s.cronTime })}
                        >
                          {saving === s.notifType ? <CircularProgress size={16} /> : 'Save'}
                        </Button>
                      </Box>
                    </CardContent>
                  </Card>
                </Grid>
              ))}
            </Grid>
          )}

          {/* Channel masters + every notification, each On/Off for everyone (notification-gate/registry.ts) */}
          <NotificationSwitches canControl={canControl} />

          {/* LINE OA info */}
          <Paper sx={{ p: 2, mt: 3 }}>
            <Typography variant="subtitle1" fontWeight={700} mb={1}>{t('ntf.lineSettings')}</Typography>
            <Divider sx={{ mb: 2 }} />
            <Typography variant="body2" color="text.secondary" mb={1}>
              Set the environment variable <code>LINE_CHANNEL_ACCESS_TOKEN</code> in Cloud Run to enable LINE OA
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Each user must link their LINE User ID to their staff account via the LINE LIFF app or have it assigned by an admin
            </Typography>
          </Paper>
        </Box>
      )}

      {/* ========== TAB 1: LOGS ========== */}
      {tab === 1 && (
        <Box>
          {/* Primary Filters - Server-side */}
          <Paper sx={{ p: 2, mb: 2, bgcolor: 'action.hover' }}>
            <Typography variant="subtitle2" fontWeight={700} mb={1.5}>Notification Filters</Typography>
            <Box display="flex" flexWrap="wrap" gap={2} alignItems="center">
              <FormControl size="small" sx={{ minWidth: 180 }}>
                <InputLabel>{t('ntf.logType')}</InputLabel>
                <Select value={logTypeFilter} label={t('ntf.logType')} onChange={(e) => setLogTypeFilter(e.target.value)}>
                  <MenuItem value="">All</MenuItem>
                  {Object.entries(NOTIF_TYPE_LABELS).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
                </Select>
              </FormControl>
              <FormControl size="small" sx={{ minWidth: 140 }}>
                <InputLabel>{t('ntf.logStatus')}</InputLabel>
                <Select value={logStatusFilter} label={t('ntf.logStatus')} onChange={(e) => setLogStatusFilter(e.target.value)}>
                  <MenuItem value="">All</MenuItem>
                  <MenuItem value="sent">{t('ntf.statusSent')}</MenuItem>
                  <MenuItem value="failed">{t('ntf.statusFailed')}</MenuItem>
                  <MenuItem value="read">{t('ntf.statusRead')}</MenuItem>
                </Select>
              </FormControl>
              <TextField label="From" type="date" size="small" value={logFrom} onChange={(e) => setLogFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
              <TextField label="To" type="date" size="small" value={logTo} onChange={(e) => setLogTo(e.target.value)} InputLabelProps={{ shrink: true }} />
              <Button variant="contained" size="small" onClick={fetchLogs}>Search</Button>
              <ExportPdfButton tableId="notifications-table" filename="notifications" title="Notifications" variant="outlined" size="small" />
            </Box>
          </Paper>

          {/* Secondary Filters - Client-side Search */}
          <Paper sx={{ p: 2, mb: 2, border: '1px solid #E2E8F0' }}>
            <Box display="flex" justifyContent="space-between" alignItems="center" mb={1.5}>
              <Typography variant="subtitle2" fontWeight={700}>Search & Filter Results</Typography>
              {hasActiveFilters && (
                <Button size="small" variant="outlined" onClick={resetFilters}>
                  Clear All
                </Button>
              )}
            </Box>
            <Grid container spacing={2}>
              <Grid item xs={12} sm={4}>
                <TextField
                  fullWidth
                  size="small"
                  label="Seller Name / Code"
                  placeholder="Search by seller name or code"
                  value={logSellerSearch}
                  onChange={(e) => setLogSellerSearch(e.target.value)}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <TextField
                  fullWidth
                  size="small"
                  label="Agency"
                  placeholder="Search by agency name"
                  value={logAgencySearch}
                  onChange={(e) => setLogAgencySearch(e.target.value)}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <TextField
                  fullWidth
                  size="small"
                  label="Task Title / Keyword"
                  placeholder="Search by task type or count"
                  value={logTaskTitleSearch}
                  onChange={(e) => setLogTaskTitleSearch(e.target.value)}
                />
              </Grid>
            </Grid>
          </Paper>

          {/* Log stats summary */}
          {!loadingLogs && filteredLogs.length > 0 && (
            <Box display="flex" gap={2} mb={2} flexWrap="wrap">
              {(['sent', 'failed', 'read'] as const).map((s) => {
                const count = filteredLogs.filter((l) => l.status === s).length;
                const icon = s === 'sent' ? <CheckCircle color="success" /> : s === 'failed' ? <Error color="error" /> : <Send />;
                return (
                  <Paper key={s} sx={{ p: 1.5, display: 'flex', alignItems: 'center', gap: 1, minWidth: 120 }}>
                    {icon}
                    <Box>
                      <Typography variant="h6" fontWeight={700} lineHeight={1}>{count}</Typography>
                      <Typography variant="caption" color="text.secondary">{t(`ntf.status${s.charAt(0).toUpperCase() + s.slice(1)}` as Parameters<typeof t>[0])}</Typography>
                    </Box>
                  </Paper>
                );
              })}
              <Paper sx={{ p: 1.5, display: 'flex', alignItems: 'center', gap: 1, minWidth: 120 }}>
                <NotificationsActive color="primary" />
                <Box>
                  <Typography variant="h6" fontWeight={700} lineHeight={1}>{filteredLogs.length}</Typography>
                  <Typography variant="caption" color="text.secondary">{hasActiveFilters ? `Results` : `Total`}</Typography>
                </Box>
              </Paper>
            </Box>
          )}

          {/* Log table */}
          <Paper sx={{ overflowX: 'auto' }}>
            {logsErr && !loadingLogs ? (
              <LoadError what="notification logs" error={logsErr} onRetry={fetchLogs} />
            ) : (
              <Table id="notifications-table" size="small">
                <TableHead>
                  <TableRow sx={{ bgcolor: 'action.hover' }}>
                    <TableCell>{t('ntf.logDate')}</TableCell>
                    <TableCell>{t('ntf.logType')}</TableCell>
                    <TableCell>{t('ntf.logChannel')}</TableCell>
                    <TableCell>{t('ntf.logRecipient')}</TableCell>
                    <TableCell>{t('ntf.logRole')}</TableCell>
                    <TableCell align="center">{t('ntf.logTasks')}</TableCell>
                    <TableCell align="center">{t('ntf.logOverdue')}</TableCell>
                    <TableCell>{t('ntf.logStatus')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {loadingLogs ? (
                    <TableSkeleton rows={6} cols={8} />
                  ) : filteredLogs.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8} sx={{ p: 0 }}>
                        {logs.length > 0 && hasActiveFilters
                          ? <EmptyState title="No matching notifications" message="Nothing matches these searches. Clear the search filters to see every log." />
                          : (logTypeFilter || logStatusFilter || logFrom || logTo)
                            ? <EmptyState title="No matching notifications" message="No notifications were logged for this type, status or date range. Widen the filters and search again." />
                            : <EmptyState icon={<History />} title="No notifications logged yet" message="Scheduled and manually sent notifications will be logged here." />}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredLogs.map((log) => (
                      <TableRow key={log.id} hover>
                        <TableCell><Typography variant="caption">{fmtDate(log.createdAt)}</Typography></TableCell>
                        <TableCell>
                          <Chip label={NOTIF_TYPE_LABELS[log.notifType]?.replace(/^\S+\s/, '') ?? log.notifType} size="small" variant="outlined" />
                        </TableCell>
                        <TableCell>
                          <Chip label={log.channel.toUpperCase()} size="small" color={log.channel === 'line' ? 'success' : 'info'} />
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2">{log.recipient?.name ?? '—'}</Typography>
                          <Typography variant="caption" color="text.secondary">{log.recipient?.code}</Typography>
                        </TableCell>
                        <TableCell>
                          <Chip
                            label={log.role === 'sales' ? t('ntf.levelSales') : log.role === 'closer' ? t('ntf.levelCloser') : t('ntf.levelExec')}
                            size="small"
                            sx={{ bgcolor: log.role === 'sales' ? '#EEF2FF' : log.role === 'closer' ? '#E0F2FE' : '#F0FDF4' }}
                          />
                        </TableCell>
                        <TableCell align="center">{log.taskCount}</TableCell>
                        <TableCell align="center">
                          {log.overdueCount > 0 ? (
                            // Follow the figure through to the tasks behind it (owner, 2026-10-02).
                            <Link
                              component="button" type="button" underline="hover"
                              onClick={() => navigate('/tasks?status=overdue')}
                              aria-label={`See the ${log.overdueCount} overdue tasks`}
                            >
                              <Typography variant="body2" color="error" fontWeight={700}>{log.overdueCount}</Typography>
                            </Link>
                          ) : '—'}
                        </TableCell>
                        <TableCell>{statusChip(log.status)}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            )}
          </Paper>
        </Box>
      )}

      {/* ========== TAB 2: TEMPLATES ========== */}
      {tab === 2 && (
        <Box>
          <Box display="flex" justifyContent="space-between" alignItems="center" mb={2}>
            <Typography variant="subtitle1" fontWeight={700}>Notification Templates</Typography>
            <Button variant="contained" startIcon={<Add />} onClick={() => openTplDialog()}>New Template</Button>
          </Box>
          {templatesErr && !loadingTemplates ? (
            <LoadError what="notification templates" error={templatesErr} onRetry={fetchTemplates} />
          ) : loadingTemplates ? (
            <CardSkeleton count={4} height={140} />
          ) : templates.length === 0 ? (
            <Paper variant="outlined">
              <EmptyState icon={<Description />} title="No templates yet"
                message="Create a template to customise the wording of a notification for each channel."
                onCreate={() => openTplDialog()} createLabel="New Template" />
            </Paper>
          ) : (
            <Grid container spacing={2}>
              {templates.map((tpl) => (
                <Grid item xs={12} md={6} key={tpl.id}>
                  <Card variant="outlined" sx={{ borderLeft: `4px solid ${tpl.isActive ? '#16A34A' : '#CBD5E1'}` }}>
                    <CardHeader
                      title={tpl.name}
                      subheader={NOTIF_TYPE_LABELS[tpl.event] ?? tpl.event}
                      titleTypographyProps={{ variant: 'subtitle1', fontWeight: 700 }}
                      action={
                        <>
                          <Tooltip title="Edit template"><IconButton size="small" aria-label={`Edit template ${tpl.name}`} onClick={() => openTplDialog(tpl)}><Edit fontSize="small" /></IconButton></Tooltip>
                          <Tooltip title="Delete template"><IconButton size="small" color="error" aria-label={`Delete template ${tpl.name}`} onClick={() => deleteTemplate(tpl)}><Delete fontSize="small" /></IconButton></Tooltip>
                        </>
                      }
                    />
                    <CardContent sx={{ pt: 0 }}>
                      <Box display="flex" gap={0.5} flexWrap="wrap" mb={1}>
                        {(tpl.channels ?? []).map((c) => (
                          <Chip key={c} label={TEMPLATE_CHANNEL_LABELS[c] ?? c} size="small" color="primary" variant="outlined" />
                        ))}
                        {!tpl.isActive && <Chip label="Disabled" size="small" />}
                      </Box>
                      {tpl.subject && <Typography variant="caption" color="text.secondary" display="block">Subject: {tpl.subject}</Typography>}
                      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', color: 'text.secondary', mt: 0.5, maxHeight: 80, overflow: 'hidden' }}>{tpl.body}</Typography>
                    </CardContent>
                  </Card>
                </Grid>
              ))}
            </Grid>
          )}

          <Dialog open={tplDialog} onClose={guardTpl(() => setTplDialog(false))} maxWidth="sm" fullWidth>
            <DialogTitle>{tplEditing ? 'Edit Template' : 'Create New Template'}</DialogTitle>
            <DialogContent>
              {tplErr && <Alert severity="error" sx={{ mt: 1 }} onClose={() => setTplErr('')}>{tplErr}</Alert>}
              <Stack spacing={2} mt={1}>
                <TextField label="Template Name" required fullWidth size="small" value={tplForm.name} onChange={(e) => setTplForm((f) => ({ ...f, name: e.target.value }))} />
                <FormControl fullWidth size="small">
                  <InputLabel>Event</InputLabel>
                  <Select label="Event" value={tplForm.event} onChange={(e) => setTplForm((f) => ({ ...f, event: e.target.value }))}>
                    {Object.entries(NOTIF_TYPE_LABELS).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
                    <MenuItem value="appointment_reminder">📅 Appointment Reminder</MenuItem>
                    <MenuItem value="custom">🔧 Custom</MenuItem>
                  </Select>
                </FormControl>
                <Box>
                  <Typography variant="caption" color="text.secondary">Channels</Typography>
                  <Box display="flex" flexWrap="wrap">
                    {TEMPLATE_CHANNELS.map((c) => (
                      <FormControlLabel key={c}
                        control={<Checkbox size="small" checked={tplForm.channels.includes(c)} onChange={() => toggleTplChannel(c)} />}
                        label={TEMPLATE_CHANNEL_LABELS[c]} />
                    ))}
                  </Box>
                </Box>
                <TextField label="Subject (for Email)" fullWidth size="small" value={tplForm.subject} onChange={(e) => setTplForm((f) => ({ ...f, subject: e.target.value }))} />
                <TextField label="Content (you can use variables {{name}} {{taskCount}})" required fullWidth multiline rows={5} value={tplForm.body} onChange={(e) => setTplForm((f) => ({ ...f, body: e.target.value }))} />
                <FormControlLabel control={<Switch checked={tplForm.isActive} onChange={(e) => setTplForm((f) => ({ ...f, isActive: e.target.checked }))} />} label="Active" />
                {/*
                  Files on the template (owner, 2026-10-02 — stage 2). A template held wording only.
                  A file can only hang off a template that exists, so this appears once it is saved.
                  Note what it does NOT do: the channels above send text, so a file here travels with
                  the record, not with the message.
                */}
                {tplEditing ? (
                  <>
                    <Divider />
                    <Attachments entity="notification_template" id={tplEditing.id}
                      label="Photos and files kept with this template" dense />
                  </>
                ) : (
                  <Typography variant="caption" color="text.disabled">
                    Save the template first, then reopen it to attach photos and files.
                  </Typography>
                )}
              </Stack>
            </DialogContent>
            <DialogActions>
              <Button onClick={guardTpl(() => setTplDialog(false))}>Cancel</Button>
              <Button variant="contained" onClick={saveTemplate} disabled={tplSaving}>{tplSaving ? <CircularProgress size={20} /> : 'Save'}</Button>
            </DialogActions>
          </Dialog>
        </Box>
      )}

      {/* ========== TAB 3: JOB HEALTH (manager+) ========== */}
      {tab === 3 && canControl && <CronHealth />}
    </Box>
  );
}
