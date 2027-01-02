import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Box, Button, ButtonBase, CircularProgress, IconButton, Skeleton, Stack, Tooltip, Typography, alpha, useTheme } from '@mui/material';
import CallMadeRoundedIcon from '@mui/icons-material/CallMadeRounded';
import TodayRoundedIcon from '@mui/icons-material/TodayRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import { api } from '../../api/client';
import {
  NO_COLOR, WEEKDAYS, categoryLook, hoursText, longDay,
  type CategoryOption, type ContentItem, type Duty, type DutiesResult, type ListResult, type PlannedDay,
} from './contentPlanner';
import {
  BOXES_IN_VIEW, READ_DAYS, centreLeft, grow, inSpan, inView, isMonday, keepAround, keepLeft, monthLabel, monthOf, nearEnds, nextPiece,
  pieceOf, readParts, snapLeft, spanDays, spanRange, startSpan, type DayLoad, type Span,
} from './dutyStrip';

/**
 * My duties' day strip, sliding (owner, 2027-01-02: "this place need to be slide from right to left
 * interactive slider from side to side for long time so we can see the past and future if we slide
 * it"; he chose "As far as you slide" and "Duties + what goes out"). The rules are in dutyStrip.ts.
 *
 * It slides by touch, by dragging with the mouse and by the mouse wheel, and settles on a whole day
 * (CSS scroll-snap). A screen shows seven days, each as wide as one of the week's seven boxes were.
 * It opens on today, or on the day pressed; as either end comes near, four more weeks load that way
 * (the duties, the plan's cards and the repeat plans' days of those days), with a small loading mark
 * at that end, and the days on screen stay where they are. The month over it follows the days in
 * view; a thin line starts each week; Today comes back when today is off the screen.
 */

type Cats = Map<string, CategoryOption>;
type Side = 'left' | 'right';
const SIDES: readonly Side[] = ['left', 'right'];

// ── the strip's days, read a few weeks at a time ─────────────────────────────────────────────────

interface Piece { duties: Duty[]; items: ContentItem[]; planned: PlannedDay[] }
interface Held { span: Span; pieces: Map<number, Piece> }
/** The strip's days as read: the duties due on them, what goes out on them. */
export interface StripData { from: string; to: string; days: string[]; duties: Duty[]; items: ContentItem[]; planned: PlannedDay[] }

/** An older server has no strip: My duties shows the week's seven days, as before. */
class NoStrip extends Error {}

/** Some pieces' days: their duties (this person's, or a group's), their cards, their repeat plans' days. */
async function readPieces(whose: Record<string, string>, s: Span): Promise<Map<number, Piece>> {
  const { from, to } = spanRange(s);
  const each = <T,>(max: number, get: (r: { from: string; to: string }) => Promise<T[]>) => Promise.all(readParts(from, to, max).map(get)).then((xs) => xs.flat());
  const [duties, items, planned] = await Promise.all([
    each(READ_DAYS.duties, (r) => api.get<DutiesResult>('/marketing-content/duties', { params: { ...whose, from: r.from, to: r.to } })
      .then((x) => { if (!x.data.strip) throw new NoStrip(); return x.data.strip.duties; })),
    // dated: only what goes out on these days, not every open item again
    each(READ_DAYS.items, (r) => api.get<ListResult>('/marketing-content/items', { params: { from: r.from, to: r.to, dated: '1' } }).then((x) => x.data.items)),
    // an older server has no repeat plans' days: the plan is the cards only
    each(READ_DAYS.planned, (r) => api.get<{ days: PlannedDay[] }>('/marketing-content/plans/days', { params: r }).then((x) => x.data.days).catch(() => [] as PlannedDay[])),
  ]);
  const out = new Map<number, Piece>();
  for (let i = s.first; i <= s.last; i += 1) out.set(i, { duties: [], items: [], planned: [] });
  for (const d of duties) if (d.due) out.get(pieceOf(d.due))?.duties.push(d);
  for (const it of items) if (it.publishDay) out.get(pieceOf(it.publishDay))?.items.push(it);
  for (const p of planned) out.get(pieceOf(p.day))?.planned.push(p);
  return out;
}

/**
 * The strip's data. `on`: the strip is on screen (This week, as a list, their duties). `whose`: the
 * duties route's person or group. It starts around `centre` (the day pressed, or today); after a change
 * on the page (`tick`) it reads again the weeks around what is on screen.
 */
