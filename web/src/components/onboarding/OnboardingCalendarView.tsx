import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Avatar, Box, Button, ButtonBase, Chip, Dialog, DialogContent, DialogTitle, IconButton, LinearProgress, Paper, Stack,
  ToggleButton, ToggleButtonGroup, Tooltip, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import ChevronLeftRoundedIcon from '@mui/icons-material/ChevronLeftRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { api, errMsg } from '../../api/client';
import { usePageState } from '../../hooks/usePageState';
import { staffPhotoFor, useStaffPhotos } from '../../hooks/useStaffPhotos';
import { businessMonth, businessToday } from '../../utils/today';
import { statusLabel } from '../../utils/status';
import MonthCalendar, { type CalendarItem } from '../MonthCalendar';
import { shiftMonth } from '../monthGrid';
import EmptyState from '../EmptyState';
import LoadError from '../LoadError';
import { initialsOf } from '../PersonChip';
import StaffName from '../StaffName';
import {
  LEGEND, agendaDays, dayText, entryChipLabel, entryColor, entrySummary, lateEntries, mondayOf, shiftDay, shownEntries,
  weekDays, type OnbCalData, type OnbCalEntry, type OnbCalOnboarding,
} from './onboardingViews';

type CalList = 'late' | 'no_follow_up';

/**
 * The Onboarding page's Calendar view (owner, 2026-12-31: "option to see as Callander view … So we
 * can easely see the information"). Every onboarding the page's filters let through, on its next
 * follow-up, its start, the day each phase was finished and its completion; a late follow-up is red
 * (api/src/agency-onboarding/onboarding-calendar.rules.ts). A press opens that onboarding.
 *
 * The month is the shared MonthCalendar (the Content Planner's and the pipelines' too); a week is
 * seven columns with every entry written out; on a phone seven columns hold no readable word, so the
 * month is a list, day by day (as the Online Pipeline's calendar does). The month, the week, the
 * mode, the legend and the boxes opened are this page's state: Back from an onboarding opened here
 * comes back to them.
 */
