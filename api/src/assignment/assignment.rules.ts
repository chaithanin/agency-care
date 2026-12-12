import { BadRequestException, ForbiddenException, NotFoundException, type HttpException } from '@nestjs/common';
import { isSellingPosition } from '../common/positions';
import { workVisibility } from '../common/work-visibility';
import type { RoleHolder } from '../common/role-access';
import type { Sight } from '../common/customer-sight';

/**
 * Who may hand an agency to whom (owner, 2026-12-11: "แก้ตามที่เสนอ" - fix it as proposed).
 *
 * Being given an agency puts it in your sight (common/customer-sight.ts: an active AgencyAssignment
 * is what "your agency" means), so an assignment route that took any agency and any person was a way
 * for anybody allowed to assign to give themselves any agency in the company. For anyone who is not a
 * manager - the deals board's test, manager, admin or super_admin on either role - these now hold:
 *
 *   assign      the agency is already theirs to change (assigned to them, or to their team if they
 *               are the leader set on it), or nobody looks after it yet - a new agency that Online
 *               Sale hands to a seller; never to themselves; only to an active selling employee
 *   unassign    only on an agency that is theirs to change
 *   bulk        managers only (it also rewrites the seller of every customer at the agency)
 *
 * Who may assign at all is unchanged (`AssignmentService.assertCanAssign`: admin, closer, manager or
 * super_admin by role, or Online Sale by position). Managers are unchanged: any agency, any person.
 *
 * "Theirs to change" is the agency sight without the deals (`deals: false`), the line the agency
 * pages draw: being on one of an agency's deals lets you open it, not change who looks after it.
 */

export const ASSIGN_SELF = 'You cannot assign an agency to yourself. Ask a manager to do it.';
export const ASSIGN_TAKEN = 'This agency already has a seller and is not yours, so you cannot assign it. Ask a manager.';
export const UNASSIGN_NOT_YOURS = 'This agency is not yours, so you cannot take its seller off. Ask a manager.';
export const BULK_MANAGERS_ONLY = 'Bulk assignment is for managers and administrators only.';
export const ASSIGNEE_MISSING = 'Employee not found';

export const assigneeInactive = (name: string) =>
  `${name} is not an active employee, so no agency can be assigned to them.`;
export const assigneeNotSelling = (name: string) =>
  `${name} is not a seller (Sales, Closer or Online Sale), so no agency can be assigned to them.`;

/** Several agencies at once (auto-assign): how many were refused, and the first few by name. */
export function agenciesRefused(kind: 'assign' | 'unassign', names: string[], total: number): string {
  const shown = names.slice(0, 5).join(', ') + (names.length > 5 ? ` and ${names.length - 5} more` : '');
  return kind === 'assign'
    ? `${names.length} of these ${total} agencies already have a seller and are not yours (${shown}), so nothing was assigned. Ask a manager.`
    : `${names.length} of these agencies are not yours (${shown}), so nothing was changed. Ask a manager.`;
}

/** Manager, admin or super_admin, on either role: the deals board's test. These are unchanged. */
export function managesAssignments(user: RoleHolder | null | undefined): boolean {
  return workVisibility(user) === 'company';
}

export interface Assignee {
  id: string;
  userId: string | null;
  name: string;
  isActive: boolean;
  position: string | null;
}

/**
 * What is wrong with giving an agency to this person, for a non-manager; `null` = nothing.
 * Themselves is not allowed (403); a person who has left or does not sell is a bad request (400).
 */
export function assigneeRefusal(
  assignee: Assignee | null | undefined,
  caller: { userId: string; employeeId: string | null },
): HttpException | null {
  if (!assignee) return new NotFoundException(ASSIGNEE_MISSING);
  const self = assignee.id === caller.employeeId || (!!assignee.userId && assignee.userId === caller.userId);
  if (self) return new ForbiddenException(ASSIGN_SELF);
  if (!assignee.isActive) return new BadRequestException(assigneeInactive(assignee.name));
  if (!isSellingPosition(assignee.position)) return new BadRequestException(assigneeNotSelling(assignee.name));
  return null;
}

/** May a non-manager give this agency to somebody? Theirs to change, or nobody looks after it yet. */
export function agencyAssignable(a: { inSight: boolean; hasSeller: boolean }): boolean {
  return a.inSight || !a.hasSeller;
}

/**
 * The assignment READS (2026-12-11), on the owner's rule of 2026-12-10: the closer role alone no
 * longer sees the whole company. Quick Auto-Assign's proposal and history show a non-manager the
 * agencies they may act on - the same set as above, theirs to change or with no seller yet; one
 * seller's agency list is for that seller and the leader set on their team; an agency's assignment
 * history is for whoever may open the agency.
 */
export const NOT_YOUR_SELLER =
  "You can only see your own agencies, or those of the team you lead. Ask a manager for anyone else's.";

/** May this person see the agencies `employeeId` looks after? Themselves, their led team, or a manager. */
export function sellerInSight(s: Sight, employeeId: string): boolean {
  return s.all || s.employeeIds.includes(employeeId);
}
