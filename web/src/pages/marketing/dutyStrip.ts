import type { Duty } from './contentPlanner';
import { dayLoad } from './dutiesLook';

/**
 * My duties' day strip slides (owner, 2027-01-02, a phone screenshot of the week's seven days marked in
 * red: "this place need to be slide from right to left interactive slider from side to side for long
 * time so we can see the past and future if we slide it"). The owner chose:
 *  - "As far as you slide": it starts on today, more days load as either end comes near, and a Today
 *    button jumps back;
 *  - "Duties + what goes out": each day's box is that person's duties due on it as the coloured bar
 *    (late ones in red), and a small count of the cards going out that day (that went out, on days
 *    gone by). Pressing a day shows both lists.
 * No React here, so the rules can be tested on their own.
 */

const DAY_MS = 86_400_000;
/** A day `n` days after another (YYYY-MM-DD). */
export const addDay = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
/** How many days from `a` to `b` (negative when `b` is before it). */
export const daysFrom = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

// ── the days, four weeks at a time ───────────────────────────────────────────────────────────────

/** The strip reads its days in pieces of four weeks, each Monday to Sunday. */
export const PIECE_DAYS = 28;
/** The Monday the pieces are counted from. */
const EPOCH = '2024-01-01';
/** The boxes one screen of the strip shows: each as wide as one of the week's seven. */
export const BOXES_IN_VIEW = 7;
/**
 * The most days one read asks for: the duties route takes 120 (STRIP_MAX_DAYS), the items any, the
 * repeat plans' days 63; whole pieces below each.
 */
export const READ_DAYS = { duties: 112, items: 112, planned: 56 } as const;

/** The piece a day is in. */
export const pieceOf = (day: string) => Math.floor(daysFrom(EPOCH, day) / PIECE_DAYS);
/** A piece's first day, a Monday. */
export const pieceFirst = (i: number) => addDay(EPOCH, i * PIECE_DAYS);
/** A piece's last day, a Sunday. */
export const pieceLast = (i: number) => addDay(EPOCH, i * PIECE_DAYS + PIECE_DAYS - 1);

/** The pieces on the strip, from `first` to `last`, every one of them read. */
export interface Span { first: number; last: number }

/** Where the strip starts: the piece of the day it opens on and one either side, so that day is weeks from either end. */
export const startSpan = (day: string): Span => { const p = pieceOf(day); return { first: p - 1, last: p + 1 }; };

/** The strip with one piece more on a side: the one to read when that end comes near. */
export const grow = (s: Span, side: 'left' | 'right'): Span => (side === 'left' ? { first: s.first - 1, last: s.last } : { first: s.first, last: s.last + 1 });

/** The piece a side would add next. */
export const nextPiece = (s: Span, side: 'left' | 'right') => (side === 'left' ? s.first - 1 : s.last + 1);

/** The first and last day of some pieces. */
export const spanRange = (s: Span) => ({ from: pieceFirst(s.first), to: pieceLast(s.last) });

/** Every day of the pieces, in order. */
export function spanDays(s: Span): string[] {
  const { from } = spanRange(s);
  return Array.from({ length: (s.last - s.first + 1) * PIECE_DAYS }, (_, i) => addDay(from, i));
}

export const inSpan = (s: Span | null | undefined, day: string | null | undefined) => {
  if (!s || !day) return false;
  const p = pieceOf(day);
  return p >= s.first && p <= s.last;
};

/** A range of days as reads of at most `max` days each, in order. */
export function readParts(from: string, to: string, max: number): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  for (let f = from; f <= to; f = addDay(f, max)) {
    const t = addDay(f, max - 1);
    out.push({ from: f, to: t < to ? t : to });
  }
  return out;
}

/**
 * After a change on the page, the strip reads again only around what is on screen: the piece in view
 * and one either side, and the piece of the day pressed, so a long slide never makes a long read. What
 * is left out loads again when it comes near.
 */
export function keepAround(s: Span, inView: string, picked?: string | null): Span {
  const mid = pieceOf(inView);
  let first = Math.max(s.first, mid - 1);
  let last = Math.min(s.last, mid + 1);
  if (picked && inSpan(s, picked)) { first = Math.min(first, pieceOf(picked)); last = Math.max(last, pieceOf(picked)); }
  if (first > last) return startSpan(inView);
  return { first, last };
}

// ── what each day shows ──────────────────────────────────────────────────────────────────────────

export type DayLoad = ReturnType<typeof dayLoad>[number];

/** Each day's bar: dayLoad's, each duty read once (the strip has months of days). */
export function stripLoad(list: readonly Duty[], days: readonly string[]): DayLoad[] {
  const byDay = new Map<string, Duty[]>();
  for (const d of list) if (d.due) byDay.set(d.due, [...(byDay.get(d.due) ?? []), d]);
  return days.map((day) => dayLoad(byDay.get(day) ?? [], [day])[0]);
}

/**
 * The cards going out each day: the plan's items with that publish day (cancelled ones are not in the
 * plan) and the repeat plans' days whose card is not made yet - the same as the day's "The plan for
 * this day" (planOfDay), so a day pressed lists as many as its box said. `went`: how many of them are
 * out already.
 */
export function goingOut(items: readonly { publishDay: string | null; status: string }[], planned: readonly { day: string }[]): Map<string, { n: number; went: number }> {
  const out = new Map<string, { n: number; went: number }>();
  const add = (day: string, went: boolean) => { const x = out.get(day) ?? { n: 0, went: 0 }; x.n += 1; if (went) x.went += 1; out.set(day, x); };
  for (const it of items) if (it.publishDay && it.status !== 'cancelled') add(it.publishDay, it.status === 'published');
  for (const p of planned) add(p.day, false);
  return out;
}

// ── the words over the strip ─────────────────────────────────────────────────────────────────────

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "January 2027". */
export const monthOf = (day: string) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;
/** The month of the days in view, or both when they run into the next: "December 2026 · January 2027". */
export function monthLabel(first: string, last: string): string {
  const a = monthOf(first);
  const b = monthOf(last);
  return a === b ? a : `${a} · ${b}`;
}

/** A week starts on a Monday: a thin line before it. */
export const isMonday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay() === 1;

// ── where the strip is scrolled (in pixels; `box` is one day's width) ────────────────────────────

const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), hi);

/** The scroll that puts a day's box in the middle of the screen (the 4th of 7), as far as the strip goes. */
export function centreLeft(index: number, box: number, view: number, total: number): number {
  return clamp(index * box - (view - box) / 2, 0, Math.max(0, total - view));
}

/** The boxes on screen, by their place: those more than half in view. */
export function inView(left: number, view: number, box: number, count: number): { first: number; last: number } {
  if (!count || box <= 0) return { first: 0, last: -1 };
  const first = clamp(Math.round(left / box), 0, count - 1);
  return { first, last: clamp(Math.round((left + view) / box) - 1, first, count - 1) };
}

/** Which ends are near: less than a screen of days is left that way. */
export function nearEnds(left: number, view: number, total: number): { left: boolean; right: boolean } {
  return { left: left < view, right: total - (left + view) < view };
}

/**
 * The scroll that keeps the same days on screen when the strip's first day changes: days added on the
 * left push the ones in view to the right by as many boxes; days taken off pull them back.
 */
export const keepLeft = (left: number, oldFirst: string, newFirst: string, box: number) => left + daysFrom(newFirst, oldFirst) * box;

/** The box to settle on after a drag or the wheel: the nearest. */
export const snapLeft = (left: number, box: number) => (box > 0 ? Math.round(left / box) * box : left);
