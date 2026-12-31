import { PrismaService } from '../prisma/prisma.service';
import { PlanForPhotos, PlanPhotoRows, dayText, markLettersOfPlan } from './visit-photos.rules';

/**
 * The rows `photosOfPlans` (visit-photos.rules.ts) decides from: one read per place a plan keeps its
 * photos, for all the plans at once. A place that cannot be read is told to `warn` and left out - a
 * photo is never a reason for a page to fail.
 *
 * The Visits page read these on its own until 2026-12-27; the Home feed shows the same photos on its
 * cards (owner, 2026-12-27: "The photo of the activities need to show also here or the attached
 * file"), so both read them here and neither keeps a copy of the queries.
 */
export async function readPlanPhotoRows(
  db: PrismaService, plans: PlanForPhotos[], warn: (what: string, e: unknown) => void = () => undefined,
): Promise<PlanPhotoRows> {
  const empty: PlanPhotoRows = { checkins: [], work: [], attachments: [], marks: [], conversations: [] };
  if (!plans.length) return empty;
  const ids = plans.map((p) => p.id);
  const letters = [...new Set(plans.flatMap((p) => markLettersOfPlan(p)))];
  const days = [...new Set(plans.map((p) => dayText(p.planDate)))].map((d) => new Date(`${d}T00:00:00.000Z`));
  const read = async <T>(what: string, q: () => Promise<T[]>): Promise<T[]> => {
    try { return await q(); } catch (e) { warn(what, e); return []; }
  };
  const [checkins, work, attachments, marks, conversations] = await Promise.all([
    read('check-in photos', () => db.visitCheckin.findMany({
      where: { visitPlanId: { in: ids } },
      select: { visitPlanId: true, photos: { select: { url: true, phase: true, takenAt: true }, orderBy: { takenAt: 'asc' } } },
    })),
    read('work photos', () => db.visitWorkPhoto.findMany({
      where: { visitPlanId: { in: ids } },
      select: { visitPlanId: true, url: true, caption: true, takenAt: true },
      orderBy: { takenAt: 'asc' },
    })),
    read('plan files', () => db.attachment.findMany({
      where: { entity: 'visit_plan', entityId: { in: ids } },
      select: { id: true, entityId: true, name: true, contentType: true, size: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    })),
    // no key to the plan: the cells of these agencies, sellers and days; photosOfPlans pairs them
    read('Agency Matrix photos', () => db.agencyActivityMark.findMany({
      where: {
        agencyId: { in: [...new Set(plans.map((p) => p.agencyId))] },
        employeeId: { in: [...new Set(plans.map((p) => p.employeeId))] },
        date: { in: days },
        activityType: { in: letters },
      },
      select: { agencyId: true, employeeId: true, date: true, activityType: true, photoUrl: true, preCheck: true, updatedAt: true },
      take: 5000,
    })),
    read('conversation log files', () => db.conversationLog.findMany({
      where: { visitPlanId: { in: ids } },
      select: { visitPlanId: true, attachments: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    })),
  ]);
  return { checkins, work, attachments, marks, conversations };
}
