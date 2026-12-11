/**
 * How wide this person's view of the visit reports is — the web half of one server rule.
 *
 * ── Why this file exists ─────────────────────────────────────────────────────
 *
 * `api/src/visit/visit-access.ts` decides this on the server, and it decides it SILENTLY.
 * `buildRoleFilter` returns either `{}` — every plan in the company — or `{ employeeId: mine }`,
 * meaning only visits this person made themselves. A closer does not make site visits; their
 * team's sales do. So for anyone the server scopes to `self`, the Site Visit Report is empty.
 *
 * An empty table is indistinguishable from a quiet week and from having no data at all. On
 * 2026-11-07 that cost a real person real time: she was the closer on the work, she was notified
 * about it as the closer, and the report opened blank. Her account held `Employee.position =
 * closer` while `User.role` was still `sales`, and every access gate reads the role. Nothing on
 * the screen could have told her that — so nobody looked at the role for however long it had
 * been wrong.
 *
 * The permission was working correctly. The silence was the defect. That is the same argument
 * `TruncatedNotice` already makes about row caps: the cap is reasonable, saying nothing about it
 * is not.
 *
 * ── Why this reads the PERMANENT role, and why `can()` must NOT be used here ─
 *
 * `roleAccess.can()` grants on `role` OR `activeRole`, and that is right for a PERMISSION: the
 * role switcher is a view, never a way to drop privileges, so hiding a control the server would
 * allow only wastes the person's time.
 *
 * This is not a permission. It is a DESCRIPTION of what the server just did, and the server read
 * `user.role` alone — `visit-access.ts` states that in a comment and means it, because the
 * switcher must not widen or narrow a scope. Asking the question the other way round here would
 * produce a notice that contradicts the rows printed underneath it, which is worse than no
 * notice: it would send the reader looking for a filter bug that does not exist.
 *
 * `api/test/web/visit-report-scope.spec.ts` reads the server's own list out of
 * `visit-access.ts` and compares it with the one below, so the two cannot drift apart.
 */

/**
 * Sees every visit plan in the company.
 *
 * MUST equal `VISIT_MANAGER_ROLES` in `api/src/visit/visit-access.ts`. Do not edit one without
 * the other; the spec named above fails if they differ, and names both values when it does.
 *
 * The closer left the list on 2026-12-10 (owner: "every seller can only see this customer and agency
 * list"). A closer — like anybody — sees their team's visits only if they are the leader SET ON the
 * team (Team.leaderId); the server reads that from the team itself, so this file cannot know it, and
 * the notice it drives says so.
 */
export const VISIT_MANAGER_ROLES = ['manager', 'super_admin', 'admin'] as const;

/** `company` — everyone's visits. `self` — only the ones this person carried out (and a team lead's team). */
export type VisitScope = 'company' | 'self';

/**
 * Which of the two the server will apply to this person's visit-report requests.
 *
 * @param permanentRole `user.role`. NEVER `user.activeRole`, and never routed through `can()`
 *   — see the note at the top of this file.
 */
export function visitScopeOf(permanentRole?: string | null): VisitScope {
  const managers: readonly string[] = VISIT_MANAGER_ROLES;
  return !!permanentRole && managers.includes(permanentRole) ? 'company' : 'self';
}

/** Convenience for the common `visitScopeOf(...) === 'self'` test at a render site. */
export function seesOnlyOwnVisits(permanentRole?: string | null): boolean {
  return visitScopeOf(permanentRole) === 'self';
}
