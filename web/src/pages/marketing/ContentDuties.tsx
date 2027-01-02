import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import {
  Autocomplete, Avatar, Box, Button, ButtonBase, Chip, InputAdornment, MenuItem, Paper, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography,
  useMediaQuery, useTheme,
} from '@mui/material';
import ChecklistRoundedIcon from '@mui/icons-material/ChecklistRounded';
import EditNoteRoundedIcon from '@mui/icons-material/EditNoteRounded';
import PaletteRoundedIcon from '@mui/icons-material/PaletteRounded';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import FactCheckRoundedIcon from '@mui/icons-material/FactCheckRounded';
import PublishRoundedIcon from '@mui/icons-material/PublishRounded';
import ReplayRoundedIcon from '@mui/icons-material/ReplayRounded';
import AlternateEmailRoundedIcon from '@mui/icons-material/AlternateEmailRounded';
import ViewListRoundedIcon from '@mui/icons-material/ViewListRounded';
import CalendarMonthRoundedIcon from '@mui/icons-material/CalendarMonthRounded';
import SearchOffRoundedIcon from '@mui/icons-material/SearchOffRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import RepeatRoundedIcon from '@mui/icons-material/RepeatRounded';
import AssignmentIndRoundedIcon from '@mui/icons-material/AssignmentIndRounded';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import Diversity3RoundedIcon from '@mui/icons-material/Diversity3Rounded';
import CampaignRoundedIcon from '@mui/icons-material/CampaignRounded';
import { api, errMsg } from '../../api/client';
import EmptyState from '../../components/EmptyState';
import LoadError from '../../components/LoadError';
import { CardSkeleton } from '../../components/Skeletons';
import SearchField from '../../components/SearchField';
import StaffName from '../../components/StaffName';
import { initialsOf } from '../../components/PersonChip';
import { staffPhotoFor, useStaffPhotos } from '../../hooks/useStaffPhotos';
import { InPageBar, useHasPageBar } from '../../components/pageBar/PageBar';
import { usePageState } from '../../hooks/usePageState';
import {
  NO_COLOR, SHORT_STATUS, STATUS_COLOR, categoryLook, hoursText, longDay, shortDay,
  type CategoryOption, type ContentItem, type Duty, type DutiesResult, type ListResult, type PersonRef, type PlannedDay, type PlannerMeta, type TimeWindow,
} from './contentPlanner';
import { CoverThumb } from './ContentFiles';
import { NO_PROJECT, OUR_PROJECTS, projectOptions } from './contentProjects';
import { ALL_STEPS, DUTY_STAGES, NO_TYPE, QUICK_CHIPS, calendarDays, calendarWeeks, dayLoad, filterDuties, filterOn, isQuickKey, planOfDay } from './dutiesLook';
import { addedBy, addedView, peopleOf, type NextStep } from './addedWork';
import { DayStrip, useDayStrip } from './ContentDayStrip';
import { goingOut, stripLoad } from './dutyStrip';
import { dutiesParams, groupOfWho, whoFilter, whoOptions, whoValue, type WhoGroup, type WhoOption } from './dutiesWho';

/**
 * My duties (owner, 2026-12-31): "Give them to option to see what they need to do today this week this
 * plan so they can also plan their work time smartly". Today, this week (Monday to Sunday) or this
 * month, late first in red, then by due day, each with its next step; how many, and which days are
 * the busiest. As a list or as a calendar, searched by any words and filtered by stage of work, type of
 * work and project (owner, 2027-01-02: "add in view this month ... calendar view ... search filter per
 * stage of work, or by type of work, or by any keywords"; "add projects filter or all projects").
 *
 * A day pressed - on the week's bars or on the calendar - shows that day: this person's duties due on
 * it, and the plan of the day, what goes out that day for the whole team (owner, 2027-01-02: "if I
 * click on it, it shows me what is the plan for this day and what is on my duty. Smart view. Every
 * category needs a different colour"). Every duty and every piece of the plan is in its category's
 * colour, the colours of the Calendar tab.
 */

export const DUTY_ICON: Record<string, ReactElement> = {
  write_copy: <EditNoteRoundedIcon />, design: <PaletteRoundedIcon />, send_for_approval: <SendRoundedIcon />,
  fix_changes: <ReplayRoundedIcon />, approve: <FactCheckRoundedIcon />, publish: <PublishRoundedIcon />,
  // an item they are tagged on (owner, 2026-12-31): the @ of a chat tag
  tagged: <AlternateEmailRoundedIcon />,
};

type Cats = Map<string, CategoryOption>;

/** On a group's list (All, Team, Marketing team), whose each duty is: its row shows their face and name. */
const WhoseDuty = createContext<Map<string, PersonRef> | null>(null);
/** A duty's row key: a group has several people's lines on one item. */
const rowKey = (d: Duty) => `${d.userId ?? ''}:${d.itemId}:${d.kind}`;

/** A category's colour as a small dot and its name: how every line here says its category. */
function CategoryTag({ cats, code }: { cats: Cats; code: string | null | undefined }) {
  if (!code) return null;
  const look = categoryLook(cats, code);
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, minWidth: 0 }}>
      <Box component="span" aria-hidden sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: look.color, flexShrink: 0 }} />
      <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{look.name}</Box>
    </Box>
  );
}

