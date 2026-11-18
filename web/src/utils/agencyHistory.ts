/**
 * Pure rules behind the agency page's Overview tab - the "History with us" figures and the
 * Status / Profile panel beside them (owner, 2026-11-18: "update the data of the agency, there is
 * missing data"; "here we need to show task done, and task pending").
 *
 * Two things this file exists to stop:
 *  - a figure that disagrees with the list it opens. The task figures are bucketed by the SAME
 *    `taskBuckets` the Tasks tab draws its groups with, from the same `/tasks?agencyId=` answer,
 *    so the number on the card is the number of rows the tab shows to the same reader.
 *  - "never recorded" printed as a value. `agencyScoreNum` defaults to 0 in the database and was
 *    shown as a score of 0; an unrecorded yes/no was shown as "—" or hidden. Missing data must
 *    look missing, or nobody knows to fill it in.
 */
import { taskBuckets, type AgencyTask } from './agencyProfile';
import { statusLabel } from './status';

/** Said instead of a value that was never entered. */
export const NOT_RECORDED = 'Not recorded';

export interface TaskFigures {
  done: number;
  /** Not done and not cancelled - overdue ones included. */
  pending: number;
  overdue: number;
  cancelled: number;
}

/** Done / pending / overdue, by the Tasks tab's own grouping. `today` is a Bangkok YYYY-MM-DD day. */
export function taskFigures(rows: AgencyTask[], today: string): TaskFigures {
  const b = taskBuckets(rows, today);
  return {
    done: b.done.length,
    pending: b.open.length + b.overdue.length,
    overdue: b.overdue.length,
    cancelled: b.cancelled.length,
  };
}

/**
 * The agency score as it should read.
 *
 * `agency_score_num` is `DEFAULT 0`, and the only writer (agency-score.service `calcScore`) runs
 * from a booking webhook or a manual call - there is no schedule. So 0 is, in practice, "never
 * scored". The letter `agency_score` has a second writer (from units sold at create/import), so a
 * letter alone is shown as a grade, not as a number it never had.
 */
export function scoreText(num: number | null | undefined, letter: string | null | undefined): string {
  if (typeof num === 'number' && num > 0) return letter ? `${num} / 100 (${letter})` : `${num} / 100`;
  if (letter && letter.trim()) return `Grade ${letter.trim()}`;
  return 'Not scored';
}

/** A yes/no that may never have been answered. */
export function yesNo(v: boolean | null | undefined): string {
  return v === true ? 'Yes' : v === false ? 'No' : NOT_RECORDED;
}

/** A count that may never have been entered. 0 is a real answer; null is not one. */
export function countText(v: number | null | undefined): string {
  return typeof v === 'number' && Number.isFinite(v) ? String(v) : NOT_RECORDED;
}

/** Free text that may be blank. */
export function textOrMissing(v: string | null | undefined): string {
  return v && String(v).trim() ? String(v).trim() : NOT_RECORDED;
}

const VERIFICATION_LABEL: Record<string, string> = {
  not_verified: 'Not verified', verified: 'Verified', need_review: 'Needs review',
  incorrect: 'Incorrect', updated: 'Updated - check again',
};

/** `not_verified` → "Not verified". Never the raw database word. */
export function verificationText(v: string | null | undefined): string {
  if (!v) return NOT_RECORDED;
  return VERIFICATION_LABEL[v] ?? statusLabel(v);
}

/** Any other stored keyword (pipeline stage, approval, tier): words, not `snake_case`. */
export function keywordText(v: string | null | undefined): string {
  return v ? statusLabel(v) : NOT_RECORDED;
}

/**
 * The hint under "Open deals" (owner, 2026-11-18). A deal nobody has priced yet must not read as
 * "฿0 in progress" - it says the price is missing instead. Rentals are counted, never valued here.
 */
export function openDealsHint(
  r: { openDeals?: number; openValue?: number; openRentalDeals?: number; openUnpriced?: number },
  money: (n: number) => string,
): string {
  const open = r.openDeals ?? 0;
  if (!open) return 'Nothing in progress';
  const unpriced = r.openUnpriced ?? 0;
  const rentals = r.openRentalDeals ?? 0;
  const parts: string[] = [];
  if ((r.openValue ?? 0) > 0) parts.push(`${money(r.openValue ?? 0)} in progress`);
  if (unpriced > 0) parts.push(unpriced === open ? 'Price not entered yet' : `${unpriced} without a price`);
  if (rentals > 0) parts.push(`${rentals} rental${rentals === 1 ? '' : 's'}`);
  return parts.length ? parts.join(' · ') : `${money(0)} in progress`;
}
