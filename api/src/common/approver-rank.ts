/**
 * Who may approve whose request - ONE rule for leave, expenses and purchase requests
 * (owner, 2026-12-01).
 *
 * The owner's answers, word for word in effect:
 *   1. Nobody approves their own leave - "someone higher" does.
 *   2. Leave is approved by a manager or higher.
 *   3. A manager may not approve their own expense or PR - "someone higher" does.
 *   4. A manager's own request goes to ANOTHER manager (manager is the top business role; admin and
 *      super_admin sit in the same top tier). A closer keeps approving expenses and PRs of the
 *      people below a closer, but not their own and not another closer's.
 *
 * So there are three tiers, and an approver must sit in a HIGHER tier than the requester - except in
 * the top tier, where there is nobody higher, so a different top-tier person decides. Never oneself.
 *
 * Every role a person holds counts (their role, the role they are using, any additional role), on
 * BOTH sides: an approver acts with the most senior role they hold - which is how the PR approver
 * check already works - and a requester who also holds a manager role is a manager for this rule,
 * so holding a junior role as well never lets a closer approve a manager's claim.
 *
 * Each module still decides WHICH roles approve at all (leave: the top tier only; expenses and PRs:
 * the top tier and closers). This file only adds "who over whom".
 */

export const TOP_TIER_ROLES = ['manager', 'admin', 'super_admin'] as const;

/** 3 = manager / admin / super_admin, 2 = closer, 1 = every other staff role, 0 = outside accounts. */
export function roleTier(role: string | null | undefined): number {
  if (!role) return 0;
  if ((TOP_TIER_ROLES as readonly string[]).includes(role)) return 3;
  if (role === 'closer') return 2;
  if (role === 'agency_user') return 0;
  return 1;
}

export interface RankedPerson {
  /** login (User.id) - the identity "own request" is judged by */
  id?: string | null;
  role?: string | null;
  activeRole?: string | null;
  additionalRoles?: readonly string[] | null;
}

/** The most senior tier among every role this person holds. */
export function personTier(p: RankedPerson | null | undefined): number {
  if (!p) return 0;
  const held = [p.role, p.activeRole, ...(p.additionalRoles ?? [])].filter(Boolean) as string[];
  return held.reduce((m, r) => Math.max(m, roleTier(r)), 0);
}

/**
 * Why this approver may NOT decide this requester's request, or null when they may.
 *
 * `requester.id` must be the requester's LOGIN. Most requests store an EMPLOYEE id - map it first
 * (Employee.userId); a requester with no login cannot be the approver, so a null id only skips the
 * "own request" half, never the tier half.
 */
export function approverRankError(approver: RankedPerson, requester: RankedPerson): string | null {
  if (approver.id && requester.id && approver.id === requester.id) {
    return 'You cannot approve your own request - someone more senior has to';
  }
  const a = personTier(approver);
  const r = personTier(requester);
  if (r === 3 ? a < 3 : a <= r) {
    return r === 3
      ? 'A manager\'s request has to be approved by another manager'
      : 'This request has to be approved by someone more senior than the person who made it';
  }
  return null;
}

export function mayApproveFor(approver: RankedPerson, requester: RankedPerson): boolean {
  return approverRankError(approver, requester) === null;
}
