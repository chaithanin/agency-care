import { useCallback, useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, ButtonBase, Chip, LinearProgress, MenuItem, Paper, Stack, Tab, Tabs, TextField, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import ViewKanbanRoundedIcon from '@mui/icons-material/ViewKanbanRounded';
import CalendarMonthRoundedIcon from '@mui/icons-material/CalendarMonthRounded';
import ChecklistRoundedIcon from '@mui/icons-material/ChecklistRounded';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import RepeatRoundedIcon from '@mui/icons-material/RepeatRounded';
import PaletteRoundedIcon from '@mui/icons-material/PaletteRounded';
import EventRoundedIcon from '@mui/icons-material/EventRounded';
import EditNoteRoundedIcon from '@mui/icons-material/EditNoteRounded';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import FactCheckRoundedIcon from '@mui/icons-material/FactCheckRounded';
import PublishRoundedIcon from '@mui/icons-material/PublishRounded';
import ReplayRoundedIcon from '@mui/icons-material/ReplayRounded';
import AlternateEmailRoundedIcon from '@mui/icons-material/AlternateEmailRounded';
import { api, errMsg } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import EmptyState from '../../components/EmptyState';
import LoadError from '../../components/LoadError';
import MonthCalendar, { type CalendarItem } from '../../components/MonthCalendar';
import ResponsiveFilters, { countActive } from '../../components/ResponsiveFilters';
import SearchField from '../../components/SearchField';
import { CardSkeleton } from '../../components/Skeletons';
import StaffName from '../../components/StaffName';
import { InPageBar, useHasPageBar, useTabInView } from '../../components/pageBar/PageBar';
import { usePageState } from '../../hooks/usePageState';
import { useRealtime } from '../../realtime/realtime';
import ContentItemDialog from './ContentItemDialog';
import ContentPlanDialog from './ContentPlanDialog';
import { BoardView, Face } from './ContentBoard';
import { CoverThumb } from './ContentFiles';
import {
  BOARD, SHORT_STATUS, STATUS_COLOR, WEEKDAYS, anyLate, baht, cardMedia, longDay, monthRange, shortDay, todayBkk,
  type ContentItem, type Duty, type DutiesResult, type ListResult, type Plan, type PlannerMeta, type Status, type TeamResult,
} from './contentPlanner';

type View = 'board' | 'calendar' | 'duties' | 'team' | 'plans';
const VIEWS: { key: View; label: string; icon: ReactElement }[] = [
  { key: 'board', label: 'Board', icon: <ViewKanbanRoundedIcon fontSize="small" /> },
  { key: 'calendar', label: 'Calendar', icon: <CalendarMonthRoundedIcon fontSize="small" /> },
  { key: 'duties', label: 'My duties', icon: <ChecklistRoundedIcon fontSize="small" /> },
  { key: 'team', label: 'Team', icon: <GroupsRoundedIcon fontSize="small" /> },
  { key: 'plans', label: 'Repeat plans', icon: <RepeatRoundedIcon fontSize="small" /> },
];
const isView = (v: unknown): v is View => VIEWS.some((x) => x.key === v);
/** A row that scrolls sideways by finger, without a scroll bar under it. */
const SWIPE = { overflowX: 'auto', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } } as const;

const MONTH_LABEL = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
};

const tone = (s: Status): CalendarItem['color'] =>
  s === 'published' || s === 'approved' ? 'success' : s === 'waiting_approval' ? 'warning' : s === 'changes_asked' ? 'error' : s === 'cancelled' ? 'default' : 'primary';