export function DutyRow({ d, onOpen, cats }: { d: Duty; onOpen: (id: string) => void; cats?: Cats }) {
  const look = cats && d.category ? categoryLook(cats, d.category) : null;
  const whose = useContext(WhoseDuty);
  const who = d.userId ? whose?.get(d.userId) ?? null : null;
  return (
    <Paper variant="outlined" role="button" tabIndex={0} onClick={() => onOpen(d.itemId)} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(d.itemId); }}
      sx={{
        p: 1.25, borderRadius: 2, cursor: 'pointer', display: 'flex', gap: 1.25, alignItems: 'center', borderLeft: 6,
        // its category's colour; late work is said in red in its words and its background
        borderLeftColor: look?.color ?? (d.overdue ? 'error.main' : d.today ? 'primary.main' : 'divider'),
        bgcolor: d.overdue ? 'rgba(211,47,47,0.04)' : undefined, '&:hover': { boxShadow: 2 },
      }}>
      <Box sx={{ color: d.overdue ? 'error.main' : 'primary.main', display: 'flex' }}>{DUTY_ICON[d.kind] ?? <ChecklistRoundedIcon />}</Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" sx={{ fontWeight: 800, color: d.overdue ? 'error.main' : undefined }}>{d.label}</Typography>
        <Typography variant="body2" color="text.secondary" noWrap>{d.title}{d.project ? ` · ${d.project}` : ''}</Typography>
        {cats && d.category && (
          <Typography variant="caption" color="text.secondary" component="div" sx={{ display: 'flex', minWidth: 0 }}><CategoryTag cats={cats} code={d.category} /></Typography>
        )}
        {who && <Box sx={{ mt: 0.25 }}><StaffName name={who.name} userId={who.id} photoUrl={who.photoUrl} size={20} variant="caption" /></Box>}
      </Box>
      <Stack alignItems="flex-end" spacing={0.25} sx={{ flexShrink: 0 }}>
        <Typography variant="caption" sx={{ fontWeight: 700, color: d.overdue ? 'error.main' : 'text.primary' }}>
          {!d.due ? 'No due day' : d.overdue ? `Late · ${shortDay(d.due)}` : d.today ? 'Today' : longDay(d.due)}
          {d.minutes ? ` · ${hoursText(d.minutes)}` : ''}
        </Typography>
        <Chip size="small" label={SHORT_STATUS[d.status]} sx={{ height: 18, fontSize: 10, bgcolor: STATUS_COLOR[d.status], color: '#fff', fontWeight: 700 }} />
      </Stack>
    </Paper>
  );
}

// 'plan' is the month (api windowOf): "This plan" until the owner asked for "this month" (2027-01-02)
const WINDOW_LABEL: Record<TimeWindow, string> = { today: 'Today', week: 'This week', plan: 'This month' };
const isWindow = (v: unknown): v is TimeWindow => v === 'today' || v === 'week' || v === 'plan';
const MONTH = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** The colours on screen and their categories: the key under the bars and the calendar. */
function ColourKey({ list, cats }: { list: Duty[]; cats: Cats }) {
  const seen = new Map<string, number>();
  for (const d of list) if (d.category) seen.set(d.category, (seen.get(d.category) ?? 0) + 1);
  if (!seen.size) return null;
  return (
    <Stack direction="row" spacing={1.25} useFlexGap flexWrap="wrap" aria-label="Colours: the categories of these duties">
      {[...seen].sort((a, b) => b[1] - a[1]).map(([code, n]) => (
        <Typography key={code} variant="caption" color="text.secondary" sx={{ display: 'inline-flex', gap: 0.5 }}><CategoryTag cats={cats} code={code} /> · {n}</Typography>
      ))}
    </Stack>
  );
}

interface PlanData { from: string; to: string; items: ContentItem[]; planned: PlannedDay[] }

/**
 * One day, pressed: this person's duties due on it (late ones too), then the plan of the day - what
 * goes out that day for the whole team, theirs marked, and the repeat plans' days whose cards are not
 * made yet. Each line in its category's colour; each opens its item, or its repeat plan.
 */
function DayView({ day, today, duties, plan, personId, mine, cats, onOpen, onPlan, onClose, closeLabel, planOnly = false }: {
  /** `personId`: whose marks the plan's cards "Yours"/"Theirs"; a group's people, on a group. */
  day: string; today: string; duties: Duty[]; plan: PlanData | null | undefined; personId: string | readonly string[]; mine: boolean; cats: Cats;
  onOpen: (id: string) => void; onPlan?: (planId: string) => void; onClose?: () => void; closeLabel?: string;
  /** Today's list already shows the duties: only the plan of the day under it. */
  planOnly?: boolean;
}) {
  const { out, planned } = plan ? planOfDay(plan.items, plan.planned, day, personId) : { out: [], planned: [] };
  const when = day === today ? 'Today' : day < today ? 'A day gone by' : null;
  return (
    <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2.5 }} aria-label={`${longDay(day)}: duties and plan`}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 800, lineHeight: 1.2 }}>{longDay(day)}</Typography>
          {when && <Typography variant="caption" color={day === today ? 'primary.main' : 'text.secondary'} sx={{ fontWeight: 700 }}>{when}</Typography>}
        </Box>
        {onClose && (
          <Button size="small" onClick={onClose} endIcon={<CloseRoundedIcon />} sx={{ textTransform: 'none', fontWeight: 700 }}>{closeLabel ?? 'Close'}</Button>
        )}
      </Stack>

      {!planOnly && (
        <>
          <Typography variant="overline" sx={{ fontWeight: 800, color: 'text.secondary', display: 'block' }}>{mine ? 'My duties' : 'Their duties'} this day · {duties.length}</Typography>
          <Stack spacing={1} sx={{ mb: 1.5 }}>
            {duties.length ? duties.map((d) => <DutyRow key={rowKey(d)} d={d} onOpen={onOpen} cats={cats} />)
              : <Typography variant="body2" color="text.secondary">Nothing {mine ? 'of yours' : 'of theirs'} is due this day.</Typography>}
          </Stack>
        </>
      )}

      <Typography variant="overline" sx={{ fontWeight: 800, color: 'text.secondary', display: 'block' }}>The plan for this day · {out.length + planned.length}</Typography>
      {plan === undefined ? (
        <Typography variant="body2" color="text.secondary">Reading the plan of the day…</Typography>
      ) : !plan ? (
        <Typography variant="body2" color="text.secondary">The plan of the day could not be read just now.</Typography>
      ) : !out.length && !planned.length ? (
        <Typography variant="body2" color="text.secondary">Nothing goes out this day yet, and no repeat plan falls on it.</Typography>
      ) : (
        <Stack spacing={0.75}>
          {out.map(({ item: it, mine: yours }) => {
            const look = categoryLook(cats, it.category, { color: it.categoryColor, ink: it.categoryInk });
            return (
              <ButtonBase key={it.id} onClick={() => onOpen(it.id)}
                sx={{ display: 'flex', alignItems: 'center', gap: 1, width: '100%', textAlign: 'left', p: 1, borderRadius: 2, border: 1, borderColor: 'divider', borderLeft: 6, borderLeftColor: look.color, '&:hover': { bgcolor: 'action.hover' } }}>
                <CoverThumb it={it} size={40} />
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 800 }} noWrap>{it.title}</Typography>
                  <Typography variant="caption" color="text.secondary" component="div" sx={{ display: 'flex', gap: 0.5, minWidth: 0 }}>
                    <CategoryTag cats={cats} code={it.category} />
                    <Box component="span" sx={{ whiteSpace: 'nowrap' }}>· {it.publishTime ?? 'no time'}{it.project ? ` · ${it.project}` : ''}</Box>
                  </Typography>
                  {(it.owner || it.designer) && (
                    <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mt: 0.25 }}>
                      {[it.owner, it.designer && it.designer.id !== it.owner?.id ? it.designer : null].filter((p): p is NonNullable<typeof p> => !!p)
                        .map((p) => <StaffName key={p.id} name={p.name} userId={p.id} photoUrl={p.photoUrl} size={18} variant="caption" />)}
                    </Stack>
                  )}
                </Box>
                <Stack alignItems="flex-end" spacing={0.25} sx={{ flexShrink: 0 }}>
                  <Chip size="small" label={SHORT_STATUS[it.status] ?? it.statusLabel} sx={{ height: 18, fontSize: 10, bgcolor: STATUS_COLOR[it.status], color: '#fff', fontWeight: 700 }} />
                  {yours && <Chip size="small" label={mine ? 'Yours' : 'Theirs'} color="primary" variant="outlined" sx={{ height: 18, fontSize: 10, fontWeight: 700 }} />}
                </Stack>
              </ButtonBase>
            );
          })}
          {planned.map((p) => {
            const look = categoryLook(cats, p.category);
            const go = onPlan ? () => onPlan(p.planId) : undefined;
            return (
              <ButtonBase key={`${p.planId}:${p.day}`} onClick={go} disabled={!go}
                sx={{ display: 'flex', alignItems: 'center', gap: 1, width: '100%', textAlign: 'left', p: 1, borderRadius: 2, border: '1px dashed', borderColor: look.color, borderLeft: 6, borderLeftStyle: 'solid', borderLeftColor: look.color }}>
                <RepeatRoundedIcon sx={{ color: look.color }} />
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 700 }} noWrap>{p.title}</Typography>
                  <Typography variant="caption" color="text.secondary" component="div" sx={{ display: 'flex', gap: 0.5, minWidth: 0 }}>
                    <CategoryTag cats={cats} code={p.category} /><Box component="span" sx={{ whiteSpace: 'nowrap' }}>· planned {p.time} · card not made yet</Box>
                  </Typography>
                </Box>
              </ButtonBase>
            );
          })}
        </Stack>
      )}
    </Paper>
  );
}

