import { useCallback, useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, ButtonBase, Chip, LinearProgress, MenuItem, Paper, Stack, Tab, Tabs, TextField, Tooltip, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import ViewKanbanRoundedIcon from '@mui/icons-material/ViewKanbanRounded';
import CalendarMonthRoundedIcon from '@mui/icons-material/CalendarMonthRounded';
import ChecklistRoundedIcon from '@mui/icons-material/ChecklistRounded';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import RepeatRoundedIcon from '@mui/icons-material/RepeatRounded';
import PlaylistAddRoundedIcon from '@mui/icons-material/PlaylistAddRounded';
import PostAddRoundedIcon from '@mui/icons-material/PostAddRounded';
import AssessmentRoundedIcon from '@mui/icons-material/AssessmentRounded';
import EditNoteRoundedIcon from '@mui/icons-material/EditNoteRounded';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import PersonAddAltRoundedIcon from '@mui/icons-material/PersonAddAltRounded';
import CloudUploadRoundedIcon from '@mui/icons-material/CloudUploadRounded';
import EventNoteRoundedIcon from '@mui/icons-material/EventNoteRounded';
import { api, errMsg } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import EmptyState from '../../components/EmptyState';
import LoadError from '../../components/LoadError';
import { PageHistoryButton } from '../../components/ActivityHistoryDrawer';
import MonthCalendar, { type CalendarItem } from '../../components/MonthCalendar';
import ResponsiveFilters, { countActive } from '../../components/ResponsiveFilters';
import SearchField from '../../components/SearchField';
import { CardSkeleton } from '../../components/Skeletons';
import StaffName from '../../components/StaffName';
import { InPageBar, useHasPageBar, useTabInView } from '../../components/pageBar/PageBar';
import { toast } from '../../components/toast';
import { usePageState } from '../../hooks/usePageState';
import { useRealtime } from '../../realtime/realtime';
import ContentItemDialog, { type Form as ItemForm } from './ContentItemDialog';
import ContentPlanDialog, { type Form as PlanForm } from './ContentPlanDialog';
import AddWorkMenu, { type AddWorkLine } from './AddWorkMenu';
import MonthlyPlanDialog from './MonthlyPlanDialog';
import PlanCount from './PlanCount';
import { AddMemberDialog, PositionDialog } from './PositionDialogs';
import DutiesView from './ContentDuties';
import TeamView from './ContentTeam';
import ReportsView from './ContentReports';
import { BoardView, Face } from './ContentBoard';
import { CoverThumb } from './ContentFiles';
import { BoxUploadDialog } from './ContentDayBox';
import { barCards, boardEntries, type BoardGroup } from './boardGroups';
import { NO_PROJECT, OUR_PROJECTS, projectMatches, projectOptions } from './contentProjects';
import { dayBars, monthPieces, tallyOf, type DayBar, type MonthTally, type Stage } from './calendarLook';
import {
  BOARD, STATUS_COLOR, anyLate, baht, cardMedia, categoryLook, countOfTitle, longDay, monthRange, planSeedOfDay, plansByPosition, repeatWords, shortDay,
  titleWithCount, todayBkk, type CategoryOption, type ContentItem, type ListResult, type Plan, type PlannedDay, type PlannerMeta, type Status,
} from './contentPlanner';

type View = 'board' | 'calendar' | 'duties' | 'team' | 'plans' | 'reports';
const VIEWS: { key: View; label: string; icon: ReactElement }[] = [
  { key: 'board', label: 'Board', icon: <ViewKanbanRoundedIcon fontSize="small" /> },
  { key: 'calendar', label: 'Calendar', icon: <CalendarMonthRoundedIcon fontSize="small" /> },
  { key: 'duties', label: 'My duties', icon: <ChecklistRoundedIcon fontSize="small" /> },
  { key: 'team', label: 'Team', icon: <GroupsRoundedIcon fontSize="small" /> },
  { key: 'plans', label: 'Repeat plans', icon: <RepeatRoundedIcon fontSize="small" /> },
  // the Marketing reports (owner, 2026-12-31): each section's and each person's work, late and why
  { key: 'reports', label: 'Reports', icon: <AssessmentRoundedIcon fontSize="small" /> },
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

type CalEntry = CalendarItem & { itemId: string; kind: 'publish' | 'copy' | 'design' | 'planned'; status: Status | null; category: string | null; late: boolean };

/** The dashes of a planned day whose card is not made yet, as a fill: the key's "Planned" look. */
const PLANNED_FILL = (hue: string) => `repeating-linear-gradient(135deg, ${alpha(hue, 0.55)} 0 3px, ${alpha(hue, 0.16)} 3px 6px)`;

/**
 * A day of the calendar as its colour bars (owner, 2027-01-02: "Colour bars with counts"): one bar a
 * category in its colour with how many go out that day, dashed while their cards are not made yet, a
 * red dot when some are late, a tick when all are out; the copy and design due under them when shown.
 */
function DayBars({ bars, due, dueLate, categories, dense, onBar }: {
  bars: DayBar[]; due: number; dueLate: boolean; categories: Map<string, CategoryOption>; dense: boolean;
  /**
   * A bar pressed opens what it counts, not the whole day (owner, 2027-01-02: "when I click on the
   * color ... it need to take me to its correct place where I press"): one card opens itself, several
   * open their list.
   */
  onBar?: (category: string, el: HTMLElement) => void;
}) {
  const max = dense ? 4 : 5;
  return (
    <Stack spacing={0.25} sx={{ mt: 0.25 }}>
      {bars.slice(0, max).map((b) => {
        const look = categoryLook(categories, b.category || null);
        const name = look.name || 'No category';
        const onlyPlanned = b.planned === b.n;
        const words = `${name}: ${b.n}${b.planned ? ` · ${b.planned} planned, card not made yet` : ''}${b.late ? ` · ${b.late} late` : ''}${b.published ? ` · ${b.published} published` : ''}`;
        return (
          <Tooltip key={b.category} title={words}>
            <ButtonBase disabled={!onBar} onClick={onBar ? (e) => { e.stopPropagation(); onBar(b.category, e.currentTarget); } : undefined}
              aria-label={`${words}${onBar ? (b.n === 1 ? ': open it' : ': open them') : ''}`} sx={{
              display: 'flex', alignItems: 'center', gap: 0.375, height: 18, px: 0.5, borderRadius: 0.75, minWidth: 0, width: '100%',
              fontSize: 10.5, fontWeight: 700, lineHeight: 1, justifyContent: dense ? 'center' : 'flex-start', fontFamily: 'inherit',
              transition: 'filter .12s', '&:hover': { filter: 'brightness(0.92)' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 1 },
              ...(onlyPlanned
                ? { border: '1.5px dashed', borderColor: look.color, bgcolor: alpha(look.color, 0.14), color: 'text.primary' }
                : { bgcolor: look.color, color: look.ink }),
            }}>
              {!dense && <Box component="span" sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</Box>}
              <Box component="span" sx={{ fontWeight: 800, flexShrink: 0 }}>{b.n}</Box>
              {b.late > 0 && <Box aria-hidden sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: 'error.main', border: '1px solid #fff', flexShrink: 0 }} />}
              {b.published === b.n && <CheckRoundedIcon aria-hidden sx={{ fontSize: 12, flexShrink: 0 }} />}
            </ButtonBase>
          </Tooltip>
        );
      })}
      {bars.length > max && <Typography variant="caption" color="text.secondary" sx={{ pl: 0.5, fontSize: 10.5, lineHeight: 1.2 }}>+{bars.length - max} more</Typography>}
      {due > 0 && (
        <Typography variant="caption" aria-label={`${due} copy or design due${dueLate ? ', some late' : ''}`}
          sx={{ display: 'flex', alignItems: 'center', gap: 0.25, pl: 0.25, fontSize: 10.5, lineHeight: 1.2, color: dueLate ? 'error.main' : 'text.secondary' }}>
          <EditNoteRoundedIcon sx={{ fontSize: 13 }} />{due}{dense ? '' : ' due'}
        </Typography>
      )}
    </Stack>
  );
}

