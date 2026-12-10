import { isSellingPosition } from '../common/positions';

/**
 * Who is on the Manager Report's target list (2026-12-10, Targets > "Set targets": "add or remove
 * sellers. A removed seller is hidden from the target report").
 *
 * With no change made, the list is what it always was: active staff with a login whose position
 * sells (SELLING_POSITIONS). A manager can take a seller off it - a trainee, somebody moving out of
 * sales - or put somebody else on it, such as a manager who also sells. Each change is a row of
 * `target_list_entries`, never edited or deleted: "from this month on, on / off the list".
 *
 * Why from a month on, and not for one month: a seller taken off in December must not come back by
 * himself in January, and November's report must still show him as it did. So a month's list is the
 * month before it with that month's changes applied - per person, the change of the latest month at
 * or before it decides, and of two changes in one month the newer.
 *
 * Off the list means out of the report's targets and their totals, and out of its sellers' table and
 * person picker, for that month on. His work is not taken out of the whole team's figures, which are
 * everybody's month by design (a manager's visit counts there too); a room he sold is then listed as
 * sold by somebody not in the sellers' table. His targets in kpi_targets are never touched, so
 * putting him back shows the targets he had.
 *
 * Pure, so a test can load it.
 */

/** "YYYY-MM": the months a target is set for. */
export const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export interface TargetListChange { employeeId: string; fromPeriod: string; onList: boolean; createdAt: Date }

/** Per person, what the changes say for month `period`: on the list, off it, or nothing (absent). */
export function targetListDecisions(changes: readonly TargetListChange[], period: string): Map<string, boolean> {
  const best = new Map<string, TargetListChange>();
  for (const c of changes) {
    if (c.fromPeriod > period) continue; // a change for a later month says nothing about this one
    const had = best.get(c.employeeId);
    const later = !had || c.fromPeriod > had.fromPeriod
      || (c.fromPeriod === had.fromPeriod && c.createdAt.getTime() >= had.createdAt.getTime());
    if (later) best.set(c.employeeId, c);
  }
  return new Map([...best].map(([id, c]) => [id, c.onList]));
}

/** On the list in a month: what a change says, or else whether the person's position sells. */
export function onTargetList(position: string | null | undefined, decision: boolean | undefined): boolean {
  return decision ?? isSellingPosition(position);
}

/**
 * The change to write for a request, or null when the person is already where they are asked to be:
 * pressing Remove twice writes one row, not two.
 */
export function targetListChange(
  position: string | null | undefined, decision: boolean | undefined, onList: boolean,
): { onList: boolean } | null {
  return onTargetList(position, decision) === onList ? null : { onList };
}
