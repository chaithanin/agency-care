import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Checkbox, Chip, Paper, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, Tooltip, Typography,
} from '@mui/material';
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActive';
import { api, errMsg } from '../api/client';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';

interface ChannelSet { system: boolean; line: boolean; email: boolean }
interface EventRow { key: string; group: string; label: string; source: 'user' | 'role' | 'default'; channels: ChannelSet; unavailable: string[] }
// canEdit — the server's `canManageNotifications`: admin, super_admin and manager choose their own;
// everyone else sees what they receive
interface Settings { canLine: boolean; canEmail: boolean; canEdit?: boolean; groups: Record<string, string>; events: EventRow[] }

/**
 * Notification settings (module 8). Administrators, super admins and - since 2026-10-14, on the
 * owner's instruction - managers pick which channels each event uses for themselves (their choice
 * beats the role default). Everyone else sees what they receive, read-only: the company switches on
 * the Notification Center page decide.
 * LINE is only offered to accounts that have linked their LINE — never a dead tick.
 */
export default function NotificationSettingsPage() {
  const [data, setData] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    api.get<Settings>('/notification-outbox/settings').then((r) => { setData(r.data); setErr(''); }).catch((e) => setErr(errMsg(e))).finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);

  const toggle = async (row: EventRow, channel: keyof ChannelSet) => {
    if (!data || !data.canEdit) return;
    const next = { ...row.channels, [channel]: !row.channels[channel] };
    // optimistic
    setData({ ...data, events: data.events.map((e) => e.key === row.key ? { ...e, channels: next, source: 'user' } : e) });
    try { await api.post(`/notification-outbox/settings/${row.key}`, next); } catch (e) { setErr(errMsg(e)); load(); }
  };

  if (loading && !data) return <Paper sx={{ borderRadius: 3 }}><Table size="small"><TableBody><TableSkeleton rows={6} cols={5} /></TableBody></Table></Paper>;
  if (!data) return <LoadError what="your notification settings" error={err} onRetry={load} />;

  const canEdit = !!data.canEdit;
  const grouped = data.events.reduce<Record<string, EventRow[]>>((m, e) => { (m[e.group] ??= []).push(e); return m; }, {});

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={2}>
        <NotificationsActiveIcon color="primary" />
        <Typography variant="h5" fontWeight={800}>Notification Settings</Typography>
      </Stack>

      {!canEdit && (
        <Alert severity="info" sx={{ mb: 2 }}>
          These are the notifications you receive. They are set for everyone by the company — ask an administrator, super admin or manager if one should change.
        </Alert>
      )}
      {!data.canLine && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Your LINE account is not linked yet, so LINE notifications can't be sent to you. Link LINE in your Profile to enable it — until then the LINE column stays disabled here.
        </Alert>
      )}
      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      {Object.entries(grouped).map(([group, rows]) => (
        <Paper key={group} sx={{ mb: 2, borderRadius: 3, overflowX: 'auto' }}>
          <Box sx={{ px: 2, py: 1, bgcolor: 'action.hover' }}><Typography fontWeight={800}>{data.groups[group] ?? group}</Typography></Box>
          <Table size="small">
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
              <TableCell>Event</TableCell>
              <TableCell align="center">System</TableCell>
              <TableCell align="center">LINE</TableCell>
              <TableCell align="center">Email</TableCell>
              <TableCell />
            </TableRow></TableHead>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.key}>
                  <TableCell>{row.label}</TableCell>
                  <TableCell align="center"><Checkbox size="small" disabled={!canEdit} checked={row.channels.system} onChange={() => toggle(row, 'system')} /></TableCell>
                  <TableCell align="center">
                    <Tooltip title={!data.canLine ? 'Link your LINE account to use this' : ''}>
                      <span><Checkbox size="small" disabled={!canEdit || !data.canLine} checked={row.channels.line && data.canLine} onChange={() => toggle(row, 'line')} /></span>
                    </Tooltip>
                  </TableCell>
                  <TableCell align="center">
                    <Tooltip title={!data.canEmail ? 'No email address on your account' : ''}>
                      <span><Checkbox size="small" disabled={!canEdit || !data.canEmail} checked={row.channels.email && data.canEmail} onChange={() => toggle(row, 'email')} /></span>
                    </Tooltip>
                  </TableCell>
                  <TableCell>{row.source === 'role' && <Chip size="small" variant="outlined" label="role default" />}{row.source === 'default' && <Chip size="small" variant="outlined" label="default" />}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      ))}
      {canEdit && (
        <Typography variant="caption" color="text.secondary">
          A row marked "role default" uses your role's setting until you change it here; then it becomes yours. System (in-app) is always available.
        </Typography>
      )}
    </Box>
  );
}
