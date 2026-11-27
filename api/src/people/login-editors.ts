/**
 * Who may change the RIGHTS side of a person (owner, 2026-11-27, the one staff page): the login
 * email, which account is linked, the system role and extra roles, and the department (a department
 * grants rights — HR and Marketing map to the hr / marketing grants in auth/guards.ts
 * DEPARTMENT_GRANTS). The same people as the old Users & Permissions page.
 *
 * Checked against the PERMANENT role only, never the active one (review, 2026-11-27): someone whose
 * manager rights are only an EXTRA role could otherwise switch to it and make themselves super_admin.
 * The old /users routes checked the permanent role too (RolesGuard reads `role`).
 */
export const LOGIN_EDITORS = ['manager', 'super_admin', 'admin'] as const;

export function isLoginEditor(user: { role?: string | null } | null | undefined): boolean {
  return !!user?.role && (LOGIN_EDITORS as readonly string[]).includes(user.role);
}