/** What a figure of the month opens: a stage's pieces, or the late ones. */
type MonthOpen = Stage | 'late';
const OPEN_NAME: Record<MonthOpen, string> = {
  planned: 'Planned, card not made yet', making: 'Being made', approval: 'Waiting approval', approved: 'Approved', published: 'Published', late: 'Late',
};

/**
 * Where the month's work stands, above its calendar (owner, 2027-01-02: "so we can see the work status
 * and waht is in the plan"): how many pieces go out in it, one bar of them by stage, and the count of
 * each stage, late apart. Each figure opens the pieces it counts (the dashboard rule of 2026-11-10).
 */
function MonthStatus({ tally, month, onClick }: { tally: MonthTally; month: string; onClick: (open: MonthOpen, el: HTMLElement) => void }) {
  const stages: { key: Stage; label: string; hint: string; n: number; color: string; planned?: boolean }[] = [
    { key: 'planned', label: 'Planned', hint: 'card not made yet', n: tally.planned, color: '#90A4AE', planned: true },
    { key: 'making', label: 'Being made', hint: 'copy and design', n: tally.making, color: STATUS_COLOR.copy_ready },
    { key: 'approval', label: 'Waiting approval', hint: 'with the approver', n: tally.approval, color: STATUS_COLOR.waiting_approval },
    { key: 'approved', label: 'Approved', hint: 'ready to go out', n: tally.approved, color: STATUS_COLOR.approved },
    { key: 'published', label: 'Published', hint: 'out', n: tally.published, color: STATUS_COLOR.published },
  ];
  const share = (n: number) => `${Math.round((n / Math.max(1, tally.total)) * 100)}%`;
  return (
    <Paper variant="outlined" component="section" aria-label={`Where the work of ${MONTH_LABEL(month)} stands`} sx={{ p: 1.5, borderRadius: 2 }}>
      <Stack direction="row" alignItems="baseline" spacing={1} flexWrap="wrap" useFlexGap>
        <Typography variant="overline" sx={{ fontWeight: 800, color: 'text.secondary', lineHeight: 1.6 }}>The plan · {MONTH_LABEL(month)}</Typography>
        <Typography variant="h6" sx={{ fontWeight: 800 }}>{tally.total}</Typography>
        <Typography variant="caption" color="text.secondary">
          {tally.total ? `piece${tally.total === 1 ? '' : 's'} go out this month` : 'Nothing goes out this month yet'}
        </Typography>
        {tally.late > 0 && <Chip size="small" color="error" label={`${tally.late} late`} onClick={(e) => onClick('late', e.currentTarget)} aria-label={`${tally.late} late: open them`} sx={{ height: 20, fontWeight: 700 }} />}
      </Stack>
      {tally.total > 0 && (
        <>
          <Box role="img" aria-label={stages.filter((s) => s.n).map((s) => `${s.label} ${s.n}`).join(', ')}
            sx={{ display: 'flex', height: 10, borderRadius: 5, overflow: 'hidden', bgcolor: 'action.hover', mt: 1 }}>
            {stages.filter((s) => s.n).map((s) => (
              <Box key={s.key} sx={{ width: share(s.n), minWidth: 4, ...(s.planned ? { backgroundImage: PLANNED_FILL(s.color) } : { bgcolor: s.color }) }} />
            ))}
          </Box>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(3, minmax(0, 1fr))', sm: 'repeat(5, minmax(0, 1fr))' }, gap: 1.25, mt: 1.25 }}>
            {stages.map((s) => (
              <ButtonBase key={s.key} disabled={!s.n} onClick={(e) => onClick(s.key, e.currentTarget)} aria-label={`${s.label}: ${s.n}${s.n ? ', open them' : ''}`}
                sx={{
                  display: 'block', textAlign: 'left', borderRadius: 1, borderLeft: '3px solid', borderColor: s.color, pl: 1, py: 0.25, minWidth: 0,
                  ...(s.planned ? { borderLeftStyle: 'dashed' } : {}), '&:hover': { bgcolor: 'action.hover' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' },
                }}>
                <Typography variant="h6" sx={{ fontWeight: 800, lineHeight: 1.15, color: s.n ? 'text.primary' : 'text.disabled' }}>{s.n}</Typography>
                <Typography variant="caption" sx={{ display: 'block', fontWeight: 700, lineHeight: 1.2 }} noWrap>{s.label}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.2 }} noWrap>{s.hint}</Typography>
              </ButtonBase>
            ))}
          </Box>
        </>
      )}
    </Paper>
  );
}

