/**
 * How the Content Planner's calendar shows a day and a month (owner, 2027-01-02: "you need to show it
 * nicely professionally here in the Callander so we can see the work status and waht is in the plan";
 * their choice: "Colour bars with counts"). A day is one bar a category, in its colour, with how many go
 * out that day, a dot when some are late and a tick when all are out; the month is its work by where it
 * stands. No React here: a test reaches it without a browser.
 */
import type { Status } from './contentPlanner';

/** One piece on a day: its card made (with its status), or a repeat plan's day whose card is not made yet. */
export interface DayThing { category: string | null; status: Status | null; planned: boolean; late: boolean }

/** A day's bar for one category: how many go out that day, how many are only planned, late, published. */
export interface DayBar { category: string; n: number; planned: number; late: number; published: number }

/** The day's bars, one a category ('' for none), the most first, then by category; cancelled left out. */
export function dayBars(things: readonly DayThing[]): DayBar[] {
  const by = new Map<string, DayBar>();
  for (const t of things) {
    if (t.status === 'cancelled') continue;
    const key = t.category ?? '';
    const b = by.get(key) ?? { category: key, n: 0, planned: 0, late: 0, published: 0 };
    b.n += 1;
    if (t.planned) b.planned += 1;
    if (t.late) b.late += 1;
    if (t.status === 'published') b.published += 1;
    by.set(key, b);
  }
  return [...by.values()].sort((a, b) => b.n - a.n || a.category.localeCompare(b.category));
}

/** Still being made: written, designed or sent back, not yet with the approver. */
export const MAKING: readonly Status[] = ['draft', 'copy_ready', 'design_ready', 'changes_asked'];

/** Where a piece stands: planned (its card not made yet), being made, waiting approval, approved, published. */
export type Stage = 'planned' | 'making' | 'approval' | 'approved' | 'published';

/** The stage of a made card; null for a cancelled one. */
export function stageOf(s: Status): Exclude<Stage, 'planned'> | null {
  if (MAKING.includes(s)) return 'making';
  if (s === 'waiting_approval') return 'approval';
  if (s === 'approved') return 'approved';
  if (s === 'published') return 'published';
  return null;
}

/**
 * The month's pieces by where they stand: each piece that goes out in it once, in its stage; `late`
 * over them (late work is also being made or waiting). The month's figures are these lists' lengths,
 * so a figure and the list it opens are always the same number.
 */
export function monthPieces<I extends { status: Status; publishDay: string | null; late: boolean }, P extends { day: string }>(
  items: readonly I[], planned: readonly P[], from: string, to: string,
) {
  const out = { planned: [] as P[], making: [] as I[], approval: [] as I[], approved: [] as I[], published: [] as I[], late: [] as I[] };
  for (const it of items) {
    if (!it.publishDay || it.publishDay < from || it.publishDay > to) continue;
    const stage = stageOf(it.status);
    if (!stage) continue;
    out[stage].push(it);
    if (it.late) out.late.push(it);
  }
  for (const d of planned) if (d.day >= from && d.day <= to) out.planned.push(d);
  return out;
}

/** The month's figures: how many go out, how many in each stage, how many late. */
export interface MonthTally { total: number; planned: number; making: number; approval: number; approved: number; published: number; late: number }

export function tallyOf(p: ReturnType<typeof monthPieces>): MonthTally {
  const t = {
    planned: p.planned.length, making: p.making.length, approval: p.approval.length, approved: p.approved.length,
    published: p.published.length, late: p.late.length,
  };
  return { total: t.planned + t.making + t.approval + t.approved + t.published, ...t };
}

export function monthTally(
  items: readonly { status: Status; publishDay: string | null; late: boolean }[],
  planned: readonly { day: string }[],
  from: string,
  to: string,
): MonthTally {
  return tallyOf(monthPieces(items, planned, from, to));
}
