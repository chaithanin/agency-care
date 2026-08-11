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
  missed: 'missed',
  closed_deal: 'completed',
  completed: 'completed',
  cancelled: 'cancelled',
};

export function stageForReportStatus(rs?: string | null): string | null {
  if (!rs) return null;
  return RS_TO_STAGE[rs] ?? null;
}
