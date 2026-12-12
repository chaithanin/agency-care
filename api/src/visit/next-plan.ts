import { Prisma } from '@prisma/client';
import { ACTIVITY_KIND_DEFS, kindOf, nextKindFor } from './activity-kinds';

type PlanLike = {
  id: string; agencyId: string; employeeId: string;
  activityKind?: string | null; workflowTemplate?: string | null; communicationType?: string | null;
  participantEmployeeIds?: string[]; coUserIds?: string[]; actionType?: string | null;
};

/**
 * #activity-overhaul — choosing the "next plan" date in the report's Next Action step schedules the
 * follow-up activity by itself and links it to this one (`previousPlanId`).
 *
 * Idempotent: saving Next Action twice (or changing the date) moves the SAME follow-up instead of
 * stacking duplicates — it is found by `previousPlanId` and only touched while it is still open.
 * Returns the follow-up's id, or null when there is no date.
 */
export async function ensureNextPlan(
  prisma: Pick<Prisma.TransactionClient, 'visitPlan'>,
  plan: PlanLike,
  nextActionType: string,
  when: Date | null,
): Promise<{ id: string; created: boolean } | null> {
  if (!when || isNaN(when.getTime())) return null;
  const planDate = new Date(when.toISOString().slice(0, 10));
  const kind = nextKindFor(kindOf(plan), nextActionType);
  const def = ACTIVITY_KIND_DEFS[kind];

  const existing = await prisma.visitPlan.findFirst({
    where: { previousPlanId: plan.id, status: { notIn: ['cancelled'] as never } },
    select: { id: true, status: true },
  });
  if (existing) {
    if (existing.status === 'done') return { id: existing.id, created: false }; // already carried out — leave it alone
    await prisma.visitPlan.update({ where: { id: existing.id }, data: { planDate, activityKind: kind, workflowTemplate: def.template, actionType: nextActionType.replace(/_/g, ' ') } });
    return { id: existing.id, created: false };
  }
  const created = await prisma.visitPlan.create({
    data: {
      agencyId: plan.agencyId, employeeId: plan.employeeId, planDate,
      activityKind: kind, workflowTemplate: def.template, actionType: nextActionType.replace(/_/g, ' '),
      previousPlanId: plan.id,
      participantEmployeeIds: plan.participantEmployeeIds ?? [], coUserIds: plan.coUserIds ?? [],
      note: undefined,
    } as never,
    select: { id: true },
  });
  return { id: created.id, created: true };
}
