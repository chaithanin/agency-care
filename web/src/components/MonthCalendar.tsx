import { useMemo, type ReactElement, type ReactNode } from 'react';
import { Box, Button, ButtonBase, Chip, IconButton, Paper, Stack, Tooltip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import TodayIcon from '@mui/icons-material/Today';
import { buildMonthGrid, shiftMonth } from './monthGrid';
import { businessToday } from '../utils/today';

/**
 * A month on a page, for any list that already has dates (owner, stage 2 of the 137 requests).
 *
 * "Calendar view" is asked for on seven different screens — plans, customer care, CRM 360, KPI,
 * training, bookings, and a link from the agency matrix. Each of those already has the data; what
 * they lack is a way to see it laid out by day. Built seven times it becomes seven grids that drift
 * apart and each need their own testing, so it is built once here and handed items.
 *
 * It owns no data and fetches nothing. The page keeps its own list and its own filters and passes
 * whatever is on screen; a calendar that quietly showed something the list below it did not would be
 * worse than no calendar.
 *
 *   <MonthCalendar
 *     month={month} onMonthChange={setMonth}
 *     items={rows.map(r => ({ id: r.id, date: r.dueDate, label: r.title, color: 'warning' }))}
 *     onItemClick={(it) => open(it.id)}
 *   />
 */

export interface CalendarItem {
  id: string;
  /** YYYY-MM-DD, or anything Date can parse. Items without a usable date are counted, not plotted. */
  date: string | null | undefined;
  label: string;
  /** A quieter second line on the chip's tooltip. */
  sub?: string | null;
  color?: 'default' | 'primary' | 'success' | 'warning' | 'error' | 'info';
  /**
   * A colour of its own (#RRGGBB), over `color`: the chip is filled with it and its words are `ink`.
   * A page that colours by category passes it (the Content Planner, owner 2027-01-01).
   */
  hue?: string;
  ink?: string;
  /** Planned but not made yet: drawn dashed in its hue, not filled. */
  planned?: boolean;
  /** A face or an icon at the start of the chip, where there is room for one. */
  avatar?: ReactElement;
  /** What a screen reader says for the chip, when its label alone does not say what it is. */
  ariaLabel?: string;
}

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTH_LABEL = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, 1)).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
};
const todayYmd = () => businessToday();
const DAY_WORDS = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });


