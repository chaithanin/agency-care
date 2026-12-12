import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Chip, FormControlLabel, Grid, InputAdornment, LinearProgress, Stack, Switch,
  TextField, Typography,
} from '@mui/material';
import { Search } from '@mui/icons-material';
import { api, errMsg } from '../api/client';
import LoadError from './LoadError';
import PlanCreatedRecipients from './PlanCreatedRecipients';
import { toast } from './toast';

// The Notification Center switches (owner's decision, 2026-09-22): four channel masters, then every
// notification the system sends, each with its own On/Off for EVERYONE. The list comes from the API
// (notification-gate/registry.ts), so a new notification appears here the moment it is added there.

interface ChannelRow { key: string; label: string; description: string; switchKey: string; enabled: boolean }
interface NotifRow {
  key: string; section: string; label: string; when: string; to: string; channels: string[];
  kind: 'auto' | 'manual'; description: string; sample?: string; enabled: boolean | null;
  /** A daily notification whose time can be changed here (Bangkok, HH:mm). */
  time?: string;
}
interface SwitchesData { channels: ChannelRow[]; sections: string[]; notifications: NotifRow[] }

// These four have their own cards above (with channels and time), so they are not repeated here.
const SHOWN_ABOVE = new Set(['daily_brief', 'midday', 'afternoon', 'evening']);

const CHANNEL_TO_LABEL: Record<string, string> = { line: 'LINE', in_app: 'In-app', email: 'Email', messaging: 'Telegram/WhatsApp/WeCom' };

