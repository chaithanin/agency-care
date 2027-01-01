import { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Grid, LinearProgress, MenuItem, Paper, Stack, Tab, Tabs, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { ev, evErr, fmtDate, type AdminEvent, type DrillRow } from '../../api/events';
import { useAuth } from '../../auth/AuthContext';
import { useCanExport } from '../../auth/exportAccess';
import { usePageState } from '../../hooks/usePageState';
import { EVENTS_ORIGIN } from '../../utils/eventsHost';
import EventFormDialog from './EventFormDialog';
import { STATUS_COLOR, canManageEvents } from './EventsAdminPage';

const NEXT: Record<string, string[]> = { draft: ['published', 'cancelled'], published: ['closed', 'completed', 'cancelled', 'draft'], closed: ['published', 'completed', 'cancelled'], completed: [], cancelled: [] };
const Stat = ({ label, value, sub, onClick }: { label: string; value: React.ReactNode; sub?: string; onClick?: () => void }) => (
  <Paper variant="outlined" onClick={onClick} role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined} onKeyDown={(e) => { if (onClick && (e.key === 'Enter' || e.key === ' ')) onClick(); }}
    sx={{ p: 1.5, textAlign: 'center', ...(onClick ? { cursor: 'pointer', '&:hover': { bgcolor: 'action.hover', borderColor: 'primary.main' } } : {}) }}><Typography variant="h5" fontWeight={700}>{value}</Typography><Typography variant="caption" color="text.secondary">{label}</Typography>{sub && <Typography variant="caption" display="block">{sub}</Typography>}</Paper>
);

export default function EventDetailPage() {
  const { id = '' } = useParams(); const { user } = useAuth();
  const manage = canManageEvents(user?.role) || canManageEvents(user?.activeRole);
  const [e, setE] = useState<AdminEvent | null>(null); const [tab, setTab] = usePageState('eventDetail.tab', 0); const [err, setErr] = useState(''); const [edit, setEdit] = useState(false);
  const load = useCallback(() => { ev.get(id).then(setE, (x) => setErr(evErr(x).message)); }, [id]);
  useEffect(load, [load]);
  const canExport = useCanExport();
  async function go(status: string) {
    if (['cancelled', 'completed'].includes(status) && !window.confirm(`Change the status to ${status}? This cannot be undone.`)) return;
    try { await ev.setStatus(id, status); load(); } catch (x) { setErr(evErr(x).message); }
  }
  if (err && !e) return <Alert severity="error">{err}</Alert>;
  if (!e) return <LinearProgress />;
  const tabs = ['Overview', ...(manage ? ['Registrations'] : []), 'Invitations / Sales', ...(manage ? [...(canExport ? ['Reports'] : []), 'Devices'] : [])];
  const name = tabs[tab];
  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" flexWrap="wrap" gap={1} sx={{ mb: 1 }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>{e.nameEn}</Typography>
          <Typography color="text.secondary">{e.code} · {fmtDate(e.startsAt)} · {e.venue}</Typography>
        </Box>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
          <Chip color={STATUS_COLOR[e.status] ?? 'default'} label={e.status} />
          <Button size="small" variant="contained" component={RouterLink} to={`/event-checkin/${e.id}`}>Open check-in</Button>
          {manage && <Button size="small" onClick={() => setEdit(true)}>Edit</Button>}
          {manage && NEXT[e.status]?.map((s) => <Button key={s} size="small" variant="outlined" color={s === 'cancelled' ? 'error' : 'primary'} onClick={() => go(s)}>→ {s}</Button>)}
        </Stack>
      </Stack>
      {err && <Alert severity="error" onClose={() => setErr('')} sx={{ mb: 1 }}>{err}</Alert>}
      {e.status === 'draft' && <Alert severity="info" sx={{ mb: 1 }}>Draft — not on the public page yet: {EVENTS_ORIGIN}/events/{e.slug}</Alert>}
      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" sx={{ mb: 2 }}>{tabs.map((t) => <Tab key={t} label={t} />)}</Tabs>
      {name === 'Overview' && <Overview id={id} />}
      {name === 'Registrations' && <Registrations id={id} />}
      {name === 'Invitations / Sales' && <Invitations id={id} />}
      {name === 'Reports' && <Reports id={id} code={e.code} />}
      {name === 'Devices' && <Devices id={id} />}
      {edit && <EventFormDialog open event={e} onClose={() => setEdit(false)} onSaved={(x) => { setEdit(false); setE({ ...e, ...x }); }} />}
    </Box>
  );
}

