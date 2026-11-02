import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RoleHolder } from './role-access';

/**
 * Whose work may this person look at? (owner, 2026-11-02: "อยากให้ closer เห็นของ sale และ
 * เลเวลสูงกว่า เห็นของ เลเวลต่ำกว่า ทั้งหมด")
 *
 * ## What was wrong
 *
 * `UserRole` has said this since the enum was written:
 *
 *     closer // หัวหน้าทีม — เห็นเฉพาะทีมตัวเอง
 *
 * and nothing implemented it. Every gate that decides "may I view somebody else's work" tests
 * `['manager','super_admin','admin']` — written out by hand, the same three strings, in dozens of
 * files — so a closer has only ever seen their own day. The documented intent was dead, which is
 * this codebase's most frequent defect shape: a rule stated in a comment and enforced nowhere.
 *
 * ## The levels
 *
 * Two owner decisions on 2026-11-02 define them, and both are the reason this is a new module
 * rather than a reuse of `ROLE_RANK`:
 *
 *   1. **A closer sees their own team, not every salesperson.** The enum comment was right and
 *      "ทั้งหมด" means all of a team member's work, not all of the company's people.
 *   2. **HR, Marketing and Support are NOT on this ladder.** `ROLE_RANK` in `role-access.ts` places
 *      `closer` above `hr` and `marketing`, because it answers a different question — which of the
 *      two roles one account holds is the more privileged, for role switching. Reusing it here
 *      would hand every closer the HR and Marketing records as a side effect of a ranking built for
 *      something else. That is the "two rules decide one thing" bug this project keeps producing,
 *      so the sales line is written out here, once, on purpose.
 *
 *     company   manager, super_admin, admin   every person
 *     team      closer                        their own team, and themselves
 *     self      everyone else                 themselves only
 *
 * `self` is the default for any role not named, so a role added to the enum later is private until
 * somebody deliberately places it — the safe direction for a visibility rule to fail in.
 *
 * ## Why a closer with no team is an ERROR and not an empty list
 *
 * A team comes from `Employee.teamId`, and nothing guarantees it is filled in. If an unplaced closer
 * simply got an empty result, the screen would show "no visits" — identical to a real quiet day, and
 * identical to the permission bug this module exists to fix. Nobody would ever find out that the
 * reason was an unset field on an employee record.
 *
 * So {@link teamScope} returns `null` for "no team" as distinct from `[]` for "a team with nobody
 * else in it", and callers say which it is. The empty-but-real team is a legitimate answer; the
 * missing team is a configuration fault and must read as one.
 */

/** How wide this person's view is. Ordered widest first. */
export type WorkVisibility = 'company' | 'team' | 'self';

/** Roles that see every person's work. The three strings that were written out by hand everywhere. */
export const COMPANY_WIDE_ROLES = ['manager', 'super_admin', 'admin'] as const;

/** Roles that lead a team and see it. */
export const TEAM_LEAD_ROLES = ['closer'] as const;

const has = (roles: readonly string[], user: RoleHolder | null | undefined): boolean => {
  if (!user) return false;
  const permanent = user.role ?? '';
  const active = user.activeRole ?? '';
  return (!!permanent && roles.includes(permanent)) || (!!active && roles.includes(active));
};

/**
 * This person's level.
 *
 * Both roles are consulted, for the reason `role-access.ts` sets out: `activeRole` can sit above
 * the permanent role or below it, so neither alone answers "may they". Granting on either means
 * switching roles can never take away a view somebody already had.
 */
export function workVisibility(user: RoleHolder | null | undefined): WorkVisibility {
  if (has(COMPANY_WIDE_ROLES, user)) return 'company';
  if (has(TEAM_LEAD_ROLES, user)) return 'team';
  return 'self';
}

/** Does this person see more than their own work? Not the same as "is a manager". */
export function seesOthers(user: RoleHolder | null | undefined): boolean {
  return workVisibility(user) !== 'self';
}

/** Why a request to view somebody else was refused, in the words the caller should use. */
export const NO_TEAM_MESSAGE =
  'You lead no team yet — ask an admin to set your team on your employee record';
export const NOT_YOUR_TEAM_MESSAGE = 'That person is not on your team';
export const NOT_ALLOWED_MESSAGE = 'You can only view your own work';

@Injectable()
export class WorkVisibilityService {
  constructor(private prisma: PrismaService) {}

