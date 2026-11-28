import { BadRequestException } from '@nestjs/common';

/**
 * Who decides whether a new agency is approved, and what "waiting" is called.
 *
 * One file because two screens decide the same thing: Agency → Agency Approvals (the agency
 * routes) and the Agency tab of the Approval Center (the approvals routes). They used to disagree
 * on all three of these (fixed 2026-11-28):
 *  - the Approval Center looked for status `pending`, while submitting sets `pending_approval`,
 *    so its Agency tab and its count were always 0;
 *  - it decided with a bare update - no audit entry, no onboarding, no welcome email or LINE
 *    greeting - and a rejection there set `rejected`, a status nothing else knows, where the
 *    Agency Approvals page sends the agency back to `draft` for the seller to fix;
 *  - it let a closer decide, while the agency routes allow only admin and super_admin.
 * Both screens now read their rule from here and decide through AgencyService.
 */

/** Submitted by a seller, waiting for a decision. */
export const AGENCY_AWAITING_APPROVAL = 'pending_approval';

/**
 * The statuses a decision can be made from - what the Agency Approvals page offers it on:
 * waiting for approval, or sent back and still a draft.
 */
export const AGENCY_DECIDABLE = ['draft', AGENCY_AWAITING_APPROVAL] as const;

/**
 * Refuses a decision on an agency that is not waiting for one. With two screens able to decide,
 * the second click on the same agency would otherwise approve it again - a second welcome email,
 * a second LINE greeting - and an existing agency (status `active`) sent here by hand would be
 * pushed back to the onboarding stage.
 */
export function assertAwaitingDecision(agency: { name: string; approvalStatus: string | null }) {
  if (!(AGENCY_DECIDABLE as readonly string[]).includes(agency.approvalStatus ?? '')) {
    throw new BadRequestException(`${agency.name} is not waiting for approval (status: ${agency.approvalStatus ?? 'none'}).`);
  }
}

/**
 * The roles that may approve or send back a submitted agency: the agency routes' rule, and the
 * rule the Agency Approvals page shows its buttons by. Unchanged, except that the Approval Center
 * no longer adds closers. (RolesGuard also lets a manager through every @Roles - a known,
 * separate decision; neither screen offers a manager the buttons.)
 */
export const AGENCY_APPROVER_ROLES = ['admin', 'super_admin'] as const;

/**
 * The approval decision is made only through submit / approve / reject. A plain create or edit of
 * an agency must not set it: anybody who may edit an agency could otherwise mark it approved and
 * skip the approval, its audit entry and its onboarding. Returns the fields without it.
 */
export function withoutApprovalStatus<T extends { approvalStatus?: unknown }>(fields: T): Omit<T, 'approvalStatus'> {
  const { approvalStatus: _ignored, ...rest } = fields;
  return rest;
}
