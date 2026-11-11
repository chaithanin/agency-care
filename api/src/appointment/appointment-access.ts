import { Prisma } from '@prisma/client';
import type { WorkVisibilityService } from '../common/work-visibility';
import type { RequestUser } from '../common/current-user.decorator';

/**
 * Who may READ one appointment (2026-11-11).
 *
 * ── Why this file exists ───────────────────────────────────────────────────
 *
 * `GET /appointments/:id` had no check at all. Its handler was
 *
 *     async findOne(@Param('id') id: string)
 *
 * — no caller, no `@Roles` — behind a controller-level `JwtAuthGuard`, returning the appointment
 * with its report, its attachments and the agency's phone number. Any signed-in account could read
 * any appointment by id. It went unnoticed because nothing linked to it until #323 gave it a caller.
 *
 * ── Why the obvious fix is the wrong one ───────────────────────────────────
 *
 * The `@Patch(':id')` twenty-five lines below has a rule right there:
 *
 *     if (!isAdmin && appt.createdById !== userId && appt.saleId !== userId) throw Forbidden
 *
 * Copying it would have broken the link #323 just built. That rule is about WRITING. There were
 * already TWO read scopes for this same entity, and they disagree:
 *
 *   appointment.controller (the All Appointments list)   a closer sees only their OWN old-form rows
 *   gallery-appointment.service.visibleTodayOr           a closer sees their TEAM's, and co-sellers
 *
 * My Day and the Dashboard use the second. So a closer sees a teammate's appointment there, clicks
 * it, and a rule built from the first would answer "not found" for a row that is on their screen.
 *
 * A read gate must be at least as wide as the widest list that links to it, or it turns a visible
 * row into a dead link. So the ladder wins, and it lives here instead of being copied a third time
 * — `agency-care-two-rules-one-person` is this codebase's most repeated defect and the fix for it
 * is never a fourth copy.
 *
 * ── The ladder, unchanged ──────────────────────────────────────────────────
 *
 *   gallery appointments (meetingMode set)  every internal account — a shared resource, and
 *                                           narrowing it would take away a view people have
 *   company (manager/super_admin/admin)     every appointment
 *   team    (closer, by role or position)   their team's, plus their own
 *   self    everyone else                   their own, including the ones they co-sell
 *
 * `null` means "no restriction", so a company-level caller adds no clause rather than an OR over
 * every user id in the business.
 */
export async function appointmentReadOr(
  visibility: WorkVisibilityService,
  user: RequestUser,
  /** Called when a team lead has no team set — a configuration fault worth a log line, not a throw. */
  onMissingTeam?: (userId: string) => void,
): Promise<Prisma.AppointmentWhereInput[] | null> {
  const level = await visibility.levelFor(user);
  if (level === 'company') return null;

  let ids = [user.id];
  if (level === 'team') {
    const scope = await visibility.teamScope(user.id);
    // `null` is "no team on the employee record", which is a configuration fault and NOT the same
    // as a team of one — see common/work-visibility.ts. Falling back to own records is the safe
    // direction; saying so in the log is how it gets found instead of looking like a quiet day.
    if (scope) ids = scope;
    else onMissingTeam?.(user.id);
  }

  return [
    { meetingMode: { not: null } },
    { saleId: { in: ids } },
    { closerId: { in: ids } },
    { createdById: { in: ids } },
    { coSaleIds: { hasSome: ids } },
  ];
}
