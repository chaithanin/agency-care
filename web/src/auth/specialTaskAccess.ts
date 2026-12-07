import { can } from './roleAccess';

/**
 * Who has Special tasks (/calls/invites) in their menu: exactly the people the server lets in,
 * specialTaskLevel in api/src/calling/special-task.rules.ts. The sales menu is also what staff,
 * read-only and agency logins see, and for them the page only says it is not theirs.
 * The test compares the two rules for every role and position.
 */
const ADMIN_ROLES = ['admin', 'super_admin', 'manager'] as const;
const POSITIONS = ['agency_support_manager', 'businessman', 'closer', 'sales', 'online_sale'];

type Viewer = NonNullable<Parameters<typeof can>[0]> & { employee?: { position?: string | null } | null };

export function seesSpecialTasks(user: Viewer | null | undefined): boolean {
  if (can(user, ADMIN_ROLES)) return true;
  if (can(user, ['agency_user'])) return false;
  return can(user, ['closer', 'sales']) || POSITIONS.includes(user?.employee?.position ?? '');
}
