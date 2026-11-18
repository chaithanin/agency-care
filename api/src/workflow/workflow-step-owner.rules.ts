/**
 * Who does a workflow step (owner, 2026-11-18: "save it as a template so next time we can use the
 * same workflow but under different staff").
 *
 * A template never names a person. Each step says WHO by kind:
 *
 *   owner 'tagged' (or missing)  the staff tagged when the workflow was started. This is what every
 *                                step meant before 2026-11-18, so an old template or an old running
 *                                workflow - whose steps carry no `owner` - behaves exactly as before.
 *   owner 'role'                 people holding `assigneeRole`:
 *                                  1. the tagged staff who hold it, else
 *                                  2. every active staff member who holds it, else
 *                                  3. the tagged staff (a step nobody can take would stall the
 *                                     workflow silently - spawnStepTask makes nothing without an owner).
 *
 * `assigneeRole` alone does NOT make a step role-owned. The field was in the step type before this
 * and was never read; a step that carried it from an API caller ran under the tagged staff, and must
 * keep doing so.
 *
 * "Holds a role" = the account's permanent role, its active role, or one of its additional roles -
 * every role the person can act as (switchRole only accepts these). Employee.position is NOT read:
 * one rule decides it, not two.
 */

export const STEP_ROLES = ['manager', 'closer', 'sales', 'admin', 'hr', 'marketing'] as const;
export type StepRole = (typeof STEP_ROLES)[number];

export interface OwnerStep {
  owner?: string | null;
  assigneeRole?: string | null;
}

export interface RoleAccount {
  role?: string | null;
  activeRole?: string | null;
  additionalRoles?: string[] | null;
}

/** The role a step is owned by, or null when the tagged staff own it. */
export function stepRole(step: OwnerStep | null | undefined): StepRole | null {
  if (!step || step.owner !== 'role') return null;
  const r = String(step.assigneeRole ?? '').trim();
  return (STEP_ROLES as readonly string[]).includes(r) ? (r as StepRole) : null;
}

export function holdsRole(user: RoleAccount | null | undefined, role: string): boolean {
  if (!user) return false;
  return user.role === role || user.activeRole === role || (user.additionalRoles ?? []).includes(role);
}

/**
 * The employee ids that own a step. `tagged` is in the order the person tagged them (the first is
 * the instance's primary owner); `roleHolders` are the active staff holding the step's role,
 * consulted only when no tagged person holds it.
 */
export function pickStepOwners(
  step: OwnerStep | null | undefined,
  tagged: { id: string; user?: RoleAccount | null }[],
  roleHolders: { id: string }[],
): string[] {
  const taggedIds = [...new Set(tagged.map((t) => t.id).filter(Boolean))];
  const role = stepRole(step);
  if (!role) return taggedIds;
  const taggedHolders = tagged.filter((t) => holdsRole(t.user, role)).map((t) => t.id);
  if (taggedHolders.length) return [...new Set(taggedHolders)];
  const others = [...new Set(roleHolders.map((h) => h.id).filter(Boolean))];
  return others.length ? others : taggedIds;
}

/**
 * A step as saved: `owner: 'role'` only when it names a role this list knows; otherwise `owner` is
 * dropped and the step is a tagged-staff step. Anything else on the step is left as it came.
 */
export function cleanStepOwner<T extends OwnerStep>(step: T): T {
  const role = stepRole(step);
  const { owner: _o, ...rest } = step as T & Record<string, unknown>;
  void _o;
  return (role ? { ...rest, owner: 'role', assigneeRole: role } : rest) as T;
}
