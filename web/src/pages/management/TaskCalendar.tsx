import { useMemo } from 'react';
import { usePageState } from '../../hooks/usePageState';
import {
  Box, Button, ButtonBase, Dialog, DialogContent, DialogTitle, IconButton, Paper, Stack, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { useNavigate } from 'react-router-dom';
import { buildMonthGrid, shiftMonth } from '../../components/monthGrid';
import { LATE, dayText, delayText, isLate, statusOf, type TaskRow } from './mgmt';
import { personColor } from './personColor';
import TaskQuickUpdate from '../../components/task/TaskQuickUpdate';
import { Face, aboutTask, peopleOf } from './TaskCard';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const PER_DAY = 4;
const monthText = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const longDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

/**
 * A month of tasks (owner, 2026-12-08: "view as calendar view, every person is different color and we
 * can see their profile face"). A task stands on the day it was FIRST due: the nightly job moves the
 * due date of a late one to today, and the whole backlog would pile up there. The colour is the
 * person's (personColor.ts), and the face and the name are always beside it.
 *
 * The shared MonthCalendar draws plain chips in six theme colours; this one needs the faces, so it
 * takes the same month arithmetic (monthGrid.ts) and draws its own squares. On a phone seven columns
 * hold no readable word, so the days with tasks are listed one under the other.
 */
export default function TaskCalendar({ month, onMonth, rows, total, undated, today, picked, onChanged }: {
  month: string; onMonth: (ym: string) => void;
  rows: TaskRow[]; total: number; undated: number; today: string;
  /** The faces picked: a shared task then takes the colour of the one picked, not of its lead. */
  picked: string[];
  /** After the Update box beside a task in a day's list changed it: the month reloads. */
  onChanged?: () => void;
}) {
  const phone = useMediaQuery(useTheme().breakpoints.down('md'));
  // The day's whole list is a step of the history: Back from a task opened in it comes back to it
  const [open, setOpen] = usePageState<string | null>('taskCalendar.day', null, { step: true });
  const { cells, byDay } = useMemo(() => buildMonthGrid(month, rows.map((t) => ({ ...t, date: t.firstDue }))), [month, rows]);
  const days = [...byDay.keys()].sort();
  const whose = (t: TaskRow) => {
    const people = peopleOf(t);
    return people.find((p) => picked.includes(p.id)) ?? people[0];
  };

  return (
    <Paper sx={{ p: { xs: 1.5, md: 2 }, borderRadius: 2 }}>
      <Stack direction="row" alignItems="center" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 1.5 }}>
        <IconButton aria-label="Previous month" onClick={() => onMonth(shiftMonth(month, -1))} sx={{ width: 48, height: 48 }}><ChevronLeftIcon /></IconButton>
        <Typography component="h2" aria-live="polite" sx={{ fontSize: 22, fontWeight: 800, minWidth: { sm: 210 }, textAlign: 'center' }}>{monthText(month)}</Typography>
        <IconButton aria-label="Next month" onClick={() => onMonth(shiftMonth(month, 1))} sx={{ width: 48, height: 48 }}><ChevronRightIcon /></IconButton>
        {month !== today.slice(0, 7) && <Button onClick={() => onMonth(today.slice(0, 7))} sx={{ textTransform: 'none', fontSize: 16, fontWeight: 700 }}>This month</Button>}
        <Typography sx={{ fontSize: 16 }} color="text.secondary">
          {total} task{total === 1 ? '' : 's'} due this month{undated ? `. ${undated} more have no due date: see the list.` : ''}
        </Typography>
      </Stack>

      {phone ? (
        <Stack spacing={1.5}>
          {days.length === 0 && <Typography sx={{ fontSize: 17, py: 3, textAlign: 'center' }} color="text.secondary">No tasks are due in this month.</Typography>}
          {days.map((day) => (
            <Box key={day} component="section" aria-label={longDay(day)}>
              <Typography sx={{ fontSize: 17, fontWeight: 800, mb: 0.5, color: day === today ? 'primary.main' : 'text.primary' }}>{longDay(day)}{day === today ? ', today' : ''}</Typography>
              <Stack spacing={0.75}>{byDay.get(day)!.map((t) => <Entry key={t.id} t={t} who={whose(t)} full onChanged={onChanged} />)}</Stack>
            </Box>
          ))}
        </Stack>
      ) : (<>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 0.75, mb: 0.75 }}>
          {DAYS.map((d) => <Typography key={d} sx={{ fontSize: 15, fontWeight: 800, textAlign: 'center' }} color="text.secondary">{d}</Typography>)}
        </Box>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 0.75 }}>
          {cells.map((day, i) => {
            if (!day) return <Box key={`pad-${i}`} />;
            const list = byDay.get(day) ?? [];
            return (
              <Box key={day} sx={{
                minHeight: 118, p: 0.5, borderRadius: 1.5, border: day === today ? '2px solid' : '1px solid',
                borderColor: day === today ? 'primary.main' : 'divider', bgcolor: day === today ? 'action.hover' : 'background.paper',
              }}>
                <Typography sx={{ fontSize: 15, fontWeight: day === today ? 800 : 600, px: 0.5, color: day === today ? 'primary.main' : 'text.secondary' }}>
                  {Number(day.slice(8))}{day === today ? ' Today' : ''}
                </Typography>
                <Stack spacing={0.5}>
                  {list.slice(0, PER_DAY).map((t) => <Entry key={t.id} t={t} who={whose(t)} />)}
                  {list.length > PER_DAY && (
                    <Button size="small" onClick={() => setOpen(day)} sx={{ textTransform: 'none', fontWeight: 700, fontSize: 14, py: 0.25 }}>+{list.length - PER_DAY} more</Button>
                  )}
                </Stack>
              </Box>
            );
          })}
        </Box>
        {total === 0 && <Typography sx={{ fontSize: 17, mt: 2, textAlign: 'center' }} color="text.secondary">No tasks are due in this month.</Typography>}
      </>)}

      <Dialog open={!!open} onClose={() => setOpen(null)} fullWidth maxWidth="sm">
        <DialogTitle sx={{ fontSize: 22, fontWeight: 800, pr: 7 }}>
          {open ? dayText(open) : ''}
          <IconButton aria-label="Close" onClick={() => setOpen(null)} sx={{ position: 'absolute', right: 12, top: 12 }}><CloseRoundedIcon /></IconButton>
        </DialogTitle>
        <DialogContent>
          <Stack spacing={1}>{(open ? byDay.get(open) ?? [] : []).map((t) => <Entry key={t.id} t={t} who={whose(t)} full onChanged={onChanged} />)}</Stack>
        </DialogContent>
      </Dialog>
    </Paper>
  );
}