export default function OnboardingCalendarView({ params, onOpen }: {
  /** The page's filters that are set (`filterParams`). */
  params: Record<string, string>;
  onOpen: (agencyId: string) => void;
}) {
  const phone = useMediaQuery(useTheme().breakpoints.down('md'));
  const [mode, setMode] = usePageState<'month' | 'week'>('onboarding.cal.mode', 'month');
  const [month, setMonth] = usePageState('onboarding.cal.month', () => businessMonth());
  const [week, setWeek] = usePageState('onboarding.cal.week', () => mondayOf(businessToday()));
  const [hidden, setHidden] = usePageState<string[]>('onboarding.cal.hidden', []);
  // the boxes: a day's whole list, and the late / no-follow-up lists. Each is a step of the history.
  const [day, setDay] = usePageState<string | null>('onboarding.cal.day', null, { step: true });
  const [list, setList] = usePageState<CalList | null>('onboarding.cal.list', null, { step: true });

  const [data, setData] = useState<OnbCalData | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const photos = useStaffPhotos();
  const asked = useRef(0);
  const query = JSON.stringify(params);
  const load = useCallback(() => {
    const n = ++asked.current;
    setBusy(true);
    api.get<OnbCalData>('/agency-onboarding/calendar', { params: JSON.parse(query) })
      .then((r) => { if (n === asked.current) { setData(r.data); setError(''); } })
      .catch((e) => { if (n === asked.current) setError(errMsg(e)); })
      .finally(() => { if (n === asked.current) setBusy(false); });
  }, [query]);
  // a short wait, so typing in the page's search sends one request rather than one per letter
  useEffect(() => { const t = setTimeout(load, 300); return () => clearTimeout(t); }, [load]);

  const today = data?.today ?? businessToday();
  const entries = useMemo(() => shownEntries(data?.entries ?? [], hidden), [data, hidden]);
  const byId = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries]);
  const late = useMemo(() => lateEntries(data?.entries ?? []), [data]);
  const noFollowUp = data?.noFollowUp ?? [];
  const toggle = (k: string) => setHidden((h) => (h.includes(k) ? h.filter((x) => x !== k) : [...h, k]));

  const face = (e: OnbCalEntry) => (e.employeeName ? (
    <Avatar src={staffPhotoFor(photos, { employeeId: e.employeeId, name: e.employeeName })} alt="">{initialsOf(e.employeeName)}</Avatar>
  ) : undefined);
  const cells: CalendarItem[] = useMemo(() => entries.map((e) => ({
    id: e.id, date: e.day, label: entryChipLabel(e), sub: entrySummary(e), color: entryColor(e), avatar: face(e),
    ariaLabel: `${e.agencyName}, ${entrySummary(e)}. Open the onboarding`,
  })), [entries, photos]); // eslint-disable-line react-hooks/exhaustive-deps

  const dayEntries = day ? entries.filter((e) => e.day === day) : [];
  const listDays = agendaDays(entries, month);
  const nothing = hidden.length >= LEGEND.length ? 'Switch on a kind in the legend above.' : 'Nothing falls in this month for these onboardings.';

  return (
    <Box>
      <Stack direction="row" alignItems="center" flexWrap="wrap" gap={0.75} sx={{ mb: 1.5 }}>
        {LEGEND.map((l) => {
          const on = !hidden.includes(l.key);
          return (
            <Chip key={l.key} size="small" clickable onClick={() => toggle(l.key)} aria-pressed={on}
              color={on && l.color !== 'default' ? l.color : undefined} variant={on && l.color !== 'default' ? 'filled' : 'outlined'}
              label={l.label} sx={on && l.color === 'default' ? { fontWeight: 700 } : { opacity: on ? 1 : 0.6 }} />
          );
        })}
        <Box sx={{ flex: 1 }} />
        {!!late.length && (
          <Chip size="small" color="error" variant="outlined" clickable onClick={() => setList('late')}
            label={`${late.length} late follow-up${late.length === 1 ? '' : 's'}`} />
        )}
        <Chip size="small" variant="outlined" clickable onClick={() => setList('no_follow_up')} disabled={!data}
          label={`No follow-up date · ${noFollowUp.length}`} />
        {data && (
          <Typography variant="caption" color="text.secondary">
            {data.onboardings} onboarding{data.onboardings === 1 ? '' : 's'} with these filters
          </Typography>
        )}
      </Stack>

      {error && <LoadError what="the onboarding calendar" error={error} onRetry={load} />}
      <Box sx={{ height: 4, mb: 0.5 }}>{busy && <LinearProgress aria-label="Loading the calendar" />}</Box>

      {phone ? (
        <Box>
          <Stack direction="row" alignItems="center" gap={0.5} sx={{ mb: 1 }}>
            <IconButton onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month" sx={{ width: 48, height: 48 }}><ChevronLeftRoundedIcon /></IconButton>
            <Typography variant="subtitle1" component="h2" fontWeight={800} sx={{ minWidth: 150, textAlign: 'center' }} aria-live="polite">
              {dayText(`${month}-01`, { month: 'long', year: 'numeric' })}
            </Typography>
            <IconButton onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month" sx={{ width: 48, height: 48 }}><ChevronRightRoundedIcon /></IconButton>
            <Button size="small" variant="outlined" onClick={() => setMonth(today.slice(0, 7))} disabled={month === today.slice(0, 7)} sx={{ ml: 'auto' }}>Today</Button>
          </Stack>
          {data && !listDays.length && <Paper variant="outlined"><EmptyState title="Nothing this month" message={nothing} /></Paper>}
          <Stack gap={2}>
            {listDays.map(({ day: d, entries: es }) => (
              <Box key={d}>
                <Typography fontWeight={800} color={d === today ? 'primary' : undefined} sx={{ mb: 0.5 }}>
                  {dayText(d, { weekday: 'long', day: 'numeric', month: 'short' })}{d === today ? ', today' : ''}
                </Typography>
                <Paper variant="outlined">{es.map((e) => <EntryRow key={e.id} entry={e} onOpen={onOpen} />)}</Paper>
              </Box>
            ))}
          </Stack>
        </Box>
      ) : (
        <>
          <ToggleButtonGroup size="small" exclusive color="primary" value={mode} onChange={(_, v) => v && setMode(v)} translate="no" sx={{ mb: 1 }}
            aria-label="Month or week">
            <ToggleButton value="month" sx={{ textTransform: 'none', px: 1.5 }}>Month</ToggleButton>
            <ToggleButton value="week" sx={{ textTransform: 'none', px: 1.5 }}>Week</ToggleButton>
          </ToggleButtonGroup>
          {mode === 'week' ? (
            <WeekView week={week} onWeek={setWeek} today={today} entries={entries} onOpen={onOpen} />
          ) : (
            <MonthCalendar
              month={month} onMonthChange={setMonth} items={cells} perDay={3} todayLabel="Today"
              onItemClick={(c) => { const e = byId.get(c.id); if (e) onOpen(e.agencyId); }}
              onMore={setDay}
              emptyHint={data ? nothing : ' '}
            />
          )}
        </>
      )}

      {day && (
        <Dialog open onClose={() => setDay(null)} fullWidth maxWidth="sm">
          <DialogTitle sx={{ pr: 6 }}>
            {dayText(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
            <IconButton aria-label="Close" onClick={() => setDay(null)} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
          </DialogTitle>
          <DialogContent sx={{ px: 1 }}>
            {dayEntries.map((e) => <EntryRow key={e.id} entry={e} onOpen={onOpen} />)}
          </DialogContent>
        </Dialog>
      )}

      {list && (
        <Dialog open onClose={() => setList(null)} fullWidth maxWidth="sm">
          <DialogTitle sx={{ pr: 6 }}>
            {list === 'late' ? `Late follow-ups (${late.length})` : `No follow-up date (${noFollowUp.length})`}
            <IconButton aria-label="Close" onClick={() => setList(null)} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
          </DialogTitle>
          <DialogContent sx={{ px: 1 }}>
            {list === 'late'
              ? (late.length ? late.map((e) => <EntryRow key={e.id} entry={e} onOpen={onOpen} withDay />) : <EmptyState title="No late follow-ups" message="Every follow-up set is on time or made." />)
              : (noFollowUp.length
                ? (
                  <>
                    <Typography variant="body2" color="text.secondary" sx={{ px: 1.5, pb: 1 }}>
                      These onboardings owe no follow-up: none was set in their activities, or the one set was made.
                    </Typography>
                    {noFollowUp.map((o) => <OnboardingRow key={o.agencyId} onboarding={o} onOpen={onOpen} />)}
                  </>
                )
                : <EmptyState title="Every onboarding has a follow-up date" message="Each one has a Next Follow-up still to come." />)}
          </DialogContent>
        </Dialog>
      )}
    </Box>
  );
}

/** A week: seven columns, Monday first, every entry written out. */
function WeekView({ week, onWeek, today, entries, onOpen }: {
  week: string; onWeek: (monday: string) => void; today: string; entries: OnbCalEntry[]; onOpen: (agencyId: string) => void;
}) {
  const days = weekDays(week);
  const thisWeek = mondayOf(today);
  const count = entries.filter((e) => e.day >= days[0] && e.day <= days[6]).length;
  return (
    <Paper variant="outlined" sx={{ p: 1.5 }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        <Tooltip title="Previous week">
          <IconButton size="small" aria-label="Previous week" onClick={() => onWeek(shiftDay(week, -7))}><ChevronLeftRoundedIcon /></IconButton>
        </Tooltip>
        <Typography variant="subtitle2" fontWeight={700} sx={{ minWidth: 190, textAlign: 'center' }} aria-live="polite">
          {dayText(days[0], { day: 'numeric', month: 'short' })} – {dayText(days[6], { day: 'numeric', month: 'short', year: 'numeric' })}
        </Typography>
        <Tooltip title="Next week">
          <IconButton size="small" aria-label="Next week" onClick={() => onWeek(shiftDay(week, 7))}><ChevronRightRoundedIcon /></IconButton>
        </Tooltip>
        <Button size="small" variant="outlined" onClick={() => onWeek(thisWeek)} disabled={week === thisWeek}>Today</Button>
        <Box sx={{ flexGrow: 1 }} />
        <Typography variant="caption" color="text.secondary">{count} in this week</Typography>
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 0.75 }}>
        {days.map((d) => {
          const list = entries.filter((e) => e.day === d);
          const isToday = d === today;
          return (
            <Box key={d} sx={{
              minHeight: 260, p: 0.75, borderRadius: 1, border: '1px solid',
              borderColor: isToday ? 'primary.main' : 'divider', bgcolor: isToday ? 'action.hover' : 'background.paper', minWidth: 0,
            }}>
              <Typography variant="caption" fontWeight={700} color={isToday ? 'primary.main' : 'text.secondary'} display="block" sx={{ mb: 0.5 }}>
                {dayText(d)}
              </Typography>
              <Stack spacing={0.5}>
                {list.map((e) => <WeekEntry key={e.id} entry={e} onOpen={onOpen} />)}
              </Stack>
            </Box>
          );
        })}
      </Box>
    </Paper>
  );
}

