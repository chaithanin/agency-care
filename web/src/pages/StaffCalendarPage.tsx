import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Typography, Paper, Stack, Chip, Button, IconButton, ToggleButtonGroup, ToggleButton,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem, Tooltip, Alert, Divider,
} from '@mui/material';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import EventNoteIcon from '@mui/icons-material/EventNote';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { formatDate } from '../utils/format';
import { confirmAction } from '../components/confirm';
import LoadError from '../components/LoadError';
import { ADMIN_ROLES, can } from '../auth/roleAccess';
import StaffName from '../components/StaffName';
import { usePageState } from '../hooks/usePageState';

interface Sched {
  id: string; employeeId: string; employeeName: string; date: string;
  type: 'working' | 'day_off' | 'holiday' | string; startTime?: string | null; endTime?: string | null; note?: string | null;
  source?: 'schedule' | 'leave' | 'manage_day_off' | 'company_holiday' | 'thai_holiday' | string;
}
interface Emp { id: string; name: string; code?: string }

const TYPE_META: Record<string, { label: string; color: string; bg: string; glyph: string }> = {
  working: { label: 'Working', color: '#0B7A3B', bg: '#DCFCE7', glyph: '✓' },
  day_off: { label: 'Day Off', color: '#B91C1C', bg: '#FEE2E2', glyph: '✕' },
  holiday: { label: 'Holiday', color: '#6D28D9', bg: '#EDE9FE', glyph: '★' },
};
// วันหยุดราชการไทย (Thai public holidays) — company-wide, display-only
const THAI_HOLIDAYS: Record<string, string> = {
  '2026-01-01': "New Year's Day",
  '2026-03-03': 'Makha Bucha Day',
  '2026-04-06': 'Chakri Memorial Day',
  '2026-04-13': 'Songkran Festival',
  '2026-04-14': 'Songkran Festival',
  '2026-04-15': 'Songkran Festival',
  '2026-05-01': 'National Labour Day',
  '2026-05-04': 'Coronation Day',
  '2026-06-01': 'Visakha Bucha Day',
  '2026-06-03': "Queen Suthida's Birthday",
  '2026-07-28': "King Vajiralongkorn's Birthday",
  '2026-07-29': 'Asalha Bucha Day',
  '2026-07-30': 'Buddhist Lent Day',
  '2026-08-12': "Queen Sirikit's Birthday / Mother's Day",
  '2026-10-13': 'King Bhumibol Memorial Day',
  '2026-10-23': 'Chulalongkorn Day',
  '2026-12-05': "King Bhumibol's Birthday / Father's Day",
  '2026-12-10': 'Constitution Day',
  '2026-12-31': "New Year's Eve",
  '2027-01-01': "New Year's Day",
};
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const startOfWeek = (d: Date) => addDays(d, -d.getDay());        // Sunday
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const emptyForm = { id: '', employeeId: '', type: 'working' as string, startTime: '', endTime: '', note: '' };