/**
 * One piece this person gave to the team: its visual, title and stage; its category, project and type
 * of work; who writes and designs it, with their faces; and what it waits for now, from whom, by when
 * (late in red). Pressing it opens the item.
 */
function AddedRow({ it, next, cats, typeName, onOpen }: { it: ContentItem; next: NextStep; cats: Cats; typeName: (c: string) => string; onOpen: (id: string) => void }) {
  const look = categoryLook(cats, it.category, { color: it.categoryColor, ink: it.categoryInk });
  const people = [
    it.owner ? { p: it.owner, as: it.designer && it.designer.id !== it.owner.id ? 'writes' : 'writes & designs' } : null,
    it.designer && it.designer.id !== it.owner?.id ? { p: it.designer, as: 'designs' } : null,
  ].filter((x): x is { p: NonNullable<ContentItem['owner']>; as: string } => !!x);
  return (
    <ButtonBase onClick={() => onOpen(it.id)}
      sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.25, width: '100%', textAlign: 'left', p: 1.25, borderRadius: 2, border: 1, borderColor: next.late ? 'error.light' : 'divider', borderLeft: 6, borderLeftColor: look.color, bgcolor: next.late ? 'rgba(211,47,47,0.04)' : 'background.paper', '&:hover': { boxShadow: 2 } }}>
      <Box sx={{ width: 48, height: 48, flexShrink: 0, borderRadius: 1.5, overflow: 'hidden', bgcolor: 'action.hover', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <CoverThumb it={it} size={48} />
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" spacing={1} alignItems="flex-start">
          <Typography variant="body2" sx={{ fontWeight: 800, flex: 1, minWidth: 0 }} noWrap>{it.title}</Typography>
          <Chip size="small" label={SHORT_STATUS[it.status] ?? it.statusLabel} sx={{ flexShrink: 0, height: 18, fontSize: 10, bgcolor: STATUS_COLOR[it.status], color: '#fff', fontWeight: 700 }} />
        </Stack>
        <Typography variant="caption" color="text.secondary" component="div" sx={{ display: 'flex', gap: 0.5, minWidth: 0 }}>
          <CategoryTag cats={cats} code={it.category} />
          <Box component="span" sx={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {[it.project, it.section ? typeName(it.section) : null].filter(Boolean).map((x) => ` · ${x}`).join('')}
          </Box>
        </Typography>
        <Stack direction="row" spacing={1.25} useFlexGap flexWrap="wrap" sx={{ mt: 0.5 }}>
          {people.map(({ p, as }) => <StaffName key={p.id} name={p.name} userId={p.id} photoUrl={p.photoUrl} size={20} variant="caption" sub={as} />)}
        </Stack>
        <Typography variant="caption" component="div" sx={{ mt: 0.5, fontWeight: 700, color: next.late ? 'error.main' : next.done ? 'success.main' : 'text.primary' }}>
          {next.done ? `Went out${next.due ? ` · ${shortDay(next.due)}` : ''}`
            : `Next: ${next.step}${next.who ? ` · ${next.who.name}` : ''}${next.due ? ` · ${next.late ? 'late, ' : ''}${longDay(next.due)}` : ' · no day yet'}`}
        </Typography>
      </Box>
    </ButtonBase>
  );
}

type Look = 'list' | 'calendar';
type Mode = 'duties' | 'added';
const MON_FIRST = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/**
 * The duties on a calendar, Monday to Sunday: this week one row, this month the whole month. Each day
 * says how much is due (a red edge when late), in the colours of its categories; pressing a day shows
 * that day under the calendar. What is on no day of it - late from before it began, or with no due
 * day - is listed under it, so nothing is hidden.
 */
function DutyCalendar({ list, undated, from, to, today, cats, onOpen, renderDay }: {
  list: Duty[]; undated: Duty[]; from: string; to: string; today: string; cats: Cats; onOpen: (id: string) => void;
  renderDay: (day: string, duties: Duty[]) => ReactNode;
}) {
  const phone = useMediaQuery(useTheme().breakpoints.down('sm'));
  const weeks = calendarWeeks(from, to);
  const { byDay, before, undated: noDay } = calendarDays(list, from, to);
  const [picked, setPicked] = useState<string | null>(null);
  const day = picked && picked >= from && picked <= to ? picked : today >= from && today <= to ? today : null;
  const without = [...noDay, ...undated];
  return (
    <Stack spacing={1.5}>
      <Box role="grid" aria-label="Duties by day: press a day to see it">
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 0.5, mb: 0.5 }} role="row">
          {MON_FIRST.map((d) => <Typography key={d} role="columnheader" variant="caption" sx={{ textAlign: 'center', fontWeight: 700, color: 'text.secondary' }}>{d}</Typography>)}
        </Box>
        <Stack spacing={0.5}>
          {weeks.map((wk) => (
            <Box key={wk.find(Boolean) ?? ''} role="row" sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 0.5 }}>
              {wk.map((d, i) => {
                if (!d) return <Box key={`x${i}`} />;
                const ds = byDay.get(d) ?? [];
                const late = ds.some((x) => x.overdue);
                const isToday = d === today;
                const chosen = d === day;
                const dots = [...new Set(ds.map((x) => x.category ?? ''))].slice(0, 4);
                return (
                  <ButtonBase key={d} role="gridcell" aria-selected={chosen} onClick={() => setPicked(d)}
                    aria-label={`${longDay(d)}: ${ds.length ? `${ds.length} due${late ? ', late' : ''}` : 'nothing due'}`}
                    sx={{
                      display: 'flex', flexDirection: 'column', alignItems: 'stretch', justifyContent: 'flex-start', textAlign: 'left',
                      minHeight: { xs: 56, sm: 100 }, p: 0.5, borderRadius: 1.5, border: 2, minWidth: 0, overflow: 'hidden',
                      borderColor: chosen ? 'primary.main' : late ? 'error.light' : 'transparent', bgcolor: chosen ? 'action.selected' : ds.length ? 'action.hover' : 'transparent',
                      outline: '1px solid', outlineColor: 'divider', outlineOffset: -1,
                    }}>
                    <Stack direction="row" alignItems="center" justifyContent="space-between">
                      <Box component="span" sx={{
                        fontSize: 12, fontWeight: isToday ? 800 : 600, width: 22, height: 22, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                        bgcolor: isToday ? 'primary.main' : 'transparent', color: isToday ? '#fff' : 'text.primary',
                      }}>{Number(d.slice(8))}</Box>
                      {phone && ds.length > 0 && (
                        <Box component="span" sx={{ fontSize: 11, fontWeight: 800, color: '#fff', bgcolor: late ? 'error.main' : 'text.primary', borderRadius: 999, px: 0.75, lineHeight: '18px' }}>{ds.length}</Box>
                      )}
                    </Stack>
                    {/* on a phone a day has room for its colours only: a dot a category */}
                    {phone && dots.length > 0 && (
                      <Stack direction="row" spacing={0.25} sx={{ mt: 0.5, pl: 0.25 }} aria-hidden>
                        {dots.map((c) => <Box key={c || '-'} sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: c ? categoryLook(cats, c).color : NO_COLOR }} />)}
                      </Stack>
                    )}
                    {!phone && ds.slice(0, 3).map((x) => {
                      const look = x.category ? categoryLook(cats, x.category) : null;
                      return (
                        <Typography key={rowKey(x)} variant="caption" noWrap
                          sx={{ display: 'block', mt: 0.25, px: 0.5, borderRadius: 0.75, fontSize: 11, fontWeight: 600, bgcolor: look?.color ?? NO_COLOR, color: look?.ink ?? '#fff', borderLeft: x.overdue ? '3px solid' : 'none', borderLeftColor: 'error.main' }}>
                          {x.title}
                        </Typography>
                      );
                    })}
                    {!phone && ds.length > 3 && <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11, pl: 0.5 }}>+{ds.length - 3} more</Typography>}
                  </ButtonBase>
                );
              })}
            </Box>
          ))}
        </Stack>
      </Box>
      <ColourKey list={list} cats={cats} />

      {day && renderDay(day, byDay.get(day) ?? [])}
      {before.length > 0 && (
        <Stack spacing={1}>
          <Typography variant="overline" sx={{ fontWeight: 800, color: 'error.main' }}>Late from before · {before.length}</Typography>
          {before.map((d) => <DutyRow key={rowKey(d)} d={d} onOpen={onOpen} cats={cats} />)}
        </Stack>
      )}
      {without.length > 0 && (
        <Stack spacing={1}>
          <Typography variant="overline" sx={{ fontWeight: 800, color: 'text.secondary' }}>No due day yet · {without.length}</Typography>
          {without.map((d) => <DutyRow key={rowKey(d)} d={d} onOpen={onOpen} cats={cats} />)}
        </Stack>
      )}
    </Stack>
  );
}

