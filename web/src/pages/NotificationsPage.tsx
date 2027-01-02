import { useEffect, useState } from 'react';
import {
  Box, Button, Typography, Paper, Stack, Chip, Alert, Divider, TextField,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import NotificationsNoneIcon from '@mui/icons-material/NotificationsNone';
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActive';
import { api, errMsg } from '../api/client';
import { useT } from '../i18n';
import { useNavigate } from 'react-router-dom';
import { pushSupported, isPushEnabled, enablePush, disablePush, sendTestPush, serverPushReady } from '../push';
import { ddmmyy } from '../utils/exportName';
import { formatDate } from '../utils/format';
import { usePageState } from '../hooks/usePageState';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { ListSkeleton } from '../components/Skeletons';
import TaskDueQuickEdit from '../components/TaskDueQuickEdit';
import { ExportOnly } from '../auth/exportAccess';
import RingingSoundSettings from '../components/RingingSoundSettings';

interface Notification {
  id: string;
  title: string;
  body: string;
  type: string;
  read: boolean;
  link?: string;
  /** Set only when the notification is about exactly ONE record (#36). */
  refType?: string | null;
  refId?: string | null;
  createdAt: string;
}

const typeColor = (type: string) => {
  if (type === 'overdue_checkin') return 'error';
  if (type === 'visit_reminder')  return 'info';
  if (type === 'task_due')        return 'warning';
  if (type === 'org_summary')     return 'success';
  if (type === 'team_summary')    return 'warning';
  return 'default';
};

function isToday(dateStr: string) {
  const d = new Date(dateStr);
  const now = new Date();
  return d.getDate() === now.getDate() && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
}

function timeAgo(dateStr: string, t: (key: string) => string) {
  const d = new Date(dateStr);
  const now = new Date();
  const diff = Math.round((now.getTime() - d.getTime()) / 60000);
  if (diff < 1)  return t('ntf.justNow');
  if (diff < 60) return `${diff} ${t('ntf.minsAgo')}`;
  if (diff < 1440) return `${Math.round(diff / 60)} ${t('ntf.hrsAgo')}`;
  return formatDate(d, { day: 'numeric', month: 'short' });
}

export default function NotificationsPage() {
  const { t } = useT();
  const navigate = useNavigate();
  const [items, setItems]   = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError]   = useState<string | null>(null);
  const [searchText, setSearchText] = usePageState('notifications.q', '', { url: 'q' });
  const [dateFrom, setDateFrom] = usePageState('notifications.from', '');
  const [dateTo, setDateTo] = usePageState('notifications.to', '');
  const [pushOn, setPushOn] = useState(false);
  const [pushMsg, setPushMsg] = useState('');

  useEffect(() => { if (pushSupported()) isPushEnabled().then(setPushOn); }, []);
  // The server needs a VAPID key to send a push; without one this button could only fail. See push.ts.
  const [pushReady, setPushReady] = useState(false);
  useEffect(() => { serverPushReady().then(setPushReady); }, []);
  const togglePush = async () => {
    if (pushOn) { await disablePush(); setPushOn(false); setPushMsg('Mobile notifications disabled'); }
    else { const r = await enablePush(); if (r.ok) { setPushOn(true); setPushMsg('Mobile notifications enabled ✓'); } else setPushMsg(r.reason ?? 'Failed to enable'); }
  };
  const testPush = async () => { try { await sendTestPush(); setPushMsg('Test push sent — check your notifications'); } catch { setPushMsg('Failed to send'); } };

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/notifications/my?limit=100');
      setItems(data);
      setError(null);
    } catch (e) { setError(errMsg(e)); }
    finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const markRead = async (id: string) => {
    await api.patch(`/notifications/my/${id}/read`).catch(() => {});
    setItems(prev => prev.map(n => n.id === id ? { ...n, read: true } : n));
  };

  const markAllRead = async () => {
    await api.patch('/notifications/my/read-all').catch(() => {});
    setItems(prev => prev.map(n => ({ ...n, read: true })));
  };

  const handleClick = (item: Notification) => {
    markRead(item.id);
    if (item.link) navigate(item.link);
  };

  // Multi-word search + date range
  const words = searchText.toLowerCase().split(/\s+/).filter(Boolean);
  const filtered = items.filter(n => {
    if (words.length) {
      const hay = [n.title, n.body, n.type].filter(Boolean).join(' ').toLowerCase();
      if (!words.every(w => hay.includes(w))) return false;
    }
    const d = n.createdAt.slice(0, 10);
    if (dateFrom && d < dateFrom) return false;
    if (dateTo && d > dateTo) return false;
    return true;
  });

  const exportCsv = () => {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = filtered.map(n => [new Date(n.createdAt).toLocaleString('en-GB'), n.type, n.title, n.body, n.read ? 'Read' : 'Unread'].map(esc).join(','));
    const csv = [['Date', 'Type', 'Title', 'Body', 'Status'].map(esc).join(','), ...rows].join('\n');
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `notifications-${ddmmyy()}.csv`; a.click();
  };

  const today   = filtered.filter(n => isToday(n.createdAt));
  const earlier = filtered.filter(n => !isToday(n.createdAt));
  const unread  = filtered.filter(n => !n.read).length;

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2}>
        <Stack direction="row" alignItems="center" spacing={1}>
          <Typography variant="h5" fontWeight={700}>{t('ntf.title')}</Typography>
          {unread > 0 && <Chip label={unread} color="error" size="small" />}
        </Stack>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          {pushSupported() && pushReady && (
            <Button size="small" variant={pushOn ? 'outlined' : 'contained'} color={pushOn ? 'inherit' : 'primary'} startIcon={<NotificationsActiveIcon />} onClick={togglePush}>
              {pushOn ? 'Disable Mobile Push' : 'Enable Mobile Push'}
            </Button>
          )}
          {pushOn && <Button size="small" variant="outlined" onClick={testPush}>Test Push</Button>}
          <ExportOnly><Button size="small" variant="outlined" startIcon={<DownloadIcon />} onClick={exportCsv} disabled={!filtered.length}>Export CSV</Button></ExportOnly>
          {unread > 0 && <Button size="small" onClick={markAllRead}>{t('ntf.markAll')}</Button>}
        </Stack>
      </Stack>

      {/* this device's sounds, beside its mobile push (2027-01-02) */}
      <RingingSoundSettings />

      <Paper sx={{ p: 1.5, mb: 2 }}>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
          <TextField size="small" placeholder="Search multiple words — title/body/type" value={searchText} onChange={e => setSearchText(e.target.value)} sx={{ minWidth: 260, flexGrow: 1 }} />
          <TextField size="small" type="date" label="From" value={dateFrom} onChange={e => setDateFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
          <TextField size="small" type="date" label="To" value={dateTo} onChange={e => setDateTo(e.target.value)} InputLabelProps={{ shrink: true }} />
          <Typography variant="caption" color="text.secondary">{filtered.length} items</Typography>
        </Stack>
      </Paper>

      {pushMsg && <Alert severity="info" sx={{ mb: 2 }} onClose={() => setPushMsg('')}>{pushMsg}</Alert>}
      {error ? (
        <LoadError what="notifications" error={error} onRetry={load} />
      ) : loading ? (
        <Paper><ListSkeleton rows={6} /></Paper>
      ) : filtered.length === 0 ? (
        <Paper>
          {items.length > 0
            ? <EmptyState icon={<NotificationsNoneIcon />} title="No matching notifications" message="Nothing matches this search and date range. Clear the filters to see every notification." />
            : <EmptyState icon={<NotificationsNoneIcon />} title={t('ntf.empty')} message="Reminders, approvals and team updates will show up here." />}
        </Paper>
      ) : (
        <Paper>
          {today.length > 0 && (
            <>
              <Typography variant="overline" sx={{ px: 2, pt: 2, display: 'block' }}>{t('ntf.today')}</Typography>
              {today.map((n, i) => (
                <Box key={n.id}>
                  <Stack
                    direction="row"
                    spacing={1.5}
                    sx={{
                      px: 2, py: 1.5, cursor: n.link ? 'pointer' : 'default',
                      bgcolor: n.read ? 'transparent' : 'action.hover',
                      '&:hover': { bgcolor: 'action.hover' },
                    }}
                    onClick={() => handleClick(n)}
                  >
                    <Box {...(n.read ? { 'aria-hidden': true } : { role: 'img', 'aria-label': 'Unread', title: 'Unread' })} sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: n.read ? 'transparent' : 'primary.main', mt: 1, flexShrink: 0 }} />
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap">
                        <Typography fontWeight={n.read ? 400 : 700} noWrap>{n.title}</Typography>
                        <Chip size="small" label={n.type.replace('_', ' ')} color={typeColor(n.type) as any} variant="outlined" />
                      </Stack>
                      <Typography variant="body2" color="text.secondary" noWrap>{n.body}</Typography>
                      <Typography variant="caption" color="text.disabled" display="block">{timeAgo(n.createdAt, t)}</Typography>
                      {n.refType === 'task' && n.refId && (
                        <TaskDueQuickEdit taskId={n.refId} onDone={load} />
                      )}
                    </Box>
                  </Stack>
                  {i < today.length - 1 && <Divider />}
                </Box>
              ))}
            </>
          )}

          {earlier.length > 0 && (
            <>
              <Divider />
              <Typography variant="overline" sx={{ px: 2, pt: 2, display: 'block' }}>{t('ntf.earlier')}</Typography>
              {earlier.map((n, i) => (
                <Box key={n.id}>
                  <Stack
                    direction="row"
                    spacing={1.5}
                    sx={{
                      px: 2, py: 1.5, cursor: n.link ? 'pointer' : 'default',
                      bgcolor: n.read ? 'transparent' : 'action.hover',
                      '&:hover': { bgcolor: 'action.hover' },
                    }}
                    onClick={() => handleClick(n)}
                  >
                    <Box {...(n.read ? { 'aria-hidden': true } : { role: 'img', 'aria-label': 'Unread', title: 'Unread' })} sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: n.read ? 'transparent' : 'primary.main', mt: 1, flexShrink: 0 }} />
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap">
                        <Typography fontWeight={n.read ? 400 : 600} noWrap>{n.title}</Typography>
                        <Chip size="small" label={n.type.replace('_', ' ')} color={typeColor(n.type) as any} variant="outlined" />
                      </Stack>
                      <Typography variant="body2" color="text.secondary" noWrap>{n.body}</Typography>
                      <Typography variant="caption" color="text.disabled" display="block">{timeAgo(n.createdAt, t)}</Typography>
                      {n.refType === 'task' && n.refId && (
                        <TaskDueQuickEdit taskId={n.refId} onDone={load} />
                      )}
                    </Box>
                  </Stack>
                  {i < earlier.length - 1 && <Divider />}
                </Box>
              ))}
            </>
          )}
        </Paper>
      )}
    </Box>
  );
}