/**
 * The Creation & Posting Calendar (owner, 2027-01-01: "every category need to have different color"):
 * each day a piece goes out, in its category's colour; the days of the repeat plans whose cards are not
 * made yet, dashed in theirs; the copy and design due days when asked for.
 */
function CalendarView({ items, planned, month, setMonth, onOpen, onPlan, onCategory, onNewItem, onNewPlan, phone, categories, onReload }: {
  items: ContentItem[]; planned: PlannedDay[]; month: string; setMonth: (m: string) => void; onOpen: (id: string) => void; onPlan: (planId: string) => void;
  onCategory: (code: string) => void; phone: boolean; categories: Map<string, CategoryOption>;
  /** Read every card again: files were added to a bar's cards. */
  onReload: () => void;
  /** New content, or a new repeat plan, opened with the day filled in (owner, 2027-01-01). */
  onNewItem: (seed: Partial<ItemForm>) => void; onNewPlan: (seed: Partial<PlanForm>) => void;
}) {
  // the day pressed, and its cell for the menu to open beside
  const [dayMenu, setDayMenu] = useState<{ day: string; el: HTMLElement | null } | null>(null);
  // a colour bar pressed: that category's pieces of that day, and the one upload for all of them
  const [barMenu, setBarMenu] = useState<{ day: string; category: string; el: HTMLElement } | null>(null);
  const [uploadFor, setUploadFor] = useState<BoardGroup<ContentItem> | null>(null);
  const openBar = (day: string, category: string, el: HTMLElement) => {
    const { cards, plans } = barCards(items, planned, day, category);
    // one piece: straight to it
    if (cards.length + plans.length === 1) { if (cards.length) onOpen(cards[0].id); else onPlan(plans[0].planId); return; }
    setBarMenu({ day, category, el });
  };
  // on a phone a day's cell has room for two names: the due days are in the day's sheet, one tap away
  const [showDue, setShowDue] = usePageState('content.calendarDue', !phone);
  const { from, to } = monthRange(month);
  const all = useMemo(() => {
    const out: CalEntry[] = [];
    for (const it of items) {
      // the day it goes out shows its cover where a cell has room for it: not on a phone
      const cover = !phone && (cardMedia(it.attachments).cover || it.canvaUrl) ? <CoverThumb it={it} size={16} /> : undefined;
      const look = it.category ? categoryLook(categories, it.category, { color: it.categoryColor, ink: it.categoryInk }) : null;
      if (it.publishDay) out.push({
        id: `p:${it.id}`, itemId: it.id, kind: 'publish', status: it.status, date: it.publishDay, category: it.category || null, late: anyLate(it),
        label: `${it.status === 'published' ? '✓ ' : ''}${it.title}`, sub: `${it.categoryName} · ${it.statusLabel}${it.publishTime ? ` · ${it.publishTime}` : ''}`,
        color: tone(it.status), hue: look?.color, ink: look?.ink, avatar: cover,
      });
      if (it.copyDueOn && (it.status === 'draft' || it.status === 'changes_asked')) out.push({ id: `c:${it.id}`, itemId: it.id, kind: 'copy', status: it.status, category: it.category || null, late: it.late.copy, date: it.copyDueOn, label: `Copy · ${it.title}`, sub: it.late.copy ? 'Copy late' : 'Copy due', color: it.late.copy ? 'error' : 'default' });
      if (it.designDueOn && ['draft', 'copy_ready', 'changes_asked'].includes(it.status)) out.push({ id: `d:${it.id}`, itemId: it.id, kind: 'design', status: it.status, category: it.category || null, late: it.late.design, date: it.designDueOn, label: `Design · ${it.title}`, sub: it.late.design ? 'Design late' : 'Design due', color: it.late.design ? 'error' : 'default' });
    }
    // a repeat plan's day before its card is made (three weeks ahead): the whole month's plan shows now
    for (const d of planned) {
      const look = categoryLook(categories, d.category);
      out.push({ id: `x:${d.planId}:${d.day}`, itemId: d.planId, kind: 'planned', status: null, category: d.category || null, late: false, date: d.day, label: d.title, sub: `${look.name} · planned ${d.time} · its card is made three weeks before`, hue: look.color, ink: look.ink, planned: true });
    }
    return out;
  }, [items, planned, phone, categories]);
  const entries = useMemo(() => (showDue ? all : all.filter((e) => e.kind === 'publish' || e.kind === 'planned')), [all, showDue]);
  // the colours of this month, for the key under the calendar: each opens its category
  const key = useMemo(() => {
    const seen = new Map<string, number>();
    for (const it of items) if (it.category && it.publishDay && it.publishDay >= from && it.publishDay <= to) seen.set(it.category, (seen.get(it.category) ?? 0) + 1);
    for (const d of planned) if (d.day >= from && d.day <= to) seen.set(d.category, (seen.get(d.category) ?? 0) + 1);
    return [...categories.values()].filter((c) => seen.has(c.code)).map((c) => ({ ...categoryLook(categories, c.code), code: c.code, n: seen.get(c.code)! }));
  }, [items, planned, categories, from, to]);

  // where the month's work stands (owner, 2027-01-02: "so we can see the work status and waht is in the plan"):
  // each figure is the length of the list it opens
  const pieces = useMemo(() => monthPieces(items.map((it) => ({ it, status: it.status, publishDay: it.publishDay, late: anyLate(it) })), planned, from, to), [items, planned, from, to]);
  const tally = useMemo(() => tallyOf(pieces), [pieces]);
  const [monthOpen, setMonthOpen] = useState<{ open: MonthOpen; el: HTMLElement } | null>(null);
  // a day as its colour bars with counts (owner, 2027-01-02: "Colour bars with counts")
  const renderDay = (day: string, list: CalendarItem[]) => {
    const es = list as CalEntry[];
    const goes = es.filter((e) => e.kind === 'publish' || e.kind === 'planned');
    const due = es.filter((e) => e.kind === 'copy' || e.kind === 'design');
    return (
      <DayBars bars={dayBars(goes.map((e) => ({ category: e.category, status: e.status, planned: e.kind === 'planned', late: e.late })))}
        due={due.length} dueLate={due.some((e) => e.late)} categories={categories} dense={phone} onBar={(category, el) => openBar(day, category, el)} />
    );
  };

  // the money: what this month's posts cost, by category (owner: "if there is any budget involved show it")
  const spend = useMemo(() => {
    const inMonth = items.filter((i) => i.status !== 'cancelled' && i.budget != null && i.publishDay && i.publishDay >= from && i.publishDay <= to);
    const by = new Map<string, number>();
    for (const i of inMonth) by.set(i.category, (by.get(i.category) ?? 0) + (i.budget ?? 0));
    return { total: inMonth.reduce((s, i) => s + (i.budget ?? 0), 0), count: inMonth.length, by: [...by.entries()].sort((a, b) => b[1] - a[1]) };
  }, [items, from, to]);

  // saved before anyone chose the day it goes out: on no day of any month, so they are listed above
  // the calendar, never lost (owner, 2026-12-31: a part-filled item must show in the Calendar view)
  const undated = useMemo(() => items.filter((i) => !i.publishDay && i.status !== 'cancelled' && i.status !== 'published'), [items]);

  return (
    <Stack spacing={1.5}>
      <MonthStatus tally={tally} month={month} onClick={(open, el) => setMonthOpen({ open, el })} />
      {monthOpen && (() => {
        const { open } = monthOpen;
        const work: AddWorkLine[] = open === 'planned'
          ? pieces.planned.map((d) => {
            const look = categoryLook(categories, d.category);
            return { key: `x:${d.planId}:${d.day}`, label: d.title, sub: `${shortDay(d.day)} · ${look.name} · planned ${d.time} · card not made yet`, color: look.color, planned: true, onClick: () => onPlan(d.planId) };
          })
          : pieces[open].map(({ it }) => {
            const look = categoryLook(categories, it.category, { color: it.categoryColor, ink: it.categoryInk });
            return {
              key: `i:${it.id}`, label: it.title, color: it.category ? look.color : undefined, onClick: () => onOpen(it.id),
              sub: `${it.publishDay ? shortDay(it.publishDay) : ''} · ${it.categoryName} · ${it.statusLabel}${anyLate(it) ? ' · late' : ''}`,
            };
          });
        return (
          <AddWorkMenu open anchorEl={monthOpen.el} onClose={() => setMonthOpen(null)} title={`${OPEN_NAME[open]} · ${MONTH_LABEL(month)}`}
            subtitle={`${work.length} piece${work.length === 1 ? '' : 's'}, by the day it goes out`} actions={[]} work={work} workEmpty="None this month." />
        );
      })()}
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
                <Typography variant="caption" sx={{ width: 110, flexShrink: 0 }} noWrap>{cat ? categories.get(cat)?.name ?? cat : 'No category yet'}</Typography>
                <Box sx={{ flex: 1, height: 8, borderRadius: 4, bgcolor: 'action.hover', overflow: 'hidden' }}>
                  <Box sx={{ width: `${Math.max(4, (n / spend.total) * 100)}%`, height: '100%', bgcolor: 'secondary.main', borderRadius: 4 }} />
                </Box>
                <Typography variant="caption" sx={{ fontWeight: 700, width: 80, textAlign: 'right' }}>{baht(n)}</Typography>
              </Stack>
            ))}
          </Stack>
        )}
      </Paper>

      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Chip size="small" label="Goes out: its category's colour" color="primary" />
        <Chip size="small" label="Planned: card not made yet" variant="outlined" sx={{ borderStyle: 'dashed', borderWidth: 1.5, bgcolor: 'action.hover' }} />
        <Chip size="small" label="Copy / design due" variant={showDue ? 'filled' : 'outlined'} onClick={() => setShowDue(!showDue)} aria-pressed={showDue}
          icon={<EditNoteRoundedIcon />} sx={{ fontWeight: 700 }} />
        <Typography variant="caption" color="text.secondary">{showDue ? 'Due days on the calendar' : 'Due days: tap a day'}</Typography>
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

      <MonthCalendar month={month} onMonthChange={setMonth} items={entries} perDay={phone ? 2 : 3} dense={phone} todayLabel="Today" renderDay={renderDay}
        // on a phone a day is one place for a finger: its chips are two letters wide, so the day opens, with all its work in the menu
        onItemClick={phone ? undefined : (c) => (c.id.startsWith('x:') ? onPlan(c.id.split(':')[1]) : onOpen(c.id.slice(2)))}
        // a day's work opens when its date is pressed, not as a list of the whole month under the calendar
        // (owner, 2027-01-02: "no need to show the full list only we can choose and it will open when we click on the date")
        onDayClick={(day, el) => setDayMenu({ day, el })} dayActionLabel="see its work, add work or open its repeat plans"
        emptyHint="Nothing goes out or falls due this month." />

      {dayMenu && (() => {
        const { day } = dayMenu;
        const past = day < todayBkk();
        // what goes out that day, the repeat plans' cards first, then the plans' days whose cards are not made yet
        const thatDay = items.filter((it) => it.publishDay === day)
          .sort((a, b) => Number(!a.planId) - Number(!b.planId) || (a.publishTime ?? '').localeCompare(b.publishTime ?? ''));
        const work: AddWorkLine[] = [
          ...thatDay.map((it) => {
            const look = categoryLook(categories, it.category, { color: it.categoryColor, ink: it.categoryInk });
            return {
              key: `i:${it.id}`, label: it.title, color: it.category ? look.color : undefined, onClick: () => onOpen(it.id),
              // its cover, as the list under the calendar had it (owner, 2026-12-31: every uploaded file shows)
              cover: <CoverThumb it={it} size={32} />,
              sub: `${it.categoryName} · ${it.statusLabel}${it.publishTime ? ` · ${it.publishTime}` : ''}${it.planId ? ' · repeat plan' : ''}`,
            };
          }),
          ...planned.filter((d) => d.day === day).map((d) => ({
            key: `x:${d.planId}`, label: d.title, sub: `${categoryLook(categories, d.category).name} · planned ${d.time} · card not made yet`,
            color: categoryLook(categories, d.category).color, planned: true, onClick: () => onPlan(d.planId),
          })),
          // the copy and design that fall due that day, with the day each goes out: the day's sheet is where they are read
          ...all.filter((e) => e.date === day && (e.kind === 'copy' || e.kind === 'design')).map((e) => {
            const it = items.find((i) => i.id === e.itemId);
            const look = it?.category ? categoryLook(categories, it.category, { color: it.categoryColor, ink: it.categoryInk }) : null;
            return { key: e.id, label: e.label, color: look?.color, onClick: () => onOpen(e.itemId), sub: `${e.sub}${it?.publishDay ? ` · goes out ${shortDay(it.publishDay)}` : ''}` };
          }),
        ];
        return (
          <AddWorkMenu open anchorEl={dayMenu.el} onClose={() => setDayMenu(null)} title={longDay(day)}
            subtitle={past ? 'A day gone by' : day === todayBkk() ? 'Today' : undefined}
            actions={[
              { key: 'item', label: 'New content on this day', icon: <PostAddRoundedIcon />, onClick: () => onNewItem({ publishAt: `${day}T10:00` }) },
              {
                key: 'plan', label: 'New repeat plan from this day', icon: <RepeatRoundedIcon />,
                onClick: () => onNewPlan(planSeedOfDay(day)), disabled: past ? 'A repeat plan starts today or later' : undefined,
              },
            ]}
            work={work} workTitle={`On this day${work.length ? ` · ${work.length}` : ''}`} workEmpty="Nothing goes out or falls due this day, and no repeat plan falls on it." />
        );
      })()}

      {barMenu && (() => {
        const { day, category } = barMenu;
        const { cards, plans } = barCards(items, planned, day, category);
        const name = categoryLook(categories, category || null).name || 'No category';
        const n = cards.length + plans.length;
        const group = cards.length ? (boardEntries(cards, 1)[0] as { kind: 'group'; group: BoardGroup<ContentItem> } | undefined)?.group ?? null : null;
        const canUpload = !!group && group.items.some((i) => i.status !== 'published' && i.status !== 'cancelled');
        const work: AddWorkLine[] = [
          ...(group?.items ?? cards).map((it) => ({
            key: `i:${it.id}`, label: it.project || it.title, color: categoryLook(categories, it.category, { color: it.categoryColor, ink: it.categoryInk }).color,
            cover: <CoverThumb it={it} size={32} />, onClick: () => onOpen(it.id),
            sub: `${it.statusLabel}${it.publishTime ? ` · ${it.publishTime}` : ''}${it.files ? ` · ${it.files} file${it.files === 1 ? '' : 's'}` : ' · no file yet'}${anyLate(it) ? ' · late' : ''}`,
          })),
          ...plans.map((d) => ({
            key: `x:${d.planId}`, label: d.title, sub: `planned ${d.time} · card not made yet`,
            color: categoryLook(categories, d.category).color, planned: true, onClick: () => onPlan(d.planId),
          })),
        ];
        return (
          <AddWorkMenu open anchorEl={barMenu.el} onClose={() => setBarMenu(null)} title={`${name} · ${longDay(day)}`}
            subtitle={`${n} piece${n === 1 ? '' : 's'}${cards.length ? `, ${cards.filter((c) => c.files > 0).length} of ${cards.length} with files` : ''}`}
            actions={[
              ...(canUpload ? [{ key: 'upload', label: `Upload files for all ${group!.items.length}`, icon: <CloudUploadRoundedIcon />, onClick: () => setUploadFor(group) }] : []),
              { key: 'day', label: 'Everything on this day', icon: <EventNoteRoundedIcon />, onClick: () => setDayMenu({ day, el: barMenu.el }) },
            ]}
            work={work} workTitle={`${name} · ${n}`} workEmpty="Nothing of this colour on this day." />
        );
      })()}
      {uploadFor && <BoxUploadDialog group={uploadFor} phone={phone} onClose={() => setUploadFor(null)} onDone={onReload} />}

      {key.length > 0 && (
        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap aria-label="Colours: the categories of this month">
          {key.map((c) => (
            <Chip key={c.code} size="small" label={`${c.name} · ${c.n}`} onClick={() => onCategory(c.code)}
              sx={{ bgcolor: c.color, color: c.ink, fontWeight: 700, height: 22, '&:hover': { bgcolor: c.color, filter: 'brightness(0.92)' } }} />
          ))}
        </Stack>
      )}

    </Stack>
  );
}