function CalendarView({ items, month, setMonth, onOpen, phone, categories }: {
  items: ContentItem[]; month: string; setMonth: (m: string) => void; onOpen: (id: string) => void; phone: boolean; categories: Map<string, string>;
}) {
  // on a phone a day's cell has room for two names: the due days are in the list under it, and one tap away
  const [showDue, setShowDue] = usePageState('content.calendarDue', !phone);
  const { from, to } = monthRange(month);
  const all = useMemo(() => {
    const out: (CalendarItem & { itemId: string; kind: 'publish' | 'copy' | 'design'; status: Status })[] = [];
    for (const it of items) {
      // the day it goes out shows its cover where a cell has room for it: not on a phone
      const cover = !phone && (cardMedia(it.attachments).cover || it.canvaUrl) ? <CoverThumb it={it} size={16} /> : undefined;
      if (it.publishDay) out.push({ id: `p:${it.id}`, itemId: it.id, kind: 'publish', status: it.status, date: it.publishDay, label: it.title, sub: `${it.statusLabel}${it.publishTime ? ` · ${it.publishTime}` : ''}`, color: tone(it.status), avatar: cover });
      if (it.copyDueOn && (it.status === 'draft' || it.status === 'changes_asked')) out.push({ id: `c:${it.id}`, itemId: it.id, kind: 'copy', status: it.status, date: it.copyDueOn, label: `Copy · ${it.title}`, sub: it.late.copy ? 'Copy late' : 'Copy due', color: it.late.copy ? 'error' : 'default' });
      if (it.designDueOn && ['draft', 'copy_ready', 'changes_asked'].includes(it.status)) out.push({ id: `d:${it.id}`, itemId: it.id, kind: 'design', status: it.status, date: it.designDueOn, label: `Design · ${it.title}`, sub: it.late.design ? 'Design late' : 'Design due', color: it.late.design ? 'error' : 'default' });
    }
    return out;
  }, [items, phone]);
  const entries = useMemo(() => (showDue ? all : all.filter((e) => e.kind === 'publish')), [all, showDue]);

  // the money: what this month's posts cost, by category (owner: "if there is any budget involved show it")
  const spend = useMemo(() => {
    const inMonth = items.filter((i) => i.status !== 'cancelled' && i.budget != null && i.publishDay && i.publishDay >= from && i.publishDay <= to);
    const by = new Map<string, number>();
    for (const i of inMonth) by.set(i.category, (by.get(i.category) ?? 0) + (i.budget ?? 0));
    return { total: inMonth.reduce((s, i) => s + (i.budget ?? 0), 0), count: inMonth.length, by: [...by.entries()].sort((a, b) => b[1] - a[1]) };
  }, [items, from, to]);

  // the list under the calendar always has the due days: it is where a phone reads them
  const days = useMemo(() => {
    const m = new Map<string, typeof all>();
    for (const e of all) if (e.date && e.date >= from && e.date <= to) m.set(e.date, [...(m.get(e.date) ?? []), e]);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [all, from, to]);
  // saved before anyone chose the day it goes out: on no day of any month, so they are listed above
  // the calendar, never lost (owner, 2026-12-31: a part-filled item must show in the Calendar view)
  const undated = useMemo(() => items.filter((i) => !i.publishDay && i.status !== 'cancelled' && i.status !== 'published'), [items]);
  // the lists show each item's cover where there is room (owner, 2026-12-31: every uploaded file shows)
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const today = todayBkk();
  const KIND_ICON = { publish: <EventRoundedIcon sx={{ fontSize: 16 }} />, copy: <EditNoteRoundedIcon sx={{ fontSize: 16 }} />, design: <PaletteRoundedIcon sx={{ fontSize: 16 }} /> };

  return (
    <Stack spacing={1.5}>
      <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
        <Stack direction="row" alignItems="baseline" spacing={1} flexWrap="wrap" useFlexGap>
          <Typography variant="overline" sx={{ fontWeight: 800, color: 'text.secondary', lineHeight: 1.6 }}>Budget · {MONTH_LABEL(month)}</Typography>
          <Typography variant="h6" sx={{ fontWeight: 800 }}>{baht(spend.total)}</Typography>
          <Typography variant="caption" color="text.secondary">{spend.count ? `on ${spend.count} item${spend.count === 1 ? '' : 's'}` : 'No budget on this month\'s items'}</Typography>
        </Stack>
        {spend.total > 0 && (
          <Stack spacing={0.5} sx={{ mt: 1 }}>
            {spend.by.map(([cat, n]) => (
              <Stack key={cat} direction="row" alignItems="center" spacing={1}>
                <Typography variant="caption" sx={{ width: 110, flexShrink: 0 }} noWrap>{cat ? categories.get(cat) ?? cat : 'No category yet'}</Typography>
                <Box sx={{ flex: 1, height: 8, borderRadius: 4, bgcolor: 'action.hover', overflow: 'hidden' }}>
                  <Box sx={{ width: `${Math.max(4, (n / spend.total) * 100)}%`, height: '100%', bgcolor: 'secondary.main', borderRadius: 4 }} />
                </Box>
                <Typography variant="caption" sx={{ fontWeight: 700, width: 80, textAlign: 'right' }}>{baht(n)}</Typography>
              </Stack>
            ))}
          </Stack>
        )}
      </Paper>

      <Stack direction="row" spacing={1} alignItems="center">
        <Chip size="small" label="Goes out" color="primary" />
        <Chip size="small" label="Copy / design due" variant={showDue ? 'filled' : 'outlined'} onClick={() => setShowDue(!showDue)} aria-pressed={showDue}
          icon={<EditNoteRoundedIcon />} sx={{ fontWeight: 700 }} />
        <Typography variant="caption" color="text.secondary">{showDue ? 'Due days on the calendar' : 'Due days in the list below'}</Typography>
      </Stack>

      {undated.length > 0 && (
        <Paper variant="outlined" component="section" aria-label={`No day yet: ${undated.length}`} sx={{ p: 1.25, borderRadius: 2, borderStyle: 'dashed' }}>
          <Stack direction="row" alignItems="baseline" spacing={1}>
            <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>No day yet</Typography>
            <Typography variant="caption" color="text.secondary">{undated.length} · open one to give it the day it goes out</Typography>
          </Stack>
          <Stack spacing={0.5} sx={{ mt: 0.5 }}>
            {undated.map((it) => (
              <Stack key={it.id} direction="row" spacing={1} alignItems="center" role="button" tabIndex={0} aria-label={`${it.title}, ${it.statusLabel}`}
                onClick={() => onOpen(it.id)} onKeyDown={(k) => { if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); onOpen(it.id); } }}
                sx={{ cursor: 'pointer', py: 0.5, px: 0.5, borderRadius: 1, '&:hover': { bgcolor: 'action.hover' } }}>
                <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: STATUS_COLOR[it.status], flexShrink: 0 }} />
                <CoverThumb it={it} size={32} />
                <Typography variant="body2" sx={{ flex: 1, minWidth: 0, fontWeight: 700 }} noWrap>{it.title}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>{it.statusLabel}{it.copyDueOn ? ` · copy ${shortDay(it.copyDueOn)}` : ''}</Typography>
              </Stack>
            ))}
          </Stack>
        </Paper>
      )}

      <MonthCalendar month={month} onMonthChange={setMonth} items={entries} perDay={phone ? 2 : 3} dense={phone} todayLabel="Today"
        onItemClick={(c) => onOpen(c.id.slice(2))}
        onMore={(day) => document.getElementById(`content-day-${day}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
        emptyHint="Nothing goes out or falls due this month." />

      {days.length > 0 && (
        <Box>
          <Typography variant="overline" sx={{ fontWeight: 800, color: 'text.secondary' }}>Day by day</Typography>
          <Stack spacing={1}>
            {days.map(([day, list]) => (
              <Paper key={day} id={`content-day-${day}`} variant="outlined" sx={{ p: 1.25, borderRadius: 2, scrollMarginTop: 120, borderColor: day === today ? 'primary.main' : 'divider' }}>
                <Typography variant="subtitle2" sx={{ fontWeight: 800, color: day === today ? 'primary.main' : day < today ? 'text.secondary' : 'text.primary' }}>
                  {longDay(day)}{day === today ? ' · Today' : ''}
                </Typography>
                <Stack spacing={0.5} sx={{ mt: 0.5 }}>
                  {list.map((e) => (
                    <Stack key={e.id} direction="row" spacing={1} alignItems="center" role="button" tabIndex={0} onClick={() => onOpen(e.itemId)}
                      onKeyDown={(k) => { if (k.key === 'Enter') onOpen(e.itemId); }} sx={{ cursor: 'pointer', py: 0.25, borderRadius: 1, '&:hover': { bgcolor: 'action.hover' } }}>
                      <Box sx={{ color: e.kind === 'publish' ? STATUS_COLOR[e.status] : e.color === 'error' ? 'error.main' : 'text.secondary', display: 'flex' }}>{KIND_ICON[e.kind]}</Box>
                      {e.kind === 'publish' && byId.get(e.itemId) && <CoverThumb it={byId.get(e.itemId)!} size={32} />}
                      <Typography variant="body2" sx={{ flex: 1, minWidth: 0, fontWeight: e.kind === 'publish' ? 700 : 400 }} noWrap>{e.label}</Typography>
                      <Typography variant="caption" sx={{ color: e.color === 'error' ? 'error.main' : 'text.secondary', flexShrink: 0 }}>{e.sub}</Typography>
                    </Stack>
                  ))}
                </Stack>
              </Paper>
            ))}
          </Stack>
        </Box>
      )}
    </Stack>
  );
}

const DUTY_ICON: Record<string, ReactElement> = {
  write_copy: <EditNoteRoundedIcon />, design: <PaletteRoundedIcon />, send_for_approval: <SendRoundedIcon />,
  fix_changes: <ReplayRoundedIcon />, approve: <FactCheckRoundedIcon />, publish: <PublishRoundedIcon />,
  // an item they are tagged on (owner, 2026-12-31): the @ of a chat tag
  tagged: <AlternateEmailRoundedIcon />,
};

function DutyRow({ d, onOpen }: { d: Duty; onOpen: (id: string) => void }) {
  return (
    <Paper variant="outlined" role="button" tabIndex={0} onClick={() => onOpen(d.itemId)} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(d.itemId); }}
      sx={{ p: 1.25, borderRadius: 2, cursor: 'pointer', display: 'flex', gap: 1.25, alignItems: 'center', borderLeft: 4, borderLeftColor: d.overdue ? 'error.main' : d.today ? 'primary.main' : 'divider', '&:hover': { boxShadow: 2 } }}>
      <Box sx={{ color: d.overdue ? 'error.main' : 'primary.main', display: 'flex' }}>{DUTY_ICON[d.kind] ?? <ChecklistRoundedIcon />}</Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" sx={{ fontWeight: 800 }}>{d.label}</Typography>
        <Typography variant="body2" color="text.secondary" noWrap>{d.title}</Typography>
      </Box>
      <Stack alignItems="flex-end" spacing={0.25} sx={{ flexShrink: 0 }}>
        {d.due && <Typography variant="caption" sx={{ fontWeight: 700, color: d.overdue ? 'error.main' : 'text.primary' }}>{d.overdue ? `Late · ${shortDay(d.due)}` : d.today ? 'Today' : shortDay(d.due)}</Typography>}
        <Chip size="small" label={SHORT_STATUS[d.status]} sx={{ height: 18, fontSize: 10, bgcolor: STATUS_COLOR[d.status], color: '#fff', fontWeight: 700 }} />
      </Stack>
    </Paper>
  );
}

function Group({ title, tone: color, list, onOpen, empty }: { title: string; tone?: string; list: Duty[]; onOpen: (id: string) => void; empty?: string }) {
  if (!list.length && !empty) return null;
  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.75 }}>
        <Typography variant="overline" sx={{ fontWeight: 800, color: color ?? 'text.secondary', lineHeight: 1.6 }}>{title}</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>{list.length}</Typography>
      </Stack>
      <Stack spacing={1}>
        {list.map((d) => <DutyRow key={`${d.itemId}:${d.kind}`} d={d} onOpen={onOpen} />)}
        {!list.length && <Typography variant="body2" color="text.secondary">{empty}</Typography>}
      </Stack>
    </Box>
  );
}

function DutiesView({ meta, meId, tick, onOpen, who, setWho }: {
  meta: PlannerMeta; meId: string; tick: number; onOpen: (id: string) => void; who: string; setWho: (v: string) => void;
}) {
  const uid = who || meId;
  const [data, setData] = useState<DutiesResult | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    api.get<DutiesResult>('/marketing-content/duties', { params: { userId: uid } })
      .then((r) => { if (live) { setData(r.data); setErr(''); } })
      .catch((e) => { if (live) setErr(errMsg(e)); });
    return () => { live = false; };
  }, [uid, tick]);
  const people = [...meta.people.filter((p) => p.team), ...meta.people.filter((p) => !p.team)];
  const mine = uid === meId;
  const total = data ? data.overdue.length + data.dueToday.length : 0;

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
        <Box sx={{ flex: 1 }}>
          <Typography variant="h6" sx={{ fontWeight: 800 }}>{mine ? 'My duties' : 'Their duties'}{data ? ` · ${longDay(data.today)}` : ''}</Typography>
          {data && <Typography variant="body2" color="text.secondary">{total ? `${total} to do today${data.overdue.length ? `, ${data.overdue.length} of them late` : ''}` : 'Nothing due today.'}</Typography>}
        </Box>
        <TextField select size="small" label="Whose duties" value={uid} onChange={(e) => setWho(e.target.value === meId ? '' : e.target.value)} sx={{ minWidth: 240 }}
          SelectProps={{ renderValue: (v) => { const p = meta.people.find((x) => x.id === v); return p ? <StaffName name={p.name} userId={p.id} photoUrl={p.photoUrl} size={22} /> : 'Me'; } }}>
          {!people.some((p) => p.id === meId) && <MenuItem value={meId}>Me</MenuItem>}
          {people.map((p) => <MenuItem key={p.id} value={p.id}><StaffName name={p.name} userId={p.id} photoUrl={p.photoUrl} size={24} sub={p.id === meId ? 'Me' : p.team ? 'Marketing' : 'Manager'} /></MenuItem>)}
        </TextField>
      </Stack>
      {err && <LoadError what="the duties" error={err} />}
      {!data && !err && <CardSkeleton count={3} height={64} />}
      {data && (!data.overdue.length && !data.dueToday.length && !data.upcoming.length && !data.later.length ? (
        <EmptyState icon={<ChecklistRoundedIcon />} title="No open duties" message="Items where this person writes, designs, approves or is tagged show here, late first." />
      ) : (
        <>
          <Group title="Late" tone="error.main" list={data.overdue} onOpen={onOpen} />
          <Group title="Today" tone="primary.main" list={data.dueToday} onOpen={onOpen} empty={data.overdue.length ? undefined : 'Nothing due today.'} />
          <Group title="Next 7 days" list={data.upcoming} onOpen={onOpen} />
          <Group title="Later or no due day" list={data.later} onOpen={onOpen} />
        </>
      ))}
    </Stack>
  );
}

/** A figure on a person's card; pressing it opens what it counts. */
function Stat({ n, label, color, onClick }: { n: number; label: string; color?: string; onClick: () => void }) {
  return (
    <ButtonBase onClick={onClick} aria-label={`${label}: ${n}`} sx={{ flexDirection: 'column', minWidth: 0, flex: 1, borderRadius: 1, py: 0.25 }}>
      <Typography variant="h6" sx={{ fontWeight: 800, lineHeight: 1.1, color: n && color ? color : 'text.primary' }}>{n}</Typography>
      <Typography variant="caption" color="text.secondary" noWrap sx={{ lineHeight: 1.2, display: 'block', fontSize: 11, maxWidth: '100%' }}>{label}</Typography>
    </ButtonBase>
  );
}

function TeamView({ month, tick, onOpen, onDuties, onBoard }: {
  month: string; tick: number; onOpen: (id: string) => void; onDuties: (id: string) => void; onBoard: (personId: string, status: Status | '') => void;
}) {
  const [data, setData] = useState<TeamResult | null>(null);
  const [err, setErr] = useState('');
  const range = useMemo(() => monthRange(month), [month]);
  useEffect(() => {
    let live = true;
    api.get<TeamResult>('/marketing-content/team', { params: range })
      .then((r) => { if (live) { setData(r.data); setErr(''); } })
      .catch((e) => { if (live) setErr(errMsg(e)); });
    return () => { live = false; };
  }, [range, tick]);

  if (err) return <LoadError what="the team report" error={err} />;
  if (!data) return <CardSkeleton count={4} height={150} />;
  return (
    <Stack spacing={1.5}>
      <Typography variant="body2" color="text.secondary">
        Each person's duties today, and their work in {MONTH_LABEL(month)}: published, on time, decided. Late first.
      </Typography>
      {!data.lines.length && <EmptyState icon={<GroupsRoundedIcon />} title="Nobody on the team yet" message="People with the Marketing role or in the Marketing department show here, and anyone on an item." />}
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(3, minmax(0, 1fr))' } }}>
        {data.lines.map((l) => (
          <Paper key={l.person.id} variant="outlined" sx={{ p: 1.5, borderRadius: 2, borderColor: l.overdue ? 'error.light' : 'divider' }}>
            <Stack direction="row" alignItems="center" spacing={1}>
              <Box sx={{ flex: 1, minWidth: 0 }}><StaffName name={l.person.name} userId={l.person.id} photoUrl={l.person.photoUrl} size={36} bold sub={l.team ? 'Marketing' : 'On items'} /></Box>
              <Button size="small" onClick={() => onDuties(l.person.id)} sx={{ textTransform: 'none', fontWeight: 700 }}>Duties</Button>
            </Stack>
            <Stack direction="row" spacing={0.5} sx={{ mt: 1.25, py: 1, borderRadius: 1.5, bgcolor: 'action.hover' }}>
              <Stat n={l.today} label="Today" color="primary.main" onClick={() => onDuties(l.person.id)} />
              <Stat n={l.overdue} label="Late" color="error.main" onClick={() => onDuties(l.person.id)} />
              <Stat n={l.open} label="Open" onClick={() => onBoard(l.person.id, '')} />
              <Stat n={l.published} label="Published" color="success.main" onClick={() => onBoard(l.person.id, 'published')} />
              <Stat n={l.onTime} label="On time" color="success.main" onClick={() => onBoard(l.person.id, 'published')} />
              {l.decided > 0 && <Stat n={l.decided} label="Decided" onClick={() => onBoard(l.person.id, '')} />}
            </Stack>
            <Stack spacing={0.5} sx={{ mt: 1 }}>
              {l.duties.slice(0, 4).map((d) => (
                <Stack key={`${d.itemId}:${d.kind}`} direction="row" spacing={1} alignItems="center" role="button" tabIndex={0} onClick={() => onOpen(d.itemId)}
                  onKeyDown={(e) => { if (e.key === 'Enter') onOpen(d.itemId); }} sx={{ cursor: 'pointer', borderRadius: 1, '&:hover': { bgcolor: 'action.hover' } }}>
                  <Box sx={{ color: d.overdue ? 'error.main' : 'text.secondary', display: 'flex', '& svg': { fontSize: 16 } }}>{DUTY_ICON[d.kind]}</Box>
                  <Typography variant="body2" noWrap sx={{ flex: 1, minWidth: 0 }}><b>{d.label}</b> · {d.title}</Typography>
                  {d.due && <Typography variant="caption" sx={{ flexShrink: 0, color: d.overdue ? 'error.main' : 'text.secondary', fontWeight: d.overdue || d.today ? 700 : 400 }}>{d.today ? 'Today' : shortDay(d.due)}</Typography>}
                </Stack>
              ))}
              {l.duties.length > 4 && <Typography variant="caption" color="text.secondary">+{l.duties.length - 4} more</Typography>}
              {!l.duties.length && <Typography variant="caption" color="text.secondary">No open duties</Typography>}
            </Stack>
          </Paper>
        ))}
      </Box>
    </Stack>
  );
}

const repeatText = (p: Plan) => p.repeat === 'weekly'
  ? `Every ${[...p.weekdays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => WEEKDAYS[d]).join(', ')} at ${p.time}`
  : `Every month on day ${p.monthDay} at ${p.time}`;

function PlansView({ meta, meId, tick, onChanged, categories }: { meta: PlannerMeta; meId: string; tick: number; onChanged: () => void; categories: Map<string, string> }) {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [err, setErr] = useState('');
  const [edit, setEdit] = useState<Plan | 'new' | null>(null);
  const [mine, setMine] = useState(0);
  const load = useCallback(() => {
    api.get<{ plans: Plan[] }>('/marketing-content/plans').then((r) => { setPlans(r.data.plans); setErr(''); }).catch((e) => setErr(errMsg(e)));
  }, []);
  useEffect(() => { load(); }, [load, tick, mine]);

  return (
    <Stack spacing={1.5}>
      <Stack direction="row" alignItems="center" spacing={1}>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>The same kind of post every week or month: its items come onto the board by themselves, three weeks ahead.</Typography>
        <Button variant="outlined" startIcon={<AddRoundedIcon />} onClick={() => setEdit('new')} sx={{ textTransform: 'none', fontWeight: 700, flexShrink: 0 }}>New plan</Button>
      </Stack>
      {err && <LoadError what="the repeat plans" error={err} onRetry={load} />}
      {!plans && !err && <CardSkeleton count={2} height={110} />}
      {plans && !plans.length && <EmptyState icon={<RepeatRoundedIcon />} title="No repeat plans yet" message="e.g. a project spotlight every Monday and Thursday at 10:00, copy due 3 days before." onCreate={() => setEdit('new')} createLabel="New plan" />}
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))' } }}>
        {plans?.map((p) => (
          <Paper key={p.id} variant="outlined" role="button" tabIndex={0} onClick={() => setEdit(p)} onKeyDown={(e) => { if (e.key === 'Enter') setEdit(p); }}
            sx={{ p: 1.5, borderRadius: 2, cursor: 'pointer', opacity: p.active ? 1 : 0.65, '&:hover': { boxShadow: 2 } }}>
            <Stack direction="row" spacing={1} alignItems="center">
              <RepeatRoundedIcon color={p.active ? 'primary' : 'disabled'} />
              <Typography variant="subtitle2" sx={{ fontWeight: 800, flex: 1, minWidth: 0 }} noWrap>{p.title}</Typography>
              <Chip size="small" label={p.active ? 'On' : 'Paused'} color={p.active ? 'success' : 'default'} sx={{ fontWeight: 700 }} />
            </Stack>
            <Typography variant="body2" sx={{ mt: 0.5, fontWeight: 600 }}>{repeatText(p)}</Typography>
            <Typography variant="caption" color="text.secondary" display="block">
              {categories.get(p.category) ?? p.category} · copy {p.copyLeadDays} days before · design {p.designLeadDays} days before{p.budget != null ? ` · ${baht(p.budget)} each` : ''}
            </Typography>
            {p.active && p.next.length > 0 && <Typography variant="caption" display="block" sx={{ mt: 0.5 }}>Next: {p.next.map(shortDay).join(', ')}</Typography>}
            <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 1 }}>
              <Face p={p.owner} title="Writes the copy" />
              <Face p={p.designer} title="Makes the design" />
              <Face p={p.approver} title="Approves it" />
              <Box sx={{ flex: 1 }} />
              <Typography variant="caption" color="text.secondary">{p.items} made so far</Typography>
            </Stack>
          </Paper>
        ))}
      </Box>
      {edit && <ContentPlanDialog plan={edit === 'new' ? null : edit} meta={meta} meId={meId} onClose={() => setEdit(null)}
        onSaved={() => { setEdit(null); setMine((n) => n + 1); onChanged(); }} />}
    </Stack>
  );
}

/**
 * Marketing · Content Planner (owner, 2026-12-30): the copy and design of every post, banner and video,
 * planned on a board and a calendar, each with its owner, designer, approver, due days, visual guideline,
 * Canva link, photos, budget and chat; reminders and repeat plans; each person's duties and the team's.
 */
export default function ContentPlannerPage() {
  const { user } = useAuth();
  const meId = user?.id ?? '';
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('md'));
  const hasBar = useHasPageBar();

  const [view, setViewRaw] = usePageState<View>('content.view', 'board', { url: 'view' });
  const shownView: View = isView(view) ? view : 'board';
  const barTabs = useTabInView(shownView);
  const [q, setQ] = usePageState('content.q', '', { url: 'q' });
  const [category, setCategory] = usePageState('content.category', '');
  const [channel, setChannel] = usePageState('content.channel', '');
  const [personId, setPersonId] = usePageState('content.person', '');
  const [status, setStatus] = usePageState('content.status', '');
  const [month, setMonth] = usePageState('content.month', () => todayBkk().slice(0, 7), { url: 'month' });
  const [who, setWho] = usePageState('content.dutiesOf', '');
  // the item open is a step: Back closes it, and Back from a page opened out of it finds it open
  const [open, setOpen, setOpenHere] = usePageState<{ id: string | null } | null>('content.open', null, { step: true });
  // a reminder or a chat message links here with ?item=<id>: open that item where it is
  const [params, setParams] = useSearchParams();
  const itemParam = params.get('item');
  useEffect(() => { if (itemParam) setOpenHere({ id: itemParam }); }, [itemParam, setOpenHere]);
  const closeItem = () => {
    setOpen(null);
    if (itemParam) { const next = new URLSearchParams(params); next.delete('item'); setParams(next, { replace: true }); }
  };

  const [meta, setMeta] = useState<PlannerMeta | null>(null);
  const [list, setList] = useState<ListResult | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);
  const range = useMemo(() => monthRange(month), [month]);

  const loadMeta = useCallback(() => {
    api.get<PlannerMeta>('/marketing-content/meta').then((r) => setMeta(r.data)).catch((e) => setErr(errMsg(e)));
  }, []);
  const loadItems = useCallback(async () => {
    setLoading(true);
    try { const r = await api.get<ListResult>('/marketing-content/items', { params: range }); setList(r.data); setErr(''); }
    catch (e) { setErr(errMsg(e)); } finally { setLoading(false); }
  }, [range]);
  useEffect(() => { loadMeta(); }, [loadMeta]);
  useEffect(() => { void loadItems(); }, [loadItems]);
  const reload = useCallback(() => { void loadItems(); setTick((t) => t + 1); }, [loadItems]);
  useRealtime('marketing_content', reload);

  /** One item as it is now, in the list, without telling anything else (a card moved before the server answers). */
  const replace = (it: ContentItem) => setList((l) => (l ? { ...l, items: l.items.map((x) => (x.id === it.id ? it : x)) } : l));
  const changed = (it: ContentItem) => {
    setList((l) => (l ? { ...l, items: l.items.some((x) => x.id === it.id) ? l.items.map((x) => (x.id === it.id ? it : x)) : [...l.items, it] } : l));
    setTick((t) => t + 1);
    // a new item, just saved, is from now on that item: Back and a reload open it again, filled in
    if (open && open.id === null) setOpenHere({ id: it.id });
  };

  const channels = useMemo(() => new Map((meta?.channels ?? []).map((c) => [c.code, c.name])), [meta]);
  const categories = useMemo(() => new Map((meta?.categories ?? []).map((c) => [c.code, c.name])), [meta]);
  const items = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (list?.items ?? []).filter((it) => {
      if (needle && !`${it.title} ${it.project ?? ''} ${it.copyText}`.toLowerCase().includes(needle)) return false;
      if (category && it.category !== category) return false;
      if (channel && !it.channels.includes(channel)) return false;
      if (personId && ![it.owner?.id, it.designer?.id, it.approver?.id].includes(personId)) return false;
      if (status ? it.status !== status : it.status === 'cancelled') return false;
      return true;
    });
  }, [list, q, category, channel, personId, status]);

  const today = todayBkk();
  const counts = useMemo(() => {
    const all = (list?.items ?? []).filter((i) => i.status !== 'cancelled');
    const weekEnd = new Date(Date.parse(`${today}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
    return {
      late: all.filter(anyLate).length,
      waiting: all.filter((i) => i.status === 'waiting_approval').length,
      week: all.filter((i) => i.status !== 'published' && i.publishDay && i.publishDay >= today && i.publishDay <= weekEnd).length,
    };
  }, [list, today]);

  const filtersOn = countActive(category, channel, personId, status);
  const clearFilters = () => { setCategory(''); setChannel(''); setPersonId(''); setStatus(''); };
  const withFilters = shownView === 'board' || shownView === 'calendar';
  const setView = (v: View) => setViewRaw(v);

  const filterControls = meta && (
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: { md: 1.5 } }}>
      {!hasBar && <SearchField value={q} onChange={setQ} placeholder="Search titles, projects, copy" width={280} />}
      <TextField select size="small" label="Category" value={category} onChange={(e) => setCategory(e.target.value)} sx={{ minWidth: 170 }}>
        <MenuItem value="">All categories</MenuItem>
        {meta.categories.map((c) => <MenuItem key={c.code} value={c.code}>{c.name}</MenuItem>)}
      </TextField>
      <TextField select size="small" label="Channel" value={channel} onChange={(e) => setChannel(e.target.value)} sx={{ minWidth: 150 }}>
        <MenuItem value="">All channels</MenuItem>
        {meta.channels.map((c) => <MenuItem key={c.code} value={c.code}>{c.name}</MenuItem>)}
      </TextField>
      <TextField select size="small" label="Person" value={personId} onChange={(e) => setPersonId(e.target.value)} sx={{ minWidth: 200 }}
        SelectProps={{ displayEmpty: true, renderValue: (v) => { const p = meta.people.find((x) => x.id === v); return p ? <StaffName name={p.name} userId={p.id} photoUrl={p.photoUrl} size={20} /> : 'Everyone'; } }}
        InputLabelProps={{ shrink: true }}>
        <MenuItem value="">Everyone</MenuItem>
        {meta.people.map((p) => <MenuItem key={p.id} value={p.id}><StaffName name={p.name} userId={p.id} photoUrl={p.photoUrl} size={22} /></MenuItem>)}
      </TextField>
      <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 160 }}>
        <MenuItem value="">All but cancelled</MenuItem>
        {meta.statuses.map((s) => <MenuItem key={s.code} value={s.code}>{s.name}</MenuItem>)}
      </TextField>
      {filtersOn > 0 && <Button onClick={clearFilters} sx={{ textTransform: 'none', alignSelf: { md: 'center' } }}>Clear</Button>}
    </Stack>
  );

  const tabs = (
    <Tabs value={shownView} onChange={(_, v: View) => setView(v)} variant="scrollable" scrollButtons="auto" allowScrollButtonsMobile aria-label="Planner views"
      sx={{ flex: 1, minWidth: 0, '& .MuiTab-root': { textTransform: 'none', fontWeight: 700, minHeight: 44 } }}>
      {VIEWS.map((v) => <Tab key={v.key} value={v.key} label={v.label} icon={v.icon} iconPosition="start" id={`content-tab-${v.key}`} aria-controls="content-view" />)}
    </Tabs>
  );

  const forbidden = /403|only|forbidden/i.test(err) && !meta;
  let body: ReactNode;
  if (!meta || (!list && (shownView === 'board' || shownView === 'calendar'))) {
    body = err ? <LoadError what="the content planner" error={forbidden ? 'This page is for the marketing team and managers.' : err} onRetry={() => { setErr(''); loadMeta(); void loadItems(); }} /> : <CardSkeleton count={4} height={140} />;
  } else if (shownView === 'board') {
    body = !list!.items.length
      ? <EmptyState icon={<ViewKanbanRoundedIcon />} title="No content planned yet" message="Make the first item: a post, a banner, a video or a blog. Give it a day, a writer, a designer and an approver." onCreate={() => setOpen({ id: null })} createLabel="New item" />
      : <BoardView items={items} statuses={status ? [status as Status] : BOARD} channels={channels} onOpen={(id) => setOpen({ id })} phone={phone}
        onLocal={replace} onSaved={changed} />;
  } else if (shownView === 'calendar') {
    body = <CalendarView items={items} month={month} setMonth={setMonth} onOpen={(id) => setOpen({ id })} phone={phone} categories={categories} />;
  } else if (shownView === 'duties') {
    body = <DutiesView meta={meta} meId={meId} tick={tick} onOpen={(id) => setOpen({ id })} who={who} setWho={setWho} />;
  } else if (shownView === 'team') {
    body = <TeamView month={month} tick={tick} onOpen={(id) => setOpen({ id })} onDuties={(id) => { setWho(id === meId ? '' : id); setView('duties'); }}
      onBoard={(id, s) => { setPersonId(id); setStatus(s); setView('board'); }} />;
  } else {
    body = <PlansView meta={meta} meId={meId} tick={tick} onChanged={reload} categories={categories} />;
  }

  return (
    <Box sx={{ pb: 4 }}>
      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mb: 1.5 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant={phone ? 'h6' : 'h5'} sx={{ fontWeight: 800, lineHeight: 1.2 }}>Content Planner</Typography>
          <Typography variant="body2" color="text.secondary">Copy, design, approval and publishing, on time.</Typography>
        </Box>
        <Button variant="contained" startIcon={<AddRoundedIcon />} onClick={() => setOpen({ id: null })} disabled={!meta}
          sx={{ textTransform: 'none', fontWeight: 700, flexShrink: 0, borderRadius: 999 }}>New item</Button>
      </Stack>

      {list && (shownView === 'board' || shownView === 'calendar') && (
        <Stack direction="row" spacing={1} sx={{ mb: 1.5, ...SWIPE }}>
          <Chip label={`${counts.late} late`} color={counts.late ? 'error' : 'default'} variant={counts.late ? 'filled' : 'outlined'} sx={{ fontWeight: 700, flexShrink: 0 }} />
          <Chip label={`${counts.waiting} waiting approval`} color={counts.waiting ? 'warning' : 'default'} variant={counts.waiting ? 'filled' : 'outlined'} sx={{ fontWeight: 700, flexShrink: 0 }}
            onClick={counts.waiting ? () => { setStatus(status === 'waiting_approval' ? '' : 'waiting_approval'); } : undefined} />
          <Chip label={`${counts.week} going out in 7 days`} variant="outlined" sx={{ fontWeight: 700, flexShrink: 0 }} />
        </Stack>
      )}

      {hasBar ? (
        <>
          {withFilters && (
            <InPageBar search>
              <Box sx={{ flex: 1, minWidth: 0 }}><SearchField value={q} onChange={setQ} placeholder="Search content…" width="100%" /></Box>
            </InPageBar>
          )}
          {withFilters && meta && <ResponsiveFilters activeCount={filtersOn} onClear={clearFilters} summary={shownView === 'calendar' ? MONTH_LABEL(month) : undefined}>{filterControls}</ResponsiveFilters>}
          <InPageBar below>
            <Box ref={barTabs} sx={{ position: 'relative' }}>
              {tabs}
              {loading && list && <LinearProgress sx={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 2 }} aria-label="Loading" />}
            </Box>
          </InPageBar>
        </>
      ) : (
        <>
          <Box sx={{ borderBottom: 1, borderColor: 'divider', mb: 2, position: 'sticky', top: 0, zIndex: 2, bgcolor: 'background.default', display: 'flex', alignItems: 'center' }}>
            {tabs}
            {loading && list && <LinearProgress sx={{ position: 'absolute', left: 0, right: 0, bottom: -1, height: 2 }} aria-label="Loading" />}
          </Box>
          {withFilters && meta && <ResponsiveFilters activeCount={filtersOn} onClear={clearFilters}>{filterControls}</ResponsiveFilters>}
        </>
      )}

      {list?.more && <Alert severity="info" sx={{ mb: 1.5 }}>Showing the first 1,500 items. Narrow the month or the filters.</Alert>}
      <Box id="content-view" role="tabpanel" aria-labelledby={`content-tab-${shownView}`}>{body}</Box>

      {open && meta && (
        <ContentItemDialog key={open.id ?? 'new'} id={open.id} meta={meta} meId={meId} onClose={closeItem} onChanged={changed} />
      )}
    </Box>
  );
}