export default function MonthCalendar({
  month, onMonthChange, items, onItemClick, perDay = 3, emptyHint, dense = false, onMore, todayLabel, onDayClick, dayActionLabel, renderDay,
}: {
  /** YYYY-MM */
  month: string;
  onMonthChange: (ym: string) => void;
  items: CalendarItem[];
  onItemClick?: (item: CalendarItem) => void;
  /** How many to show in a day before collapsing the rest into "+N". */
  perDay?: number;
  emptyHint?: string;
  dense?: boolean;
  /** Makes "+N" a button that opens the whole day; without it "+N" is only a count. */
  onMore?: (day: string) => void;
  /** A worded button ("Today") instead of the calendar icon, for a page that has words beside it. */
  todayLabel?: string;
  /**
   * Makes a day's cell a place to press (owner, 2027-01-01: "if I click in the day of the month it will
   * open for me to add task"): anywhere on the cell but its chips and "+N", or its number with the keyboard.
   * `el` is the cell, for a menu to open beside it.
   */
  onDayClick?: (day: string, el: HTMLElement) => void;
  /** What the day's number says to a screen reader, e.g. "add work"; "Fri 15 Jan: add work". */
  dayActionLabel?: string;
  /**
   * What a day shows under its number, in place of one chip an item: for a page whose days hold more
   * than a cell has room for (the Content Planner's colour bars with counts, owner 2027-01-02). Gets
   * the day's items as they were passed in.
   */
  renderDay?: (day: string, list: CalendarItem[]) => ReactNode;
}) {
  // The arithmetic lives in monthGrid.ts, where a test can reach it without a browser.
  const { cells, byDay, undated, plotted } = useMemo(() => buildMonthGrid(month, items), [month, items]);

  const today = todayYmd();

  return (
    <Paper variant="outlined" sx={{ p: dense ? 1 : 1.5 }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        <Tooltip title="Previous month">
          <IconButton size="small" aria-label="Previous month" onClick={() => onMonthChange(shiftMonth(month, -1))}>
            <ChevronLeftIcon />
          </IconButton>
        </Tooltip>
        <Typography variant="subtitle2" fontWeight={700} sx={{ minWidth: 150, textAlign: 'center' }}>
          {MONTH_LABEL(month)}
        </Typography>
        <Tooltip title="Next month">
          <IconButton size="small" aria-label="Next month" onClick={() => onMonthChange(shiftMonth(month, 1))}>
            <ChevronRightIcon />
          </IconButton>
        </Tooltip>
        {todayLabel ? (
          <Button size="small" variant="outlined" onClick={() => onMonthChange(today.slice(0, 7))} disabled={month === today.slice(0, 7)}>
            {todayLabel}
          </Button>
        ) : (
          <Tooltip title="This month">
            <IconButton size="small" aria-label="This month" onClick={() => onMonthChange(today.slice(0, 7))}>
              <TodayIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        )}
        <Box sx={{ flexGrow: 1 }} />
        {/* a phone's header has room for the number only: the words wrapped out of the card */}
        <Typography variant="caption" color="text.secondary" noWrap sx={{ flexShrink: 0 }}>
          {dense ? `${plotted} items` : `${plotted} in this month`}
          {undated > 0 && ` · ${undated} with no date`}
        </Typography>
      </Stack>

      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 0.5, mb: 0.5 }}>
        {DOW.map((d) => (
          <Typography key={d} variant="caption" fontWeight={700} textAlign="center" color="text.secondary">{d}</Typography>
        ))}
      </Box>

      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 0.5 }}>
        {cells.map((day, i) => {
          if (!day) return <Box key={`pad-${i}`} />;
          const list = byDay.get(day) ?? [];
          const isToday = day === today;
          return (
            <Box key={day}
              // a press on the cell itself, not on one of its chips or its "+N" (they open what they show)
              onClick={onDayClick ? (e) => { if (!(e.target as HTMLElement).closest('button, a, [role="button"]')) onDayClick(day, e.currentTarget); } : undefined}
              sx={{
                minHeight: dense ? 64 : 88, p: 0.5, borderRadius: 1,
                border: '1px solid', borderColor: isToday ? 'primary.main' : 'divider',
                bgcolor: isToday ? 'action.hover' : 'background.paper',
                overflow: 'hidden',
                ...(onDayClick ? { cursor: 'pointer', '&:hover': { borderColor: 'primary.light' } } : {}),
              }}>
              {onDayClick ? (
                <ButtonBase onClick={(e) => onDayClick(day, (e.currentTarget as HTMLElement).parentElement ?? e.currentTarget)}
                  aria-label={`${DAY_WORDS(day)}: ${dayActionLabel ?? 'open'}`}
                  sx={{ borderRadius: 1, px: 0.25, minWidth: 18, justifyContent: 'flex-start', '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } }}>
                  <Typography variant="caption" fontWeight={isToday ? 700 : 400} color={isToday ? 'primary.main' : 'text.secondary'}>
                    {Number(day.slice(8))}
                  </Typography>
                </ButtonBase>
              ) : (
                <Typography variant="caption" fontWeight={isToday ? 700 : 400}
                  color={isToday ? 'primary.main' : 'text.secondary'}>
                  {Number(day.slice(8))}
                </Typography>
              )}
              {renderDay ? renderDay(day, list) : <Stack spacing={0.25} sx={{ mt: 0.25 }}>
                {list.slice(0, perDay).map((it) => (
                  <Tooltip key={it.id} title={it.sub ? `${it.label} · ${it.sub}` : it.label}>
                    <Chip
                      size="small"
                      label={it.label}
                      avatar={it.avatar}
                      aria-label={it.ariaLabel}
                      color={!it.hue && it.color && it.color !== 'default' ? it.color : undefined}
                      variant={it.hue ? (it.planned ? 'outlined' : 'filled') : it.color && it.color !== 'default' ? 'filled' : 'outlined'}
                      onClick={onItemClick ? () => onItemClick(it) : undefined}
                      sx={{
                        height: 20, maxWidth: '100%',
                        cursor: onItemClick ? 'pointer' : 'default',
                        '& .MuiChip-label': { px: 0.75, fontSize: 11 },
                        '& .MuiChip-avatar': { width: 16, height: 16, fontSize: 8, ml: 0.25, mr: -0.25 },
                        ...(it.hue && !it.planned ? {
                          bgcolor: it.hue, color: it.ink ?? '#fff',
                          '&:hover, &:focus-visible': { bgcolor: it.hue, filter: 'brightness(0.92)' },
                        } : {}),
                        // planned: a light tint of its colour with a dashed edge, so a phone's two-letter chip still shows whose colour it is
                        ...(it.hue && it.planned ? {
                          borderStyle: 'dashed', borderColor: it.hue, borderWidth: 1.5, color: 'text.primary', bgcolor: alpha(it.hue, 0.16),
                          '&:hover, &:focus-visible': { bgcolor: alpha(it.hue, 0.26) },
                        } : {}),
                      }}
                    />
                  </Tooltip>
                ))}
                {list.length > perDay && (onMore ? (
                  <Button size="small" onClick={() => onMore(day)} aria-label={`${list.length - perDay} more on ${day}`}
                    sx={{ justifyContent: 'flex-start', minWidth: 0, py: 0, px: 0.5, fontSize: 11, textTransform: 'none' }}>
                    +{list.length - perDay} more
                  </Button>
                ) : (
                  <Typography variant="caption" color="text.secondary" sx={{ pl: 0.5 }}>
                    +{list.length - perDay}
                  </Typography>
                ))}
              </Stack>}
            </Box>
          );
        })}
      </Box>

      {plotted === 0 && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1, textAlign: 'center' }}>
          {emptyHint ?? 'Nothing falls in this month.'}
        </Typography>
      )}
    </Paper>
  );
}
