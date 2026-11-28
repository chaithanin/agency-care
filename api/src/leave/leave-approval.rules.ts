/**
 * Who may approve or reject a leave request. One list for the leave routes and for the Leave items
 * of the Approval Center, which decided with no role check at all until 2026-11-28.
 */
export const LEAVE_APPROVER_ROLES = ['admin', 'super_admin', 'closer'] as const;
