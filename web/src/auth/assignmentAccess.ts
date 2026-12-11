import { ADMIN_ROLES, can, type RoleHolder } from './roleAccess';

/**
 * Who may give an agency to a seller, as the server decides it (owner, 2026-12-11 -
 * api/src/assignment/assignment.rules.ts). Used to leave out what the server would refuse; the
 * server still checks every call and says why it refuses.
 *
 *   - assigning at all: Online Sale by position, or the roles admin, closer, manager, super_admin
 *     (the PERMANENT role, as `AssignmentService.assertCanAssign` reads it);
 *   - managers (manager, admin or super_admin on either role) may give any agency to anybody;
 *   - anybody else: only agencies that are theirs or have no seller yet, never to themselves, and
 *     only to an active seller (Sales, Closer or Online Sale).
 */
type Viewer = RoleHolder & { employee?: { id?: string; position?: string | null } | null };

const ASSIGNER_ROLES = ['admin', 'closer', 'manager', 'super_admin'];

export function managesAssignments(user: Viewer | null | undefined): boolean {
  return can(user, ADMIN_ROLES);
}

export function mayAssignAgencies(user: Viewer | null | undefined): boolean {
  if (!user) return false;
  return ASSIGNER_ROLES.includes(user.role ?? '') || user.employee?.position === 'online_sale';
}

/** The people this viewer may pick as an agency's seller: a non-manager is left out of their own list. */
export function assigneeChoices<T extends { id: string }>(user: Viewer | null | undefined, people: T[]): T[] {
  if (managesAssignments(user)) return people;
  const me = user?.employee?.id;
  return me ? people.filter((p) => p.id !== me) : people;
}

/** What a non-manager's seller picker lists: active sellers only, as `/employees/options` filters them. */
export const ASSIGNEE_POSITIONS = 'sales,closer,online_sale';

export const CANNOT_ASSIGN_HINT = 'Only Online Sale, a Closer or a manager can assign a seller';
