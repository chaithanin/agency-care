import { useEffect, useMemo, useState } from 'react';
import {
  Autocomplete, Avatar, Box, Button, Chip, Collapse, IconButton, LinearProgress, MenuItem, Paper, Stack, TextField,
  Tooltip, Typography,
} from '@mui/material';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import { toast } from '../../components/toast';
import { confirmAction } from '../../components/confirm';
import LoadError from '../../components/LoadError';
import StaffName from '../../components/StaffName';
import { usePageState } from '../../hooks/usePageState';
import { BIG } from './mgmt';

/**
 * The Monday meeting's two new parts (owner, 2026-12-05):
 *
 *   - **Agenda from the team**: "every person can add his own agenda ... see from which topic details
 *     he add the topic on ... if there is any agency involve also can be recorded ... each department
 *     can add their own agenda", "every seller can also share the agenda". Anybody signed in adds a
 *     topic, for a department, optionally about an agency; their face and name are on it.
 *   - **The week**: "in monday meeting we need to see the weekly agency plan which agency they going
 *     to meet this week ... the report of last week sales and agency and data performance". Every
 *     number opens what it counted.
 */

export interface AgendaItem {
  id: string; text: string; topic: string; topicLabel: string;
  agencyId: string | null; agencyName: string | null;
  addedById: string; addedByName: string; addedByPhoto: string | null;
  createdAt: string; canChange: boolean;
}
interface Topic { key: string; label: string }
interface AgencyOption { id: string; code?: string; name?: string | null }