  /**
   * The user ids a team lead may view, themselves included.
   *
   * ## Two sources, because the product already used both
   *
   * `Employee.teamId` is the team somebody BELONGS to. `Team.leaderId` is the team somebody LEADS.
   * They are different fields and a closer can have one without the other — lead team A while being
   * filed under team B, or lead a team while carrying no `teamId` at all.
   *
   * The first version of this module read only `teamId`, which made it NARROWER than code that was
   * already shipping: `agency-matrix.service.ts` has taken the union of led teams and own team since
   * it was written, and `compliance-reminder.service.ts` routes a sales reminder to
   * `Team.leaderId`. A closer who leads a team they are not filed under would have been shown their
   * sellers by the Matrix and refused by My Day — the same person, two answers, which is the exact
   * defect class this module exists to end.
   *
   * `null` means neither field names a team — a configuration fault, not an empty team. See the
   * module note: collapsing the two is what makes a permission bug look like a quiet day.
   *
   * Members with no login account are skipped, because a user id is what every caller filters on.
   */
  async teamScope(userId: string): Promise<string[] | null> {
    const me = await this.prisma.employee.findUnique({
      where: { userId },
      select: { id: true, teamId: true },
    });
    if (!me) return null;
    const led = await this.prisma.team.findMany({ where: { leaderId: me.id }, select: { id: true } });
    const teamIds = new Set(led.map((t) => t.id));
    if (me.teamId) teamIds.add(me.teamId);
    if (teamIds.size === 0) return null;
    const members = await this.prisma.employee.findMany({
      where: { teamId: { in: [...teamIds] }, isActive: true, userId: { not: null } },
      select: { userId: true },
    });
    const ids = members.map((m) => m.userId as string);
    return ids.includes(userId) ? ids : [...ids, userId];
  }

  /**
   * This person's level, including the POSITION half of the answer.
   *
   * Role and position are separate fields in this system — `common/positions.ts` says so and the
   * employee form sets them independently — so somebody can be a closer by position while their
   * login role is still `sales`. `agency-matrix.service.ts` has always granted on either
   * (`me.position === 'closer' || user.role === 'closer' || user.activeRole === 'closer'`), so
   * reading only the role here would again give one person two answers.
   *
   * Only ever widens: a role that already grants `company` is not downgraded by a position, and the
   * employee lookup is skipped entirely unless the role-only answer was `self`.
   */
  async levelFor(user: (RoleHolder & { id: string })): Promise<WorkVisibility> {
    const byRole = workVisibility(user);
    if (byRole !== 'self') return byRole;
    const emp = await this.prisma.employee.findUnique({
      where: { userId: user.id },
      select: { position: true },
    });
    return emp?.position === 'closer' ? 'team' : 'self';
  }

  /**
   * May `user` look at `targetUserId`'s work?
   *
   * Returns the reason when the answer is no, so each caller can refuse with a message that says
   * which of the three things went wrong rather than a bare 403. Looking at your own work is always
   * allowed, at every level.
   */
  async canView(
    user: (RoleHolder & { id: string }) | null | undefined,
    targetUserId: string,
  ): Promise<{ allowed: boolean; reason?: string }> {
    if (!user) return { allowed: false, reason: NOT_ALLOWED_MESSAGE };
    if (targetUserId === user.id) return { allowed: true };
    const level = await this.levelFor(user);
    if (level === 'company') return { allowed: true };
    if (level === 'self') return { allowed: false, reason: NOT_ALLOWED_MESSAGE };
    const scope = await this.teamScope(user.id);
    if (scope === null) return { allowed: false, reason: NO_TEAM_MESSAGE };
    return scope.includes(targetUserId)
      ? { allowed: true }
      : { allowed: false, reason: NOT_YOUR_TEAM_MESSAGE };
  }

  /**
   * Which user id a "view this person instead" parameter should resolve to.
   *
   * The shape every `?saleId=` / `?employeeId=` gate needs: no parameter means me, a parameter I may
   * view means them, and a parameter I may not view is refused out loud. The old code silently fell
   * back to the caller's own id, so a closer picking a colleague saw their OWN day with that
   * colleague's name in the box — wrong data presented as right, which is worse than a refusal.
   */
  async resolveTarget(
    user: (RoleHolder & { id: string }),
    requested?: string | null,
  ): Promise<{ userId: string; refusedReason?: string }> {
    if (!requested || requested === user.id) return { userId: user.id };
    const { allowed, reason } = await this.canView(user, requested);
    return allowed ? { userId: requested } : { userId: user.id, refusedReason: reason };
  }
}
