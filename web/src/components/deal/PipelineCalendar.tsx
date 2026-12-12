import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Avatar, Box, Button, ButtonBase, Chip, Dialog, DialogContent, DialogTitle, IconButton, LinearProgress, Paper, Stack,
  Typography, useMediaQuery, useTheme,
} from '@mui/material';
import ChevronLeftRoundedIcon from '@mui/icons-material/ChevronLeftRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import { api, errMsg } from '../../api/client';
import { useRealtime } from '../../realtime/realtime';
import { businessMonth } from '../../utils/today';
import { dayLabel, shiftMonth } from '../../utils/inbox';
import { staffPhotoFor, useStaffPhotos } from '../../hooks/useStaffPhotos';
import MonthCalendar, { type CalendarItem } from '../MonthCalendar';
import EmptyState from '../EmptyState';
import LoadError from '../LoadError';
import { initialsOf } from '../PersonChip';
import StaffName from '../StaffName';
import {
  CALENDAR_KINDS, KIND_COLOR, KIND_LABEL, calendarMonthOf, daysWithItems, itemColor, itemSummary, shownItems,
  type CalendarKind, type PipelineCalendarData, type PipelineCalendarItem,
} from './boardCalendar';

/**
 * The pipeline board as a month (owner, 2026-12-09, 57.jpg: "Calendar view in the Online Pipeline:
 * customer plans, follow-ups and activities").
 *
 * It shows the deals the board shows: `params` are the board's own filters, and the server reads the
 * deals through the board's own query (api/src/deals/deal-calendar.service.ts). A press opens the deal,
 * as a card does. On a phone the month is a list, day by day.
 */
