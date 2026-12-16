/**
 * Who the signed-in person is allowed to be, for the UI's own gates (owner, 2026-10-17:
 * "fallback ไป role ถาวร ทำให้ตรงกันทั้งแอป").
 *
 * ── The problem this fixes ───────────────────────────────────────────────────
 *
 * A person has two roles: `role`, the permanent one the server decides everything from, and
 * `activeRole`, the role switcher — a VIEW, set per session, which may sit at `sales` simply
 * because nobody changed it. The app read them inconsistently:
 *
 *   · `Layout` asked "does EITHER role grant this?", so the menu stayed where it belonged;
 *   · about twenty pages asked only `activeRole`, or `activeRole ?? role`, which is the same thing
 *     whenever activeRole is set.
 *
 * So an administrator whose switcher sat at `sales` saw the menu and then found the page empty of
 * the controls that menu promised. Three separate 403s on 17 October came from the same split
 * between what the UI offered and what the server allowed.
 *
 * ── The rule ────────────────────────────────────────────────────────────────
 *
 * For a PERMISSION, either role grants it: `can(user, [...])`. The switcher is not a way to drop
 * privileges, and it never granted any — the server decides from the permanent role regardless, so
 * a UI that hides a control the server would allow only wastes the person's time.
 *
 * For a VIEW — which dashboard to draw, whose numbers to load — `activeRole` alone is still right,
 * and those sites deliberately do not use this module.
 */
/** A person, as little of one as these checks need. */
export interface RoleHolder {
  role?: string | null;
  activeRole?: string | null;
}

/**
 * Does either of this person's roles appear in `roles`?
 *
 * Both are consulted on purpose. `activeRole` can be ABOVE the permanent role (an account whose
 * permanent role is `manager` may hold an elevated switcher) and it can be below it (an admin
 * viewing as sales), so neither one alone answers "may they".
 */
export function can(user: RoleHolder | null | undefined, roles: readonly string[]): boolean {
  if (!user) return false;
  const permanent = user.role ?? '';
  const active = user.activeRole ?? '';
  return (!!permanent && roles.includes(permanent)) || (!!active && roles.includes(active));
}

/**
 * Is this person a plain salesperson — by BOTH roles?
 *
 * For the gates written as `activeRole !== 'sales'`. Expressed this way rather than as a list of
 * manager-ish roles so that hr, marketing, support and the rest keep behaving exactly as they did;
 * the only thing that changes is that an admin whose switcher says `sales` is no longer mistaken
 * for one.
 */
export function isSalesOnly(user: RoleHolder | null | undefined): boolean {
  if (!user) return true;
  const permanent = user.role ?? '';
  const active = user.activeRole ?? permanent;
  return permanent === 'sales' && active === 'sales';
}

/** The opposite of {@link isSalesOnly}, for the many gates that read `activeRole !== 'sales'`. */
export function isAboveSales(user: RoleHolder | null | undefined): boolean {
  return !isSalesOnly(user);
}

/**
 * Most privileged first. Only for the few places that must pass ONE role string on to something
 * that grades it — a permission matrix, a server query — where "either role grants it" cannot be
 * expressed as a boolean.
 */
export const ROLE_RANK: readonly string[] = [
  'super_admin', 'admin', 'manager', 'closer', 'hr', 'marketing', 'support', 'sales',
  'read_only', 'agency_user',
];

/**
 * The higher of the two roles by {@link ROLE_RANK}. A role missing from the rank list is treated as
 * the least privileged, so an unknown role can never out-rank a known one.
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

/** The lists the gates share, named so a page cannot quietly invent its own. */
export const ADMIN_ROLES = ['manager', 'super_admin', 'admin'] as const;
export const ADMIN_OR_CLOSER_ROLES = ['manager', 'super_admin', 'admin', 'closer'] as const;

/**
 * The sales team, as the Booking page lets it in (owner, 2026-12-15, #15: sellers may open Booking,
 * each to the deals they are on). Server twin: BOOKING_READ_ROLES in
 * api/src/booking/booking-list.rules.ts, where `staff` and `read_only` count as sales. Which deals
 * each of them sees is the server's rule, not this list's.
 */
export const SALES_TEAM_ROLES = ['closer', 'sales', 'staff', 'read_only'] as const;

/** May this person open the Booking page: management, or the sales team. */
export function seesBookings(user: RoleHolder | null | undefined): boolean {
  return can(user, ADMIN_ROLES) || can(user, SALES_TEAM_ROLES);
}