export function useDayStrip({ on, whose, today, centre, picked, tick }: {
  on: boolean; whose: Record<string, string>; today: string | undefined; centre: string | null; picked: string | null; tick: number;
}) {
  const key = on && today ? `${JSON.stringify(whose)}|${today}` : '';
  const [held, setHeld] = useState<Held | null>(null);
  // reading the first days · ready · none (no strip here: the week's seven days instead)
  const [state, setState] = useState<'reading' | 'ready' | 'none'>('reading');
  const [busy, setBusy] = useState<Record<Side, boolean>>({ left: false, right: false });
  const [failed, setFailed] = useState<Record<Side, boolean>>({ left: false, right: false });
  const [jump, setJump] = useState<{ day: string; n: number; smooth: boolean } | null>(null);
  const live = useRef({ whose, today, centre, picked, held, state });
  live.current = { whose, today, centre, picked, held, state };
  // a new start drops what older reads bring back
  const gen = useRef(0);
  const jumps = useRef(0);
  const busyNow = useRef<Record<Side, boolean>>({ left: false, right: false });
  // the day in the middle of the screen, told by the strip
  const seen = useRef<string | null>(null);

  const setSide = (set: typeof setBusy, side: Side, v: boolean) => set((p) => (p[side] === v ? p : { ...p, [side]: v }));

  const start = useCallback((day: string, smooth: boolean) => {
    const g = ++gen.current;
    busyNow.current = { left: false, right: false };
    setBusy({ left: false, right: false });
    setFailed({ left: false, right: false });
    const span = startSpan(day);
    readPieces(live.current.whose, span).then((pieces) => {
      if (gen.current !== g) return;
      setHeld({ span, pieces });
      setState('ready');
      jumps.current += 1;
      setJump({ day, n: jumps.current, smooth });
    }).catch(() => { if (gen.current === g && !live.current.held) setState('none'); });
  }, []);

  // another person or group, or the strip shown again: it starts again, on the day pressed or today
  useEffect(() => {
    if (!key) { gen.current += 1; return; }
    setHeld(null);
    setState('reading');
    seen.current = null;
    start(live.current.centre ?? live.current.today!, false);
  }, [key, start]);

  const more = useCallback((side: Side) => {
    const h = live.current.held;
    if (!h || busyNow.current[side]) return;
    const p = nextPiece(h.span, side);
    const g = gen.current;
    busyNow.current = { ...busyNow.current, [side]: true };
    setSide(setBusy, side, true);
    setSide(setFailed, side, false);
    readPieces(live.current.whose, { first: p, last: p }).then((got) => {
      if (gen.current !== g) return;
      setHeld((cur) => {
        if (!cur || nextPiece(cur.span, side) !== p) return cur;
        const pieces = new Map(cur.pieces);
        got.forEach((v, k) => pieces.set(k, v));
        return { span: grow(cur.span, side), pieces };
      });
    }).catch(() => { if (gen.current === g) setSide(setFailed, side, true); })
      .finally(() => {
        if (gen.current !== g) return;
        busyNow.current = { ...busyNow.current, [side]: false };
        setSide(setBusy, side, false);
      });
  }, []);

  // something changed on the page (an item saved): the weeks around the screen are read again
  const lastTick = useRef(tick);
  useEffect(() => {
    if (lastTick.current === tick) return;
    lastTick.current = tick;
    const { held: h, state: st, centre: c, today: t, picked: pk } = live.current;
    if (!key) return;
    if (!h) { if (st === 'none') start(c ?? t!, false); return; }
    const keep = keepAround(h.span, seen.current ?? c ?? t!, pk);
    const g = gen.current;
    readPieces(live.current.whose, keep).then((pieces) => {
      if (gen.current === g) setHeld((cur) => (cur ? { span: keep, pieces } : cur));
    }).catch(() => undefined);
  }, [tick, key, start]);

  /** Today, or any day: there at once when it is read, else the strip starts again around it. */
  const jumpTo = useCallback((day: string) => {
    const h = live.current.held;
    if (h && inSpan(h.span, day)) { jumps.current += 1; setJump({ day, n: jumps.current, smooth: true }); } else start(day, false);
  }, [start]);

  const onSeen = useCallback((day: string) => { seen.current = day; }, []);

  const data: StripData | null = useMemo(() => {
    if (!held) return null;
    const ps = [...held.pieces.entries()].filter(([i]) => i >= held.span.first && i <= held.span.last).sort((a, b) => a[0] - b[0]).map(([, p]) => p);
    const { from, to } = spanRange(held.span);
    return { from, to, days: spanDays(held.span), duties: ps.flatMap((p) => p.duties), items: ps.flatMap((p) => p.items), planned: ps.flatMap((p) => p.planned) };
  }, [held]);

  const has = useCallback((day: string | null | undefined) => inSpan(held?.span, day), [held]);
  return { state, data, busy, failed, more, jump, jumpTo, onSeen, has };
}