const GROUP_ICON: Record<WhoGroup, ReactElement> = {
  all: <GroupsRoundedIcon fontSize="small" />, team: <Diversity3RoundedIcon fontSize="small" />, marketing: <CampaignRoundedIcon fontSize="small" />,
};
/** What the page calls a group's list. */
const GROUP_TITLE: Record<WhoGroup, string> = { all: "Everyone's duties", team: "My team's duties", marketing: "Marketing team's duties" };

/**
 * "Whose duties" (owner, 2027-01-02: "Here add option to add all or team or marketing team or me or task
 * that is assignment someone"): All, Team (the people I lead) and Marketing team for those who may see a
 * group, then Me, then one person at a time - each with their face; typing a name searches.
 */
function WhosePicker({ options, value, onPick }: { options: WhoOption[]; value: WhoOption; onPick: (o: WhoOption) => void }) {
  const photos = useStaffPhotos();
  const face = (o: WhoOption) => {
    const g = groupOfWho(o.value);
    if (g) return <Avatar sx={{ width: 26, height: 26, bgcolor: 'primary.main', color: 'primary.contrastText' }}>{GROUP_ICON[g]}</Avatar>;
    const p = o.person;
    return <Avatar src={p?.photoUrl || staffPhotoFor(photos, { userId: p?.id, name: p?.name })} sx={{ width: 26, height: 26, fontSize: 11 }}>{initialsOf(p?.name ?? o.label)}</Avatar>;
  };
  return (
    <Autocomplete
      size="small" options={options} value={value} disableClearable sx={{ minWidth: 260 }}
      onChange={(_, o) => { if (o) onPick(o); }}
      getOptionLabel={(o) => o.label}
      isOptionEqualToValue={(a, b) => a.value === b.value}
      filterOptions={(opts, { inputValue }) => whoFilter(opts, inputValue)}
      // tapping the box selects its text, so typing a name replaces it at once
      selectOnFocus handleHomeEndKeys openOnFocus
      noOptionsText="Nobody by that name"
      renderOption={({ key, ...li }, o) => (
        <li key={key ?? o.value} {...li}>
          {o.kind === 'group' ? (
            <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
              {face(o)}
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="body2" sx={{ fontWeight: 800, lineHeight: 1.2 }}>{o.label}</Typography>
                <Typography variant="caption" color="text.secondary">{o.sub}</Typography>
              </Box>
            </Stack>
          ) : (
            <StaffName name={o.kind === 'me' ? o.person?.name ?? 'Me' : o.label} userId={o.person?.id} photoUrl={o.person?.photoUrl} size={24} sub={o.kind === 'me' ? 'Me' : o.sub} />
          )}
        </li>
      )}
      renderInput={(params) => (
        <TextField {...params} label="Whose duties" placeholder="Type a name to search"
          InputProps={{ ...params.InputProps, startAdornment: <InputAdornment position="start" sx={{ ml: 0.5 }}>{face(value)}</InputAdornment> }} />
      )}
    />
  );
}

