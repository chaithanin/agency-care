/**
 * The Manager Report's own rules (owner, 2026-12-05: "make this new page as manager report ... the
 * day full reporting from each department, sales, agency, marketing ... and option to add target for
 * sales target, agency visit target, call target ... once we set up the target it can calculate for
 * the summary reports").
 *
 * The report counts nothing on its own if another page already counts it: visitors come from the
 * CRM 360 service, agency visits / calls / texts from the Seller Performance split
 * (dashboard/seller-activity-split.ts), rooms sold and cancelled from Mango by the rules of the Mango
 * sales report (integrations/mango-re/mango-sales.rules.ts), the deals on hold from
 * deals/holding-bucket.rules.ts, overdue tasks from task/task-overdue.rules.ts. What is left here is what only this report needs: which
 * month a target belongs to, what a deal's stage change means for "booked / holding / closed /
 * cancelled", and how far a seller is against a target. Pure functions, so a test can load them.
 */
import { holdingSideOf } from '../deals/holding-bucket.rules';
import { MangoSaleRow, bySeller, sellerKeyOf } from '../integrations/mango-re/mango-sales.rules';

/** 'YYYY-MM' of a 'YYYY-MM-DD' day. Targets are monthly, so a range reads the month it ends in. */
export function monthOf(day: string): string {
  return day.slice(0, 7);
}

