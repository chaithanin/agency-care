import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, IconButton, MenuItem, Paper,
  Stack, Switch, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import ChevronLeftRoundedIcon from '@mui/icons-material/ChevronLeftRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import { api, errMsg } from '../../api/client';
import LoadError from '../../components/LoadError';
import { toast } from '../../components/toast';
import MonthCalendar, { CalendarItem } from '../../components/MonthCalendar';
import { useAuth } from '../../auth/AuthContext';
import { can } from '../../auth/roleAccess';
import { usePageState } from '../../hooks/usePageState';
import GuidedTaskDrawer, { STATUS_COLOR } from './GuidedTaskDrawer';

/**
 * Social Center → Calendar (2026-11-27, phase 4). Publishing tasks by their intended time, campaign
 * runs, and the days repeating schedules prepare a draft - by day, week or month, in Bangkok time.
 * A schedule PREPARES a draft from a template and tells its person; it never publishes.
 */
interface CalTask { id: string; at: string; platform: string; status: string; statusLabel: string; account: string; assignee: string | null; overdue: boolean }
interface Cal { from: string; to: string; tasks: CalTask[]; campaigns: { id: string; name: string; startsOn: string | null; endsOn: string | null }[]; schedules: { id: string; name: string; at: string }[] }
interface Schedule { id: string; name: string; templateId: string; template: string; weekdays: number[]; time: string; assigneeId: string; assignee: string; campaignId: string | null; active: boolean; lastRunOn: string | null }
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const bkk = (iso: string) => new Date(new Date(iso).getTime() + 7 * 3_600_000).toISOString();
const dayOf = (iso: string) => bkk(iso).slice(0, 10);
const timeOf = (iso: string) => bkk(iso).slice(11, 16);
const todayBkk = () => bkk(new Date().toISOString()).slice(0, 10);
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const mondayOf = (day: string) => { const w = new Date(`${day}T00:00:00Z`).getUTCDay(); return addDays(day, -((w + 6) % 7)); };
const COLOR: Record<string, CalendarItem['color']> = { ready: 'info', in_progress: 'warning', confirmed: 'success', published: 'primary', failed: 'error', queued: 'info', cancelled: 'default' };

