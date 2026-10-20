/**
 * Who the signed-in person is allowed to be — the server's copy of the rule.
 *
 * `web/src/auth/roleAccess.ts` settled this for the UI on 17 October (owner: "fallback ไป role
 * ถาวร ทำให้ตรงกันทั้งแอป"). The server went on deciding six of its own gates from `activeRole`
 * alone, which is how a manager or closer came to be refused work across teams on 19 October.
 *
 * ── Why consulting both is safe ─────────────────────────────────────────────
 *
 * `switchRole` only accepts a role the account actually holds — `[user.role, ...additionalRoles]`
 * — so `activeRole` can never be a role the person was not given. It can sit ABOVE the permanent
 * role (a salesperson who also holds manager) or BELOW it (an admin viewing as sales), so neither
 * one alone answers "may they".
 *
 * ── The rule ────────────────────────────────────────────────────────────────
 *
 *   permission   either role grants it          can(user, [...])
 *   self-scope   scoped only if BOTH say sales  isSalesOnly(user)
 *   one string   the more privileged of the two effectiveRole(user)
 *
 * A VIEW — which dashboard to draw, whose numbers to load by default — may still read `activeRole`
 * alone, and those sites deliberately do not use this module.
 */

export interface RoleHolder {
  role?: string | null;
  activeRole?: string | null;
}

/** Does either of this person's roles appear in `roles`? */
export function can(user: RoleHolder | null | undefined, roles: readonly string[]): boolean {
  if (!user) return false;
  const permanent = user.role ?? '';
  const active = user.activeRole ?? '';
  return (!!permanent && roles.includes(permanent)) || (!!active && roles.includes(active));
}

/**
 * Is this person a plain salesperson — by BOTH roles?
 *
 * For the gates written as `activeRole === 'sales'`. Expressed this way rather than as a list of
 * manager-ish roles so hr, marketing, support and the rest keep behaving exactly as they did; the
 * only thing that changes is that an admin whose switcher says `sales` is no longer mistaken for
 * one — and those are the accounts that commonly have no employee record, so the old check sent
 * them into a self-lookup that threw.
 */
export function isSalesOnly(user: RoleHolder | null | undefined): boolean {
  if (!user) return true;
  const permanent = user.role ?? '';
  const active = user.activeRole ?? permanent;
  return permanent === 'sales' && active === 'sales';
}

/** The opposite, for gates that read `activeRole !== 'sales'`. */
export function isAboveSales(user: RoleHolder | null | undefined): boolean {
  return !isSalesOnly(user);
}

/** Most privileged first. Kept identical to the web copy; a test compares the two. */
export const ROLE_RANK: readonly string[] = [
  'super_admin', 'admin', 'manager', 'closer', 'hr', 'marketing', 'support', 'sales',
  'read_only', 'agency_user',
];

/**
 * The higher of the two roles by {@link ROLE_RANK}, for the few places that must hand ONE role
 * string to something that grades it. A role missing from the list is treated as the least
 * privileged, so an unknown role can never out-rank a known one.
 */
export function effectiveRole(user: RoleHolder | null | undefined, fallback = 'sales'): string {
  const permanent = user?.role ?? '';
  const active = user?.activeRole ?? '';
  if (!permanent && !active) return fallback;
  const rank = (r: string) => {
    const i = ROLE_RANK.indexOf(r);
    return i === -1 ? ROLE_RANK.length : i;
  };
  if (!permanent) return active;
  if (!active) return permanent;
  return rank(active) <= rank(permanent) ? active : permanent;
}

/** The lists the gates share, named so a module cannot quietly invent its own. */
export const ADMIN_ROLES = ['manager', 'super_admin', 'admin'] as const;
export const ADMIN_OR_CLOSER_ROLES = ['manager', 'super_admin', 'admin', 'closer'] as const;