const TOPIC_COLOR: Record<string, string> = {
  sales: '#2563EB', agency: '#7C3AED', marketing: '#DB2777', management: '#0F766E', admin: '#B45309', finance: '#15803D', other: '#6B7280',
};
const initials = (n: string) => n.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Topics people brought, grouped by department, and the box to add one. */
export function TeamAgenda<M>({ meetingId, items, onChanged }: {
  meetingId: string;
  items: AgendaItem[];
  /** The server answers every change with the whole meeting again. */
  onChanged: (m: M) => void;
}) {
  const [topics, setTopics] = useState<Topic[]>([]);
  const [agencies, setAgencies] = useState<AgencyOption[] | null>(null);
  const [text, setText] = useState('');
  const [topic, setTopic] = useState('other');
  const [agency, setAgency] = useState<AgencyOption | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState('');

  useEffect(() => {
    api.get<Topic[]>('/meetings/agenda-topics').then((r) => setTopics(r.data ?? [])).catch(() => setTopics([]));
  }, []);
  const loadAgencies = () => {
    if (agencies === null) {
      api.get<{ items: AgencyOption[] }>('/agencies/picker').then((r) => setAgencies(r.data?.items ?? [])).catch(() => setAgencies([]));
    }
  };

  // grouped by department, in the departments' own order
  const groups = useMemo(() => {
    const order = topics.length ? topics.map((t) => t.key) : [...new Set(items.map((i) => i.topic))];
    return order
      .map((k) => ({ key: k, label: items.find((i) => i.topic === k)?.topicLabel ?? topics.find((t) => t.key === k)?.label ?? k, rows: items.filter((i) => i.topic === k) }))
      .filter((g) => g.rows.length);
  }, [items, topics]);

  const add = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try {
      const { data } = await api.post<M>(`/meetings/${meetingId}/agenda-items`, { text: text.trim(), topic, agencyId: agency?.id ?? null });
      onChanged(data); setText(''); setAgency(null); toast.success('Topic added');
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const saveEdit = async (it: AgendaItem) => {
    if (!editText.trim()) return;
    try {
      const { data } = await api.patch<M>(`/meetings/${meetingId}/agenda-items/${it.id}`, { text: editText.trim() });
      onChanged(data); setEditing(null);
    } catch (e) { toast.error(errMsg(e)); }
  };
  const remove = async (it: AgendaItem) => {
    const ok = await confirmAction({ title: 'Remove this topic?', message: 'The removal is recorded with your name.', confirmLabel: 'Remove', destructive: true });
    if (!ok) return;
    try { const { data } = await api.delete<M>(`/meetings/${meetingId}/agenda-items/${it.id}`); onChanged(data); }
    catch (e) { toast.error(errMsg(e)); }
  };

  return (
    <Paper sx={{ p: 3, borderRadius: 2 }}>
      <Typography sx={{ fontSize: BIG.sub, fontWeight: 800 }}>Agenda from the team ({items.length})</Typography>
      <Typography color="text.secondary" sx={{ fontSize: 15, mb: 1.5 }}>
        Everybody can bring a topic: choose the department it is for and, if it is about an agency, the agency.
      </Typography>

      {groups.length === 0 && <Typography sx={{ fontSize: 17, mb: 1 }} color="text.disabled">No topics yet</Typography>}
      <Stack spacing={2}>
        {groups.map((g) => (
          <Box key={g.key}>
            <Chip label={`${g.label} · ${g.rows.length}`} sx={{ bgcolor: TOPIC_COLOR[g.key] ?? '#6B7280', color: '#fff', fontWeight: 800, mb: 1 }} />
            <Stack spacing={1}>
              {g.rows.map((it) => (
                <Stack key={it.id} direction="row" spacing={1.5} alignItems="flex-start"
                  sx={{ p: 1.25, borderRadius: 1.5, border: '1px solid', borderColor: 'divider' }}>
                  <Avatar src={it.addedByPhoto ?? undefined} sx={{ width: 44, height: 44 }}>{initials(it.addedByName)}</Avatar>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                      <Typography fontWeight={700}>{it.addedByName}</Typography>
                      <Typography variant="caption" color="text.secondary">{when(it.createdAt)}</Typography>
                      {it.agencyId && (
                        <Chip size="small" variant="outlined" clickable component={RouterLink} to={`/agencies/${it.agencyId}`}
                          label={`Agency: ${it.agencyName ?? 'open'}`} />
                      )}
                    </Stack>
                    {editing === it.id ? (
                      <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
                        <TextField size="small" fullWidth multiline value={editText} onChange={(e) => setEditText(e.target.value)} />
                        <Button variant="contained" onClick={() => saveEdit(it)} disabled={!editText.trim()}>Save</Button>
                        <Button onClick={() => setEditing(null)}>Back</Button>
                      </Stack>
                    ) : (
                      <Typography sx={{ fontSize: 17, whiteSpace: 'pre-wrap' }}>{it.text}</Typography>
                    )}
                  </Box>
                  {it.canChange && editing !== it.id && (
                    <Stack direction="row">
                      <Tooltip title="Edit"><IconButton aria-label="Edit topic" onClick={() => { setEditing(it.id); setEditText(it.text); }}><EditRoundedIcon /></IconButton></Tooltip>
                      <Tooltip title="Remove"><IconButton aria-label="Remove topic" onClick={() => remove(it)}><DeleteOutlineRoundedIcon /></IconButton></Tooltip>
                    </Stack>
                  )}
                </Stack>
              ))}
            </Stack>
          </Box>
        ))}
      </Stack>

      <Stack spacing={1.25} sx={{ mt: 2, p: 1.5, borderRadius: 1.5, bgcolor: 'action.hover' }}>
        <TextField label="Your topic" multiline minRows={2} value={text} onChange={(e) => setText(e.target.value)} inputProps={{ maxLength: 2000 }} />
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25}>
          <TextField select label="For department" value={topic} onChange={(e) => setTopic(e.target.value)} sx={{ minWidth: 200 }}>
            {(topics.length ? topics : [{ key: 'other', label: 'Other' }]).map((t) => <MenuItem key={t.key} value={t.key}>{t.label}</MenuItem>)}
          </TextField>
          <Autocomplete
            sx={{ flex: 1 }} options={agencies ?? []} loading={agencies === null} value={agency} onOpen={loadAgencies}
            onChange={(_, v) => setAgency(v)} getOptionLabel={(o) => (o.code ? `${o.name ?? ''} (${o.code})` : o.name ?? '')}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            renderInput={(p) => <TextField {...p} label="About an agency (optional)" />}
          />
          <Button variant="contained" onClick={add} disabled={busy || !text.trim()} sx={{ minHeight: 52, px: 3, fontWeight: 800 }}>Add topic</Button>
        </Stack>
      </Stack>
    </Paper>
  );
}

