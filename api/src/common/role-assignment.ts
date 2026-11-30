import { ForbiddenException } from '@nestjs/common';
import { ROLE_RANK } from './role-access';

/**
 * Nobody hands out more than they hold (owner, 2026-11-30).
 *
 * Until this, RolesGuard let a manager through every @Roles, and neither /users nor the People
 * master checked WHO was changing a role. A manager could make anyone - themselves included - a
 * super_admin, reset an administrator's password, or delete one. Removing the bypass alone would not
 * close it: managers keep account management (owner's choice), so the rule has to sit where roles
 * are written. Every writer of User.role / additionalRoles calls this:
 *   user.service create / update / resetPassword / delete, people.service createPerson / updatePerson.
 *
 * The rule, for every actor except super_admin:
 *   - may not give a role ranked above their own (ROLE_RANK: super_admin > admin > manager > ...);
 *   - may not change, reset, disable or delete an account ranked above their own - an account's
 *     rank is the highest of its role and its additional roles;
 *   - may not change their own role or additional roles.
 * Same rank is allowed: "not above your own level" (owner's wording).
 */
export const rankOf = (role?: string | null): number => {
  const i = ROLE_RANK.indexOf(role ?? '');
  return i === -1 ? ROLE_RANK.length : i;
};

/** The highest-ranked of a role and its additional roles (lowest index). */
export const accountRank = (role?: string | null, additional?: readonly string[] | null): number =>
  Math.min(rankOf(role), ...(additional ?? []).map(rankOf));

export interface AccountChange {
  actorId?: string | null;
  actorRole?: string | null;
  /** The account being changed, as it is now. Absent when creating one. */
  targetId?: string | null;
  targetRole?: string | null;
  targetAdditionalRoles?: readonly string[] | null;
  /** The roles being given; undefined when the change does not touch roles. */
  newRole?: string | null;
  newAdditionalRoles?: readonly string[] | null;
}

export function assertMayChangeAccount(c: AccountChange): void {
  if (c.actorRole === 'super_admin') return;
  const mine = rankOf(c.actorRole);

  if (c.targetId || c.targetRole !== undefined) {
    if (accountRank(c.targetRole, c.targetAdditionalRoles) < mine) {
      throw new ForbiddenException('You cannot change an account above your own role');
    }
  }
  const giving = [c.newRole, ...(c.newAdditionalRoles ?? [])].filter((r): r is string => !!r);
  if (giving.some((r) => rankOf(r) < mine)) {
    throw new ForbiddenException('You cannot give a role above your own');
  }
  const touchesRoles = c.newRole !== undefined || c.newAdditionalRoles !== undefined;
  if (touchesRoles && c.actorId && c.targetId && c.actorId === c.targetId) {
    throw new ForbiddenException('You cannot change your own role');
  }
}
