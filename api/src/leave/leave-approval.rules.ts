import { approverRankError, personTier, RankedPerson, TOP_TIER_ROLES } from '../common/approver-rank';

/**
 * Who may approve or reject a leave request - the ONE rule every door calls (owner, 2026-12-01):
 * the Leave page's approve / reject routes, the Leave items of the Approval Center, and the leave's
 * Management task (Done / Cancelled, Management's own Approve / Reject, its buttons and its lead).
 *
 * The owner's answers:
 *   1. Nobody approves their own leave - someone higher does.
 *   2. Leave is approved by a MANAGER OR HIGHER - manager, admin, super_admin (the top tier of
 *      common/approver-rank.ts). A closer no longer approves leave.
 *   A manager's own leave goes to ANOTHER top-tier person.
 *
 * Until this date the list was admin, super_admin, closer and the Leave routes let a manager in
 * through RolesGuard (a manager's role grants closer), while the Approval Center read the same list
 * with can() and refused managers - one decision, two answers.
 *
 * Every role a person holds counts (role, the role they are using, any additional role), the same
 * way common/approver-rank.ts grades them - so the routes carry no @Roles: RolesGuard reads the
 * permanent role only and would refuse a manager-by-additional-role this rule accepts.
 */
export const LEAVE_APPROVER_ROLES = TOP_TIER_ROLES;

/** The refusal for somebody who is not in the top tier at all. */
export const NOT_A_LEAVE_APPROVER = 'Only a manager or an administrator can approve or reject leave';

/** May this person approve or reject leave at all - by any role they hold. */
export function canApproveLeave(user: RankedPerson | null | undefined): boolean {
  return personTier(user) === 3;
}

/**
 * Why this person may NOT decide this leave, or null when they may.
 *
 * `requester` is the LOGIN of the person on leave (Employee.userId) with that login's roles -
 * LeaveRequest.employeeId is an EMPLOYEE id. A requester with no login is graded as nobody: any
 * top-tier person decides it.
 */
export function leaveDecisionError(actor: RankedPerson | null | undefined, requester: RankedPerson | null | undefined): string | null {
  if (!actor?.id || !canApproveLeave(actor)) return NOT_A_LEAVE_APPROVER;
  return approverRankError(actor, requester ?? {});
}

export function mayDecideLeave(actor: RankedPerson | null | undefined, requester: RankedPerson | null | undefined): boolean {
  return leaveDecisionError(actor, requester) === null;
}

/** The fields of a login the rule reads - for a Prisma `select` on the requester's or a candidate's User. */
export const RANK_FIELDS = { id: true, role: true, activeRole: true, additionalRoles: true } as const;

/** What a leave's `employee` is read with, so the rule can grade the person on leave. */
export const LEAVE_REQUESTER = { userId: true, user: { select: RANK_FIELDS } } as const;

/** A leave read with LEAVE_REQUESTER. */
export type WithRequester = { employee?: { userId?: string | null; user?: RankedPerson | null } | null };

/** The login of the person on leave, with its roles; null when they have no login. */
export function requesterOf(l: WithRequester | null | undefined): RankedPerson | null {
  return l?.employee?.user ?? (l?.employee?.userId ? { id: l.employee.userId } : null);
}