export default function PipelineCalendar({ params, onOpen }: { params: Record<string, string>; onOpen: (dealId: string) => void }) {
  const [sp, setSp] = useSearchParams();
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('md'));
  const month = calendarMonthOf(sp.get('month'), businessMonth());
  const [data, setData] = useState<PipelineCalendarData | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [on, setOn] = useState<ReadonlySet<CalendarKind>>(() => new Set(CALENDAR_KINDS));
  const [day, setDay] = useState<string | null>(null);
  const photos = useStaffPhotos();

  // Only the newest request may fill the month: a slower answer for the filters of a moment ago
  // arriving last must not put the wrong deals back (the board guards its own the same way).
  const asked = useRef(0);
  const query = JSON.stringify(params);
  const load = useCallback(() => {
    const mine = ++asked.current;
    setBusy(true);
    api.get<PipelineCalendarData>('/deals/calendar', { params: { ...JSON.parse(query), month } })
      .then((r) => { if (mine === asked.current) { setData(r.data); setError(''); } })
      .catch((e) => { if (mine === asked.current) setError(errMsg(e)); })
      .finally(() => { if (mine === asked.current) setBusy(false); });
  }, [query, month]);
  // a short wait, so typing in the board's search sends one request rather than one per letter
  useEffect(() => { const t = setTimeout(load, 300); return () => clearTimeout(t); }, [load]);
  useRealtime('deals', load);

  const go = (m: string) => {
    const n = new URLSearchParams(sp);
    if (m === businessMonth()) n.delete('month'); else n.set('month', m);
    setSp(n, { replace: true });
  };
  const current = data?.month === month ? data : null;
  const items = useMemo(() => shownItems(current?.items ?? [], on), [current, on]);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const toggle = (k: CalendarKind) => setOn((prev) => {
    const next = new Set(prev);
    if (next.has(k)) next.delete(k); else next.add(k);
    return next;
  });

  const face = (i: PipelineCalendarItem) => (i.who ? (
    <Avatar src={staffPhotoFor(photos, { userId: i.who.userId, name: i.who.name })} alt="">{initialsOf(i.who.name)}</Avatar>
  ) : undefined);
  const cells: CalendarItem[] = useMemo(() => items.map((i) => ({
    id: i.id, date: i.day, label: i.customerName, sub: itemSummary(i), color: itemColor(i), avatar: face(i),
    ariaLabel: `${i.customerName}, ${itemSummary(i)}. Open the deal`,
  })), [items, photos]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = (dealId: string) => { setDay(null); onOpen(dealId); };
  const dayItems = day ? items.filter((i) => i.day === day) : [];
  const listDays = daysWithItems(items, month);
  const nothingHint = on.size === 0 ? 'Turn on Plans, Follow-ups or Activities above.' : 'Nothing planned, owed or done on these deals this month.';

  return (
    <Box>
      <Stack direction="row" alignItems="center" flexWrap="wrap" gap={0.75} sx={{ mb: 1.5 }}>
        {CALENDAR_KINDS.map((k) => (
          <Chip key={k} size="small" clickable onClick={() => toggle(k)} aria-pressed={on.has(k)}
            color={on.has(k) ? KIND_COLOR[k] : 'default'} variant={on.has(k) ? 'filled' : 'outlined'}
            label={`${KIND_LABEL[k]}${current ? ` ${current.counts[k]}` : ''}`} />
        ))}
        <Chip size="small" color="error" variant="outlined" label="Red: overdue" sx={{ pointerEvents: 'none' }} />
        {current && (
          <Typography variant="caption" color="text.secondary" sx={{ ml: 'auto' }}>
            {current.deals} {current.deals === 1 ? 'deal' : 'deals'} on the board with these filters
          </Typography>
        )}
      </Stack>

      {error && <LoadError what="the calendar" error={error} onRetry={load} />}
      {current?.cut && (
        <Alert severity="warning" sx={{ mb: 1.5 }}>
          So much happened this month that the calendar cannot show all of it: every plan and follow-up is here, but some activities are not.
          Narrow the filters, for example to one salesperson, to see them all.
        </Alert>
      )}
      {!!current?.missing.length && (
        <Alert severity="info" sx={{ mb: 1.5 }}>
          Could not read {current.missing.join(', ')} just now, so this month may show less than happened. Refresh to try again.
        </Alert>
      )}
      <Box sx={{ height: 4, mb: 0.5 }}>{busy && <LinearProgress aria-label="Loading the calendar" />}</Box>

      {narrow ? (
        <Box>
          <Stack direction="row" alignItems="center" gap={0.5} sx={{ mb: 1 }}>
            <IconButton onClick={() => go(shiftMonth(month, -1))} aria-label="Previous month"><ChevronLeftRoundedIcon /></IconButton>
            <Typography variant="subtitle1" component="h2" fontWeight={800} sx={{ minWidth: 150, textAlign: 'center' }} aria-live="polite">
              {dayLabel(`${month}-01`, { month: 'long', year: 'numeric' })}
            </Typography>
            <IconButton onClick={() => go(shiftMonth(month, 1))} aria-label="Next month"><ChevronRightRoundedIcon /></IconButton>
            <Button size="small" variant="outlined" onClick={() => go(businessMonth())} disabled={month === businessMonth()} sx={{ ml: 1 }}>Today</Button>
          </Stack>
          {current && !listDays.length && <EmptyState title="Nothing this month" message={nothingHint} />}
          <Stack gap={2}>
            {listDays.map(({ day: d, items: list }) => (
              <Box key={d}>
                <Typography fontWeight={800} color={d === current?.today ? 'primary' : undefined} sx={{ mb: 0.5 }}>
                  {dayLabel(d, { weekday: 'long', day: 'numeric', month: 'short' })}{d === current?.today ? ', today' : ''}
                </Typography>
                <Paper variant="outlined">{list.map((i) => <ItemRow key={i.id} item={i} onOpen={open} />)}</Paper>
              </Box>
            ))}
          </Stack>
        </Box>
      ) : (
        <MonthCalendar
          month={month} onMonthChange={go} items={cells} perDay={3} todayLabel="Today"
          onItemClick={(c) => { const i = byId.get(c.id); if (i) open(i.dealId); }}
          onMore={setDay}
          emptyHint={current ? nothingHint : ' '}
        />
      )}

      {day && (
        <Dialog open onClose={() => setDay(null)} fullWidth maxWidth="sm">
          <DialogTitle>{dayLabel(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</DialogTitle>
          <DialogContent sx={{ px: 1 }}>
            {dayItems.map((i) => <ItemRow key={i.id} item={i} onOpen={open} />)}
          </DialogContent>
        </Dialog>
      )}
    </Box>
  );
}

/** One item in a list: the kind, the customer, what it is, when, its state and whose it is. A press opens the deal. */
function ItemRow({ item: i, onOpen }: { item: PipelineCalendarItem; onOpen: (dealId: string) => void }) {
  return (
    <ButtonBase onClick={() => onOpen(i.dealId)} aria-label={`${i.customerName}, ${itemSummary(i)}. Open the deal`}
      sx={{ width: '100%', justifyContent: 'flex-start', textAlign: 'left', gap: 1.25, px: 1.5, py: 1, '&:hover': { bgcolor: 'action.hover' } }}>
      <Chip size="small" color={itemColor(i)} label={i.label} sx={{ flexShrink: 0, minWidth: 92 }} />
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography noWrap fontWeight={700}>{i.customerName}</Typography>
        <Typography variant="body2" color="text.secondary" noWrap>
          {[i.time, i.title].filter(Boolean).join(' · ')}
        </Typography>
      </Box>
      {(i.overdue || i.status) && (
        <Typography variant="body2" fontWeight={700} color={i.overdue ? 'error' : 'text.secondary'} sx={{ flexShrink: 0 }}>
          {i.overdue ? 'Overdue' : i.status}
        </Typography>
      )}
      {i.who && <Box sx={{ flexShrink: 0 }}><StaffName name={i.who.name} userId={i.who.userId} size={24} dense /></Box>}
    </ButtonBase>
  );
}
