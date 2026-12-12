/**
 * The rules for a new password, as the API has them (api/src/auth/password.rules.ts). The page
 * checks first so the person sees the reason before saving; the API checks again and has the last
 * word. api/test/auth/change-password.spec.ts keeps the two the same.
 */

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

/** Why this new password cannot be used, or null when it can. */
export function newPasswordProblem(current: string, next: unknown): string | null {
  if (typeof next !== 'string' || !next.trim()) return 'Type a new password.';
  if (next.length < PASSWORD_MIN) return `The new password needs at least ${PASSWORD_MIN} characters.`;
  if (next.length > PASSWORD_MAX) return `The new password can have at most ${PASSWORD_MAX} characters.`;
  if (next === current) return 'The new password is the same as the current one.';
  return null;
}

/** What stops Save in the Change password form, or null when it can be saved. */
export function changePasswordFormProblem(current: string, next: string, repeat: string): string | null {
  if (!current) return 'Type your current password.';
  const problem = newPasswordProblem(current, next);
  if (problem) return problem;
  if (repeat !== next) return 'The two new passwords are not the same.';
  return null;
}