// ── the strip on screen ──────────────────────────────────────────────────────────────────────────

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** One day's box: its duties bar in its categories' colours, its date, what goes out, its hours. */
const DayBox = memo(function DayBox({ d, out, today, chosen, most, cats, onPick }: {
  d: DayLoad; out: { n: number; went: number } | undefined; today: string; chosen: boolean; most: number; cats: Cats;
  onPick: (day: string | null) => void;
}) {
  const wd = WEEKDAYS[new Date(`${d.day}T00:00:00Z`).getUTCDay()];
  const isToday = d.day === today;
  const past = d.day < today;
  const n = out?.n ?? 0;
  const goes = !n ? 'nothing going out' : past ? `${n} for this day, ${out!.went} went out` : `${n} going out`;
  return (
    <Box sx={{
      flex: `0 0 calc(100% / ${BOXES_IN_VIEW})`, minWidth: 0, px: 0.375, scrollSnapAlign: 'start', position: 'relative',
      // a week starts: a thin line before its Monday
      ...(isMonday(d.day) ? { '&::before': { content: '""', position: 'absolute', left: 0, top: 6, bottom: 6, width: '1px', bgcolor: 'divider' } } : {}),
    }}>
      <ButtonBase onClick={() => onPick(chosen ? null : d.day)} aria-pressed={chosen}
        aria-label={`${longDay(d.day)}${isToday ? ', today' : ''}: ${d.count ? `${d.count} due${d.late ? `, ${d.late} late` : ''}` : 'nothing due'}; ${goes}. Show this day`}
        sx={{
          width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'stretch', p: 0.5, borderRadius: 2, border: 2,
          borderColor: chosen ? 'primary.main' : 'transparent', bgcolor: chosen ? 'action.selected' : 'transparent',
          // days gone by a little dimmer, still easy to read
          opacity: past && !chosen ? 0.8 : 1,
        }}>
        <Box sx={{ position: 'relative', height: 56, display: 'flex', flexDirection: 'column-reverse', borderRadius: 1, bgcolor: 'action.hover', overflow: 'hidden', outline: d.late ? '2px solid' : 'none', outlineColor: 'error.main', outlineOffset: -2 }}>
          {d.parts.map((p) => (
            <Box key={p.category || '-'} sx={{ height: `${Math.min(100, (p.n / most) * 100)}%`, bgcolor: p.category ? categoryLook(cats, p.category).color : NO_COLOR, flexShrink: 0, transition: 'height 150ms' }} />
          ))}
          {d.count > 0 && (
            <Box component="span" sx={{ position: 'absolute', top: 3, left: '50%', transform: 'translateX(-50%)', px: 0.75, borderRadius: 999, bgcolor: 'background.paper', fontSize: 12, fontWeight: 800, lineHeight: '17px', color: d.late ? 'error.main' : 'text.primary' }}>{d.count}</Box>
          )}
        </Box>
        <Typography component="span" sx={{ mt: 0.25, textAlign: 'center', fontSize: 11, lineHeight: 1.2, fontWeight: isToday ? 800 : 600, color: isToday ? 'primary.main' : 'text.secondary' }}>{wd}</Typography>
        <Typography component="span" sx={{ textAlign: 'center', fontSize: 16, lineHeight: 1.2, fontWeight: isToday || chosen ? 800 : 700, color: isToday ? 'primary.main' : 'text.primary' }}>{Number(d.day.slice(8))}</Typography>
        {/* what goes out that day (what went out, on a day gone by) */}
        <Box sx={{ minHeight: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 0.25, color: 'text.secondary' }} aria-hidden>
          {n > 0 && <><CallMadeRoundedIcon sx={{ fontSize: 13 }} /><Box component="span" sx={{ fontSize: 12, fontWeight: 800, lineHeight: 1 }}>{n}</Box></>}
        </Box>
        {!!d.minutes && <Typography variant="caption" color="text.secondary" sx={{ textAlign: 'center', display: 'block', fontSize: 10, lineHeight: 1.2 }}>{hoursText(d.minutes).replace('≈ ', '')}</Typography>}
      </ButtonBase>
    </Box>
  );
});

/**
 * The strip: the days as `load` says (one each, in order), what goes out on them, the day pressed.
 * Pressing a day shows that day; pressing it again, the whole week. Without `onMore` it is the week's
 * seven days only, as before it slid.
 */
