/**
 * Who may take data out of the system (owner, 2027-01-01): "only admin account can export files as
 * those are super confidential". Their answers: Admin and Super admin accounts only - managers are
 * locked out too, so this is NOT role-access.ts ADMIN_ROLES, which includes manager - and the lock
 * covers exports, print and file downloads. Files still open on screen to view.
 *
 * The account's own role decides, as RolesGuard does (not the role-switcher's active view). A route
 * that builds a file, or hands over the rows a page turns into one, carries @ExportOnly()
 * (auth/guards.ts); the web hides its buttons with the same rule (web/src/auth/exportAccess.tsx).
 */
export const EXPORT_ROLES = ['admin', 'super_admin'] as const;

export const EXPORT_REFUSAL = 'Only an Admin account can export, print or download files';

export function mayExport(user?: { role?: string | null } | null): boolean {
  return !!user?.role && (EXPORT_ROLES as readonly string[]).includes(user.role);
}