/**
 * The repeat plans under the position each belongs to (owner, 2027-01-01: "set recurring task under
 * each position related to the content"), each in its category's colour; the monthly plan loads from here.
 * Each card's − / + changes how many one card is (owner, 2027-01-02: "increase or decrease according to
 * plan"), for its writer or a manager: its next cards carry the new amount.
 */
function PlansView({ meta, meId, tick, onChanged, categories }: {
  meta: PlannerMeta; meId: string; tick: number; onChanged: () => void; categories: Map<string, CategoryOption>;
}) {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [err, setErr] = useState('');
  const [edit, setEdit] = useState<Plan | 'new' | null>(null);
  const [monthly, setMonthly] = useState(false);
  const [mine, setMine] = useState(0);
  const load = useCallback(() => {
    api.get<{ plans: Plan[] }>('/marketing-content/plans').then((r) => { setPlans(r.data.plans); setErr(''); }).catch((e) => setErr(errMsg(e)));
  }, []);
  useEffect(() => { load(); }, [load, tick, mine]);
  const groups = useMemo(() => plansByPosition(plans ?? [], meta.sections, meta.roles), [plans, meta.sections, meta.roles]);
  const holder = (id: string | null) => (id ? meta.people.find((p) => p.id === id) ?? null : null);
  const [saving, setSaving] = useState<string | null>(null);
  const mayChange = (p: Plan) => !!meta.viewerLeads || p.ownerId === meId;
  const setCount = async (p: Plan, n: number) => {
    const title = titleWithCount(p.title, n);
    setSaving(p.id);
    // shown at once; the server's answer (or its refusal) follows
    setPlans((ps) => ps?.map((x) => (x.id === p.id ? { ...x, title } : x)) ?? ps);
    try {
      await api.patch(`/marketing-content/plans/${p.id}`, { title });
      onChanged();
    } catch (e) {
      setPlans((ps) => ps?.map((x) => (x.id === p.id ? { ...x, title: p.title } : x)) ?? ps);
      toast.error(errMsg(e));
    } finally { setSaving(null); }
  };

  return (
    <Stack spacing={1.5}>
      <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} spacing={1}>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>The same kind of work every week or month, under the position it belongs to: its cards come onto the board by themselves, three weeks ahead.</Typography>
        <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
          {meta.canLoadPlan && (
            <Button variant="contained" startIcon={<PlaylistAddRoundedIcon />} onClick={() => setMonthly(true)} sx={{ textTransform: 'none', fontWeight: 700 }}>Load the monthly plan</Button>
          )}
          <Button variant="outlined" startIcon={<AddRoundedIcon />} onClick={() => setEdit('new')} sx={{ textTransform: 'none', fontWeight: 700 }}>New plan</Button>
        </Stack>
      </Stack>
      {err && <LoadError what="the repeat plans" error={err} onRetry={load} />}
      {!plans && !err && <CardSkeleton count={2} height={110} />}
      {plans && !plans.length && <EmptyState icon={<RepeatRoundedIcon />} title="No repeat plans yet" message={meta.canLoadPlan ? 'Load the monthly plan, or make one: e.g. a project spotlight every Monday and Thursday at 10:00.' : 'e.g. a project spotlight every Monday and Thursday at 10:00, copy due 3 days before.'} onCreate={() => setEdit('new')} createLabel="New plan" />}
      {groups.map((g) => {
        const h = holder(g.holderId);
        return (
          <Box key={g.role ?? 'none'} component="section" aria-label={g.name}>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75 }}>
              <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>{g.name}</Typography>
              {g.role && (h ? <StaffName name={h.name} userId={h.id} photoUrl={h.photoUrl} size={22} variant="caption" /> : <Chip size="small" variant="outlined" label="Open" sx={{ height: 20, fontSize: 11 }} />)}
              <Typography variant="caption" color="text.secondary">{g.plans.length} plan{g.plans.length === 1 ? '' : 's'}</Typography>
            </Stack>
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))' } }}>
              {g.plans.map((p) => {
                const look = categoryLook(categories, p.category);
                return (
                  <Paper key={p.id} variant="outlined" role="button" tabIndex={0} onClick={() => setEdit(p)} onKeyDown={(e) => { if (e.key === 'Enter') setEdit(p); }}
                    sx={{ p: 1.5, borderRadius: 2, cursor: 'pointer', opacity: p.active ? 1 : 0.65, borderLeft: `5px solid ${look.color}`, '&:hover': { boxShadow: 2 } }}>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <RepeatRoundedIcon color={p.active ? 'primary' : 'disabled'} />
                      <Typography variant="subtitle2" sx={{ fontWeight: 800, flex: 1, minWidth: 0 }} noWrap>{p.title}</Typography>
                      {mayChange(p) && <PlanCount compact value={countOfTitle(p.title)} onChange={(n) => void setCount(p, n)} disabled={saving === p.id} what={p.title} />}
                      <Chip size="small" label={p.active ? 'On' : 'Paused'} color={p.active ? 'success' : 'default'} sx={{ fontWeight: 700 }} />
                    </Stack>
                    <Typography variant="body2" sx={{ mt: 0.5, fontWeight: 600 }}>{repeatWords(p)}</Typography>
                    <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.25 }}>
                      <Chip size="small" label={look.name || p.category} sx={{ bgcolor: look.color, color: look.ink, fontWeight: 700, height: 20, fontSize: 11 }} />
                      <Typography variant="caption" color="text.secondary">
                        copy {p.copyLeadDays} days before · design {p.designLeadDays} days before{p.budget != null ? ` · ${baht(p.budget)} each` : ''}
                      </Typography>
                    </Stack>
                    {p.active && p.next.length > 0 && <Typography variant="caption" display="block" sx={{ mt: 0.5 }}>Next: {p.next.map(shortDay).join(', ')}</Typography>}
                    <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 1 }}>
                      <Face p={p.owner} title="Writes the copy" />
                      <Face p={p.designer} title="Makes the design" />
                      <Face p={p.approver} title="Approves it" />
                      <Box sx={{ flex: 1 }} />
                      <Typography variant="caption" color="text.secondary">{p.items} made so far</Typography>
                    </Stack>
                  </Paper>
                );
              })}
            </Box>
          </Box>
        );
      })}
      {edit && <ContentPlanDialog plan={edit === 'new' ? null : edit} meta={meta} meId={meId} onClose={() => setEdit(null)}
        onSaved={() => { setEdit(null); setMine((n) => n + 1); onChanged(); }} />}
      {monthly && <MonthlyPlanDialog meta={meta} onClose={() => setMonthly(false)} onLoaded={() => { setMine((n) => n + 1); onChanged(); }} />}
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
  // the project the work is made under (owner, 2027-01-02: "add projects filter or all projects - very important")
  const [project, setProject] = usePageState('content.project', '');
  const [month, setMonth] = usePageState('content.month', () => todayBkk().slice(0, 7), { url: 'month' });
  const [who, setWho] = usePageState('content.dutiesOf', '');
  // the item open is a step: Back closes it, and Back from a page opened out of it finds it open
  const [open, setOpen, setOpenHere] = usePageState<{ id: string | null; seed?: Partial<ItemForm> } | null>('content.open', null, { step: true });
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
  // '+ Team member' and '+ Position' (owner, 2027-01-01: "add option to add new team member and position to here")
  const [teamAdd, setTeamAdd] = useState<'member' | 'position' | null>(null);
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
  const categories = useMemo(() => new Map((meta?.categories ?? []).map((c) => [c.code, c])), [meta]);
  // the repeat plans' days whose cards are not made yet, for the month on the calendar
  const [planned, setPlanned] = useState<PlannedDay[]>([]);
  useEffect(() => {
    if (shownView !== 'calendar') return;
    let live = true;
    api.get<{ days: PlannedDay[] }>('/marketing-content/plans/days', { params: range })
      .then((r) => { if (live) setPlanned(r.data.days); })
      .catch(() => { if (live) setPlanned([]); }); // an older server: the calendar shows the cards only
    return () => { live = false; };
  }, [shownView, range, tick]);
  const shownPlanned = useMemo(() => {
    const needle = q.trim().toLowerCase();
    // a plan's day has no person, channel, status or project yet: with one of those filters on it is not shown
    if (channel || personId || status || project) return [];
    return planned.filter((d) => (!category || d.category === category) && (!needle || d.title.toLowerCase().includes(needle)));
  }, [planned, q, category, channel, personId, status, project]);
  // a repeat plan opened where it was pressed (a calendar day, a position), or a new one filled in: a form, so plain state
  const [planBox, setPlanBox] = useState<{ plan: Plan | null; seed?: Partial<PlanForm> } | null>(null);
  const openPlan = useCallback((id: string) => {
    api.get<{ plans: Plan[] }>('/marketing-content/plans')
      .then((r) => { const p = r.data.plans.find((x) => x.id === id); if (p) setPlanBox({ plan: p }); else setErr('That repeat plan is not there any more'); })
      .catch((e) => setErr(errMsg(e)));
  }, []);
  const items = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (list?.items ?? []).filter((it) => {
      if (needle && !`${it.title} ${it.project ?? ''} ${it.copyText}`.toLowerCase().includes(needle)) return false;
      if (category && it.category !== category) return false;
      if (channel && !it.channels.includes(channel)) return false;
      if (personId && ![it.owner?.id, it.designer?.id, it.approver?.id].includes(personId)) return false;
      if (status ? it.status !== status : it.status === 'cancelled') return false;
      if (!projectMatches(it.project, project)) return false;
      return true;
    });
  }, [list, q, category, channel, personId, status, project]);
  // the company's projects and any other of the month's work, A to Z; the one chosen stays a choice
  const projects = useMemo(() => {
    const o = projectOptions((list?.items ?? []).filter((it) => it.status !== 'cancelled').map((it) => it.project), OUR_PROJECTS);
    if (project && project !== NO_PROJECT && !o.some((x) => x.key === project)) o.push({ key: project, name: project, n: 0 });
    return o;
  }, [list, project]);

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

  const filtersOn = countActive(category, channel, personId, status, project);
  const clearFilters = () => { setCategory(''); setChannel(''); setPersonId(''); setStatus(''); setProject(''); };
  const withFilters = shownView === 'board' || shownView === 'calendar';
  const setView = (v: View) => setViewRaw(v);

  const filterControls = meta && (
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: { md: 1.5 } }}>
      {!hasBar && <SearchField value={q} onChange={setQ} placeholder="Search titles, projects, copy" width={280} />}
      <TextField select size="small" label="Project" value={project} onChange={(e) => setProject(e.target.value)} sx={{ minWidth: 190 }}
        SelectProps={{ displayEmpty: true, renderValue: (v) => (!v ? 'All projects' : v === NO_PROJECT ? 'No project' : projects.find((x) => x.key === v)?.name ?? String(v)) }}
        InputLabelProps={{ shrink: true }}>
        <MenuItem value="">All projects</MenuItem>
        {projects.map((x) => <MenuItem key={x.key} value={x.key}>{x.name}{x.n ? ` · ${x.n}` : ''}</MenuItem>)}
        <MenuItem value={NO_PROJECT}>No project</MenuItem>
      </TextField>
      <TextField select size="small" label="Category" value={category} onChange={(e) => setCategory(e.target.value)} sx={{ minWidth: 170 }}>
        <MenuItem value="">All categories</MenuItem>
        {meta.categories.map((c) => (
          <MenuItem key={c.code} value={c.code}>
            <Box aria-hidden sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: c.color ?? 'action.disabled', mr: 1, flexShrink: 0 }} />{c.name}
          </MenuItem>
        ))}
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
        onLocal={replace} onSaved={changed} onReload={reload} />;
  } else if (shownView === 'calendar') {
    body = <CalendarView items={items} planned={shownPlanned} month={month} setMonth={setMonth} onOpen={(id) => setOpen({ id })} phone={phone} categories={categories} onReload={reload}
      onPlan={openPlan} onCategory={(c) => setCategory(category === c ? '' : c)}
      onNewItem={(seed) => setOpen({ id: null, seed })} onNewPlan={(seed) => setPlanBox({ plan: null, seed })} />;
  } else if (shownView === 'duties') {
    body = <DutiesView meta={meta} meId={meId} tick={tick} onOpen={(id) => setOpen({ id })} onPlan={openPlan} who={who} setWho={setWho} />;
  } else if (shownView === 'team') {
    body = <TeamView meta={meta} meId={meId} month={month} tick={tick} onOpen={(id) => setOpen({ id })} onDuties={(id) => { setWho(id === meId ? '' : id); setView('duties'); }}
      onBoard={(id, s) => { setPersonId(id); setStatus(s); setView('board'); }} onChanged={() => { loadMeta(); reload(); }}
      onNewItem={(seed) => setOpen({ id: null, seed })} onNewPlan={(seed) => setPlanBox({ plan: null, seed })} onOpenPlan={(p) => setPlanBox({ plan: p })}
      onAdd={hasBar ? setTeamAdd : undefined} />;
  } else if (shownView === 'reports') {
    body = <ReportsView meta={meta} onOpen={(id) => setOpen({ id })} />;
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
            <Box ref={barTabs} sx={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 0.5 }}>
              {/* Activities: who opened the planner and what they did (owner, 2027-01-02, left of the tabs) */}
              <PageHistoryButton />
              {tabs}
              {loading && list && <LinearProgress sx={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 2 }} aria-label="Loading" />}
            </Box>
          </InPageBar>
        </>
      ) : (
        <>
          <Box sx={{ borderBottom: 1, borderColor: 'divider', mb: 2, position: 'sticky', top: 0, zIndex: 2, bgcolor: 'background.default', display: 'flex', alignItems: 'center' }}>
            {tabs}
            <Box sx={{ flexShrink: 0, pl: 1 }}><PageHistoryButton /></Box>
            {meta?.canAddPositions && (
              <Stack direction="row" spacing={0.5} sx={{ flexShrink: 0, pl: 1 }}>
                <Button size="small" startIcon={<PersonAddAltRoundedIcon />} onClick={() => setTeamAdd('member')} sx={{ textTransform: 'none', fontWeight: 700 }}>Team member</Button>
                <Button size="small" startIcon={<AddRoundedIcon />} onClick={() => setTeamAdd('position')} sx={{ textTransform: 'none', fontWeight: 700 }}>Position</Button>
              </Stack>
            )}
            {loading && list && <LinearProgress sx={{ position: 'absolute', left: 0, right: 0, bottom: -1, height: 2 }} aria-label="Loading" />}
          </Box>
          {withFilters && meta && <ResponsiveFilters activeCount={filtersOn} onClear={clearFilters}>{filterControls}</ResponsiveFilters>}
        </>
      )}

      {list?.more && <Alert severity="info" sx={{ mb: 1.5 }}>Showing the first 1,500 items. Narrow the month or the filters.</Alert>}
      <Box id="content-view" role="tabpanel" aria-labelledby={`content-tab-${shownView}`}>{body}</Box>

      {open && meta && (
        <ContentItemDialog key={open.id ?? `new:${JSON.stringify(open.seed ?? {})}`} id={open.id} meta={meta} meId={meId} onClose={closeItem} onChanged={changed} seed={open.id ? undefined : open.seed} />
      )}
      {teamAdd === 'position' && meta && (
        <PositionDialog meta={meta} position={null} onClose={() => setTeamAdd(null)} onSaved={() => { setTeamAdd(null); loadMeta(); reload(); setView('team'); }} />
      )}
      {teamAdd === 'member' && meta && (
        <AddMemberDialog meta={meta} changeable={meta.canChangeRoles ?? []} onClose={() => setTeamAdd(null)} onAdded={() => { setTeamAdd(null); loadMeta(); reload(); setView('team'); }} />
      )}
      {planBox && meta && (
        <ContentPlanDialog key={planBox.plan?.id ?? `new:${JSON.stringify(planBox.seed ?? {})}`} plan={planBox.plan} meta={meta} meId={meId} seed={planBox.seed}
          onClose={() => setPlanBox(null)} onSaved={() => { setPlanBox(null); reload(); }} />
      )}
    </Box>
  );
}