export default function SocialCalendarTab() {
  const { user } = useAuth();
  const manager = can(user, ['admin', 'super_admin', 'manager']);
  const [view, setView] = usePageState<'day' | 'week' | 'month'>('socialCal.view', 'week');
  const [anchor, setAnchor] = usePageState('socialCal.anchor', todayBkk());
  const [data, setData] = useState<Cal | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [form, setForm] = useState<Partial<Schedule> | null>(null);
  const [templates, setTemplates] = useState<{ id: string; name: string }[]>([]);
  const [staff, setStaff] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);

  const range = useMemo(() => {
    if (view === 'day') return { from: anchor, to: anchor };
    if (view === 'week') { const m = mondayOf(anchor); return { from: m, to: addDays(m, 6) }; }
    const first = `${anchor.slice(0, 7)}-01`;
    return { from: addDays(first, -7), to: addDays(first, 42) };
  }, [view, anchor]);
  const load = useCallback(() => {
    setError('');
    api.get<Cal>('/social-center/calendar', { params: range }).then((r) => setData(r.data)).catch((e) => setError(errMsg(e)));
  }, [range]);
  const loadSchedules = useCallback(() => { api.get('/social-center/schedules').then((r) => setSchedules(r.data.schedules)).catch(() => setSchedules([])); }, []);
  useEffect(load, [load]);
  useEffect(loadSchedules, [loadSchedules]);

  const items: CalendarItem[] = useMemo(() => (data ? [
    ...data.tasks.map((t) => ({ id: `t:${t.id}`, date: dayOf(t.at), label: `${timeOf(t.at)} ${t.account}`, sub: `${t.statusLabel}${t.assignee ? ` · ${t.assignee}` : ''}`, color: t.overdue ? 'error' as const : COLOR[t.status] })),
    ...data.schedules.map((s) => ({ id: `s:${s.id}:${s.at}`, date: s.at.slice(0, 10), label: `${s.at.slice(11)} Draft: ${s.name}`, color: 'default' as const })),
  ] : []), [data]);
  const byDay = (day: string) => (data?.tasks ?? []).filter((t) => dayOf(t.at) === day);
  const schedOn = (day: string) => (data?.schedules ?? []).filter((s) => s.at.startsWith(day));
  const campaignsOn = (day: string) => (data?.campaigns ?? []).filter((c) => (!c.startsOn || c.startsOn.slice(0, 10) <= day) && (!c.endsOn || c.endsOn.slice(0, 10) >= day));
  const step = (n: number) => setAnchor(view === 'day' ? addDays(anchor, n) : view === 'week' ? addDays(anchor, 7 * n) : addDays(`${anchor.slice(0, 7)}-15`, 30 * n));

  const openSchedule = (s?: Schedule) => {
    setForm(s ?? { name: '', weekdays: [1], time: '09:00', active: true });
    api.get('/social-center/templates').then((r) => setTemplates(r.data.templates)).catch(() => setTemplates([]));
    api.get('/social-center/staff').then((r) => setStaff(r.data.staff)).catch(() => setStaff([]));
  };
  const saveSchedule = async () => {
    if (!form) return;
    setBusy(true);
    try { if (form.id) await api.patch(`/social-center/schedules/${form.id}`, form); else await api.post('/social-center/schedules', form); toast.success('Saved'); setForm(null); loadSchedules(); load(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  const dayList = (day: string) => (
    <Stack gap={0.5}>
      {campaignsOn(day).map((c) => <Chip key={c.id} size="small" variant="outlined" label={`Campaign: ${c.name}`} />)}
      {schedOn(day).map((s) => <Chip key={s.at + s.id} size="small" label={`${s.at.slice(11)} Draft: ${s.name}`} />)}
      {byDay(day).map((t) => (
        <Box key={t.id} onClick={() => setOpen(t.id)} sx={{ p: 0.75, borderRadius: 1, border: 1, borderColor: t.overdue ? 'error.main' : 'divider', cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }}>
          <Typography variant="caption" fontWeight={700}>{timeOf(t.at)} · {t.platform === 'instagram' ? 'IG' : 'FB'}</Typography>
          <Typography variant="body2" noWrap>{t.account}</Typography>
          <Chip size="small" color={t.overdue ? 'error' : STATUS_COLOR[t.status] ?? 'default'} label={t.overdue ? 'Overdue' : t.statusLabel} sx={{ maxWidth: '100%' }} />
        </Box>
      ))}
      {!byDay(day).length && !schedOn(day).length && <Typography variant="caption" color="text.disabled">Nothing</Typography>}
    </Stack>
  );

  return (
    <Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} mb={2} alignItems={{ sm: 'center' }}>
        <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)}>
          <ToggleButton value="day">Day</ToggleButton><ToggleButton value="week">Week</ToggleButton><ToggleButton value="month">Month</ToggleButton>
        </ToggleButtonGroup>
        {view !== 'month' && (
          <Stack direction="row" alignItems="center">
            <IconButton aria-label="Earlier" onClick={() => step(-1)}><ChevronLeftRoundedIcon /></IconButton>
            <Typography variant="body2" fontWeight={600} sx={{ minWidth: 180, textAlign: 'center' }}>{view === 'day' ? anchor : `${range.from} to ${range.to}`}</Typography>
            <IconButton aria-label="Later" onClick={() => step(1)}><ChevronRightRoundedIcon /></IconButton>
            <Button size="small" onClick={() => setAnchor(todayBkk())}>Today</Button>
          </Stack>
        )}
        <Box flex={1} />
        {manager && <Button variant="outlined" onClick={() => openSchedule()}>New repeating schedule</Button>}
      </Stack>
      {error && <LoadError what="the calendar" error={error} onRetry={load} />}
      {!data && !error && <CircularProgress size={24} />}
      {data && view === 'month' && (
        <MonthCalendar month={anchor.slice(0, 7)} onMonthChange={(ym) => setAnchor(`${ym}-01`)} items={items} perDay={4}
          onItemClick={(it) => { if (it.id.startsWith('t:')) setOpen(it.id.slice(2)); }} emptyHint="No tasks or schedules this month." />
      )}
      {data && view === 'week' && (
        <Box sx={{ overflowX: 'auto' }}>
          <Grid container spacing={1} columns={7} sx={{ minWidth: 840 }}>
            {Array.from({ length: 7 }, (_, i) => addDays(range.from, i)).map((d) => (
              <Grid item xs={1} key={d}>
                <Paper variant="outlined" sx={{ p: 1, minHeight: 160, bgcolor: d === todayBkk() ? 'action.hover' : undefined }}>
                  <Typography variant="caption" fontWeight={700} display="block" mb={0.5}>{DAYS[new Date(`${d}T00:00:00Z`).getUTCDay()]} {d.slice(8)}</Typography>
                  {dayList(d)}
                </Paper>
              </Grid>
            ))}
          </Grid>
        </Box>
      )}
      {data && view === 'day' && <Paper variant="outlined" sx={{ p: 2 }}>{dayList(anchor)}</Paper>}

      <Typography variant="subtitle1" fontWeight={700} mt={3} mb={1}>Repeating schedules</Typography>
      {!schedules.length && <Alert severity="info">None yet. A schedule starts a draft post from a template on chosen days and tells the person who prepares it; it never publishes.</Alert>}
      {schedules.map((s) => (
        <Paper key={s.id} variant="outlined" sx={{ p: 1.5, mb: 1, opacity: s.active ? 1 : 0.6 }}>
          <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
            <Typography variant="body2" fontWeight={600}>{s.name}</Typography>
            <Typography variant="caption" color="text.secondary">{s.weekdays.map((w) => DAYS[w]).join(', ')} at {s.time} · template {s.template} · for {s.assignee}{s.lastRunOn ? ` · last ${s.lastRunOn}` : ''}{s.active ? '' : ' · off'}</Typography>
            <Box flex={1} />
            {manager && <Button size="small" onClick={() => openSchedule(s)}>Edit</Button>}
          </Stack>
        </Paper>
      ))}

      <GuidedTaskDrawer taskId={open} onClose={() => setOpen(null)} onChanged={load} />

      <Dialog open={!!form} onClose={() => setForm(null)} fullWidth maxWidth="xs">
        <DialogTitle>{form?.id ? `Edit ${form.name}` : 'New repeating schedule'}</DialogTitle>
        <DialogContent>
          {form && (
            <Stack gap={2} mt={1}>
              <TextField size="small" label="Name" value={form.name ?? ''} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              <TextField size="small" select label="Template" value={form.templateId ?? ''} onChange={(e) => setForm({ ...form, templateId: e.target.value })} helperText={!templates.length ? 'Make a template first (Templates tab)' : undefined}>
                {templates.map((t) => <MenuItem key={t.id} value={t.id}>{t.name}</MenuItem>)}
              </TextField>
              <Box>
                <Typography variant="caption" color="text.secondary">Days (Bangkok)</Typography>
                <Stack direction="row" flexWrap="wrap">
                  {DAYS.map((d, i) => <FormControlLabel key={d} label={d} control={<Checkbox size="small" checked={(form.weekdays ?? []).includes(i)} onChange={(e) => setForm({ ...form, weekdays: e.target.checked ? [...(form.weekdays ?? []), i] : (form.weekdays ?? []).filter((x) => x !== i) })} />} />)}
                </Stack>
              </Box>
              <TextField size="small" type="time" label="Time (Bangkok)" InputLabelProps={{ shrink: true }} value={form.time ?? '09:00'} onChange={(e) => setForm({ ...form, time: e.target.value })} />
              <TextField size="small" select label="Person who prepares it" value={form.assigneeId ?? ''} onChange={(e) => setForm({ ...form, assigneeId: e.target.value })}>
                {staff.map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
              </TextField>
              {form.id && <FormControlLabel control={<Switch checked={!!form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />} label="On" />}
            </Stack>
          )}
        </DialogContent>
        <DialogActions><Button onClick={() => setForm(null)}>Cancel</Button><Button variant="contained" disabled={busy || !form?.name?.trim() || !form?.templateId || !form?.assigneeId} onClick={saveSchedule}>Save</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
