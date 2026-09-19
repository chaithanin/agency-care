/**
 * The hinge between a deal's Kanban stage and the Follow-up / Report Status (the "sub status").
 *
 * Phase 1 (Sales CRM Restructure) merges Holding and Reservation into ONE funnel stage while the
 * two must stay separable in every report:
 *
 *     Funnel Stage : holding_reservation
 *     Sub Status   : holding | reservation
 *
 * That is why `bucketForStage` and `reportStatusForStage` now take the sub status as well: the
 * stage alone can no longer decide which report column a deal belongs in. Passing only the stage
 * for a merged deal returns null rather than guessing — a guess is how the two get mixed up and the
 * conversion figures stop meaning anything.
 *
 * The old keys `holding` and `reserve` are still understood everywhere (old rows, bookmarked links
 * like `?status=holding`, and the mobile app), so nothing that worked before stops working.
 */

/** The merged funnel stage Phase 1 introduces. */
export const MERGED_STAGE = 'holding_reservation';

/** The two sub statuses that live under the merged stage. */
export type SubStatus = 'holding' | 'reservation';
export const SUB_STATUSES: SubStatus[] = ['holding', 'reservation'];

/** Stage keys retired by the merge. Kept resolvable for old rows, links and the mobile app. */
export const LEGACY_STAGES: Record<string, { stage: string; subStatus: SubStatus }> = {
  holding: { stage: MERGED_STAGE, subStatus: 'holding' },
  reserve: { stage: MERGED_STAGE, subStatus: 'reservation' },
};

export function isSubStatus(v: unknown): v is SubStatus {
  return v === 'holding' || v === 'reservation';
}

/**
 * Map a Follow-up / Report Status value to its Kanban (DealStage) key. Holding and Reservation both
 * land on the merged stage now; use `subStatusForReportStatus` to keep which one it was.
 */
export const RS_TO_STAGE: Record<string, string> = {
  holding: MERGED_STAGE,
  reservation: MERGED_STAGE,
  open: 'open',
  first_follow_up: 'first_follow_up',
  second_follow_up: 'second_follow_up',
  third_follow_up: 'third_follow_up',
  fourth_follow_up: 'fourth_follow_up',
  missed: 'missed',
  completed: 'completed',
  cancelled: 'cancelled',
};

export function stageForReportStatus(rs?: string | null): string | null {
  if (!rs) return null;
  return RS_TO_STAGE[rs] ?? null;
}

/** The sub status a report status implies, or null when the stage is not the merged one. */
export function subStatusForReportStatus(rs?: string | null): SubStatus | null {
  return isSubStatus(rs) ? rs : null;
}

/** Column keys of the Lead Status Quantitative Report — holding and reservation stay separate. */
export type ReportBucket =
  | 'holding' | 'reservation' | 'open'
  | 'followUp1' | 'followUp2' | 'followUp3' | 'followUp4'
  | 'missed' | 'closedDeals' | 'cancelled';

/** Stages that decide their report column on their own (everything except the merged stage). */
export const STAGE_TO_BUCKET: Record<string, ReportBucket> = {
  holding: 'holding', // legacy row, still resolves
  reserve: 'reservation', // legacy row, still resolves
  open: 'open',
  first_follow_up: 'followUp1',
  second_follow_up: 'followUp2',
  third_follow_up: 'followUp3',
  fourth_follow_up: 'followUp4',
  missed: 'missed',
  completed: 'closedDeals',
  cancelled: 'cancelled',
};

/**
 * Which report column a deal belongs in.
 *
 * For the merged stage the sub status decides, so the Lead Status report keeps showing Holding and
 * Reservation as two columns with the same numbers as before. A merged deal with no sub status
 * returns null (it is counted as a customer, but in no stage column) — the migration backfills
 * `sub_status` before `status` is changed precisely so this cannot happen for real rows.
 */
export function bucketForStage(stage?: string | null, subStatus?: string | null): ReportBucket | null {
  if (!stage) return null;
  if (stage === MERGED_STAGE) {
    if (subStatus === 'reservation') return 'reservation';
    if (subStatus === 'holding') return 'holding';
    return null;
  }
  return STAGE_TO_BUCKET[stage] ?? null;
}

/** Reverse of RS_TO_STAGE — a stage (plus sub status when merged) → its Report Status value. */
export const STAGE_TO_REPORT_STATUS: Record<string, string> = {
  holding: 'holding', // legacy row
  reserve: 'reservation', // legacy row
  open: 'open',
  first_follow_up: 'first_follow_up',
  second_follow_up: 'second_follow_up',
  third_follow_up: 'third_follow_up',
  fourth_follow_up: 'fourth_follow_up',
  missed: 'missed',
  completed: 'completed',
  cancelled: 'cancelled',
};

/**
 * The Report Status that matches a stage. The merged stage needs the sub status; without one this
 * returns null so the caller asks instead of picking a side (Migration sheet, "a consequence worth
 * planning for").
 */
export function reportStatusForStage(stage?: string | null, subStatus?: string | null): string | null {
  if (!stage) return null;
  if (stage === MERGED_STAGE) return isSubStatus(subStatus) ? subStatus : null;
  return STAGE_TO_REPORT_STATUS[stage] ?? null;
}

/**
 * Translate a stage value that arrived from outside — a bookmarked `?status=holding`, a saved
 * filter, or the mobile app — into what to match on today. Keep this for at least two months
 * (Migration sheet, release step 5).
 */
export function normaliseStageFilter(value?: string | null): { stage: string; subStatus?: SubStatus } | null {
  if (!value) return null;
  const legacy = LEGACY_STAGES[value];
  if (legacy) return { stage: legacy.stage, subStatus: legacy.subStatus };
  return { stage: value };
}

/** True when a stage change into `stage` cannot be completed without being told the sub status. */
export function needsSubStatus(stage?: string | null): boolean {
  return stage === MERGED_STAGE;
}
