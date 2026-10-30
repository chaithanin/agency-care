import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, MenuItem, Paper, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import UndoRoundedIcon from '@mui/icons-material/UndoRounded';
import { api, errMsg } from '../api/client';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';
import { useAuth } from '../auth/AuthContext';

/**
 * What each ROLE receives by default (owner, 2026-10-30: "ทำ role-defaults เลย").
 *
 * The server has read these defaults since the notification outbox was built —
 * `smart-notification.service.ts` looks one up for the recipient's role on every send, and
 * `resolveChannels` puts it between the person's own choice and the event's default. Two endpoints
 * existed to read and write them. **Nothing had ever called either one**, so the layer worked
 * perfectly and could not be configured: every role sat on the event defaults for ever.
 *
 * Found by sweeping the API for routes no screen calls (2026-10-26), and confirmed still
 * unreachable on 2026-10-30.
 *
 * ## What the three columns mean, in order of who wins
 *
 *   1. a person's own choice, on Notification Settings — admins, super admins and managers only
 *   2. **this page** — the default for everyone holding that role
 *   3. the event's own default, shipped with the event
 *
 * So a tick here changes what everybody with that role gets, unless they have chosen for
 * themselves. The page says so where the ticks are, not in a help article.
 */

interface ChannelSet { system: boolean; line: boolean; email: boolean }
interface EventRow {
  key: string;
  group: string;
  label: string;
  channels: ChannelSet;
  /** What the event ships with — what the row falls back to when the override is removed. */
  eventDefault: ChannelSet;
  /** True when a default is stored for this role. False means the row is showing `eventDefault`. */
  set: boolean;
}
interface Payload { role: string; roles: string[]; events: EventRow[] }

const CHANNELS: { key: keyof ChannelSet; label: string }[] = [
  { key: 'system', label: 'In-app' },
  { key: 'line', label: 'LINE' },
  { key: 'email', label: 'Email' },
];

const roleLabel = (r: string) => r.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

export default function RoleNotificationDefaultsPage() {
  const { user } = useAuth();
  // The server refuses a write from anyone else; this only decides whether to draw the controls,
  // so a reader is not invited to click something that will be refused.
  const canEdit = ['admin', 'super_admin'].includes(user?.role ?? '');

  const [role, setRole] = useState('sales');
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = useCallback((forRole: string) => {
    setLoading(true);
    api.get<Payload>('/notification-outbox/role-defaults', { params: { role: forRole } })
      .then((r) => { setData(r.data); setErr(''); })
      .catch((e) => setErr(errMsg(e)))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(role); }, [load, role]);

  const apply = (key: string, next: EventRow) => {
    setData((d) => (d ? { ...d, events: d.events.map((e) => (e.key === key ? next : e)) } : d));
  };

  const toggle = async (row: EventRow, channel: keyof ChannelSet) => {
    if (!canEdit || !data) return;
    const channels = { ...row.channels, [channel]: !row.channels[channel] };
    const before = row;
    apply(row.key, { ...row, channels, set: true });
    try {
      await api.post(`/notification-outbox/role-defaults/${data.role}/${row.key}`, channels);
    } catch (e) {
      setErr(errMsg(e));
      apply(row.key, before); // put the row back rather than leaving a tick that was never saved
    }
  };

  const reset = async (row: EventRow) => {
    if (!canEdit || !data) return;
    const before = row;
    apply(row.key, { ...row, channels: row.eventDefault, set: false });
    try {
      await api.delete(`/notification-outbox/role-defaults/${data.role}/${row.key}`);
    } catch (e) {
      setErr(errMsg(e));
      apply(row.key, before);
    }
  };

  if (loading && !data) {
    return <Paper sx={{ borderRadius: 3 }}><Table size="small"><TableBody><TableSkeleton rows={8} cols={6} /></TableBody></Table></Paper>;
  }
  if (!data) return <LoadError what="the role notification defaults" error={err} onRetry={() => load(role)} />;

  const grouped = data.events.reduce<Record<string, EventRow[]>>((m, e) => { (m[e.group] ??= []).push(e); return m; }, {});
  const overrides = data.events.filter((e) => e.set).length;

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
        <GroupsRoundedIcon color="primary" />
        <Typography variant="h5" fontWeight={800}>Notification Defaults by Role</Typography>
      </Stack>

      <Alert severity="info" sx={{ mb: 2 }}>
        These are the defaults for <strong>everyone holding the role</strong>. A person who has chosen
        for themselves on Notification Settings keeps their own choice; everybody else follows this
        page. A row with no default of its own follows the setting the event ships with.
      </Alert>

      {!canEdit && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          Read-only — only an administrator or super admin can change what a whole role receives.
        </Alert>
      )}
      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      <Stack direction="row" spacing={2} alignItems="center" mb={2} flexWrap="wrap" useFlexGap>
        <TextField
          select size="small" label="Role" value={role} sx={{ minWidth: 220 }}
          onChange={(e) => setRole(e.target.value)}
        >
          {data.roles.map((r) => <MenuItem key={r} value={r}>{roleLabel(r)}</MenuItem>)}
        </TextField>
        <Chip
          size="small"
          variant="outlined"
          label={overrides === 0
            ? 'No defaults set for this role — every row follows the event'
            : `${overrides} of ${data.events.length} set for this role`}
        />
      </Stack>

      {Object.entries(grouped).map(([group, rows]) => (
        <Paper key={group} variant="outlined" sx={{ mb: 2, borderRadius: 3, overflowX: 'auto' }}>
          <Typography variant="subtitle2" fontWeight={700} sx={{ p: 1.5, pb: 0.5 }}>{group}</Typography>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Notification</TableCell>
                {CHANNELS.map((c) => <TableCell key={c.key} align="center">{c.label}</TableCell>)}
                <TableCell>Source</TableCell>
                <TableCell align="right" />
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.key} hover>
                  <TableCell>{row.label}</TableCell>
                  {CHANNELS.map((c) => (
                    <TableCell key={c.key} align="center">
                      <Checkbox
                        size="small"
                        checked={row.channels[c.key]}
                        disabled={!canEdit}
                        onChange={() => toggle(row, c.key)}
                      />
                    </TableCell>
                  ))}
                  <TableCell>
                    {/* "set for this role" and "the event's own" look identical once they are both
                        ticks, so the row says which it is rather than leaving it to be guessed. */}
                    <Chip
                      size="small"
                      variant={row.set ? 'filled' : 'outlined'}
                      color={row.set ? 'primary' : 'default'}
                      label={row.set ? 'Set for this role' : 'Event default'}
                    />
                  </TableCell>
                  <TableCell align="right">
                    {row.set && canEdit && (
                      <Tooltip title="Remove this role's default so the event's own setting applies again">
                        <Button size="small" startIcon={<UndoRoundedIcon />} onClick={() => reset(row)}>
                          Reset
                        </Button>
                      </Tooltip>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      ))}
    </Box>
  );
}