function DrillDialog({ eventId, title, kind, owner, onClose }: { eventId: string; title: string; kind: string; owner?: string | null; onClose: () => void }) {
  const [rows, setRows] = useState<DrillRow[] | null>(null); const [err, setErr] = useState('');
  useEffect(() => { ev.metricsDetail(eventId, kind === 'registered' && !owner ? 'registered' : kind, owner).then(setRows, (x) => setErr(evErr(x).message)); }, [eventId, kind, owner]);
  const when = (s: string) => new Date(s).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', dateStyle: 'short', timeStyle: 'short' });
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>{title}{rows ? ` (${rows.length})` : ''}</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error">{err}</Alert>}
        {!rows && !err && <LinearProgress />}
        {rows && (
          <Table size="small">
            <TableHead><TableRow><TableCell>Name</TableCell><TableCell>Phone</TableCell><TableCell>Company</TableCell><TableCell>Sales</TableCell><TableCell>Status</TableCell><TableCell>Time</TableCell></TableRow></TableHead>
            <TableBody>
              {rows.map((r, i) => (
                <TableRow key={i}>
                  <TableCell>{r.name}{r.note && <Typography variant="caption" display="block" color="text.secondary">{r.note}</Typography>}</TableCell>
                  <TableCell>{r.phone ?? ''}</TableCell><TableCell>{r.company ?? ''}</TableCell><TableCell>{r.owner}</TableCell>
                  <TableCell><Chip size="small" label={r.status} /></TableCell><TableCell>{r.at ? when(r.at) : ''}</TableCell>
                </TableRow>
              ))}
              {!rows.length && <TableRow><TableCell colSpan={6} align="center">No data</TableCell></TableRow>}
            </TableBody>
          </Table>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

function Overview({ id }: { id: string }) {
  const [m, setM] = useState<any>(null); const [d, setD] = useState<any>(null);
  // The people behind a figure: a step of the history, so Back from a page opened in it comes back to it
  const [drill, setDrill] = usePageState<{ title: string; kind: string; owner?: string | null } | null>('eventDetail.drill', null, { step: true });
  useEffect(() => {
    const run = () => { ev.metrics(id).then(setM, () => undefined); ev.dashboard(id).then(setD, () => undefined); };
    run(); const t = setInterval(run, 10000); return () => clearInterval(t);
  }, [id]);
  if (!m || !d) return <LinearProgress />;
  return (
    <Stack spacing={2}>
      {m.scoped && <Alert severity="info">Showing only your own and your team's invitations</Alert>}
      <Grid container spacing={1.5}>
        {[['Invited', m.totalInvitations, undefined, 'invited'], ['RSVP yes', m.rsvpConfirmed, undefined, 'rsvp'], ['Attendees (with companions)', m.totalAttendees, undefined, 'attendees'], ['Checked in', m.checkedIn, `${m.attendanceRate}%`, 'checked_in'],
          ['Not arrived', m.notCheckedIn, undefined, 'not_checked_in'], ['Walk-in', m.walkIns, undefined, 'walkin'], ['Repeat scans', m.duplicateScanAttempts, undefined, 'duplicate'], ['Pending approval', m.pendingApproval, undefined, 'pending'], ['Waitlist', m.waitlisted, undefined, 'waitlisted']].map(([l, v, s, k]) => (
          <Grid item xs={6} sm={4} md={3} key={String(l)}><Stat label={String(l)} value={v as number} sub={s as string | undefined} onClick={() => setDrill({ title: String(l), kind: String(k) })} /></Grid>
        ))}
      </Grid>
      <Typography variant="body2" color="text.secondary" sx={{ cursor: 'pointer', textDecoration: 'underline dotted' }} onClick={() => setDrill({ title: 'Seats taken', kind: 'registered' })}>Seats {d.event.seatsUsed} / {d.event.capacity}</Typography>
      <LinearProgress variant="determinate" value={d.event.capacity ? Math.min(100, (d.event.seatsUsed / d.event.capacity) * 100) : 0} />
      {!!m.salesPerformance?.length && (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}><Table size="small">
          <TableHead><TableRow><TableCell>Sales</TableCell><TableCell align="right">Invited</TableCell><TableCell align="right">Registered</TableCell><TableCell align="right">Checked in</TableCell></TableRow></TableHead>
          <TableBody>{m.salesPerformance.map((s: any) => <TableRow key={s.owner_id ?? 'none'}><TableCell>{s.owner}</TableCell>{([['invited', 'Invited'], ['registered', 'Registered'], ['checked_in', 'Checked in']] as const).map(([k, t]) => <TableCell key={k} align="right"><Button size="small" sx={{ minWidth: 0 }} onClick={() => setDrill({ title: `${t} — ${s.owner}`, kind: k, owner: s.owner_id ?? 'none' })}>{s[k]}</Button></TableCell>)}</TableRow>)}</TableBody>
        </Table></Paper>
      )}
      {drill && <DrillDialog eventId={id} {...drill} onClose={() => setDrill(null)} />}
      {m.lineDelivery && <Typography variant="caption" color="text.secondary">LINE: delivered {m.lineDelivery.delivered} · failed {m.lineDelivery.failed} · not sent (test) {m.lineDelivery.mock}</Typography>}
    </Stack>
  );
}

function Registrations({ id }: { id: string }) {
  const [rows, setRows] = useState<any[] | null>(null); const [status, setStatus] = usePageState('eventRegs.status', ''); const [err, setErr] = useState('');
  const load = useCallback(() => { ev.registrations(id, status || undefined).then(setRows, (x) => setErr(evErr(x).message)); }, [id, status]);
  useEffect(load, [load]);
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); load(); } catch (x) { setErr(evErr(x).message); } };
  return (
    <Stack spacing={1}>
      <TextField select size="small" label="Status" value={status} onChange={(x) => setStatus(x.target.value)} sx={{ width: 200 }}>
        <MenuItem value="">All</MenuItem>{['pending', 'confirmed', 'waitlisted', 'cancelled'].map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
      </TextField>
      {err && <Alert severity="error" onClose={() => setErr('')}>{err}</Alert>}
      {!rows ? <LinearProgress /> : (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}><Table size="small">
          <TableHead><TableRow><TableCell>Name</TableCell><TableCell>Contact</TableCell><TableCell>Company</TableCell><TableCell>Attendees</TableCell><TableCell>Status</TableCell><TableCell /></TableRow></TableHead>
          <TableBody>{rows.map((r) => (
            <TableRow key={r.id}>
              <TableCell>{r.guest.fullName}</TableCell><TableCell>{r.guest.phone ?? ''}<Typography variant="caption" display="block">{r.guest.email ?? ''}</Typography></TableCell>
              <TableCell>{r.company ?? ''}</TableCell><TableCell>{r.attendees.length}</TableCell><TableCell><Chip size="small" label={r.status} />{r.checkedIn && <Chip size="small" color="success" variant="outlined" label="checked in" sx={{ ml: 0.5 }} />}</TableCell>
              <TableCell>
                {r.status === 'pending' && <Button size="small" onClick={() => act(() => ev.approve(r.id))}>Approve</Button>}
                {r.status !== 'cancelled' && <Button size="small" color="error" onClick={() => window.confirm(r.checkedIn
                  ? 'This guest has already checked in. Cancel the registration anyway? Their tickets stop working and they leave every figure.'
                  : 'Cancel this registration?') && act(() => ev.cancel(r.id))}>Cancel</Button>}
              </TableCell>
            </TableRow>))}
            {!rows.length && <TableRow><TableCell colSpan={6} align="center">No data</TableCell></TableRow>}
          </TableBody>
        </Table></Paper>)}
    </Stack>
  );
}