export default function DutiesView({ meta, meId, tick, onOpen, onPlan, who, setWho }: {
  meta: PlannerMeta; meId: string; tick: number; onOpen: (id: string) => void; who: string; setWho: (v: string) => void;
  /** Opens a repeat plan, from a day's plan (its day whose card is not made yet). */
  onPlan?: (planId: string) => void;
}) {
  // All, Team and Marketing team: managers and the Marketing manager, who may pick anyone (owner: "Managers + leaders")
  const canGroups = !!meta.viewerLeads || !!meta.viewerIsManager;
  const group: WhoGroup | null = canGroups ? groupOfWho(who) : null;
  // one person's: theirs; a group's "Tasks I added" and "Yours" are the viewer's own
  const uid = groupOfWho(who) ? meId : who || meId;
  const whoseKey = group ? `@${group}` : uid;
  const whose = useMemo(() => dutiesParams(whoseKey, meId) as Record<string, string>, [whoseKey, meId]);
  const [rawWindow, setWindow] = usePageState<TimeWindow>('content.dutiesWindow', 'today');
  const win: TimeWindow = isWindow(rawWindow) ? rawWindow : 'today';
  // their duties, or the tasks they added to the team (owner, 2027-01-02)
  const [rawMode, setMode] = usePageState<Mode>('content.dutiesMode', 'duties');
  const mode: Mode = rawMode === 'added' ? 'added' : 'duties';
  const [rawLook, setLook] = usePageState<Look>('content.dutiesLook', 'list');
  const look: Look = rawLook === 'calendar' ? 'calendar' : 'list';
  // a calendar of one day says nothing: with Today chosen, the calendar is this month's
  const shownWin: TimeWindow = mode === 'duties' && look === 'calendar' && win === 'today' ? 'plan' : win;
  const hasBar = useHasPageBar();
  const [q, setQ] = usePageState('content.dutiesQ', '');
  const [stage, setStage] = usePageState('content.dutiesStage', '');
  const [type, setType] = usePageState('content.dutiesType', '');
  const [project, setProject] = usePageState('content.dutiesProject', '');
  const [person, setPerson] = usePageState('content.addedPerson', '');
  // the quick chips: Due, For approval, Approved, For design (owner, 2027-01-02); several on is any of them
  const [rawQuick, setQuick] = usePageState<string[]>('content.dutiesQuick', []);
  const quick = useMemo(() => (Array.isArray(rawQuick) ? rawQuick.filter(isQuickKey) : []), [rawQuick]);
  // the day pressed on the strip, kept for Back and Forward with the week, look, person and view it was
  // pressed in: another of those starts with the whole week again
  const [rawPicked, setRawPicked] = usePageState<{ day: string; for: string } | null>('content.dutiesDay', null);
  const pickFor = `${shownWin}|${look}|${whoseKey}|${mode}`;
  const picked = rawPicked && typeof rawPicked.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawPicked.day) && rawPicked.for === pickFor ? rawPicked.day : null;
  const setPicked = useCallback((day: string | null) => setRawPicked(day ? { day, for: pickFor } : null), [setRawPicked, pickFor]);
  const [data, setData] = useState<DutiesResult | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    api.get<DutiesResult>('/marketing-content/duties', { params: { ...whose, window: shownWin } })
      .then((r) => { if (live) { setData(r.data); setErr(''); } })
      .catch((e) => { if (live) setErr(errMsg(e)); });
    return () => { live = false; };
  }, [whose, shownWin, tick]);
  const t = data?.time;
  const w = data?.window;
  // the plan of these days, for the day pressed: what goes out, and the repeat plans' days not made yet
  // undefined while it is read; null when it could not be
  const [plan, setPlan] = useState<PlanData | null | undefined>(undefined);
  const from = w?.from;
  const to = w?.to;
  useEffect(() => {
    if (!from || !to) return undefined;
    let live = true;
    // other days: nothing old is shown as theirs while the new ones are read
    setPlan((had) => (had && had.from === from && had.to === to ? had : undefined));
    Promise.all([
      api.get<ListResult>('/marketing-content/items', { params: { from, to } }).then((r) => r.data.items).catch(() => null),
      // an older server has no repeat plans' days: the plan is the cards only
      api.get<{ days: PlannedDay[] }>('/marketing-content/plans/days', { params: { from, to } }).then((r) => r.data.days).catch(() => [] as PlannedDay[]),
    ]).then(([items, planned]) => { if (live) setPlan(items ? { from, to, items, planned } : null); });
    return () => { live = false; };
  }, [from, to, tick]);
  const cats: Cats = useMemo(() => new Map(meta.categories.map((c) => [c.code, c])), [meta.categories]);
  // `mine`: the viewer's own ("Tasks I added"); `own`: their own duties on screen, not a group's
  const mine = uid === meId;
  const own = mine && !group;
  // a group's people, for the face on each of its rows
  const groupPeople = useMemo(() => new Map((data?.group?.people ?? []).map((p) => [p.id, p])), [data?.group]);
  const marks: string | string[] = group ? [...groupPeople.keys()] : uid;
  // managers and the Marketing manager pick anyone; a teammate sent here from the Team tab sees whose it is
  const canPick = !!data?.canPick || !!meta.viewerLeads || !!meta.viewerIsManager || !mine;
  const whoChoices = useMemo(() => whoOptions(meta.people, meId, canGroups), [meta.people, meId, canGroups]);
  const whoShown = whoValue(whoChoices, group ? `@${group}` : uid === meId ? '' : uid, data?.person ?? null);
  const span = !w ? '' : w.kind === 'today' ? longDay(w.today) : w.kind === 'week' ? `${shortDay(w.from)} – ${shortDay(w.to)}` : MONTH(w.from);
  // the search and the filters, on the list, the strip and the calendar alike
  const f = { q, stage, type, project, quick };
  const on = filterOn(f);
  const typeName = (code: string) => meta.sections?.find((x) => x.code === code)?.name ?? code;
  // a type of work's steps, for For design; a type the page does not know has them all
  const stepsOf = useCallback((section: string | undefined) => meta.sections?.find((x) => x.code === section)?.steps.map((s) => s.kind) ?? ALL_STEPS, [meta.sections]);
  const list = t ? filterDuties(t.list, f, typeName, stepsOf) : [];
  const undated = t ? filterDuties(t.undated, f, typeName, stepsOf) : [];
  const clear = () => { setQ(''); setStage(''); setType(''); setProject(''); setPerson(''); setQuick([]); };
  // the company's projects and any other of this person's work in these days, A to Z; the one chosen stays a choice
  const projects = projectOptions(t ? [...t.list, ...t.undated].map((d) => d.project) : [], OUR_PROJECTS);
  if (project && project !== NO_PROJECT && !projects.some((p) => p.key === project)) projects.push({ key: project, name: project, n: 0 });
  // each day of the week: everything due on it, late or not, in its categories (under a filter, what is shown)
  const weekLoad = w?.kind === 'week' && t ? dayLoad(list, t.days.map((x) => x.day)) : [];

  // the day strip slides (owner, 2027-01-02: "slide ... for long time so we can see the past and future")
  const stripOn = mode === 'duties' && look === 'list' && w?.kind === 'week';
  const strip = useDayStrip({ on: stripOn, whose, today: w?.today, centre: picked ?? w?.today ?? null, picked, tick });
  const sd = strip.data;
  const stripList = useMemo(() => (sd ? filterDuties(sd.duties, { q, stage, type, project, quick }, (c) => meta.sections?.find((x) => x.code === c)?.name ?? c, stepsOf) : []),
    [sd, q, stage, type, project, quick, meta.sections, stepsOf]);
  const stripDays = useMemo(() => (sd ? stripLoad(stripList, sd.days) : []), [sd, stripList]);
  const stripOut = useMemo(() => (sd ? goingOut(sd.items, sd.planned) : new Map<string, { n: number; went: number }>()), [sd]);
  const weekOut = useMemo(() => (plan ? goingOut(plan.items, plan.planned) : new Map<string, { n: number; went: number }>()), [plan]);
  // the days on screen, for the colours' key under the strip
  const [inView, setInView] = useState<{ first: string; last: string } | null>(null);
  const onView = useCallback((first: string, last: string) => setInView((p) => (p && p.first === first && p.last === last ? p : { first, last })), []);
  const keyList = sd && inView ? stripList.filter((d) => !!d.due && d.due >= inView.first && d.due <= inView.last) : list;
  // a day's duties: from the strip when it has read the day, else from the week
  const dayDuties = (day: string) => (strip.has(day) ? stripList : list).filter((d) => d.due === day);
  // a day's plan: the week's, or the strip's for a day outside this week
  const planOf = (day: string): PlanData | null | undefined => (w && day >= w.from && day <= w.to ? plan
    : sd && strip.has(day) ? { from: sd.from, to: sd.to, items: sd.items, planned: sd.planned } : undefined);

  // the tasks they added to the team, in the same time, with the same search and filters, and the person
  const added = useMemo(() => (plan ? addedBy(plan.items, uid) : []), [plan, uid]);
  const addedPeople = useMemo(() => peopleOf(added, uid), [added, uid]);
  const av = w && mode === 'added' ? addedView(added, w, { q, person, stage, type, project }, typeName) : null;
  if (mode === 'added') {
    // the company's projects and those of what they added, not of their duties
    projects.length = 0;
    projects.push(...projectOptions(added.map((it) => it.project), OUR_PROJECTS));
    if (project && project !== NO_PROJECT && !projects.some((p) => p.key === project)) projects.push({ key: project, name: project, n: 0 });
  }
  // the quick chips are for duties: what they added counts its own filters
  const addedOn = filterOn({ q, stage, type, project }) + Number(!!person);
  const search = <SearchField value={q} onChange={setQ} placeholder={mode === 'added' ? 'Search what you added: title, project, person, step' : 'Search duties: title, project, step, type, stage'} width="100%" />;
  const dayView = (day: string, duties: Duty[], close?: () => void, closeLabel?: string, planOnly = false) => (
    <DayView day={day} today={w?.today ?? day} duties={duties} plan={planOf(day)} personId={marks} mine={own} cats={cats} onOpen={onOpen} onPlan={onPlan}
      onClose={close} closeLabel={closeLabel} planOnly={planOnly} />
  );
  const title = mode === 'added' ? (mine ? 'Tasks I added to teams' : `Tasks ${data?.person?.name ?? 'they'} added to teams`)
    : group ? GROUP_TITLE[group] : mine ? 'My duties' : data?.person?.name ? `${data.person.name}'s duties` : 'Their duties';

  return (
    <WhoseDuty.Provider value={group ? groupPeople : null}>
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="h6" sx={{ fontWeight: 800 }}>
            {title}{span ? ` · ${span}` : ''}
          </Typography>
          {mode === 'added' && av && (
            <Typography variant="body2" color="text.secondary">
              {av.count ? `${av.count} with the team${av.late.length ? `, ${av.late.length} late` : ''}` : 'Nothing with the team in this time.'}
              {av.out.length ? ` · ${av.out.length} went out` : ''}
              {addedPeople.length ? ` · ${addedPeople.length} ${addedPeople.length === 1 ? 'person' : 'people'}` : ''}
            </Typography>
          )}
          {mode === 'duties' && t && (
            <Typography variant="body2" color="text.secondary">
              {t.count ? `${t.count} to do${t.late ? `, ${t.late} late` : ''}` : 'Nothing to do in this time.'}
              {/* the hours of it (owner, 2026-12-31): only what has a time; the rest is said, never guessed */}
              {t.count > 0 && !!t.minutes ? ` · ${hoursText(t.minutes)}${t.noTime ? ` (${t.noTime} without a time)` : ''}` : ''}
              {t.busiest.length > 0 && w?.kind !== 'today' ? ` · Busiest: ${t.busiest.map((b) => `${longDay(b.day)} (${b.count})`).join(', ')}` : ''}
              {group && data?.group ? ` · ${data.group.people.length} ${data.group.people.length === 1 ? 'person' : 'people'}` : ''}
            </Typography>
          )}
        </Box>
        {canPick && (
          <WhosePicker options={whoChoices} value={whoShown} onPick={(o) => setWho(o.value === meId ? '' : o.value)} />
        )}
      </Stack>

      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
        <ToggleButtonGroup exclusive size="small" value={shownWin} onChange={(_, v) => { if (isWindow(v)) setWindow(v); }} aria-label="Which time" sx={{ '& .MuiToggleButton-root': { textTransform: 'none', fontWeight: 700, px: 2 } }}>
          {(look === 'calendar' ? ['week', 'plan'] as TimeWindow[] : ['today', 'week', 'plan'] as TimeWindow[]).map((k) => <ToggleButton key={k} value={k}>{WINDOW_LABEL[k]}</ToggleButton>)}
        </ToggleButtonGroup>
        {mode === 'duties' && (
          <ToggleButtonGroup exclusive size="small" value={look} onChange={(_, v) => { if (v === 'list' || v === 'calendar') setLook(v); }} aria-label="See them as" sx={{ '& .MuiToggleButton-root': { textTransform: 'none', fontWeight: 700, px: 1.5 } }}>
            <ToggleButton value="list"><ViewListRoundedIcon sx={{ fontSize: 18, mr: 0.5 }} />List</ToggleButton>
            <ToggleButton value="calendar"><CalendarMonthRoundedIcon sx={{ fontSize: 18, mr: 0.5 }} />Calendar</ToggleButton>
          </ToggleButtonGroup>
        )}
        {/* the work they gave to the team (owner, 2027-01-02): pressed again, back to their duties */}
        <ToggleButton size="small" value="added" selected={mode === 'added'} onChange={() => setMode(mode === 'added' ? 'duties' : 'added')}
          sx={{ textTransform: 'none', fontWeight: 700, px: 1.5, borderRadius: 999 }} aria-label={mine ? 'Tasks I added to teams' : 'Tasks they added to teams'}>
          <AssignmentIndRoundedIcon sx={{ fontSize: 18, mr: 0.5 }} />{mine ? 'Tasks I added to teams' : 'Tasks they added'}
        </ToggleButton>
      </Stack>

      {/* the people the tasks went to, with their faces: one pressed shows theirs only */}
      {mode === 'added' && addedPeople.length > 0 && (
        <Stack direction="row" spacing={0.75} sx={{ overflowX: 'auto', pb: 0.5 }} aria-label="The people the tasks went to">
          <Chip label={`Everyone · ${added.length}`} onClick={() => setPerson('')} color={!person ? 'primary' : 'default'} variant={!person ? 'filled' : 'outlined'} sx={{ fontWeight: 700, flexShrink: 0 }} />
          {addedPeople.map(({ person: p, n }) => (
            <Chip key={p.id} onClick={() => setPerson(person === p.id ? '' : p.id)} color={person === p.id ? 'primary' : 'default'} variant={person === p.id ? 'filled' : 'outlined'}
              label={<StaffName name={`${p.name} · ${n}`} userId={p.id} photoUrl={p.photoUrl} size={20} variant="caption" />} sx={{ fontWeight: 700, flexShrink: 0, height: 32 }} />
          ))}
        </Stack>
      )}

      {/* on a phone the search is the bar's at the bottom; on a computer it is here */}
      {hasBar && <InPageBar search><Box sx={{ flex: 1, minWidth: 0 }}>{search}</Box></InPageBar>}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap flexWrap="wrap" alignItems={{ sm: 'center' }}>
        {!hasBar && <Box sx={{ flex: 1, minWidth: 200, maxWidth: 380 }}>{search}</Box>}
        {/* the project first: the team's design and creative work is made under different projects (owner, 2027-01-02) */}
        <TextField select size="small" label="Project" value={project} onChange={(e) => setProject(e.target.value)} sx={{ minWidth: 190 }}
          SelectProps={{ displayEmpty: true, renderValue: (v) => (!v ? 'All projects' : v === NO_PROJECT ? 'No project' : projects.find((p) => p.key === v)?.name ?? String(v)) }}
          InputLabelProps={{ shrink: true }}>
          <MenuItem value="">All projects</MenuItem>
          {projects.map((p) => <MenuItem key={p.key} value={p.key}>{p.name}{p.n ? ` · ${p.n}` : ''}</MenuItem>)}
          <MenuItem value={NO_PROJECT}>No project</MenuItem>
        </TextField>
        <Stack direction="row" spacing={1} sx={{ flex: { xs: 1, sm: 'none' } }}>
          <TextField select size="small" label="Stage of work" value={stage} onChange={(e) => setStage(e.target.value)} sx={{ minWidth: 170, flex: 1 }}>
            <MenuItem value="">Every stage</MenuItem>
            {DUTY_STAGES.map((st) => <MenuItem key={st.key} value={st.key}>{st.label}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Type of work" value={type} onChange={(e) => setType(e.target.value)} sx={{ minWidth: 150, flex: 1 }}>
            <MenuItem value="">Every type</MenuItem>
            {(meta.sections ?? []).map((x) => <MenuItem key={x.code} value={x.code}>{x.name}</MenuItem>)}
            <MenuItem value={NO_TYPE}>No type yet</MenuItem>
          </TextField>
        </Stack>
        {/* the quick chips: pressed on, pressed again off; several on show any of them */}
        {mode === 'duties' && (
          <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" role="group" aria-label="Quick filters: duties that are any of these">
            {QUICK_CHIPS.map((c) => {
              const pressed = quick.includes(c.key);
              return (
                <Chip key={c.key} label={c.label} title={c.hint} aria-pressed={pressed} color={pressed ? 'primary' : 'default'} variant={pressed ? 'filled' : 'outlined'}
                  onClick={() => setQuick(pressed ? quick.filter((k) => k !== c.key) : [...quick, c.key])} sx={{ fontWeight: 700, height: 32, fontSize: 14 }} />
              );
            })}
          </Stack>
        )}
        {(mode === 'added' ? addedOn : on) > 0 && <Button onClick={clear} sx={{ textTransform: 'none', fontWeight: 700, alignSelf: { xs: 'flex-start', sm: 'center' } }}>Clear</Button>}
      </Stack>
      {mode === 'duties' && t && on > 0 && (
        <Typography variant="body2" color="text.secondary">Showing {list.length + undated.length} of {t.count}</Typography>
      )}
      {mode === 'duties' && group === 'team' && data?.group && !data.group.people.length && (
        <Typography variant="body2" color="text.secondary">You lead no team yet: a team&apos;s leader is set on the team, in its record.</Typography>
      )}

      {err && <LoadError what="the duties" error={err} />}
      {!data && !err && <CardSkeleton count={3} height={64} />}
      {mode === 'added' ? (!av || plan === undefined ? (err ? null : <CardSkeleton count={3} height={80} />) : !plan ? (
        <Typography variant="body2" color="text.secondary">The tasks could not be read just now.</Typography>
      ) : !av.count && !av.out.length ? (
        <EmptyState icon={<AssignmentIndRoundedIcon />} title={addedOn ? 'Nothing matches' : 'Nothing added to the team in this time'}
          message={addedOn ? 'No task you added has those words, person, project, stage or type.' : 'Content you make and give to someone else to write or design shows here: late first, then by the day its next step is due.'}>
          {addedOn > 0 && <Button onClick={clear} sx={{ textTransform: 'none', fontWeight: 700 }}>Clear the search</Button>}
        </EmptyState>
      ) : (
        <Stack spacing={1}>
          {av.late.length > 0 && <Typography variant="overline" sx={{ fontWeight: 800, color: 'error.main' }}>Late · {av.late.length}</Typography>}
          {av.late.map(({ it, next }) => <AddedRow key={it.id} it={it} next={next} cats={cats} typeName={typeName} onOpen={onOpen} />)}
          {av.inside.length > 0 && <Typography variant="overline" sx={{ fontWeight: 800, color: 'text.secondary', pt: av.late.length ? 1 : 0 }}>Next steps in this time · {av.inside.length}</Typography>}
          {av.inside.map(({ it, next }) => <AddedRow key={it.id} it={it} next={next} cats={cats} typeName={typeName} onOpen={onOpen} />)}
          {av.undated.length > 0 && <Typography variant="overline" sx={{ fontWeight: 800, color: 'text.secondary', pt: 1 }}>No day yet · {av.undated.length}</Typography>}
          {av.undated.map(({ it, next }) => <AddedRow key={it.id} it={it} next={next} cats={cats} typeName={typeName} onOpen={onOpen} />)}
          {av.out.length > 0 && <Typography variant="overline" sx={{ fontWeight: 800, color: 'success.main', pt: 1 }}>Went out · {av.out.length}</Typography>}
          {av.out.map(({ it, next }) => <AddedRow key={it.id} it={it} next={next} cats={cats} typeName={typeName} onOpen={onOpen} />)}
        </Stack>
      )) : t && w && look === 'calendar' ? (
        <DutyCalendar list={list} undated={undated} from={w.from} to={w.to} today={w.today} cats={cats} onOpen={onOpen} renderDay={(day, duties) => dayView(day, duties)} />
      ) : t && w && (
        <>
          {w.kind === 'week' && (
            <Stack spacing={0.75}>
              {/* the strip slides into the past and the future; an older server: the week's seven days, as before */}
              {strip.state === 'none' ? (
                weekLoad.length === 7 && <DayStrip load={weekLoad} out={weekOut} today={w.today} picked={picked} onPick={setPicked} cats={cats} />
              ) : (
                <DayStrip load={stripDays} out={stripOut} today={w.today} picked={picked} onPick={setPicked} cats={cats} reading={!sd}
                  busy={strip.busy} failed={strip.failed} onMore={strip.more} jump={strip.jump} onToday={() => strip.jumpTo(w.today)} onView={onView} onSeen={strip.onSeen} />
              )}
              <ColourKey list={keyList} cats={cats} />
              {!picked && <Typography variant="caption" color="text.secondary">Slide for the days before and after. Press a day to see its plan and {own ? 'your' : 'their'} duties on it.</Typography>}
            </Stack>
          )}
          {w.kind === 'week' && picked ? dayView(picked, dayDuties(picked), () => setPicked(null), 'Whole week') : !list.length && !undated.length ? (on > 0 ? (
            <EmptyState icon={<SearchOffRoundedIcon />} title="Nothing matches" message="No duty in this time has those words, project, stage, type or quick filter.">
              <Button onClick={clear} sx={{ textTransform: 'none', fontWeight: 700 }}>Clear the search</Button>
            </EmptyState>
          ) : (
            <EmptyState icon={<ChecklistRoundedIcon />} title={w.kind === 'today' ? 'Nothing due today' : 'Nothing due in this time'}
              message="Items where this person writes, designs, approves or is tagged show here: late first, then by the day they are due." />
          )) : (
            <Stack spacing={1}>
              {list.map((d) => <DutyRow key={rowKey(d)} d={d} onOpen={onOpen} cats={cats} />)}
              {undated.length > 0 && (
                <>
                  <Typography variant="overline" sx={{ fontWeight: 800, color: 'text.secondary', pt: 1 }}>No due day yet · {undated.length}</Typography>
                  {undated.map((d) => <DutyRow key={rowKey(d)} d={d} onOpen={onOpen} cats={cats} />)}
                </>
              )}
            </Stack>
          )}
          {/* today: what goes out today for the team, under the duties */}
          {w.kind === 'today' && plan && (() => {
            const { out, planned } = planOfDay(plan.items, plan.planned, w.today, marks);
            return out.length + planned.length > 0 ? dayView(w.today, [], undefined, undefined, true) : null;
          })()}
        </>
      )}
    </Stack>
    </WhoseDuty.Provider>
  );
}
