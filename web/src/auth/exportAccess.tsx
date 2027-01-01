import type { ReactNode } from 'react';
import { useAuth, type AuthUser } from './AuthContext';

/**
 * Who may take data out of the system (owner, 2027-01-01): "only admin account can export files as
 * those are super confidential and no one can copy data". Their answers: Admin and Super admin
 * accounts only (managers included in the lock, unlike ADMIN_ROLES); exports, print and file
 * downloads are locked for everyone else, who can still open files on screen; copying out of pages is
 * blocked for the same people; typing and pasting into a form box still works.
 *
 * The account's own role decides, as the server's RolesGuard does: a role switcher set to another view
 * does not change what the account may take out. The server refuses its export routes the same way
 * (api/src/common/export-access.ts), so hiding a button here is not the only lock.
 */
export const EXPORT_ROLES = ['admin', 'super_admin'] as const;

export const EXPORT_REFUSAL = 'Only an Admin account can export, print, download or copy data';

export function mayExport(user: Pick<AuthUser, 'role'> | null | undefined): boolean {
  return !!user && (EXPORT_ROLES as readonly string[]).includes(user.role);
}

/** Whether the signed-in account may export, print, download and copy. */
export function useCanExport(): boolean {
  const { user } = useAuth();
  return mayExport(user);
}

/**
 * The one exception (owner, 2027-01-01, "Keep them for social staff"): Marketing staff post to
 * Facebook / Instagram by hand, so in the Social Center's guided task they keep Copy caption, Copy
 * hashtags and the media Download - nowhere else. Marketing staff = role marketing, or the Marketing
 * department (a `staff` account there); export accounts as always.
 */
export function mayPostByHand(user: Pick<AuthUser, 'role' | 'additionalRoles' | 'employee'> | null | undefined): boolean {
  if (!user) return false;
  return mayExport(user) || user.role === 'marketing' || (user.additionalRoles ?? []).includes('marketing')
    || user.employee?.department?.code === 'MARKETING';
}

export function useMayPostByHand(): boolean {
  const { user } = useAuth();
  return mayPostByHand(user);
}

/**
 * Shows its children (an Export, Print, Download or Copy button) only to an account that may take data
 * out. For everyone else nothing is drawn: no button that only says no.
 */
export function ExportOnly({ children }: { children: ReactNode }) {
  return useCanExport() ? <>{children}</> : null;
}