export default function StaffCalendarPage() {
  const { user } = useAuth();
  const isAdmin = can(user, ADMIN_ROLES);
  const [mode, setMode] = usePageState<'month' | 'week'>('staffCal.mode', 'month');
  /**
   * Opening on a date from the link (owner, stage 2 — "all plans and activities, linked to the
   * staff calendar"). The agency matrix links here with the twenty-day window it is showing, and
   * landing on today instead would throw away the period the person was looking at. An absent or
   * unreadable date simply means today, as before.
   *
   * Kept as its yyyy-mm-dd, in the address's same `?date=`, so Back, Forward and a reload come to the
   * month or week that was on screen (usePageState; a Date would not survive being kept).
   */
  const [cursorDay, setCursorDay] = usePageState('staffCal.date', () => ymd(new Date()), { url: 'date' });
  const cursor = useMemo(() => {
    const d = cursorDay;
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) {
      const parsed = new Date(`${d}T00:00:00`);
      if (!Number.isNaN(parsed.getTime())) return parsed;
    }
    return new Date();
  }, [cursorDay]);
  const setCursor = (next: Date | ((c: Date) => Date)) => setCursorDay(ymd(typeof next === 'function' ? next(cursor) : next));
  const [items, setItems] = useState<Sched[]>([]);
  const [emps, setEmps] = useState<Emp[]>([]);
  const [err, setErr] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dayOpen, setDayOpen] = useState<string | null>(null);   // yyyy-mm-dd
  const [form, setForm] = useState(emptyForm);
  const [busy, setBusy] = useState(false);

  // ── visible day range ──
  const days = useMemo(() => {
    if (mode === 'week') {
      const s = startOfWeek(cursor);
      return Array.from({ length: 7 }, (_, i) => addDays(s, i));
    }
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const gridStart = startOfWeek(first);
    const last = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);
    const gridEnd = addDays(startOfWeek(last), 6);
    const out: Date[] = [];
    for (let d = new Date(gridStart); d <= gridEnd; d = addDays(d, 1)) out.push(new Date(d));
    return out;
  }, [mode, cursor]);

  const load = useCallback(() => {
    if (!days.length) return;
    const from = ymd(days[0]); const to = ymd(days[days.length - 1]);
    setLoadError(null);
    api.get<Sched[]>('/staff-schedules', { params: { from, to } })
      .then((r) => setItems(r.data ?? [])).catch((e) => setLoadError(errMsg(e)));
  }, [days]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { api.get<Emp[]>('/employees').then((r) => setEmps(r.data ?? [])).catch(() => {}); }, []);

  const byDay = useMemo(() => {
    const m: Record<string, Sched[]> = {};
    // วันหยุดราชการไทย — ใส่ก่อน แล้วเรียงบนสุดของวัน
    for (const d of days) {
      const key = ymd(d);
      const name = THAI_HOLIDAYS[key];
      if (name) (m[key] ??= []).push({ id: `thai:${key}`, employeeId: '', employeeName: name, date: key, type: 'holiday', note: name, source: 'thai_holiday' });
    }
    for (const s of items) (m[s.date] ??= []).push(s);
    return m;
  }, [items, days]);
  const isReadOnly = (s: Sched) => s.source && s.source !== 'schedule';

  const title = mode === 'week'
    ? `${formatDate(days[0], { day: 'numeric', month: 'short' })} – ${formatDate(days[6], { day: 'numeric', month: 'short', year: 'numeric' })}`
    : formatDate(cursor, { month: 'long', year: 'numeric' });
  const shift = (n: number) => setCursor((c) => (mode === 'week' ? addDays(c, 7 * n) : new Date(c.getFullYear(), c.getMonth() + n, 1)));

  const openDay = (d: Date) => { setForm({ ...emptyForm }); setDayOpen(ymd(d)); setErr(''); };
  const editEntry = (s: Sched) => setForm({ id: s.id, employeeId: s.employeeId, type: s.type, startTime: s.startTime ?? '', endTime: s.endTime ?? '', note: s.note ?? '' });

  const save = async () => {
    if (!form.employeeId) { setErr('Choose the employee this entry is for'); return; }
    setBusy(true); setErr('');
    try {
      const payload = { employeeId: form.employeeId, date: dayOpen, type: form.type, startTime: form.startTime || null, endTime: form.endTime || null, note: form.note || null };
      if (form.id) await api.patch(`/staff-schedules/${form.id}`, payload);
      else await api.post('/staff-schedules', payload);
      setForm({ ...emptyForm }); load();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const del = async (id: string) => {
    if (!(await confirmAction({ title: 'Delete this schedule entry?', message: "The entry will be removed from the staff calendar. This can't be undone.", destructive: true }))) return;
    setBusy(true);
    try { await api.delete(`/staff-schedules/${id}`); load(); if (form.id === id) setForm({ ...emptyForm }); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  const dayEntries = dayOpen ? (byDay[dayOpen] ?? []) : [];
  const todayStr = ymd(new Date());

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
        <EventNoteIcon color="primary" />
        <Typography variant="h5" fontWeight={800}>Staff Calendar</Typography>
        <Chip size="small" icon={<Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: TYPE_META.working.color, ml: 1 }} />} label={`${TYPE_META.working.glyph} Working`} variant="outlined" />
        <Chip size="small" icon={<Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: TYPE_META.day_off.color, ml: 1 }} />} label={`${TYPE_META.day_off.glyph} Day Off`} variant="outlined" />
        <Chip size="small" icon={<Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: TYPE_META.holiday.color, ml: 1 }} />} label={`${TYPE_META.holiday.glyph} Holiday`} variant="outlined" />
        <Box sx={{ flexGrow: 1 }} />
        <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_, v) => v && setMode(v)}>
          <ToggleButton value="month">Month</ToggleButton>
          <ToggleButton value="week">Week</ToggleButton>
        </ToggleButtonGroup>
      </Stack>

      {loadError && <LoadError what="staff schedules" error={loadError} onRetry={load} />}
      {err && !dayOpen && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      <Paper variant="outlined" sx={{ p: 1.5 }}>
        <Stack direction="row" alignItems="center" spacing={1} mb={1}>
          <Tooltip title={mode === 'week' ? 'Previous week' : 'Previous month'}><IconButton size="small" aria-label={mode === 'week' ? 'Previous week' : 'Previous month'} onClick={() => shift(-1)}><ChevronLeftIcon /></IconButton></Tooltip>
          <Typography fontWeight={700} sx={{ minWidth: 180, textAlign: 'center' }}>{title}</Typography>
          <Tooltip title={mode === 'week' ? 'Next week' : 'Next month'}><IconButton size="small" aria-label={mode === 'week' ? 'Next week' : 'Next month'} onClick={() => shift(1)}><ChevronRightIcon /></IconButton></Tooltip>
          <Button size="small" onClick={() => setCursor(new Date())}>Today</Button>
          <Box sx={{ flexGrow: 1 }} />
          {!isAdmin && <Typography variant="caption" color="text.secondary">Read-only</Typography>}
        </Stack>

        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 0.5 }}>
          {DOW.map((d) => <Typography key={d} variant="caption" fontWeight={700} color="text.secondary" sx={{ textAlign: 'center', py: 0.5 }}>{d}</Typography>)}
          {days.map((d) => {
            const key = ymd(d);
            const inMonth = mode === 'week' || d.getMonth() === cursor.getMonth();
            const entries = byDay[key] ?? [];
            const isToday = key === todayStr;
            return (
              <Box key={key} onClick={() => openDay(d)}
                sx={{
                  minHeight: mode === 'week' ? 220 : 104, border: '1px solid', borderColor: isToday ? 'primary.main' : 'divider',
                  borderRadius: 1, p: 0.5, cursor: 'pointer', bgcolor: inMonth ? 'background.paper' : 'action.hover',
                  opacity: inMonth ? 1 : 0.6, overflow: 'hidden', '&:hover': { borderColor: 'primary.main' },
                }}>
                <Typography variant="caption" fontWeight={isToday ? 800 : 600} color={isToday ? 'primary.main' : 'text.secondary'}>{d.getDate()}</Typography>
                <Stack spacing={0.3} mt={0.3}>
                  {entries.slice(0, mode === 'week' ? 10 : 3).map((s) => {
                    const m = TYPE_META[s.type] ?? TYPE_META.working;
                    return (
                      <Box key={s.id} sx={{ bgcolor: m.bg, color: m.color, borderRadius: 0.5, px: 0.5, py: 0.1, fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                        title={`${s.employeeName} — ${m.label}${s.startTime ? ` ${s.startTime}-${s.endTime ?? ''}` : ''}${s.note ? ` · ${s.note}` : ''}`}
                        aria-label={`${s.employeeName} — ${m.label}`}>
                        {m.glyph} {s.employeeName}
                      </Box>
                    );
                  })}
                  {entries.length > (mode === 'week' ? 10 : 3) && (
                    <Typography variant="caption" color="text.secondary">+{entries.length - (mode === 'week' ? 10 : 3)} more</Typography>
                  )}
                </Stack>
              </Box>
            );
          })}
        </Box>
      </Paper>

      {/* Day dialog — list + add/edit (admin) */}
      <Dialog open={!!dayOpen} onClose={() => { setDayOpen(null); setForm({ ...emptyForm }); }} maxWidth="sm" fullWidth>
        <DialogTitle>{dayOpen && formatDate(`${dayOpen}T00:00:00`, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</DialogTitle>
        <DialogContent dividers>
          {err && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setErr('')}>{err}</Alert>}
          {dayEntries.length === 0 && <Typography variant="body2" color="text.secondary">No schedule entries yet.</Typography>}
          <Stack spacing={0.75}>
            {dayEntries.map((s) => {
              const m = TYPE_META[s.type] ?? TYPE_META.working;
              return (
                <Paper key={s.id} variant="outlined" sx={{ p: 1, display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Chip size="small" label={m.label} sx={{ bgcolor: m.bg, color: m.color, fontWeight: 700 }} />
                  {s.source === 'leave' && <Chip size="small" variant="outlined" label="Leave" />}
                  {s.source === 'manage_day_off' && <Chip size="small" variant="outlined" label="Manage Day Off" />}
                  {s.source === 'company_holiday' && <Chip size="small" variant="outlined" color="secondary" label="Company" />}
                  {s.source === 'thai_holiday' && <Chip size="small" variant="outlined" color="secondary" label="Thai Holiday" />}
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    {/* A holiday row carries its own name in `employeeName` and no employee — no face for it. */}
                    {s.employeeId
                      ? <StaffName name={s.employeeName} employeeId={s.employeeId} bold />
                      : <Typography variant="body2" fontWeight={600} noWrap>{s.employeeName}</Typography>}
                    <Typography variant="caption" color="text.secondary">
                      {s.startTime ? `${s.startTime}–${s.endTime ?? ''}` : ''}{s.note ? `${s.startTime ? ' · ' : ''}${s.note}` : ''}
                    </Typography>
                  </Box>
                  {/* วันลา/วันหยุด/Manage Day Off มาจากระบบอื่น — แก้ที่ต้นทาง ไม่ให้แก้/ลบตรงนี้ */}
                  {isAdmin && !isReadOnly(s) && (
                    <>
                      <Tooltip title="Edit"><IconButton size="small" aria-label={`Edit entry for ${s.employeeName}`} onClick={() => editEntry(s)}><EditIcon fontSize="small" /></IconButton></Tooltip>
                      <Tooltip title="Delete"><IconButton size="small" color="error" aria-label={`Delete entry for ${s.employeeName}`} disabled={busy} onClick={() => del(s.id)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
                    </>
                  )}
                </Paper>
              );
            })}
          </Stack>

          {isAdmin && (
            <>
              <Divider sx={{ my: 1.5 }} />
              <Typography variant="subtitle2" fontWeight={700} gutterBottom>{form.id ? 'Edit entry' : 'Add entry'}</Typography>
              <Stack spacing={1.5}>
                <TextField select required size="small" label="Employee" value={form.employeeId} onChange={(e) => setForm((f) => ({ ...f, employeeId: e.target.value }))} fullWidth>
                  {emps.map((e) => <MenuItem key={e.id} value={e.id}>{e.name}{e.code ? ` (${e.code})` : ''}</MenuItem>)}
                </TextField>
                <ToggleButtonGroup size="small" exclusive value={form.type} onChange={(_, v) => v && setForm((f) => ({ ...f, type: v }))} fullWidth>
                  <ToggleButton value="working" sx={{ color: TYPE_META.working.color, fontWeight: 700 }}>🟢 Working</ToggleButton>
                  <ToggleButton value="day_off" sx={{ color: TYPE_META.day_off.color, fontWeight: 700 }}>🔴 Day Off</ToggleButton>
                </ToggleButtonGroup>
                {form.type === 'working' && (
                  <Stack direction="row" spacing={1}>
                    <TextField size="small" type="time" label="Start" InputLabelProps={{ shrink: true }} value={form.startTime} onChange={(e) => setForm((f) => ({ ...f, startTime: e.target.value }))} fullWidth />
                    <TextField size="small" type="time" label="End" InputLabelProps={{ shrink: true }} value={form.endTime} onChange={(e) => setForm((f) => ({ ...f, endTime: e.target.value }))} fullWidth />
                  </Stack>
                )}
                <TextField size="small" label="Note" value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} fullWidth />
                <Stack direction="row" spacing={1}>
                  <Button variant="contained" startIcon={<AddIcon />} disabled={busy || !form.employeeId} onClick={save}>{form.id ? 'Save' : 'Add'}</Button>
                  {form.id && <Button onClick={() => setForm({ ...emptyForm })}>Cancel edit</Button>}
                </Stack>
              </Stack>
            </>
          )}
        </DialogContent>
        <DialogActions><Button onClick={() => { setDayOpen(null); setForm({ ...emptyForm }); }}>Close</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