export default function NotificationSwitches({ canControl }: { canControl: boolean }) {
  const [data, setData] = useState<SwitchesData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [q, setQ] = useState('');

  const load = useCallback(() => {
    setErr(null);
    api.get<SwitchesData>('/notifications/switches').then((r) => setData(r.data)).catch((e) => setErr(errMsg(e)));
  }, []);
  useEffect(() => { load(); }, [load]);

  const flip = async (key: string, enabled: boolean, label: string) => {
    setSaving(key);
    try {
      await api.patch(`/notifications/smart/settings/${key}`, { isEnabled: enabled });
      toast.success(`${label}: ${enabled ? 'on' : 'off'} for everyone`);
      load();
    } catch (e) { toast.error(errMsg(e)); }
    finally { setSaving(null); }
  };

  // The time of a daily notification, kept as the setting's cron ("10 8 * * *"; notify-time.ts on the server)
  const [times, setTimes] = useState<Record<string, string>>({});
  const saveTime = async (key: string, label: string) => {
    const time = times[key];
    const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time ?? '');
    if (!m) { toast.error('Choose a time of day'); return; }
    setSaving(key);
    try {
      await api.patch(`/notifications/smart/settings/${key}`, { cronTime: `${Number(m[2])} ${Number(m[1])} * * *` });
      toast.success(`${label}: every day at ${time}`);
      setTimes((t) => { const { [key]: _done, ...rest } = t; return rest; });
      load();
    } catch (e) { toast.error(errMsg(e)); }
    finally { setSaving(null); }
  };

  const offChannels = useMemo(
    () => new Set((data?.channels ?? []).filter((c) => !c.enabled).map((c) => CHANNEL_TO_LABEL[c.key])),
    [data],
  );

  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return (data?.notifications ?? []).filter((n) => !SHOWN_ABOVE.has(n.key)).filter((n) => {
      if (!words.length) return true;
      const hay = `${n.label} ${n.section} ${n.to} ${n.when} ${n.description} ${n.channels.join(' ')}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [data, q]);

  if (err) return <LoadError what="the notification switches" error={err} onRetry={load} />;
  if (!data) return <LinearProgress sx={{ my: 2 }} />;

  const autoCount = data.notifications.filter((n) => n.kind === 'auto').length;
  const offCount = data.notifications.filter((n) => n.enabled === false).length;

  return (
    <Box mt={4}>
      {/* ── Channel masters ── */}
      <Typography variant="subtitle1" fontWeight={700}>Channels</Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
        A channel that is off stops every message on it — automatic ones and ones sent by a person (broadcasts, announcements, promotion emails). Replies inside a chat and the LINE test button still work.
      </Typography>
      <Grid container spacing={2} mb={3}>
        {data.channels.map((c) => (
          <Grid item xs={12} sm={6} md={3} key={c.key}>
            <Card variant="outlined" sx={{ height: '100%', borderLeft: '4px solid', borderLeftColor: c.enabled ? 'success.main' : 'error.main' }}>
              <CardContent sx={{ py: 1.5 }}>
                <Typography variant="subtitle2" fontWeight={700}>{c.label}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>{c.description}</Typography>
                <FormControlLabel
                  control={<Switch size="small" checked={c.enabled} disabled={!canControl || saving === c.switchKey}
                    onChange={(e) => flip(c.switchKey, e.target.checked, c.label)} />}
                  label={<Typography variant="caption" fontWeight={700} color={c.enabled ? 'success.main' : 'error.main'}>{c.enabled ? 'On for everyone' : 'Off for everyone'}</Typography>}
                />
              </CardContent>
            </Card>
          </Grid>
        ))}
      </Grid>

      {/* ── Every notification ── */}
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'flex-end' }} gap={1} mb={1.5}>
        <Box>
          <Typography variant="subtitle1" fontWeight={700}>Every Notification</Typography>
          <Typography variant="caption" color="text.secondary">
            {autoCount} automatic notifications · {offCount} switched off · sent-by-a-person ones follow the channel switches
          </Typography>
        </Box>
        <TextField size="small" placeholder="Search notifications" value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 260 }}
          InputProps={{ startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment> }} />
      </Stack>

      {shown.length === 0 && <Alert severity="info">No notification matches “{q}”.</Alert>}
      {data.sections.map((section) => {
        const rows = shown.filter((n) => n.section === section);
        if (!rows.length) return null;
        return (
          <Box key={section} mb={2.5}>
            <Typography variant="overline" color="text.secondary">{section}</Typography>
            <Grid container spacing={2}>
              {rows.map((n) => {
                const blockedBy = n.channels.filter((ch) => offChannels.has(ch));
                const allBlocked = blockedBy.length === n.channels.length;
                const live = n.kind === 'manual' ? !allBlocked : !!n.enabled && !allBlocked;
                return (
                  <Grid item xs={12} sm={6} md={4} key={n.key}>
                    <Card variant="outlined" sx={{ height: '100%', borderLeft: '4px solid', borderLeftColor: live ? 'info.main' : 'divider', opacity: live ? 1 : 0.7 }}>
                      <CardContent sx={{ py: 1.5 }}>
                        <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1} mb={0.5}>
                          <Typography variant="subtitle2" fontWeight={700} sx={{ lineHeight: 1.25 }}>{n.label}</Typography>
                          <Chip label={n.when} size="small" color="primary" variant="outlined" sx={{ fontWeight: 700, flexShrink: 0, maxWidth: 170, height: 'auto', '& .MuiChip-label': { whiteSpace: 'normal', py: 0.25 } }} />
                        </Stack>
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>{n.description}</Typography>
                        {n.sample && (
                          <Box sx={{ bgcolor: 'action.hover', borderRadius: 1.5, p: 1, mb: 1, borderLeft: '3px solid', borderColor: 'primary.light' }}>
                            <Typography variant="caption" color="text.disabled" sx={{ display: 'block', fontWeight: 700, mb: 0.25 }}>PREVIEW</Typography>
                            <Typography variant="caption" sx={{ whiteSpace: 'pre-line', lineHeight: 1.4 }}>{n.sample}</Typography>
                          </Box>
                        )}
                        <Box display="flex" flexWrap="wrap" gap={0.5} alignItems="center">
                          {n.channels.map((ch) => (
                            <Chip key={ch} label={ch} size="small" sx={{ height: 20, fontSize: 10, textDecoration: offChannels.has(ch) ? 'line-through' : 'none' }}
                              title={offChannels.has(ch) ? `${ch} is switched off for everyone` : undefined} />
                          ))}
                          <Chip label={`👤 ${n.to}`} size="small" variant="outlined" sx={{ height: 20, fontSize: 10 }} />
                        </Box>
                        <Box mt={0.75}>
                          {n.kind === 'manual' ? (
                            <Typography variant="caption" color="text.secondary">Sent by a person — follows the channel switches</Typography>
                          ) : (
                            <FormControlLabel
                              control={<Switch size="small" checked={!!n.enabled} disabled={!canControl || saving === n.key}
                                onChange={(e) => flip(n.key, e.target.checked, n.label)} />}
                              label={<Typography variant="caption">{n.enabled ? 'On for everyone' : 'Off for everyone'}</Typography>}
                            />
                          )}
                          {n.time && (
                            <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.75 }}>
                              <TextField type="time" size="small" label="Time (Bangkok)" value={times[n.key] ?? n.time}
                                disabled={!canControl || saving === n.key} InputLabelProps={{ shrink: true }} sx={{ width: 150 }}
                                onChange={(e) => setTimes((t) => ({ ...t, [n.key]: e.target.value }))} />
                              {times[n.key] !== undefined && times[n.key] !== n.time && (
                                <Button size="small" variant="outlined" disabled={!canControl || saving === n.key} onClick={() => saveTime(n.key, n.label)}>Save time</Button>
                              )}
                            </Stack>
                          )}
                          {/* the people a new plan is announced to: chosen here, nobody by default (2026-12-12) */}
                          {n.key === 'plan_created' && <PlanCreatedRecipients canControl={canControl} />}
                          {blockedBy.length > 0 && (n.kind === 'manual' || n.enabled) && (
                            <Typography variant="caption" color="warning.main" sx={{ display: 'block' }}>
                              {allBlocked ? 'Not sent: ' : 'Not sent on '}{blockedBy.join(', ')} — switched off above
                            </Typography>
                          )}
                        </Box>
                      </CardContent>
                    </Card>
                  </Grid>
                );
              })}
            </Grid>
          </Box>
        );
      })}
    </Box>
  );
}
