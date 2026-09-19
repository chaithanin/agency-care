// Phase 1 · Sales CRM Restructure — the merged Holding / Reservation funnel stage.
//
// Holding and Reservation are ONE column on the board now, but they must stay two things in every
// report, so which one a deal is lives in `Booking.subStatus`. The board can never infer it from
// the column, which is why dropping a card here opens a dialog and asks (SubStatusDialog).
//
// Mirrors api/src/common/report-status-stage.ts — keep the two in step.

/** The merged funnel stage key (DealStage.key / Booking.status). */
export const MERGED_STAGE = 'holding_reservation';

export type SubStatus = 'holding' | 'reservation';

/** The two sub statuses that live under the merged stage, in funnel order. */
export const SUB_STATUSES: SubStatus[] = ['holding', 'reservation'];

/** Short label for the card chip and the column counters. */
export const SUB_STATUS_LABEL: Record<SubStatus, string> = {
  holding: 'Holding',
  reservation: 'Reservation',
};

/** One-line explanation shown beside each choice in the Change Status dialog. */
export const SUB_STATUS_HINT: Record<SubStatus, string> = {
  holding: 'no money down yet',
  reservation: 'reservation fee paid',
};

/** The single letter used by the two counters in the column header (H 14 · R 8). */
export const SUB_STATUS_INITIAL: Record<SubStatus, string> = { holding: 'H', reservation: 'R' };

export function isSubStatus(v: unknown): v is SubStatus {
  return v === 'holding' || v === 'reservation';
}

/** True when a move to this stage cannot be made without asking which sub status it is. */
export function needsSubStatus(stageKey?: string | null): boolean {
  return stageKey === MERGED_STAGE;
}