/** One task on a day. `full`: there is room for every name and what the task is about. */
function Entry({ t, who, full = false, onChanged }: { t: TaskRow; who?: { id: string; name: string; photoUrl: string | null }; full?: boolean; onChanged?: () => void }) {
  const nav = useNavigate();
  const late = isLate(t);
  const done = t.status === 'done';
  const people = peopleOf(t);
  const names = people.map((p) => p.name).join(', ');
  const about = aboutTask(t);
  const short = `${who?.name.split(/\s+/)[0] ?? 'Nobody'}${people.length > 1 ? ` +${people.length - 1}` : ''}`;
  const card = (
    <ButtonBase onClick={() => nav(`/management/tasks/${t.id}`)} title={`${t.title} (${names || 'nobody'})`}
      aria-label={`${t.title}. ${t.category ? `${t.category.label}. ` : ''}${names || 'Nobody'}. ${statusOf(t.status).label}${late ? `, ${delayText(t.overdueDays)}` : ''}`}
      sx={{
        display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', columnGap: 0.75, width: '100%', textAlign: 'left', p: full ? 1 : 0.5, borderRadius: '10px',
        bgcolor: personColor(who?.id), color: '#fff', '&:hover': { filter: 'brightness(1.08)' },
        '&:focus-visible': { outline: '3px solid', outlineColor: 'primary.main', outlineOffset: 2 },
      }}>
      <Box sx={{ border: '2px solid #fff', borderRadius: '50%', flexShrink: 0 }}><Face name={who?.name} photoUrl={who?.photoUrl} size={full ? 40 : 26} /></Box>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography sx={{
          fontSize: full ? 16 : 13, fontWeight: 800, lineHeight: 1.25, overflowWrap: 'anywhere',
          ...(full ? {} : { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }),
        }}>{t.title}</Typography>
        <Typography sx={{ fontSize: full ? 15 : 13, lineHeight: 1.25, overflowWrap: 'anywhere' }}>{full ? names || 'Nobody' : short}</Typography>
        {full && about && <Typography sx={{ fontSize: 14, lineHeight: 1.3 }}>{about}</Typography>}
        {t.category && <Kind label={t.category.label} size={full ? 13 : 11.5} />}
        {late && full && <Delay days={t.overdueDays} size={14} />}
        {full && !late && !done && <Typography sx={{ fontSize: 14 }}>{statusOf(t.status).label}</Typography>}
        {done && full && <Typography sx={{ fontSize: 14, fontWeight: 700 }}>Completed</Typography>}
      </Box>
      {done && <CheckCircleRoundedIcon aria-hidden sx={{ fontSize: full ? 24 : 18, flexShrink: 0 }} />}
      {/* a square is narrow: under the face too, so that it stays on one line */}
      {late && !full && <Box sx={{ flexBasis: '100%', minWidth: 0 }}><Delay days={t.overdueDays} size={12.5} /></Box>}
    </ButtonBase>
  );
  // A day's list has room for the Update button, under the task (a button cannot sit inside the card,
  // which is a button itself). A month square has none: it opens the task, or the day's list.
  if (!full) return card;
  return (
    <Stack spacing={0.5}>
      {card}
      <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}><TaskQuickUpdate taskId={t.id} title={t.title} onChanged={onChanged} /></Box>
    </Stack>
  );
}

/** What kind of work it is (owner, 2026-12-10, 72.jpg), from what the task records: api/src/management/task-category.rules.ts. */
const Kind = ({ label, size }: { label: string; size: number }) => (
  <Box component="span" sx={{ display: 'inline-block', mt: 0.25, mr: 0.5, px: 0.5, borderRadius: '5px', border: '1px solid #fff', color: '#fff', fontSize: size, fontWeight: 800, lineHeight: 1.4 }}>{label}</Box>
);

const Delay = ({ days, size }: { days: number; size: number }) => (
  <Box component="span" sx={{ display: 'inline-block', mt: 0.25, px: 0.5, borderRadius: '5px', bgcolor: '#fff', color: LATE, fontSize: size, fontWeight: 800 }}>{delayText(days)}</Box>
);
