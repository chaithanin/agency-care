/**
 * Who owns the training material, on the client (owner, 2026-10-07 — question A8).
 *
 * The server decides this for real, in `api/src/training-test/training.rules.ts`. This copy exists
 * only so the page can hide a button the server would refuse, and it is kept honest by a test that
 * compares the two lists directly — because a second list that drifts from the first is exactly the
 * bug this codebase has hit twice already (the CRM 360 chart legend, and the quota dropdown).
 *
 * The union matters here as much as on the server: a department head can hold role `sales`, and
 * checking only the role would hide their own material from them. Checking only the position would
 * hide it from an admin with no employee record.
 */

export const TRAINING_OWNER_ROLES = ['super_admin', 'admin', 'manager'];
export const TRAINING_OWNER_POSITIONS = ['agency_support_manager', 'businessman'];
// Online Sale added 2026-10-27 on the owner's answer. Kept in step with TRAINED_POSITIONS on the
// server by api/test/web/training-access.spec.ts, which compares the two lists directly.
export const TRAINING_REQUIRED_POSITIONS = ['sales', 'closer', 'online_sale'];

export interface TrainingActor {
  role?: string | null;
  employee?: { position?: string | null } | null;
}

export function canOwnTrainingContent(user?: TrainingActor | null): boolean {
  if (!user) return false;
  return TRAINING_OWNER_ROLES.includes(String(user.role ?? ''))
    || TRAINING_OWNER_POSITIONS.includes(String(user.employee?.position ?? ''));
}

/** Does this person have to pass every active course? Used for the "you still owe" note. */
export function mustBeTrainedClient(user?: TrainingActor | null): boolean {
  return TRAINING_REQUIRED_POSITIONS.includes(String(user?.employee?.position ?? ''));
}