/** First day of that month, 'YYYY-MM-01'. */
export function monthStartOf(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

/** Last day of that month, 'YYYY-MM-DD'. */
export function monthEndOf(day: string): string {
  return `${day.slice(0, 7)}-${String(daysInMonth(day)).padStart(2, '0')}`;
}

/** Days in the month of a 'YYYY-MM-DD' day. */
export function daysInMonth(day: string): number {
  const y = Number(day.slice(0, 4));
  const m = Number(day.slice(5, 7));
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * How much of the month has gone by on `day` (inclusive), 0..1. A target is for the whole month, so
 * on the 10th of a 30-day month a seller at 33% of target is on pace, not behind.
 */
export function monthElapsedShare(day: string): number {
  const d = Number(day.slice(8, 10));
  return Math.min(1, Math.max(0, d / daysInMonth(day)));
}

/**
 * The day a month's target is judged on. The report's last day - or today when the range runs past
 * today, because "This Month" ends on the 31st and judged against that every seller reads as behind
 * on the 6th. A range wholly in a month still ahead keeps its own last day.
 */
export function targetAsOf(to: string, today: string): string {
  return to > today && monthStartOf(to) <= today ? today : to;
}

/** Percent of target, rounded; null when there is no target to measure against. */
export function achievement(actual: number, target: number | null | undefined): number | null {
  if (!target || target <= 0) return null;
  return Math.round((actual / target) * 100);
}

export type TargetPace = 'met' | 'on_track' | 'behind' | 'no_target';

/**
 * Met (100% or more), on track (at or above the share of the month gone by), or behind. Measured
 * against the month gone by on the report's last day, so last month's report reads the whole month.
 */
export function targetPace(actual: number, target: number | null | undefined, asOfDay: string): TargetPace {
  const pct = achievement(actual, target);
  if (pct === null) return 'no_target';
  if (pct >= 100) return 'met';
  return pct >= Math.floor(monthElapsedShare(asOfDay) * 100) ? 'on_track' : 'behind';
}

/**
 * One figure against its target, with what is expected by `asOf` ("see the target meaning here so we
 * can clear what is our expectation", 2026-12-08): 24 visits a month is 6 by the 8th, so 5 is behind.
 */
export function targetFigure(actual: number, target: number | null | undefined, asOf: string) {
  return {
    actual, target: target ?? null, pct: achievement(actual, target), pace: targetPace(actual, target, asOf),
    expected: target ? Math.max(1, Math.round(target * monthElapsedShare(asOf))) : null,
  };
}

/** The whole sales team, beside the teams of the staff list, as a key of `team_targets`. */
export const ALL_TEAMS = 'all';

/**
 * A team's target: the one set for the team, or the sum of its sellers' own when none is set. A team
 * target is a wish of its own ("set up team target or individual target"), so setting one changes no
 * seller's, and the page says which of the two it shows.
 */
export function teamTarget(set: number | null | undefined, sellers: readonly (number | null | undefined)[]): { target: number | null; from: 'team' | 'sellers' | null } {
  if (set !== null && set !== undefined) return { target: set, from: 'team' };
  const own = sellers.filter((v): v is number => !!v);
  return own.length ? { target: Math.round(own.reduce((n, v) => n + v, 0) * 100) / 100, from: 'sellers' } : { target: null, from: null };
}

/** What a stage change means on this report. */
export type DealMove = 'reservation' | 'holding' | 'closed' | 'cancelled';

/**
 * The move a deal made, from its new stage. Holding / Reservation is decided by the shared bucket
 * rule (the merged stage and its sub status, or a legacy stage), so this report, the Holding page and
 * CRM 360 cannot disagree about which side a deal went to. Won and lost stages come from the deal
 * stage table, which is where a stage is marked won or lost.
 */
export function dealMoveOf(
  newStage: string | null | undefined,
  newSubStatus: string | null | undefined,
  wonKeys: ReadonlySet<string>,
  lostKeys: ReadonlySet<string>,
): DealMove | null {
  if (!newStage) return null;
  if (wonKeys.has(newStage)) return 'closed';
  if (lostKeys.has(newStage)) return 'cancelled';
  const side = holdingSideOf(newStage, newSubStatus);
  if (side === 'reservation') return 'reservation';
  if (side === 'holding' || side === 'unsorted') return 'holding';
  return null;
}

/**
 * One row per deal and move: a deal moved into Holding twice in the week is one deal on hold, not
 * two. The latest change wins, so the row shows when it last happened.
 */
export function latestMovePerDeal<T extends { bookingId: string; move: DealMove; changedAt: Date }>(rows: readonly T[]): T[] {
  const best = new Map<string, T>();
  for (const r of rows) {
    const k = `${r.bookingId}|${r.move}`;
    const had = best.get(k);
    if (!had || r.changedAt.getTime() > had.changedAt.getTime()) best.set(k, r);
  }
  return [...best.values()].sort((a, b) => b.changedAt.getTime() - a.changedAt.getTime());
}

/**
 * Whether a close or a cancellation is still true. A deal closed at 17:42 and cancelled at 17:44 is
 * not a closed deal, and one cancelled by mistake and reopened is not a cancelled one, so both count
 * only while the deal is still at such a stage. Moves into Reservation and Holding are events of the
 * period and stay counted after the deal has gone on.
 */
export function moveStands(
  move: DealMove,
  stageNow: string | null | undefined,
  wonKeys: ReadonlySet<string>,
  lostKeys: ReadonlySet<string>,
): boolean {
  if (move === 'closed') return !!stageNow && wonKeys.has(stageNow);
  if (move === 'cancelled') return !!stageNow && lostKeys.has(stageNow);
  return true;
}

/**
 * Which of our accounts each Mango seller is, by `sellerKeyOf`. Grouped by `bySeller`, as the Mango
 * sales report does, because only the longest spelling of a name carries the nickname our people are
 * recorded under. Built from every Mango row, so a person is the same person in every period.
 */
export function mangoSellerUsers(
  rows: readonly MangoSaleRow[],
  resolve: (name: string | null) => { userId: string | null; userName: string | null },
): Map<string, string> {
  const out = new Map<string, string>();
  for (const g of bySeller([...rows], resolve)) {
    if (g.userId) out.set(sellerKeyOf({ saleName: g.saleName, saleCode: g.saleCode } as MangoSaleRow), g.userId);
  }
  return out;
}

/** A call nobody answered, as the Calls page counts it (web/src/utils/callStats.ts MISSED_STATUSES). */
export const MISSED_CALL_STATUSES: readonly string[] = ['missed', 'rejected', 'failed'];

/** The keys a target may be saved with: the three the owner named, and the two KPI already had. */
export const TARGET_KEYS = ['salesTarget', 'visitTarget', 'callTarget', 'newAgencyTarget', 'followupTarget'] as const;
export type TargetKey = (typeof TARGET_KEYS)[number];

/**
 * A target value from a form: a whole, non-negative number, null to clear it, undefined to leave it.
 * Sales is money and keeps two decimals; the counts are whole numbers.
 */
export function cleanTarget(key: TargetKey, raw: unknown): number | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return key === 'salesTarget' ? Math.round(n * 100) / 100 : Math.round(n);
}

/** Group 'YYYY-MM-DD' rows by day, oldest first, filling the days with nothing as zeros. */
export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  const start = Date.parse(`${from}T00:00:00.000Z`);
  const end = Date.parse(`${to}T00:00:00.000Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return out;
  for (let t = start, n = 0; t <= end && n < 400; t += 86_400_000, n++) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
