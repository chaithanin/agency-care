/**
 * Map a Follow-up / Report Status value to its Kanban (DealStage) key, so that updating the
 * status auto-moves the deal card to the matching bucket. Keys must match the seeded stages
 * in PrismaService (note: reservation → 'reserve', closed deal → 'completed').
 */
export const RS_TO_STAGE: Record<string, string> = {
  holding: 'holding',
  reservation: 'reserve',
  open: 'open',
  first_follow_up: 'first_follow_up',
  second_follow_up: 'second_follow_up',
  third_follow_up: 'third_follow_up',
  fourth_follow_up: 'fourth_follow_up',
  missed: 'missed',
  closed_deal: 'completed',
  completed: 'completed',
  cancelled: 'cancelled',
};

export function stageForReportStatus(rs?: string | null): string | null {
  if (!rs) return null;
  return RS_TO_STAGE[rs] ?? null;
}

/** Column keys of the Lead Status Quantitative Report, aligned to the active Kanban stages. */
export type ReportBucket =
  | 'holding' | 'reservation' | 'open'
  | 'followUp1' | 'followUp2' | 'followUp3' | 'followUp4'
  | 'missed' | 'closedDeals' | 'cancelled';

/**
 * Map a current DealStage key (Booking.status) to its Lead Status report bucket. The report
 * classifies each deal by its CURRENT stage — the same source of truth as the Kanban board —
 * instead of a possibly-stale reportStatus, so one deal = one current stage = one report bucket.
 * Keys are the active KANBAN17 stages seeded in PrismaService.
 */
export const STAGE_TO_BUCKET: Record<string, ReportBucket> = {
  holding: 'holding',
  reserve: 'reservation',
  open: 'open',
  first_follow_up: 'followUp1',
  second_follow_up: 'followUp2',
  third_follow_up: 'followUp3',
  fourth_follow_up: 'followUp4',
  missed: 'missed',
  completed: 'closedDeals',
  cancelled: 'cancelled',
};

export function bucketForStage(stage?: string | null): ReportBucket | null {
  if (!stage) return null;
  return STAGE_TO_BUCKET[stage] ?? null;
}

/**
 * Reverse of RS_TO_STAGE: a current DealStage key (Booking.status) → its canonical Follow-up /
 * Report Status value (the value offered in the Report Status dropdowns). Used to keep a linked
 * lead's reportStatus in sync when the deal's Kanban stage changes (e.g. via drag/drop), so the
 * customer/lead side panel reflects the board. Keys are the active Kanban stages; reserve maps back
 * to 'reservation' to mirror RS_TO_STAGE.reservation = 'reserve'.
 */
export const STAGE_TO_REPORT_STATUS: Record<string, string> = {
  holding: 'holding',
  reserve: 'reservation',
  open: 'open',
  first_follow_up: 'first_follow_up',
  second_follow_up: 'second_follow_up',
  third_follow_up: 'third_follow_up',
  fourth_follow_up: 'fourth_follow_up',
  missed: 'missed',
  completed: 'completed',
  cancelled: 'cancelled',
};

export function reportStatusForStage(stage?: string | null): string | null {
  if (!stage) return null;
  return STAGE_TO_REPORT_STATUS[stage] ?? null;
}