function Invitations({ id }: { id: string }) {
  const [rows, setRows] = useState<any[] | null>(null); const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const [one, setOne] = useState({ fullName: '', phone: '', email: '', company: '' }); const [bulkOpen, setBulkOpen] = useState(false); const [text, setText] = useState(''); const [send, setSend] = useState(false);
  const load = useCallback(() => { ev.invitations(id).then(setRows, (x) => setErr(evErr(x).message)); }, [id]);
  useEffect(load, [load]);
  async function add() { try { await ev.invite(id, { ...one, send: false }); setOne({ fullName: '', phone: '', email: '', company: '' }); load(); } catch (x) { setErr(evErr(x).message); } }
  async function bulk() {
    // lines: name, phone, email, company  (comma or tab separated)
    const parsed = text.split(/\r?\n/).map((l) => l.split(/[,\t]/).map((c) => c.trim())).filter((c) => c[0]).map(([fullName, phone, email, company]) => ({ fullName, phone, email, company }));
    try { const r = await ev.inviteBulk(id, parsed, send); setMsg(`Added ${r.created} · duplicates ${r.duplicates} · errors ${r.errors?.length ?? 0}`); setBulkOpen(false); setText(''); load(); } catch (x) { setErr(evErr(x).message); }
  }
  return (
    <Stack spacing={1.5}>
      <Paper variant="outlined" sx={{ p: 1.5 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1}>
          {(['fullName', 'phone', 'email', 'company'] as const).map((k) => <TextField key={k} size="small" label={{ fullName: 'Name', phone: 'Phone', email: 'Email', company: 'Company' }[k]} value={one[k]} onChange={(x) => setOne({ ...one, [k]: x.target.value })} />)}
          <Button variant="contained" disabled={!one.fullName || (!one.phone && !one.email)} onClick={add}>Invite</Button>
          <Button onClick={() => setBulkOpen(true)}>Import a list</Button>
        </Stack>
      </Paper>
      <Typography variant="caption" color="text.secondary">Invitations go by LINE only to guests who have linked LINE.</Typography>
      {msg && <Alert severity="success" onClose={() => setMsg('')}>{msg}</Alert>}{err && <Alert severity="error" onClose={() => setErr('')}>{err}</Alert>}
      {!rows ? <LinearProgress /> : (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}><Table size="small">
          <TableHead><TableRow><TableCell>Guest</TableCell><TableCell>Company</TableCell><TableCell>Sales</TableCell><TableCell>Status</TableCell><TableCell>RSVP</TableCell></TableRow></TableHead>
          <TableBody>{rows.map((r) => (
            <TableRow key={r.id}><TableCell>{r.guest}<Typography variant="caption" display="block">{r.phone ?? ''}</Typography></TableCell><TableCell>{r.company ?? ''}</TableCell><TableCell>{r.owner ?? '—'}</TableCell>
              <TableCell><Chip size="small" label={r.status} /></TableCell>
              <TableCell>{['invited', 'delivered', 'rsvp'].includes(r.status) && (['yes', 'no', 'maybe'] as const).map((v) => <Button key={v} size="small" onClick={() => ev.rsvp(r.id, v).then(load, (x) => setErr(evErr(x).message))}>{v}</Button>)}</TableCell></TableRow>))}
            {!rows.length && <TableRow><TableCell colSpan={5} align="center">No invitations yet</TableCell></TableRow>}
          </TableBody>
        </Table></Paper>)}
      <Dialog open={bulkOpen} onClose={() => setBulkOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Import a guest list (up to 500)</DialogTitle>
        <DialogContent>
          <Typography variant="caption">One person per line: name, phone, email, company (separated by a comma or a Tab — you can paste from Excel)</Typography>
          <TextField multiline minRows={8} fullWidth value={text} onChange={(x) => setText(x.target.value)} sx={{ mt: 1 }} />
          <label style={{ display: 'block', marginTop: 8 }}><input type="checkbox" checked={send} onChange={(x) => setSend(x.target.checked)} /> Send the invitation by LINE now (only guests who linked LINE — uses the OA's message quota)</label>
        </DialogContent>
        <DialogActions><Button onClick={() => setBulkOpen(false)}>Cancel</Button><Button variant="contained" disabled={!text.trim()} onClick={bulk}>Import</Button></DialogActions>
      </Dialog>
    </Stack>
  );
}

function Reports({ id, code }: { id: string; code: string }) {
  const [err, setErr] = useState('');
  const dl = (path: string, file: string) => ev.download(path, file).catch((x) => setErr(evErr(x).message));
  return (
    <Stack spacing={1.5} sx={{ maxWidth: 560 }}>
      <Alert severity="info">Exports contain personal data. Every export is recorded in the audit log; use only what you need and keep it safe.</Alert>
      {err && <Alert severity="error" onClose={() => setErr('')}>{err}</Alert>}
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Typography fontWeight={600} gutterBottom>Attendee report (one row per person)</Typography>
        <Stack direction="row" spacing={1}>
          <Button variant="outlined" onClick={() => dl(`/events/${id}/reports/attendance?format=xlsx`, `attendance-${code}.xlsx`)}>Excel</Button>
          <Button variant="outlined" onClick={() => dl(`/events/${id}/reports/attendance?format=csv`, `attendance-${code}.csv`)}>CSV</Button>
        </Stack>
      </Paper>
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Typography fontWeight={600} gutterBottom>Compare all events</Typography>
        <Stack direction="row" spacing={1}>
          <Button variant="outlined" onClick={() => dl('/events/reports/compare?format=xlsx', 'event-comparison.xlsx')}>Excel</Button>
          <Button variant="outlined" onClick={() => dl('/events/reports/compare?format=csv', 'event-comparison.csv')}>CSV</Button>
        </Stack>
      </Paper>
    </Stack>
  );
}

function Devices({ id }: { id: string }) {
  const [rows, setRows] = useState<any[]>([]); const [name, setName] = useState(''); const [err, setErr] = useState('');
  const load = useCallback(() => { ev.devices(id).then(setRows, (x) => setErr(evErr(x).message)); }, [id]);
  useEffect(load, [load]);
  return (
    <Stack spacing={1.5} sx={{ maxWidth: 520 }}>
      <Typography variant="body2">Add each check-in device (for example "Gate 1 – iPad"), then pick it on the check-in page on that device.</Typography>
      <Stack direction="row" spacing={1}><TextField size="small" label="Device name" value={name} onChange={(x) => setName(x.target.value)} /><Button variant="contained" disabled={!name.trim()} onClick={() => ev.addDevice(id, name.trim()).then(() => { setName(''); load(); }, (x) => setErr(evErr(x).message))}>Add</Button></Stack>
      {err && <Alert severity="error">{err}</Alert>}
      {rows.map((d) => <Paper key={d.id} variant="outlined" sx={{ p: 1 }}>{d.name}{d.lastSeenAt && <Typography variant="caption" sx={{ ml: 1 }}>Last used {fmtDate(d.lastSeenAt)}</Typography>}</Paper>)}
    </Stack>
  );
}
