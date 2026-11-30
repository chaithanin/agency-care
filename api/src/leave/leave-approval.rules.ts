import { roleGrants } from '../auth/guards';

/**
 * Who may approve or reject a leave request. One list for the leave routes and for the Leave items
 * of the Approval Center, which decided with no role check at all until 2026-11-28.
 */
export const LEAVE_APPROVER_ROLES = ['admin', 'super_admin', 'closer'] as const;

/**
 * May this login approve or reject leave - the rule of the Leave page's own approve / reject routes,
 * written out: `@Roles(...LEAVE_APPROVER_ROLES)` passes super_admin, and anybody whose PERMANENT role
 * grants one of those roles (RolesGuard + ROLE_IMPLIES: admin, manager and closer all grant closer).
 *
 * Used where a leave is decided outside those routes - its Management task (owner, 2026-11-30) -
 * so the task does not become a second, different rule for the same decision.
 */
export function canApproveLeave(user: { role?: string | null } | null | undefined): boolean {
  const role = user?.role ?? '';
  if (!role) return false;
  if (role === 'super_admin') return true;
  return roleGrants(role).some((r) => (LEAVE_APPROVER_ROLES as readonly string[]).includes(r));
}

/**
 * May this login decide THIS leave from its Management task: a leave approver, and not the person
 * on leave. `requesterUserId` is the login of the leave's employee (LeaveRequest.employeeId is an
 * EMPLOYEE id; the actor is a login).
 */
export function mayDecideLeave(actor: { id: string; role?: string | null }, leave: { requesterUserId?: string | null }): boolean {
  if (!actor?.id || !canApproveLeave(actor)) return false;
  return !leave.requesterUserId || leave.requesterUserId !== actor.id;
}
