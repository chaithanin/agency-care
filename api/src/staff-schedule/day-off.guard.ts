import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { dayKey, dayOffError, dayOffIndex, isOffOn } from './day-off.rules';

/**
 * Refuse to put work on somebody's day off (AC-07). Used wherever a plan is made for a date: the plan
 * forms (VisitService) and the follow-up a report must end with (SellerFollowUpService).
 *
 * The whole lookup is guarded, not just the promise: a query that rejects and a schedule table that
 * cannot be reached at all are the same thing to a caller, and the rule is the same for both - do not
 * block real work because the schedule could not be read. The refusal is deliberately OUTSIDE this
 * guard, so a genuine day off still throws.
 */
export async function assertNotOnDayOff(prisma: PrismaService, employeeId: string, dates: Date[], employeeName?: string): Promise<void> {
  const keys = [...new Set(dates.map((d) => dayKey(d)).filter(Boolean))];
  if (!keys.length) return;
  let rows: { employeeId: string; date: Date; type: string }[] = [];
  try {
    rows = await prisma.staffSchedule.findMany({
      where: { employeeId, type: 'day_off', date: { in: keys.map((k) => new Date(`${k}T00:00:00.000Z`)) } },
      select: { employeeId: true, date: true, type: true },
    });
  } catch {
    return;
  }
  if (!rows.length) return;
  const index = dayOffIndex(rows);
  const hit = keys.filter((k) => isOffOn(index, employeeId, k));
  if (!hit.length) return;
  throw new BadRequestException(dayOffError(employeeName ?? '', hit));
}