interface SellerWeek {
  employeeId: string; name: string; photoUrl: string | null; planned: number; done: number;
  agencies: { id: string; name: string }[];
  plans: { id: string; day: string; agency: string | null; purpose: string | null; note: string | null; status: string }[];
}
export interface Briefing {
  meetingDay: string;
  thisWeek: { from: string; to: string; planned: number; sellers: SellerWeek[] };
  lastWeek: {
    from: string; to: string;
    plans: { planned: number; done: number; bySeller: { employeeId: string; name: string; planned: number; done: number }[] };
    bookings: { count: number; value: number; rows: { id: string; customerName: string | null; projectName: string | null; price: number | null; status: string; day: string | null; seller: string | null }[] };
    officeVisits: number; calls: number;
    leads: { total: number; byType: Record<string, number> };
  };
}

const baht = (n: number) => `฿${Math.round(n).toLocaleString('en-US')}`;
const dayShort = (k: string) => new Date(`${k}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** One big number that opens what it counted. */
function BriefingNumber({ label, value, sub, onOpen }: { label: string; value: string | number; sub?: string; onOpen: () => void }) {
  return (
    <Box role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(); }}
      sx={{ flex: '1 1 150px', p: 1.5, borderRadius: 2, border: '1px solid', borderColor: 'divider', cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }}>
      <Typography sx={{ fontSize: 30, fontWeight: 800, lineHeight: 1.1 }}>{value}</Typography>
      <Typography sx={{ fontSize: 15, fontWeight: 700 }}>{label}</Typography>
      {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
    </Box>
  );
}

/** This week's agency plans and last week's figures, read live each time the page opens. */
export function MeetingBriefing({ meetingId }: { meetingId: string }) {
  const navigate = useNavigate();
  const [data, setData] = useState<Briefing | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = usePageState<string | null>('meetingBriefing.open', null);
  const [showBookings, setShowBookings] = usePageState('meetingBriefing.bookings', false);
  const load = () => {
    setError('');
    api.get<Briefing>(`/meetings/${meetingId}/briefing`).then((r) => setData(r.data)).catch((e) => setError(errMsg(e)));
  };
  useEffect(load, [meetingId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <Paper sx={{ p: 3, borderRadius: 2 }}><LoadError what="the week's figures" error={error} onRetry={load} /></Paper>;
  if (!data) return <Paper sx={{ p: 3, borderRadius: 2 }}><LinearProgress /></Paper>;
  const lw = data.lastWeek;
  const range = (r: { from: string; to: string }) => `${dayShort(r.from)} – ${dayShort(r.to)}`;

  return (
    <Paper sx={{ p: 3, borderRadius: 2 }}>
      <Typography sx={{ fontSize: BIG.sub, fontWeight: 800 }}>Last week ({range(lw)})</Typography>
      <Stack direction="row" flexWrap="wrap" useFlexGap gap={1.25} sx={{ my: 1.5 }}>
        <BriefingNumber label="Bookings" value={lw.bookings.count} sub={baht(lw.bookings.value)} onOpen={() => setShowBookings((v) => !v)} />
        <BriefingNumber label="Agency visits done" value={`${lw.plans.done}/${lw.plans.planned}`} sub="done / planned"
          onOpen={() => setOpen(open === 'last' ? null : 'last')} />
        <BriefingNumber label="Office visits" value={lw.officeVisits} onOpen={() => navigate(`/office-visits?from=${lw.from}&to=${lw.to}`)} />
        <BriefingNumber label="Calls" value={lw.calls} onOpen={() => navigate('/calls')} />
        <BriefingNumber label="New leads" value={lw.leads.total}
          sub={Object.entries(lw.leads.byType).map(([k, v]) => `${k.replace(/_/g, ' ')} ${v}`).join(' · ')}
          onOpen={() => navigate(`/customers?from=${lw.from}&to=${lw.to}`)} />
      </Stack>
      <Collapse in={showBookings} unmountOnExit>
        <Stack spacing={0.5} sx={{ mb: 1.5 }}>
          {lw.bookings.rows.length === 0 && <Typography color="text.secondary">No bookings last week</Typography>}
          {lw.bookings.rows.map((b) => (
            <Stack key={b.id} direction="row" spacing={1} role="button" tabIndex={0} onClick={() => navigate(`/deals?open=${b.id}`)}
              sx={{ p: 0.75, borderRadius: 1, cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }}>
              <Typography sx={{ width: 90 }} color="text.secondary">{b.day ? dayShort(b.day) : ''}</Typography>
              <Typography sx={{ flex: 1 }} fontWeight={600}>{b.customerName ?? 'Customer'}{b.projectName ? ` · ${b.projectName}` : ''}</Typography>
              {b.seller ? <StaffName name={b.seller} variant="body1" color="text.secondary" size={26} /> : null}
              <Typography fontWeight={700}>{b.price ? baht(b.price) : ''}</Typography>
            </Stack>
          ))}
        </Stack>
      </Collapse>
      <Collapse in={open === 'last'} unmountOnExit>
        <Stack spacing={0.5} sx={{ mb: 1.5 }}>
          {lw.plans.bySeller.map((s) => (
            <Stack key={s.employeeId} direction="row" spacing={1} alignItems="center">
              <Box sx={{ flex: 1, minWidth: 0 }}><StaffName name={s.name} employeeId={s.employeeId} variant="body1" size={28} /></Box>
              <Typography fontWeight={700}>{s.done}/{s.planned}</Typography>
            </Stack>
          ))}
        </Stack>
      </Collapse>

      <Typography sx={{ fontSize: BIG.sub, fontWeight: 800, mt: 1 }}>This week's agency plans ({range(data.thisWeek)})</Typography>
      <Typography color="text.secondary" sx={{ fontSize: 15, mb: 1 }}>
        {data.thisWeek.planned} planned. Each seller's agencies and focus; a plan opens the plan.
      </Typography>
      {data.thisWeek.sellers.length === 0 && <Typography color="text.disabled" sx={{ fontSize: 17 }}>Nothing planned yet this week</Typography>}
      <Stack spacing={1}>
        {data.thisWeek.sellers.map((s) => (
          <Box key={s.employeeId} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
            <Stack direction="row" spacing={1.5} alignItems="center" role="button" tabIndex={0}
              onClick={() => setOpen(open === s.employeeId ? null : s.employeeId)}
              onKeyDown={(e) => { if (e.key === 'Enter') setOpen(open === s.employeeId ? null : s.employeeId); }}
              sx={{ p: 1.25, cursor: 'pointer' }}>
              <Avatar src={s.photoUrl ?? undefined} sx={{ width: 48, height: 48 }}>{initials(s.name)}</Avatar>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography fontWeight={800} sx={{ fontSize: 17 }}>{s.name}</Typography>
                <Typography variant="body2" color="text.secondary" noWrap>
                  {s.agencies.slice(0, 6).map((a) => a.name).join(', ')}{s.agencies.length > 6 ? ` +${s.agencies.length - 6}` : ''}
                </Typography>
              </Box>
              <Chip label={`${s.planned} planned · ${s.done} done`} />
            </Stack>
            <Collapse in={open === s.employeeId} unmountOnExit>
              <Stack spacing={0.25} sx={{ px: 1.5, pb: 1.25 }}>
                {s.plans.map((p) => (
                  <Stack key={p.id} direction="row" spacing={1} role="button" tabIndex={0} onClick={() => navigate(`/visits/${p.id}`)}
                    sx={{ p: 0.5, borderRadius: 1, cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }}>
                    <Typography sx={{ width: 90 }} color="text.secondary">{dayShort(p.day)}</Typography>
                    <Typography sx={{ flex: 1 }} fontWeight={600}>{p.agency ?? '—'}{p.purpose ? ` · ${p.purpose}` : ''}</Typography>
                    <Typography variant="body2" color="text.secondary" noWrap sx={{ maxWidth: 260 }}>{p.note ?? ''}</Typography>
                    <Chip size="small" label={p.status.replace(/_/g, ' ')} />
                  </Stack>
                ))}
              </Stack>
            </Collapse>
          </Box>
        ))}
      </Stack>
    </Paper>
  );
}