export function DayStrip({ load, out, today, picked, onPick, cats, busy, failed, onMore, jump, onToday, onView, onSeen, reading }: {
  load: DayLoad[]; out: Map<string, { n: number; went: number }>; today: string; picked: string | null; onPick: (day: string | null) => void; cats: Cats;
  busy?: Record<Side, boolean>; failed?: Record<Side, boolean>; onMore?: (side: Side) => void;
  jump?: { day: string; n: number; smooth: boolean } | null;
  /** Back to today; shown while today is off the screen. */
  onToday?: () => void;
  /** The first and last day on screen, as it slides. */
  onView?: (first: string, last: string) => void;
  /** The day in the middle of the screen. */
  onSeen?: (day: string) => void;
  /** The first days are being read: grey boxes. */
  reading?: boolean;
}) {
  const theme = useTheme();
  const ref = useRef<HTMLDivElement>(null);
  const days = useMemo(() => load.map((d) => d.day), [load]);
  const [box, setBox] = useState(0);
  const [onScreen, setOnScreen] = useState({ first: 0, last: -1 });
  const prevFirst = useRef<string | null>(null);
  const prevBox = useRef(0);
  const doneJump = useRef(0);
  const mid = useRef<string | null>(null);
  const drag = useRef<{ x: number; left: number; moved: boolean; id: number } | null>(null);
  const dragged = useRef(false);

  // one day's width: a seventh of the strip
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => { const first = el.firstElementChild as HTMLElement | null; setBox(first ? first.getBoundingClientRect().width : el.clientWidth / BOXES_IN_VIEW); };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener('resize', measure);
    return () => { ro?.disconnect(); window.removeEventListener('resize', measure); };
  }, [reading]);

  // what is on screen: the month, Today, the ends coming near
  const look = useCallback(() => {
    const el = ref.current;
    if (!el || !box || !days.length) return;
    const v = inView(el.scrollLeft, el.clientWidth, box, days.length);
    setOnScreen((p) => (p.first === v.first && p.last === v.last ? p : v));
    mid.current = days[Math.round((v.first + v.last) / 2)] ?? null;
    if (mid.current) onSeen?.(mid.current);
    onView?.(days[v.first], days[v.last]);
    if (!onMore) return;
    const ends = nearEnds(el.scrollLeft, el.clientWidth, el.scrollWidth);
    for (const side of SIDES) if (ends[side] && !failed?.[side]) onMore(side);
  }, [box, days, onMore, onView, onSeen, failed]);

  // on React's own onScroll, so it follows the strip when it is shown again (another person's days)
  const raf = useRef(0);
  const lookNow = useRef(look);
  lookNow.current = look;
  const onScroll = () => { if (!raf.current) raf.current = requestAnimationFrame(() => { raf.current = 0; lookNow.current(); }); };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  // a jump (the first days, Today); days added or taken off at the start; the phone turned
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !box || !days.length) return;
    const first = days[0];
    const at = jump && jump.n !== doneJump.current ? days.indexOf(jump.day) : -1;
    if (jump && at >= 0) {
      doneJump.current = jump.n;
      const left = centreLeft(at, box, el.clientWidth, el.scrollWidth);
      if (jump.smooth && !reducedMotion()) el.scrollTo({ left, behavior: 'smooth' }); else el.scrollLeft = left;
    } else if (prevFirst.current && prevFirst.current !== first) {
      el.scrollLeft = keepLeft(el.scrollLeft, prevFirst.current, first, box);
    } else if (prevBox.current && prevBox.current !== box && mid.current && days.includes(mid.current)) {
      el.scrollLeft = centreLeft(days.indexOf(mid.current), box, el.clientWidth, el.scrollWidth);
    }
    prevFirst.current = first;
    prevBox.current = box;
    look();
  }, [days, box, jump, look]);

  // after the mouse lets go, or the wheel stops: settle on the nearest day
  const settle = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.style.scrollSnapType = '';
    el.scrollTo({ left: snapLeft(el.scrollLeft, box), behavior: reducedMotion() ? 'auto' : 'smooth' });
  }, [box]);
  const settleNow = useRef(settle);
  settleNow.current = settle;

  // the mouse wheel slides it (a trackpad's sideways swipe already does)
  useEffect(() => {
    const el = ref.current;
    if (!el || !onMore) return undefined;
    let t = 0;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      el.style.scrollSnapType = 'none';
      el.scrollLeft += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * el.clientWidth : e.deltaY;
      window.clearTimeout(t);
      t = window.setTimeout(() => settleNow.current(), 160);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => { el.removeEventListener('wheel', onWheel); window.clearTimeout(t); };
  }, [onMore, reading]);

  // dragging with the mouse slides it; touch slides it by itself
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!onMore || e.pointerType !== 'mouse' || e.button !== 0 || !ref.current) return;
    drag.current = { x: e.clientX, left: ref.current.scrollLeft, moved: false, id: e.pointerId };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const el = ref.current;
    if (!d || !el || e.pointerId !== d.id) return;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) < 6) return;
    if (!d.moved) { d.moved = true; el.setPointerCapture(e.pointerId); el.style.scrollSnapType = 'none'; el.style.cursor = 'grabbing'; }
    el.scrollLeft = d.left - dx;
  };
  const onPointerEnd = () => {
    const d = drag.current;
    const el = ref.current;
    drag.current = null;
    if (!d?.moved || !el) return;
    el.style.cursor = '';
    // the click that ends a drag is not a press
    dragged.current = true;
    window.setTimeout(() => { dragged.current = false; }, 0);
    settle();
  };

  const most = useMemo(() => {
    const shown = onScreen.last >= onScreen.first ? load.slice(onScreen.first, onScreen.last + 1) : load.slice(0, BOXES_IN_VIEW);
    return Math.max(1, ...shown.map((d) => d.count));
  }, [load, onScreen]);
  const todayAt = days.indexOf(today);
  const todayShown = todayAt >= onScreen.first && todayAt <= onScreen.last;
  const label = onScreen.last >= onScreen.first ? monthLabel(days[onScreen.first], days[onScreen.last]) : monthOf(picked ?? today);
  const edge = theme.palette.background.default;

  return (
    <Box sx={{ minWidth: 0 }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5, minHeight: 32 }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 800, flex: 1, minWidth: 0 }} noWrap>{label}</Typography>
        {onToday && !reading && !todayShown && (
          <Button size="small" variant="outlined" onClick={onToday} startIcon={<TodayRoundedIcon />} sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 999, flexShrink: 0 }}>Today</Button>
        )}
      </Stack>
      {reading ? (
        <Stack direction="row" spacing={0.75} aria-label="Reading the days">
          {Array.from({ length: BOXES_IN_VIEW }, (_, i) => <Skeleton key={i} variant="rounded" height={112} sx={{ flex: 1, borderRadius: 2 }} />)}
        </Stack>
      ) : (
        <Box sx={{ position: 'relative' }}>
          <Box ref={ref} role="group" aria-label={onMore ? 'Due each day: slide for days before and after, press a day to see it' : 'Due each day this week: press a day to see it'}
            onScroll={onScroll} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}
            onClickCapture={(e) => { if (dragged.current) { dragged.current = false; e.stopPropagation(); e.preventDefault(); } }}
            sx={{
              display: 'flex', minWidth: 0, overflowX: 'auto', overflowY: 'hidden', pb: 0.5,
              scrollSnapType: 'x mandatory', overscrollBehaviorX: 'contain', scrollbarWidth: 'thin',
              cursor: onMore ? 'grab' : undefined, userSelect: 'none', WebkitUserSelect: 'none',
              '&::-webkit-scrollbar': { height: 6 }, '&::-webkit-scrollbar-thumb': { bgcolor: 'divider', borderRadius: 3 },
            }}>
            {load.map((d) => (
              <DayBox key={d.day} d={d} out={out.get(d.day)} today={today} chosen={picked === d.day} most={most} cats={cats} onPick={onPick} />
            ))}
          </Box>
          {/* the ends: a small mark while more days load that way, a retry when they could not */}
          {SIDES.map((side) => (busy?.[side] || failed?.[side]) && (
            <Box key={side} sx={{
              position: 'absolute', top: 0, bottom: 6, [side]: 0, width: 40, display: 'flex', alignItems: 'center', justifyContent: 'center',
              pointerEvents: busy?.[side] ? 'none' : 'auto',
              background: `linear-gradient(to ${side === 'left' ? 'right' : 'left'}, ${edge}, ${alpha(edge, 0)})`,
            }}>
              {busy?.[side]
                ? <CircularProgress size={18} aria-label={side === 'left' ? 'Loading earlier days' : 'Loading later days'} />
                : (
                  <Tooltip title="Those days could not be read: try again">
                    <IconButton size="small" onClick={() => onMore?.(side)} aria-label={side === 'left' ? 'Load earlier days again' : 'Load later days again'} sx={{ bgcolor: 'background.paper', boxShadow: 1 }}>
                      <RefreshRoundedIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                )}
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
}
