import { ForbiddenException } from '@nestjs/common';
import { can, type RoleHolder } from './role-access';
import { isSupportManagerPosition } from './positions';

/**
 * Who may write the Management page's shared records: Company Documents and Meetings
 * (owner, 2026-11-30).
 *
 * Everybody signed in reads them. Adding, editing and deleting is for:
 *   - system role manager / admin / super_admin (either role, via `can()`), or
 *   - employee POSITION agency_support_manager / businessman (SUPPORT_MANAGER_POSITIONS).
 *
 * The position half cannot be expressed with `@Roles` - a position is not a role - so every write
 * route calls `assertCanManageRecords` instead, and the attachments service asks the same function
 * for the files on these records. One rule, so the record and its files cannot disagree about who
 * may change them.
 *
 * `closer` is deliberately NOT here: the shared attachments shortcut counts a closer as management,
 * which is why both entity kinds are listed as self-governed there.
 */
export const MGMT_RECORD_ROLES = ['manager', 'admin', 'super_admin'] as const;

export function canManageRecords(user: RoleHolder | null | undefined, position?: string | null): boolean {
  if (can(user, MGMT_RECORD_ROLES)) return true;
  return isSupportManagerPosition(position);
}

/** As little of PrismaService as the lookup needs, so a test can hand in a plain object. */
interface PositionLookup {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  employee: { findFirst(args: any): Promise<{ position?: string | null } | null> };
}

/** Is this person allowed to write? Loads the employee's position only when the role alone says no. */
export async function mayManageRecords(
  db: PositionLookup, user: (RoleHolder & { id?: string | null }) | null | undefined,
): Promise<boolean> {
  if (!user) return false;
  if (can(user, MGMT_RECORD_ROLES)) return true;
  if (!user.id) return false;
  const emp = await db.employee
    .findFirst({ where: { userId: user.id }, select: { position: true } })
    .catch(() => null);
  return canManageRecords(user, emp?.position ?? null);
}

export async function assertCanManageRecords(
  db: PositionLookup, user: (RoleHolder & { id?: string | null }) | null | undefined,
): Promise<void> {
  if (await mayManageRecords(db, user)) return;
  throw new ForbiddenException('Only management, Agency Support Manager or Businessman can change this');
}