const PALETTE_OF: Record<string, string> = { warning: 'warning.main', error: 'error.main', primary: 'primary.main', success: 'success.main', default: 'text.disabled' };

/** One entry in a week's day: a coloured edge for its kind, the agency, what it is, the seller's face. */
function WeekEntry({ entry: e, onOpen }: { entry: OnbCalEntry; onOpen: (agencyId: string) => void }) {
  return (
    <ButtonBase onClick={() => onOpen(e.agencyId)} aria-label={`${e.agencyName}, ${entrySummary(e)}. Open the onboarding`}
      sx={{
        display: 'block', width: '100%', textAlign: 'left', p: 0.75, borderRadius: 1, border: '1px solid', borderColor: 'divider',
        borderLeft: '4px solid', borderLeftColor: PALETTE_OF[entryColor(e)],
        bgcolor: (t) => (e.late ? alpha(t.palette.error.main, 0.06) : t.palette.background.paper),
        '&:hover': { borderColor: 'primary.main', borderLeftColor: PALETTE_OF[entryColor(e)] },
      }}>
      <Typography fontSize={12} fontWeight={700} sx={{ overflowWrap: 'anywhere', lineHeight: 1.3 }}>{e.agencyName}</Typography>
      <Typography fontSize={11} fontWeight={e.late ? 800 : 600} color={e.late ? 'error.main' : 'text.secondary'}>
        {e.late ? 'Late follow-up' : e.label}{e.kind === 'follow_up' && e.activityType ? ` · ${e.activityType}` : ''}
      </Typography>
      {e.employeeName && <Box sx={{ mt: 0.25, minWidth: 0 }}><StaffName name={e.employeeName} employeeId={e.employeeId} size={18} variant="caption" /></Box>}
    </ButtonBase>
  );
}

