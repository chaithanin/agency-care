/**
 * Who may act on the unified approvals queue.
 *
 * In its own file because a rule is worth reading and testing without starting the application:
 * the test that pins this list used to import the controller, which drags the whole Nest graph —
 * Prisma, notifications, expenses — into a jest worker to assert three strings.
 *
 * The list is unchanged from what the controller has always said. What changed (2026-10-22) is
 * WHICH of a person's two roles is consulted: it read the switched role first, so an administrator
 * whose `activeRole` said sales was handed an empty queue with nothing on screen to explain why.
 */
export const APPROVER_ROLES = ['admin', 'super_admin', 'closer'];