/** One entry in a list: its kind, the agency, what it is, the seller. A press opens the onboarding. */
function EntryRow({ entry: e, onOpen, withDay }: { entry: OnbCalEntry; onOpen: (agencyId: string) => void; withDay?: boolean }) {
  const color = entryColor(e);
  return (
    <ButtonBase onClick={() => onOpen(e.agencyId)} aria-label={`${e.agencyName}, ${entrySummary(e)}. Open the onboarding`}
      sx={{ width: '100%', justifyContent: 'flex-start', textAlign: 'left', gap: 1.25, px: 1.5, py: 1, '&:hover': { bgcolor: 'action.hover' } }}>
      <Chip size="small" color={color !== 'default' ? color : undefined} variant={color !== 'default' ? 'filled' : 'outlined'}
        label={e.late ? 'Late' : e.kind === 'phase_done' ? `Phase ${e.donePhase}` : e.label} sx={{ flexShrink: 0, minWidth: 84 }} />
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography noWrap fontWeight={700}>{e.agencyName}</Typography>
        <Typography variant="body2" color={e.late ? 'error' : 'text.secondary'} noWrap>
          {[withDay ? dayText(e.day) : null, entrySummary(e).split(' · ')[0], e.agencyCode].filter(Boolean).join(' · ')}
        </Typography>
      </Box>
      {e.employeeName && <Box sx={{ flexShrink: 0 }}><StaffName name={e.employeeName} employeeId={e.employeeId} size={24} dense /></Box>}
    </ButtonBase>
  );
}

/** An onboarding with no follow-up owed: where it stands and whose it is. */
function OnboardingRow({ onboarding: o, onOpen }: { onboarding: OnbCalOnboarding; onOpen: (agencyId: string) => void }) {
  return (
    <ButtonBase onClick={() => onOpen(o.agencyId)} aria-label={`${o.agencyName}. Open the onboarding`}
      sx={{ width: '100%', justifyContent: 'flex-start', textAlign: 'left', gap: 1.25, px: 1.5, py: 1, '&:hover': { bgcolor: 'action.hover' } }}>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography noWrap fontWeight={700}>{o.agencyName}</Typography>
        <Typography variant="body2" color="text.secondary" noWrap>
          {[o.agencyCode, statusLabel(o.status), o.status === 'completed' ? null : `Phase ${o.phase}`].filter(Boolean).join(' · ')}
        </Typography>
      </Box>
      {o.employeeName && <Box sx={{ flexShrink: 0 }}><StaffName name={o.employeeName} employeeId={o.employeeId} size={24} dense /></Box>}
    </ButtonBase>
  );
}
